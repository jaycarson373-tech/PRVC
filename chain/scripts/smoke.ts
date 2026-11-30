import hre from "hardhat";
import { parseEther, parseAbi, getAddress, zeroAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
const FACTORY = "0x1707327F626496A7b5b3872e7E4d2879Df7d7a9f";
const NPM = "0xf025e0fe9e331a0ef05c2ad3c4e9c64b625cda6f";
const WHYPE = "0xbA876237B0F021A6c6D852d6c26E107997cC5E81";
const INFINITE = "0x4fa73223c2ecef115c6d3624bf050e4cf600da2a";
const DEAD = "0x000000000000000000000000000000000000dEaD";
const erc20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function approve(address,uint256) returns (bool)", "function deposit() payable"]);
const npm = parseAbi([
  "function createAndInitializePoolIfNecessary(address token0, address token1, uint24 fee, uint160 sqrtPriceX96) payable returns (address pool)",
  "struct MintParams { address token0; address token1; uint24 fee; int24 tickLower; int24 tickUpper; uint256 amount0Desired; uint256 amount1Desired; uint256 amount0Min; uint256 amount1Min; address recipient; uint256 deadline; }",
  "function mint(MintParams params) payable returns (uint256, uint128, uint256, uint256)",
]);

async function setup() {
  // Fresh addresses: some well-known test addresses carry contract code on Elysium mainnet.
  const pc = await hre.viem.getPublicClient();
  const wallet = async () => {
    const a = privateKeyToAccount(generatePrivateKey()).address;
    await hre.network.provider.send("hardhat_setBalance", [a, "0x" + parseEther("1000").toString(16)]);
    await hre.network.provider.send("hardhat_impersonateAccount", [a]);
    return hre.viem.getWalletClient(a);
  };
  const me = await wallet(), staker = await wallet();
  const prvc = await hre.viem.deployContract("MockPRVC", [parseEther("1000000000")], { client: { wallet: me } });
  // PRVC/WHYPE pool at 1 PRVC = 0.001 HYPE, full range.
  const [t0, t1] = prvc.address.toLowerCase() < WHYPE.toLowerCase() ? [prvc.address, WHYPE] : [WHYPE, prvc.address];
  const ratio = t0 === prvc.address ? 0.001 : 1000; // token1 per token0
  const sqrt = BigInt(Math.floor(Math.sqrt(ratio) * 2 ** 48)) * (1n << 48n);
  await me.writeContract({ address: NPM, abi: npm, functionName: "createAndInitializePoolIfNecessary", args: [t0 as `0x${string}`, t1 as `0x${string}`, 3000, sqrt] });
  await me.writeContract({ address: WHYPE, abi: erc20, functionName: "deposit", value: parseEther("50") });
  await me.writeContract({ address: WHYPE, abi: erc20, functionName: "approve", args: [NPM, 2n ** 255n] });
  await prvc.write.approve([NPM, 2n ** 255n], { account: me.account });
  const [a0, a1] = t0 === prvc.address ? [parseEther("50000"), parseEther("50")] : [parseEther("50"), parseEther("50000")];
  await me.writeContract({ address: NPM, abi: npm, functionName: "mint", args: [{ token0: t0 as `0x${string}`, token1: t1 as `0x${string}`, fee: 3000, tickLower: -887220, tickUpper: 887220, amount0Desired: a0, amount1Desired: a1, amount0Min: 0n, amount1Min: 0n, recipient: me.account.address, deadline: 2n ** 40n }] });
  const router = await hre.viem.deployContract("PRVCRouter", [FACTORY, WHYPE, prvc.address, 3000], { client: { wallet: me } });
  const vault = await hre.viem.getContractAt("PRVCVault", await router.read.vault());
  await prvc.write.transfer([staker.account.address, parseEther("1000")], { account: me.account });
  return { me, staker, pc, prvc, router, vault };
}


async function main() {
  const { me, router, vault } = await setup();
  await router.write.buy([INFINITE, 100, 1n, "0x00000000000000000000000000000000000000AA", 0n], { value: parseEther("3"), account: me.account });
  console.log(JSON.stringify({ router: router.address, vault: vault.address }));
}
main().catch((e) => { console.error(e); process.exit(1); });
