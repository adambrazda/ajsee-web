import test from 'node:test';
import assert from 'node:assert/strict';
import {createDailyMemoryBudget,RSS_BUDGET} from './daily-memory-budget.mjs';
const heapLimitBytes=512*1024**2;
test('phase changes and bounded intervals invoke collection, while controls never do',()=>{
 let calls=0;
 const args={collect:()=>calls++,samplePeak:()=>RSS_BUDGET-1,heapLimitBytes};
 for(const mode of ['control','heap-only','phase-checkpoints']){
  const b=createDailyMemoryBudget({...args,mode});
  for(const [phase,processed] of [['baseline',1],['baseline',16],['baseline',33],['verify',1],['verify',32],['verify',33]])b.checkpoint({phase,processed});
  assert.equal(b.result().collections,mode==='phase-checkpoints'?4:0);
  assert.equal(b.result().acceptance,mode==='phase-checkpoints'?'pass':'diagnostic');
 }
 assert.equal(calls,4);
});
test('strict resident memory target is independent of the V8 heap cap',()=>{
 let peak=RSS_BUDGET;
 const b=createDailyMemoryBudget({mode:'phase-checkpoints',collect:()=>{},samplePeak:()=>peak,heapLimitBytes});
 assert.equal(b.result().withinBudget,false);assert.equal(b.result().acceptance,'fail');
 peak=RSS_BUDGET-1;assert.equal(b.result().acceptance,'pass');
 peak=NaN;assert.throws(()=>b.result(),/Invalid process peak/);
});
test('reject unknown modes and unavailable experimental collector',()=>{
 const args={samplePeak:()=>1,heapLimitBytes};
 assert.throws(()=>createDailyMemoryBudget({...args,mode:'unknown'}),/Unknown/);
 assert.throws(()=>createDailyMemoryBudget({...args,mode:'phase-checkpoints'}),/Explicit GC/);
});
