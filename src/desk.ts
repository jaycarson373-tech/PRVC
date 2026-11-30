import {assets, validate, scenario, seal, openDraft, feeSplit} from './draft';
const node=(id:string)=>document.getElementById(id)!;
const input=(id:string)=>node(id) as HTMLInputElement;
const text=(id:string,value:string)=>{node(id).textContent=value;};
const read=()=>validate({asset:input('asset').value,side:input('side').value,size:input('size').valueAsNumber,move:input('move').valueAsNumber,leverage:input('lev').valueAsNumber});
const usd=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2});
const compact=new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:1});
const price=(v:number)=>v>=1000?usd.format(v):'$'+v.toPrecision(v>=1?6:4);
type Market={mark:number;maxLeverage:number;funding:number;volume:number;oi:number};
const markets=new Map<string,Market>();
let checked='';
const RPC=(import.meta.env.VITE_ELYSIUM_RPC as string|undefined)||'https://rpc.elysium.kinetiq.xyz';

function update(){
  const asset=input('asset').value, m=markets.get(asset);
  text('symbol',asset+'-PERP');
  const lev=input('lev');
  if(m){lev.max=String(m.maxLeverage); if(lev.valueAsNumber>m.maxLeverage) lev.value=String(m.maxLeverage);}
  text('lev-out',lev.value+'×');
  text('mark',m?price(m.mark):'—');
  text('funding',m?(m.funding*100).toFixed(4)+'%/h':'—');
  text('mkt-vol',m?'$'+compact.format(m.volume):'—');
  text('mkt-oi',m?'$'+compact.format(m.oi*m.mark):'—');
  for(const id of ['qty','exit','pnl','margin','liq','fees','prvc-fee','net']) text(id,'—');
  node('pnl').className=node('net').className='';
  if(!m){text('feed',checked || 'Market data unavailable. Refresh to retry.');return;}
  try{
    const d=read(),out=scenario(d,m.mark,m.maxLeverage);
    text('qty',out.quantity.toLocaleString('en-US',{maximumSignificantDigits:7})+' '+d.asset);
    text('exit',price(out.target));text('pnl',usd.format(out.pnl));
    text('margin',usd.format(out.margin));text('liq',out.liquidation>0?price(out.liquidation):'none at 1×');
    text('fees',usd.format(out.exchangeFees));text('prvc-fee',usd.format(out.prvcFee));
    text('net',usd.format(out.net)+' · '+out.roe.toFixed(1)+'% on margin');
    node('pnl').className=out.pnl>=0?'up':'down';node('net').className=out.net>=0?'up':'down';
    const hit=d.side==='Long'?out.target<=out.liquidation:out.target>=out.liquidation&&out.liquidation>0;
    text('feed',hit?'This move liquidates the position before it gets there.':checked);
  }catch(e){ text('feed',e instanceof Error?e.message:'Enter a valid size and price move.'); }
}
async function post(url:string,body:unknown){
  const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(8000)});
  if(!res.ok) throw Error('Service unavailable');
  return res.json();
}
async function loadBlock(){
  try {
    const reply=await post(RPC,[{jsonrpc:'2.0',id:1,method:'eth_chainId',params:[]},{jsonrpc:'2.0',id:2,method:'eth_blockNumber',params:[]}]);
    const chain=reply.find((x:{id:number})=>x.id===1)?.result, block=reply.find((x:{id:number})=>x.id===2)?.result;
    if(chain!=='0x1863d'||!/^0x[a-f0-9]+$/i.test(block)) throw Error();
    text('block','#'+BigInt(block).toLocaleString('en-US'));
  }catch{text('block','RPC unavailable');}
}
async function refresh(){
  const button=node('refresh') as HTMLButtonElement;button.disabled=true;
  checked='Checking Hyperliquid…';update();
  void loadBlock();
  try {
    const [meta,ctx]=await post('https://api.hyperliquid.xyz/info',{type:'metaAndAssetCtxs'});
    const fresh=new Map<string,Market>();
    meta.universe.forEach((u:{name:string;maxLeverage:number;isDelisted?:boolean},i:number)=>{
      const c=ctx[i]; const mark=Number(c?.markPx);
      if(u.isDelisted||!/^[A-Z0-9]{1,12}$/.test(u.name)||!(mark>0)) return;
      fresh.set(u.name,{mark,maxLeverage:Math.max(1,Math.min(50,Number(u.maxLeverage)||1)),funding:Number(c.funding)||0,volume:Number(c.dayNtlVlm)||0,oi:Number(c.openInterest)||0});
    });
    if(!fresh.size) throw Error();
    markets.clear(); for(const [k,v] of fresh) markets.set(k,v);
    const sel=input('asset') as unknown as HTMLSelectElement, keep=sel.value||'BTC';
    const top=[...markets.entries()].sort((a,b)=>b[1].volume-a[1].volume).slice(0,60).map(([k])=>k);
    for(const a of assets) if(!top.includes(a)&&markets.has(a)) top.unshift(a);
    sel.replaceChildren(...top.map((k)=>new Option(k,k,false,k===keep)));
    checked='Hyperliquid snapshot · '+new Date().toLocaleTimeString()+' · '+markets.size+' markets';
  } catch {checked=markets.size?'Refresh failed; showing the previous snapshot.':'Market data unavailable. Refresh to retry.';}
  finally{button.disabled=false;update();}
}
for(const id of ['asset','side','size','move','lev']) node(id).addEventListener('input',update);
node('refresh').onclick=refresh;
setInterval(()=>{ if(!document.hidden) void refresh(); },30000);

async function fileAction(action:()=>Promise<void>){
  const save=node('save') as HTMLButtonElement,restore=input('restore');
  save.disabled=restore.disabled=true;
  try{await action();input('pass').value='';}catch(error){text('vault-status',error instanceof Error?error.message:'Draft action failed.');}
  finally{save.disabled=restore.disabled=false;restore.value='';}
}
node('save').onclick=()=>fileAction(async()=>{
  const data=await seal(read(),input('pass').value);
  const url=URL.createObjectURL(new Blob([data],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='elysium.prvc';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),10000);text('vault-status','Encrypted draft exported.');
});
input('restore').onchange=()=>fileAction(async()=>{
  const file=input('restore').files?.[0];if(!file)return;
  if(file.size>8192)throw Error('File is too large.');
  const d=await openDraft(await file.text(),input('pass').value);
  const sel=input('asset') as unknown as HTMLSelectElement;
  if(![...sel.options].some((o)=>o.value===d.asset)) sel.add(new Option(d.asset,d.asset));
  for(const key of ['asset','side','size','move'] as const)input(key).value=String(d[key]);
  input('lev').value=String(d.leverage);
  update();text('vault-status','Draft restored.');
});

// Fee calculator
const hype=(v:number)=>v.toLocaleString('en-US',{maximumFractionDigits:v<1?4:2})+' HYPE';
function fees(){
  try{const s=feeSplit(input('route').valueAsNumber||0);text('f-fee',hype(s.fee));text('f-holders',hype(s.holders));text('f-burn',hype(s.burn));}
  catch{for(const id of ['f-fee','f-holders','f-burn']) text(id,'—');}
}
input('route').addEventListener('input',fees);fees();
void refresh();
