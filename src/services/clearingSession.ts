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
  DEFAULT_DESKS,
  INITIAL_EDGES,
  buildAuditCertificateFromState,
  type ClearingWorkspaceState,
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
  private state: ClearingWorkspaceState;

  constructor() {
    const nowSec = Math.floor(Date.now() / 1000);
    this.state = recomputeDerivedWorkspace(
      {
        cycleId: 1,
        cycleStatus: "OPEN",
        settlementDeadlineSec: null,
        desks: DEFAULT_DESKS,
        activeDeskId: "alpha",
        operatorUntilSec: nowSec + 900,
        vaultRevealed: false,
        rawEdges: INITIAL_EDGES,
        decryptedPositionDeskIds: new Set<string>(),
        lastActionMessage: "Cycle #1 OPEN on BSC Testnet 97 clearing profile.",
        ramMaterialActive: false,
        zeroizeCount: 0,
      },
      this.settled,
    );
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

  wrapUnderlyingToCUsdt(amount18: bigint): ClearingWorkspaceState {
    const quote = quoteWrap18To6(amount18);
    if (quote.confidentialOutput6 <= 0n) {
      throw new RangeError("Wrap amount below minimum 1 micro-cUSDT (10^12 wei)");
    }
    const desks = this.state.desks.map((desk) => {
      if (desk.id !== this.state.activeDeskId) {
        return desk;
      }
      if (desk.underlyingBalance18 < quote.consumedUnderlying18) {
        throw new RangeError("Insufficient BEP-20 USDT balance for wrap");
      }
      return {
        ...desk,
        underlyingBalance18: desk.underlyingBalance18 - quote.consumedUnderlying18,
        wrappedBalance6: desk.wrappedBalance6 + quote.confidentialOutput6,
      };
    });
    this.state = recomputeDerivedWorkspace(
      {
        ...this.state,
        desks,
        lastActionMessage: `Wrapped ${formatMicroUsdt(quote.confidentialOutput6)} cUSDT (6 decimals).`,
      },
      this.settled,
    );
    return this.state;
  }

  unwrapCUsdtToUnderlying(amount6: bigint): ClearingWorkspaceState {
    if (amount6 <= 0n) {
      throw new RangeError("Unwrap amount must be greater than 0");
    }
    const out18 = quoteUnwrap6To18(amount6);
    const desks = this.state.desks.map((desk) => {
      if (desk.id !== this.state.activeDeskId) {
        return desk;
      }
      if (desk.wrappedBalance6 < amount6) {
        throw new RangeError("Insufficient encrypted cUSDT balance for unwrap");
      }
      return {
        ...desk,
        wrappedBalance6: desk.wrappedBalance6 - amount6,
        underlyingBalance18: desk.underlyingBalance18 + out18,
      };
    });
    this.state = recomputeDerivedWorkspace(
      {
        ...this.state,
        desks,
        lastActionMessage: `Unwrapped ${formatMicroUsdt(amount6)} cUSDT back to BEP-20 USDT.`,
      },
      this.settled,
    );
    return this.state;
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

  revealVaultBalance(): ClearingWorkspaceState {
    this.vault.provisionSessionMaterial();
    this.state = {
      ...this.state,
      vaultRevealed: true,
      ramMaterialActive: this.vault.hasActiveSessionMaterial(),
      lastActionMessage: "EIP-712 userDecrypt succeeded in volatile RAM.",
    };
    return this.state;
  }

  submitPayable(creditorId: string, amount6: bigint): ClearingWorkspaceState {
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
    const nextEdges: RawPayableEdge[] = [
      ...this.state.rawEdges,
      {
        from: debtor.address,
        to: creditor.address,
        amount6,
      },
    ];
    const hcuTxt = HCU_SUBMIT_PAYABLE_BASE.toLocaleString("en-US");
    this.state = recomputeDerivedWorkspace(
      {
        ...this.state,
        rawEdges: nextEdges,
        lastActionMessage: `Submitted O(1) payable (${hcuTxt} HCU) ${debtor.id} -> ${creditor.id}.`,
      },
      this.settled,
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
    );
    return this.state;
  }

  decryptActiveDeskNetPosition(): ClearingWorkspaceState {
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
      lastActionMessage: `User-decrypted private net position for ${this.state.activeDeskId} only.`,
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
