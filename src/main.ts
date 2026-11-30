import './style.css';
import { mountHead } from './head';

const host = document.getElementById('head');
if (host) {
  try {
    mountHead(host);
  } catch {
    // No WebGL: the hero still reads fine without the 3D head.
    host.classList.add('no-webgl');
  }
}
import './desk';
import './app';

// Contract address and X handle arrive at launch through build variables; hidden until set.
const mint=String(import.meta.env.VITE_PRVC_MINT||'').trim(), handle=String(import.meta.env.VITE_PRVC_X||'').trim().replace(/^@/,'');
const ca=document.getElementById('ca');
if(ca && /^(0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/.test(mint)){
  ca.hidden=false; ca.textContent='CA '+mint.slice(0,6)+'…'+mint.slice(-4); ca.title='Copy '+mint; ca.setAttribute('role','button'); ca.tabIndex=0;
  const copy=()=>navigator.clipboard?.writeText(mint).then(()=>{ca.textContent='Copied';setTimeout(()=>{ca.textContent='CA '+mint.slice(0,6)+'…'+mint.slice(-4);},1200);});
  ca.onclick=copy; ca.onkeydown=(e)=>{if(e.key==='Enter')copy();};
}
const x=document.getElementById('x') as HTMLAnchorElement|null;
if(x && /^[A-Za-z0-9_]{1,15}$/.test(handle)){ x.hidden=false; x.href='https://x.com/'+handle; }
