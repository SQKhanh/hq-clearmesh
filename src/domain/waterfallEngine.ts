import { MAX_UINT64, assertUint64Range } from "./bigintMath";
import type {
  InteractiveWaterfallStressResult,
  WaterfallStressScenario,
  WaterfallStressSummary,
} from "./types";

const UINT32_LIMIT = 0x1_0000_0000;

export type {
  InteractiveWaterfallStressResult,
  WaterfallStressScenario,
  WaterfallStressSummary,
};

function readLimbPair(lo: number, hi: number): bigint {
  return (BigInt(hi) << 32n) | BigInt(lo >>> 0);
}

export { simulateWaterfallStressNaive } from "./waterfallBaseline";
/**
 * ClearMesh O(S * K) zero-allocation 64-bit CSR TypedArray 4-tier FHE waterfall simulator.
 */
export function solveWaterfallStressKernel(
  memberCount: number,
  deficitsLo: Uint32Array,
  deficitsHi: Uint32Array,
  marginsLo: Uint32Array,
  marginsHi: Uint32Array,
  buffersLo: Uint32Array,
  buffersHi: Uint32Array,
  defaultFundLo: number,
  defaultFundHi: number,
  scenarioStarts: Uint32Array,
  shockMemberIds: Uint16Array,
): WaterfallStressSummary {
  const epochStamp = new Uint32Array(memberCount);
  const workT1Lo = new Uint32Array(memberCount);
  const workT1Hi = new Uint32Array(memberCount);
  const workT2Lo = new Uint32Array(memberCount);
  const workT2Hi = new Uint32Array(memberCount);
  let shortLo = 0;
  let shortHi = 0;
  let t1TotLo = 0;
  let t1TotHi = 0;
  let t2TotLo = 0;
  let t2TotHi = 0;
  let t3TotLo = 0;
  let t3TotHi = 0;
  let uncovTotLo = 0;
  let uncovTotHi = 0;
  const scenarioCount = scenarioStarts.length - 1;
  let pvpPreservedCount = 0;
  let tier4CancelCount = 0;
  let maxSingleScenarioUncovered6 = 0n;
  for (let s = 0; s < scenarioCount; s++) {
    const epoch = s + 1;
    const start = scenarioStarts[s]!;
    const end = scenarioStarts[s + 1]!;
    let fundLo = defaultFundLo >>> 0;
    let fundHi = defaultFundHi >>> 0;
    let scenUncovLo = 0;
    let scenUncovHi = 0;
    for (let p = start; p < end; p++) {
      const m = shockMemberIds[p]!;
      if (epochStamp[m] !== epoch) {
        epochStamp[m] = epoch;
        workT1Lo[m] = marginsLo[m]!;
        workT1Hi[m] = marginsHi[m]!;
        workT2Lo[m] = buffersLo[m]!;
        workT2Hi[m] = buffersHi[m]!;
      }
      const dueLo = deficitsLo[m]!;
      const dueHi = deficitsHi[m]!;
      const s0 = shortLo + dueLo;
      shortLo = s0 >>> 0;
      shortHi += dueHi + (s0 >= UINT32_LIMIT ? 1 : 0);

      const m1Lo = workT1Lo[m]!;
      const m1Hi = workT1Hi[m]!;
      const takeT1 = dueHi < m1Hi || (dueHi === m1Hi && dueLo <= m1Lo);
      const d1Lo = takeT1 ? dueLo : m1Lo;
      const d1Hi = takeT1 ? dueHi : m1Hi;
      workT1Lo[m] = (m1Lo - d1Lo) >>> 0;
      workT1Hi[m] = (m1Hi - d1Hi - (m1Lo < d1Lo ? 1 : 0)) >>> 0;
      const s1 = t1TotLo + d1Lo;
      t1TotLo = s1 >>> 0;
      t1TotHi += d1Hi + (s1 >= UINT32_LIMIT ? 1 : 0);

      const r1Lo = (dueLo - d1Lo) >>> 0;
      const r1Hi = (dueHi - d1Hi - (dueLo < d1Lo ? 1 : 0)) >>> 0;
      const m2Lo = workT2Lo[m]!;
      const m2Hi = workT2Hi[m]!;
      const takeT2 = r1Hi < m2Hi || (r1Hi === m2Hi && r1Lo <= m2Lo);
      const d2Lo = takeT2 ? r1Lo : m2Lo;
      const d2Hi = takeT2 ? r1Hi : m2Hi;
      workT2Lo[m] = (m2Lo - d2Lo) >>> 0;
      workT2Hi[m] = (m2Hi - d2Hi - (m2Lo < d2Lo ? 1 : 0)) >>> 0;
      const s2 = t2TotLo + d2Lo;
      t2TotLo = s2 >>> 0;
      t2TotHi += d2Hi + (s2 >= UINT32_LIMIT ? 1 : 0);

      const r2Lo = (r1Lo - d2Lo) >>> 0;
      const r2Hi = (r1Hi - d2Hi - (r1Lo < d2Lo ? 1 : 0)) >>> 0;
      const takeT3 = r2Hi < fundHi || (r2Hi === fundHi && r2Lo <= fundLo);
      const d3Lo = takeT3 ? r2Lo : fundLo;
      const d3Hi = takeT3 ? r2Hi : fundHi;
      const b3 = fundLo < d3Lo ? 1 : 0;
      fundLo = (fundLo - d3Lo) >>> 0;
      fundHi = (fundHi - d3Hi - b3) >>> 0;
      const s3 = t3TotLo + d3Lo;
      t3TotLo = s3 >>> 0;
      t3TotHi += d3Hi + (s3 >= UINT32_LIMIT ? 1 : 0);

      const uLo = (r2Lo - d3Lo) >>> 0;
      const uHi = (r2Hi - d3Hi - (r2Lo < d3Lo ? 1 : 0)) >>> 0;
      const s4 = uncovTotLo + uLo;
      uncovTotLo = s4 >>> 0;
      uncovTotHi += uHi + (s4 >= UINT32_LIMIT ? 1 : 0);

      const su = scenUncovLo + uLo;
      scenUncovLo = su >>> 0;
      scenUncovHi += uHi + (su >= UINT32_LIMIT ? 1 : 0);
    }
    if (scenUncovHi === 0 && scenUncovLo === 0) {
      pvpPreservedCount++;
    } else {
      tier4CancelCount++;
      const scenUncov6 = (BigInt(scenUncovHi) << 32n) | BigInt(scenUncovLo >>> 0);
      if (scenUncov6 > maxSingleScenarioUncovered6) {
        maxSingleScenarioUncovered6 = scenUncov6;
      }
    }
  }
  return {
    scenarioCount,
    pvpPreservedCount,
    tier4CancelCount,
    totalShortfall6: readLimbPair(shortLo, shortHi),
    tier1DrawnTotal6: readLimbPair(t1TotLo, t1TotHi),
    tier2DrawnTotal6: readLimbPair(t2TotLo, t2TotHi),
    tier3DrawnTotal6: readLimbPair(t3TotLo, t3TotHi),
    uncoveredTotal6: readLimbPair(uncovTotLo, uncovTotHi),
    maxSingleScenarioUncovered6,
  };
}

export function runInteractiveWaterfallStress(params: {
  readonly shockLabel: string;
  readonly shockAmount6: bigint;
  readonly tier1Margin6: bigint;
  readonly tier2Buffer6: bigint;
  readonly tier3DefaultFund6: bigint;
  readonly tierBreakdownRevealed?: boolean;
}): InteractiveWaterfallStressResult {
  assertUint64Range(params.shockAmount6);
  assertUint64Range(params.tier1Margin6);
  assertUint64Range(params.tier2Buffer6);
  assertUint64Range(params.tier3DefaultFund6);

  const toLo = (v: bigint) => Number(v & 0xffff_ffffn);
  const toHi = (v: bigint) => Number(v >> 32n);

  const singleSummary = solveWaterfallStressKernel(
    1,
    new Uint32Array([toLo(params.shockAmount6)]),
    new Uint32Array([toHi(params.shockAmount6)]),
    new Uint32Array([toLo(params.tier1Margin6)]),
    new Uint32Array([toHi(params.tier1Margin6)]),
    new Uint32Array([toLo(params.tier2Buffer6)]),
    new Uint32Array([toHi(params.tier2Buffer6)]),
    toLo(params.tier3DefaultFund6),
    toHi(params.tier3DefaultFund6),
    new Uint32Array([0, 1]),
    new Uint16Array([0]),
  );

  const scenCount = 1_000;
  const starts = new Uint32Array(scenCount + 1);
  const shocks = new Uint16Array(scenCount);
  const defLo = new Uint32Array(scenCount);
  const defHi = new Uint32Array(scenCount);
  const t1Lo = new Uint32Array(scenCount);
  const t1Hi = new Uint32Array(scenCount);
  const t2Lo = new Uint32Array(scenCount);
  const t2Hi = new Uint32Array(scenCount);
  for (let i = 0; i < scenCount; i++) {
    starts[i] = i;
    shocks[i] = i;
    const rawScaled = (params.shockAmount6 * BigInt(50 + (i % 101))) / 100n;
    const scaled = rawScaled > MAX_UINT64 ? MAX_UINT64 : rawScaled;
    defLo[i] = toLo(scaled);
    defHi[i] = toHi(scaled);
    t1Lo[i] = toLo(params.tier1Margin6);
    t1Hi[i] = toHi(params.tier1Margin6);
    t2Lo[i] = toLo(params.tier2Buffer6);
    t2Hi[i] = toHi(params.tier2Buffer6);
  }
  starts[scenCount] = scenCount;

  const mcSummary = solveWaterfallStressKernel(
    scenCount,
    defLo,
    defHi,
    t1Lo,
    t1Hi,
    t2Lo,
    t2Hi,
    toLo(params.tier3DefaultFund6),
    toHi(params.tier3DefaultFund6),
    starts,
    shocks,
  );

  return {
    shockLabel: params.shockLabel,
    shockAmount6: params.shockAmount6,
    tierBreakdownRevealed: params.tierBreakdownRevealed ?? true,
    tier1Drawn6: singleSummary.tier1DrawnTotal6,
    tier2Drawn6: singleSummary.tier2DrawnTotal6,
    tier3Drawn6: singleSummary.tier3DrawnTotal6,
    uncoveredTier4_6: singleSummary.uncoveredTotal6,
    pvpFinalityPreserved: singleSummary.uncoveredTotal6 === 0n,
    monteCarloSummary: mcSummary,
  };
}
