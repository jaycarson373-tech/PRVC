import assert from 'node:assert/strict';
import test from 'node:test';
import {openDraft,scenario,seal,validate} from '../src/draft';
const draft=validate({asset:'HYPE',side:'Long',size:1000,move:-5});
test('gross price scenarios use signed direction and USD notional',()=>{
  {const s=scenario(draft,40);assert.deepEqual({quantity:s.quantity,target:s.target,pnl:s.pnl},{quantity:25,target:38,pnl:-50});}
  assert.equal(scenario({...draft,side:'Short'},40).pnl,50);
  assert.throws(()=>scenario(draft,0));assert.throws(()=>validate({...draft,size:-1}));
});
test('draft export round trip, unique ciphertext and tamper rejection',async()=>{
  const pass='example test passphrase';
  const file=await seal(draft,pass);
  assert.notEqual(await seal(draft,pass),file);
  assert.deepEqual(await openDraft(file,pass),draft);
  assert.ok(!file.includes('HYPE'));
  await assert.rejects(openDraft(file,'unrelated passphrase'));
  const box=JSON.parse(file);box.data=(box.data[0]==='A'?'B':'A')+box.data.slice(1);
  await assert.rejects(openDraft(JSON.stringify(box),pass));
  await assert.rejects(seal(draft,'short'));
});
