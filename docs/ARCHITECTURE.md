# System Architecture — ClearMesh

## 1. Layered Dependency Boundaries (`npm run check:arch`)

ClearMesh enforces a strict 4-tier acyclic dependency graph via `dependency-cruiser` and ESLint (`max-lines: 300`, `0` circular dependencies):

```
  features/   (React UI, Canvas charts, 4 tabs, Ctrl/Cmd+K Palette)
      |
      v
  services/   (Clearing session engine, Live BSC 97 RPC coordinator)
      |
      v
  adapters/   (ZamaSDK client, Viem RPC, StorageAdapter, Contract ABIs)
      |
      v
  domain/     (Pure BigInt math, O(E) Netting Solver, O(H) ACL/HCU Verifier,
               Export sanitizers, Formal Invariant checkers)
```

### Boundary Rules
- **`domain/`**: Zero dependencies on React, DOM, `viem`, `@zama-fhe/sdk`, `window`, or storage. Pure deterministic functions using `bigint`, `TypedArray`, and explicit error types.
- **`adapters/`**: May import `domain/` and external boundary libraries (`viem`, `@zama-fhe/sdk`), never `services/` or `features/`. Only `src/adapters/storageAdapter.ts` may reference `localStorage` (non-secret UI theme only).
- **`services/`**: Orchestrates state transitions, `AbortController` lifecycles, and monotonic `reqIdRef` staleness protection. Zero JSX.
- **`features/`**: Presentation, keyboard navigation (`Cmd/Ctrl+K`), accessible `>= 44px` controls, Light/Dark styling, and interactive Canvas visualizations. Secondary tabs and the command palette are code-split via `React.lazy`.

---

## 2. Smart Contract Architecture (`contracts/`)

### `ClearMeshClearinghouse.sol` (`<= 300 LOC`)
- **Inheritance:** `ZamaBscConfig` (from `@fhevm/solidity/config/ZamaConfig.sol`), `ReentrancyGuard` (`@openzeppelin/contracts/utils/ReentrancyGuard.sol`).
- **State Machine:** `enum CycleState { OPEN, CLOSED, SETTLED }`
  1. `createCycle(address[] calldata participants, address cToken, uint48 submissionDeadline)`: Registers up to `MAX_PARTICIPANTS = 16` unique non-zero addresses, records `cToken` (`IERC7984`), assigns `cycleId`, emits `CycleCreated`.
  2. `submitEncryptedPayable(uint256 cycleId, address creditor, externalEuint64 encryptedAmount, bytes calldata inputProof)`:
     - Validates `OPEN` state, deadline `block.timestamp <= submissionDeadline`, both `msg.sender` and `creditor` are registered participants, and `msg.sender != creditor`.
     - Calls `FHE.fromExternal(encryptedAmount, inputProof)`.
     - Atomically adds `amount` to `_outflow[cycleId][msg.sender]` and `_inflow[cycleId][creditor]` via `FHESafeMath.tryIncrease`. If **either** accumulator would overflow `uint64`, `FHE.and(okOut, okIn)` keeps **both** unchanged, guaranteeing zero-sum invariance under adversarial overflow inputs.
     - Immediately refreshes `FHE.allowThis(...)` on updated handles, and `FHE.allow(finalOut, msg.sender)` on sender outflow and `FHE.allow(edgeHandle, msg.sender)` on the submitted commitment handle. Neither counterparty nor third parties receive ACL rights on individual edges or cumulative inflows mid-cycle.
  3. `closeCycle(uint256 cycleId)`:
     - Allowed when `state == OPEN` and (`msg.sender == coordinator || block.timestamp > submissionDeadline`).
     - Transitions `state = CLOSED`.
     - For each participant `p`: computes `isCreditor = FHE.ge(inflow, outflow)` and `netAmount = FHE.select(isCreditor, FHE.sub(inflow, outflow), FHE.sub(outflow, inflow))`.
     - Grants `FHE.allowThis(...)` and `FHE.allow(..., p)` ONLY to participant `p` for `netAmount`, `isCreditor`, `remainingDeficit`, and `remainingSurplus`.
     - Accumulates `totalRemainingDeficit` (encrypted sum of all deficits).
  4. `settleNetDeficit(uint256 cycleId)`:
     - Requires `state == CLOSED` and active `cToken.isOperator(msg.sender, address(this))`.
     - Grants `FHE.allowTransient(remainingDeficit, address(cToken))` and executes `cToken.confidentialTransferFrom(msg.sender, address(this), remainingDeficit)`.
     - Adds `transferred` to `poolBalance[cycleId]` and subtracts `transferred` from `remainingDeficit[cycleId][msg.sender]` and `totalRemainingDeficit[cycleId]`, updating ACLs. Calling twice when already paid transfers `0` cUSDT (idempotent).
  5. `claimNetSurplus(uint256 cycleId)`:
     - Requires `state == CLOSED` (or `SETTLED` once pool funded).
     - Uses `FHESafeMath.tryDecrease(poolBalance[cycleId], remainingSurplus[cycleId][msg.sender])` to compute `actualPayout = FHE.select(solvent, remainingSurplus, FHE.asEuint64(0))`.
     - Reduces `remainingSurplus[cycleId][msg.sender]` by `actualPayout` and transfers `actualPayout` via `cToken.confidentialTransfer(msg.sender, actualPayout)`. Prevents over-claiming and unbacked withdrawals.
  6. `requestCycleSolventAudit(uint256 cycleId)` & `finalizeCycle(uint256 cycleId, bool isSolvent, bytes calldata decryptionProof)`:
     - Marks ONLY the 1-bit aggregate `ebool allZero = FHE.eq(totalRemainingDeficit[cycleId], 0)` publicly decryptable (never any user balance or payable!), verifies `FHE.checkSignatures(...)`, requires `isSolvent == true`, and transitions `state = SETTLED`.

### `ConfidentialUsdtMock.sol` & `UsdtMockToken.sol`
- `UsdtMockToken`: Standard 18-decimal BEP-20 test token (`Mock Tether USD`, `USDT`) for local Hardhat E2E testing of wrapping/unwrapping.
- `ConfidentialUsdtMock`: `ERC7984ERC20Wrapper` + `ZamaBscConfig` wrapping `UsdtMockToken` with automatic `rate() = 10^12` (`18 -> 6` decimals) to keep encrypted balances safely inside `euint64` (`max ~1.84 * 10^13` USDT with 6 decimals).

---

## 3. Security & CSP Architecture

- **Vite Bundler:** Eliminates Webpack WASM loader bugs (`__wbindgen_malloc is not defined`).
- **Headers (`server.headers` & `preview.headers`):**
  - `Content-Security-Policy`: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; connect-src 'self' https://bsc-testnet-rpc.publicnode.com https://bsc-testnet.bnbchain.org https://relayer.testnet.zama.org https://ethereum-sepolia-rpc.publicnode.com; img-src 'self' data:; font-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'`
  - `X-Frame-Options: DENY`
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: no-referrer`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`
- **RAM-Only Secrets:** Transport private keys and ephemeral decryption buffers live strictly in volatile `Uint8Array` memory and are zeroed (`fill(0)`) on lock/unmount/tab-reset or explicit `Zeroize RAM`.
- **CSV / Markdown Export Sanitization:** All CSV string cells starting with `=`, `+`, `-`, `@`, `\t`, `\r`, `\v`, or `\ufeff` (even after leading whitespace) are prefixed with `'`, and Markdown cells escape `<`, `>`, `&`, `` ` ``, `|`, `[`, `]`, and control characters.
