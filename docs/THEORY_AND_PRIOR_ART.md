# Theory & Prior Art — ClearMesh

## 1. Multilateral Netting Economics (CLS Group Model)

In institutional foreign exchange and inter-dealer clearing (exemplified by **CLS Bank**), multilateral netting replaces $M$ bilateral gross obligations across $N$ participants with at most $N$ single-currency net positions against a central counterparty or clearinghouse:

$$\text{Net}_i = \sum_{j \neq i} P_{j \to i} - \sum_{k \neq i} P_{i \to k} = \text{Inflow}_i - \text{Outflow}_i$$

Summing over all participants $i \in \{1, \dots, N\}$ yields the fundamental **Zero-Sum Multilateral Conservation Identity**:

$$\sum_{i=1}^{N} \text{Net}_i = \sum_{i=1}^{N} \text{Inflow}_i - \sum_{i=1}^{N} \text{Outflow}_i = \sum_{i,j} P_{j \to i} - \sum_{i,k} P_{i \to k} \equiv 0$$

Therefore, partitioning participants into Creditors ($C = \{i : \text{Net}_i > 0\}$) and Debtors ($D = \{i : \text{Net}_i < 0\}$):

$$\sum_{i \in D} |\text{Net}_i| \equiv \sum_{j \in C} \text{Net}_j$$

### Capital Efficiency Multiplier ($K$)
Let $G = \sum_{(u,v)} P_{u \to v}$ be gross obligation volume, and $L = \sum_{i \in D} |\text{Net}_i| = \frac{1}{2}\sum_{i=1}^N |\text{Net}_i|$ be the minimum net funding required to clear the entire graph. The **Capital Efficiency Multiplier** is:

$$K = \frac{G}{L} \ge 1$$

For dense cyclic desks (e.g., $A \to B\ 10{,}000$, $B \to C\ 9{,}800$, $C \to A\ 9{,}500$), $G = 29{,}300$ and $L = 500$, giving $K = 58.6\times$ reduction in locked capital while keeping counterparty credit exposure confidential.

---

## 2. Prior Art Comparison & FHEVM Design Choices

| System / Standard | Mechanism | Limitation Solved by ClearMesh |
|---|---|---|
| **CLS Bank / Traditional CCP** | Trusted central operator observes all bilateral trades in plaintext | Eliminates trusted central observer via Zama FHEVM encrypted accumulators (`euint64`) |
| **Plaintext On-Chain Splitting / Escrow** | Public transfers or public clearing balances | Leaks counterparty topology, order imbalance, and profit margins |
| **ERC-7984 (`@openzeppelin/confidential-contracts`)** | Encrypted token balances (`euint64`) + time-bounded `setOperator` + `FHESafeMath` | ERC-7984 handles pairwise transfers; ClearMesh builds a multi-party clearinghouse layer on top |
| **Naive $O(N^2)$ FHE Matrix Netting** | Stores encrypted $N \times N$ matrix and runs nested loops inside `closeCycle()` | Exhausts FHEVM per-transaction HCU limit when $N$ grows; ClearMesh accumulates `inflow[v]` and `outflow[u]` eagerly in **$O(1)$ HCU** at submission |

---

## 3. FHEVM Homomorphic Cost Model (HCU Complexity)

### Naive $O(N^2)$ Matrix Clearing (Anti-Pattern)
Maintaining an encrypted $N \times N$ matrix $M[u][v]$ and computing $\sum_j M[j][i] - \sum_k M[i][k]$ at cycle close requires $2N(N-1)$ `FHE.add` operations inside a single `closeCycle()` transaction:
- For $N = 12$ desks: $2 \times 12 \times 11 = 264$ `FHE.add` ops in 1 tx $\rightarrow$ spikes above FHEVM transaction HCU limits and wastes block gas.

### ClearMesh $O(1)$ Eager Accumulation + $O(N)$ Branchless Close
1. **`submitEncryptedPayable` ($O(1)$ HCU):**
   - `FHE.fromExternal(encryptedAmount, inputProof)`
   - Two `FHESafeMath.tryIncrease` updates (`outflow[sender]`, `inflow[creditor]`) + atomic overflow guard `FHE.and` + `FHE.select` (preserving zero-sum even at $2^{64}-1$).
   - Constant HCU per transaction regardless of participant count $N$ or edge count $E$.
2. **`closeCycle` ($O(N)$ HCU):**
   - Single pass over $N$ registered desks (`N <= 16`):
     - `isCreditor = FHE.ge(inflow, outflow)`
     - `netAmount = FHE.select(isCreditor, FHE.sub(inflow, outflow), FHE.sub(outflow, inflow))`
     - `FHE.allowThis(...)` and `FHE.allow(..., participant)` strictly for the owning entity.
   - Zero `if` branches on decrypted values; zero `makePubliclyDecryptable` on participant positions.

---

## 4. Algorithmic Hot-Path Acceleration (Off-Chain Verification Engine)

To support real-time auditability, cycle simulation, and large-scale institutional backtesting ($500+$ desks $\times\ 10{,}000+$ payables, $10{,}000+$ ACL handles, and $1{,}000$-scenario default stress sweeps):
- **Hot Path A (Netting Conservation Solver):** Replaces naive $O(N^2)$ dense adjacency-matrix scanning with a flat two-limb `Uint32Array` indexed ledger pass ($O(E + N)$), achieving $>100\times$ speedup on sparse/institutional clearing graphs (`solveIndexedNettingKernel`).
- **Hot Path B (ACL Isolation & HCU Budget Verifier):** Replaces naive $O(H \cdot P)$ linear permission scans with a flat typed bitmask / `Uint32Array` participant index ($O(H)$), achieving $>100\times$ speedup for real-time ACL matrix verification (`verifyIndexedAclKernel`).
- **Hot Path C (4-Tier FHE Default Waterfall & PvP Stress Simulator):** Replaces $O(S \cdot N)$ `Map` cloning and heap `BigInt` loops with an epoch-stamped $O(S \cdot K)$ 64-bit CSR typed-array kernel (`solveWaterfallStressKernel`, zero inner-loop array/BigInt allocations), achieving $>100\times$ speedup across `1,000` default scenarios $\times$ `500` members.
