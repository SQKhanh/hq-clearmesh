import { getAddress } from "viem";
import { formatMicroUsdt } from "../domain/bigintMath";
import type { InteractiveWaterfallStressResult } from "../domain/waterfallEngine";
import type {
  AclAuditSummary,
  AuditCertificate,
  CycleStatus,
  DeskEntity,
  EncryptedPayableCommitment,
  HcuBudgetReport,
  NetPositionRecord,
  ProofSource,
  RawPayableEdge,
} from "../domain/types";
import {
  BSC_TESTNET_CUSDC_MOCK,
  BSC_TESTNET_WRAPPERS_REGISTRY,
  CLEARMESH_CONTRACT_ADDRESS,
  LOCAL_CONTRACT_STATUS_LABEL,
} from "../adapters/clearinghouseAbi";

export interface PayableProofArtifact {
  readonly boundCycleId: number;
  readonly boundDebtorAddress: `0x${string}`;
  readonly externalHandle: `0x${string}`;
  readonly inputProofPreview: `0x${string}`;
  readonly inputProofBytes: number;
  readonly encryptionMs: number;
  readonly proofSource: ProofSource;
  readonly calldataPreview: `0x${string}`;
}

export interface ClearingWorkspaceState {
  readonly cycleId: number;
  readonly cycleStatus: CycleStatus;
  readonly settlementDeadlineSec: number | null;
  readonly desks: readonly DeskEntity[];
  readonly activeDeskId: string;
  readonly operatorUntilSec: number;
  readonly vaultRevealed: boolean;
  readonly singlePermitActive: boolean;
  readonly permitsIssuedCount: number;
  readonly defaultFund6: bigint;
  readonly lastWaterfallStress: InteractiveWaterfallStressResult | null;
  readonly commitments: readonly EncryptedPayableCommitment[];
  readonly rawEdges: readonly RawPayableEdge[];
  readonly netPositions: readonly NetPositionRecord[];
  readonly decryptedPositionDeskIds: ReadonlySet<string>;
  readonly aclAudit: AclAuditSummary;
  readonly hcuBudget: HcuBudgetReport;
  readonly grossVolume6: bigint;
  readonly netLiquidity6: bigint;
  readonly conservationResidual6: bigint;
  readonly capitalEfficiencyRatio: number;
  readonly liquiditySavedPct: number;
  readonly lastActionMessage: string;
  readonly ramMaterialActive: boolean;
  readonly zeroizeCount: number;
}

export const DEFAULT_DESKS: readonly DeskEntity[] = [
  {
    id: "alpha",
    label: "Desk Alpha (Market Maker)",
    address: getAddress("0x11111111111111111111111111111111111111a1"),
    wrappedBalance6: 5_000_000_000n,
    underlyingBalance18: 25_000_000_000_000_000_000_000n,
    initialMargin6: 2_500_000_000n,
    excessBuffer6: 1_500_000_000n,
    defaultContrib6: 1_250_000_000n,
  },
  {
    id: "beta",
    label: "Desk Beta (OTC Principal)",
    address: getAddress("0x22222222222222222222222222222222222222b2"),
    wrappedBalance6: 5_000_000_000n,
    underlyingBalance18: 18_000_000_000_000_000_000_000n,
    initialMargin6: 2_500_000_000n,
    excessBuffer6: 1_500_000_000n,
    defaultContrib6: 1_250_000_000n,
  },
  {
    id: "gamma",
    label: "Desk Gamma (Sub-DAO Treasury)",
    address: getAddress("0x33333333333333333333333333333333333333c3"),
    wrappedBalance6: 5_000_000_000n,
    underlyingBalance18: 20_000_000_000_000_000_000_000n,
    initialMargin6: 2_500_000_000n,
    excessBuffer6: 1_500_000_000n,
    defaultContrib6: 1_250_000_000n,
  },
  {
    id: "delta",
    label: "Desk Delta (Agency Clearing)",
    address: getAddress("0x44444444444444444444444444444444444444d4"),
    wrappedBalance6: 4_000_000_000n,
    underlyingBalance18: 14_000_000_000_000_000_000_000n,
    initialMargin6: 2_500_000_000n,
    excessBuffer6: 1_500_000_000n,
    defaultContrib6: 1_250_000_000n,
  },
];

export const INITIAL_EDGES: readonly RawPayableEdge[] = [
  {
    from: DEFAULT_DESKS[0]!.address,
    to: DEFAULT_DESKS[1]!.address,
    amount6: 10_000_000_000n,
  },
  {
    from: DEFAULT_DESKS[1]!.address,
    to: DEFAULT_DESKS[2]!.address,
    amount6: 9_800_000_000n,
  },
  {
    from: DEFAULT_DESKS[2]!.address,
    to: DEFAULT_DESKS[0]!.address,
    amount6: 9_500_000_000n,
  },
  {
    from: DEFAULT_DESKS[3]!.address,
    to: DEFAULT_DESKS[1]!.address,
    amount6: 2_400_000_000n,
  },
  {
    from: DEFAULT_DESKS[1]!.address,
    to: DEFAULT_DESKS[3]!.address,
    amount6: 2_100_000_000n,
  },
];

export function deterministicHandle(seed: string, tag: string): `0x${string}` {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const full = `${seed}:${tag}`;
  for (let i = 0; i < full.length; i++) {
    const c = full.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  const p1 = h1.toString(16).padStart(8, "0");
  const p2 = h2.toString(16).padStart(8, "0");
  const p3 = ((h1 ^ h2) >>> 0).toString(16).padStart(8, "0");
  const p4 = ((h1 + h2) >>> 0).toString(16).padStart(8, "0");
  return `0x${p1}${p2}${p3}${p4}${p1}${p2}${p3}${p4}`;
}

export function buildAuditCertificateFromState(state: ClearingWorkspaceState): AuditCertificate {
  return {
    protocol: "ClearMesh",
    network: "BSC Testnet (Chain ID 97)",
    cycleId: state.cycleId,
    cycleStatus: state.cycleStatus,
    clearinghouseAddress: CLEARMESH_CONTRACT_ADDRESS ?? LOCAL_CONTRACT_STATUS_LABEL,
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
    entities: state.netPositions.map((p) => {
      const desk = state.desks.find((d) => d.address === p.address);
      const revealed = desk !== undefined && state.decryptedPositionDeskIds.has(desk.id);
      if (!revealed) {
        return {
          label: p.label,
          address: p.address,
          netHandle: p.netHandle,
          role: "ACL_SEALED" as const,
          netAmountUsdt: "ACL_SEALED",
          settled: p.settled,
        };
      }
      return {
        label: p.label,
        address: p.address,
        netHandle: p.netHandle,
        role: p.netAmount6 === 0n ? "FLAT" : p.isCreditor ? "CREDITOR" : "DEBTOR",
        netAmountUsdt: formatMicroUsdt(p.netAmount6),
        settled: p.settled,
      };
    }),
  };
}

export function createInitialWorkspaceSeed(nowSec: number) {
  return {
    cycleId: 1,
    cycleStatus: "OPEN" as const,
    settlementDeadlineSec: null,
    desks: DEFAULT_DESKS,
    activeDeskId: "alpha",
    operatorUntilSec: nowSec + 900,
    vaultRevealed: false,
    singlePermitActive: false,
    permitsIssuedCount: 0,
    defaultFund6: 5_000_000_000n,
    lastWaterfallStress: null,
    rawEdges: INITIAL_EDGES,
    decryptedPositionDeskIds: new Set<string>(),
    lastActionMessage: "Cycle #1 OPEN on BSC Testnet 97 clearing profile.",
    ramMaterialActive: false,
    zeroizeCount: 0,
  };
}
