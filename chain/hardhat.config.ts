import type { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-viem";

const fork = process.env.FORK !== "0";
const config: HardhatUserConfig = {
  solidity: { version: "0.8.28", settings: { optimizer: { enabled: true, runs: 1000 }, viaIR: true, evmVersion: "cancun" } },
  networks: {
    hardhat: {
      chainId: 99901,
      chains: { 99901: { hardforkHistory: { cancun: 0 } } },
      ...(fork ? { forking: { url: process.env.ELYSIUM_RPC_URL || "https://rpc.elysium.kinetiq.xyz", ...(process.env.FORK_BLOCK ? { blockNumber: Number(process.env.FORK_BLOCK) } : {}) } } : {}),
    },
    // A local `hardhat node` fork: first calls can take minutes while state is fetched from Elysium.
    localhost: { url: "http://127.0.0.1:8545", timeout: 600_000 },
    elysium: {
      url: process.env.ELYSIUM_RPC_URL || "https://rpc.elysium.kinetiq.xyz",
      chainId: 99901,
      accounts: process.env.ELYSIUM_DEPLOYER_KEY ? [process.env.ELYSIUM_DEPLOYER_KEY] : [],
    },
  },
  mocha: { timeout: Number(process.env.MOCHA_TIMEOUT || 1_800_000) },
};
export default config;
