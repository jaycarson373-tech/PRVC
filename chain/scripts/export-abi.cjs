// Writes the ABIs the site needs to ../src/generated/contracts.ts. Run after `hardhat compile`.
const fs = require("fs"), path = require("path");
const read = (f, n) => JSON.parse(fs.readFileSync(path.join(__dirname, "..", "artifacts", "contracts", f, n + ".json"), "utf8")).abi;
const out = [
  "// Generated from chain/ (npm --prefix chain run compile). Do not edit.",
  `export const routerAbi = ${JSON.stringify(read("PRVCRouter.sol", "PRVCRouter"))} as const;`,
  `export const vaultAbi = ${JSON.stringify(read("PRVCVault.sol", "PRVCVault"))} as const;`,
  `export const burnerAbi = ${JSON.stringify(read("PRVCBurner.sol", "PRVCBurner"))} as const;`,
  "",
].join("\n");
fs.writeFileSync(path.join(__dirname, "..", "..", "src", "generated", "contracts.ts"), out);
console.log("wrote src/generated/contracts.ts");
