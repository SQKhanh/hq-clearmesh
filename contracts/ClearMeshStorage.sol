// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, ebool, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {Impl} from "@fhevm/solidity/lib/Impl.sol";
import {IClearMeshClearinghouse} from "./IClearMeshClearinghouse.sol";

/**
 * @title ClearMeshStorage
 * @notice Storage layout, ACL view inspection, margin/waterfall/macro getters.
 */
abstract contract ClearMeshStorage is IClearMeshClearinghouse {
    uint256 public constant MAX_PARTICIPANTS = 16;
    uint48 public constant MIN_SUBMISSION_WINDOW = 1 minutes;
    uint48 public constant MAX_SUBMISSION_WINDOW = 30 days;
    uint64 public constant MIN_SETTLEMENT_WINDOW = 1 minutes;
    uint64 public constant MAX_SETTLEMENT_WINDOW = 30 days;
    uint64 public constant DEFAULT_SETTLEMENT_WINDOW = 1 hours;

    uint256 public nextCycleId;
    mapping(uint256 => Cycle) internal _cycles;
    mapping(uint256 => EdgeCommitment[]) internal _edges;
    mapping(uint256 => mapping(uint256 => euint64)) internal _edgeAmounts;
    mapping(uint256 => mapping(address => bool)) public isParticipant;
    mapping(uint256 => mapping(address => bool)) public hasOptedIn;
    mapping(uint256 => mapping(address => euint64)) internal _inflow;
    mapping(uint256 => mapping(address => euint64)) internal _outflow;
    mapping(uint256 => mapping(address => NetPosition)) internal _positions;
    mapping(uint256 => mapping(address => euint64)) internal _depositedByParticipant;
    mapping(uint256 => mapping(address => ebool)) internal _legFundedOk;
    mapping(uint256 => euint64) internal _poolBalance;
    mapping(uint256 => euint64) internal _totalRemainingDeficit;
    mapping(uint256 => euint64) internal _cycleGrossVolume;
    mapping(uint256 => euint64) internal _cycleInitialNetVolume;
    mapping(uint256 => euint64) internal _waterfallDrawn;
    mapping(uint256 => euint64) internal _waterfallTier3Drawn;
    mapping(uint256 => euint64) internal _cycleDefaultFund;
    mapping(uint256 => mapping(address => euint64)) internal _cycleDefaultContrib;

    mapping(address => mapping(address => uint256)) public activeCyclesCount;
    mapping(address => mapping(address => euint64)) internal _initialMargin;
    mapping(address => mapping(address => euint64)) internal _excessMarginBuffer;

    function getCycleMeta(uint256 cycleId)
        external
        view
        returns (address, address, uint48, CycleState, uint256, uint256)
    {
        Cycle storage c = _requireCycle(cycleId);
        return (
            c.coordinator,
            address(c.cToken),
            c.submissionDeadline,
            c.state,
            c.participants.length,
            _edges[cycleId].length
        );
    }

    function getCycleDeadlines(uint256 cycleId)
        external
        view
        returns (
            uint48 submissionDeadline,
            uint64 settlementWindow,
            uint64 settlementDeadline,
            uint64 waterfallDeadline
        )
    {
        Cycle storage c = _requireCycle(cycleId);
        return (
            c.submissionDeadline,
            c.settlementWindow,
            c.settlementDeadline,
            c.waterfallDeadline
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

    function getMyDepositHandle(uint256 cycleId, address participant) external view returns (euint64) {
        _requireCycle(cycleId);
        return _depositedByParticipant[cycleId][participant];
    }

    function getMyLegFundedHandle(uint256 cycleId, address participant) external view returns (ebool) {
        _requireCycle(cycleId);
        return _legFundedOk[cycleId][participant];
    }

    function getMyMarginHandles(address cToken, address participant)
        external
        view
        returns (euint64 initialMarginHandle, euint64 excessBufferHandle)
    {
        return (
            _initialMargin[cToken][participant],
            _excessMarginBuffer[cToken][participant]
        );
    }

    function getCycleDefaultReserveHandles(uint256 cycleId, address contributor)
        external
        view
        returns (euint64 cycleFundHandle, euint64 contributorHandle)
    {
        _requireCycle(cycleId);
        return (_cycleDefaultFund[cycleId], _cycleDefaultContrib[cycleId][contributor]);
    }

    function getWaterfallDrawnHandle(uint256 cycleId) external view returns (euint64) {
        _requireCycle(cycleId);
        return _waterfallDrawn[cycleId];
    }

    function getMacroAttestation(uint256 cycleId) external view returns (MacroAttestation memory) {
        return _requireCycle(cycleId).macroAttestation;
    }

    function getEdgeAmountHandle(uint256 cycleId, uint256 edgeIndex) external view returns (euint64) {
        _requireCycle(cycleId);
        if (edgeIndex >= _edges[cycleId].length) revert InvalidEdgeIndex(edgeIndex);
        return _edgeAmounts[cycleId][edgeIndex];
    }

    /// @notice Works across any encrypted handle type (ebool, euint64, etc.) without InvalidHandleType revert.
    function isHandleAllowed(bytes32 handle, address account) external view returns (bool) {
        return Impl.isAllowed(handle, account);
    }

    /// @notice Works across any encrypted handle type (ebool, euint64, etc.) without InvalidHandleType revert.
    function isHandlePubliclyDecryptable(bytes32 handle) external view returns (bool) {
        return Impl.isPubliclyDecryptable(handle);
    }

    function isBoolHandleAllowed(ebool handle, address account) external view returns (bool) {
        return FHE.isAllowed(handle, account);
    }

    function isBoolHandlePubliclyDecryptable(ebool handle) external view returns (bool) {
        return FHE.isPubliclyDecryptable(handle);
    }

    function _requireCycle(uint256 cycleId) internal view returns (Cycle storage) {
        if (cycleId >= nextCycleId) revert CycleNotFound(cycleId);
        return _cycles[cycleId];
    }
}
