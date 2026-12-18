import type { WaterfallStressScenario, WaterfallStressSummary } from "./types";

/**
 * Naive O(S * N) Map/BigInt baseline waterfall stress simulator (benchmark comparison baseline).
 */
export function simulateWaterfallStressNaive(
  members: readonly string[],
  deficits: ReadonlyMap<string, bigint>,
  margins: ReadonlyMap<string, bigint>,
  buffers: ReadonlyMap<string, bigint>,
  defaultFund6: bigint,
  scenarios: readonly WaterfallStressScenario[],
): WaterfallStressSummary {
  let pvpPreservedCount = 0;
  let tier4CancelCount = 0;
  let totalShortfall6 = 0n;
  let tier1DrawnTotal6 = 0n;
  let tier2DrawnTotal6 = 0n;
  let tier3DrawnTotal6 = 0n;
  let uncoveredTotal6 = 0n;
  let maxSingleScenarioUncovered6 = 0n;

  for (let s = 0; s < scenarios.length; s++) {
    const scenario = scenarios[s]!;
    const remMargin = new Map(margins);
    const remBuffer = new Map(buffers);
    let remDefaultFund = defaultFund6;
    let scenarioUncovered = 0n;

    const shockList = scenario.shockMemberIndices.map((idx) => members[idx]!);
    const shockSet = new Set(shockList);
    for (let m = 0; m < members.length; m++) {
      const id = members[m]!;
      if (!shockSet.has(id)) {
        continue;
      }
      const dupCount = shockList.filter((x) => x === id).length;
      for (let d = 0; d < dupCount; d++) {
        const due = deficits.get(id) ?? 0n;
        totalShortfall6 += due;
        const t1Avail = remMargin.get(id) ?? 0n;
        const d1 = due < t1Avail ? due : t1Avail;
        remMargin.set(id, t1Avail - d1);
        tier1DrawnTotal6 += d1;

        const r1 = due - d1;
        const t2Avail = remBuffer.get(id) ?? 0n;
        const d2 = r1 < t2Avail ? r1 : t2Avail;
        remBuffer.set(id, t2Avail - d2);
        tier2DrawnTotal6 += d2;

        const r2 = r1 - d2;
        const d3 = r2 < remDefaultFund ? r2 : remDefaultFund;
        remDefaultFund -= d3;
        tier3DrawnTotal6 += d3;

        const uncov = r2 - d3;
        scenarioUncovered += uncov;
        uncoveredTotal6 += uncov;
      }
    }

    if (scenarioUncovered === 0n) {
      pvpPreservedCount++;
    } else {
      tier4CancelCount++;
      if (scenarioUncovered > maxSingleScenarioUncovered6) {
        maxSingleScenarioUncovered6 = scenarioUncovered;
      }
    }
  }

  return {
    scenarioCount: scenarios.length,
    pvpPreservedCount,
    tier4CancelCount,
    totalShortfall6,
    tier1DrawnTotal6,
    tier2DrawnTotal6,
    tier3DrawnTotal6,
    uncoveredTotal6,
    maxSingleScenarioUncovered6,
  };
}
