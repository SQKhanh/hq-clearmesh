import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { formatMicroUsdt } from "../src/domain/bigintMath";
import { buildEdgeDisclosureViews, buildSettlementDeskViews } from "../src/domain/confidentialView";
import {
  simulateWaterfallStressNaive,
  solveWaterfallStressKernel,
  type WaterfallStressScenario,
} from "../src/domain/waterfallEngine";
import { ClearingSessionController } from "../src/services/clearingSession";

const TEST_MEMBERS = [
  "0x11111111111111111111111111111111111111A1",
  "0x22222222222222222222222222222222222222B2",
  "0x33333333333333333333333333333333333333C3",
  "0x44444444444444444444444444444444444444D4",
  "0x55555555555555555555555555555555555555E5",
  "0x66666666666666666666666666666666666666F6",
] as const;

const AUDITOR_GRANTED = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as const;
const AUDITOR_UNGRANTED = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC" as const;

const toLo = (v: bigint) => Number(v & 0xffff_ffffn);
const toHi = (v: bigint) => Number(v >> 32n);

describe("ClearMesh Wave 2.0 Property Invariants (IMP-13..18)", () => {
  it("IMP-13 & IMP-14: Waterfall 64-bit CSR kernel matches naive & preserves conservation", async () => {
    const scenarioArb = fc.record({
      defs: fc.array(fc.bigInt({ min: 0n, max: 20_000_000_000n }), { minLength: 6, maxLength: 6 }),
      mars: fc.array(fc.bigInt({ min: 0n, max: 12_000_000_000n }), { minLength: 6, maxLength: 6 }),
      bufs: fc.array(fc.bigInt({ min: 0n, max: 8_000_000_000n }), { minLength: 6, maxLength: 6 }),
      fund6: fc.bigInt({ min: 0n, max: 30_000_000_000n }),
      shocks: fc.array(fc.uniqueArray(fc.integer({ min: 0, max: 5 }), { maxLength: 5 }), {
        minLength: 1,
        maxLength: 8,
      }),
    });

    await fc.assert(
      fc.property(scenarioArb, ({ defs, mars, bufs, fund6, shocks }) => {
        const sortedScens: WaterfallStressScenario[] = shocks.map((s) => ({
          shockMemberIndices: [...s].sort((a, b) => a - b),
        }));
        const defMap = new Map<string, bigint>();
        const marMap = new Map<string, bigint>();
        const bufMap = new Map<string, bigint>();
        const dLo = new Uint32Array(6);
        const dHi = new Uint32Array(6);
        const mLo = new Uint32Array(6);
        const mHi = new Uint32Array(6);
        const bLo = new Uint32Array(6);
        const bHi = new Uint32Array(6);
        for (let i = 0; i < 6; i++) {
          defMap.set(TEST_MEMBERS[i]!, defs[i]!);
          marMap.set(TEST_MEMBERS[i]!, mars[i]!);
          bufMap.set(TEST_MEMBERS[i]!, bufs[i]!);
          dLo[i] = toLo(defs[i]!);
          dHi[i] = toHi(defs[i]!);
          mLo[i] = toLo(mars[i]!);
          mHi[i] = toHi(mars[i]!);
          bLo[i] = toLo(bufs[i]!);
          bHi[i] = toHi(bufs[i]!);
        }

        const totalShocks = sortedScens.reduce((acc, s) => acc + s.shockMemberIndices.length, 0);
        const starts = new Uint32Array(sortedScens.length + 1);
        const shockIds = new Uint16Array(totalShocks);
        let cursor = 0;
        for (let s = 0; s < sortedScens.length; s++) {
          starts[s] = cursor;
          for (const idx of sortedScens[s]!.shockMemberIndices) {
            shockIds[cursor++] = idx;
          }
        }
        starts[sortedScens.length] = cursor;

        const naive = simulateWaterfallStressNaive(
          TEST_MEMBERS,
          defMap,
          marMap,
          bufMap,
          fund6,
          sortedScens,
        );
        const fast = solveWaterfallStressKernel(
          6,
          dLo,
          dHi,
          mLo,
          mHi,
          bLo,
          bHi,
          toLo(fund6),
          toHi(fund6),
          starts,
          shockIds,
        );

        expect(fast).toEqual(naive);
        const sumDrawn =
          fast.tier1DrawnTotal6 +
          fast.tier2DrawnTotal6 +
          fast.tier3DrawnTotal6 +
          fast.uncoveredTotal6;
        expect(sumDrawn).toBe(fast.totalShortfall6);
        expect(fast.pvpPreservedCount + fast.tier4CancelCount).toBe(sortedScens.length);
      }),
      { numRuns: 500 },
    );
  });

  it("IMP-15: Margin & default reserve deposits preserve exact desk balance + pool conservation", async () => {
    await fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 1_500_000_000n }),
        fc.bigInt({ min: 1n, max: 1_500_000_000n }),
        fc.boolean(),
        (marginAmt6, reserveAmt6, asExcess) => {
          const ctrl = new ClearingSessionController();
          const before = ctrl.getState();
          const d0 = before.desks.find((d) => d.id === "alpha")!;
          const totalBefore =
            d0.wrappedBalance6 + d0.initialMargin6 + d0.excessBuffer6 + d0.defaultContrib6;

          ctrl.postDeskMargin(marginAmt6, asExcess);
          const after = ctrl.fundMutualDefaultReserve(reserveAmt6);
          const d1 = after.desks.find((d) => d.id === "alpha")!;
          const totalAfter =
            d1.wrappedBalance6 + d1.initialMargin6 + d1.excessBuffer6 + d1.defaultContrib6;

          expect(totalAfter).toBe(totalBefore);
          expect(after.defaultFund6).toBe(before.defaultFund6 + reserveAmt6);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("IMP-16 & HB-16: Scoped auditor disclosure leaks 0 bits on ungranted edges or peers", async () => {
    await fc.assert(
      fc.property(fc.constantFrom(0, 2), (ownedEdgeIdx) => {
        const ctrl = new ClearingSessionController();
        ctrl.grantAuditorEdgeDisclosure(ownedEdgeIdx, AUDITOR_GRANTED);
        const state = ctrl.getState();

        const grantedViews = buildEdgeDisclosureViews(
          state.desks,
          state.rawEdges,
          state.commitments,
          false,
          "alpha",
          AUDITOR_GRANTED,
        );
        const ungrantedViews = buildEdgeDisclosureViews(
          state.desks,
          state.rawEdges,
          state.commitments,
          false,
          "alpha",
          AUDITOR_UNGRANTED,
        );

        for (let i = 0; i < state.rawEdges.length; i++) {
          const amtText = formatMicroUsdt(state.rawEdges[i]!.amount6);
          if (i === ownedEdgeIdx) {
            expect(grantedViews[i]!.accessStatus).toBe("AUDITOR_GRANTED");
            expect(grantedViews[i]!.amountDisplay).toContain(amtText);
          } else {
            expect(grantedViews[i]!.accessStatus).toBe("ACL_SEALED");
            expect(grantedViews[i]!.amountDisplay).not.toContain(amtText);
          }
          expect(ungrantedViews[i]!.accessStatus).toBe("ACL_SEALED");
          expect(ungrantedViews[i]!.amountDisplay).not.toContain(amtText);
        }
      }),
      { numRuns: 500 },
    );
  });

  it("IMP-17 & IMP-18: Single-permit desk isolation, RAM zeroize, & anti-silent-0 leg verify", async () => {
    await fc.assert(
      fc.property(fc.constantFrom("alpha", "beta", "gamma", "delta"), (deskId) => {
        const ctrl = new ClearingSessionController();
        ctrl.selectActiveDesk(deskId);
        ctrl.closeCycle();
        ctrl.unlockDeskSessionPermit(false);
        const state = ctrl.getState();
        const edgeViews = buildEdgeDisclosureViews(
          state.desks,
          state.rawEdges,
          state.commitments,
          state.singlePermitActive,
          deskId,
        );

        const activeAddr = state.desks.find((d) => d.id === deskId)!.address;
        for (let i = 0; i < edgeViews.length; i++) {
          const ev = edgeViews[i]!;
          const isParty = ev.debtor === activeAddr || ev.creditor === activeAddr;
          expect(ev.accessStatus).toBe(isParty ? "PARTY_UNLOCKED" : "ACL_SEALED");
        }

        ctrl.settleEntireCycle();
        const settledState = ctrl.getState();
        const settledViews = buildSettlementDeskViews(
          settledState.desks,
          settledState.netPositions,
          settledState.decryptedPositionDeskIds,
        );
        for (const sv of settledViews) {
          if (sv.deskId === deskId) {
            expect(sv.legVerifyDisplay).toBe("VERIFIED (paid == due)");
          } else {
            expect(sv.legVerifyDisplay).toBe("ACL_SEALED");
          }
        }

        // Silent-0 detection invariant when settled=true yet legFundedOk=false
        const fakeSilentPos = settledState.netPositions.map((p) =>
          p.address === activeAddr && !p.isCreditor
            ? {
                ...p,
                netAmount6: 100_000_000n,
                legFundedOk: false,
                settled: true,
              }
            : p,
        );
        const silentViews = buildSettlementDeskViews(
          settledState.desks,
          fakeSilentPos,
          settledState.decryptedPositionDeskIds,
        );
        const activeSilent = silentViews.find((v) => v.deskId === deskId)!;
        if (!settledState.netPositions.find((p) => p.address === activeAddr)!.isCreditor) {
          expect(activeSilent.legVerifyDisplay).toBe("SILENT-0 DEFAULT");
        }

        const wiped = ctrl.zeroizeRam();
        const afterZeroViews = buildSettlementDeskViews(
          wiped.desks,
          wiped.netPositions,
          wiped.decryptedPositionDeskIds,
        );
        for (const v of afterZeroViews) {
          expect(v.legVerifyDisplay).toBe("ACL_SEALED");
        }
      }),
      { numRuns: 500 },
    );
  });
});
