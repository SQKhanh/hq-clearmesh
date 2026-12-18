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

### `ClearMeshClearinghouse.sol`, `ClearMeshStorage.sol` & `ClearMeshFheLib.sol` (`<= 300 LOC` each)
- **Inheritance:** `ClearMeshStorage` (`Impl.isAllowed` / `Impl.isPubliclyDecryptable` type-agnostic ACL inspection + typed `isBoolHandleAllowed`), `ZamaBscConfig` (`@fhevm/solidity/config/ZamaConfig.sol`), `ReentrancyGuard`.
- **State Machine:** `enum CycleState { OPEN, CLOSED, SETTLED, CANCELLED }`
  1. `createCycle(...)` / `createCycleWithWindow(..., settlementWindow)`: Registers up to `MAX_PARTICIPANTS = 16` unique non-zero addresses, records `cToken` (`IERC7984`), assigns `settlementWindow` (default `1 hours`), and emits `CycleCreated`.
  2. `submitEncryptedPayable(...)` / `submitApprovedPayable(...)`:
     - Validates `OPEN` state, deadline `block.timestamp <= submissionDeadline`, registered non-equal participants.
     - Calls `FHE.fromExternal` (or `FHE.isSenderAllowed`), atomically accumulates `_outflow` & `_inflow` via `ClearMeshFheLib.safeAccumulatePair` (`FHESafeMath.tryIncrease` + `FHE.and`), grants `FHE.allowThis` / `FHE.allow` strictly to owner/counterparty on `EdgeCommitment.accepted` (`bothOk`), zero public leakage.
  3. `closeCycle(uint256 cycleId)`:
     - Sets `settlementDeadline = block.timestamp + settlementWindow` and `state = CLOSED`.
     - Computes branchless `isCreditor = FHE.ge(inflow, outflow)` and `netAmount` per participant with strict owner-only ACL, accumulating `totalRemainingDeficit` and `deficitOverflow` (`ClearMeshFheLib.accumulateTotalDeficit`).
  4. `settleNetDeficit(uint256 cycleId)`:
     - Requires `state == CLOSED`, `block.timestamp <= settlementDeadline`, and active `cToken.isOperator`.
     - Tracks `_depositedByParticipant[cycleId][msg.sender]` via `FHESafeMath.tryIncrease` alongside `_poolBalance`, `remainingDeficit`, and `_totalRemainingDeficit`.
  5. `requestCycleSolventAudit(uint256 cycleId)` & `finalizeCycle(...)`:
     - Publicly audits ONLY `FHE.and(zeroRemaining, FHE.not(deficitOverflow))`, verifies `FHE.checkSignatures(...)`, requires `isSolvent == true`, and transitions `CLOSED -> SETTLED`.
  6. `claimNetSurplus(uint256 cycleId)`:
     - Strictly requires `state == SETTLED` (blocking premature FIFO bank-runs during `CLOSED`), transfers `remainingSurplus` via `FHESafeMath.tryDecrease`.
  7. `cancelExpiredCycle(uint256 cycleId)` & `refundCancelledDeposit(uint256 cycleId)`:
     - Permissionless cancellation once `state == CLOSED && block.timestamp >= settlementDeadline`, transitioning `CLOSED -> CANCELLED` (mutually exclusive with `SETTLED`). Honest debtors recover exact `_depositedByParticipant` escrow via idempotent `computeEscrowRefund` (double refund transfers `0`).

### `ConfidentialUsdtMock.sol` & `UsdtMockToken.sol`
- `UsdtMockToken`: Standard 18-decimal BEP-20 test token (`Mock Tether USD`, `USDT`) for local Hardhat E2E testing of wrapping/unwrapping.
- `ConfidentialUsdtMock`: `ERC7984ERC20Wrapper` + `ZamaBscConfig` wrapping `UsdtMockToken` with automatic `rate() = 10^12` (`18 -> 6` decimals) to keep encrypted balances safely inside `euint64` (`max ~1.84 * 10^13` USDT with 6 decimals).

---

## 3. Security & CSP Architecture

- **Vite Bundler:** Eliminates Webpack WASM loader bugs (`__wbindgen_malloc is not defined`).
- **Headers (`server.headers` & `preview.headers`):**
  - `Content-Security-Policy`: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; worker-src 'self' blob:; connect-src 'self' https://bsc-testnet-rpc.publicnode.com https://bsc-testnet.bnbchain.org https://relayer.testnet.zama.org https://zama-mpc-testnet-public-efd88e2b.s3.eu-west-1.amazonaws.com https://ethereum-sepolia-rpc.publicnode.com; img-src 'self' data:; font-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'`
  - `X-Frame-Options: DENY`
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: no-referrer`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`
- **RAM-Only Secrets:** Transport private keys and ephemeral decryption buffers live strictly in volatile `Uint8Array` memory and are zeroed (`fill(0)`) on lock/unmount/tab-reset or explicit `Zeroize RAM`.
- **CSV / Markdown Export Sanitization:** All CSV string cells starting with `=`, `+`, `-`, `@`, `\t`, `\r`, `\v`, or `\ufeff` (even after leading whitespace) are prefixed with `'`, and Markdown cells escape `<`, `>`, `&`, `` ` ``, `|`, `[`, `]`, and control characters.
