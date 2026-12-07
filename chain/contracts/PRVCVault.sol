// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface IERC20 {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}

/// @title PRVC staking vault: stakers earn the holders' half of PRVC fees, in HYPE, streamed over 7 days.
/// @notice Fee income does not land on stakers at once. Every deposit (plus whatever was still streaming)
///         is spread evenly over the next `DURATION` seconds, and each second's slice goes to whoever is
///         staked during that second, pro rata. Staking right before a large fee and leaving right after
///         therefore earns only the few seconds' slice, not the fee. HYPE that streams while nothing is
///         staked is held back and re-streamed with the next deposit. No owner, no admin, no lockup.
contract PRVCVault {
    uint256 public constant DURATION = 7 days;
    uint256 private constant RATE_SCALE = 1e18; // rewardRate is HYPE-wei per second, times 1e18
    uint256 private constant ACC_SCALE = 1e36;  // rewardPerToken is HYPE-wei per PRVC-wei, times 1e36

    IERC20 public immutable prvc;

    uint256 public totalStaked;
    uint256 public rewardRate;          // scaled by RATE_SCALE
    uint256 public periodFinish;
    uint256 public lastUpdate;
    uint256 public rewardPerTokenStored; // scaled by ACC_SCALE
    uint256 public queuedScaled;        // streamed while nothing was staked, scaled by RATE_SCALE
    uint256 public totalReceived;       // all HYPE ever paid in
    uint256 public totalPaid;           // all HYPE ever claimed
    mapping(address => uint256) public staked;
    mapping(address => uint256) private paidPerToken;
    mapping(address => uint256) private owed;
    uint256 private locked = 1;

    event Staked(address indexed who, uint256 amount);
    event Unstaked(address indexed who, uint256 amount);
    event Rewarded(uint256 amount, uint256 rewardRate, uint256 periodFinish);
    event Claimed(address indexed who, uint256 amount);

    error Reentrancy();
    error NothingStaked();
    error BadAmount();
    error TransferFailed();

    modifier nonReentrant() {
        if (locked != 1) revert Reentrancy();
        locked = 2;
        _;
        locked = 1;
    }

    constructor(IERC20 prvc_) {
        prvc = prvc_;
        lastUpdate = block.timestamp;
        periodFinish = block.timestamp;
    }

    // ------------------------------------------------------------------ views

    function lastApplicable() public view returns (uint256) {
        return block.timestamp < periodFinish ? block.timestamp : periodFinish;
    }

    function rewardPerToken() public view returns (uint256) {
        uint256 t = lastApplicable();
        if (totalStaked == 0 || t <= lastUpdate) return rewardPerTokenStored;
        return rewardPerTokenStored + ((t - lastUpdate) * rewardRate * RATE_SCALE) / totalStaked;
    }

    /// @notice HYPE `who` can claim right now.
    function earned(address who) public view returns (uint256) {
        return owed[who] + (staked[who] * (rewardPerToken() - paidPerToken[who])) / ACC_SCALE;
    }

    /// @notice HYPE still to be streamed: the rest of the current period plus anything held back.
    function pendingRewards() external view returns (uint256) {
        uint256 t = lastApplicable();
        uint256 left = (periodFinish > t ? (periodFinish - t) * rewardRate : 0);
        uint256 held = queuedScaled + (totalStaked == 0 && t > lastUpdate ? (t - lastUpdate) * rewardRate : 0);
        return (left + held) / RATE_SCALE;
    }

    /// @notice HYPE streamed to stakers per day at the current rate.
    function rewardsPerDay() external view returns (uint256) {
        return block.timestamp < periodFinish ? (rewardRate * 1 days) / RATE_SCALE : 0;
    }

    // ------------------------------------------------------------------ accounting

    function _update(address who) private {
        uint256 t = lastApplicable();
        if (t > lastUpdate) {
            uint256 accrued = (t - lastUpdate) * rewardRate;
            if (totalStaked == 0) queuedScaled += accrued;
            else rewardPerTokenStored += (accrued * RATE_SCALE) / totalStaked;
            lastUpdate = t;
        }
        if (who != address(0)) {
            owed[who] = earned(who);
            paidPerToken[who] = rewardPerTokenStored;
        }
    }

    /// @dev Re-spread everything not yet streamed (plus `addScaled`) over a fresh DURATION from now.
    function _restream(uint256 addScaled) private {
        uint256 left = block.timestamp < periodFinish ? (periodFinish - block.timestamp) * rewardRate : 0;
        uint256 total = addScaled + left + queuedScaled;
        queuedScaled = 0;
        rewardRate = total / DURATION;
        queuedScaled = total - rewardRate * DURATION; // rounding dust waits for the next restream
        lastUpdate = block.timestamp;
        periodFinish = block.timestamp + DURATION;
    }

    /// @notice Fee income. Anyone can add HYPE; the router and burner send the holders' 50% of every fee.
    function notifyReward() public payable {
        _update(address(0));
        if (msg.value == 0 && (queuedScaled == 0 || totalStaked == 0)) return;
        totalReceived += msg.value;
        _restream(msg.value * RATE_SCALE);
        emit Rewarded(msg.value, rewardRate, periodFinish);
    }

    receive() external payable { notifyReward(); }

    // ------------------------------------------------------------------ staking

    function stake(uint256 amount) external nonReentrant {
        if (amount == 0) revert BadAmount();
        _update(msg.sender);
        bool first = totalStaked == 0;
        if (!prvc.transferFrom(msg.sender, address(this), amount)) revert TransferFailed();
        staked[msg.sender] += amount;
        totalStaked += amount;
        emit Staked(msg.sender, amount);
        // HYPE held back while the vault was empty starts streaming again, over a full period.
        if (first && queuedScaled > 0) { _restream(0); emit Rewarded(0, rewardRate, periodFinish); }
    }

    function unstake(uint256 amount) external nonReentrant {
        _update(msg.sender);
        if (amount == 0 || amount > staked[msg.sender]) revert NothingStaked();
        staked[msg.sender] -= amount;
        totalStaked -= amount;
        if (!prvc.transfer(msg.sender, amount)) revert TransferFailed();
        emit Unstaked(msg.sender, amount);
    }

    function claim() external nonReentrant returns (uint256 amount) {
        _update(msg.sender);
        amount = owed[msg.sender];
        if (amount == 0) return 0;
        owed[msg.sender] = 0;
        totalPaid += amount;
        emit Claimed(msg.sender, amount);
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
