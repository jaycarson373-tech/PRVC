// Unit tests (no fork): PRVCBurner's anti-sandwich buyback against a constant-product mock v4 pool.
// Run with FORK=0. The fork suite repeats the key cases against the real Montra pool.
import chai, { expect } from "chai";
import chaiAsPromised from "chai-as-promised";
import hre from "hardhat";
import { parseEther, zeroAddress } from "viem";
import { time, loadFixture } from "@nomicfoundation/hardhat-network-helpers";
chai.use(chaiAsPromised);

const DEAD = "0x000000000000000000000000000000000000dEaD";
const HOUR = 3600, DAY = 86_400;

async function fixture() {
  const [owner, operator, stranger, attacker] = await hre.viem.getWalletClients();
  const pc = await hre.viem.getPublicClient();
  const prvc = await hre.viem.deployContract("MockMontraToken", [parseEther("1000000000")]);
  const manager = await hre.viem.deployContract("MockPoolManager", [prvc.address]);
  await prvc.write.approve([manager.address, 2n ** 255n]);
  await manager.write.seed([parseEther("100000000")], { value: parseEther("100") }); // 1 HYPE = ~1M PRVC
  const hook = await hre.viem.deployContract("MockMontraHook", [prvc.address, manager.address, owner.account.address]);
  await prvc.write.setHook([hook.address]);
  const vault = await hre.viem.deployContract("PRVCVault", [prvc.address]);
  const burner = await hre.viem.deployContract("PRVCBurner", [manager.address, prvc.address, vault.address, owner.account.address, operator.account.address, parseEther("1"), BigInt(HOUR), BigInt(DAY)]);
  await owner.sendTransaction({ to: burner.address, value: parseEther("5") });
  return { owner, operator, stranger, attacker, pc, prvc, manager, hook, vault, burner };
}

describe("PRVCBurner (unit): operator min-out, per-run cap, cooldown", () => {
  it("the operator burns at most maxPerRun with a quoted minOut; PRVC goes to 0x…dEaD", async () => {
    const { operator, burner, manager, prvc, pc } = await loadFixture(fixture);
    await time.increase(HOUR);
    const quote = await manager.read.quote([parseEther("1")]);
    await burner.write.burn([(quote * 99n) / 100n], { account: operator.account });
    expect(await prvc.read.balanceOf([DEAD])).to.equal(quote);
    expect(await burner.read.totalBurned()).to.equal(quote);
    expect(await burner.read.totalHypeSpent()).to.equal(parseEther("1")); // capped: 5 HYPE waiting, 1 spent
    expect(await pc.getBalance({ address: burner.address })).to.equal(parseEther("4"));
    expect(await burner.read.runs()).to.equal(1n);
  });

  it("refuses a zero minOut and runs before the cooldown", async () => {
    const { operator, burner, manager } = await loadFixture(fixture);
    await expect(burner.write.burn([0n], { account: operator.account })).to.be.rejectedWith("NoMinOut");
    await expect(burner.write.burn([1n], { account: operator.account })).to.be.rejectedWith("TooSoon"); // grace starts at deploy
    await time.increase(HOUR);
    await burner.write.burn([1n], { account: operator.account });
    await expect(burner.write.burn([1n], { account: operator.account })).to.be.rejectedWith("TooSoon");
    await time.increase(HOUR);
    const [amount, allowed] = await burner.read.nextRun([operator.account.address]);
    expect(allowed).to.equal(true);
    expect(amount).to.equal(parseEther("1"));
    await burner.write.burn([(await manager.read.quote([parseEther("1")]) * 99n) / 100n], { account: operator.account });
  });

  it("a front-run that moves the price makes the burn revert instead of overpaying", async () => {
    const { operator, attacker, burner, manager, pc } = await loadFixture(fixture);
    await time.increase(HOUR);
    const minOut = (await manager.read.quote([parseEther("1")]) * 99n) / 100n; // quoted before the attack
    await manager.write.push({ value: parseEther("5"), account: attacker.account }); // sandwich front leg
    await expect(burner.write.burn([minOut], { account: operator.account })).to.be.rejectedWith("Slippage");
    expect(await pc.getBalance({ address: burner.address })).to.equal(parseEther("5")); // nothing spent
    expect(await burner.read.runs()).to.equal(0n);
  });

  it("a stranger can burn 1/10 of the cap only after the operator is stale, then waits again", async () => {
    const { stranger, burner, manager } = await loadFixture(fixture);
    await expect(burner.write.burn([1n], { account: stranger.account })).to.be.rejectedWith("NotAllowed");
    await time.increase(HOUR);
    await expect(burner.write.burn([1n], { account: stranger.account })).to.be.rejectedWith("NotAllowed");
    await time.increase(DAY);
    const [amount, allowed] = await burner.read.nextRun([stranger.account.address]);
    expect(allowed).to.equal(true);
    expect(amount).to.equal(parseEther("0.1"));
    await burner.write.burn([(await manager.read.quote([parseEther("0.1")]) * 99n) / 100n], { account: stranger.account });
    expect(await burner.read.totalHypeSpent()).to.equal(parseEther("0.1"));
    await expect(burner.write.burn([1n], { account: stranger.account })).to.be.rejectedWith("NotAllowed");
  });

  it("claims PRVC's Montra creator fees: half streams to stakers, half waits to burn", async () => {
    const { owner, burner, hook, vault, pc } = await loadFixture(fixture);
    await owner.sendTransaction({ to: hook.address, value: parseEther("2") });
    await expect(burner.write.claimFees()).to.be.rejected; // not the recipient yet
    await hook.write.updateRecipient([await burner.read.poolId(), burner.address]);
    expect(await burner.read.claimable()).to.equal(parseEther("2"));
    await burner.write.claimFees();
    expect(await vault.read.totalReceived()).to.equal(parseEther("1"));
    expect(await pc.getBalance({ address: burner.address })).to.equal(parseEther("6"));
    expect(await burner.read.totalFeesClaimed()).to.equal(parseEther("2"));
  });

  it("only the owner names the operator; there is no way to take HYPE out", async () => {
    const { owner, stranger, burner } = await loadFixture(fixture);
    await expect(burner.write.setOperator([stranger.account.address], { account: stranger.account })).to.be.rejectedWith("NotOwner");
    await expect(burner.write.transferOwnership([stranger.account.address], { account: stranger.account })).to.be.rejectedWith("NotOwner");
    await expect(burner.write.transferOwnership([zeroAddress], { account: owner.account })).to.be.rejectedWith("BadConfig");
    await burner.write.setOperator([stranger.account.address], { account: owner.account });
    expect((await burner.read.operator()).toLowerCase()).to.equal(stranger.account.address.toLowerCase());
    const art = await hre.artifacts.readArtifact("PRVCBurner");
    const writes = art.abi.filter((x: any) => x.type === "function" && x.stateMutability !== "view" && x.stateMutability !== "pure").map((x: any) => x.name).sort();
    expect(writes).to.deep.equal(["burn", "claimFees", "setOperator", "transferOwnership", "unlockCallback"]);
    await expect(burner.write.unlockCallback(["0x"], { account: stranger.account })).to.be.rejectedWith("NotManager");
  });

  it("rejects unsafe configuration", async () => {
    const { owner, manager, prvc, vault } = await loadFixture(fixture);
    const a = owner.account.address;
    const deploy = (max: bigint, cd: number, stale: number) => hre.viem.deployContract("PRVCBurner", [manager.address, prvc.address, vault.address, a, a, max, BigInt(cd), BigInt(stale)]);
    await expect(deploy(0n, HOUR, DAY)).to.be.rejectedWith("BadConfig");
    await expect(deploy(1n, 60, DAY)).to.be.rejectedWith("BadConfig");
    await expect(deploy(1n, DAY, HOUR)).to.be.rejectedWith("BadConfig");
  });
});
