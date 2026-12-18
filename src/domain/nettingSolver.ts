import type { NettingSummary, RawPayableEdge } from "./types";

const LOCAL_MAX_UINT64 = 0xffff_ffff_ffff_ffffn;
const UINT32_LIMIT = 0x1_0000_0000;

function buildSummaryMaps(
  participants: readonly string[],
  inflowsArr: BigUint64Array,
  outflowsArr: BigUint64Array,
  grossVolume6: bigint,
  overflowRejectedCount: number,
): NettingSummary {
  const inflows = new Map<string, bigint>();
  const outflows = new Map<string, bigint>();
  const netSigned = new Map<string, bigint>();
  let totalDeficit6 = 0n;
  let totalSurplus6 = 0n;

  for (let i = 0; i < participants.length; i++) {
    const id = participants[i]!;
    const inVal = inflowsArr[i] ?? 0n;
    const outVal = outflowsArr[i] ?? 0n;
    const net = inVal - outVal;
    inflows.set(id, inVal);
    outflows.set(id, outVal);
    netSigned.set(id, net);
    if (net >= 0n) {
      totalSurplus6 += net;
    } else {
      totalDeficit6 += -net;
    }
  }

  const conservationResidual6 = totalSurplus6 - totalDeficit6;
  const capitalEfficiencyRatio = totalDeficit6 > 0n
    ? Number((grossVolume6 * 100n) / totalDeficit6) / 100
    : grossVolume6 === 0n
      ? 1
      : 0;
  const liquiditySavedPct = grossVolume6 > 0n
    ? Number(((grossVolume6 - totalDeficit6) * 10_000n) / grossVolume6) / 100
    : 0;

  return {
    inflows,
    outflows,
    netSigned,
    grossVolume6,
    totalDeficit6,
    totalSurplus6,
    conservationResidual6,
    capitalEfficiencyRatio,
    liquiditySavedPct,
    overflowRejectedCount,
  };
}

/**
 * Naive O(N^2) dense matrix multilateral netting solver (benchmark baseline).
 */
export function solveMultilateralNettingNaive(
  participants: readonly string[],
  edges: readonly RawPayableEdge[],
): NettingSummary {
  const n = participants.length;
  const participantSet = new Set<string>();
  const bilateralMatrix = new Map<string, Map<string, bigint>>();

  for (let i = 0; i < n; i++) {
    const p = participants[i]!;
    if (participantSet.has(p)) {
      throw new Error(`Duplicate participant: ${p}`);
    }
    participantSet.add(p);
    const row = new Map<string, bigint>();
    for (let j = 0; j < n; j++) {
      row.set(participants[j]!, 0n);
    }
    bilateralMatrix.set(p, row);
  }

  const rowTotals = new Map<string, bigint>();
  const colTotals = new Map<string, bigint>();
  for (const p of participants) {
    rowTotals.set(p, 0n);
    colTotals.set(p, 0n);
  }

  let overflowRejectedCount = 0;
  for (let e = 0; e < edges.length; e++) {
    const edge = edges[e]!;
    if (!participantSet.has(edge.from) || !participantSet.has(edge.to)) {
      throw new Error(`Unknown edge participant: ${edge.from} -> ${edge.to}`);
    }
    if (edge.from === edge.to) {
      throw new Error(`Self-obligation rejected: ${edge.from}`);
    }
    if (edge.amount6 < 0n || edge.amount6 > LOCAL_MAX_UINT64) {
      throw new RangeError("Edge amount out of euint64 range");
    }
    const curOut = rowTotals.get(edge.from) ?? 0n;
    const curIn = colTotals.get(edge.to) ?? 0n;
    if (curOut + edge.amount6 > LOCAL_MAX_UINT64 || curIn + edge.amount6 > LOCAL_MAX_UINT64) {
      overflowRejectedCount++;
      continue;
    }
    rowTotals.set(edge.from, curOut + edge.amount6);
    colTotals.set(edge.to, curIn + edge.amount6);
    const row = bilateralMatrix.get(edge.from)!;
    row.set(edge.to, (row.get(edge.to) ?? 0n) + edge.amount6);
  }

  const inflowsArr = new BigUint64Array(n);
  const outflowsArr = new BigUint64Array(n);
  let grossVolume6 = 0n;

  for (let i = 0; i < n; i++) {
    const u = participants[i]!;
    const row = bilateralMatrix.get(u)!;
    let rowSum = 0n;
    let colSum = 0n;
    for (let j = 0; j < n; j++) {
      const v = participants[j]!;
      const outVal = row.get(v) ?? 0n;
      const inVal = bilateralMatrix.get(v)!.get(u) ?? 0n;
      rowSum += outVal;
      colSum += inVal;
      grossVolume6 += outVal;
    }
    outflowsArr[i] = rowSum;
    inflowsArr[i] = colSum;
  }

  return buildSummaryMaps(participants, inflowsArr, outflowsArr, grossVolume6, overflowRejectedCount);
}

/**
 * ClearMesh O(E + N) single-pass multilateral netting conservation solver.
 */
export function solveMultilateralNettingFast(
  participants: readonly string[],
  edges: readonly RawPayableEdge[],
): NettingSummary {
  const n = participants.length;
  const idxMap = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const p = participants[i]!;
    if (idxMap.has(p)) {
      throw new Error(`Duplicate participant: ${p}`);
    }
    idxMap.set(p, i);
  }

  const edgeLen = edges.length;
  const fromIdx = new Uint16Array(edgeLen);
  const toIdx = new Uint16Array(edgeLen);
  const lo = new Uint32Array(edgeLen);
  const hi = new Uint32Array(edgeLen);

  for (let e = 0; e < edgeLen; e++) {
    const edge = edges[e]!;
    const u = idxMap.get(edge.from);
    const v = idxMap.get(edge.to);
    if (u === undefined || v === undefined) {
      throw new Error(`Unknown edge participant: ${edge.from} -> ${edge.to}`);
    }
    if (u === v) {
      throw new Error(`Self-obligation rejected: ${edge.from}`);
    }
    if (edge.amount6 < 0n || edge.amount6 > LOCAL_MAX_UINT64) {
      throw new RangeError("Edge amount out of euint64 range");
    }
    fromIdx[e] = u;
    toIdx[e] = v;
    lo[e] = Number(edge.amount6 & 0xffff_ffffn);
    hi[e] = Number(edge.amount6 >> 32n);
  }

  const inflowsArr = new BigUint64Array(n);
  const outflowsArr = new BigUint64Array(n);
  const kernelRes = solveIndexedNettingKernel(n, fromIdx, toIdx, lo, hi, {
    inflows: inflowsArr,
    outflows: outflowsArr,
  });

  return buildSummaryMaps(
    participants,
    inflowsArr,
    outflowsArr,
    kernelRes.grossVolume6,
    kernelRes.overflowRejectedCount,
  );
}

/**
 * Allocation-free O(E + N) 64-bit two-limb Uint32Array multilateral netting kernel.
 * Preserves exact [0, 2^64-1] arithmetic and atomic overflow rollback with 0 inner-loop BigInt allocs.
 */
export function solveIndexedNettingKernel(
  participantCount: number,
  fromIndices: Uint16Array,
  toIndices: Uint16Array,
  amountsLo: Uint32Array,
  amountsHi: Uint32Array,
  outFlows6?: {
    readonly inflows: BigUint64Array;
    readonly outflows: BigUint64Array;
  },
): {
  readonly grossVolume6: bigint;
  readonly totalDeficit6: bigint;
  readonly totalSurplus6: bigint;
  readonly conservationResidual6: bigint;
  readonly overflowRejectedCount: number;
} {
  const inLo = new Uint32Array(participantCount);
  const inHi = new Uint32Array(participantCount);
  const outLo = new Uint32Array(participantCount);
  const outHi = new Uint32Array(participantCount);

  let grossLo = 0;
  let grossHi = 0;
  let overflowRejectedCount = 0;
  const edgeLen = amountsLo.length;

  for (let i = 0; i < edgeLen; i++) {
    const u = fromIndices[i]!;
    const v = toIndices[i]!;
    if (u === v || u >= participantCount || v >= participantCount) {
      throw new RangeError("Invalid edge indices");
    }
    const aLo = amountsLo[i]!;
    const aHi = amountsHi[i]!;

    const uSumLo = outLo[u]! + aLo;
    const uCarry = uSumLo >= UINT32_LIMIT ? 1 : 0;
    const uSumHi = outHi[u]! + aHi + uCarry;
    if (uSumHi >= UINT32_LIMIT) {
      overflowRejectedCount++;
      continue;
    }

    const vSumLo = inLo[v]! + aLo;
    const vCarry = vSumLo >= UINT32_LIMIT ? 1 : 0;
    const vSumHi = inHi[v]! + aHi + vCarry;
    if (vSumHi >= UINT32_LIMIT) {
      overflowRejectedCount++;
      continue;
    }

    outLo[u] = uSumLo;
    outHi[u] = uSumHi;
    inLo[v] = vSumLo;
    inHi[v] = vSumHi;

    const gSumLo = grossLo + aLo;
    const gCarry = gSumLo >= UINT32_LIMIT ? 1 : 0;
    grossLo = gSumLo >>> 0;
    grossHi = grossHi + aHi + gCarry;
  }

  let totalDeficit6 = 0n;
  let totalSurplus6 = 0n;
  for (let i = 0; i < participantCount; i++) {
    const iHi = inHi[i]!;
    const iLo = inLo[i]!;
    const oHi = outHi[i]!;
    const oLo = outLo[i]!;
    if (outFlows6) {
      outFlows6.inflows[i] = (BigInt(iHi) << 32n) | BigInt(iLo);
      outFlows6.outflows[i] = (BigInt(oHi) << 32n) | BigInt(oLo);
    }
    if (iHi > oHi || (iHi === oHi && iLo >= oLo)) {
      const diffHi = iHi - oHi - (iLo < oLo ? 1 : 0);
      const diffLo = (iLo - oLo) >>> 0;
      totalSurplus6 += (BigInt(diffHi) << 32n) | BigInt(diffLo);
    } else {
      const diffHi = oHi - iHi - (oLo < iLo ? 1 : 0);
      const diffLo = (oLo - iLo) >>> 0;
      totalDeficit6 += (BigInt(diffHi) << 32n) | BigInt(diffLo);
    }
  }

  const grossVolume6 = (BigInt(grossHi) << 32n) | BigInt(grossLo);
  return {
    grossVolume6,
    totalDeficit6,
    totalSurplus6,
    conservationResidual6: totalSurplus6 - totalDeficit6,
    overflowRejectedCount,
  };
}
