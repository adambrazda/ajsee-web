import test from 'node:test';
import assert from 'node:assert/strict';
import {newFreeQuotaLedger,createFreeQuotaReservation,FREE_DAILY_CHARACTERS} from '../shared/translations/free-quota.js';
import {createFreeQuotaStore,FREE_QUOTA_STORE,FREE_QUOTA_KEY} from '../shared/translations/free-quota-store.js';
import {createAzureF0Translator} from '../shared/translations/azure-f0.js';
const subscriptionId='12345678-1234-1234-1234-123456789abc';
const base=new Date('2026-12-15T12:00:00Z');
const seed=(initialCharacters=0,now=base)=>newFreeQuotaLedger({subscriptionId,initialCharacters,now});
function memory(initial){
 let data=initial,revision=0;
 return {
  async read(){return data?{data:structuredClone(data),etag:String(revision)}:null;},
  async compareAndSet(previous,next){
   if(previous.etag!==String(revision))return false;
   data=structuredClone(next);revision++;return true;
  }
 };
}
const reserve=(store,clock=()=>base,id=subscriptionId)=>createFreeQuotaReservation({subscriptionId:id,store,clock});
test('daily ceiling is shared atomically across competing instances',async()=>{
 const store=memory(seed(FREE_DAILY_CHARACTERS-2000));
 const results=await Promise.all([reserve(store)({characters:2000}),reserve(store)({characters:2000})]);
 assert.deepEqual(results.sort(),[false,true]);
 assert.equal((await store.read()).data.days[0].characters,40000);
 assert.equal(await reserve(store)({characters:1}),false);
});
test('UTC day rollover preserves prior usage and month boundary retains rolling history',async()=>{
 const first=new Date('2026-12-31T23:59:59Z'),next=new Date('2027-01-01T00:00:01Z');
 const store=memory(seed(40000,first));
 assert.equal(await reserve(store,()=>next)({characters:2000}),true);
 assert.deepEqual((await store.read()).data.days.map(x=>x.characters),[40000,2000]);
 assert.equal(await reserve(store,()=>first)({characters:1}),false);
 const later=new Date('2027-02-04T00:00:00Z');
 assert.equal(await reserve(store,()=>later)({characters:1}),true);
 assert.equal((await store.read()).data.days.length,1);
});
test('missing, corrupt, foreign or inaccessible ledger never initializes or permits transport',async()=>{
 for(const data of [null,{...seed(),version:2},{...seed(),lastDay:999999},{...seed(),subscriptionId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'},{...seed(),days:[{day:0,characters:99999}]}]){
  assert.equal(await reserve(memory(data))({characters:1}),false);
 }
 const failed={read:async()=>{throw Error('offline');},compareAndSet:()=>assert.fail('write')};
 assert.equal(await reserve(failed)({characters:1}),false);
 for(const characters of [0,-1,1.5,20001,NaN,'1'])assert.equal(await reserve(memory(seed()))({characters}),false);
});
test('ambiguous writes fail closed without retry; confirmed contention is bounded',async()=>{
 let writes=0;
 const prior={data:seed(),etag:'a'};
 const unknown={read:async()=>prior,compareAndSet:async()=>{writes++;throw Error('timeout');}};
 assert.equal(await reserve(unknown)({characters:1}),false);assert.equal(writes,1);
 const contention={read:async()=>prior,compareAndSet:async()=>{writes++;return false;}};
 assert.equal(await reserve(contention)({characters:1}),false);assert.equal(writes,6);
});
test('strong site-wide storage uses existing ETag only; no automatic create',async()=>{
 let writes=0;
 const backend={getWithMetadata:async(key,options)=>{assert.equal(key,FREE_QUOTA_KEY);assert.deepEqual(options,{type:'json'});return {data:seed(),etag:'e'};},
 set:async(key,body,options)=>{writes++;assert.equal(key,FREE_QUOTA_KEY);assert.equal(options.onlyIfMatch,'e');assert.ok(options.metadata.ajseeOperationId);assert.equal(JSON.parse(body).days[0].characters,1);return {modified:true,etag:'next'};}};
 const store=createFreeQuotaStore({getStoreFn:options=>{assert.deepEqual(options,{name:FREE_QUOTA_STORE,consistency:'strong'});return backend;}});
 assert.equal(await reserve(store)({characters:1}),true);
 await assert.rejects(store.compareAndSet(null,seed()),/Missing/);assert.equal(writes,1);
});
test('F0 adapter consumes reservation even if translator returns an error; exhausted ledger prevents another request',async()=>{
 const sourceText='Přijďte na výjimečný koncert.';
 const store=memory(seed(40000-sourceText.length));let calls=0;
 const t=createAzureF0Translator({verifyFreeResource:async()=>({sku:'F0',kind:'TextTranslation',key:'synthetic',region:'northeurope'}),reserveFreeCharacters:reserve(store),fetchImpl:async()=>{calls++;return new Response('{}',{status:503});}});
 const job={sourceLanguage:'cs',targetLanguage:'en',sourceText};
 await assert.rejects(t.translate(job),/F0 translation unavailable/);
 await assert.rejects(t.translate(job),/Free quota unavailable/);
 assert.equal(calls,1);assert.equal((await store.read()).data.days[0].characters,40000);
});

test('long complete reservation shares the existing daily ceiling without resetting ledger',async()=>{
 const store=memory(seed(1049));
 assert.equal(await reserve(store)({characters:20000}),true);
 assert.equal(await reserve(store)({characters:20000}),false);
 assert.equal((await store.read()).data.days[0].characters,21049);
});

 test('protected quota adapter denies uncertain writes without retry and never initializes a ledger',async()=>{
 for(const scenario of ['normal','lost','missing-tag','before','conflict','readback-failure','missing-ledger','invalid-tag','overwritten','concurrent']){
  let row=scenario==='missing-ledger'?null:{data:JSON.stringify(seed(38000)),etag:scenario==='invalid-tag'?' ':'old'},writes=0,transports=0;
  const backend={async getWithMetadata(_key,opts){if(opts.type==='text'&&scenario==='readback-failure')throw Error('offline');return row?{...row,data:opts.type==='text'?row.data:JSON.parse(row.data)}:null;},async set(_key,body,opts){writes++;if(scenario==='before')throw Error('offline');if(scenario==='conflict'||opts.onlyIfMatch!==row?.etag)return {modified:false};row={data:body,metadata:opts.metadata,etag:'new'};if(scenario==='overwritten')row.metadata={};return ['lost','overwritten','readback-failure'].includes(scenario)?{modified:false}:scenario==='missing-tag'?{modified:true,etag:''}:{modified:true,etag:'new'};}};
  const store=createFreeQuotaStore({getStoreFn:()=>backend});
  const admit=async()=>{if(await reserve(store)({characters:2000})){transports++;return true;}return false;};
  if(scenario==='concurrent')assert.deepEqual((await Promise.all([admit(),admit()])).sort(),[false,true]);else await admit();
  assert.equal(transports,['normal','lost','missing-tag','concurrent'].includes(scenario)?1:0,scenario);
  assert.equal(writes,['missing-ledger','invalid-tag'].includes(scenario)?0:scenario==='concurrent'?2:1,scenario);
  if(['normal','lost','missing-tag','overwritten','readback-failure','concurrent'].includes(scenario))assert.equal(JSON.parse(row.data).days[0].characters,40000);
 }
});

test('partial or corrupted protected quota metadata blocks admission',async()=>{
 for(const metadata of [{ajseeOperationId:'x'},{ajseeOperationId:'x',ajseePayloadHash:'bad',ajseeMetadataHash:'bad'}]){
  const store=createFreeQuotaStore({getStoreFn:()=>({getWithMetadata:async()=>({data:seed(),etag:'old',metadata}),set:async()=>assert.fail('write')})});
  assert.equal(await reserve(store)({characters:1}),false);
 }
});
