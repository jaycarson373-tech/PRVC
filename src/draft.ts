// Position drafts: validation, scenario maths and passphrase encryption. Pure and testable.
export const assets = ['BTC','ETH','HYPE'] as const; // always offered; the live list adds every Hyperliquid perp
export type Draft = {asset: string; side: 'Long' | 'Short'; size: number; move: number; leverage: number};

/** Hyperliquid taker fee per side (base tier). */
export const TAKER = 0.00045;
/** PRVC routing fee: 1.5% of the HYPE you route (for perps, the margin you deposit). */
export const PRVC_FEE = 0.015;

export function validate(value: unknown): Draft {
  const d = value as Draft;
  const leverage = d?.leverage === undefined ? 1 : d.leverage;
  if (!d || typeof d.asset !== 'string' || !/^[A-Z0-9]{1,12}$/.test(d.asset) || !['Long','Short'].includes(d.side) ||
      !Number.isFinite(d.size) || d.size < .01 || d.size > 1e9 ||
      !Number.isFinite(d.move) || d.move < -99.99 || d.move > 1000 ||
      !Number.isFinite(leverage) || leverage < 1 || leverage > 50) throw Error('Check the market, position size, leverage and price move.');
  return {asset:d.asset,side:d.side,size:d.size,move:d.move,leverage};
}

/**
 * Gross scenario plus a fees-in view. `maxLeverage` sets the maintenance margin (half the initial
 * margin at max leverage, as on Hyperliquid). Liquidation is an isolated-margin estimate.
 */
export function scenario(d: Draft, mark: number, maxLeverage = 50) {
  validate(d);
  if (!Number.isFinite(mark) || mark<=0) throw Error('Mark unavailable.');
  const dir = d.side==='Long'?1:-1;
  const pnl = d.size*d.move/100*dir;
  const margin = d.size/d.leverage;
  const mmr = 1/(2*Math.max(1,maxLeverage));
  const buffer = Math.max(0, 1/d.leverage - mmr);
  const liquidation = d.leverage<=1 && dir===1 ? 0 : mark*(1-dir*buffer);
  const exchangeFees = d.size*TAKER*2;          // open + close
  const prvcFee = margin*PRVC_FEE;               // on the margin routed through PRVC
  return {quantity:d.size/mark, target:mark*(1+d.move/100), pnl, margin, liquidation, exchangeFees, prvcFee, net:pnl-exchangeFees-prvcFee, roe:(pnl-exchangeFees-prvcFee)/margin*100};
}

const format = 'prvc-elysium-draft-v1';
function encode(data: Uint8Array){return btoa(String.fromCharCode(...data));}
function decode(text: string, max: number){
  if(typeof text!=='string'||text.length>max*2) throw Error('Invalid draft file.');
  const bytes=Uint8Array.from(atob(text),ch=>ch.charCodeAt(0));
  if(bytes.length>max) throw Error('Invalid draft file.');
  return bytes;
}
async function derive(pass: string,salt: Uint8Array){
  if(pass.length<12 || pass.length>256) throw Error('Use a passphrase between 12 and 256 characters.');
  const material=await crypto.subtle.importKey('raw',new TextEncoder().encode(pass),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export async function seal(d: Draft, pass: string){
  const content=JSON.stringify(validate(d));
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
  const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv},await derive(pass,salt),new TextEncoder().encode(content));
  return JSON.stringify({format,salt:encode(salt),iv:encode(iv),data:encode(new Uint8Array(ciphertext))});
}
export async function openDraft(file: string,pass: string){
  if(file.length>8192) throw Error('File is too large.');
  const box=JSON.parse(file);
  if(box?.format!==format) throw Error('Choose a PRVC draft file.');
  const salt=decode(box.salt,16),iv=decode(box.iv,12),data=decode(box.data,2048);
  if(salt.length!==16||iv.length!==12) throw Error('Invalid draft file.');
  const key=await derive(pass,salt);
  try {
    const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv},key,data);
    return validate(JSON.parse(new TextDecoder().decode(plain)));
  } catch {throw Error('Unable to unlock this draft. Check the passphrase and file.');}
}

/** Where a PRVC fee goes: 100% back, split between PRVC holders and buyback-and-burn. */
export function feeSplit(routedHype: number, holdersShare = 0.5) {
  if (!Number.isFinite(routedHype) || routedHype < 0) throw Error('Enter an amount of HYPE.');
  const fee = routedHype*PRVC_FEE;
  const holders = fee*holdersShare;
  return {fee, holders, burn: fee-holders, team: 0};
}

/** Generic passphrase box (same PBKDF2 + AES-GCM as drafts), used for the fresh-wallet key. */
export async function sealText(plain: string, pass: string, kind: string) {
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
  const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv},await derive(pass,salt),new TextEncoder().encode(plain));
  return JSON.stringify({format:kind,salt:encode(salt),iv:encode(iv),data:encode(new Uint8Array(ciphertext))});
}
export async function openText(file: string, pass: string, kind: string) {
  const box=JSON.parse(file);
  if(box?.format!==kind) throw Error('This is not a PRVC wallet file.');
  const salt=decode(box.salt,16),iv=decode(box.iv,12),data=decode(box.data,2048);
  try { return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv},await derive(pass,salt),data)); }
  catch { throw Error('Wrong passphrase.'); }
}
