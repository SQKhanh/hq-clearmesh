// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {FHESafeMath} from "@openzeppelin/confidential-contracts/utils/FHESafeMath.sol";
import {ClearMeshAuditExtension} from "./ClearMeshAuditExtension.sol";
import {ClearMeshFheLib} from "./ClearMeshFheLib.sol";

/**
 * @title ClearMeshClearinghouse
 * @notice Confidential multilateral netting, 4-tier FHE default waterfall, and atomic ERC-7984 settlement.
 */
contract ClearMeshClearinghouse is ClearMeshAuditExtension, ZamaBscConfig {
    function createCycle(
        address[] calldata participants,
        address cToken,
        uint48 submissionDeadline
    ) external returns (uint256 cycleId) {
        return _createCycle(participants, cToken, submissionDeadline, DEFAULT_SETTLEMENT_WINDOW);
    }

    function createCycleWithWindow(
        address[] calldata participants,
        address cToken,
        uint48 submissionDeadline,
        uint64 settlementWindow
    ) external returns (uint256 cycleId) {
        return _createCycle(participants, cToken, submissionDeadline, settlementWindow);
    }

    function optInToCycle(uint256 cycleId) external {
        Cycle storage c = _requireCycle(cycleId);
        if (c.state != CycleState.OPEN) revert WrongCycleState(c.state, CycleState.OPEN);
        if (block.timestamp > c.submissionDeadline) {
            revert SubmissionDeadlinePassed(c.submissionDeadline, block.timestamp);
        }
        if (!isParticipant[cycleId][msg.sender]) revert NotParticipant(msg.sender);
        if (!hasOptedIn[cycleId][msg.sender]) {
            hasOptedIn[cycleId][msg.sender] = true;
            activeCyclesCount[msg.sender][address(c.cToken)] += 1;
            emit ParticipantOptedIn(cycleId, msg.sender);
        }
    }

    function submitEncryptedPayable(
        uint256 cycleId,
        address creditor,
        externalEuint64 encryptedAmount,
        bytes calldata inputProof
    ) external {
        euint64 amount = FHE.fromExternal(encryptedAmount, inputProof);
        _recordPayable(cycleId, creditor, amount);
    }

    function submitApprovedPayable(
        uint256 cycleId,
        address creditor,
        euint64 encryptedAmount
    ) external {
        if (!FHE.isSenderAllowed(encryptedAmount)) revert SenderNotAllowed();
        _recordPayable(cycleId, creditor, encryptedAmount);
    }

    function closeCycle(uint256 cycleId) external {
        Cycle storage c = _requireCycle(cycleId);
        if (c.state != CycleState.OPEN) revert WrongCycleState(c.state, CycleState.OPEN);
        if (msg.sender != c.coordinator && block.timestamp <= c.submissionDeadline) {
            revert UnauthorizedClose(msg.sender);
        }

        c.state = CycleState.CLOSED;
        {
            uint256 sDeadline = block.timestamp + uint256(c.settlementWindow);
            uint256 wDeadline = sDeadline + uint256(c.settlementWindow);
            c.settlementDeadline = sDeadline > type(uint64).max ? type(uint64).max : uint64(sDeadline);
            c.waterfallDeadline = wDeadline > type(uint64).max ? type(uint64).max : uint64(wDeadline);
        }

        euint64 totalDeficit = FHE.asEuint64(0);
        ebool anyDeficitOverflow = FHE.asEbool(false);
        uint256 len = c.participants.length;

        for (uint256 i = 0; i < len; ++i) {
            address p = c.participants[i];
            (
                euint64 netAmt,
                ebool isCreditor,
                euint64 deficit,
                euint64 surplus
            ) = ClearMeshFheLib.computeAndAllowNet(_inflow[cycleId][p], _outflow[cycleId][p], p);

            _positions[cycleId][p] = NetPosition({
                netAmount: netAmt,
                isCreditor: isCreditor,
                remainingDeficit: deficit,
                remainingSurplus: surplus,
                initialized: true
            });

            ebool preFunded = FHE.eq(deficit, 0);
            _legFundedOk[cycleId][p] = preFunded;
            FHE.allowThis(preFunded);
            FHE.allow(preFunded, p);

            (totalDeficit, anyDeficitOverflow) = ClearMeshFheLib.accumulateTotalDeficit(
                totalDeficit,
                anyDeficitOverflow,
                deficit
            );
        }

        _totalRemainingDeficit[cycleId] = totalDeficit;
        _cycleInitialNetVolume[cycleId] = totalDeficit;
        c.deficitOverflow = anyDeficitOverflow;
        FHE.allowThis(totalDeficit);
        FHE.allowThis(anyDeficitOverflow);
        _poolBalance[cycleId] = FHE.asEuint64(0);
        FHE.allowThis(_poolBalance[cycleId]);
        emit CycleClosed(cycleId, len);
    }

    function settleNetDeficit(uint256 cycleId) external nonReentrant {
        Cycle storage c = _requireCycle(cycleId);
        if (c.state != CycleState.CLOSED) revert WrongCycleState(c.state, CycleState.CLOSED);
        if (block.timestamp >= c.settlementDeadline) {
            revert SettlementDeadlinePassed(c.settlementDeadline, block.timestamp);
        }
        if (!isParticipant[cycleId][msg.sender]) revert NotParticipant(msg.sender);
        if (!hasOptedIn[cycleId][msg.sender]) revert ParticipantNotOptedIn(msg.sender);
        if (!c.cToken.isOperator(msg.sender, address(this))) {
            revert OperatorExpiredOrNotApproved(msg.sender, address(this));
        }

        NetPosition storage pos = _positions[cycleId][msg.sender];
        euint64 due = pos.remainingDeficit;
        FHE.allowTransient(due, address(c.cToken));

        euint64 paid = c.cToken.confidentialTransferFrom(msg.sender, address(this), due);
        ClearMeshFheLib.DepositUpdate memory u = ClearMeshFheLib.recordDepositAndRemaining(
            _depositedByParticipant[cycleId][msg.sender],
            _poolBalance[cycleId],
            due,
            _totalRemainingDeficit[cycleId],
            _legFundedOk[cycleId][msg.sender],
            paid,
            msg.sender
        );

        _depositedByParticipant[cycleId][msg.sender] = u.nextDeposit;
        _poolBalance[cycleId] = u.newPool;
        pos.remainingDeficit = u.newDue;
        _totalRemainingDeficit[cycleId] = u.newTotalDue;
        _legFundedOk[cycleId][msg.sender] = u.legFundedOk;
        emit NetDeficitSettled(cycleId, msg.sender);
    }

    function claimNetSurplus(uint256 cycleId) external nonReentrant {
        Cycle storage c = _requireCycle(cycleId);
        if (c.state != CycleState.SETTLED) revert WrongCycleState(c.state, CycleState.SETTLED);
        if (!isParticipant[cycleId][msg.sender]) revert NotParticipant(msg.sender);

        NetPosition storage pos = _positions[cycleId][msg.sender];
        euint64 owed = pos.remainingSurplus;
        euint64 pool = ClearMeshFheLib.orZero(_poolBalance[cycleId]);
        (ebool solvent, euint64 nextPool) = FHESafeMath.tryDecrease(pool, owed);
        euint64 payout = FHE.select(solvent, owed, FHE.asEuint64(0));
        euint64 newOwed = FHE.sub(owed, payout);

        _poolBalance[cycleId] = nextPool;
        pos.remainingSurplus = newOwed;
        FHE.allowThis(nextPool);
        FHE.allowThis(newOwed);
        FHE.allow(newOwed, msg.sender);

        FHE.allowTransient(payout, address(c.cToken));
        c.cToken.confidentialTransfer(msg.sender, payout);
        emit NetSurplusClaimed(cycleId, msg.sender);
    }

    function _createCycle(
        address[] calldata participants,
        address cToken,
        uint48 submissionDeadline,
        uint64 settlementWindow
    ) private returns (uint256 cycleId) {
        if (cToken == address(0)) revert InvalidTokenAddress(cToken);
        uint256 minSub = block.timestamp + uint256(MIN_SUBMISSION_WINDOW);
        uint256 maxSub = block.timestamp + uint256(MAX_SUBMISSION_WINDOW);
        if (submissionDeadline < minSub || submissionDeadline > maxSub) {
            revert InvalidSubmissionDeadline(submissionDeadline);
        }
        if (
            settlementWindow < MIN_SETTLEMENT_WINDOW ||
            settlementWindow > MAX_SETTLEMENT_WINDOW ||
            block.timestamp + 2 * uint256(settlementWindow) > type(uint64).max
        ) {
            revert InvalidSettlementWindow(settlementWindow);
        }
        uint256 len = participants.length;
        if (len < 2 || len > MAX_PARTICIPANTS) revert InvalidParticipantCount(len);

        cycleId = nextCycleId++;
        Cycle storage c = _cycles[cycleId];
        c.coordinator = msg.sender;
        c.cToken = IERC7984(cToken);
        c.submissionDeadline = submissionDeadline;
        c.settlementWindow = settlementWindow;
        c.state = CycleState.OPEN;

        for (uint256 i = 0; i < len; ++i) {
            address p = participants[i];
            if (p == address(0)) revert InvalidParticipantAddress(p);
            if (isParticipant[cycleId][p]) revert DuplicateParticipant(p);
            isParticipant[cycleId][p] = true;
            c.participants.push(p);
            if (p == msg.sender) {
                hasOptedIn[cycleId][p] = true;
                activeCyclesCount[p][cToken] += 1;
                emit ParticipantOptedIn(cycleId, p);
            }
        }
        emit CycleCreated(cycleId, msg.sender, cToken, len, submissionDeadline);
    }

    function _recordPayable(uint256 cycleId, address creditor, euint64 amount) private {
        Cycle storage c = _requireCycle(cycleId);
        if (c.state != CycleState.OPEN) revert WrongCycleState(c.state, CycleState.OPEN);
        if (block.timestamp > c.submissionDeadline) {
            revert SubmissionDeadlinePassed(c.submissionDeadline, block.timestamp);
        }
        if (!isParticipant[cycleId][msg.sender]) revert NotParticipant(msg.sender);
        if (!isParticipant[cycleId][creditor]) revert NotParticipant(creditor);
        if (!hasOptedIn[cycleId][msg.sender]) revert ParticipantNotOptedIn(msg.sender);
        if (!hasOptedIn[cycleId][creditor]) revert ParticipantNotOptedIn(creditor);
        if (creditor == msg.sender) revert SelfObligationNotAllowed(msg.sender);

        (euint64 finalOut, euint64 finalIn, ebool bothOk) = ClearMeshFheLib.safeAccumulatePair(
            _outflow[cycleId][msg.sender],
            _inflow[cycleId][creditor],
            amount
        );
        euint64 nextGross = ClearMeshFheLib.accumulateGrossVolume(
            _cycleGrossVolume[cycleId],
            amount,
            bothOk
        );
        _outflow[cycleId][msg.sender] = finalOut;
        _inflow[cycleId][creditor] = finalIn;
        _cycleGrossVolume[cycleId] = nextGross;

        FHE.allowThis(finalOut);
        FHE.allow(finalOut, msg.sender);
        FHE.allowThis(finalIn);
        FHE.allowThis(nextGross);
        FHE.allowThis(amount);
        FHE.allow(amount, msg.sender);
        FHE.allowThis(bothOk);
        FHE.allow(bothOk, msg.sender);
        FHE.allow(bothOk, creditor);

        uint256 edgeIdx = _edges[cycleId].length;
        _edgeAmounts[cycleId][edgeIdx] = amount;
        bytes32 edgeHandle = euint64.unwrap(amount);
        _edges[cycleId].push(EdgeCommitment(msg.sender, creditor, edgeHandle, bothOk));
        emit EncryptedPayableSubmitted(cycleId, msg.sender, creditor, edgeHandle, edgeIdx);
    }
}
