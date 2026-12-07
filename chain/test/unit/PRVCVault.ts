// Unit tests (no fork): reward streaming in PRVCVault. Run with FORK=0.
import chai, { expect } from "chai";
import chaiAsPromised from "chai-as-promised";
import hre from "hardhat";
import { parseEther } from "viem";
import { time, loadFixture } from "@nomicfoundation/hardhat-network-helpers";
chai.use(chaiAsPromised);

const DAY = 86_400;
const WEEK = 7 * DAY;
const near = (a: bigint, b: bigint, tol: bigint) => expect(a > b ? a - b : b - a <= tol, `${a} not within ${tol} of ${b}`).to.equal(true);

async function fixture() {
  const [deployer, alice, bob, whale, funder] = await hre.viem.getWalletClients();
  const prvc = await hre.viem.deployContract("MockPRVC", [parseEther("1000000000")]);
  const vault = await hre.viem.deployContract("PRVCVault", [prvc.address]);
  for (const w of [alice, bob, whale]) {
    await prvc.write.transfer([w.account.address, parseEther(w === whale ? "100000000" : "1000")]);
    await prvc.write.approve([vault.address, 2n ** 255n], { account: w.account });
  }
  const pc = await hre.viem.getPublicClient();
  const fee = (hype: string) => vault.write.notifyReward({ value: parseEther(hype), account: funder.account });
  return { deployer, alice, bob, whale, funder, prvc, vault, pc, fee };
}

describe("PRVCVault (unit): fees stream over 7 days", () => {
  it("streams a fee linearly over DURATION to a single staker", async () => {
    const { alice, vault, fee } = await loadFixture(fixture);
    expect(await vault.read.DURATION()).to.equal(BigInt(WEEK));
    await vault.write.stake([parseEther("1000")], { account: alice.account });
    await fee("7");
    expect(await vault.read.earned([alice.account.address])).to.equal(0n);
    expect(await vault.read.rewardsPerDay()).to.equal(parseEther("1") - 1n); // floor(7e36/604800) * 86400 / 1e18
    await time.increase(DAY);
    near(await vault.read.earned([alice.account.address]), parseEther("1"), parseEther("0.0001"));
    await time.increase(WEEK);
    near(await vault.read.earned([alice.account.address]), parseEther("7"), 10n ** 6n); // all of it, minus dust
    expect(await vault.read.rewardsPerDay()).to.equal(0n);
  });

  it("just-in-time staking around a big fee earns only its seconds, not the fee", async () => {
    const { alice, whale, vault, fee } = await loadFixture(fixture);
    await vault.write.stake([parseEther("1000")], { account: alice.account }); // long-term staker
    await time.increase(DAY);
    // The whale stakes 100,000x Alice's stake right before a 100 HYPE fee and leaves right after.
    await vault.write.stake([parseEther("100000000")], { account: whale.account });
    await fee("100");
    await vault.write.unstake([parseEther("100000000")], { account: whale.account });
    await vault.write.claim({ account: whale.account });
    const jit = await vault.read.totalPaid();
    // Without streaming the whale would have taken ~99.999 HYPE. With it: one block's slice of 100/7d.
    expect(jit < parseEther("0.001")).to.equal(true);
    await time.increase(WEEK);
    near(await vault.read.earned([alice.account.address]), parseEther("100") - jit, parseEther("0.000001"));
  });

  it("pays concurrent stakers pro rata to stake and time", async () => {
    const { alice, bob, vault, fee } = await loadFixture(fixture);
    await vault.write.stake([parseEther("300")], { account: alice.account });
    await vault.write.stake([parseEther("100")], { account: bob.account });
    await fee("8");
    await time.increase(WEEK);
    near(await vault.read.earned([alice.account.address]), parseEther("6"), parseEther("0.000002"));
    near(await vault.read.earned([bob.account.address]), parseEther("2"), parseEther("0.000002"));
  });

  it("a new fee re-spreads what was still streaming over a fresh 7 days", async () => {
    const { alice, vault, fee } = await loadFixture(fixture);
    await vault.write.stake([parseEther("1000")], { account: alice.account });
    await fee("7");
    await time.increase(WEEK / 2);
    await fee("7"); // 3.5 left + 7 new = 10.5 over the next week
    near(await vault.read.rewardsPerDay(), parseEther("1.5"), parseEther("0.0001"));
    await time.increase(WEEK);
    near(await vault.read.earned([alice.account.address]), parseEther("14"), parseEther("0.00001"));
  });

  it("holds back HYPE that streams while nobody is staked, then streams it to the first staker", async () => {
    const { alice, vault, fee, pc } = await loadFixture(fixture);
    await fee("7");                       // nobody staked yet
    await time.increase(3 * DAY);
    near(await vault.read.pendingRewards(), parseEther("7"), 10n ** 6n);
    await vault.write.stake([parseEther("1")], { account: alice.account });
    expect(await vault.read.earned([alice.account.address])).to.equal(0n); // nothing lands at once
    await time.increase(DAY);
    near(await vault.read.earned([alice.account.address]), parseEther("1"), parseEther("0.0001"));
    await time.increase(WEEK);
    near(await vault.read.earned([alice.account.address]), parseEther("7"), 10n ** 6n);
    // Solvent: what is owed never exceeds what the vault holds.
    expect(await pc.getBalance({ address: vault.address }) >= (await vault.read.earned([alice.account.address]))).to.equal(true);
  });

  it("claims pay HYPE, unstake returns PRVC, and bad amounts revert", async () => {
    const { alice, vault, fee, prvc, pc } = await loadFixture(fixture);
    await expect(vault.write.stake([0n], { account: alice.account })).to.be.rejectedWith("BadAmount");
    await vault.write.stake([parseEther("1000")], { account: alice.account });
    await fee("1");
    await time.increase(WEEK);
    const before = await pc.getBalance({ address: alice.account.address });
    await vault.write.claim({ account: alice.account });
    const got = (await pc.getBalance({ address: alice.account.address })) - before;
    expect(got > parseEther("0.999")).to.equal(true);
    expect(await vault.read.totalPaid() <= parseEther("1")).to.equal(true);
    await expect(vault.write.unstake([parseEther("1001")], { account: alice.account })).to.be.rejectedWith("NothingStaked");
    await vault.write.unstake([parseEther("1000")], { account: alice.account });
    expect(await prvc.read.balanceOf([alice.account.address])).to.equal(parseEther("1000"));
    expect(await vault.read.totalStaked()).to.equal(0n);
    // Plain transfers count as fee income too.
    await alice.sendTransaction({ to: vault.address, value: parseEther("0.5") });
    expect(await vault.read.totalReceived()).to.equal(parseEther("1.5"));
  });
});
