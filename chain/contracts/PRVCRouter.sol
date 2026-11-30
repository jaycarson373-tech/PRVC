// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface IERC20 {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}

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

/// @title PRVC staking vault: stakers earn every holder-share of PRVC fees, in HYPE, pro rata.
contract PRVCVault {
    IERC20 public immutable prvc;
    address public immutable router;

    uint256 public totalStaked;
    uint256 public rewardPerToken;      // accumulated HYPE per staked PRVC, scaled by 1e18
    uint256 public queued;              // HYPE that arrived while nothing was staked
    uint256 public totalPaid;
    mapping(address => uint256) public staked;
    mapping(address => uint256) private paidPerToken;
    mapping(address => uint256) private owed;
    uint256 private locked = 1;

    event Staked(address indexed who, uint256 amount);
    event Unstaked(address indexed who, uint256 amount);
    event Rewarded(uint256 amount);
    event Claimed(address indexed who, uint256 amount);

    error Reentrancy();
    error NothingStaked();
    error TransferFailed();

    modifier nonReentrant() {
        if (locked != 1) revert Reentrancy();
        locked = 2;
        _;
        locked = 1;
    }

    constructor(IERC20 prvc_, address router_) {
        prvc = prvc_;
        router = router_;
    }

    function earned(address who) public view returns (uint256) {
        return owed[who] + (staked[who] * (rewardPerToken - paidPerToken[who])) / 1e18;
    }

    function _settle(address who) private {
        owed[who] = earned(who);
        paidPerToken[who] = rewardPerToken;
    }

    /// @notice Fee income. Anyone can add HYPE; the router sends the holders' 50% of every fee.
    function notifyReward() public payable {
        if (msg.value == 0) return;
        if (totalStaked == 0) { queued += msg.value; return; }
        uint256 amount = msg.value + queued;
        queued = 0;
        rewardPerToken += (amount * 1e18) / totalStaked;
        emit Rewarded(amount);
    }

    receive() external payable { notifyReward(); }

    function stake(uint256 amount) external nonReentrant {
        _settle(msg.sender);
        if (!prvc.transferFrom(msg.sender, address(this), amount)) revert TransferFailed();
        staked[msg.sender] += amount;
        totalStaked += amount;
        emit Staked(msg.sender, amount);
        if (queued > 0) { uint256 q = queued; queued = 0; rewardPerToken += (q * 1e18) / totalStaked; emit Rewarded(q); }
    }

    function unstake(uint256 amount) external nonReentrant {
        _settle(msg.sender);
        if (amount > staked[msg.sender]) revert NothingStaked();
        staked[msg.sender] -= amount;
        totalStaked -= amount;
        if (!prvc.transfer(msg.sender, amount)) revert TransferFailed();
        emit Unstaked(msg.sender, amount);
    }

    function claim() external nonReentrant returns (uint256 amount) {
        _settle(msg.sender);
        amount = owed[msg.sender];
        if (amount == 0) return 0;
        owed[msg.sender] = 0;
        totalPaid += amount;
        emit Claimed(msg.sender, amount);
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}

/// @title PRVC router: HYPE swaps on Elysium's Uniswap v3 with a 1.5% HYPE fee, 100% returned.
/// @notice Buys send tokens (and an optional gas top-up) to any recipient, typically a fresh wallet
///         made in the user's browser. Of every fee, 50% goes to PRVC stakers (PRVCVault) and 50% is
///         held for `buyback()`, which anyone can call to buy PRVC and burn it. No owner, no upgrades.
contract PRVCRouter {
    uint256 public constant FEE_BPS = 150;          // 1.5%
    uint256 public constant HOLDERS_BPS = 5000;     // of the fee
    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;
    uint160 private constant MIN_SQRT = 4295128740;
    uint160 private constant MAX_SQRT = 1461446703485210103287273052203988822378723970341;

    IUniswapV3Factory public immutable factory;
    IWETH public immutable whype;
    IERC20 public immutable prvc;
    uint24 public immutable prvcPoolFee;
    PRVCVault public immutable vault;

    uint256 public burnPending;      // HYPE waiting to buy back PRVC
    uint256 public totalFees;
    uint256 public totalBurned;      // PRVC sent to the dead address
    uint256 private locked = 1;

    event Bought(address indexed trader, address indexed token, address indexed recipient, uint256 hypeIn, uint256 fee, uint256 tokensOut);
    event Sold(address indexed trader, address indexed token, address indexed recipient, uint256 tokensIn, uint256 fee, uint256 hypeOut);
    event Buyback(uint256 hypeIn, uint256 prvcBurned);

    error Reentrancy();
    error NoPool();
    error Slippage();
    error BadCallback();
    error BadAmount();
    error TransferFailed();

    modifier nonReentrant() {
        if (locked != 1) revert Reentrancy();
        locked = 2;
        _;
        locked = 1;
    }

    constructor(IUniswapV3Factory factory_, IWETH whype_, IERC20 prvc_, uint24 prvcPoolFee_) {
        factory = factory_;
        whype = whype_;
        prvc = prvc_;
        prvcPoolFee = prvcPoolFee_;
        vault = new PRVCVault(prvc_, address(this));
    }

    receive() external payable {
        if (msg.sender != address(whype)) revert TransferFailed();
    }

    function _takeFee(uint256 hype) private returns (uint256 fee) {
        fee = (hype * FEE_BPS) / 10_000;
        uint256 holders = (fee * HOLDERS_BPS) / 10_000;
        burnPending += fee - holders;
        totalFees += fee;
        vault.notifyReward{value: holders}();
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

    /// @notice Spend the buyback half of collected fees on PRVC and burn it. Anyone can call.
    function buyback(uint256 minPrvcOut) external nonReentrant returns (uint256 burned) {
        uint256 amount = burnPending;
        if (amount == 0) return 0;
        burnPending = 0;
        whype.deposit{value: amount}();
        burned = _swap(address(whype), address(prvc), prvcPoolFee, amount, DEAD, address(this));
        if (burned < minPrvcOut) revert Slippage();
        totalBurned += burned;
        emit Buyback(amount, burned);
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
