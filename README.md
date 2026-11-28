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
