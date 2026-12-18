// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/**
 * @title UsdtMockToken
 * @notice 18-decimal BEP-20 mock USDT used for local FHEVM wrap/unwrap verification.
 */
contract UsdtMockToken is ERC20 {
    constructor() ERC20("Mock Tether USD", "USDT") {}

    /**
     * @notice Mints mock USDT to `to` for testing wrap and settlement flows.
     */
    function faucet(address to, uint256 amount) external {
        _mint(to, amount);
    }
}
