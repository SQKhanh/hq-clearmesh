// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {FHESafeMath} from "@openzeppelin/confidential-contracts/utils/FHESafeMath.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ClearMeshFheLib} from "./ClearMeshFheLib.sol";
import {ClearMeshStorage} from "./ClearMeshStorage.sol";

/**
 * @title ClearMeshClearinghouse
 * @notice Confidential multilateral netting & atomic ERC-7984 cUSDT clearinghouse on BSC.
 */
contract ClearMeshClearinghouse is ClearMeshStorage, ZamaBscConfig, ReentrancyGuard {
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
        uint256 rawDeadline = block.timestamp + uint256(c.settlementWindow);
        c.settlementDeadline = rawDeadline > type(uint64).max ? type(uint64).max : uint64(rawDeadline);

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

            (totalDeficit, anyDeficitOverflow) = ClearMeshFheLib.accumulateTotalDeficit(
                totalDeficit,
                anyDeficitOverflow,
                deficit
            );
        }

        _totalRemainingDeficit[cycleId] = totalDeficit;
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
        if (block.timestamp > c.settlementDeadline) {
            revert SettlementDeadlinePassed(c.settlementDeadline, block.timestamp);
        }
        if (!isParticipant[cycleId][msg.sender]) revert NotParticipant(msg.sender);
        if (!c.cToken.isOperator(msg.sender, address(this))) {
            revert OperatorExpiredOrNotApproved(msg.sender, address(this));
        }

        NetPosition storage pos = _positions[cycleId][msg.sender];
        euint64 due = pos.remainingDeficit;
        FHE.allowTransient(due, address(c.cToken));

        euint64 paid = c.cToken.confidentialTransferFrom(msg.sender, address(this), due);
        (
            euint64 nextDeposit,
            euint64 newPool,
            euint64 newDue,
            euint64 newTotalDue
        ) = ClearMeshFheLib.recordDepositAndRemaining(
            _depositedByParticipant[cycleId][msg.sender],
            _poolBalance[cycleId],
            due,
            _totalRemainingDeficit[cycleId],
            paid,
            msg.sender
        );

        _depositedByParticipant[cycleId][msg.sender] = nextDeposit;
        _poolBalance[cycleId] = newPool;
        pos.remainingDeficit = newDue;
        _totalRemainingDeficit[cycleId] = newTotalDue;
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

    function requestCycleSolventAudit(uint256 cycleId) external {
        Cycle storage c = _requireCycle(cycleId);
        if (c.state != CycleState.CLOSED) revert WrongCycleState(c.state, CycleState.CLOSED);
        ebool zeroRemaining = FHE.eq(ClearMeshFheLib.orZero(_totalRemainingDeficit[cycleId]), 0);
        ebool noOverflow = FHE.not(c.deficitOverflow);
        ebool isSolvent = FHE.and(zeroRemaining, noOverflow);
        FHE.allowThis(isSolvent);
        FHE.makePubliclyDecryptable(isSolvent);
        c.solventAuditHandle = isSolvent;
        emit CycleSolventAuditRequested(cycleId, ebool.unwrap(isSolvent));
    }

    function finalizeCycle(
        uint256 cycleId,
        bool isSolvent,
        bytes calldata decryptionProof
    ) external {
        Cycle storage c = _requireCycle(cycleId);
        if (c.state != CycleState.CLOSED) revert WrongCycleState(c.state, CycleState.CLOSED);
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = ebool.unwrap(c.solventAuditHandle);
        FHE.checkSignatures(handles, abi.encode(isSolvent), decryptionProof);
        if (!isSolvent) revert CycleNotSolvent();
        c.state = CycleState.SETTLED;
        emit CycleSettled(cycleId);
    }

    function cancelExpiredCycle(uint256 cycleId) external {
        Cycle storage c = _requireCycle(cycleId);
        if (c.state != CycleState.CLOSED) revert WrongCycleState(c.state, CycleState.CLOSED);
        if (block.timestamp < c.settlementDeadline) {
            revert SettlementDeadlineNotReached(c.settlementDeadline, block.timestamp);
        }
        c.state = CycleState.CANCELLED;
        emit CycleCancelled(cycleId, c.settlementDeadline);
    }

    function refundCancelledDeposit(uint256 cycleId) external nonReentrant {
        Cycle storage c = _requireCycle(cycleId);
        if (c.state != CycleState.CANCELLED) revert WrongCycleState(c.state, CycleState.CANCELLED);
        if (!isParticipant[cycleId][msg.sender]) revert NotParticipant(msg.sender);

        (euint64 zeroDeposit, euint64 nextPool, euint64 payout) = ClearMeshFheLib.computeEscrowRefund(
            _depositedByParticipant[cycleId][msg.sender],
            _poolBalance[cycleId],
            msg.sender
        );
        _depositedByParticipant[cycleId][msg.sender] = zeroDeposit;
        _poolBalance[cycleId] = nextPool;

        FHE.allowTransient(payout, address(c.cToken));
        c.cToken.confidentialTransfer(msg.sender, payout);
        emit CancelledDepositRefunded(cycleId, msg.sender);
    }

    function _createCycle(
        address[] calldata participants,
        address cToken,
        uint48 submissionDeadline,
        uint64 settlementWindow
    ) private returns (uint256 cycleId) {
        if (cToken == address(0)) revert InvalidTokenAddress(cToken);
        if (submissionDeadline <= block.timestamp) revert InvalidDeadline(submissionDeadline);
        if (
            settlementWindow < MIN_SETTLEMENT_WINDOW ||
            settlementWindow > MAX_SETTLEMENT_WINDOW ||
            uint256(block.timestamp) + uint256(settlementWindow) > type(uint64).max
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
        if (creditor == msg.sender) revert SelfObligationNotAllowed(msg.sender);

        (euint64 finalOut, euint64 finalIn, ebool bothOk) = ClearMeshFheLib.safeAccumulatePair(
            _outflow[cycleId][msg.sender],
            _inflow[cycleId][creditor],
            amount
        );
        _outflow[cycleId][msg.sender] = finalOut;
        _inflow[cycleId][creditor] = finalIn;

        FHE.allowThis(finalOut);
        FHE.allow(finalOut, msg.sender);
        FHE.allowThis(finalIn);
        FHE.allowThis(amount);
        FHE.allow(amount, msg.sender);
        FHE.allowThis(bothOk);
        FHE.allow(bothOk, msg.sender);
        FHE.allow(bothOk, creditor);

        bytes32 edgeHandle = euint64.unwrap(amount);
        _edges[cycleId].push(EdgeCommitment(msg.sender, creditor, edgeHandle, bothOk));
        emit EncryptedPayableSubmitted(
            cycleId,
            msg.sender,
            creditor,
            edgeHandle,
            _edges[cycleId].length - 1
        );
    }
}
