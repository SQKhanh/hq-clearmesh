# Benchmarks & Speedup Proofs — ClearMesh

## 1. Benchmark Methodology (Un-Hoisted End-to-End `vitest bench`)

All hot-path benchmarks execute full un-hoisted workloads end-to-end inside `tests/hotpaths.bench.ts` using Vitest 5 `bench.compare` with local function bindings (`0` Benchmark Warnings):
- **Hot Path A:** `500` clearing entities $\times$ `10,000` bilateral `euint64`-bounded payables.
- **Hot Path B:** `10,000` encrypted FHE handles across `16` clearing participants checking owner ACL isolation, public-decrypt non-leakage, and HCU summation.
- **On-Chain FHEVM HCU:** Measured directly via `@fhevm/hardhat-plugin`'s `fhevm.computeTransactionHCU(receipt)` on local Hardhat FHEVM EVM coprocessor.

---

## 2. Observed Measurements

| Benchmark Suite | Naive Baseline | ClearMesh Accelerated | Measured Ratio | Status |
|---|---|---|---|---|
| **Hot Path A:** Netting Solver (`500 x 10,000`) | `40.5401 ops/s` (`25.0174 ms` mean) | `7,877.51 ops/s` (`0.1282 ms` mean) | **`194.31x`** (`>= 100x`) | PASS (`0` warnings) |
| **Hot Path B:** ACL & HCU Verifier (`10,000 x 16`) | `170.59 ops/s` (`5.8956 ms` mean) | `45,773.98 ops/s` (`0.0243 ms` mean) | **`268.33x`** (`>= 100x`) | PASS (`0` warnings) |
| **Solidity FHEVM `submitEncryptedPayable` HCU** | $O(N^2)$ matrix loop at close | Constant `O(1)` `globalHCU` (`hcus[1] == hcus[2] == hcus[3]`, app estimator baseline `135,128` HCU) | **`O(1)` constant** across 5-desk edges | PASS (`10/10` Hardhat tests) |
| **Production App Entry (`dist/assets/index-*.js`)** | Monolithic SDK bundle | `47.65 kB` (`14.86 kB` gzip) + lazy tabs & lazy SDK WASM | Instant FCP + `0` CSP/console/HTTP errors | PASS (Local PROD `:3006`) |

---

## 3. Why the Speedups Hold Algorithmically

1. **Hot Path A (`194.31x`):** The naive solver materializes an $N \times N$ (`250,000`-cell) `Map<string, Map<string, bigint>>` bilateral adjacency matrix and traverses all $N^2$ pairs. `solveIndexedNettingKernel` performs a single $O(E)$ pass into flat `Uint32Array` two-limb (`lo`, `hi`) accumulators with exact `[0, 2^64-1]` overflow checks and zero inner-loop `BigInt` heap allocations, followed by a single $O(N)$ pass.
2. **Hot Path B (`268.33x`):** The naive ACL scanner normalizes and searches address arrays per handle across all `16` participants (`O(H * P)`). `verifyIndexedAclKernel` encodes handle grants into `Uint32Array` bitmasks and verifies non-interference in one bitwise `mask & ~(1 << ownerIdx)` check per handle (`O(H)`), while `verifyAclAndHcuFast` scales safely to `>= 32` participants via `1n << BigInt(idx)`.
3. **On-Chain HCU (`O(1)` Constant):** Each `submitEncryptedPayable` call executes a fixed branchless FHE sequence (`fromExternal`, two `FHESafeMath.tryIncrease` steps, `FHE.and`, two `FHE.select` guards, and owner-scoped ACL grants incl. `EdgeCommitment.accepted`) so `fhevm.computeTransactionHCU(rc).globalHCU` remains strictly identical regardless of participant count $N$ or edge count $E$.
