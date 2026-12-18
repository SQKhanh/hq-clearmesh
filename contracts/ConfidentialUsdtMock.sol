// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {ERC7984ERC20Wrapper} from "@openzeppelin/confidential-contracts/token/ERC7984/extensions/ERC7984ERC20Wrapper.sol";

/**
 * @title ConfidentialUsdtMock
 * @notice ERC-7984 confidential wrapper over BEP-20 USDT configured for BSC (Chain IDs 97, 56, 31337).
 * @dev Enforces bounded operator expiries (`MAX_OPERATOR_TTL = 24 hours`) to prevent unlimited grants.
 */
contract ConfidentialUsdtMock is ERC7984ERC20Wrapper, ZamaBscConfig {
    uint48 public constant MAX_OPERATOR_TTL = 24 hours;

    error OperatorExpiryExceedsMaxTtl(uint48 until, uint48 maxAllowed);

    constructor(IERC20 underlyingToken)
        ERC7984("Confidential USDT", "cUSDT", "")
        ERC7984ERC20Wrapper(underlyingToken)
    {}

    /**
     * @notice Grants or revokes `operator` up to `until`, capped at `block.timestamp + MAX_OPERATOR_TTL`.
     * @dev Passing `until <= block.timestamp` (including `0`) revokes operator authorization immediately.
     */
    function setOperator(address operator, uint48 until) public virtual override(ERC7984, IERC7984) {
        uint48 maxAllowed = uint48(block.timestamp) + MAX_OPERATOR_TTL;
        if (until > maxAllowed) {
            revert OperatorExpiryExceedsMaxTtl(until, maxAllowed);
        }
        super.setOperator(operator, until);
    }
}
