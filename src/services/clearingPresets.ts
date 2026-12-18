import type {
  AclAuditSummary,
  CycleStatus,
  DeskEntity,
  EncryptedPayableCommitment,
  HcuBudgetReport,
  NetPositionRecord,
  RawPayableEdge,
} from "../domain/types";

export interface ClearingWorkspaceState {
  readonly cycleId: number;
  readonly cycleStatus: CycleStatus;
  readonly desks: readonly DeskEntity[];
  readonly activeDeskId: string;
  readonly operatorUntilSec: number;
  readonly vaultRevealed: boolean;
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
    address: "0x11111111111111111111111111111111111111A1",
    wrappedBalance6: 5_000_000_000n,
    underlyingBalance18: 25_000_000_000_000_000_000_000n,
  },
  {
    id: "beta",
    label: "Desk Beta (OTC Principal)",
    address: "0x22222222222222222222222222222222222222B2",
    wrappedBalance6: 5_000_000_000n,
    underlyingBalance18: 18_000_000_000_000_000_000_000n,
  },
  {
    id: "gamma",
    label: "Desk Gamma (Sub-DAO Treasury)",
    address: "0x33333333333333333333333333333333333333C3",
    wrappedBalance6: 5_000_000_000n,
    underlyingBalance18: 20_000_000_000_000_000_000_000n,
  },
  {
    id: "delta",
    label: "Desk Delta (Agency Clearing)",
    address: "0x44444444444444444444444444444444444444D4",
    wrappedBalance6: 4_000_000_000n,
    underlyingBalance18: 14_000_000_000_000_000_000_000n,
  },
];

export const INITIAL_EDGES: readonly RawPayableEdge[] = [
  {
    from: "0x11111111111111111111111111111111111111A1",
    to: "0x22222222222222222222222222222222222222B2",
    amount6: 10_000_000_000n,
  },
  {
    from: "0x22222222222222222222222222222222222222B2",
    to: "0x33333333333333333333333333333333333333C3",
    amount6: 9_800_000_000n,
  },
  {
    from: "0x33333333333333333333333333333333333333C3",
    to: "0x11111111111111111111111111111111111111A1",
    amount6: 9_500_000_000n,
  },
  {
    from: "0x44444444444444444444444444444444444444D4",
    to: "0x22222222222222222222222222222222222222B2",
    amount6: 2_400_000_000n,
  },
  {
    from: "0x22222222222222222222222222222222222222B2",
    to: "0x44444444444444444444444444444444444444D4",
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
  const p3 = (h1 ^ h2).toString(16).padStart(8, "0");
  const p4 = ((h1 + h2) >>> 0).toString(16).padStart(8, "0");
  return `0x${p1}${p2}${p3}${p4}${p1}${p2}${p3}${p4}`;
}
