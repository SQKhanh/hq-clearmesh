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

### `ClearMeshClearinghouse.sol`, `ClearMeshMarginExtension.sol`, `ClearMeshAuditExtension.sol`, `ClearMeshStorage.sol`, `ClearMeshFheLib.sol` & `IClearMeshClearinghouse.sol` (`<= 300 LOC` each)
- **Inheritance:** `ClearMeshStorage` (`Impl.isAllowed` / `Impl.isPubliclyDecryptable` type-agnostic ACL inspection + typed `isBoolHandleAllowed`), `ZamaBscConfig` (`@fhevm/solidity/config/ZamaConfig.sol`), `ReentrancyGuard`, inherited linearly by `ClearMeshMarginExtension -> ClearMeshAuditExtension -> ClearMeshClearinghouse`.
- **State Machine & Wave 2.0 Protections:** `enum CycleState { OPEN, CLOSED, SETTLED, CANCELLED }`
  1. `createCycle(...)` / `createCycleWithWindow(..., settlementWindow)` & `optInToCycle(cycleId)`: Enforces `[MIN_SUBMISSION_WINDOW (60s), MAX_SUBMISSION_WINDOW (30d)]` (`InvalidSubmissionDeadline`) and `[MIN_SETTLEMENT_WINDOW, MAX_SETTLEMENT_WINDOW]`, registers up to `MAX_PARTICIPANTS = 16` unique addresses, auto-opts-in creator only if listed, and requires explicit `optInToCycle` from peers before incrementing `activeCyclesCount[p][cToken]` (`HB-21`).
  2. `submitEncryptedPayable(...)` / `submitApprovedPayable(...)`:
     - Calls `FHE.fromExternal` (or `FHE.isSenderAllowed`), requires `hasOptedIn` on both debtor & creditor (`ParticipantNotOptedIn`), stores `_edgeAmounts[cycleId][edgeIdx]` (`FHE.allowThis` + `FHE.allow` strictly for debtor & creditor), atomically accumulates `_outflow`, `_inflow`, and `_cycleGrossVolume` via `ClearMeshFheLib.safeAccumulatePair`.
  3. `closeCycle(uint256 cycleId)`:
     - Sets `settlementDeadline = close + settlementWindow` and `waterfallDeadline = settlementDeadline + settlementWindow` (**3-Phase CLS Schedule**), transitions to `CLOSED`, initializes `_legFundedOk`, computes branchless `isCreditor = FHE.ge(inflow, outflow)` and `netAmount` per participant with strict owner-only ACL, and tracks `_cycleInitialNetVolume` alongside `deficitOverflow`.
  4. `settleNetDeficit(uint256 cycleId)` (**Phase 1:** `[close, settlementDeadline)`):
     - Transfers `ERC-7984` `cUSDT` cleanly via `FHESafeMath.tryIncrease` on `_depositedByParticipant` and updates `_legFundedOk = FHE.or(prev, FHE.eq(actualTransferred, expectedDeficit))` to defeat silent `0`-transfers (`DepositUpdate` struct prevents `StackTooDeep`).
  5. `postMargin`, `fundCycleDefaultReserve`, `withdrawCycleDefaultReserve`, `withdrawUnencumberedMargin`, `executeDefaultWaterfall`, `restoreDefaultReserveOnCancel` (`ClearMeshMarginExtension.sol`):
     - Enforces token-scoped `activeCyclesCount[msg.sender][cToken] == 0` (`MarginLockedInActiveCycles`), isolates Tier-3 default funds strictly per `cycleId` (`_cycleDefaultFund[cycleId]`, `HB-20`), gates `executeDefaultWaterfall` strictly to opted-in participants/coordinator inside **Phase 2 `[settlementDeadline, waterfallDeadline)`** (`HB-23`), and enables idempotent LP reserve withdrawal via `withdrawCycleDefaultReserve(cycleId)` in `SETTLED` or `CANCELLED` (`HB-22`).
  6. `grantAuditorReadAccess(cycleId, edgeIndex, auditor)`:
     - Exclusively callable by that edge's debtor or creditor; grants `FHE.allow` to a single encrypted bilateral obligation (`_edgeAmounts[cycleId][edgeIndex]`), reverting `UnauthorizedAuditorGrant` for outsiders.
  7. `requestCycleMacroAudit` / `finalizeCycleWithMacroProof` & `requestCycleSolventAudit` / `finalizeCycle` (`ClearMeshAuditExtension.sol`):
     - Publicly decrypts ONLY the 3 aggregate handles `(clearSolvent, clearGrossVolume, clearNetVolume)`, verifies 3-handle `FHE.checkSignatures(...)`, releases opted-in cycle margin locks, and records `MacroAttestation` without exposing any individual participant balance or payable.
  8. `cancelExpiredCycle(uint256 cycleId)` & `refundCancelledDeposit(uint256 cycleId)` (**Phase 3:** `[waterfallDeadline, inf)`):
     - Permissionless cancellation once `state == CLOSED && block.timestamp >= waterfallDeadline`, transitioning `CLOSED -> CANCELLED`, releasing opted-in locks, auto-restoring Tier-3 reserve, and returning honest debtor escrow idempotently.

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
