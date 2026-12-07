// Launch PRVC on Montra and deploy PRVCVault, PRVCBurner and PRVCRouter.
//
//   Rehearse on a fork (no key, nothing broadcast):  FORK_BLOCK=<n> npx hardhat run scripts/deploy.ts
//   Live (Elysium 99901):  ELYSIUM_DEPLOYER_KEY=… CONFIRM_DEPLOY=PRVC-99901 npx hardhat run scripts/deploy.ts --network elysium
//
// Options (env): PRVC_TOKEN (adopt an existing Montra token instead of launching), PRVC_NAME, PRVC_SYMBOL,
// PRVC_WEBSITE, PRVC_X, PRVC_LOGO, MONTRA_CONFIG_ID (default 15), FIRST_BUY_HYPE (default 0),
// BURN_OWNER, BURN_OPERATOR (default: deployer), BURN_MAX_PER_RUN_HYPE (5), BURN_COOLDOWN_S (3600),
// BURN_STALE_AFTER_S (86400).
import hre from "hardhat";
import { mkdirSync, writeFileSync } from "node:fs";
import { isAddress, parseEther, type Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { deploySuite, guardChain, chainOpt, ELYSIUM } from "./lib/suite";

const env = (k: string) => (process.env[k] || "").trim() || undefined;
const addr = (k: string) => { const v = env(k); if (v && !isAddress(v)) throw new Error(`${k} is not an address`); return v as Address | undefined; };

async function main() {
  await guardChain(hre); // chain id 99901 and real Montra/Uniswap code, or stop here
  const live = hre.network.name !== "hardhat";
  let deployer;
  if (live) {
    if (env("CONFIRM_DEPLOY") !== `PRVC-${ELYSIUM.chainId}`) throw new Error(`Live deploy to ${hre.network.name}: set CONFIRM_DEPLOY=PRVC-${ELYSIUM.chainId} to proceed.`);
    [deployer] = await hre.viem.getWalletClients(chainOpt(hre));
    if (!deployer) throw new Error("No deployer: set ELYSIUM_DEPLOYER_KEY in your shell (never in the repo).");
  } else {
    // Fork rehearsal: a fresh funded, impersonated account (well-known test keys have code on Elysium).
    const a = privateKeyToAccount(generatePrivateKey()).address;
    await hre.network.provider.send("hardhat_setBalance", [a, "0x" + parseEther("1000").toString(16)]);
    await hre.network.provider.send("hardhat_impersonateAccount", [a]);
    deployer = await hre.viem.getWalletClient(a);
    console.log("Fork rehearsal: nothing is broadcast.");
  }
  const suite = await deploySuite(hre, {
    deployer, prvc: addr("PRVC_TOKEN"), name: env("PRVC_NAME"), symbol: env("PRVC_SYMBOL"), website: env("PRVC_WEBSITE"), twitter: env("PRVC_X"), logo: env("PRVC_LOGO"),
    configId: env("MONTRA_CONFIG_ID") ? BigInt(env("MONTRA_CONFIG_ID")!) : undefined,
    firstBuy: env("FIRST_BUY_HYPE") ? parseEther(env("FIRST_BUY_HYPE")!) : undefined,
    owner: addr("BURN_OWNER"), operator: addr("BURN_OPERATOR"),
    maxPerRun: env("BURN_MAX_PER_RUN_HYPE") ? parseEther(env("BURN_MAX_PER_RUN_HYPE")!) : undefined,
    cooldown: env("BURN_COOLDOWN_S") ? BigInt(env("BURN_COOLDOWN_S")!) : undefined,
    staleAfter: env("BURN_STALE_AFTER_S") ? BigInt(env("BURN_STALE_AFTER_S")!) : undefined,
    log: (m) => console.log(m),
  });
  console.log(JSON.stringify(suite, null, 2));
  console.log(`\nSet in Vercel, then redeploy the site:\n  VITE_PRVC_MINT=${suite.prvc}\n  VITE_PRVC_ROUTER=${suite.router}`);
  if (live) {
    mkdirSync("deployments", { recursive: true });
    writeFileSync(`deployments/${ELYSIUM.chainId}.json`, JSON.stringify({ ...suite, deployedAt: new Date().toISOString() }, null, 2) + "\n");
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
