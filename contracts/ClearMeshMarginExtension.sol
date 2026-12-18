// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {FHESafeMath} from "@openzeppelin/confidential-contracts/utils/FHESafeMath.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ClearMeshFheLib} from "./ClearMeshFheLib.sol";
import {ClearMeshStorage} from "./ClearMeshStorage.sol";

/**
 * @title ClearMeshMarginExtension
 * @notice Token-scoped margin custody, cycle-isolated 4-tier FHE waterfall, and auditor ACL grants.
 */
abstract contract ClearMeshMarginExtension is ClearMeshStorage, ReentrancyGuard {
    function postMargin(
        address cToken,
        bool isExcessBuffer,
        externalEuint64 encryptedAmount,
        bytes calldata inputProof
    ) external nonReentrant {
        euint64 paid = _pullConfidentialToken(cToken, encryptedAmount, inputProof);
        mapping(address => euint64) storage slotMap = isExcessBuffer
            ? _excessMarginBuffer[cToken]
            : _initialMargin[cToken];
        (, euint64 nextMargin) = FHESafeMath.tryIncrease(
            ClearMeshFheLib.orZero(slotMap[msg.sender]),
            paid
        );
        slotMap[msg.sender] = nextMargin;
        FHE.allowThis(nextMargin);
        FHE.allow(nextMargin, msg.sender);
        emit MarginPosted(cToken, msg.sender, isExcessBuffer);
    }

    function fundCycleDefaultReserve(
        uint256 cycleId,
        externalEuint64 encryptedAmount,
        bytes calldata inputProof
    ) external nonReentrant {
        Cycle storage c = _requireCycle(cycleId);
        if (c.state != CycleState.OPEN) revert WrongCycleState(c.state, CycleState.OPEN);
        if (block.timestamp > c.submissionDeadline) {
            revert SubmissionDeadlinePassed(c.submissionDeadline, block.timestamp);
        }
        euint64 paid = _pullConfidentialToken(address(c.cToken), encryptedAmount, inputProof);
        (, euint64 nextFund) = FHESafeMath.tryIncrease(
            ClearMeshFheLib.orZero(_cycleDefaultFund[cycleId]),
            paid
        );
        (, euint64 nextContrib) = FHESafeMath.tryIncrease(
            ClearMeshFheLib.orZero(_cycleDefaultContrib[cycleId][msg.sender]),
            paid
        );
        _cycleDefaultFund[cycleId] = nextFund;
        _cycleDefaultContrib[cycleId][msg.sender] = nextContrib;
        FHE.allowThis(nextFund);
        FHE.allowThis(nextContrib);
        FHE.allow(nextContrib, msg.sender);
        emit DefaultReserveFunded(cycleId, msg.sender);
    }

    function withdrawCycleDefaultReserve(uint256 cycleId) external nonReentrant {
        Cycle storage c = _requireCycle(cycleId);
        if (c.state != CycleState.SETTLED && c.state != CycleState.CANCELLED) {
            revert WrongCycleState(c.state, CycleState.SETTLED);
        }
        if (c.state == CycleState.CANCELLED) {
            _restoreDefaultReserveInternal(cycleId);
        }
        euint64 contrib = ClearMeshFheLib.orZero(_cycleDefaultContrib[cycleId][msg.sender]);
        euint64 fund = ClearMeshFheLib.orZero(_cycleDefaultFund[cycleId]);
        euint64 payout = FHE.min(contrib, fund);
        euint64 nextFund = FHE.sub(fund, payout);
        euint64 zeroContrib = FHE.asEuint64(0);

        _cycleDefaultFund[cycleId] = nextFund;
        _cycleDefaultContrib[cycleId][msg.sender] = zeroContrib;
        FHE.allowThis(nextFund);
        FHE.allowThis(zeroContrib);
        FHE.allow(zeroContrib, msg.sender);

        FHE.allowTransient(payout, address(c.cToken));
        c.cToken.confidentialTransfer(msg.sender, payout);
        emit DefaultReserveWithdrawn(cycleId, msg.sender);
    }

    function withdrawUnencumberedMargin(
        address cToken,
        bool isExcessBuffer,
        externalEuint64 encryptedAmount,
        bytes calldata inputProof
    ) external nonReentrant {
        if (cToken == address(0)) revert InvalidTokenAddress(cToken);
        uint256 locks = activeCyclesCount[msg.sender][cToken];
        if (locks != 0) revert MarginLockedInActiveCycles(locks);

        euint64 reqAmt = FHE.fromExternal(encryptedAmount, inputProof);
        mapping(address => euint64) storage slotMap = isExcessBuffer
            ? _excessMarginBuffer[cToken]
            : _initialMargin[cToken];
        (ebool hasBal, euint64 nextMargin) = FHESafeMath.tryDecrease(
            ClearMeshFheLib.orZero(slotMap[msg.sender]),
            reqAmt
        );
        euint64 payout = FHE.select(hasBal, reqAmt, FHE.asEuint64(0));
        slotMap[msg.sender] = nextMargin;
        FHE.allowThis(nextMargin);
        FHE.allow(nextMargin, msg.sender);

        FHE.allowTransient(payout, cToken);
        IERC7984(cToken).confidentialTransfer(msg.sender, payout);
        emit MarginWithdrawn(cToken, msg.sender, isExcessBuffer);
    }

    function executeDefaultWaterfall(uint256 cycleId, address defaulter) external nonReentrant {
        Cycle storage c = _requireCycle(cycleId);
        if (c.state != CycleState.CLOSED) revert WrongCycleState(c.state, CycleState.CLOSED);
        if (block.timestamp < c.settlementDeadline) {
            revert SettlementWindowStillOpen(c.settlementDeadline, block.timestamp);
        }
        if (block.timestamp >= c.waterfallDeadline) {
            revert WaterfallDeadlinePassed(c.waterfallDeadline, block.timestamp);
        }
        if (!hasOptedIn[cycleId][msg.sender] && msg.sender != c.coordinator) {
            revert NotParticipant(msg.sender);
        }
        if (!hasOptedIn[cycleId][defaulter]) revert ParticipantNotOptedIn(defaulter);

        address tok = address(c.cToken);
        NetPosition storage pos = _positions[cycleId][defaulter];
        ClearMeshFheLib.WaterfallOutcome memory wf = ClearMeshFheLib.applyDefaultWaterfallStep(
            pos.remainingDeficit,
            _initialMargin[tok][defaulter],
            _excessMarginBuffer[tok][defaulter],
            _cycleDefaultFund[cycleId],
            defaulter
        );

        _initialMargin[tok][defaulter] = wf.nextTier1;
        _excessMarginBuffer[tok][defaulter] = wf.nextTier2;
        _cycleDefaultFund[cycleId] = wf.nextTier3;
        pos.remainingDeficit = wf.uncovered;

        _applyWaterfallPoolAccounting(cycleId, defaulter, wf);
        emit DefaultWaterfallExecuted(cycleId, defaulter);
    }

    function restoreDefaultReserveOnCancel(uint256 cycleId) external nonReentrant {
        Cycle storage c = _requireCycle(cycleId);
        if (c.state != CycleState.CANCELLED) revert WrongCycleState(c.state, CycleState.CANCELLED);
        _restoreDefaultReserveInternal(cycleId);
    }

    function grantAuditorReadAccess(uint256 cycleId, uint256 edgeIndex, address auditor) external {
        _requireCycle(cycleId);
        if (auditor == address(0)) revert InvalidAuditorAddress(auditor);
        if (edgeIndex >= _edges[cycleId].length) revert InvalidEdgeIndex(edgeIndex);

        EdgeCommitment storage edge = _edges[cycleId][edgeIndex];
        if (msg.sender != edge.debtor && msg.sender != edge.creditor) {
            revert UnauthorizedAuditorGrant(msg.sender);
        }

        FHE.allow(_edgeAmounts[cycleId][edgeIndex], auditor);
        FHE.allow(edge.accepted, auditor);
        emit AuditorDisclosureGranted(cycleId, edgeIndex, msg.sender, auditor);
    }

    function _restoreDefaultReserveInternal(uint256 cycleId) internal {
        if (!FHE.isInitialized(_waterfallTier3Drawn[cycleId])) {
            return;
        }
        euint64 tier3Drawn = _waterfallTier3Drawn[cycleId];
        (ebool poolOk, euint64 nextPool) = FHESafeMath.tryDecrease(
            ClearMeshFheLib.orZero(_poolBalance[cycleId]),
            tier3Drawn
        );
        euint64 restoreAmt = FHE.select(poolOk, tier3Drawn, FHE.asEuint64(0));
        (, euint64 nextFund) = FHESafeMath.tryIncrease(
            ClearMeshFheLib.orZero(_cycleDefaultFund[cycleId]),
            restoreAmt
        );

        _poolBalance[cycleId] = nextPool;
        _cycleDefaultFund[cycleId] = nextFund;
        euint64 zeroVal = FHE.asEuint64(0);
        _waterfallTier3Drawn[cycleId] = zeroVal;
        FHE.allowThis(nextPool);
        FHE.allowThis(nextFund);
        FHE.allowThis(zeroVal);
    }

    function _releaseCycleLocks(uint256 cycleId, Cycle storage c) internal {
        if (c.locksReleased) {
            return;
        }
        c.locksReleased = true;
        address tok = address(c.cToken);
        uint256 len = c.participants.length;
        for (uint256 i = 0; i < len; ++i) {
            address p = c.participants[i];
            if (hasOptedIn[cycleId][p] && activeCyclesCount[p][tok] > 0) {
                activeCyclesCount[p][tok] -= 1;
            }
        }
    }

    function _applyWaterfallPoolAccounting(
        uint256 cycleId,
        address defaulter,
        ClearMeshFheLib.WaterfallOutcome memory wf
    ) private {
        (, euint64 newPool) = FHESafeMath.tryIncrease(
            ClearMeshFheLib.orZero(_poolBalance[cycleId]),
            wf.totalAbsorbed
        );
        (, euint64 newTotalDue) = FHESafeMath.tryDecrease(
            ClearMeshFheLib.orZero(_totalRemainingDeficit[cycleId]),
            wf.totalAbsorbed
        );
        (, euint64 nextDep) = FHESafeMath.tryIncrease(
            ClearMeshFheLib.orZero(_depositedByParticipant[cycleId][defaulter]),
            wf.tier12Drawn
        );
        (, euint64 nextT3) = FHESafeMath.tryIncrease(
            ClearMeshFheLib.orZero(_waterfallTier3Drawn[cycleId]),
            wf.tier3Drawn
        );
        (, euint64 nextWf) = FHESafeMath.tryIncrease(
            ClearMeshFheLib.orZero(_waterfallDrawn[cycleId]),
            wf.totalAbsorbed
        );
        ebool funded = FHE.or(ClearMeshFheLib.orFalse(_legFundedOk[cycleId][defaulter]), wf.fullyCovered);

        _poolBalance[cycleId] = newPool;
        _totalRemainingDeficit[cycleId] = newTotalDue;
        _depositedByParticipant[cycleId][defaulter] = nextDep;
        _waterfallTier3Drawn[cycleId] = nextT3;
        _waterfallDrawn[cycleId] = nextWf;
        _legFundedOk[cycleId][defaulter] = funded;

        FHE.allowThis(newPool);
        FHE.allowThis(newTotalDue);
        FHE.allowThis(nextDep);
        FHE.allow(nextDep, defaulter);
        FHE.allowThis(nextT3);
        FHE.allowThis(nextWf);
        FHE.allowThis(funded);
        FHE.allow(funded, defaulter);
    }

    function _pullConfidentialToken(
        address cToken,
        externalEuint64 encryptedAmount,
        bytes calldata inputProof
    ) private returns (euint64 paid) {
        if (cToken == address(0)) revert InvalidTokenAddress(cToken);
        IERC7984 token = IERC7984(cToken);
        if (!token.isOperator(msg.sender, address(this))) {
            revert OperatorExpiredOrNotApproved(msg.sender, address(this));
        }
        euint64 reqAmt = FHE.fromExternal(encryptedAmount, inputProof);
        FHE.allowTransient(reqAmt, cToken);
        paid = token.confidentialTransferFrom(msg.sender, address(this), reqAmt);
    }
}
