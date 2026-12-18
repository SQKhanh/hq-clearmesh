import { HCU_SUBMIT_PAYABLE_BASE } from "../domain/aclAndHcu";
import {
  MAX_OPERATOR_TTL_SECONDS,
  formatMicroUsdt,
  quoteUnwrap6To18,
  quoteWrap18To6,
  validateOperatorExpiry,
} from "../domain/bigintMath";
import type { AuditCertificate, RawPayableEdge } from "../domain/types";
import { EphemeralCredentialVault } from "../adapters/storageAdapter";
import {
  INITIAL_EDGES,
  buildAuditCertificateFromState,
  createInitialWorkspaceSeed,
  type ClearingWorkspaceState,
  type PayableProofArtifact,
} from "./clearingPresets";
import {
  cancelExpiredCyclePositions,
  recomputeDerivedWorkspace,
  settleAllCyclePositions,
  settleSingleDeskPosition,
} from "./clearingFixtures";

export type { ClearingWorkspaceState };

export class ClearingSessionController {
  private vault = new EphemeralCredentialVault();
  private settled = new Map<string, boolean>();
  private proofArtifacts = new Map<number, PayableProofArtifact>();
  private state: ClearingWorkspaceState;

  constructor() {
    const nowSec = Math.floor(Date.now() / 1000);
    this.state = recomputeDerivedWorkspace(createInitialWorkspaceSeed(nowSec), this.settled);
  }

  getState(): ClearingWorkspaceState {
    return this.state;
  }

  selectActiveDesk(deskId: string): ClearingWorkspaceState {
    this.state = {
      ...this.state,
      activeDeskId: deskId,
      lastActionMessage: `Switched active signer perspective to ${deskId.toUpperCase()}.`,
    };
    return this.state;
  }

  private applyDeskBalanceDelta(
    delta18: bigint,
    delta6: bigint,
    message: string,
  ): ClearingWorkspaceState {
    const desks = this.state.desks.map((desk) => {
      if (desk.id !== this.state.activeDeskId) {
        return desk;
      }
      if (delta18 < 0n && desk.underlyingBalance18 < -delta18) {
        throw new RangeError("Insufficient BEP-20 USDT balance for wrap");
      }
      if (delta6 < 0n && desk.wrappedBalance6 < -delta6) {
        throw new RangeError("Insufficient encrypted cUSDT balance for unwrap");
      }
      return {
        ...desk,
        underlyingBalance18: desk.underlyingBalance18 + delta18,
        wrappedBalance6: desk.wrappedBalance6 + delta6,
      };
    });
    this.state = recomputeDerivedWorkspace(
      {
        ...this.state,
        desks,
        lastActionMessage: message,
      },
      this.settled,
      this.proofArtifacts,
    );
    return this.state;
  }

  wrapUnderlyingToCUsdt(amount18: bigint): ClearingWorkspaceState {
    const quote = quoteWrap18To6(amount18);
    if (quote.confidentialOutput6 <= 0n) {
      throw new RangeError("Wrap amount below minimum 1 micro-cUSDT (10^12 wei)");
    }
    return this.applyDeskBalanceDelta(
      -quote.consumedUnderlying18,
      quote.confidentialOutput6,
      `Wrapped ${formatMicroUsdt(quote.confidentialOutput6)} cUSDT (6 decimals).`,
    );
  }

  unwrapCUsdtToUnderlying(amount6: bigint): ClearingWorkspaceState {
    if (amount6 <= 0n) {
      throw new RangeError("Unwrap amount must be greater than 0");
    }
    const out18 = quoteUnwrap6To18(amount6);
    return this.applyDeskBalanceDelta(
      out18,
      -amount6,
      `Unwrapped ${formatMicroUsdt(amount6)} cUSDT back to BEP-20 USDT.`,
    );
  }

  setOperatorTtl(ttlSeconds: number): ClearingWorkspaceState {
    const nowSec = Math.floor(Date.now() / 1000);
    if (ttlSeconds === 0) {
      this.state = {
        ...this.state,
        operatorUntilSec: 0,
        lastActionMessage: "Clearinghouse ERC-7984 operator permission revoked.",
      };
      return this.state;
    }
    if (ttlSeconds > MAX_OPERATOR_TTL_SECONDS) {
      throw new RangeError(`Operator TTL capped at ${MAX_OPERATOR_TTL_SECONDS}s (24h).`);
    }
    const untilSec = nowSec + ttlSeconds;
    const check = validateOperatorExpiry(nowSec, untilSec);
    if (!check.valid) {
      throw new RangeError(check.reason);
    }
    this.state = {
      ...this.state,
      operatorUntilSec: untilSec,
      lastActionMessage: `Short-expiry ERC-7984 operator set for ${ttlSeconds}s.`,
    };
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
    if (this.state.cycleStatus !== "OPEN") {
      throw new Error("WrongCycleState: Cycle must be OPEN to submit payables");
    }
    const debtor = this.state.desks.find((d) => d.id === this.state.activeDeskId);
    const creditor = this.state.desks.find((d) => d.id === creditorId);
    if (!debtor || !creditor || debtor.id === creditor.id) {
      throw new Error("Invalid debtor or creditor desk");
    }
    if (amount6 <= 0n) {
      throw new RangeError("Encrypted payable amount must be > 0");
    }
    if (proofArtifact) {
      if (proofArtifact.boundCycleId !== this.state.cycleId) {
        throw new Error(
          `StaleCycleArtifact: Expected cycle #${proofArtifact.boundCycleId}, active cycle is #${this.state.cycleId}`,
        );
      }
      if (proofArtifact.boundDebtorAddress.toLowerCase() !== debtor.address.toLowerCase()) {
        throw new Error(
          `StaleDeskArtifact: Proof bound to ${proofArtifact.boundDebtorAddress}, active debtor is ${debtor.address}`,
        );
      }
      this.proofArtifacts.set(this.state.rawEdges.length, proofArtifact);
    }
    const nextEdges: RawPayableEdge[] = [
      ...this.state.rawEdges,
      {
        from: debtor.address,
        to: creditor.address,
        amount6,
      },
    ];
    const hcuTxt = HCU_SUBMIT_PAYABLE_BASE.toLocaleString("en-US");
    const srcLabel = proofArtifact?.proofSource ?? "Local Deterministic Fallback";
    this.state = recomputeDerivedWorkspace(
      {
        ...this.state,
        rawEdges: nextEdges,
        lastActionMessage: `Submitted O(1) payable (${hcuTxt} HCU, ${srcLabel}) ${debtor.id} -> ${creditor.id}.`,
      },
      this.settled,
      this.proofArtifacts,
    );
    return this.state;
  }

  closeCycle(): ClearingWorkspaceState {
    if (this.state.cycleStatus !== "OPEN") {
      throw new Error("WrongCycleState: Cycle already closed");
    }
    this.state = recomputeDerivedWorkspace(
      {
        ...this.state,
        cycleStatus: "CLOSED",
        settlementDeadlineSec: Math.floor(Date.now() / 1000) + 3600,
        lastActionMessage: "Cycle closed: homomorphic FHE.ge + FHE.select netting computed.",
      },
      this.settled,
      this.proofArtifacts,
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
    this.state = settleSingleDeskPosition(this.state, this.settled);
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
    this.state = settleAllCyclePositions(this.state, this.settled);
    return this.state;
  }

  cancelExpiredCycle(nowSec: number = Math.floor(Date.now() / 1000)): ClearingWorkspaceState {
    this.state = cancelExpiredCyclePositions(this.state, this.settled, nowSec);
    return this.state;
  }

  zeroizeRam(): ClearingWorkspaceState {
    const res = this.vault.zeroize();
    this.state = {
      ...this.state,
      vaultRevealed: false,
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
    const nextCycleId = this.state.cycleId + 1;
    this.state = recomputeDerivedWorkspace(
      {
        ...this.state,
        cycleId: nextCycleId,
        cycleStatus: "OPEN",
        settlementDeadlineSec: null,
        rawEdges: INITIAL_EDGES,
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
