// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;
/// @dev Test-only stand-in for the PRVC token.
contract MockPRVC {
    string public name = "PRVC"; string public symbol = "PRVC"; uint8 public decimals = 18; uint256 public totalSupply;
    mapping(address => uint256) public balanceOf; mapping(address => mapping(address => uint256)) public allowance;
    event Transfer(address indexed from, address indexed to, uint256 value); event Approval(address indexed o, address indexed s, uint256 v);
    constructor(uint256 supply) { balanceOf[msg.sender] = supply; totalSupply = supply; emit Transfer(address(0), msg.sender, supply); }
    function approve(address s, uint256 v) external returns (bool) { allowance[msg.sender][s] = v; emit Approval(msg.sender, s, v); return true; }
    function transfer(address to, uint256 v) external returns (bool) { return _t(msg.sender, to, v); }
    function transferFrom(address f, address to, uint256 v) external returns (bool) {
        if (allowance[f][msg.sender] != type(uint256).max) allowance[f][msg.sender] -= v;
        return _t(f, to, v);
    }
    function _t(address f, address to, uint256 v) private returns (bool) { balanceOf[f] -= v; balanceOf[to] += v; emit Transfer(f, to, v); return true; }
}
