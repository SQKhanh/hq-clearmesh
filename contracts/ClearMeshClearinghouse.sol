// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {FHESafeMath} from "@openzeppelin/confidential-contracts/utils/FHESafeMath.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ClearMeshFheLib} from "./ClearMeshFheLib.sol";
import {IClearMeshClearinghouse} from "./IClearMeshClearinghouse.sol";

/**
 * @title ClearMeshClearinghouse
 * @notice Confidential multilateral netting & atomic ERC-7984 cUSDT clearinghouse on BSC.
 */
contract ClearMeshClearinghouse is IClearMeshClearinghouse, ZamaBscConfig, ReentrancyGuard {
    uint256 public constant MAX_PARTICIPANTS = 16;

    uint256 public nextCycleId;
    mapping(uint256 => Cycle) private _cycles;
    mapping(uint256 => EdgeCommitment[]) private _edges;
    mapping(uint256 => mapping(address => bool)) public isParticipant;
    mapping(uint256 => mapping(address => euint64)) private _inflow;
    mapping(uint256 => mapping(address => euint64)) private _outflow;
    mapping(uint256 => mapping(address => NetPosition)) private _positions;
    mapping(uint256 => euint64) private _poolBalance;
    mapping(uint256 => euint64) private _totalRemainingDeficit;

    function createCycle(
        address[] calldata participants,
        address cToken,
        uint48 submissionDeadline
    ) external returns (uint256 cycleId) {
        if (cToken == address(0)) revert InvalidTokenAddress(cToken);
        if (submissionDeadline <= block.timestamp) revert InvalidDeadline(submissionDeadline);
        uint256 len = participants.length;
        if (len < 2 || len > MAX_PARTICIPANTS) revert InvalidParticipantCount(len);

        cycleId = nextCycleId++;
        Cycle storage c = _cycles[cycleId];
        c.coordinator = msg.sender;
        c.cToken = IERC7984(cToken);
        c.submissionDeadline = submissionDeadline;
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
        if (!isParticipant[cycleId][msg.sender]) revert NotParticipant(msg.sender);
        if (!c.cToken.isOperator(msg.sender, address(this))) {
            revert OperatorExpiredOrNotApproved(msg.sender, address(this));
        }

        NetPosition storage pos = _positions[cycleId][msg.sender];
        euint64 due = pos.remainingDeficit;
        FHE.allowTransient(due, address(c.cToken));

        euint64 paid = c.cToken.confidentialTransferFrom(msg.sender, address(this), due);
        euint64 newPool = FHE.add(ClearMeshFheLib.orZero(_poolBalance[cycleId]), paid);
        euint64 newDue = FHE.sub(due, paid);
        euint64 newTotalDue = FHE.sub(ClearMeshFheLib.orZero(_totalRemainingDeficit[cycleId]), paid);

        _poolBalance[cycleId] = newPool;
        pos.remainingDeficit = newDue;
        _totalRemainingDeficit[cycleId] = newTotalDue;
        FHE.allowThis(newPool);
        FHE.allowThis(newDue);
        FHE.allow(newDue, msg.sender);
        FHE.allowThis(newTotalDue);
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

    function getCycleMeta(uint256 cycleId)
        external
        view
        returns (address, address, uint48, CycleState, uint256, uint256)
    {
        Cycle storage c = _requireCycle(cycleId);
        return (
            c.coordinator, address(c.cToken), c.submissionDeadline,
            c.state, c.participants.length, _edges[cycleId].length
        );
    }

    function getCycleParticipants(uint256 cycleId) external view returns (address[] memory) {
        return _requireCycle(cycleId).participants;
    }

    function getEdgeCommitments(uint256 cycleId) external view returns (EdgeCommitment[] memory) {
        _requireCycle(cycleId);
        return _edges[cycleId];
    }

    function getMyHandles(uint256 cycleId, address participant)
        external
        view
        returns (
            euint64 outflowHandle,
            euint64 inflowHandle,
            euint64 netAmountHandle,
            ebool isCreditorHandle,
            euint64 remainingDeficitHandle,
            euint64 remainingSurplusHandle
        )
    {
        _requireCycle(cycleId);
        NetPosition storage pos = _positions[cycleId][participant];
        return (
            _outflow[cycleId][participant],
            _inflow[cycleId][participant],
            pos.netAmount,
            pos.isCreditor,
            pos.remainingDeficit,
            pos.remainingSurplus
        );
    }

    function isHandleAllowed(bytes32 handle, address account) external view returns (bool) {
        return FHE.isAllowed(euint64.wrap(handle), account);
    }

    function isHandlePubliclyDecryptable(bytes32 handle) external view returns (bool) {
        return FHE.isPubliclyDecryptable(euint64.wrap(handle));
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
        _edges[cycleId].push(
            EdgeCommitment(msg.sender, creditor, edgeHandle, bothOk)
        );
        emit EncryptedPayableSubmitted(
            cycleId, msg.sender, creditor, edgeHandle, _edges[cycleId].length - 1
        );
    }

    function _requireCycle(uint256 cycleId) private view returns (Cycle storage) {
        if (cycleId >= nextCycleId) revert CycleNotFound(cycleId);
        return _cycles[cycleId];
    }
}
