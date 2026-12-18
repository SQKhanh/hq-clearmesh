import { validateOperatorExpiry } from "../domain/bigintMath";
import type { AuditCertificate } from "../domain/types";
import { EphemeralCredentialVault } from "../adapters/storageAdapter";
import {
  INITIAL_EDGES,
  buildAuditCertificateFromState,
  createInitialWorkspaceSeed,
  type ClearingWorkspaceState,
  type PayableProofArtifact,
} from "./clearingPresets";
import {
  recomputeDerivedWorkspace,
  settleAllCyclePositions,
  settleSingleDeskPosition,
} from "./clearingFixtures";
import {
  setOperatorTtlOp,
  submitPayableOp,
  unwrapCUsdtOp,
  wrapUnderlyingOp,
} from "./clearingVaultOps";
import {
  cancelExpiredCyclePositions,
  fundMutualDefaultReserveOp,
  grantAuditorEdgeDisclosureOp,
  postDeskMarginOp,
  simulateDefaultWaterfallStressOp,
  unlockDeskSessionOp,
} from "./clearingWave2Ops";

export type { ClearingWorkspaceState };

export class ClearingSessionController {
  private vault = new EphemeralCredentialVault();
  private settled = new Map<string, boolean>();
  private proofArtifacts = new Map<number, PayableProofArtifact>();
  private disclosedAuditors = new Map<number, `0x${string}`[]>();
  private state: ClearingWorkspaceState;

  constructor() {
    const nowSec = Math.floor(Date.now() / 1000);
    this.state = recomputeDerivedWorkspace(createInitialWorkspaceSeed(nowSec), this.settled);
  }

  getState(): ClearingWorkspaceState {
    return this.state;
  }

  selectActiveDesk(deskId: string): ClearingWorkspaceState {
    const changed = deskId !== this.state.activeDeskId;
    this.state = {
      ...this.state,
      activeDeskId: deskId,
      vaultRevealed: changed ? false : this.state.vaultRevealed,
      singlePermitActive: changed ? false : this.state.singlePermitActive,
      lastWaterfallStress: changed ? null : this.state.lastWaterfallStress,
      lastActionMessage: `Switched active signer perspective to ${deskId.toUpperCase()}.`,
    };
    return this.state;
  }

  unlockDeskSessionPermit(walletEip712Used: boolean = false): ClearingWorkspaceState {
    this.state = unlockDeskSessionOp(
      this.vault,
      this.state,
      this.settled,
      this.proofArtifacts,
      this.disclosedAuditors,
      walletEip712Used,
    );
    return this.state;
  }

  postDeskMargin(amount6: bigint, isExcessBuffer: boolean = false): ClearingWorkspaceState {
    this.state = postDeskMarginOp(
      this.state,
      this.settled,
      this.proofArtifacts,
      this.disclosedAuditors,
      amount6,
      isExcessBuffer,
    );
    return this.state;
  }

  fundMutualDefaultReserve(amount6: bigint): ClearingWorkspaceState {
    this.state = fundMutualDefaultReserveOp(
      this.state,
      this.settled,
      this.proofArtifacts,
      this.disclosedAuditors,
      amount6,
    );
    return this.state;
  }

  simulateDefaultWaterfallStress(
    shockLabel: string,
    shockAmount6: bigint,
  ): ClearingWorkspaceState {
    this.state = simulateDefaultWaterfallStressOp(this.state, shockLabel, shockAmount6);
    return this.state;
  }

  grantAuditorEdgeDisclosure(edgeIndex: number, auditorAddr: string): ClearingWorkspaceState {
    this.state = grantAuditorEdgeDisclosureOp(
      this.state,
      this.settled,
      this.proofArtifacts,
      this.disclosedAuditors,
      edgeIndex,
      auditorAddr,
    );
    return this.state;
  }

  wrapUnderlyingToCUsdt(amount18: bigint): ClearingWorkspaceState {
    this.state = wrapUnderlyingOp(
      this.state,
      this.settled,
      this.proofArtifacts,
      this.disclosedAuditors,
      amount18,
    );
    return this.state;
  }

  unwrapCUsdtToUnderlying(amount6: bigint): ClearingWorkspaceState {
    this.state = unwrapCUsdtOp(
      this.state,
      this.settled,
      this.proofArtifacts,
      this.disclosedAuditors,
      amount6,
    );
    return this.state;
  }

  setOperatorTtl(ttlSeconds: number): ClearingWorkspaceState {
    this.state = setOperatorTtlOp(this.state, ttlSeconds);
    return this.state;
  }

  revealVaultBalance(walletEip712Used: boolean = false): ClearingWorkspaceState {
    this.vault.provisionSessionMaterial();
    this.state = {
      ...this.state,
      vaultRevealed: true,
      ramMaterialActive: this.vault.hasActiveSessionMaterial(),
      lastActionMessage: walletEip712Used
        ? "EIP-712 KMS userDecrypt succeeded in volatile RAM."
        : "Local Session Decrypt in volatile RAM (Connect Wallet for Onchain KMS EIP-712).",
    };
    return this.state;
  }

  submitPayable(
    creditorId: string,
    amount6: bigint,
    proofArtifact?: PayableProofArtifact,
  ): ClearingWorkspaceState {
    this.state = submitPayableOp(
      this.state,
      this.settled,
      this.proofArtifacts,
      this.disclosedAuditors,
      creditorId,
      amount6,
      proofArtifact,
    );
    return this.state;
  }

  closeCycle(): ClearingWorkspaceState {
    if (this.state.cycleStatus !== "OPEN") {
      throw new Error("WrongCycleState: Cycle already closed");
    }
    const nextDecrypted = new Set(this.state.decryptedPositionDeskIds);
    if (this.state.singlePermitActive) {
      nextDecrypted.add(this.state.activeDeskId);
    }
    this.state = recomputeDerivedWorkspace(
      {
        ...this.state,
        cycleStatus: "CLOSED",
        settlementDeadlineSec: Math.floor(Date.now() / 1000) + 3600,
        decryptedPositionDeskIds: nextDecrypted,
        lastActionMessage: "Cycle closed: homomorphic FHE.ge + FHE.select netting computed.",
      },
      this.settled,
      this.proofArtifacts,
      this.disclosedAuditors,
    );
    return this.state;
  }

  decryptActiveDeskNetPosition(walletEip712Used: boolean = false): ClearingWorkspaceState {
    if (this.state.cycleStatus === "OPEN") {
      throw new Error("Close cycle first before decrypting netted positions");
    }
    this.vault.provisionSessionMaterial();
    const nextSet = new Set(this.state.decryptedPositionDeskIds);
    nextSet.add(this.state.activeDeskId);
    this.state = {
      ...this.state,
      decryptedPositionDeskIds: nextSet,
      ramMaterialActive: this.vault.hasActiveSessionMaterial(),
      lastActionMessage: walletEip712Used
        ? `EIP-712 KMS userDecrypt succeeded for ${this.state.activeDeskId} only.`
        : `Local Session Decrypt in volatile RAM for ${this.state.activeDeskId} only (Connect Wallet for EIP-712 KMS).`,
    };
    return this.state;
  }

  settleOrClaimForActiveDesk(): ClearingWorkspaceState {
    this.state = settleSingleDeskPosition(
      this.state,
      this.settled,
      this.proofArtifacts,
      this.disclosedAuditors,
    );
    return this.state;
  }

  settleEntireCycle(): ClearingWorkspaceState {
    if (this.state.cycleStatus !== "CLOSED") {
      throw new Error("WrongCycleState: Cycle must be CLOSED to batch-settle");
    }
    const opCheck = validateOperatorExpiry(
      Math.floor(Date.now() / 1000),
      this.state.operatorUntilSec,
    );
    if (!opCheck.valid) {
      throw new Error(`OperatorExpiredOrNotApproved: ${opCheck.reason}`);
    }
    this.state = settleAllCyclePositions(
      this.state,
      this.settled,
      this.proofArtifacts,
      this.disclosedAuditors,
    );
    return this.state;
  }

  cancelExpiredCycle(nowSec: number = Math.floor(Date.now() / 1000)): ClearingWorkspaceState {
    this.state = cancelExpiredCyclePositions(
      this.state,
      this.settled,
      nowSec,
      this.proofArtifacts,
      this.disclosedAuditors,
    );
    return this.state;
  }

  zeroizeRam(): ClearingWorkspaceState {
    const res = this.vault.zeroize();
    this.state = {
      ...this.state,
      vaultRevealed: false,
      singlePermitActive: false,
      lastWaterfallStress: null,
      decryptedPositionDeskIds: new Set<string>(),
      ramMaterialActive: this.vault.hasActiveSessionMaterial(),
      zeroizeCount: this.vault.getZeroizeCount(),
      lastActionMessage: `RAM zeroized (${res.bytesWiped} bytes wiped, confirmed=0).`,
    };
    return this.state;
  }

  resetCycle(): ClearingWorkspaceState {
    this.settled = new Map<string, boolean>();
    this.proofArtifacts = new Map<number, PayableProofArtifact>();
    this.disclosedAuditors = new Map<number, `0x${string}`[]>();
    const nextCycleId = this.state.cycleId + 1;
    this.state = recomputeDerivedWorkspace(
      {
        ...this.state,
        cycleId: nextCycleId,
        cycleStatus: "OPEN",
        settlementDeadlineSec: null,
        rawEdges: INITIAL_EDGES,
        singlePermitActive: false,
        vaultRevealed: false,
        lastWaterfallStress: null,
        decryptedPositionDeskIds: new Set<string>(),
        lastActionMessage: `Started fresh Clearing Cycle #${nextCycleId}.`,
      },
      this.settled,
    );
    return this.state;
  }

  buildAuditCertificate(): AuditCertificate {
    return buildAuditCertificateFromState(this.state);
  }
}
