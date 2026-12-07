// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// Minimal Uniswap v4 and Montra interfaces, matching the deployed ABIs on Elysium (chain 99901).
/// Kept local (instead of importing v4-core) so the PRVC contracts compile with no extra dependency.

struct PoolKey {
    address currency0; // address(0) = native HYPE
    address currency1;
    uint24 fee;
    int24 tickSpacing;
    address hooks;
}

struct SwapParams {
    bool zeroForOne;
    int256 amountSpecified; // negative = exact input
    uint160 sqrtPriceLimitX96;
}

interface IPoolManager {
    function unlock(bytes calldata data) external returns (bytes memory);
    function swap(PoolKey memory key, SwapParams memory params, bytes calldata hookData) external returns (int256 delta);
    function settle() external payable returns (uint256);
    function sync(address currency) external;
    function take(address currency, address to, uint256 amount) external;
}

interface IUnlockCallback {
    function unlockCallback(bytes calldata data) external returns (bytes memory);
}

/// Montra's launch hook: holds each pool's creator-side fees until its recipient claims them.
interface IMontraHook {
    function poolKey(bytes32 poolId) external view returns (address, address, uint24, int24, address);
    function claim(bytes32 poolId, address to) external returns (uint256);
    function recipientOf(bytes32 poolId) external view returns (address);
    function pendingCreator(bytes32 poolId) external view returns (uint256);
    function updateRecipient(bytes32 poolId, address recipient) external;
}

/// A token launched by Montra's factory.
interface IMontraToken {
    function poolId() external view returns (bytes32);
    function hook() external view returns (address);
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
}

library V4 {
    uint160 internal constant MIN_SQRT_PRICE_PLUS_1 = 4295128740;
    uint160 internal constant MAX_SQRT_PRICE_MINUS_1 = 1461446703485210103287273052203988822378723970341;

    /// @dev BalanceDelta packs amount0 in the upper 128 bits and amount1 in the lower 128 bits.
    function amounts(int256 delta) internal pure returns (int128 a0, int128 a1) {
        a0 = int128(delta >> 128);
        a1 = int128(delta);
    }

    function key(IMontraToken token) internal view returns (PoolKey memory k) {
        (address c0, address c1, uint24 fee, int24 spacing, address hooks) = IMontraHook(token.hook()).poolKey(token.poolId());
        k = PoolKey(c0, c1, fee, spacing, hooks);
    }
}
