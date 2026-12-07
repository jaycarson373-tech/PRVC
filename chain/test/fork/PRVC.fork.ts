// Fork tests on live Elysium state (chain 99901): the real Montra factory, hook and Uniswap v4 PoolManager,
// the real Uniswap v3 factory and WHYPE, and a real traded v3 pool (PERPME/WHYPE, 1% tier, ~94 HYPE deep at
// the pinned block; pick another liquid pool if you move FORK_BLOCK).
// PRVC is launched on Montra through scripts/lib/suite.ts, the same code path the live deploy uses.
// Pin the block for deterministic, cached runs: FORK_BLOCK=19506000 npm test
import chai, { expect } from "chai";
import chaiAsPromised from "chai-as-promised";
import hre from "hardhat";
import { parseEther, parseAbi, getAddress, zeroAddress, type Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { loadFixture, time } from "@nomicfoundation/hardhat-network-helpers";
import { deploySuite, ELYSIUM, montraHookAbi, montraTokenAbi } from "../../scripts/lib/suite";
chai.use(chaiAsPromised);

const TOKEN: Address = "0x11aeD7F6B23bB9Ccb2BbF9E39E67ddF7F4210999"; // PERPME
const FEE = 10000;
const DEAD: Address = "0x000000000000000000000000000000000000dEaD";
const erc20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function approve(address,uint256) returns (bool)"]);

async function wallet() {
  // Fresh addresses: some well-known test addresses carry contract code on Elysium mainnet.
  const a = privateKeyToAccount(generatePrivateKey()).address;
  await hre.network.provider.send("hardhat_setBalance", [a, "0x" + parseEther("10000").toString(16)]);
  await hre.network.provider.send("hardhat_impersonateAccount", [a]);
  return hre.viem.getWalletClient(a);
}

async function fixture() {
  const pc = await hre.viem.getPublicClient();
  const me = await wallet(), op = await wallet(), staker = await wallet(), attacker = await wallet();
  const s = await deploySuite(hre, { deployer: me, operator: op.account.address, firstBuy: parseEther("1"), maxPerRun: parseEther("1"), cooldown: 3600n, staleAfter: 86_400n });
  const router = await hre.viem.getContractAt("PRVCRouter", s.router);
  const vault = await hre.viem.getContractAt("PRVCVault", s.vault);
  const burner = await hre.viem.getContractAt("PRVCBurner", s.burner);
  const swapper = await hre.viem.deployContract("V4Swapper", [ELYSIUM.poolManager], { client: { wallet: me } });
  const key = await burner.read.poolKey();
  await time.increase(120); // past Montra's 30 s anti-snipe window
  return { pc, me, op, staker, attacker, s, router, vault, burner, swapper, key };
}
const prvcOf = (pc: any, token: Address, who: Address) => pc.readContract({ address: token, abi: erc20, functionName: "balanceOf", args: [who] }) as Promise<bigint>;

describe("PRVC on an Elysium mainnet fork (real Montra + Uniswap)", () => {
  it("deploy path: launches PRVC on Montra and wires router → vault/burner and Montra fees → burner", async () => {
    const { pc, me, s, router, burner, vault } = await loadFixture(fixture);
    const hook = await pc.readContract({ address: s.prvc, abi: montraTokenAbi, functionName: "hook" });
    expect(getAddress(await pc.readContract({ address: hook, abi: montraHookAbi, functionName: "recipientOf", args: [s.poolId] }))).to.equal(getAddress(s.burner));
    expect(getAddress(await router.read.vault())).to.equal(getAddress(s.vault));
    expect(getAddress(await router.read.burner())).to.equal(getAddress(s.burner));
    expect(getAddress(await burner.read.prvc())).to.equal(getAddress(s.prvc));
    expect(getAddress(await vault.read.prvc())).to.equal(getAddress(s.prvc));
    const k = await burner.read.poolKey();
    expect(k.currency0).to.equal(zeroAddress);             // native HYPE
    expect(getAddress(k.currency1)).to.equal(getAddress(s.prvc));
    expect(await prvcOf(pc, s.prvc, me.account.address) > 0n).to.equal(true); // first buy landed
  });

  it("router: 1.5% of each swap, half streamed to stakers and half to the burner; nothing stays in the router", async () => {
    const { pc, me, staker, s, router, vault, burner, swapper, key } = await loadFixture(fixture);
    const fresh = privateKeyToAccount(generatePrivateKey());
    const b0 = await pc.getBalance({ address: s.burner });
    await router.write.buy([TOKEN, FEE, 1n, fresh.address, parseEther("0.01")], { value: parseEther("1.01"), account: me.account });
    expect(await pc.readContract({ address: TOKEN, abi: erc20, functionName: "balanceOf", args: [fresh.address] }) > 0n).to.equal(true);
    expect(await pc.getBalance({ address: fresh.address })).to.equal(parseEther("0.01")); // gas top-up untouched
    expect(await router.read.totalFees()).to.equal(parseEther("0.015"));
    expect(await vault.read.totalReceived()).to.equal(parseEther("0.0075"));
    expect((await pc.getBalance({ address: s.burner })) - b0).to.equal(parseEther("0.0075"));

    // A staker buys real PRVC in its Montra pool and stakes it; later fees stream to them over 7 days.
    await swapper.write.buy([key, staker.account.address], { value: parseEther("5"), account: staker.account });
    const bag = await prvcOf(pc, s.prvc, staker.account.address);
    await staker.writeContract({ address: s.prvc, abi: erc20, functionName: "approve", args: [s.vault, bag] });
    await vault.write.stake([bag], { account: staker.account });
    await router.write.buy([TOKEN, FEE, 1n, fresh.address, 0n], { value: parseEther("2"), account: me.account });
    expect(await vault.read.earned([staker.account.address]) < parseEther("0.001")).to.equal(true); // not instant
    await time.increase(7 * 86_400);
    const earned = await vault.read.earned([staker.account.address]);
    expect(earned > parseEther("0.0224") && earned <= parseEther("0.0225")).to.equal(true); // 0.0075 held back + 0.015
    const before = await pc.getBalance({ address: staker.account.address });
    await vault.write.claim({ account: staker.account });
    expect((await pc.getBalance({ address: staker.account.address })) > before).to.equal(true);

    // The fresh wallet sells straight back to HYPE through the router (it pays its own gas).
    await hre.network.provider.send("hardhat_setBalance", [fresh.address, "0x" + parseEther("1").toString(16)]);
    await hre.network.provider.send("hardhat_impersonateAccount", [fresh.address]);
    const freshClient = await hre.viem.getWalletClient(fresh.address);
    const bagT = await pc.readContract({ address: TOKEN, abi: erc20, functionName: "balanceOf", args: [fresh.address] });
    await freshClient.writeContract({ address: TOKEN, abi: erc20, functionName: "approve", args: [router.address, bagT] });
    const feesBefore = await router.read.totalFees();
    await router.write.sell([TOKEN, FEE, bagT, 1n, me.account.address], { account: fresh.address });
    expect(await router.read.totalFees() > feesBefore).to.equal(true);
    expect(await router.read.totalToHolders() + (await router.read.totalToBurn())).to.equal(await router.read.totalFees());
    expect(await pc.getBalance({ address: router.address })).to.equal(0n);
    expect(await burner.read.totalBurned()).to.equal(0n); // fees wait for the operator's guarded run
  });

  it("buyback: the operator's quoted min-out burns PRVC; a sandwich front-run makes it revert, spending nothing", async () => {
    const { pc, me, op, attacker, s, burner, swapper, key } = await loadFixture(fixture);
    await me.sendTransaction({ to: s.burner, value: parseEther("3") });
    await expect(burner.write.burn([1n], { account: op.account })).to.be.rejectedWith("TooSoon");
    await time.increase(3600);
    const quoteRun = async () => (await burner.simulate.burn([1n], { account: op.account })).result;
    const minOut = ((await quoteRun()) * 99n) / 100n;
    // Front leg of a sandwich: buy PRVC hard right before the operator's transaction.
    await swapper.write.buy([key, attacker.account.address], { value: parseEther("30"), account: attacker.account });
    await expect(burner.write.burn([minOut], { account: op.account })).to.be.rejectedWith("Slippage");
    expect(await pc.getBalance({ address: s.burner })).to.equal(parseEther("3"));
    // Re-quoted at the new price, the run goes through: at most 1 HYPE (the cap), PRVC to 0x…dEaD.
    const q2 = await quoteRun();
    await burner.write.burn([(q2 * 99n) / 100n], { account: op.account });
    const dead = await prvcOf(pc, s.prvc, DEAD);
    expect(dead >= (q2 * 99n) / 100n).to.equal(true);
    expect(await burner.read.totalBurned()).to.equal(dead);
    expect(await burner.read.totalHypeSpent()).to.equal(parseEther("1"));
    expect(await pc.getBalance({ address: s.burner })).to.equal(parseEther("2"));
    await expect(burner.write.burn([1n], { account: op.account })).to.be.rejectedWith("TooSoon");
    await expect(burner.write.burn([1n], { account: attacker.account })).to.be.rejectedWith("NotAllowed");
    await time.increase(86_400);
    const [amount, allowed] = await burner.read.nextRun([attacker.account.address]);
    expect(allowed && amount === parseEther("0.1")).to.equal(true); // stale fallback: 1/10 of the cap
  });

  it("PRVC's own Montra creator fees: claimFees streams half to stakers and keeps half to burn", async () => {
    const { pc, attacker, s, burner, vault, swapper, key } = await loadFixture(fixture);
    for (let i = 0; i < 3; i++) await swapper.write.buy([key, attacker.account.address], { value: parseEther("10"), account: attacker.account });
    const owed = await burner.read.claimable();
    expect(owed > 0n).to.equal(true);
    const b0 = await pc.getBalance({ address: s.burner });
    await burner.write.claimFees();
    const claimed = await burner.read.totalFeesClaimed();
    expect(claimed >= owed).to.equal(true);
    expect(await vault.read.totalReceived()).to.equal(claimed / 2n);
    expect((await pc.getBalance({ address: s.burner })) - b0).to.equal(claimed - claimed / 2n);
  });

  it("rejects bad inputs, slippage and callbacks from anything but a factory pool", async () => {
    const { router, burner, me } = await loadFixture(fixture);
    await expect(router.write.buy([TOKEN, FEE, 1n, zeroAddress, 0n], { value: parseEther("1"), account: me.account })).to.be.rejectedWith("BadAmount");
    await expect(router.write.buy([TOKEN, FEE, 2n ** 200n, getAddress(DEAD), 0n], { value: parseEther("1"), account: me.account })).to.be.rejectedWith("Slippage");
    await expect(router.write.buy([TOKEN, 3000, 1n, getAddress(DEAD), 0n], { value: parseEther("1"), account: me.account })).to.be.rejectedWith("NoPool");
    await expect(router.write.uniswapV3SwapCallback([1n, 0n, ("0x" + "00".repeat(128)) as `0x${string}`], { account: me.account })).to.be.rejectedWith("BadCallback");
    await expect(burner.write.unlockCallback(["0x"], { account: me.account })).to.be.rejectedWith("NotManager");
  });
});
