import { getAddress } from "viem";
import { isValidEvmAddress } from "../adapters/clearinghouseAbi";
import type { EphemeralCredentialVault } from "../adapters/storageAdapter";
import { formatMicroUsdt } from "../domain/bigintMath";
import { runInteractiveWaterfallStress } from "../domain/waterfallEngine";
import { recomputeDerivedWorkspace } from "./clearingFixtures";
import type { ClearingWorkspaceState, PayableProofArtifact } from "./clearingPresets";

const REF_TIER1_MARGIN6 = 2_500_000_000n;
const REF_TIER2_BUFFER6 = 1_500_000_000n;

export function unlockDeskSessionOp(
  vault: EphemeralCredentialVault,
  state: ClearingWorkspaceState,
  settled: ReadonlyMap<string, boolean>,
  proofArtifacts: ReadonlyMap<number, PayableProofArtifact>,
  disclosedMap: ReadonlyMap<number, readonly `0x${string}`[]>,
  walletEip712Used: boolean,
): ClearingWorkspaceState {
  vault.provisionSessionMaterial();
  const nextDecrypted = new Set(state.decryptedPositionDeskIds);
  if (state.cycleStatus !== "OPEN") {
    nextDecrypted.add(state.activeDeskId);
  }
  const msg = walletEip712Used
    ? `Single EIP-712 Session Permit unlocked ${state.activeDeskId.toUpperCase()} Vault, Margin, Owned Edges & Position (peers ACL_SEALED).`
    : `Local Session Permit unlocked ${state.activeDeskId.toUpperCase()} Vault, Margin, Owned Edges & Position in RAM (peers ACL_SEALED).`;
  return recomputeDerivedWorkspace(
    {
      ...state,
      vaultRevealed: true,
      singlePermitActive: true,
      permitsIssuedCount: state.permitsIssuedCount + 1,
      decryptedPositionDeskIds: nextDecrypted,
      ramMaterialActive: vault.hasActiveSessionMaterial(),
      lastActionMessage: msg,
    },
    settled,
    proofArtifacts,
    disclosedMap,
  );
}

export function postDeskMarginOp(
  state: ClearingWorkspaceState,
  settled: ReadonlyMap<string, boolean>,
  proofArtifacts: ReadonlyMap<number, PayableProofArtifact>,
  disclosedMap: ReadonlyMap<number, readonly `0x${string}`[]>,
  amount6: bigint,
  isExcessBuffer: boolean,
): ClearingWorkspaceState {
  if (amount6 <= 0n) {
    throw new RangeError("Margin escrow amount must be greater than 0");
  }
  const desk = state.desks.find((d) => d.id === state.activeDeskId);
  if (!desk) {
    throw new Error("Active desk not found");
  }
  if (desk.wrappedBalance6 < amount6) {
    throw new RangeError("Insufficient cUSDT balance to post confidential margin");
  }
  const updatedDesks = state.desks.map((d) => {
    if (d.id !== desk.id) {
      return d;
    }
    return {
      ...d,
      wrappedBalance6: d.wrappedBalance6 - amount6,
      initialMargin6: isExcessBuffer ? d.initialMargin6 : d.initialMargin6 + amount6,
      excessBuffer6: isExcessBuffer ? d.excessBuffer6 + amount6 : d.excessBuffer6,
    };
  });
  const tierLabel = isExcessBuffer ? "Tier-2 Excess Buffer" : "Tier-1 Initial Margin";
  return recomputeDerivedWorkspace(
    {
      ...state,
      desks: updatedDesks,
      lastActionMessage: `Posted ${formatMicroUsdt(amount6)} cUSDT to confidential ${tierLabel}.`,
    },
    settled,
    proofArtifacts,
    disclosedMap,
  );
}

export function fundMutualDefaultReserveOp(
  state: ClearingWorkspaceState,
  settled: ReadonlyMap<string, boolean>,
  proofArtifacts: ReadonlyMap<number, PayableProofArtifact>,
  disclosedMap: ReadonlyMap<number, readonly `0x${string}`[]>,
  amount6: bigint,
): ClearingWorkspaceState {
  if (amount6 <= 0n) {
    throw new RangeError("Default reserve contribution must be greater than 0");
  }
  const desk = state.desks.find((d) => d.id === state.activeDeskId);
  if (!desk) {
    throw new Error("Active desk not found");
  }
  if (desk.wrappedBalance6 < amount6) {
    throw new RangeError("Insufficient cUSDT balance for default fund contribution");
  }
  const updatedDesks = state.desks.map((d) =>
    d.id === desk.id
      ? {
          ...d,
          wrappedBalance6: d.wrappedBalance6 - amount6,
          defaultContrib6: d.defaultContrib6 + amount6,
        }
      : d,
  );
  return recomputeDerivedWorkspace(
    {
      ...state,
      desks: updatedDesks,
      defaultFund6: state.defaultFund6 + amount6,
      lastActionMessage: `Contributed ${formatMicroUsdt(amount6)} cUSDT to Tier-3 Mutualized Default Fund.`,
    },
    settled,
    proofArtifacts,
    disclosedMap,
  );
}

export function simulateDefaultWaterfallStressOp(
  state: ClearingWorkspaceState,
  shockLabel: string,
  shockAmount6: bigint,
): ClearingWorkspaceState {
  if (shockAmount6 <= 0n) {
    throw new RangeError("Stress shock amount must be greater than 0");
  }
  const desk = state.desks.find((d) => d.id === state.activeDeskId);
  const tier1Margin6 =
    state.singlePermitActive && desk ? desk.initialMargin6 : REF_TIER1_MARGIN6;
  const tier2Buffer6 =
    state.singlePermitActive && desk ? desk.excessBuffer6 : REF_TIER2_BUFFER6;
  const result = runInteractiveWaterfallStress({
    shockLabel,
    shockAmount6,
    tier1Margin6,
    tier2Buffer6,
    tier3DefaultFund6: state.defaultFund6,
  });
  const outcomeTag = result.pvpFinalityPreserved
    ? "PvP Finality Preserved (0 peer leaks)"
    : "Tier-4 Tail Breach -> HB-11 Cancel/Refund";
  return {
    ...state,
    lastWaterfallStress: result,
    lastActionMessage: `Waterfall Stress [${shockLabel}]: ${outcomeTag}.`,
  };
}

export function grantAuditorEdgeDisclosureOp(
  state: ClearingWorkspaceState,
  settled: ReadonlyMap<string, boolean>,
  proofArtifacts: ReadonlyMap<number, PayableProofArtifact>,
  disclosedMap: Map<number, `0x${string}`[]>,
  edgeIndex: number,
  auditorAddr: string,
): ClearingWorkspaceState {
  if (!isValidEvmAddress(auditorAddr)) {
    throw new Error("InvalidAuditorAddress: Provide a valid 20-byte 0x EVM address");
  }
  const edge = state.rawEdges[edgeIndex];
  if (!edge) {
    throw new Error(`InvalidEdgeIndex: Edge #${edgeIndex} not found in Cycle #${state.cycleId}`);
  }
  const activeDesk = state.desks.find((d) => d.id === state.activeDeskId);
  if (!activeDesk || (edge.from !== activeDesk.address && edge.to !== activeDesk.address)) {
    throw new Error(
      `UnauthorizedAuditorGrant: ${state.activeDeskId.toUpperCase()} is not debtor or creditor on Edge #${edgeIndex}`,
    );
  }
  const checksummed = getAddress(auditorAddr);
  const existing = disclosedMap.get(edgeIndex) ?? [];
  if (!existing.some((a) => a.toLowerCase() === checksummed.toLowerCase())) {
    disclosedMap.set(edgeIndex, [...existing, checksummed]);
  }
  return recomputeDerivedWorkspace(
    {
      ...state,
      lastActionMessage: `Granted scoped FHE.allow on Edge #${edgeIndex} to auditor ${checksummed.slice(0, 10)}... (peers sealed).`,
    },
    settled,
    proofArtifacts,
    disclosedMap,
  );
}

export function cancelExpiredCyclePositions(
  state: ClearingWorkspaceState,
  settledMap: Map<string, boolean>,
  nowSec: number,
  proofMap: ReadonlyMap<number, PayableProofArtifact> = new Map(),
  disclosedMap: ReadonlyMap<number, readonly `0x${string}`[]> = new Map(),
): ClearingWorkspaceState {
  if (state.cycleStatus !== "CLOSED") {
    throw new Error("WrongCycleState: Only CLOSED cycles can be cancelled on expiry");
  }
  if (state.settlementDeadlineSec === null || nowSec < state.settlementDeadlineSec) {
    throw new Error("SettlementDeadlineNotReached: Settlement window still active");
  }
  const refundedDesks = state.desks.map((d) => {
    const pos = state.netPositions.find((p) => p.address === d.address);
    const refund = pos && !pos.isCreditor && pos.settled ? pos.netAmount6 : 0n;
    return {
      ...d,
      wrappedBalance6: d.wrappedBalance6 + refund,
    };
  });
  settledMap.clear();
  return recomputeDerivedWorkspace(
    {
      ...state,
      desks: refundedDesks,
      cycleStatus: "CANCELLED",
      lastActionMessage: "Expired cycle cancelled; escrowed debtor deposits refunded.",
    },
    settledMap,
    proofMap,
    disclosedMap,
  );
}
