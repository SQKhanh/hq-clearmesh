// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";

/**
 * @title IClearMeshClearinghouse
 * @notice Types, events, errors, and external interface for ClearMesh v2.1 multilateral clearing.
 */
interface IClearMeshClearinghouse {
    enum CycleState {
        OPEN,
        CLOSED,
        SETTLED,
        CANCELLED
    }

    struct MacroAttestation {
        bool attested;
        uint64 clearGrossVolume;
        uint64 clearNetVolume;
    }

    struct Cycle {
        address coordinator;
        IERC7984 cToken;
        uint48 submissionDeadline;
        uint64 settlementDeadline;
        uint64 waterfallDeadline;
        uint64 settlementWindow;
        CycleState state;
        bool locksReleased;
        ebool solventAuditHandle;
        euint64 grossAuditHandle;
        euint64 netAuditHandle;
        ebool deficitOverflow;
        MacroAttestation macroAttestation;
        address[] participants;
    }

    struct EdgeCommitment {
        address debtor;
        address creditor;
        bytes32 handle;
        ebool accepted;
    }

    struct NetPosition {
        euint64 netAmount;
        ebool isCreditor;
        euint64 remainingDeficit;
        euint64 remainingSurplus;
        bool initialized;
    }

    event CycleCreated(
        uint256 indexed cycleId,
        address indexed coordinator,
        address indexed cToken,
        uint256 participantCount,
        uint48 submissionDeadline
    );
    event EncryptedPayableSubmitted(
        uint256 indexed cycleId,
        address indexed debtor,
        address indexed creditor,
        bytes32 edgeHandle,
        uint256 edgeIndex
    );
    event CycleClosed(uint256 indexed cycleId, uint256 participantCount);
    event NetDeficitSettled(uint256 indexed cycleId, address indexed participant);
    event NetSurplusClaimed(uint256 indexed cycleId, address indexed participant);
    event CycleSolventAuditRequested(uint256 indexed cycleId, bytes32 auditHandle);
    event CycleMacroAuditRequested(
        uint256 indexed cycleId,
        bytes32 solventHandle,
        bytes32 grossHandle,
        bytes32 netHandle
    );
    event CycleMacroFinalized(uint256 indexed cycleId, uint64 clearGrossVolume, uint64 clearNetVolume);
    event CycleSettled(uint256 indexed cycleId);
    event CycleCancelled(uint256 indexed cycleId, uint64 settlementDeadline);
    event CancelledDepositRefunded(uint256 indexed cycleId, address indexed participant);
    event MarginPosted(address indexed cToken, address indexed participant, bool isExcessBuffer);
    event DefaultReserveFunded(uint256 indexed cycleId, address indexed contributor);
    event DefaultReserveWithdrawn(uint256 indexed cycleId, address indexed contributor);
    event ParticipantOptedIn(uint256 indexed cycleId, address indexed participant);
    event MarginWithdrawn(address indexed cToken, address indexed participant, bool isExcessBuffer);
    event DefaultWaterfallExecuted(uint256 indexed cycleId, address indexed defaulter);
    event AuditorDisclosureGranted(
        uint256 indexed cycleId,
        uint256 indexed edgeIndex,
        address indexed grantor,
        address auditor
    );

    error CycleNotFound(uint256 cycleId);
    error InvalidParticipantCount(uint256 count);
    error InvalidParticipantAddress(address participant);
    error DuplicateParticipant(address participant);
    error InvalidTokenAddress(address cToken);
    error InvalidDeadline(uint48 deadline);
    error InvalidSubmissionDeadline(uint48 submissionDeadline);
    error InvalidSettlementWindow(uint64 settlementWindow);
    error WrongCycleState(CycleState current, CycleState expected);
    error SubmissionDeadlinePassed(uint48 deadline, uint256 currentTime);
    error SettlementDeadlinePassed(uint64 deadline, uint256 currentTime);
    error SettlementDeadlineNotReached(uint64 deadline, uint256 currentTime);
    error SettlementWindowStillOpen(uint64 settlementDeadline, uint256 currentTime);
    error WaterfallDeadlinePassed(uint64 waterfallDeadline, uint256 currentTime);
    error WaterfallDeadlineNotReached(uint64 waterfallDeadline, uint256 currentTime);
    error UnauthorizedClose(address caller);
    error NotParticipant(address account);
    error ParticipantNotOptedIn(address account);
    error SelfObligationNotAllowed(address account);
    error OperatorExpiredOrNotApproved(address account, address clearinghouse);
    error CycleNotSolvent();
    error SenderNotAllowed();
    error MarginLockedInActiveCycles(uint256 activeCount);
    error InvalidEdgeIndex(uint256 edgeIndex);
    error UnauthorizedAuditorGrant(address caller);
    error InvalidAuditorAddress(address auditor);

    function createCycle(
        address[] calldata participants,
        address cToken,
        uint48 submissionDeadline
    ) external returns (uint256 cycleId);

    function createCycleWithWindow(
        address[] calldata participants,
        address cToken,
        uint48 submissionDeadline,
        uint64 settlementWindow
    ) external returns (uint256 cycleId);

    function optInToCycle(uint256 cycleId) external;

    function fundCycleDefaultReserve(
        uint256 cycleId,
        externalEuint64 encryptedAmount,
        bytes calldata inputProof
    ) external;

    function withdrawCycleDefaultReserve(uint256 cycleId) external;

    function submitEncryptedPayable(
        uint256 cycleId,
        address creditor,
        externalEuint64 encryptedAmount,
        bytes calldata inputProof
    ) external;

    function submitApprovedPayable(
        uint256 cycleId,
        address creditor,
        euint64 encryptedAmount
    ) external;

    function closeCycle(uint256 cycleId) external;

    function settleNetDeficit(uint256 cycleId) external;

    function claimNetSurplus(uint256 cycleId) external;

    function cancelExpiredCycle(uint256 cycleId) external;

    function refundCancelledDeposit(uint256 cycleId) external;

    function executeDefaultWaterfall(uint256 cycleId, address defaulter) external;

    function grantAuditorReadAccess(uint256 cycleId, uint256 edgeIndex, address auditor) external;

    function isBoolHandleAllowed(ebool handle, address account) external view returns (bool);

    function isBoolHandlePubliclyDecryptable(ebool handle) external view returns (bool);
}
