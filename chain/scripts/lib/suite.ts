// Shared PRVC launch + deploy logic, used by scripts/deploy.ts and by the fork tests (so the exact deploy
// path is exercised against real Elysium state before it is ever run live).
import type { HardhatRuntimeEnvironment } from "hardhat/types";
import { defineChain, parseAbi, parseEther, toHex, type Address, type Hex, type WalletClient } from "viem";

export const ELYSIUM = {
  chainId: 99901,
  montraFactory: "0x38d3ef3a06d18fa3286fb5deafe611be725fcd15" as Address,
  poolManager: "0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1" as Address,
  v3Factory: "0x1707327F626496A7b5b3872e7E4d2879Df7d7a9f" as Address,
  whype: "0xbA876237B0F021A6c6D852d6c26E107997cC5E81" as Address,
};

/** viem has no built-in Elysium chain; hardhat-viem needs one for any network other than the in-process fork. */
export const elysiumChain = defineChain({
  id: 99901, name: "Elysium", nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: { default: { http: [process.env.ELYSIUM_RPC_URL || "https://rpc.elysium.kinetiq.xyz"] } },
});
export const chainOpt = (hre: HardhatRuntimeEnvironment) => (hre.network.name === "hardhat" ? undefined : { chain: elysiumChain });

export const montraFactoryAbi = parseAbi([
  "struct Socials { string telegram; string twitter; string discord; string website; string extra; }",
  "struct Profile { string logo; string description; Socials socials; }",
  "struct Permit { uint256 deadline; uint8 v; bytes32 r; bytes32 s; }",
  "struct LaunchParams { string name; string symbol; string metadataURI; Profile profile; uint256 configId; uint256 supply; bytes32 salt; address[] feeRecipients; uint16[] feeShares; uint256 firstBuyAmount; uint256 firstBuyMinOut; Permit permit; }",
  "function launch(LaunchParams p) payable returns (address token, bytes32 poolId)",
  "function getConfig(uint256) view returns ((uint256 moduleSetId,address quote,uint256 baseSupply,int24 tickSpacing,int24 startTick,uint24 graduationTicks,uint24 lpLineTicks,uint24 totalFeePips,uint24 totalFeeMinPips,uint24 protocolFeePips,uint24 lpFeePips,uint24 earlyBuyFeeStartPips,uint32 earlyBuyFeeWindow,address liquidityPolicy,bool liquiditySealed,uint32 streamDuration,uint16 pushBountyBps,uint128 pushFloor,bool enabled,bool exists))",
]);
export const montraTokenAbi = parseAbi([
  "function poolId() view returns (bytes32)", "function hook() view returns (address)", "function creator() view returns (address)",
  "function balanceOf(address) view returns (uint256)", "function approve(address,uint256) returns (bool)", "function totalSupply() view returns (uint256)",
]);
export const montraHookAbi = parseAbi([
  "function poolKey(bytes32) view returns (address,address,uint24,int24,address)", "function recipientOf(bytes32) view returns (address)",
  "function updateRecipient(bytes32,address)", "function pendingCreator(bytes32) view returns (uint256)",
]);

export type SuiteOptions = {
  deployer: WalletClient;
  prvc?: Address;            // an existing Montra token; omit to launch PRVC now
  name?: string; symbol?: string; description?: string; website?: string; logo?: string; twitter?: string;
  configId?: bigint;         // Montra config; 15 = 1% pool fee, 30 s anti-snipe window, paired with HYPE
  firstBuy?: bigint;         // HYPE the deployer buys in the launch transaction itself
  owner?: Address; operator?: Address;
  maxPerRun?: bigint; cooldown?: bigint; staleAfter?: bigint;
  log?: (msg: string) => void;
};

export type Suite = { prvc: Address; poolId: Hex; vault: Address; burner: Address; router: Address; feeRecipient: Address };

/** Refuses to run anywhere but Elysium (99901), and checks Montra and Uniswap are really there. */
export async function guardChain(hre: HardhatRuntimeEnvironment) {
  const pc = await hre.viem.getPublicClient(chainOpt(hre));
  // On a local fork, mine one block first: Elysium's own headers carry no blob-gas fields, which the
  // in-process EVM needs for calls against the forked (remote) block itself.
  if (hre.network.name === "hardhat") await hre.network.provider.send("evm_mine", []);
  const id = await pc.getChainId();
  if (id !== ELYSIUM.chainId) throw new Error(`Wrong chain: ${id}. PRVC deploys only to Elysium (${ELYSIUM.chainId}).`);
  for (const a of [ELYSIUM.montraFactory, ELYSIUM.poolManager, ELYSIUM.v3Factory, ELYSIUM.whype]) {
    const code = await pc.getCode({ address: a });
    if (!code || code === "0x") throw new Error(`No contract at ${a}: this is not Elysium mainnet state.`);
  }
  return pc;
}

export async function deploySuite(hre: HardhatRuntimeEnvironment, o: SuiteOptions): Promise<Suite> {
  const log = o.log ?? (() => {});
  const pc = await guardChain(hre);
  const me = o.deployer.account!.address;
  const wallet = { client: { wallet: o.deployer, public: pc } };

  // 1. The token: launch PRVC on Montra (HYPE-paired Uniswap v4 pool), or adopt an existing Montra token.
  let prvc = o.prvc, poolId: Hex;
  if (!prvc) {
    const configId = o.configId ?? 15n;
    const cfg = await pc.readContract({ address: ELYSIUM.montraFactory, abi: montraFactoryAbi, functionName: "getConfig", args: [configId] });
    if (!cfg.enabled || cfg.quote !== "0x0000000000000000000000000000000000000000") throw new Error(`Montra config ${configId} is not an enabled HYPE-paired config.`);
    const zero = ("0x" + "0".repeat(64)) as Hex;
    const params = {
      name: o.name ?? "PRVC", symbol: o.symbol ?? "PRVC", metadataURI: "",
      profile: { logo: o.logo ?? "", description: o.description ?? "PRVC: the fee token of the PRVC router on Elysium. 1.5% of routed HYPE; half streams to stakers, half buys and burns PRVC.",
        socials: { telegram: "", twitter: o.twitter ?? "", discord: "", website: o.website ?? "", extra: "" } },
      configId, supply: 0n, salt: toHex(crypto.getRandomValues(new Uint8Array(32))),
      feeRecipients: [] as Address[], feeShares: [] as number[], firstBuyAmount: o.firstBuy ?? 0n, firstBuyMinOut: 0n,
      permit: { deadline: 0n, v: 0, r: zero, s: zero },
    };
    log(`Launching ${params.symbol} on Montra (config ${configId}, first buy ${o.firstBuy ?? 0n} wei)…`);
    const { request, result } = await pc.simulateContract({ account: o.deployer.account!, address: ELYSIUM.montraFactory, abi: montraFactoryAbi, functionName: "launch", args: [params], value: params.firstBuyAmount });
    const hash = await o.deployer.writeContract(request);
    const r = await pc.waitForTransactionReceipt({ hash });
    if (r.status !== "success") throw new Error("Montra launch reverted.");
    [prvc, poolId] = result;
    log(`PRVC ${prvc} · pool ${poolId}`);
  } else {
    poolId = await pc.readContract({ address: prvc, abi: montraTokenAbi, functionName: "poolId" });
  }
  const hook = await pc.readContract({ address: prvc, abi: montraTokenAbi, functionName: "hook" });

  // 2. The fee contracts. The vault and router have no owner; the burner's owner can only name its operator.
  const vault = await hre.viem.deployContract("PRVCVault", [prvc], wallet);
  log(`PRVCVault ${vault.address}`);
  const burner = await hre.viem.deployContract("PRVCBurner", [
    ELYSIUM.poolManager, prvc, vault.address, o.owner ?? me, o.operator ?? me,
    o.maxPerRun ?? parseEther("5"), o.cooldown ?? 3600n, o.staleAfter ?? 86_400n,
  ], wallet);
  log(`PRVCBurner ${burner.address}`);
  const router = await hre.viem.deployContract("PRVCRouter", [ELYSIUM.v3Factory, ELYSIUM.whype, vault.address, burner.address], wallet);
  log(`PRVCRouter ${router.address}`);

  // 3. PRVC's own Montra creator fees go to the burner (half of them on to stakers).
  let feeRecipient = await pc.readContract({ address: hook, abi: montraHookAbi, functionName: "recipientOf", args: [poolId] });
  if (feeRecipient.toLowerCase() === me.toLowerCase()) {
    const hash = await o.deployer.writeContract({ address: hook, abi: montraHookAbi, functionName: "updateRecipient", args: [poolId, burner.address], chain: o.deployer.chain, account: o.deployer.account! });
    await pc.waitForTransactionReceipt({ hash });
    feeRecipient = burner.address;
    log(`Montra fee recipient → burner`);
  } else if (feeRecipient.toLowerCase() !== burner.address.toLowerCase()) {
    log(`NOTE: PRVC's Montra fee recipient is ${feeRecipient}; it must call updateRecipient(poolId, burner) itself.`);
  }
  return { prvc, poolId, vault: vault.address, burner: burner.address, router: router.address, feeRecipient };
}
