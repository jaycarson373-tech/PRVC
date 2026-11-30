import assert from 'node:assert/strict';
import test from 'node:test';
import {feeSplit,scenario,validate,PRVC_FEE,TAKER} from '../src/draft';
test('1.5% fee, 100% back: half to holders, half to buyback and burn, nothing to the team',()=>{
  const s=feeSplit(100);
  assert.equal(s.fee,1.5);assert.equal(s.holders,0.75);assert.equal(s.burn,0.75);assert.equal(s.team,0);
  assert.throws(()=>feeSplit(-1));
});
test('leverage sets margin, liquidation and the fee base',()=>{
  const d=validate({asset:'BTC',side:'Long',size:1000,move:10,leverage:10});
  const s=scenario(d,100,50);
  assert.equal(s.margin,100);
  assert.ok(Math.abs(s.liquidation-91)<1e-9);                 // 100 × (1 − (1/10 − 1/100))
  assert.ok(Math.abs(s.prvcFee-100*PRVC_FEE)<1e-12);
  assert.ok(Math.abs(s.exchangeFees-1000*TAKER*2)<1e-12);
  assert.ok(Math.abs(s.net-(100-s.exchangeFees-s.prvcFee))<1e-9);
  const short=scenario({...d,side:'Short'},100,50);
  assert.ok(Math.abs(short.liquidation-109)<1e-9);
  assert.throws(()=>validate({...d,leverage:80}));
  assert.equal(validate({asset:'HYPE',side:'Long',size:5,move:1}).leverage,1); // older drafts still open
});
