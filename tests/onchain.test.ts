import assert from 'node:assert/strict';
import test from 'node:test';
import {minOutFor,burnedPercent,opensIn,amount} from '../src/onchain';
test('min-out comes from a real quote and a bounded tolerance, never a 1-wei placeholder',()=>{
  assert.equal(minOutFor(10_000n,100),9_900n);
  assert.equal(minOutFor(10n**18n,50),995n*10n**15n);
  assert.throws(()=>minOutFor(0n,100));          // no quote, no transaction
  assert.throws(()=>minOutFor(1n,100));          // would round to 0
  assert.throws(()=>minOutFor(10_000n,0));
  assert.throws(()=>minOutFor(10_000n,5000));    // >20% is refused
});
test('burn share, timing and amounts render sensibly',()=>{
  assert.equal(burnedPercent(25n,1000n),2.5);
  assert.equal(burnedPercent(1n,0n),0);
  assert.equal(opensIn(100n,100_000),'open now');
  assert.equal(opensIn(1_000n+600n,1_000_000),'in 10 min');
  assert.equal(opensIn(1_000n+7200n,1_000_000),'in 2 h');
  assert.equal(amount(0n),'0');
  assert.equal(amount(1_500_000n*10n**18n),'1.5M');
  assert.equal(amount(15n*10n**15n),'0.0150');
});
