import { describe, expect, it } from "vitest";
import { ClearingSessionController } from "../src/services/clearingSession";
import { EphemeralCredentialVault } from "../src/adapters/storageAdapter";

describe("ClearingSessionController Lifecycle & Guards", () => {
  it("runs wrap -> submit payable -> close -> userDecrypt -> settle -> zeroize", () => {
    const ctrl = new ClearingSessionController();
    const initial = ctrl.getState();
    expect(initial.cycleStatus).toBe("OPEN");
    expect(initial.conservationResidual6).toBe(0n);
    expect(initial.aclAudit.violationCount).toBe(0);
    expect(initial.aclAudit.publicLeakCount).toBe(0);

    // Wrap 1,000 BEP-20 USDT (18 decimals) -> +1,000 cUSDT (6 decimals)
    const wrapped = ctrl.wrapUnderlyingToCUsdt(1_000_000_000_000_000_000_000n);
    const alpha = wrapped.desks.find((d) => d.id === "alpha")!;
    expect(alpha.wrappedBalance6).toBe(6_000_000_000n);

    // Cannot decrypt net position before cycle closes
    expect(() => ctrl.decryptActiveDeskNetPosition()).toThrow(/Close cycle first/);

    // Cannot settle before cycle closes
    expect(() => ctrl.settleOrClaimForActiveDesk()).toThrow(/WrongCycleState/);

    // Submit payable and close
    ctrl.submitPayable("delta", 200_000_000n);
    const closed = ctrl.closeCycle();
    expect(closed.cycleStatus).toBe("CLOSED");

    const dec = ctrl.decryptActiveDeskNetPosition();
    expect(dec.decryptedPositionDeskIds.has("alpha")).toBe(true);
    expect(dec.ramMaterialActive).toBe(true);

    // Zeroize RAM clears revealed balances & decrypted positions
    const wiped = ctrl.zeroizeRam();
    expect(wiped.vaultRevealed).toBe(false);
    expect(wiped.decryptedPositionDeskIds.size).toBe(0);
    expect(wiped.ramMaterialActive).toBe(false);
    expect(wiped.zeroizeCount).toBe(1);

    // Batch settle requires active operator
    ctrl.setOperatorTtl(0);
    expect(() => ctrl.settleEntireCycle()).toThrow(/OperatorExpiredOrNotApproved/);

    ctrl.setOperatorTtl(900);
    const settled = ctrl.settleEntireCycle();
    expect(settled.cycleStatus).toBe("SETTLED");
    expect(settled.conservationResidual6).toBe(0n);

    // Double settle fails
    expect(() => ctrl.settleEntireCycle()).toThrow(/WrongCycleState/);
  });

  it("caps operator TTL at 24 hours and verifies RAM zeroization", () => {
    const ctrl = new ClearingSessionController();
    expect(() => ctrl.setOperatorTtl(86_401)).toThrow(/exceeds|capped/);

    const vault = new EphemeralCredentialVault();
    vault.provisionSessionMaterial();
    expect(vault.hasActiveSessionMaterial()).toBe(true);
    const res = vault.zeroize();
    expect(res.bytesWiped).toBe(97);
    expect(res.allZeroConfirmed).toBe(true);
    expect(vault.hasActiveSessionMaterial()).toBe(false);
  });

  it("HB-11: cancels expired CLOSED cycle and refunds honest debtor escrow", () => {
    const ctrl = new ClearingSessionController();
    const initialBal = ctrl.getState().desks.find((d) => d.id === "alpha")!.wrappedBalance6;
    const closed = ctrl.closeCycle();
    expect(closed.settlementDeadlineSec).not.toBeNull();

    // Honest net debtor settles before expiry
    const settledOne = ctrl.settleOrClaimForActiveDesk();
    const balAfterDeposit = settledOne.desks.find((d) => d.id === "alpha")!.wrappedBalance6;
    expect(balAfterDeposit).toBeLessThan(initialBal);

    // Cancel before settlementDeadline reverts
    expect(() => ctrl.cancelExpiredCycle(closed.settlementDeadlineSec! - 1)).toThrow(
      /SettlementDeadlineNotReached/,
    );

    // Cancel after settlementDeadline restores exact escrow deposit and blocks further settlement
    const cancelled = ctrl.cancelExpiredCycle(closed.settlementDeadlineSec! + 5);
    expect(cancelled.cycleStatus).toBe("CANCELLED");
    expect(cancelled.desks.find((d) => d.id === "alpha")!.wrappedBalance6).toBe(initialBal);
    expect(() => ctrl.settleOrClaimForActiveDesk()).toThrow(/WrongCycleState/);
  });
});
