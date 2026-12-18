// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, ebool, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {FHESafeMath} from "@openzeppelin/confidential-contracts/utils/FHESafeMath.sol";

/**
 * @title ClearMeshFheLib
 * @notice Homomorphic overflow-safe accumulation, 4-tier waterfall, netting, and ACL helpers.
 */
library ClearMeshFheLib {
    struct WaterfallOutcome {
        euint64 nextTier1;
        euint64 nextTier2;
        euint64 nextTier3;
        euint64 tier12Drawn;
        euint64 tier3Drawn;
        euint64 totalAbsorbed;
        euint64 uncovered;
        ebool fullyCovered;
    }

    struct DepositUpdate {
        euint64 nextDeposit;
        euint64 newPool;
        euint64 newDue;
        euint64 newTotalDue;
        ebool legFundedOk;
    }

    function orZero(euint64 value) internal returns (euint64) {
        return FHE.isInitialized(value) ? value : FHE.asEuint64(0);
    }

    function orFalse(ebool value) internal returns (ebool) {
        return FHE.isInitialized(value) ? value : FHE.asEbool(false);
    }

    function safeAccumulatePair(
        euint64 prevOut,
        euint64 prevIn,
        euint64 amount
    ) internal returns (euint64 finalOut, euint64 finalIn, ebool bothOk) {
        (ebool okOut, euint64 nextOut) = FHESafeMath.tryIncrease(prevOut, amount);
        (ebool okIn, euint64 nextIn) = FHESafeMath.tryIncrease(prevIn, amount);
        bothOk = FHE.and(okOut, okIn);
        finalOut = FHE.select(bothOk, nextOut, prevOut);
        finalIn = FHE.select(bothOk, nextIn, prevIn);
    }

    function accumulateGrossVolume(
        euint64 prevGross,
        euint64 amount,
        ebool edgeAccepted
    ) internal returns (euint64) {
        euint64 base = orZero(prevGross);
        (ebool okGross, euint64 nextGross) = FHESafeMath.tryIncrease(base, amount);
        return FHE.select(FHE.and(edgeAccepted, okGross), nextGross, base);
    }

    function computeAndAllowNet(
        euint64 rawInflow,
        euint64 rawOutflow,
        address owner
    )
        internal
        returns (
            euint64 netAmt,
            ebool isCreditor,
            euint64 deficit,
            euint64 surplus
        )
    {
        euint64 inflow = orZero(rawInflow);
        euint64 outflow = orZero(rawOutflow);
        isCreditor = FHE.ge(inflow, outflow);
        netAmt = FHE.select(isCreditor, FHE.sub(inflow, outflow), FHE.sub(outflow, inflow));
        deficit = FHE.select(isCreditor, FHE.asEuint64(0), netAmt);
        surplus = FHE.select(isCreditor, netAmt, FHE.asEuint64(0));

        FHE.allowThis(netAmt);
        FHE.allow(netAmt, owner);
        FHE.allowThis(isCreditor);
        FHE.allow(isCreditor, owner);
        FHE.allowThis(deficit);
        FHE.allow(deficit, owner);
        FHE.allowThis(surplus);
        FHE.allow(surplus, owner);
    }

    function accumulateTotalDeficit(
        euint64 totalDeficit,
        ebool anyOverflow,
        euint64 deficit
    ) internal returns (euint64 nextTotal, ebool nextOverflow) {
        (ebool okTotal, euint64 updated) = FHESafeMath.tryIncrease(totalDeficit, deficit);
        nextTotal = updated;
        nextOverflow = FHE.or(anyOverflow, FHE.not(okTotal));
    }

    function recordDepositAndRemaining(
        euint64 prevDeposit,
        euint64 prevPool,
        euint64 due,
        euint64 prevTotalDue,
        ebool prevLegFundedOk,
        euint64 paid,
        address sender
    ) internal returns (DepositUpdate memory res) {
        (, res.nextDeposit) = FHESafeMath.tryIncrease(orZero(prevDeposit), paid);
        (, res.newPool) = FHESafeMath.tryIncrease(orZero(prevPool), paid);
        res.newDue = FHE.sub(due, paid);
        (, res.newTotalDue) = FHESafeMath.tryDecrease(orZero(prevTotalDue), paid);
        res.legFundedOk = FHE.or(orFalse(prevLegFundedOk), FHE.eq(res.newDue, 0));

        FHE.allowThis(res.nextDeposit);
        FHE.allow(res.nextDeposit, sender);
        FHE.allowThis(res.newPool);
        FHE.allowThis(res.newDue);
        FHE.allow(res.newDue, sender);
        FHE.allowThis(res.newTotalDue);
        FHE.allowThis(res.legFundedOk);
        FHE.allow(res.legFundedOk, sender);
    }

    function computeEscrowRefund(
        euint64 prevDeposit,
        euint64 prevPool,
        address sender
    ) internal returns (euint64 zeroDeposit, euint64 nextPool, euint64 payout) {
        euint64 refund = orZero(prevDeposit);
        zeroDeposit = FHE.asEuint64(0);
        (ebool poolOk, euint64 decreasedPool) = FHESafeMath.tryDecrease(orZero(prevPool), refund);
        nextPool = decreasedPool;
        payout = FHE.select(poolOk, refund, zeroDeposit);

        FHE.allowThis(zeroDeposit);
        FHE.allow(zeroDeposit, sender);
        FHE.allowThis(nextPool);
    }

    function applyDefaultWaterfallStep(
        euint64 rawShortfall,
        euint64 rawTier1Margin,
        euint64 rawTier2Buffer,
        euint64 rawTier3Fund,
        address defaulter
    ) internal returns (WaterfallOutcome memory out) {
        euint64 shortfall = orZero(rawShortfall);
        euint64 tier1 = orZero(rawTier1Margin);
        euint64 tier2 = orZero(rawTier2Buffer);
        euint64 tier3 = orZero(rawTier3Fund);

        euint64 absorb1 = FHE.min(shortfall, tier1);
        out.nextTier1 = FHE.sub(tier1, absorb1);
        euint64 rem1 = FHE.sub(shortfall, absorb1);

        euint64 absorb2 = FHE.min(rem1, tier2);
        out.nextTier2 = FHE.sub(tier2, absorb2);
        euint64 rem2 = FHE.sub(rem1, absorb2);

        out.tier3Drawn = FHE.min(rem2, tier3);
        out.nextTier3 = FHE.sub(tier3, out.tier3Drawn);
        out.uncovered = FHE.sub(rem2, out.tier3Drawn);

        out.tier12Drawn = FHE.add(absorb1, absorb2);
        out.totalAbsorbed = FHE.sub(shortfall, out.uncovered);
        out.fullyCovered = FHE.eq(out.uncovered, 0);

        FHE.allowThis(out.nextTier1);
        FHE.allow(out.nextTier1, defaulter);
        FHE.allowThis(out.nextTier2);
        FHE.allow(out.nextTier2, defaulter);
        FHE.allowThis(out.nextTier3);
        FHE.allowThis(out.uncovered);
        FHE.allow(out.uncovered, defaulter);
        FHE.allowThis(out.fullyCovered);
        FHE.allow(out.fullyCovered, defaulter);
    }
}
