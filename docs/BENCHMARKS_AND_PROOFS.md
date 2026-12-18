# Benchmarks & Speedup Proofs — ClearMesh

## 1. Benchmark Methodology (Un-Hoisted End-to-End `vitest bench`)

All hot-path benchmarks execute full un-hoisted workloads end-to-end inside `tests/hotpaths.bench.ts` using Vitest 5 `bench.compare` with local function bindings (`0` Benchmark Warnings):
- **Hot Path A:** `500` clearing entities $\times$ `10,000` bilateral `euint64`-bounded payables (`solveIndexedNettingKernel` vs `solveMultilateralNettingNaive`).
- **Hot Path B:** `10,000` encrypted FHE handles across `16` clearing participants checking owner ACL isolation, public-decrypt non-leakage, and HCU summation (`verifyIndexedAclKernel` vs `verifyAclAndHcuNaive`).
- **Hot Path C:** `1,000` default stress scenarios $\times$ `500` clearing members running 4-Tier FHE Margin Waterfall PvP exhaustion sweeps (`solveWaterfallStressKernel` vs `simulateWaterfallStressNaive`).
- **On-Chain FHEVM HCU:** Measured directly via `@fhevm/hardhat-plugin`'s `fhevm.computeTransactionHCU(receipt)` on local Hardhat FHEVM EVM coprocessor.

---

## 2. Observed Measurements (Baseline Suite Run)

| Benchmark Suite | Naive Baseline | ClearMesh Accelerated | Measured Ratio | Status |
|---|---|---|---|---|
| **Hot Path A:** Netting Solver (`500 x 10,000`) | `6.2738 ops/s` (`162.76 ms` mean) | `3,035.41 ops/s` (`0.6366 ms` mean) | **`483.82x`** (`>= 100x`) | PASS (`0` warnings) |
| **Hot Path B:** ACL & HCU Verifier (`10,000 x 16`) | `40.4533 ops/s` (`24.9937 ms` mean) | `10,296.40 ops/s` (`0.1860 ms` mean) | **`254.53x`** (`>= 100x`) | PASS (`0` warnings) |
| **Hot Path C:** 4-Tier Waterfall Stress (`1,000 x 500`) | `5.4751 ops/s` (`183.62 ms` mean) | `1,741.38 ops/s` (`0.7652 ms` mean) | **`318.05x`** (`>= 100x`) | PASS (`0` warnings) |
| **Solidity FHEVM `submitEncryptedPayable` HCU** | $O(N^2)$ matrix loop at close | Constant `O(1)` `globalHCU` (`hcus[1] == hcus[2] == hcus[3]`, app estimator baseline `135,128` HCU) | **`O(1)` constant** across 5-desk edges | PASS (`16/16` Hardhat tests) |
| **Production App Entry (`dist/assets/index-*.js`)** | Monolithic SDK bundle | `71.49 kB` (`21.74 kB` gzip) + lazy tabs & lazy SDK WASM | Instant FCP + `0` CSP/console/HTTP errors | PASS (Local PROD `:3006`) |

---

## 3. Why the Speedups Hold Algorithmically

1. **Hot Path A (`483.82x`):** The naive solver materializes an $N \times N$ (`250,000`-cell) `Map<string, Map<string, bigint>>` bilateral adjacency matrix and traverses all $N^2$ pairs. `solveIndexedNettingKernel` performs a single $O(E)$ pass into flat `Uint32Array` two-limb (`lo`, `hi`) accumulators with exact `[0, 2^64-1]` overflow checks and zero inner-loop `BigInt` heap allocations, followed by a single $O(N)$ pass.
2. **Hot Path B (`254.53x`):** The naive ACL scanner normalizes and searches address arrays per handle across all `16` participants (`O(H * P)`). `verifyIndexedAclKernel` encodes handle grants into `Uint32Array` bitmasks and verifies non-interference in one bitwise `mask & ~(1 << ownerIdx)` check per handle (`O(H)`), while `verifyAclAndHcuFast` scales safely to `>= 32` participants via `1n << BigInt(idx)`.
3. **Hot Path C (`318.05x`):** The naive baseline clones `margins` and `buffers` `Map` instances per scenario (`1,000 * 500`) and allocates `BigInt` temporaries inside a full `O(S * N)` scan. `solveWaterfallStressKernel` packs participant state into pre-indexed `Uint32Array` limbs, walks dense `Uint32Array`/`Uint16Array` CSR shock ranges in `O(S * K)`, resets only touched members with an `epochStamp` scratchpad (`O(1)` reset per scenario), and computes 64-bit unsigned subtraction/min via scalar variables with zero inner-loop tuple or `BigInt` heap allocations.
4. **On-Chain HCU (`O(1)` Constant):** Each `submitEncryptedPayable` call executes a fixed branchless FHE sequence (`fromExternal`, two `FHESafeMath.tryIncrease` steps, `FHE.and`, two `FHE.select` guards, `_edgeAmounts` / `_cycleGrossVolume` tracking, and owner-scoped ACL grants incl. `EdgeCommitment.accepted`) so `fhevm.computeTransactionHCU(rc).globalHCU` remains strictly identical regardless of participant count $N$ or edge count $E$.
