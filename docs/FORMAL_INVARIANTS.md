# Formal Invariants & Adversarial Counterexamples — ClearMesh

## 1. Implicit Mathematical & Cryptographic Invariants (`IMP-1..12`)

Every invariant below is verified by `fast-check` property-based tests (`>= 500` runs per property) in `tests/invariants.prop.test.ts` AND enforced on-chain in Solidity/Hardhat tests in `test-contracts/ClearMeshClearinghouse.test.ts`.

| ID | Invariant Statement | Formal Expression | Enforcement Layer |
|---|---|---|---|
| **IMP-1** | **Zero-Sum Multilateral Conservation** | $\sum_{i \in D} |\text{net}_i| = \sum_{j \in C} \text{net}_j \land \text{residual} = 0n$ | `nettingSolver.ts` + `ClearMeshClearinghouse.sol` |
| **IMP-2** | **Capital Efficiency & Liquidity Bounds** | $0n \le \text{netVolume} \le \text{grossVolume}$; if $\text{netVolume} > 0n$, $\text{multiplier} = \text{grossVolume} / \text{netVolume} \ge 1$ | `nettingSolver.ts` + `invariants.ts` |
| **IMP-3** | **Strict ACL Non-Interference** | $\forall h \in \text{Handles}, \forall p \notin \text{ACL}(h): \text{canDecrypt}(h, p) = \text{false}$ (and `makePubliclyDecryptable` never called on private balances or edges) | `aclAndHcu.ts` + `ClearMeshClearinghouse.sol` |
| **IMP-4** | **`euint64` Bounded Arithmetic & Overflow Guard** | $\forall x: 0n \le x \le 2^{64}-1$; addition overflows are rejected or atomically rolled back on **both** debtor outflow & creditor inflow simultaneously | `bigintMath.ts` + `FHESafeMath` atomic rollback |
| **IMP-5** | **O(1) HCU Per Payable Submission Bound** | $\text{HCU}(\text{submitEncryptedPayable}) \le \text{HCU}_{\max}^{\text{tx}}$ constant independent of participant count $N$ or edge count $E$ | `aclAndHcu.ts` + Hardhat `fhevm.computeTransactionHCU` |
| **IMP-6** | **Short-Expiry Operator Bounds** | `until > now` and `until <= now + MAX_OPERATOR_TTL_SECONDS` (`86400s`); expired operators fail `isOperator` | `bigintMath.ts` + `ClearMeshClearinghouse.sol` |
| **IMP-7** | **Exact BigInt 6/18 Decimal Scaling** | $\text{wrap}(a_{18}) \to q_6 = a_{18} / 10^{12}$, remainder $a_{18} \bmod 10^{12}$ preserved without precision drift or IEEE-754 float rounding | `bigintMath.ts` + `ConfidentialUsdtMock.sol` |
| **IMP-8** | **CSV Formula Injection Immunity** | Any CSV field beginning with `=`, `+`, `-`, `@`, `\t`, `\r`, `\v`, `\ufeff` (including after leading spaces) is neutralized via leading `'` and RFC-4180 quoting | `exportAudit.ts` |
| **IMP-9** | **Markdown & JSON Injection Immunity** | Markdown cells escape `<`, `>`, `&`, `` ` ``, `|`, `[`, `]`; JSON serializer rejects prototype keys (`__proto__`, `constructor`, `prototype`) and emits pure deterministic payloads | `exportAudit.ts` |
| **IMP-10** | **Cycle State Monotonicity & Anti-Double-Settle** | Transitions follow `OPEN -> CLOSED -> SETTLED` only; `remainingDeficit` and `remainingSurplus` cannot go negative and idempotent retries transfer `0n` | `clearingSession.ts` + `ClearMeshClearinghouse.sol` |
| **IMP-11** | **RAM-Only Secret Zeroization** | Sensitive key material (`Uint8Array`) overwrites every byte to `0` upon `zeroizeBuffer()`, leaving `every(b => b === 0)` and zero secrets in `StorageAdapter` | `storageAdapter.ts` |
| **IMP-12** | **No Self-Obligation & Duplicate-Participant Guard** | $\forall (u, v): u \neq v$, participant sets deduplicated, `address(0)` rejected | `nettingSolver.ts` + `ClearMeshClearinghouse.sol` |

---

## 2. Adversarial Regression Counterexamples (`HB-*`)

Each discovered failure mode or edge case is locked permanently into property tests and contract unit tests:

- **`HB-1` (Asymmetric Overflow Breaks Conservation):** If an adversarial payable causes `inflow[creditor]` to overflow `uint64` while `outflow[debtor]` does not (or vice versa), updating one without the other breaks $\sum \text{inflow} = \sum \text{outflow}$. **Lock:** Atomic `FHE.and(okOut, okIn)` rollback across both accumulators.
- **`HB-2` (Whitespace-Padded CSV Formula Payload):** `"  =cmd|'/C calc'!A0"` evades naive `startsWith('=')` checks in Excel/LibreOffice. **Lock:** Test leading-whitespace / `\v` / `\ufeff` triggers and verify `'` prefixing inside `sanitizeCsvCell`.
- **`HB-3` (18-to-6 Decimal Precision Truncation Loss):** Wrapping `1_500_000_000_001` wei (18 decimals) into 6-decimal `euint64` loses `1` wei unless remainder is tracked or rejected. **Lock:** Explicit remainder reporting (`wrapQuote18To6`) and BigInt exactness check (`q * 10^12 + rem === input`).
- **`HB-4` (Mid-Cycle Creditor Inflow Leakage):** Allowing a creditor to decrypt `inflow[creditor]` before `closeCycle` reveals individual bilateral tx sizes if a cycle only has one incoming tx. **Lock:** Mid-cycle `inflow` keeps `allowThis` only; participants decrypt only their netted outcome after `closeCycle`.
- **`HB-5` (0-Balance Debtor Griefing Settlement Lock):** Setting `settled = true` blindly when `ERC7984.confidentialTransferFrom` silently transfers `0` allows a debtor with insufficient balance to lock out settlement. **Lock:** Track encrypted `remainingDeficit` and `poolBalance` with `FHESafeMath.tryDecrease` so creditors can never draw unbacked funds and debtors retain exact unpaid obligation until funded.
- **`HB-6` (Prototype Pollution in Audit Certificate Rehydration):** Malicious JSON payloads with `__proto__` or `constructor` keys pollute parsed descriptors. **Lock:** Null-prototype / explicit schema allowlist validation.
- **`HB-7` (Stale Async RPC Race Condition):** Switching RPC or triggering parallel verification resolves out-of-order responses onto newer UI state. **Lock:** `AbortController` + monotonic `reqIdRef` counter gating every state commit.
