# Product Requirements Document (PRD) — ClearMesh

## 1. Problem Statement & Target Customer

### Target Customer
1. **Institutional Market Makers & Proprietary Desks** settling cross-venue inventory imbalances across multiple counterparties on BNB Smart Chain.
2. **OTC Desks & Liquidity Syndicates** clearing multi-leg stablecoin payables inside fixed daily or hourly settlement windows.
3. **Sub-DAO & Protocol Treasury Networks** executing recurring cross-unit reimbursements and vendor payouts.

### Failure Mode When Public
- **Topology & Strategy Leakage:** Posting bilateral obligations (`A -> B: $10,000`, `B -> C: $9,800`, `C -> A: $9,500`) in plaintext reveals active trading relationships, directional flow, inventory stress, and desk margins to competitors and MEV searchers.
- **Capital Lockup Without Netting:** Settling each bilateral leg gross requires **$29,300** of pre-funded liquidity across the three desks. With multilateral netting, the bilateral flows resolve strictly to three single net transfers:
  - `A`: inflow `$9,500`, outflow `$10,000` => Net **-$500**
  - `B`: inflow `$10,000`, outflow `$9,800` => Net **+$200**
  - `C`: inflow `$9,800`, outflow `$9,500` => Net **+$300**
  - Total gross volume = `$29,300`; Total net deficit funded = `$500`; Total net surplus claimed = `$200 + $300 = $500`.
  - **Capital Efficiency Multiplier:** `29,300 / 500 = 58.6x` gross volume settled per unit of net liquidity (or `29,300 / 1,000 = 29.3x` gross-to-two-sided net turnover)! Even typical non-circular OTC cycles achieve **3x–10x** capital release.

## 2. Why Zama FHEVM Is Mandatory

| Alternative | Bilateral Privacy | Async Multi-Party Accumulation | Single-Chain Non-Interactive Netting | Verdict |
|---|---|---|---|---|
| Plaintext Smart Contract | None | Yes | Yes | Exposes counterparty graph & margins |
| Commit-Reveal | Broken at reveal | Delayed | Reveals all legs | Fails commercial secrecy |
| Pairwise ZK Proofs | Pairwise only | No shared hidden state | Cannot net $N$-party cycle without revealing graph to coordinator | Coordinator sees private payables |
| **Zama FHEVM (`euint64`)** | **End-to-end encrypted** | **$O(1)$ homomorphic state updates** | **Branchless `FHE.ge` + `FHE.select` per participant** | **Only non-custodial zero-leak solution** |

## 3. Core User Flows (4 Tabs + `Cmd/Ctrl+K` Palette)

1. **Tab 1 — `cUSDT Shield Vault`**
   - Live BSC Testnet Chain ID `97` connection check (`https://bsc-testnet-rpc.publicnode.com`) verifying `cUSDCMock` (`0xbD875FBC6048461f703691793049Da082CeF9e78`) and `ConfidentialTokenWrappersRegistry` (`0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43`), plus `@zama-fhe/sdk` `bscTestnet` preset inspection.
   - Wrap / Unwrap BEP-20 USDT (`18` decimals) <-> ERC-7984 `cUSDT` (`6` decimals, exact BigInt scaling).
   - **Short-Expiry `setOperator` & Pre-Flight Check:** `Operator Armed until HH:MM` vs `Expired — Re-arm Before Settlement` (`15m`, `1h`, `24h` max cap, instant revocation).
   - **Confidential Margin Collateral Vault (`MarginEscrowCard`):** Post confidential Tier-1 Initial Margin, Tier-2 Excess Buffer, and Tier-3 Mutualized Default Reserve contributions (masked until unlocked).
   - **Single-Signature $O(1)$ Session Permit:** Top-bar & vault `"Unlock Desk Session (1 Permit)"` unlocks Vault `cUSDT`, Margin/Buffer, Owned Bilateral Edges, Net Position, and Leg Verification in volatile RAM via 1 session permit (while keeping peers `ACL_SEALED`), with atomic **Zeroize RAM** wipe.

2. **Tab 2 — `Encrypted Payables Desk`**
   - Configure or join a Clearing Cycle (`3` to `6` desks, max `16` per cycle on-chain).
   - Encrypt payable amount client-side via `@zama-fhe/sdk` TFHE Web Worker (`externalEuint64` + `inputProof`) and build `submitEncryptedPayable` calldata.
   - Real-time **HCU Transaction Budget** gauge showing constant $O(1)$ HCU per submission (`135,128` HCU baseline) vs quadratic $O(N^2)$ failure threshold.
   - **Anonymous Commitment Graph** displaying ciphertext handles (`0x...`), `Proof Provenance`, and active desk's `"My Amount (Permit)"` ONLY on owned debtor/creditor legs (peer edges remain strictly `[Encrypted euint64 · 0x...]`).

3. **Tab 3 — `FHE Netting & Private Position`**
   - Close clearing cycle (`closeCycle`) computing homomorphic `isCreditor = FHE.ge(inflow, outflow)` and `netAmount = FHE.select(...)`.
   - **Per-Entity Private Decryption:** Each desk decrypts strictly its own `netAmount` & direction.
   - **ACL Isolation Matrix Verifier:** Proves `FHE.isAllowed(handle, participant) === true` for the owner and `ACL_DENIED` (`false`) for every non-owner entity.
   - **Interactive Canvas Capital Efficiency Chart:** Visualizes Gross Volume vs Net Liquidity Required and Capital Efficiency Multiplier across cycle participants (with unrevealed bars & hovers redacted as `SEALED`).

4. **Tab 4 — `Atomic Net Settlement`**
   - Net debtors execute single-tx `settleNetDeficit` (verifying `ERC-7984 Leg Verify`: `VERIFIED (paid == due)` vs `SILENT-0 DEFAULT` protection against silent 0-value ERC-7984 transfers); net creditors claim via `claimNetSurplus` strictly after `SETTLED` audit.
   - **Zero-Sum & KMS Macro Efficiency Attestation:** Verifies $\sum \text{deficits} = \sum \text{surpluses}$ with `0` micro-USDT residual alongside public KMS-signed macro metrics (`clearSolvent`, `grossVolume`, `netVolume` with `0` private handles exposed).
   - **Interactive Stress-Test Default Waterfall (`WaterfallStressCard`):** Branchless 4-Tier simulation (`Tier 1 Defaulter Margin -> Tier 2 Excess Buffer -> Tier 3 Mutualized Reserve -> Tier 4 HB-11 Cancel/Refund`) + `1,000`-scenario Hot Path C CSR Monte Carlo sweep while preserving peer `ACL_SEALED` isolation.
   - **Scoped Auditor Selective Disclosure (`AuditorDisclosureCard`):** Single-edge debtor/creditor `grantAuditorReadAccess` (`FHE.allow`) + Auditor View Inspector proving ungranted edges return `ACL_DENIED`.
   - **Hardened Audit Certificate Export:** JSON, CSV (formula-injection neutralized), Markdown (HTML-escaped), and Printable Certificate view, alongside BscScan Testnet 97 verification links.

## 4. Non-Functional & Security Requirements

- **100% Local-Only Execution:** Zero external DBs, zero remote deploys, zero CI/CD, single preview port `3006` cleanly terminated after verification.
- **Strict Clean Architecture:** Every source and contract file `<= 300` LOC, `0` circular dependencies, `0` horizontal packing, `0` AI-slop tells, `0` production dependency CVEs.
- **Hardened CSP & Browser Security:** Zero `'unsafe-eval'`, zero `'unsafe-inline'` in `script-src`, zero `*` in `connect-src`, `worker-src 'self' blob:`, `frame-ancestors 'none'`, RAM-only secret buffer with explicit `Uint8Array.fill(0)` zeroization.
