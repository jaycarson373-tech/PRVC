# PRVC

**A swap router for Elysium that delivers your tokens to a fresh wallet you control, and returns its whole
1.5% fee to PRVC: half streamed to stakers, half used to buy PRVC and burn it.**

The site (Vite, no backend) has three parts:

- **The app**: buy any token with a HYPE pool on Elysium's Uniswap v3 into a fresh wallet created and
  encrypted in your browser, sell from it later, stake PRVC, and trigger the guarded burn.
- **A perps planner**: a calculator over live Hyperliquid data (margin, isolated-margin liquidation
  estimate, taker fees, P&L for a move). It places no orders and charges nothing. Drafts can be saved
  as a file sealed with a passphrase (PBKDF2-SHA256, 600,000 iterations, AES-256-GCM).
- **Docs, FAQ and risks**, with live fee, burn and staking stats read from chain once the contracts exist.

## What "private" means here (and what it does not)

The fresh wallet keeps a purchase out of your main wallet's holdings, so portfolio trackers and
copy-traders that watch your main wallet do not see it. It is **not** anonymity: the router
transaction is public and names both the paying wallet and the recipient, so anyone who inspects it can
link them. Sending sale proceeds back to the main wallet links them again. There is no mixer, relay or
shielded pool. The Elysium RPC and Hyperliquid API see ordinary connection data (such as your IP).

## Fees: 1.5% in HYPE, 100% back

Every swap through `PRVCRouter` pays 1.5% of its HYPE side (of the HYPE paid on buys, of the HYPE received
on sells). Pool swap fees and gas are separate. The team keeps nothing:

| Share | Goes to | How |
| --- | --- | --- |
| 50% | `PRVCVault` | Streamed to PRVC stakers over 7 days, pro rata. No lockup; claim any time. |
| 50% | `PRVCBurner` | Buys PRVC in its Montra pool and sends it to `0x…dEaD`, in guarded runs. |

PRVC's own Montra creator fees are routed to the burner too, and split the same way (`claimFees()`: half
to the vault, half to burn). `feeSplit()` in `src/draft.ts` mirrors this for the site and is tested.

## Contracts (`chain/`)

| Contract | Role | Admin |
| --- | --- | --- |
| `PRVCRouter` | HYPE ↔ token swaps on Uniswap v3 (factory `0x1707…7a9f`, WHYPE `0xbA87…5E81`), optional gas top-up to the recipient, forwards the fee split each swap. Holds nothing between transactions. | None. Immutable. |
| `PRVCVault` | Stake PRVC, earn HYPE. Each deposit, plus whatever is still streaming, is re-spread over the next 7 days; HYPE that streams while nobody is staked is held and re-streamed. This removes just-in-time staking around large fees. | None. |
| `PRVCBurner` | Buyback and burn through Montra's Uniswap v4 PoolManager. The operator runs a burn with a non-zero `minOut`, at most `maxPerRun` HYPE, at most once per `cooldown`. If the operator is silent for `staleAfter`, anyone can burn `maxPerRun / 10` with their own `minOut`, once per `staleAfter`. No withdraw, no sweep, no upgrade. | The owner can only set the operator or hand over ownership. |
| PRVC token | Launched on Montra (factory `0x38d3…5fcd15`), paired with native HYPE in a v4 pool. | Montra's standard token. |

The site quotes every signed transaction just before sending it (`minOutFor()` in `src/onchain.ts`) and
never signs a placeholder minimum. Quotes that move more than the chosen tolerance before landing revert.

Trust assumptions: the burn's pace depends on the operator key; a misbehaving operator can delay burns
or submit loose `minOut` values on capped runs, but cannot move HYPE anywhere except into PRVC sent to
`0x…dEaD`. The code is unaudited.

## Launch

1. **Rehearse on a fork** (no key, nothing broadcast). This runs the exact launch + deploy path against
   live Elysium state:
   ```sh
   cd chain && npm ci && npm run deploy:rehearse
   ```
2. **Launch PRVC and deploy** (refuses any chain but 99901 and needs an explicit confirmation; the key
   stays in your shell, never in the repo):
   ```sh
   export ELYSIUM_DEPLOYER_KEY=…            # deployer = PRVC creator on Montra
   export BURN_OPERATOR=0x…                 # keeper address (defaults to the deployer)
   CONFIRM_DEPLOY=PRVC-99901 npm run deploy:elysium
   ```
   It launches PRVC on Montra (`MONTRA_CONFIG_ID`, default 15: 1% pool fee, 30 s anti-snipe; optional
   `FIRST_BUY_HYPE`), deploys the vault, burner and router, points PRVC's Montra fee recipient at the
   burner, and writes `chain/deployments/99901.json`. To adopt an already-launched Montra token, set
   `PRVC_TOKEN=0x…` (its current fee recipient must then call `updateRecipient(poolId, burner)`).
   Burner limits: `BURN_MAX_PER_RUN_HYPE` (5), `BURN_COOLDOWN_S` (3600), `BURN_STALE_AFTER_S` (86400).
3. **Publish the site**: set the variables below in Vercel and redeploy.
4. **Run the keeper** from the operator key, e.g. hourly: `BURNER=0x… npm run burn` (claims Montra fees,
   quotes the run and burns with a 1% `minOut` tolerance; `BURN_SLIPPAGE_BPS` changes it).

### Site settings (Vercel → Environment Variables, then redeploy)

| Variable | Purpose |
| --- | --- |
| `VITE_PRVC_ROUTER` | Deployed `PRVCRouter`. Trading and live stats turn on when set; the vault, burner and token are read from it. |
| `VITE_PRVC_MINT` | PRVC token address: copyable CA, docs entry and "Buy PRVC on Montra" link. |
| `VITE_PRVC_X` | X handle (without @) for the "Follow on X" button. Hidden until set. |
| `VITE_ELYSIUM_RPC` | Optional dedicated Elysium RPC (default: Kinetiq's public RPC). Add its host to the CSP in `vercel.json`. |

`vercel.json` sets security headers; the CSP allows only the Elysium RPC, Hyperliquid's API and Alchemy.

## Develop and test

Node 22+. HTTPS or localhost is required for the browser crypto APIs.

```sh
npm ci
npm test            # site unit tests (fees, planner maths, draft encryption, min-out helpers)
npm run dev
npm run build       # type-check + dist/

cd chain && npm ci
npm run compile     # contracts + export ABIs to src/generated/contracts.ts
npm run test:unit   # vault streaming and burner guards, no network
npm run test:fork   # real Montra + Uniswap on a fork pinned to FORK_BLOCK (default 19506000)
```

Fork runs fetch state from `https://rpc.elysium.kinetiq.xyz` (or `ELYSIUM_RPC_URL`). The first run at a
new block is slow (minutes); pinned runs are cached under `chain/cache/` and fast after that.

## References

Market data: [Hyperliquid info API](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals).
Chain: Elysium (chain id 99901, gas in HYPE). Launchpad: [Montra](https://montramarkets.xyz).
PRVC is independent and not affiliated with Hyperliquid, Kinetiq or Montra. Not financial advice.
