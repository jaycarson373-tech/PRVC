import {assets, validate, scenario, seal, openDraft} from './draft';
const node=(id:string)=>document.getElementById(id)!;
const input=(id:string)=>node(id) as HTMLInputElement;
const text=(id:string,value:string)=>{node(id).textContent=value;};
const read=()=>validate({asset:input('asset').value,side:input('side').value,size:input('size').valueAsNumber,move:input('move').valueAsNumber});
const usd=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2});
const quotes=new Map<string,number>();
let checked='';
function update(){
  text('symbol',input('asset').value+' / USD');
  const mark=quotes.get(input('asset').value);
  text('mark',mark?usd.format(mark):'—');
  for(const id of ['qty','exit','pnl']) text(id,'—');
  if(!mark){text('feed',checked || 'Market data unavailable. Refresh to retry.');return;}
  try{
    const d=read(),out=scenario(d,mark);
    text('qty',out.quantity.toLocaleString('en-US',{maximumSignificantDigits:7})+' '+d.asset);
    text('exit',usd.format(out.target));text('pnl',usd.format(out.pnl));text('feed',checked);
  }catch{ text('feed','Enter a valid size and price move.'); }
}
async function post(url:string,body:unknown){
  const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(8000)});
  if(!res.ok) throw Error('Service unavailable');
  return res.json();
}
async function loadBlock(){
  try {
    const reply=await post('https://rpc.montramarkets.xyz',[
      {jsonrpc:'2.0',id:1,method:'eth_chainId',params:[]},{jsonrpc:'2.0',id:2,method:'eth_blockNumber',params:[]}]);
    const chain=reply.find((x:{id:number})=>x.id===1)?.result, block=reply.find((x:{id:number})=>x.id===2)?.result;
    if(chain!=='0x1863d'||!/^0x[a-f0-9]+$/i.test(block)) throw Error();
    text('block','#'+BigInt(block).toLocaleString('en-US'));
  }catch{text('block','RPC unavailable');}
}
async function refresh(){
  const button=node('refresh') as HTMLButtonElement;button.disabled=true;
  quotes.clear();checked='Checking Hyperliquid…';update();
  void loadBlock();
  try {
    const [meta,contexts]=await post('https://api.hyperliquid.xyz/info',{type:'metaAndAssetCtxs'});
    for(const asset of assets){
      const i=meta.universe.findIndex((m:{name:string,isDelisted?:boolean})=>m.name===asset&&!m.isDelisted);
      const price=Number(contexts[i]?.markPx);
      if(Number.isFinite(price)&&price>0) quotes.set(asset,price);
    }
    checked='Hyperliquid snapshot · '+new Date().toLocaleTimeString();
  } catch {quotes.clear();checked='Market data unavailable. Refresh to retry.';}
  finally{button.disabled=false;update();if(!quotes.has(input('asset').value))text('feed','Market data unavailable. Refresh to retry.');}
}
for(const id of ['asset','side','size','move']) node(id).addEventListener('input',update);
node('refresh').onclick=refresh;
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
  for(const key of ['asset','side','size','move'] as const)input(key).value=String(d[key]);
  update();text('vault-status','Draft restored.');
});
void refresh();
