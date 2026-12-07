// Operator keeper: claim PRVC's Montra fees and run one buyback with a quoted min-out.
//   BURNER=0x… ELYSIUM_DEPLOYER_KEY=<operator key> npx hardhat run scripts/burn.ts --network elysium
// The min-out is the simulated result minus BURN_SLIPPAGE_BPS (default 100 = 1%). A front-run that moves the
// price further than that makes the run revert; nothing is spent. Run it from cron at most once per cooldown.
import hre from "hardhat";
import { isAddress, formatEther, type Address } from "viem";
import { guardChain, chainOpt } from "./lib/suite";

async function main() {
  const pc = await guardChain(hre);
  const burnerAddr = (process.env.BURNER || "").trim();
  if (!isAddress(burnerAddr)) throw new Error("Set BURNER to the PRVCBurner address.");
  const [op] = await hre.viem.getWalletClients(chainOpt(hre));
  if (!op) throw new Error("No operator key configured (ELYSIUM_DEPLOYER_KEY in your shell).");
  const burner = await hre.viem.getContractAt("PRVCBurner", burnerAddr as Address, { client: { wallet: op, public: pc } });
  if ((await burner.read.claimable()) > 10n ** 15n) { await pc.waitForTransactionReceipt({ hash: await burner.write.claimFees() }); console.log("Claimed Montra fees."); }
  const [amount, allowed, opensAt] = await burner.read.nextRun([op.account.address]);
  if (!allowed) { console.log(`Not yet: opens at ${new Date(Number(opensAt) * 1000).toISOString()}`); return; }
  if (amount === 0n) { console.log("Nothing to burn."); return; }
  const { result: quote } = await burner.simulate.burn([1n], { account: op.account });
  const bps = BigInt(process.env.BURN_SLIPPAGE_BPS || "100");
  const minOut = (quote * (10_000n - bps)) / 10_000n;
  const hash = await burner.write.burn([minOut]);
  const r = await pc.waitForTransactionReceipt({ hash });
  console.log(`${r.status}: spent ${formatEther(amount)} HYPE, min ${formatEther(minOut)} PRVC · ${hash}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
