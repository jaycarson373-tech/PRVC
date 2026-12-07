// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20, PRVCVault} from "./PRVCVault.sol";

interface IWETH is IERC20 {
    function deposit() external payable;
    function withdraw(uint256) external;
}

interface IUniswapV3Factory {
    function getPool(address, address, uint24) external view returns (address);
}

interface IUniswapV3Pool {
    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96, bytes calldata data)
        external
        returns (int256 amount0, int256 amount1);
}

/// @title PRVC router: HYPE swaps on Elysium's Uniswap v3 with a 1.5% HYPE fee, 100% returned.
/// @notice Buys send tokens (and an optional gas top-up) to any recipient, for example a fresh wallet
///         made in the user's browser. Of every fee, 50% is streamed to PRVC stakers (PRVCVault) and 50%
///         goes to PRVCBurner, which buys PRVC in its Montra pool and burns it. The router holds no funds
///         between transactions and has no owner, no admin and no upgrade path.
contract PRVCRouter {
    uint256 public constant FEE_BPS = 150;          // 1.5%
    uint256 public constant HOLDERS_BPS = 5000;     // of the fee
    uint160 private constant MIN_SQRT = 4295128740;
    uint160 private constant MAX_SQRT = 1461446703485210103287273052203988822378723970341;

    IUniswapV3Factory public immutable factory;
    IWETH public immutable whype;
    PRVCVault public immutable vault;
    address public immutable burner;

    uint256 public totalFees;        // all HYPE ever charged
    uint256 public totalToHolders;   // of which sent to the staking vault
    uint256 public totalToBurn;      // of which sent to the burner
    uint256 private locked = 1;

    event Bought(address indexed trader, address indexed token, address indexed recipient, uint256 hypeIn, uint256 fee, uint256 tokensOut);
    event Sold(address indexed trader, address indexed token, address indexed recipient, uint256 tokensIn, uint256 fee, uint256 hypeOut);

    error Reentrancy();
    error NoPool();
    error Slippage();
    error BadCallback();
    error BadAmount();
    error BadConfig();
    error TransferFailed();

    modifier nonReentrant() {
        if (locked != 1) revert Reentrancy();
        locked = 2;
        _;
        locked = 1;
    }

    constructor(IUniswapV3Factory factory_, IWETH whype_, PRVCVault vault_, address burner_) {
        if (address(factory_) == address(0) || address(whype_) == address(0) || address(vault_) == address(0) || burner_ == address(0)) {
            revert BadConfig();
        }
        factory = factory_;
        whype = whype_;
        vault = vault_;
        burner = burner_;
    }

    receive() external payable {
        if (msg.sender != address(whype)) revert TransferFailed();
    }

    function _takeFee(uint256 hype) private returns (uint256 fee) {
        fee = (hype * FEE_BPS) / 10_000;
        uint256 holders = (fee * HOLDERS_BPS) / 10_000;
        totalFees += fee;
        totalToHolders += holders;
        totalToBurn += fee - holders;
        vault.notifyReward{value: holders}();
        _sendHype(burner, fee - holders);
    }

    /// @notice Buy `token` with HYPE. 1.5% of msg.value (excluding `gasTip`) is the PRVC fee.
    /// @param gasTip HYPE forwarded untouched to `recipient` so a fresh wallet can pay gas to sell later.
    function buy(address token, uint24 poolFee, uint256 minOut, address recipient, uint256 gasTip)
        external
        payable
        nonReentrant
        returns (uint256 out)
    {
        if (gasTip >= msg.value || recipient == address(0)) revert BadAmount();
        uint256 gross = msg.value - gasTip;
        uint256 fee = _takeFee(gross);
        uint256 amountIn = gross - fee;
        whype.deposit{value: amountIn}();
        out = _swap(address(whype), token, poolFee, amountIn, recipient, address(this));
        if (out < minOut) revert Slippage();
        if (gasTip > 0) _sendHype(recipient, gasTip);
        emit Bought(msg.sender, token, recipient, gross, fee, out);
    }

    /// @notice Sell `amountIn` of `token` (approved to this router) for HYPE; 1.5% of the HYPE out is the fee.
    function sell(address token, uint24 poolFee, uint256 amountIn, uint256 minHypeOut, address recipient)
        external
        nonReentrant
        returns (uint256 hypeOut)
    {
        if (amountIn == 0 || recipient == address(0)) revert BadAmount();
        uint256 got = _swap(token, address(whype), poolFee, amountIn, address(this), msg.sender);
        whype.withdraw(got);
        uint256 fee = _takeFee(got);
        hypeOut = got - fee;
        if (hypeOut < minHypeOut) revert Slippage();
        _sendHype(recipient, hypeOut);
        emit Sold(msg.sender, token, recipient, amountIn, fee, hypeOut);
    }

    function _swap(address tokenIn, address tokenOut, uint24 poolFee, uint256 amountIn, address recipient, address payer)
        private
        returns (uint256 out)
    {
        address pool = factory.getPool(tokenIn, tokenOut, poolFee);
        if (pool == address(0)) revert NoPool();
        bool zeroForOne = tokenIn < tokenOut;
        (int256 a0, int256 a1) = IUniswapV3Pool(pool).swap(
            recipient, zeroForOne, int256(amountIn), zeroForOne ? MIN_SQRT : MAX_SQRT, abi.encode(tokenIn, tokenOut, poolFee, payer)
        );
        out = uint256(-(zeroForOne ? a1 : a0));
    }

    /// @dev Uniswap v3 pays out first, then asks for the input here. Only a factory pool may call.
    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data) external {
        (address tokenIn, address tokenOut, uint24 poolFee, address payer) = abi.decode(data, (address, address, uint24, address));
        if (msg.sender != factory.getPool(tokenIn, tokenOut, poolFee) || locked != 2) revert BadCallback();
        uint256 owe = uint256(amount0Delta > 0 ? amount0Delta : amount1Delta);
        bool ok = payer == address(this) ? IERC20(tokenIn).transfer(msg.sender, owe) : IERC20(tokenIn).transferFrom(payer, msg.sender, owe);
        if (!ok) revert TransferFailed();
    }

    function _sendHype(address to, uint256 amount) private {
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
