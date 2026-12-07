// Pure helpers for on-chain amounts shown and signed by the app. Kept free of DOM and RPC so they are testable.

/** Least acceptable output for a fresh quote and a slippage tolerance (basis points). Never a token
 *  "1 wei" placeholder: a missing or zero quote throws, so nothing is ever signed without protection. */
export function minOutFor(quote: bigint, slippageBps: number): bigint {
  if (!Number.isInteger(slippageBps) || slippageBps < 1 || slippageBps > 2000) throw Error('Slippage must be between 0.01% and 20%.');
  if (quote <= 0n) throw Error('No quote: the pool returned nothing for this amount.');
  const min = (quote * BigInt(10_000 - slippageBps)) / 10_000n;
  if (min <= 0n) throw Error('This amount is too small to protect against slippage.');
  return min;
}

/** Share of the supply (percent) that `burned` represents. */
export function burnedPercent(burned: bigint, supply: bigint): number {
  if (supply <= 0n) return 0;
  return Number((burned * 1_000_000n) / supply) / 10_000;
}

/** Human-readable "when" for a unix-seconds opening time. */
export function opensIn(opensAt: bigint, nowMs = Date.now()): string {
  const s = Number(opensAt) - Math.floor(nowMs / 1000);
  if (s <= 0) return 'open now';
  if (s < 3600) return `in ${Math.ceil(s / 60)} min`;
  if (s < 172_800) return `in ${Math.round(s / 360) / 10} h`;
  return `in ${Math.round(s / 86_400)} days`;
}

/** Compact amount for an 18-decimal (or `decimals`) raw value. */
export function amount(raw: bigint, decimals = 18): string {
  const v = Number(raw) / 10 ** decimals;
  if (v === 0) return '0';
  if (v >= 1_000_000) return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(v);
  if (v >= 1) return v.toLocaleString('en-US', { maximumFractionDigits: v >= 1000 ? 0 : 3 });
  return v.toPrecision(3);
}
