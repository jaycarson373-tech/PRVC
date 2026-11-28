export const assets = ['BTC','ETH','HYPE'] as const;
type Asset = typeof assets[number];
export type Draft = {asset: Asset; side: 'Long' | 'Short'; size: number; move: number};
export function validate(value: unknown): Draft {
  const d = value as Draft;
  if (!d || !assets.includes(d.asset) || !['Long','Short'].includes(d.side) ||
      !Number.isFinite(d.size) || d.size < .01 || d.size > 1e9 ||
      !Number.isFinite(d.move) || d.move < -99.99 || d.move > 1000) throw Error('Check the market, position size and price move.');
  return {asset:d.asset,side:d.side,size:d.size,move:d.move};
}
export function scenario(d: Draft, mark: number) {
  validate(d);
  if (!Number.isFinite(mark) || mark<=0) throw Error('Mark unavailable.');
  return {quantity:d.size/mark, target:mark*(1+d.move/100), pnl:d.size*d.move/100*(d.side==='Long'?1:-1)};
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
