# ClearMesh

**Confidential Multilateral Netting & Clearinghouse for ERC-7984 cUSDT on BNB Smart Chain**

ClearMesh eliminates counterparty graph leakage and locks 3x–29x less settlement liquidity by running CLS-style multilateral netting homomorphically inside Zama FHEVM (`@fhevm/solidity` + `@zama-fhe/sdk`). Market makers, OTC desks, and sub-DAO treasuries submit encrypted bilateral payables (`externalEuint64`) in $O(1)$ HCU per obligation, net positions inside the clearinghouse without any participant observing bilateral edges or counterparty balances, and settle one encrypted net transfer per participant.

---

## Core Architecture & Zama 2026 Compliance

| Component | Stack / Verified Address | Purpose |
|---|---|---|
| Clearinghouse Core & Wave 2.1 Security Extensions | `contracts/ClearMeshClearinghouse.sol`, `ClearMeshMarginExtension.sol`, `ClearMeshAuditExtension.sol`, `ClearMeshStorage.sol`, `ClearMeshFheLib.sol`, `IClearMeshClearinghouse.sol` (`ZamaBscConfig`) | $O(1)$ encrypted inflow/outflow accumulation, branchless `FHE.ge`/`FHE.select` netting, opt-in & token-scoped margin locks (`HB-21`), cycle-isolated 4-tier FHE default waterfall (`HB-20`/`HB-22`), 3-phase CLS settlement/waterfall/cancel windows (`HB-23`), anti-silent-failure `_legFundedOk`, scoped single-edge auditor `FHE.allow`, and KMS macro proofs |
| Token Wrapper & Mock | `contracts/ConfidentialUsdtMock.sol`, `contracts/UsdtMockToken.sol` | OZ `ERC7984ERC20Wrapper` (`18 <-> 6` decimal rate `10^12`, `euint64`-safe) + `ZamaBscConfig` |
| Live BSC Testnet 97 Anchor | `cUSDCMock`: `0xbD875FBC6048461f703691793049Da082CeF9e78` | Live ERC-7984 mock verified on BSC Testnet Chain ID `97` (`6` decimals) |
| Live Zama Registry (BSC 97) | `WrappersRegistry`: `0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43` | Live token-wrapper registry verified on Chain ID `97` |
| Client FHE SDK | `@zama-fhe/sdk` (`createConfig`, `bscTestnet`, `web()`) | Web Worker encryption, EIP-712 `userDecrypt`, RAM-only credential lifecycle |
| Frontend Workstation | Vite + React + TypeScript + Tailwind CSS (Local `:3006`) | 4 institutional tabs (`cUSDT Shield Vault`, `Encrypted Payables Desk`, `FHE Netting & Private Position`, `Atomic Net Settlement`) + `Unlock Desk Session (1 Permit)` ($O(1)$ session unlock) + `Ctrl/Cmd+K` Palette |

### Avoiding the 6 Zama 2026 FHEVM Pitfalls
1. **BSC Config Inheritance:** Uses `ZamaBscConfig` from `@fhevm/solidity/config/ZamaConfig.sol` (`@fhevm/solidity >= 0.14.9`), routing Chain ID `97` (`ACL 0x9Adac8...ac36`, `Coprocessor 0x24f6bB...ce08`, `KMSVerifier 0x1F7CAD...cdcB`), Chain ID `56` (BSC Mainnet), and `31337` (Hardhat) — never `ZamaEthereumConfig` (which reverts `ZamaProtocolUnsupported` on BSC).
2. **Modern SDK Only:** Exclusively imports `@zama-fhe/sdk` (`@zama-fhe/sdk/chains` `bscTestnet`, `@zama-fhe/sdk/viem`, `@zama-fhe/sdk/web`) — zero usage of deprecated `@zama-fhe/relayer-sdk`.
3. **ACL Re-Granting After Every Homomorphic Write:** Every `FHE.add`, `FHE.sub`, `FHE.select`, and `FHESafeMath` transition calls `FHE.allowThis(...)` and `FHE.allow(..., owner)` on the new handle.
4. **$O(1)$ HCU & Zero Ciphertext Branching:** `submitEncryptedPayable` accumulates encrypted `outflow[debtor]` and `inflow[creditor]` in $O(1)$ HCU (`0` loops); `closeCycle` nets each desk in $O(N)$ linear passes via branchless `FHE.ge` + `FHE.select`.
5. **Bounded Operator & Strict Privacy:** Enforces short-expiry `setOperator` windows and **never** calls `FHE.makePubliclyDecryptable` on individual balances, bilateral edges, or participant net positions.
6. **Vite-First Bundle & Hardened CSP:** Bundled with Vite (avoiding Webpack `__wbindgen_malloc` failures), emitting `worker-src 'self' blob:`, `script-src 'self' 'wasm-unsafe-eval'`, `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and exact `connect-src` origins (no `*` wildcards).

---

## Quick Start (Local Mode Only)

```powershell
npm install
npm run compile:contracts
npm run test:contracts
npm test
npm run bench
npm run build
npm run preview -- --port 3006
```

## Documentation Index

- [Product Requirements (`docs/PRD.md`)](docs/PRD.md)
- [Theory & Prior Art (`docs/THEORY_AND_PRIOR_ART.md`)](docs/THEORY_AND_PRIOR_ART.md)
- [System Architecture (`docs/ARCHITECTURE.md`)](docs/ARCHITECTURE.md)
- [Formal Invariants & Adversarial Proofs (`docs/FORMAL_INVARIANTS.md`)](docs/FORMAL_INVARIANTS.md)
- [Benchmarks & Speedup Proofs (`docs/BENCHMARKS_AND_PROOFS.md`)](docs/BENCHMARKS_AND_PROOFS.md)
- [Local Operations Runbook (`docs/RUNBOOK.md`)](docs/RUNBOOK.md)
- [Scaling & Operations (`docs/SCALING_AND_OPERATIONS.md`)](docs/SCALING_AND_OPERATIONS.md)
