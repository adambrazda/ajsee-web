import test from 'node:test';
import assert from 'node:assert/strict';
import {translateV2Demand,readV2Demand} from '../shared/translations/catalog-v2-demand.js';
const sample={key:'a'.repeat(64),demandPilot:true,targetLanguage:'en',recipeVersion:'v1',record:{event:{partner:'smsticket'}},source:{partner:{},sourceLanguage:'cs',sourceText:'Original Czech event description'}};
const description='A sufficiently long translated event description.';
function fixture(mode){
 let row=null,writes=0,calls=0;
 const store={async getWithMetadata(key,opts){return row?{...row,data:opts.type==='text'?row.data:JSON.parse(row.data)}:null;},async set(key,body,opts){
  writes++;
  if(mode==='before'||(mode==='settle-before'&&writes===2))throw Error('offline');
  if(row?opts.onlyIfMatch!==row.etag:opts.onlyIfNew!==true)return {modified:false};
  row={data:body,etag:String(writes),metadata:opts.metadata};
  if(mode==='foreign'&&writes===1)row.metadata={ajseeOperationId:'foreign'};
  if(mode==='lost'||(mode==='settle-lost'&&writes===2))return {modified:false};
  if(mode==='missing')return {modified:true};
  return {modified:true,etag:row.etag};
 }};
 const run=()=>translateV2Demand({sample,store,translate:async()=>{calls++;return description;}});
 return {run,store,counts:()=>({writes,calls})};
}
test('V2 protected claim and settlement recover only confirmed own mutations',async()=>{
 for(const mode of ['normal','lost','missing','settle-lost']){
  const f=fixture(mode);assert.equal((await f.run()).status,'translated');assert.equal((await f.run()).status,'cached');assert.deepEqual(f.counts(),{writes:2,calls:1});
  assert.equal((await readV2Demand({sample,store:f.store})).description,description);
 }
});
test('V2 uncertain or foreign claims never authorize translation',async()=>{
 for(const mode of ['before','foreign']){
  const f=fixture(mode);await assert.rejects(f.run(),/claim/);assert.deepEqual(f.counts(),{writes:1,calls:0});
 }
});
test('V2 uncertain settlement retains blocked claim without repeat transport',async()=>{
 const f=fixture('settle-before');await assert.rejects(f.run(),/settlement uncertain/);assert.equal((await f.run()).status,'blocked');assert.deepEqual(f.counts(),{writes:2,calls:1});
});
test('V2 concurrent requests have one translation owner',async()=>{
 const f=fixture('normal');const results=await Promise.all([f.run(),f.run()]);assert.equal(results.filter(x=>x.status==='translated').length,1);assert.equal(f.counts().calls,1);
});

test('HOLD preserves complete and unresolved V2 records and denies cache misses',async(t)=>{
 const previous=process.env.AJSEE_PROTECTED_WRITE_MODE;
 t.after(()=>{if(previous===undefined)delete process.env.AJSEE_PROTECTED_WRITE_MODE;else process.env.AJSEE_PROTECTED_WRITE_MODE=previous;});
 process.env.AJSEE_PROTECTED_WRITE_MODE='active';
 const complete=fixture('normal'),pending=fixture('settle-before'),missing=fixture('normal');
 await complete.run();await assert.rejects(pending.run(),/settlement uncertain/);
 process.env.AJSEE_PROTECTED_WRITE_MODE='hold';
 assert.equal((await complete.run()).status,'cached');
 assert.equal((await readV2Demand({sample,store:complete.store})).description,description);
 assert.equal((await pending.run()).status,'blocked');
 await assert.rejects(missing.run(),/Protected writes held/);
 assert.deepEqual(complete.counts(),{writes:2,calls:1});
 assert.deepEqual(pending.counts(),{writes:2,calls:1});
 assert.deepEqual(missing.counts(),{writes:0,calls:0});
});

test('mode transition after claim or during transport preserves V2 claim without replay',async(t)=>{
 const previous=process.env.AJSEE_PROTECTED_WRITE_MODE;
 t.after(()=>{if(previous===undefined)delete process.env.AJSEE_PROTECTED_WRITE_MODE;else process.env.AJSEE_PROTECTED_WRITE_MODE=previous;});
 for(const stage of ['claim','transport']){
  process.env.AJSEE_PROTECTED_WRITE_MODE='active';
  const f=fixture('normal'),original=f.store.set.bind(f.store);
  let calls=0;
  f.store.set=async(...args)=>{const result=await original(...args);if(stage==='claim')process.env.AJSEE_PROTECTED_WRITE_MODE='hold';return result;};
  await assert.rejects(translateV2Demand({sample,store:f.store,translate:async()=>{calls++;process.env.AJSEE_PROTECTED_WRITE_MODE='hold';return description;}}),stage==='claim'?/Protected writes held/:/settlement uncertain/);
  assert.equal(calls,stage==='claim'?0:1);
  assert.equal(f.counts().writes,1);
  process.env.AJSEE_PROTECTED_WRITE_MODE='active';
  assert.equal((await f.run()).status,'blocked');
  assert.deepEqual(f.counts(),{writes:1,calls:0});
 }
});
