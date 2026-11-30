// PRVC app: buy into a fresh wallet, sell out of it, stake PRVC for fees, run the buyback.
// Main wallet = the user's injected wallet. Fresh wallet = a key made in this browser, sealed with a
// passphrase in localStorage (and exportable). PRVC never sees either key.
import { createPublicClient, createWalletClient, custom, http, defineChain, formatEther, parseEther, parseAbi, isAddress, maxUint256, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { routerAbi, routerBytecode, vaultAbi } from './generated/contracts';
import { sealText, openText } from './draft';
import { loadTokens, type ListedToken } from './tokens';
import { encodeFunctionData, decodeFunctionResult } from 'viem';

const RPC = (import.meta.env.VITE_ELYSIUM_RPC as string | undefined) || 'https://rpc.elysium.kinetiq.xyz';
const EXPLORER = 'https://elysium.kinetiq.xyz';
const elysium = defineChain({ id: 99901, name: 'Elysium', nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const client = createPublicClient({ chain: elysium, transport: http(RPC, { retryCount: 3 }) });
const FACTORY: Address = '0x1707327F626496A7b5b3872e7E4d2879Df7d7a9f';
const WHYPE: Address = '0xbA876237B0F021A6c6D852d6c26E107997cC5E81';
const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)', 'function allowance(address,address) view returns (uint256)', 'function approve(address,uint256) returns (bool)', 'function symbol() view returns (string)', 'function decimals() view returns (uint8)']);
const factoryAbi = parseAbi(['function getPool(address,address,uint24) view returns (address)']);
const FEES = [100, 500, 3000, 10000] as const;
const WALLET_KEY = 'prvc:fresh-wallet', WALLET_KIND = 'prvc-fresh-wallet-v1', ARCHIVE_KEY = 'prvc:fresh-archive';
const held = () => { try { return JSON.parse(localStorage.getItem('prvc:held:' + (fresh?.address ?? '')) || '[]') as string[]; } catch { return []; } };
const remember = (t: string) => { if (!fresh) return; const h = new Set(held().map((x) => x.toLowerCase())); h.add(t.toLowerCase()); try { localStorage.setItem('prvc:held:' + fresh.address, JSON.stringify([...h])); } catch {} };

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const val = (id: string) => ($(id) as HTMLInputElement).value.trim();
const say = (id: string, msg: string, ok = true, hash?: string) => { const el = $(id); el.className = 'status ' + (ok ? 'ok' : 'err'); el.innerHTML = ''; el.append(msg); if (hash) { const a = document.createElement('a'); a.href = `${EXPLORER}/tx/${hash}`; a.target = '_blank'; a.rel = 'noopener'; a.textContent = ' view'; el.append(a); } };
const hype = (wei: bigint) => { const v = Number(formatEther(wei)); return (v === 0 ? '0' : v >= 1 ? v.toFixed(3) : v.toPrecision(3)) + ' HYPE'; };
const units = (raw: bigint, d: number) => (Number(raw) / 10 ** d).toLocaleString('en-US', { maximumFractionDigits: 4 });

function routerAddress(): Address | null {
  const env = String(import.meta.env.VITE_PRVC_ROUTER || '').trim();
  if (isAddress(env)) return env;
  try { const l = localStorage.getItem('prvc:router'); if (l && isAddress(l)) return l; } catch {}
  return null;
}
const ROUTER = routerAddress();

// ------------------------------------------------------------------ main wallet
const eth = () => (window as any).ethereum as { request: (a: { method: string; params?: unknown[] }) => Promise<any> } | undefined;
let main: Address | null = null;
async function connect() {
  const e = eth();
  if (!e) throw Error('No wallet found. Open PRVC in a browser with Rabby, MetaMask or another EVM wallet.');
  [main] = await e.request({ method: 'eth_requestAccounts' });
  const id = '0x' + (99901).toString(16);
  if ((await e.request({ method: 'eth_chainId' })) !== id) {
    try { await e.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: id }] }); }
    catch { await e.request({ method: 'wallet_addEthereumChain', params: [{ chainId: id, chainName: 'Elysium', nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 }, rpcUrls: [RPC], blockExplorerUrls: [EXPLORER] }] }); }
  }
  $('connect').textContent = main!.slice(0, 6) + '…' + main!.slice(-4);
  void refresh();
}
const mainWallet = () => { if (!main) throw Error('Connect your wallet first.'); return createWalletClient({ account: main, chain: elysium, transport: custom(eth()!) }); };

// ------------------------------------------------------------------ fresh wallet
let fresh: PrivateKeyAccount | null = null;
const freshWallet = () => { if (!fresh) throw Error('Unlock your fresh wallet first.'); return createWalletClient({ account: fresh, chain: elysium, transport: http(RPC) }); };
function showFresh() {
  const has = (() => { try { return !!localStorage.getItem(WALLET_KEY); } catch { return false; } })();
  $('fresh-addr').textContent = fresh ? fresh.address : has ? 'Locked' : 'Not created yet';
  ($('fresh-create') as HTMLButtonElement).hidden = has;
  ($('fresh-rotate') as HTMLButtonElement).hidden = !fresh;
  ($('fresh-unlock') as HTMLButtonElement).hidden = !has || !!fresh;
  ($('fresh-export') as HTMLButtonElement).hidden = !fresh;
}
async function createFresh() {
  const pass = val('fresh-pass');
  const key = generatePrivateKey();
  const prev = localStorage.getItem(WALLET_KEY);
  if (prev) { // rotating: keep the old sealed wallet so its funds stay recoverable
    const arch = JSON.parse(localStorage.getItem(ARCHIVE_KEY) || '[]'); arch.push(prev); localStorage.setItem(ARCHIVE_KEY, JSON.stringify(arch));
  }
  localStorage.setItem(WALLET_KEY, await sealText(key, pass, WALLET_KIND));
  fresh = privateKeyToAccount(key);
  ($('fresh-pass') as HTMLInputElement).value = '';
  showFresh(); void refresh();
  say('fresh-status', 'Fresh wallet created. Export a backup now: if this browser is cleared, the backup is the only way back in.');
}
async function unlockFresh() {
  const box = localStorage.getItem(WALLET_KEY);
  if (!box) throw Error('No fresh wallet in this browser.');
  fresh = privateKeyToAccount((await openText(box, val('fresh-pass'), WALLET_KIND)) as Hex);
  ($('fresh-pass') as HTMLInputElement).value = '';
  showFresh(); void refresh();
  say('fresh-status', 'Unlocked.');
}
function exportFresh() {
  const box = localStorage.getItem(WALLET_KEY);
  if (!box) return;
  const archive = JSON.parse(localStorage.getItem(ARCHIVE_KEY) || '[]');
  const payload = archive.length ? JSON.stringify({ ...JSON.parse(box), previous: archive }) : box;
  const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = 'prvc-fresh-wallet.json'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  say('fresh-status', 'Encrypted backup downloaded. It opens with your passphrase.');
}
async function importFresh(file: File) {
  const data = JSON.parse(await file.text());
  const { previous, ...active } = data;
  if (active.format !== WALLET_KIND) throw Error('This is not a PRVC wallet backup.');
  localStorage.setItem(WALLET_KEY, JSON.stringify(active));
  if (Array.isArray(previous)) localStorage.setItem(ARCHIVE_KEY, JSON.stringify(previous));
  fresh = null; showFresh();
  say('fresh-status', 'Backup restored. Enter its passphrase and unlock.');
}

// ------------------------------------------------------------------ tokens and pools
type Tok = { address: Address; symbol: string; decimals: number; fee: number };
let list: ListedToken[] = [];
const tokens = new Map<string, Tok>();
async function token(address: string): Promise<Tok> {
  if (!isAddress(address)) throw Error('Paste a token contract address.');
  const hit = tokens.get(address.toLowerCase());
  if (hit) return hit;
  const listed = list.find((x) => x.address.toLowerCase() === address.toLowerCase());
  if (listed) { const t = { address: listed.address, symbol: listed.symbol, decimals: listed.decimals, fee: listed.fee }; tokens.set(address.toLowerCase(), t); return t; }
  const pools = await Promise.all(FEES.map((f) => client.readContract({ address: FACTORY, abi: factoryAbi, functionName: 'getPool', args: [address, WHYPE, f] })));
  const depth = await Promise.all(pools.map((p) => (/^0x0+$/.test(p) ? 0n : client.readContract({ address: WHYPE, abi: erc20, functionName: 'balanceOf', args: [p] }))));
  let best = -1;
  depth.forEach((d, i) => { if (d > 0n && (best < 0 || d > depth[best])) best = i; });
  if (best < 0) throw Error('No HYPE pool on Elysium Uniswap v3 for this token.');
  const [symbol, decimals] = await Promise.all([client.readContract({ address, abi: erc20, functionName: 'symbol' }), client.readContract({ address, abi: erc20, functionName: 'decimals' })]);
  const t = { address, symbol, decimals, fee: FEES[best] };
  tokens.set(address.toLowerCase(), t);
  return t;
}

// ------------------------------------------------------------------ actions
async function send(statusId: string, label: string, f: () => Promise<Hex>) {
  say(statusId, label + '…');
  const hash = await f();
  const r = await client.waitForTransactionReceipt({ hash, timeout: 90_000 });
  if (r.status !== 'success') throw Error(label + ' reverted.');
  say(statusId, label + ': confirmed.', true, hash);
  void refresh();
}

async function buy() {
  if (!ROUTER) throw Error('The PRVC router is not deployed yet.');
  if (!main) throw Error('Connect your wallet first.');
  if (!fresh) throw Error('Create or unlock a fresh wallet: your tokens go there.');
  const t = await token(val('buy-token'));
  const amount = parseEther(val('buy-amount') || '0'), tip = parseEther(val('buy-tip') || '0');
  if (amount <= 0n) throw Error('Enter an amount of HYPE.');
  const args = [t.address, t.fee, 1n, fresh.address, tip] as const;
  const sim = await client.simulateContract({ account: main, address: ROUTER, abi: routerAbi, functionName: 'buy', args, value: amount + tip });
  const quote = sim.result as bigint;
  const minOut = (quote * BigInt(10_000 - Number(val('buy-slip') || '100'))) / 10_000n;
  $('buy-quote').textContent = `≈ ${units(quote, t.decimals)} ${t.symbol} to your fresh wallet · fee ${hype((amount * 150n) / 10_000n)}`;
  await send('buy-status', `Buy ${t.symbol}`, () => mainWallet().writeContract({ address: ROUTER, abi: routerAbi, functionName: 'buy', args: [t.address, t.fee, minOut, fresh!.address, tip], value: amount + tip }));
  remember(t.address);
}

async function sell() {
  if (!ROUTER) throw Error('The PRVC router is not deployed yet.');
  const t = await token(val('sell-token'));
  const w = freshWallet();
  const bal = await client.readContract({ address: t.address, abi: erc20, functionName: 'balanceOf', args: [fresh!.address] });
  const pct = BigInt(Math.min(100, Math.max(1, Number(val('sell-pct') || '100'))));
  const amount = (bal * pct) / 100n;
  if (amount === 0n) throw Error(`Your fresh wallet holds no ${t.symbol}.`);
  const to = (val('sell-to') === 'main' && main) ? main : fresh!.address;
  const allowance = await client.readContract({ address: t.address, abi: erc20, functionName: 'allowance', args: [fresh!.address, ROUTER] });
  if (allowance < amount) await send('sell-status', `Approve ${t.symbol}`, () => w.writeContract({ address: t.address, abi: erc20, functionName: 'approve', args: [ROUTER, maxUint256] }));
  const sim = await client.simulateContract({ account: fresh!, address: ROUTER, abi: routerAbi, functionName: 'sell', args: [t.address, t.fee, amount, 1n, to] });
  const minOut = ((sim.result as bigint) * 9900n) / 10_000n;
  await send('sell-status', `Sell ${t.symbol}`, () => w.writeContract({ address: ROUTER, abi: routerAbi, functionName: 'sell', args: [t.address, t.fee, amount, minOut, to] }));
}

let vault: Address | null = null, prvcToken: Address | null = null;
async function stake(kind: 'stake' | 'unstake' | 'claim') {
  if (!ROUTER || !vault || !prvcToken) throw Error('The PRVC router is not deployed yet.');
  const w = mainWallet();
  if (kind === 'claim') return send('stake-status', 'Claim HYPE', () => w.writeContract({ address: vault!, abi: vaultAbi, functionName: 'claim' }));
  const amount = parseEther(val('stake-amount') || '0');
  if (amount <= 0n) throw Error('Enter an amount of PRVC.');
  if (kind === 'stake') {
    const allowance = await client.readContract({ address: prvcToken, abi: erc20, functionName: 'allowance', args: [main!, vault] });
    if (allowance < amount) await send('stake-status', 'Approve PRVC', () => w.writeContract({ address: prvcToken!, abi: erc20, functionName: 'approve', args: [vault!, maxUint256] }));
    return send('stake-status', 'Stake PRVC', () => w.writeContract({ address: vault!, abi: vaultAbi, functionName: 'stake', args: [amount] }));
  }
  return send('stake-status', 'Unstake PRVC', () => w.writeContract({ address: vault!, abi: vaultAbi, functionName: 'unstake', args: [amount] }));
}

async function buyback() {
  if (!ROUTER) throw Error('The PRVC router is not deployed yet.');
  await send('stats-status', 'Buy back and burn', () => mainWallet().writeContract({ address: ROUTER, abi: routerAbi, functionName: 'buyback', args: [1n] }));
}

async function deploy() {
  const prvc = val('deploy-prvc'), fee = Number(val('deploy-fee'));
  if (!isAddress(prvc)) throw Error('Paste the PRVC token address on Elysium.');
  const pool = await client.readContract({ address: FACTORY, abi: factoryAbi, functionName: 'getPool', args: [prvc, WHYPE, fee] });
  if (/^0x0+$/.test(pool)) throw Error('There is no PRVC/WHYPE pool at that fee tier yet. Create it first, or pick the tier it trades on.');
  say('deploy-status', 'Deploying…');
  const hash = await mainWallet().deployContract({ abi: routerAbi, bytecode: routerBytecode, args: [FACTORY, WHYPE, prvc, fee] });
  const r = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (r.status !== 'success' || !r.contractAddress) throw Error('Deployment reverted.');
  localStorage.setItem('prvc:router', r.contractAddress);
  say('deploy-status', `Router deployed at ${r.contractAddress}. Set VITE_PRVC_ROUTER to it in Vercel and redeploy to publish it for everyone.`, true, hash);
}


// ------------------------------------------------------------------ live quote, picker, holdings
const QUOTER = '0x000000000000000000000000000000000000dEaD' as Address;
let quoteTimer = 0;
async function quote() {
  const el = $('buy-quote');
  if (!ROUTER) { el.textContent = ''; return; }
  try {
    const t = await token(val('buy-token'));
    const amount = parseEther(val('buy-amount') || '0');
    if (amount <= 0n) { el.textContent = ''; return; }
    const data = encodeFunctionData({ abi: routerAbi, functionName: 'buy', args: [t.address, t.fee, 1n, QUOTER, 0n] });
    const r = await client.call({ account: QUOTER, to: ROUTER, data, value: amount, stateOverride: [{ address: QUOTER, balance: amount + parseEther('1') }] });
    const out = decodeFunctionResult({ abi: routerAbi, functionName: 'buy', data: r.data! }) as bigint;
    const fee = (amount * 150n) / 10_000n;
    const listed = list.find((x) => x.address.toLowerCase() === t.address.toLowerCase());
    let impact = '';
    if (listed && listed.priceHype > 0) {
      const ideal = (Number(formatEther(amount - fee)) / listed.priceHype);
      const got = Number(out) / 10 ** t.decimals;
      const pct = Math.max(0, (1 - got / ideal) * 100);
      impact = ` · price impact ${pct < 0.01 ? '<0.01' : pct.toFixed(2)}%`;
    }
    el.textContent = `You get ≈ ${units(out, t.decimals)} ${t.symbol} in your fresh wallet · PRVC fee ${hype(fee)}${impact}`;
  } catch (e: any) { el.textContent = /No HYPE pool|token contract/.test(e?.message) ? e.message : 'No quote right now.'; }
}
const requote = () => { clearTimeout(quoteTimer); quoteTimer = window.setTimeout(() => void quote(), 500); };
for (const id of ['buy-token', 'buy-amount']) $(id).addEventListener('input', requote);

async function picker() {
  try {
    list = await loadTokens(client as any);
    const dl = $('token-list');
    dl.replaceChildren(...list.map((t) => { const o = document.createElement('option'); o.value = t.address; o.label = `${t.symbol} · ${t.depthHype.toFixed(0)} HYPE deep`; return o; }));
    const chips = $('token-chips');
    chips.replaceChildren(...list.slice(0, 8).map((t) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'chip'; b.textContent = t.symbol; b.title = `${t.name} · ${t.address}`;
      b.onclick = () => { ($('buy-token') as HTMLInputElement).value = t.address; requote(); };
      return b;
    }));
  } catch { /* the address field still works */ }
}

async function holdings() {
  const box = $('holdings');
  if (!fresh) { box.replaceChildren(); return; }
  const addrs = held().filter((a) => isAddress(a)) as Address[];
  if (!addrs.length) { box.textContent = 'Tokens you buy show up here.'; return; }
  const rows: HTMLElement[] = [];
  for (const a of addrs) {
    try {
      const t = await token(a);
      const bal = await client.readContract({ address: a, abi: erc20, functionName: 'balanceOf', args: [fresh.address] });
      if (bal === 0n) continue;
      const row = document.createElement('div'); row.className = 'hold';
      const b = document.createElement('button'); b.type = 'button'; b.className = 'chip'; b.textContent = 'Sell';
      b.onclick = () => { ($('sell-token') as HTMLInputElement).value = a; $('sell-token').scrollIntoView({ behavior: 'smooth', block: 'center' }); };
      const label = document.createElement('span'); label.textContent = `${units(bal, t.decimals)} ${t.symbol}`;
      row.append(label, b); rows.push(row);
    } catch {}
  }
  if (rows.length) box.replaceChildren(...rows); else box.textContent = 'Tokens you buy show up here.';
}

// ------------------------------------------------------------------ live state
async function refresh() {
  try {
    if (fresh) { $('fresh-bal').textContent = hype(await client.getBalance({ address: fresh.address })); void holdings(); }
    if (!ROUTER) { $('router-state').textContent = 'Router not deployed yet. Trading opens the moment it is.'; return; }
    $('router-state').innerHTML = `Router <a href="${EXPLORER}/address/${ROUTER}" target="_blank" rel="noopener">${ROUTER.slice(0, 6)}…${ROUTER.slice(-4)}</a> · Elysium`;
    const c = { address: ROUTER, abi: routerAbi } as const;
    const [v, p, fees, pending, burned] = await Promise.all([
      client.readContract({ ...c, functionName: 'vault' }), client.readContract({ ...c, functionName: 'prvc' }),
      client.readContract({ ...c, functionName: 'totalFees' }), client.readContract({ ...c, functionName: 'burnPending' }), client.readContract({ ...c, functionName: 'totalBurned' }),
    ]);
    vault = v as Address; prvcToken = p as Address;
    const [staked, paid] = await Promise.all([client.readContract({ address: vault, abi: vaultAbi, functionName: 'totalStaked' }), client.readContract({ address: vault, abi: vaultAbi, functionName: 'totalPaid' })]);
    for (const [id, v] of [['hero-fees', hype(fees as bigint)], ['hero-burned', units(burned as bigint, 18) + ' PRVC']] as const) { const el = document.getElementById(id); if (el) el.textContent = v; }
    $('s-fees').textContent = hype(fees as bigint); $('s-pending').textContent = hype(pending as bigint);
    $('s-burned').textContent = units(burned as bigint, 18) + ' PRVC'; $('s-staked').textContent = units(staked as bigint, 18) + ' PRVC'; $('s-paid').textContent = hype(paid as bigint);
    if (main) {
      const [mine, earned] = await Promise.all([client.readContract({ address: vault, abi: vaultAbi, functionName: 'staked', args: [main] }), client.readContract({ address: vault, abi: vaultAbi, functionName: 'earned', args: [main] })]);
      $('my-staked').textContent = units(mine as bigint, 18) + ' PRVC'; $('my-earned').textContent = hype(earned as bigint);
    }
  } catch { /* the next refresh will try again */ }
}

// ------------------------------------------------------------------ wiring
const on = (id: string, statusId: string, f: () => Promise<unknown>) => {
  const el = $(id) as HTMLButtonElement;
  el.addEventListener('click', async () => {
    el.disabled = true;
    try { await f(); } catch (e: any) { say(statusId, e?.shortMessage || e?.message || 'Something went wrong.', false); } finally { el.disabled = false; }
  });
};
on('connect', 'buy-status', connect);
on('fresh-create', 'fresh-status', createFresh);
on('fresh-unlock', 'fresh-status', unlockFresh);
on('fresh-export', 'fresh-status', async () => exportFresh());
on('fresh-rotate', 'fresh-status', async () => { if (!confirm('Make a new fresh wallet? The current one is kept in your backup so its funds stay recoverable.')) return; await createFresh(); say('fresh-status', 'New fresh wallet ready. Export the backup again: it now includes both.'); });
on('buy-go', 'buy-status', buy);
on('sell-go', 'sell-status', sell);
on('stake-go', 'stake-status', () => stake('stake'));
on('unstake-go', 'stake-status', () => stake('unstake'));
on('claim-go', 'stake-status', () => stake('claim'));
on('buyback-go', 'stats-status', buyback);
on('deploy-go', 'deploy-status', deploy);
($('fresh-import') as HTMLInputElement).addEventListener('change', (e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) importFresh(f).catch((err) => say('fresh-status', err.message, false)); });
if (location.hash === '#deploy') $('deploy').hidden = false;
addEventListener('hashchange', () => { if (location.hash === '#deploy') $('deploy').hidden = false; });
showFresh();
void refresh();
void picker();
setInterval(() => { if (!document.hidden) void refresh(); }, 15000);
