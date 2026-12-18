// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, ebool, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ClearMeshFheLib} from "./ClearMeshFheLib.sol";
import {ClearMeshMarginExtension} from "./ClearMeshMarginExtension.sol";

/**
 * @title ClearMeshAuditExtension
 * @notice KMS-signed macro efficiency audits, expiry cancellation, and atomic escrow refunds.
 */
abstract contract ClearMeshAuditExtension is ClearMeshMarginExtension {
    function requestCycleSolventAudit(uint256 cycleId) external {
        Cycle storage c = _requireCycle(cycleId);
        if (c.state != CycleState.CLOSED) revert WrongCycleState(c.state, CycleState.CLOSED);
        ebool isSolvent = _computeSolvencyFlag(cycleId, c);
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
        _releaseCycleLocks(cycleId, c);
        emit CycleSettled(cycleId);
    }

    function requestCycleMacroAudit(uint256 cycleId) external {
        Cycle storage c = _requireCycle(cycleId);
        if (c.state != CycleState.CLOSED) revert WrongCycleState(c.state, CycleState.CLOSED);
        ebool isSolvent = _computeSolvencyFlag(cycleId, c);
        euint64 grossH = ClearMeshFheLib.orZero(_cycleGrossVolume[cycleId]);
        euint64 netH = ClearMeshFheLib.orZero(_cycleInitialNetVolume[cycleId]);

        FHE.allowThis(isSolvent);
        FHE.allowThis(grossH);
        FHE.allowThis(netH);
        FHE.makePubliclyDecryptable(isSolvent);
        FHE.makePubliclyDecryptable(grossH);
        FHE.makePubliclyDecryptable(netH);

        c.solventAuditHandle = isSolvent;
        c.grossAuditHandle = grossH;
        c.netAuditHandle = netH;
        emit CycleMacroAuditRequested(
            cycleId,
            ebool.unwrap(isSolvent),
            euint64.unwrap(grossH),
            euint64.unwrap(netH)
        );
    }

    function finalizeCycleWithMacroProof(
        uint256 cycleId,
        bool clearSolvent,
        uint64 clearGrossVolume,
        uint64 clearNetVolume,
        bytes calldata decryptionProof
    ) external {
        Cycle storage c = _requireCycle(cycleId);
        if (c.state != CycleState.CLOSED) revert WrongCycleState(c.state, CycleState.CLOSED);

        bytes32[] memory handles = new bytes32[](3);
        handles[0] = ebool.unwrap(c.solventAuditHandle);
        handles[1] = euint64.unwrap(c.grossAuditHandle);
        handles[2] = euint64.unwrap(c.netAuditHandle);
        FHE.checkSignatures(
            handles,
            abi.encode(clearSolvent, clearGrossVolume, clearNetVolume),
            decryptionProof
        );
        if (!clearSolvent) revert CycleNotSolvent();

        c.macroAttestation = MacroAttestation(true, clearGrossVolume, clearNetVolume);
        c.state = CycleState.SETTLED;
        _releaseCycleLocks(cycleId, c);
        emit CycleMacroFinalized(cycleId, clearGrossVolume, clearNetVolume);
        emit CycleSettled(cycleId);
    }

    function cancelExpiredCycle(uint256 cycleId) external {
        Cycle storage c = _requireCycle(cycleId);
        if (c.state != CycleState.CLOSED) revert WrongCycleState(c.state, CycleState.CLOSED);
        if (block.timestamp < c.waterfallDeadline) {
            revert WaterfallDeadlineNotReached(c.waterfallDeadline, block.timestamp);
        }
        c.state = CycleState.CANCELLED;
        _releaseCycleLocks(cycleId, c);
        _restoreDefaultReserveInternal(cycleId);
        emit CycleCancelled(cycleId, c.waterfallDeadline);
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

    function _computeSolvencyFlag(uint256 cycleId, Cycle storage c) private returns (ebool) {
        ebool zeroRemaining = FHE.eq(ClearMeshFheLib.orZero(_totalRemainingDeficit[cycleId]), 0);
        ebool noOverflow = FHE.not(c.deficitOverflow);
        return FHE.and(zeroRemaining, noOverflow);
    }
}
