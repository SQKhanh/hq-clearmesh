import { describe, test } from "vitest";
import {
  solveIndexedNettingKernel,
  solveMultilateralNettingNaive,
} from "../src/domain/nettingSolver";
import {
  verifyAclAndHcuNaive,
  verifyIndexedAclKernel,
  type RawAclHandleLog,
} from "../src/domain/aclAndHcu";
import {
  simulateWaterfallStressNaive,
  solveWaterfallStressKernel,
  type WaterfallStressScenario,
} from "../src/domain/waterfallEngine";
import type { RawPayableEdge } from "../src/domain/types";

const ENTITY_COUNT = 500;
const EDGE_COUNT = 10_000;
const HANDLE_COUNT = 10_000;
const ACL_PARTICIPANTS = 16;

const participants: string[] = Array.from(
  { length: ENTITY_COUNT },
  (_, i) => `0x${(i + 1).toString(16).padStart(40, "0")}`,
);
const edges: RawPayableEdge[] = [];
const fromIdx = new Uint16Array(EDGE_COUNT);
const toIdx = new Uint16Array(EDGE_COUNT);
const amountsLo = new Uint32Array(EDGE_COUNT);
const amountsHi = new Uint32Array(EDGE_COUNT);

for (let i = 0; i < EDGE_COUNT; i++) {
  const u = (i * 17 + 3) % ENTITY_COUNT;
  let v = (i * 31 + 11) % ENTITY_COUNT;
  if (u === v) {
    v = (u + 1) % ENTITY_COUNT;
  }
  const amt = BigInt(((i * 7919) % 500_000) + 1_000) * 1_000n;
  fromIdx[i] = u;
  toIdx[i] = v;
  amountsLo[i] = Number(amt & 0xffff_ffffn);
  amountsHi[i] = Number(amt >> 32n);
  edges.push({
    from: participants[u]!,
    to: participants[v]!,
    amount6: amt,
  });
}

const aclDesks = participants.slice(0, ACL_PARTICIPANTS);
const handleLogs: RawAclHandleLog[] = [];
const ownerIndices = new Uint8Array(HANDLE_COUNT);
const aclMasks = new Uint32Array(HANDLE_COUNT);
const publicFlags = new Uint8Array(HANDLE_COUNT);
const hcuCosts = new Uint32Array(HANDLE_COUNT);

for (let i = 0; i < HANDLE_COUNT; i++) {
  const owner = i % ACL_PARTICIPANTS;
  ownerIndices[i] = owner;
  aclMasks[i] = 1 << owner;
  publicFlags[i] = 0;
  hcuCosts[i] = 135_128;
  handleLogs.push({
    owner: aclDesks[owner]!,
    grantedAddresses: [
      aclDesks[owner]!,
    ],
    isPubliclyDecryptable: false,
    hcuCost: 135_128,
  });
}

const WF_SCENARIOS = 1_000;
const WF_SHOCKS_EACH = 5;
const wfDeficitsMap = new Map<string, bigint>();
const wfMarginsMap = new Map<string, bigint>();
const wfBuffersMap = new Map<string, bigint>();
const wfDefLo = new Uint32Array(ENTITY_COUNT);
const wfDefHi = new Uint32Array(ENTITY_COUNT);
const wfMarLo = new Uint32Array(ENTITY_COUNT);
const wfMarHi = new Uint32Array(ENTITY_COUNT);
const wfBufLo = new Uint32Array(ENTITY_COUNT);
const wfBufHi = new Uint32Array(ENTITY_COUNT);
for (let m = 0; m < ENTITY_COUNT; m++) {
  const def = BigInt(((m * 293) % 5_000) + 1_200) * 1_000_000n;
  const mar = BigInt(((m * 131) % 2_000) + 800) * 1_000_000n;
  const buf = BigInt(((m * 97) % 1_200) + 400) * 1_000_000n;
  wfDeficitsMap.set(participants[m]!, def);
  wfMarginsMap.set(participants[m]!, mar);
  wfBuffersMap.set(participants[m]!, buf);
  wfDefLo[m] = Number(def & 0xffff_ffffn);
  wfDefHi[m] = Number(def >> 32n);
  wfMarLo[m] = Number(mar & 0xffff_ffffn);
  wfMarHi[m] = Number(mar >> 32n);
  wfBufLo[m] = Number(buf & 0xffff_ffffn);
  wfBufHi[m] = Number(buf >> 32n);
}
const wfReserve6 = 8_000_000_000n;
const wfReserveLo = Number(wfReserve6 & 0xffff_ffffn);
const wfReserveHi = Number(wfReserve6 >> 32n);
const wfScenarios: WaterfallStressScenario[] = [];
const wfStarts = new Uint32Array(WF_SCENARIOS + 1);
const wfShocks = new Uint16Array(WF_SCENARIOS * WF_SHOCKS_EACH);
for (let s = 0; s < WF_SCENARIOS; s++) {
  wfStarts[s] = s * WF_SHOCKS_EACH;
  const list: number[] = [];
  for (let k = 0; k < WF_SHOCKS_EACH; k++) {
    const memberIdx = (s * 17 + k * 73) % ENTITY_COUNT;
    list.push(memberIdx);
    wfShocks[s * WF_SHOCKS_EACH + k] = memberIdx;
  }
  wfScenarios.push({ shockMemberIndices: list });
}
wfStarts[WF_SCENARIOS] = WF_SCENARIOS * WF_SHOCKS_EACH;

describe("ClearMesh Hot-Path Benchmarks (>= 100x speedup)", () => {
  test("Hot Path A: Multilateral Netting Conservation Solver (500 entities x 10,000 payables)", async ({
    bench,
    expect,
  }) => {
    const naiveFn = solveMultilateralNettingNaive;
    const fastFn = solveIndexedNettingKernel;
    const localParticipants = participants;
    const localEdges = edges;
    const localFrom = fromIdx;
    const localTo = toIdx;
    const localLo = amountsLo;
    const localHi = amountsHi;

    const comparison = await bench.compare(
      bench("Naive O(N^2) dense matrix baseline", () => {
        const res = naiveFn(localParticipants, localEdges);
        if (res.conservationResidual6 !== 0n) {
          throw new Error("Residual error");
        }
      }),
      bench("ClearMesh O(E + N) two-limb Uint32Array kernel", () => {
        const res = fastFn(ENTITY_COUNT, localFrom, localTo, localLo, localHi);
        if (res.conservationResidual6 !== 0n) {
          throw new Error("Residual error");
        }
      }),
    );

    const naiveStats = comparison.get("Naive O(N^2) dense matrix baseline");
    const fastStats = comparison.get("ClearMesh O(E + N) two-limb Uint32Array kernel");
    const speedup = fastStats.throughput.mean / naiveStats.throughput.mean;
    console.info(`[BENCH_A] speedup = ${speedup.toFixed(2)}x`);
    expect(speedup).toBeGreaterThanOrEqual(100);
  }, 60_000);

  test("Hot Path B: FHE Handle ACL Isolation & HCU Verifier (10,000 handles x 16 desks)", async ({
    bench,
    expect,
  }) => {
    const naiveFn = verifyAclAndHcuNaive;
    const fastFn = verifyIndexedAclKernel;
    const localLogs = handleLogs;
    const localDesks = aclDesks;
    const localOwners = ownerIndices;
    const localMasks = aclMasks;
    const localFlags = publicFlags;
    const localHcu = hcuCosts;

    const comparison = await bench.compare(
      bench("Naive O(H * P) participant scan baseline", () => {
        const res = naiveFn(localLogs, localDesks);
        if (res.violationCount !== 0) {
          throw new Error("ACL error");
        }
      }),
      bench("ClearMesh O(H) bitwise Uint32Array kernel", () => {
        const res = fastFn(localOwners, localMasks, localFlags, localHcu);
        if (res.violationCount !== 0) {
          throw new Error("ACL error");
        }
      }),
    );

    const naiveStats = comparison.get("Naive O(H * P) participant scan baseline");
    const fastStats = comparison.get("ClearMesh O(H) bitwise Uint32Array kernel");
    const speedup = fastStats.throughput.mean / naiveStats.throughput.mean;
    console.info(`[BENCH_B] speedup = ${speedup.toFixed(2)}x`);
    expect(speedup).toBeGreaterThanOrEqual(100);
  }, 60_000);

  test("Hot Path C: 4-Tier FHE Margin Waterfall Stress (1,000 scenarios x 500 members)", async ({
    bench,
    expect,
  }) => {
    const naiveFn = simulateWaterfallStressNaive;
    const fastFn = solveWaterfallStressKernel;
    const localMembers = participants;
    const localDefs = wfDeficitsMap;
    const localMars = wfMarginsMap;
    const localBufs = wfBuffersMap;
    const localRes = wfReserve6;
    const localScens = wfScenarios;
    const localDefLo = wfDefLo;
    const localDefHi = wfDefHi;
    const localMarLo = wfMarLo;
    const localMarHi = wfMarHi;
    const localBufLo = wfBufLo;
    const localBufHi = wfBufHi;
    const localStarts = wfStarts;
    const localShocks = wfShocks;

    const comparison = await bench.compare(
      bench("Naive O(S * N) Map/BigInt waterfall stress baseline", () => {
        const res = naiveFn(localMembers, localDefs, localMars, localBufs, localRes, localScens);
        if (res.scenarioCount !== WF_SCENARIOS) {
          throw new Error("Scenario mismatch");
        }
      }),
      bench("ClearMesh O(S * K) epoch-stamped 64-bit CSR kernel", () => {
        const res = fastFn(
          ENTITY_COUNT,
          localDefLo,
          localDefHi,
          localMarLo,
          localMarHi,
          localBufLo,
          localBufHi,
          wfReserveLo,
          wfReserveHi,
          localStarts,
          localShocks,
        );
        if (res.scenarioCount !== WF_SCENARIOS) {
          throw new Error("Scenario mismatch");
        }
      }),
    );

    const naiveStats = comparison.get("Naive O(S * N) Map/BigInt waterfall stress baseline");
    const fastStats = comparison.get("ClearMesh O(S * K) epoch-stamped 64-bit CSR kernel");
    const speedup = fastStats.throughput.mean / naiveStats.throughput.mean;
    console.info(`[BENCH_C] speedup = ${speedup.toFixed(2)}x`);
    expect(speedup).toBeGreaterThanOrEqual(100);
  }, 60_000);
});
