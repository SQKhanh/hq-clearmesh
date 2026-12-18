# Local Operations Runbook — ClearMesh

## 1. Prerequisites (100% Local Mode)
- Node.js `>= 22.x` (`v26.2.0` verified) and npm `>= 10.x`
- No external database, no Docker, no cloud account, no mainnet private keys required
- Assigned local server port: **`3006`** exclusively

## 2. Standard Verification Sequence

```powershell
# 1. Dependency hygiene check (must report 0 vulnerabilities)
npm audit --omit=dev

# 2. Smart contract compilation & FHEVM Hardhat unit/security suite
npm run compile:contracts
npm run test:contracts

# 3. Static checks (ESLint <= 300 LOC, TypeScript strict, Dependency Cruiser, Hygiene, AI-Slop)
npm run lint
npm run typecheck
npm run check:arch
npm run check:hygiene
node e:\DEV\PROJECT\make.fun\superteam.fun\scripts\kill_ai_slop_scan.mjs src

# 4. Unit, Property-Based (fast-check >= 500 runs), and Hot-Path Benchmarks (>= 100x)
npm test
npm run bench

# 5. Production build & Local PROD preview on port 3006
npm run build
npm run preview -- --port 3006 --strictPort
```

## 3. Live BSC Testnet Chain ID 97 Verification Endpoints
- **RPC URL:** `https://bsc-testnet-rpc.publicnode.com` (fallback: `https://bsc-testnet.bnbchain.org`)
- **Zama Relayer (Testnet):** `https://relayer.testnet.zama.org`
- **Verified Contracts on BSC Testnet (97):**
  - `cUSDCMock` (ERC-7984, 6 decimals): `0xbD875FBC6048461f703691793049Da082CeF9e78`
  - `ConfidentialTokenWrappersRegistry`: `0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43`
  - `Zama ACL`: `0x9Adac873Ae2f737AF011f0778305Cff0B220ac36`
  - `Zama Coprocessor`: `0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08`
  - `Zama KMSVerifier`: `0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB`
  - `Zama InputVerifier`: `0xDd378841F0125656b97818d9d371e1027Df4c424`

## 4. Clean Shutdown & Port 3006 Cleanup Verification
Always ensure Port `3006` has zero active listeners after verification:
```powershell
(Get-NetTCPConnection -LocalPort 3006 -ErrorAction SilentlyContinue).Count
# Must return 0 (PORTS_3006_LISTEN=0)
```
