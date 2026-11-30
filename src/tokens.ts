// Token list: every token with a HYPE pool on Elysium's canonical Uniswap v3, deepest first.
import { parseAbiItem, parseAbi, type Address, type PublicClient } from 'viem';

export const FACTORY: Address = '0x1707327F626496A7b5b3872e7E4d2879Df7d7a9f';
export const WHYPE: Address = '0xbA876237B0F021A6c6D852d6c26E107997cC5E81';
export type ListedToken = { address: Address; symbol: string; name: string; decimals: number; fee: number; depthHype: number; priceHype: number };

const created = parseAbiItem('event PoolCreated(address indexed token0, address indexed token1, uint24 indexed fee, int24 tickSpacing, address pool)');
const erc20 = parseAbi(['function symbol() view returns (string)', 'function name() view returns (string)', 'function decimals() view returns (uint8)', 'function balanceOf(address) view returns (uint256)']);
const pool = parseAbi(['function slot0() view returns (uint160, int24, uint16, uint16, uint16, uint8, bool)']);
const CACHE = 'prvc:tokens:v1';

export async function loadTokens(client: PublicClient): Promise<ListedToken[]> {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE) || 'null');
    if (c && Date.now() - c.at < 10 * 60_000) return c.list;
  } catch {}
  const head = await client.getBlockNumber();
  const pools: { pool: Address; token: Address; hypeIs0: boolean; fee: number }[] = [];
  for (let from = 0n; from <= head; from += 3_000_001n) {
    const to = from + 3_000_000n > head ? head : from + 3_000_000n;
    for (const l of await client.getLogs({ address: FACTORY, event: created, fromBlock: from, toBlock: to })) {
      const t0 = l.args.token0!, t1 = l.args.token1!;
      if (t0.toLowerCase() === WHYPE.toLowerCase()) pools.push({ pool: l.args.pool!, token: t1, hypeIs0: true, fee: Number(l.args.fee) });
      else if (t1.toLowerCase() === WHYPE.toLowerCase()) pools.push({ pool: l.args.pool!, token: t0, hypeIs0: false, fee: Number(l.args.fee) });
    }
  }
  const depth: bigint[] = [];
  for (let i = 0; i < pools.length; i += 150) {
    const r = await client.multicall({ allowFailure: true, contracts: pools.slice(i, i + 150).map((p) => ({ address: WHYPE, abi: erc20, functionName: 'balanceOf', args: [p.pool] }) as const) });
    for (const x of r) depth.push((x.result as bigint | undefined) ?? 0n);
  }
  // Keep the deepest pool per token, then the 80 deepest tokens.
  const best = new Map<string, { p: (typeof pools)[number]; d: bigint }>();
  pools.forEach((p, i) => { const k = p.token.toLowerCase(), cur = best.get(k); if (depth[i] > 10n ** 16n && (!cur || depth[i] > cur.d)) best.set(k, { p, d: depth[i] }); });
  const top = [...best.values()].sort((a, b) => (b.d > a.d ? 1 : -1)).slice(0, 80);
  const meta = await client.multicall({ allowFailure: true, contracts: top.flatMap(({ p }) => [
    { address: p.token, abi: erc20, functionName: 'symbol' }, { address: p.token, abi: erc20, functionName: 'name' }, { address: p.token, abi: erc20, functionName: 'decimals' }, { address: p.pool, abi: pool, functionName: 'slot0' },
  ] as const) });
  const list: ListedToken[] = [];
  top.forEach(({ p, d }, i) => {
    const symbol = meta[4 * i].result as string | undefined, name = meta[4 * i + 1].result as string | undefined, dec = meta[4 * i + 2].result as number | undefined;
    const s0 = meta[4 * i + 3].result as readonly [bigint, ...unknown[]] | undefined;
    if (!symbol || dec === undefined || !s0) return;
    const raw = (Number(s0[0]) / 2 ** 96) ** 2, adj = 10 ** (Number(dec) - 18);
    list.push({ address: p.token, symbol: symbol.slice(0, 14), name: (name || symbol).slice(0, 32), decimals: Number(dec), fee: p.fee, depthHype: (Number(d) / 1e18) * 2, priceHype: p.hypeIs0 ? adj / raw : raw * adj });
  });
  try { localStorage.setItem(CACHE, JSON.stringify({ at: Date.now(), list })); } catch {}
  return list;
}
