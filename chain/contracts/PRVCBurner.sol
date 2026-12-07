// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {PoolKey, SwapParams, IPoolManager, IUnlockCallback, IMontraHook, IMontraToken, V4} from "./MontraV4.sol";

interface IRewardSink {
    function notifyReward() external payable;
}

/// @title PRVC burner: the buyback half of PRVC fees buys PRVC in its Montra pool and burns it.
/// @notice HYPE arrives from the router (50% of every swap fee) and from PRVC's own Montra creator fees
///         (half of those go on to the staking vault). The burner can do exactly one thing with its HYPE:
///         swap it for PRVC in PRVC's Montra Uniswap v4 pool and send what it bought to 0x…dEaD.
///         There is no withdraw, no sweep and no upgrade. The owner can only name the operator.
///
///         Sandwich protection (same pattern as Slipstream's BurnEngine):
///         - the operator burns with an explicit, non-zero `minOut`, at most `maxPerRun` HYPE, at most once
///           per `cooldown`, so a front-run makes the burn revert instead of overpaying;
///         - if the operator is silent for `staleAfter`, anyone can run a burn of at most `maxPerRun / 10`
///           with their own non-zero `minOut`, so funds never get stuck; this path also waits `staleAfter`
///           between runs, which bounds what a bad `minOut` could ever lose.
contract PRVCBurner is IUnlockCallback {
    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;

    IPoolManager public immutable manager;
    IMontraToken public immutable prvc;
    bytes32 public immutable poolId;
    IRewardSink public immutable vault;
    uint256 public immutable maxPerRun;
    uint256 public immutable cooldown;
    uint256 public immutable staleAfter;

    address public owner;
    address public operator;
    uint256 public lastRun;
    uint256 public runs;
    uint256 public totalHypeSpent;
    uint256 public totalBurned;
    uint256 public totalFeesClaimed;
    uint256 private locked = 1;

    event Received(address indexed from, uint256 amount);
    event Burned(address indexed caller, uint256 hypeIn, uint256 prvcBurned);
    event FeesClaimed(uint256 amount, uint256 toVault);
    event OperatorSet(address indexed operator);
    event OwnerSet(address indexed owner);

    error NotOwner();
    error NotAllowed();
    error TooSoon();
    error Nothing();
    error NoMinOut();
    error Slippage(uint256 out, uint256 minOut);
    error NotManager();
    error BadConfig();
    error Reentrancy();
    error TransferFailed();

    modifier nonReentrant() {
        if (locked != 1) revert Reentrancy();
        locked = 2;
        _;
        locked = 1;
    }

    constructor(
        IPoolManager manager_,
        IMontraToken prvc_,
        IRewardSink vault_,
        address owner_,
        address operator_,
        uint256 maxPerRun_,
        uint256 cooldown_,
        uint256 staleAfter_
    ) {
        if (address(manager_) == address(0) || address(prvc_) == address(0) || address(vault_) == address(0) || owner_ == address(0)) {
            revert BadConfig();
        }
        if (maxPerRun_ == 0 || cooldown_ < 5 minutes || staleAfter_ < cooldown_) revert BadConfig();
        manager = manager_;
        prvc = prvc_;
        poolId = prvc_.poolId();
        vault = vault_;
        maxPerRun = maxPerRun_;
        cooldown = cooldown_;
        staleAfter = staleAfter_;
        PoolKey memory k = V4.key(prvc_);
        if (k.currency0 != address(0) || k.currency1 != address(prvc_)) revert BadConfig(); // a HYPE/PRVC pool
        owner = owner_;
        operator = operator_;
        lastRun = block.timestamp; // the operator's grace period starts at deploy
        emit OwnerSet(owner_);
        emit OperatorSet(operator_);
    }

    receive() external payable {
        emit Received(msg.sender, msg.value);
    }

    // ------------------------------------------------------------------ views

    function poolKey() public view returns (PoolKey memory) {
        return V4.key(prvc);
    }

    /// @notice HYPE the next run may spend, whether `who` may run it now, and when it opens if not.
    function nextRun(address who) public view returns (uint256 amount, bool allowed, uint256 opensAt) {
        bool isOperator = who == operator && who != address(0);
        opensAt = lastRun + (isOperator ? cooldown : staleAfter);
        allowed = block.timestamp >= opensAt;
        uint256 cap = isOperator ? maxPerRun : maxPerRun / 10;
        uint256 bal = address(this).balance;
        amount = bal < cap ? bal : cap;
    }

    /// @notice Creator fees PRVC's Montra pool owes this contract right now.
    function claimable() external view returns (uint256) {
        return IMontraHook(prvc.hook()).pendingCreator(poolId);
    }

    // ------------------------------------------------------------------ actions

    /// @notice Pull PRVC's Montra creator fees in (once this contract is the pool's fee recipient): half goes
    ///         to the staking vault, half stays here for burns. Anyone can call.
    function claimFees() external nonReentrant returns (uint256 amount) {
        amount = IMontraHook(prvc.hook()).claim(poolId, address(this));
        uint256 toVault = amount / 2;
        totalFeesClaimed += amount;
        if (toVault > 0) vault.notifyReward{value: toVault}();
        emit FeesClaimed(amount, toVault);
    }

    /// @notice Buy PRVC with up to the allowed amount of HYPE and burn it. `minOut` is the least PRVC the
    ///         run must buy; quote it just before sending (e.g. simulate with a tiny minOut, minus 1-2%).
    function burn(uint256 minOut) external nonReentrant returns (uint256 burned) {
        if (minOut == 0) revert NoMinOut();
        (uint256 amount, bool allowed,) = nextRun(msg.sender);
        if (!allowed) {
            if (msg.sender == operator) revert TooSoon();
            revert NotAllowed();
        }
        if (amount == 0) revert Nothing();
        lastRun = block.timestamp;

        uint256 before = prvc.balanceOf(address(this));
        uint256 spent = abi.decode(manager.unlock(abi.encode(amount)), (uint256));
        burned = prvc.balanceOf(address(this)) - before;
        if (burned < minOut) revert Slippage(burned, minOut);

        uint256 all = prvc.balanceOf(address(this)); // includes any PRVC that arrived some other way
        if (!prvc.transfer(DEAD, all)) revert TransferFailed();
        totalHypeSpent += spent;
        totalBurned += all;
        runs += 1;
        emit Burned(msg.sender, spent, all);
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(manager) || locked != 2) revert NotManager();
        uint256 amount = abi.decode(data, (uint256));
        PoolKey memory key = V4.key(prvc);
        int256 delta = manager.swap(key, SwapParams(true, -int256(amount), V4.MIN_SQRT_PRICE_PLUS_1), "");
        (int128 hypeDelta, int128 prvcDelta) = V4.amounts(delta);
        uint256 owe = uint256(uint128(-hypeDelta));
        manager.settle{value: owe}();
        manager.take(address(prvc), address(this), uint256(uint128(prvcDelta)));
        return abi.encode(owe);
    }

    // ------------------------------------------------------------------ admin (operator only)

    function setOperator(address op) external {
        if (msg.sender != owner) revert NotOwner();
        operator = op;
        emit OperatorSet(op);
    }

    function transferOwnership(address to) external {
        if (msg.sender != owner) revert NotOwner();
        if (to == address(0)) revert BadConfig();
        owner = to;
        emit OwnerSet(to);
    }
}
