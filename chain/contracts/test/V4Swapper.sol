// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {PoolKey, SwapParams, IPoolManager, IUnlockCallback, V4} from "../MontraV4.sol";

/// @dev Test-only: buy a token with native HYPE in any v4 pool whose currency0 is HYPE (exact input).
contract V4Swapper is IUnlockCallback {
    IPoolManager public immutable manager;
    constructor(IPoolManager manager_) { manager = manager_; }
    function buy(PoolKey calldata key, address recipient) external payable returns (uint256 out) {
        out = abi.decode(manager.unlock(abi.encode(key, msg.value, recipient)), (uint256));
        uint256 left = address(this).balance;
        if (left > 0) { (bool ok,) = msg.sender.call{value: left}(""); require(ok, "refund"); }
    }
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(manager), "manager");
        (PoolKey memory key, uint256 amount, address recipient) = abi.decode(data, (PoolKey, uint256, address));
        int256 d = manager.swap(key, SwapParams(true, -int256(amount), V4.MIN_SQRT_PRICE_PLUS_1), "");
        (int128 a0, int128 a1) = V4.amounts(d);
        manager.settle{value: uint256(uint128(-a0))}();
        manager.take(key.currency1, recipient, uint256(uint128(a1)));
        return abi.encode(uint256(uint128(a1)));
    }
    receive() external payable {}
}
