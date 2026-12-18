import {
  HCU_SUBMIT_PAYABLE_BASE,
  estimateCycleHcu,
  verifyAclAndHcuFast,
} from "../domain/aclAndHcu";
import { formatMicroUsdt, validateOperatorExpiry } from "../domain/bigintMath";
import { solveMultilateralNettingFast } from "../domain/nettingSolver";
import type {
  AclHandleEntry,
  AuditCertificate,
  EncryptedPayableCommitment,
  NetPositionRecord,
} from "../domain/types";
import {
  BSC_TESTNET_CUSDC_MOCK,
  BSC_TESTNET_WRAPPERS_REGISTRY,
  CLEARMESH_PREVIEW_ADDRESS,
} from "../adapters/clearinghouseAbi";
import { deterministicHandle, type ClearingWorkspaceState } from "./clearingPresets";

export type BaseWorkspaceInput = Omit<
  ClearingWorkspaceState,
  | "commitments"
  | "netPositions"
  | "aclAudit"
  | "hcuBudget"
  | "grossVolume6"
  | "netLiquidity6"
  | "conservationResidual6"
  | "capitalEfficiencyRatio"
  | "liquiditySavedPct"
>;

export function recomputeDerivedWorkspace(
  base: BaseWorkspaceInput,
  settledMap: ReadonlyMap<string, boolean>,
): ClearingWorkspaceState {
  const deskByAddr = new Map<
    string,
    {
      readonly d: ClearingWorkspaceState["desks"][number];
      readonly idx: number;
    }
  >(
    base.desks.map((d, idx) => [
      d.address,
      {
        d,
        idx,
      },
    ]),
  );

  const commitments: EncryptedPayableCommitment[] = base.rawEdges.map((edge, idx) => {
    const dEntry = deskByAddr.get(edge.from);
    const cEntry = deskByAddr.get(edge.to);
    return {
      id: `edge-${base.cycleId}-${idx}`,
      index: idx,
      debtor: edge.from as `0x${string}`,
      debtorLabel: dEntry?.d.label ?? edge.from.slice(0, 10),
      creditor: edge.to as `0x${string}`,
      creditorLabel: cEntry?.d.label ?? edge.to.slice(0, 10),
      ciphertextHandle: deterministicHandle(
        `${base.cycleId}:${idx}:${edge.from}:${edge.to}`,
        edge.amount6.toString(),
      ),
      inputProofPreview: deterministicHandle(
        `proof:${base.cycleId}:${idx}`,
        edge.amount6.toString(),
      ),
      hcuCost: HCU_SUBMIT_PAYABLE_BASE,
      submittedAtIso: new Date(1_760_000_000_000 + idx * 15_000).toISOString(),
    };
  });

  const summary = solveMultilateralNettingFast(
    base.desks.map((d) => d.address),
    base.rawEdges,
  );

  const aclEntries: AclHandleEntry[] = [];
  const netPositions: NetPositionRecord[] = base.desks.map((desk, idx) => {
    const inflow6 = summary.inflows.get(desk.address) ?? 0n;
    const outflow6 = summary.outflows.get(desk.address) ?? 0n;
    const signed = summary.netSigned.get(desk.address) ?? 0n;
    const isCreditor = signed >= 0n;
    const netAmount6 = isCreditor ? signed : -signed;
    const netHandle = deterministicHandle(
      `net:${base.cycleId}:${desk.address}`,
      netAmount6.toString(),
    );
    const isCredHandle = deterministicHandle(
      `cred:${base.cycleId}:${desk.address}`,
      isCreditor ? "1" : "0",
    );

    aclEntries.push({
      handle: netHandle,
      ownerIndex: idx,
      aclBitmask: 1 << idx,
      isPubliclyDecryptable: false,
      hcuCost: 84_000,
    });

    return {
      address: desk.address,
      label: desk.label,
      inflow6,
      outflow6,
      netAmount6,
      isCreditor,
      netHandle,
      isCreditorHandle: isCredHandle,
      settled: settledMap.get(desk.address) ?? false,
    };
  });

  for (let i = 0; i < base.rawEdges.length; i++) {
    const edge = base.rawEdges[i]!;
    const ownerIdx = deskByAddr.get(edge.from)?.idx ?? 0;
    aclEntries.push({
      handle: commitments[i]!.ciphertextHandle,
      ownerIndex: ownerIdx,
      aclBitmask: 1 << ownerIdx,
      isPubliclyDecryptable: false,
      hcuCost: HCU_SUBMIT_PAYABLE_BASE,
    });
  }

  return {
    ...base,
    commitments,
    netPositions,
    aclAudit: verifyAclAndHcuFast(aclEntries),
    hcuBudget: estimateCycleHcu(base.desks.length),
    grossVolume6: summary.grossVolume6,
    netLiquidity6: summary.totalDeficit6,
    conservationResidual6: summary.conservationResidual6,
    capitalEfficiencyRatio: summary.capitalEfficiencyRatio,
    liquiditySavedPct: summary.liquiditySavedPct,
  };
}

export function settleSingleDeskPosition(
  state: ClearingWorkspaceState,
  settledMap: Map<string, boolean>,
): ClearingWorkspaceState {
  if (state.cycleStatus === "OPEN") {
    throw new Error("WrongCycleState: Cannot settle before cycle close");
  }
  const desk = state.desks.find((d) => d.id === state.activeDeskId);
  const pos = state.netPositions.find((p) => p.address === desk?.address);
  if (!desk || !pos) {
    throw new Error("Active desk not found");
  }
  if (pos.settled) {
    throw new Error("AlreadySettled: Position already settled in this cycle");
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (!pos.isCreditor && pos.netAmount6 > 0n) {
    const opCheck = validateOperatorExpiry(nowSec, state.operatorUntilSec);
    if (!opCheck.valid) {
      throw new Error(`OperatorExpiredOrNotApproved: ${opCheck.reason}`);
    }
    if (desk.wrappedBalance6 < pos.netAmount6) {
      throw new Error("Insufficient cUSDT balance to settle net deficit");
    }
  }
  if (pos.isCreditor) {
    const unpaid = state.netPositions.filter(
      (p) => !p.isCreditor && p.netAmount6 > 0n && !p.settled,
    );
    if (unpaid.length > 0) {
      throw new Error("PoolNotFunded: Wait for net debtors to settle deficit first");
    }
  }

  const nextBal = pos.isCreditor
    ? desk.wrappedBalance6 + pos.netAmount6
    : desk.wrappedBalance6 - pos.netAmount6;
  const updatedDesks = state.desks.map((d) =>
    d.id === desk.id
      ? {
          ...d,
          wrappedBalance6: nextBal,
        }
      : d,
  );
  settledMap.set(desk.address, true);
  const allDone = state.netPositions.every(
    (p) => p.netAmount6 === 0n || settledMap.get(p.address) === true,
  );
  return recomputeDerivedWorkspace(
    {
      ...state,
      desks: updatedDesks,
      cycleStatus: allDone ? "SETTLED" : "CLOSED",
      lastActionMessage: pos.isCreditor
        ? `Claimed ${formatMicroUsdt(pos.netAmount6)} cUSDT net surplus.`
        : `Settled ${formatMicroUsdt(pos.netAmount6)} cUSDT net deficit atomically.`,
    },
    settledMap,
  );
}

export function settleAllCyclePositions(
  state: ClearingWorkspaceState,
  settledMap: Map<string, boolean>,
): ClearingWorkspaceState {
  const debtors = state.netPositions.filter((p) => !p.isCreditor && p.netAmount6 > 0n);
  const creditors = state.netPositions.filter((p) => p.isCreditor && p.netAmount6 > 0n);
  const balances = new Map(state.desks.map((d) => [d.address, d.wrappedBalance6]));

  for (const p of debtors) {
    if (settledMap.get(p.address)) {
      continue;
    }
    const bal = balances.get(p.address) ?? 0n;
    if (bal < p.netAmount6) {
      throw new Error(`Insufficient cUSDT balance on ${p.label} to settle deficit`);
    }
    balances.set(p.address, bal - p.netAmount6);
    settledMap.set(p.address, true);
  }
  for (const p of creditors) {
    if (settledMap.get(p.address)) {
      continue;
    }
    balances.set(p.address, (balances.get(p.address) ?? 0n) + p.netAmount6);
    settledMap.set(p.address, true);
  }
  for (const p of state.netPositions) {
    if (p.netAmount6 === 0n) {
      settledMap.set(p.address, true);
    }
  }

  const nextDesks = state.desks.map((d) => ({
    ...d,
    wrappedBalance6: balances.get(d.address) ?? d.wrappedBalance6,
  }));
  return recomputeDerivedWorkspace(
    {
      ...state,
      desks: nextDesks,
      cycleStatus: "SETTLED",
      lastActionMessage: "All multilateral net deficits and surpluses settled atomically (0 residual).",
    },
    settledMap,
  );
}

export function buildAuditCertificateFromState(state: ClearingWorkspaceState): AuditCertificate {
  return {
    protocol: "ClearMesh",
    network: "BSC Testnet (Chain ID 97)",
    cycleId: state.cycleId,
    cycleStatus: state.cycleStatus,
    clearinghouseAddress: CLEARMESH_PREVIEW_ADDRESS,
    confidentialTokenAddress: BSC_TESTNET_CUSDC_MOCK,
    registryAddress: BSC_TESTNET_WRAPPERS_REGISTRY,
    participantCount: state.desks.length,
    encryptedEdgeCount: state.commitments.length,
    grossVolumeUsdt: formatMicroUsdt(state.grossVolume6),
    netLiquidityUsdt: formatMicroUsdt(state.netLiquidity6),
    conservationResidualUsdt: formatMicroUsdt(state.conservationResidual6),
    capitalEfficiencyMultiplier: state.capitalEfficiencyRatio.toFixed(2),
    totalPerTxHcu: state.hcuBudget.perPayableHcu,
    aclViolations: state.aclAudit.violationCount,
    publicLeakCount: state.aclAudit.publicLeakCount,
    generatedAtIso: new Date().toISOString(),
    entities: state.netPositions.map((p) => ({
      label: p.label,
      address: p.address,
      role: p.netAmount6 === 0n ? "FLAT" : p.isCreditor ? "CREDITOR" : "DEBTOR",
      netAmountUsdt: formatMicroUsdt(p.netAmount6),
      settled: p.settled,
    })),
  };
}
