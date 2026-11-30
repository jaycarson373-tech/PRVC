# PRVC — powered by PRVC on Elysium

Trade in the open. Stay unseen. Landing page plus a live perps desk: every Hyperliquid perp, leverage,
an isolated-margin liquidation estimate, funding, exchange fees and the PRVC fee, all computed in the
browser. Drafts can be sealed with a passphrase (PBKDF2 + AES-GCM) and restored later.

## Fees: 1.5% in HYPE, 100% back
PRVC charges 1.5% of the HYPE routed through it (for perps, the margin deposited). 50% is paid in HYPE
to PRVC holders who trade through PRVC, pro rata to holdings; 50% buys back PRVC and burns it. The team
keeps 0. `feeSplit()` in `src/draft.ts` is the single source of truth and is covered by tests.

## Launch settings (Vercel → Environment Variables, then redeploy)
| Variable | Purpose |
| --- | --- |
| `VITE_PRVC_MINT` | PRVC contract address shown (copyable) in the closing section. Hidden until set. |
| `VITE_PRVC_X` | X handle (without @) for the "Follow on X" button. Hidden until set. |
| `VITE_PRVC_ROUTER` | Deployed PRVCRouter address. Trading opens when set. |
| `VITE_ELYSIUM_RPC` | Optional dedicated Elysium RPC (default: Kinetiq's public RPC). |

`vercel.json` sets security headers (CSP limited to Hyperliquid's API and the Elysium RPC), so add any
new RPC host there too.

## Run
```sh
npm ci && npm run dev
npm test && npm run build
```

## Trading (PRVC router)
`chain/contracts/PRVCRouter.sol` swaps HYPE ↔ any token with a HYPE pool on Elysium's canonical Uniswap v3
(factory `0x1707…7a9f`), takes 1.5% in HYPE and returns 100% of it: 50% to `PRVCVault` stakers (HYPE,
pro rata, claim any time) and 50% held for `buyback()`, which anyone can call to buy PRVC and send it to
`0x…dEaD`. Buys deliver tokens (plus an optional gas top-up) to a fresh wallet created and sealed in the
browser (PBKDF2 + AES-GCM, exportable). No owner, no upgrades, no admin keys.

Deploy (after the PRVC token and a PRVC/WHYPE pool exist): open the site at `/#deploy`, connect the owner
wallet, paste the PRVC address and pool fee, deploy, then set `VITE_PRVC_ROUTER` in Vercel and redeploy.

```sh
cd chain && npm ci && npx hardhat test   # runs against a fork of Elysium mainnet
```

Privacy scope: holdings stay off your main wallet; the router transaction is public.

# PRVC on Elysium

PRVC is a browser-local perpetuals planner for the Elysium ecosystem. The original pointer-responsive 3D wireframe head and Vite/Three.js layout carry forward from the Solana landing page.

## Desk

- Reads Elysium chain ID 99901 and the observed block height from the Montra public RPC.
- Reads BTC, ETH and HYPE marks from Hyperliquid. Mark, scenario price, position quantity and gross directional P&L use the displayed snapshot. Refresh fetches a new snapshot.
- Sizes and scenarios stay in browser memory. Optional draft files use AES-256-GCM with a random 96-bit IV and a key derived with PBKDF2-SHA256, 600,000 iterations and a random 128-bit salt. A saved file requires the same passphrase to restore. Prices refresh independently of draft inputs.
- Public endpoints can observe connection metadata. The implementation has no wallet signing, order execution, shielded custody or privacy relay. Gross scenarios exclude funding, fees, slippage and liquidation.

## Run

Use Node 22 or newer. Run `npm ci`, `npm test`, then `npm run dev`. Run `npm run build` to type-check and produce `dist/`. Vercel can build it as Vite with no secrets or backend. HTTPS or localhost is required for the draft encryption API.

## References

The supplied [UNSEEN project](https://www.unseen.money/) is a product reference. Its token is a separate asset. Market data comes from the [Hyperliquid information API](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals). The application reads the [Elysium RPC](https://rpc.montramarkets.xyz).
