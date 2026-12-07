// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {PoolKey, SwapParams, IUnlockCallback} from "../MontraV4.sol";

/// @dev Test-only Montra-style token: an ERC20 that knows its hook and pool id.
contract MockMontraToken {
    string public name = "PRVC"; string public symbol = "PRVC"; uint8 public decimals = 18; uint256 public totalSupply;
    mapping(address => uint256) public balanceOf; mapping(address => mapping(address => uint256)) public allowance;
    address public hook; bytes32 public poolId = keccak256("PRVC/HYPE");
    event Transfer(address indexed from, address indexed to, uint256 value);
    constructor(uint256 supply) { balanceOf[msg.sender] = supply; totalSupply = supply; }
    function setHook(address h) external { hook = h; }
    function approve(address s, uint256 v) external returns (bool) { allowance[msg.sender][s] = v; return true; }
    function transfer(address to, uint256 v) external returns (bool) { return _t(msg.sender, to, v); }
    function transferFrom(address f, address to, uint256 v) external returns (bool) {
        if (allowance[f][msg.sender] != type(uint256).max) allowance[f][msg.sender] -= v;
        return _t(f, to, v);
    }
    function _t(address f, address to, uint256 v) private returns (bool) { balanceOf[f] -= v; balanceOf[to] += v; emit Transfer(f, to, v); return true; }
}

/// @dev Test-only Montra hook: reports the pool key and pays out creator fees it was funded with.
contract MockMontraHook {
    address public token; address public manager; address public recipient;
    constructor(address token_, address manager_, address recipient_) { token = token_; manager = manager_; recipient = recipient_; }
    receive() external payable {}
    function poolKey(bytes32) external view returns (address, address, uint24, int24, address) { return (address(0), token, 10000, 200, address(this)); }
    function recipientOf(bytes32) external view returns (address) { return recipient; }
    function pendingCreator(bytes32) external view returns (uint256) { return address(this).balance; }
    function updateRecipient(bytes32, address r) external { require(msg.sender == recipient, "recipient"); recipient = r; }
    function claim(bytes32, address to) external returns (uint256 amount) {
        require(msg.sender == recipient, "recipient");
        amount = address(this).balance;
        (bool ok,) = to.call{value: amount}("");
        require(ok, "send");
    }
}

/// @dev Test-only v4 PoolManager for one HYPE/token pool, priced as constant product x*y=k with no fee.
///      Settles native HYPE through settle{value} and pays the token out with take.
contract MockPoolManager {
    MockMontraToken public token;
    uint256 public reserveHype; uint256 public reserveToken;
    int256 private owedHype; int256 private owedToken; bool private unlocked;
    constructor(MockMontraToken token_) { token = token_; }
    function seed(uint256 tokens) external payable { reserveHype += msg.value; token.transferFrom(msg.sender, address(this), tokens); reserveToken += tokens; }
    /// @dev Someone else trades HYPE in (moves the price up), outside of any unlock.
    function push() external payable returns (uint256 out) {
        out = (reserveToken * msg.value) / (reserveHype + msg.value);
        reserveHype += msg.value; reserveToken -= out; token.transfer(msg.sender, out);
    }
    function quote(uint256 hypeIn) external view returns (uint256) { return (reserveToken * hypeIn) / (reserveHype + hypeIn); }
    function unlock(bytes calldata data) external returns (bytes memory r) {
        unlocked = true;
        r = IUnlockCallback(msg.sender).unlockCallback(data);
        require(owedHype == 0 && owedToken == 0, "CurrencyNotSettled");
        unlocked = false;
    }
    function swap(PoolKey memory key, SwapParams memory p, bytes calldata) external returns (int256) {
        require(unlocked && key.currency1 == address(token) && p.zeroForOne && p.amountSpecified < 0, "swap");
        uint256 hypeIn = uint256(-p.amountSpecified);
        uint256 out = (reserveToken * hypeIn) / (reserveHype + hypeIn);
        reserveHype += hypeIn; reserveToken -= out;
        owedHype += int256(hypeIn); owedToken -= int256(out);
        return (int256(-int128(int256(hypeIn))) << 128) | int256(uint256(uint128(int128(int256(out)))));
    }
    function settle() external payable returns (uint256) { owedHype -= int256(msg.value); return msg.value; }
    function sync(address) external {}
    function take(address, address to, uint256 amount) external { owedToken += int256(amount); token.transfer(to, amount); }
}
