// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, ebool, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {FHESafeMath} from "@openzeppelin/confidential-contracts/utils/FHESafeMath.sol";

/**
 * @title ClearMeshFheLib
 * @notice Homomorphic overflow-safe accumulation, branchless netting, and ACL primitives.
 */
library ClearMeshFheLib {
    function orZero(euint64 value) internal returns (euint64) {
        return FHE.isInitialized(value) ? value : FHE.asEuint64(0);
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
        euint64 paid,
        address sender
    )
        internal
        returns (
            euint64 nextDeposit,
            euint64 newPool,
            euint64 newDue,
            euint64 newTotalDue
        )
    {
        (, nextDeposit) = FHESafeMath.tryIncrease(orZero(prevDeposit), paid);
        (, newPool) = FHESafeMath.tryIncrease(orZero(prevPool), paid);
        newDue = FHE.sub(due, paid);
        (, newTotalDue) = FHESafeMath.tryDecrease(orZero(prevTotalDue), paid);

        FHE.allowThis(nextDeposit);
        FHE.allow(nextDeposit, sender);
        FHE.allowThis(newPool);
        FHE.allowThis(newDue);
        FHE.allow(newDue, sender);
        FHE.allowThis(newTotalDue);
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
}
