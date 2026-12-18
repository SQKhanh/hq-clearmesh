# Scaling & Production Operations — ClearMesh

## 1. Pluggable `StorageAdapter` Architecture (Local Now -> Enterprise Later)

ClearMesh decouples all non-secret UI state persistence behind the `StorageAdapter` interface (`src/adapters/storageAdapter.ts`):
- **Current Local Implementation:** `BrowserPreferenceAdapter` stores strictly non-secret UI preferences (theme `light | dark`, active clearing scenario selection) in `localStorage` under a versioned `clearmesh:v1:` namespace, while keeping all FHE transport keypairs, EIP-712 permits, and decrypted balances strictly in volatile RAM (`Uint8Array` zeroized via `zeroizeUint8Array()`).
- **Future Multi-Desk / Institutional Deployment:** Swap `BrowserPreferenceAdapter` with an encrypted IndexedDB or HSM-backed institutional session store without modifying `domain/`, `services/`, or `features/`. Never persist decryption permits or decrypted counterparty outputs in unencrypted browser storage or external unencrypted databases.

## 2. Mainnet Readiness (BSC Chain ID 56)

`ClearMeshClearinghouse` inherits `ZamaBscConfig` (`@fhevm/solidity@0.14.9`), which resolves coprocessor contracts automatically by `block.chainid`:
- **BSC Testnet (`97`):** Uses Zama testnet ACL `0x9Adac8...ac36`, Coprocessor `0x24f6bB...ce08`, KMSVerifier `0x1F7CAD...cdcB`.
- **BSC Mainnet (`56`):** Automatically binds to Zama BSC Mainnet ACL `0xf54F39596A0CADd7b6f3611053e710CC334f5bc9`, Coprocessor `0x2bD8708Aab9DE5D65f52E351893878e4D6a0db25`, and KMSVerifier `0x38956e8Cf7Fd93C1EC70740b14Ba81CB75cFa06F` without contract code changes.
- **Client SDK Switch:** Replace `bscTestnet` with a BSC Mainnet `FheChain` config + authenticated relayer URL (`auth` header/token via server proxy) in `src/adapters/zamaSdkClient.ts`.

## 3. Scaling HCU & Concurrent Clearing Cycles

- **Cycle Partitioning:** Capping `MAX_PARTICIPANTS = 16` per clearinghouse cycle bounds `closeCycle()` HCU strictly linearly ($O(N)$), preventing per-block or per-tx HCU ceiling exhaustion while allowing arbitrary desk count across sharded sub-cycles or hierarchical netting tiers.
- **Single-Signature Session Permits & Margin Lock Accounting:** ClearMesh consolidates $O(M)$ manual decryption requests into one EIP-712 KMS permit (`Unlock Desk Session (1 Permit)`) scoped strictly per signer perspective in volatile RAM, while tracking `activeCyclesCount` on-chain so unencumbered confidential margin can only be withdrawn cleanly between settled/cancelled cycles.
- **Batch Submission:** Market makers with high trade frequency can pre-net intra-desk bilateral sub-legs locally before submitting one encrypted net bilateral obligation per counterparty pair per cycle window.
- **Relayer Backpressure:** Async RPC/relayer calls route through `AbortController` cancellation + monotonic `reqIdRef` versioning so rapid desk switches or cycle refreshes never apply stale state or leak pending Web Worker memory.
