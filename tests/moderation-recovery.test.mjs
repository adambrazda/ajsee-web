import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {recoverModeration} from '../shared/moderation-recovery.js';
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const key='comments/pending/review/test/cs/20260721120000000-11111111-1111-4111-8111-111111111111';
const ck='moderation-claims/'+createHash('sha256').update(key).digest('hex'),ak=key.replace('pending','approved');
function fixture(){
 const source={status:'pending',postType:'review',postId:'test',language:'cs',comment:'private',email:'private@example.com',moderatedAt:null,moderatedBy:null};
 const at='2026-07-21T12:00:00.000Z',dest={...source,status:'approved',moderatedAt:at,moderatedBy:'original'};
 const c={version:1,operationId:'11111111-1111-4111-8111-111111111111',destinationOperationId:'22222222-2222-4222-8222-222222222222',destinationStatus:'approved',sourceEtag:'s',sourceHash:digest(source),destinationHash:digest(dest),claimedAt:at};
 const map=new Map([[key,{etag:'s',data:source}],[ck,{etag:'c',data:c,metadata:{ajseeOperationId:c.operationId,ajseePayloadHash:digest(c),ajseeMetadataHash:digest({})}}]]);
 const store={async getWithMetadata(k,o){const v=structuredClone(map.get(k)??null);if(v&&o.type==='text')v.data=JSON.stringify(v.data);return v},async set(k,b,o){assert.equal(o.onlyIfNew,true);if(map.has(k))return {modified:false};map.set(k,{etag:'new-'+k,data:JSON.parse(b),metadata:o.metadata});return {modified:true,etag:'new-'+k}}};
 const proof=challenge=>({authorized:true,quiescent:true,challengeHash:digest(challenge),authorizationId:'auth',actor:'admin',evidenceId:'evidence',expiresAt:2000,originalModerator:'original'});
 const run=(override={})=>recoverModeration({store,key,authorization:'proof',verifyAuthorization:async(_,c)=>proof(c),now:()=>1000,...override});
 return {map,store,proof,run};
}
test('authorized recovery restores exact destination and retains source',async()=>{const f=fixture();assert.equal((await f.run()).status,'destination-restored');assert.ok(f.map.has(key));assert.ok(f.map.has(ak));assert.equal([...f.map.keys()].filter(k=>k.startsWith('moderation-recovery-authorizations/')).length,1);assert.equal((await f.run()).status,'blocked')});
test('invalid proof never writes',async()=>{for(const patch of [{authorized:false},{quiescent:false},{challengeHash:'bad'},{expiresAt:1000},{originalModerator:'wrong'}]){const f=fixture();assert.equal((await f.run({verifyAuthorization:async(_,c)=>({...f.proof(c),...patch})})).status,'denied');assert.equal(f.map.size,2)}});
test('missing verifier denies',async()=>{const f=fixture();assert.equal((await f.run({verifyAuthorization:null})).status,'denied');assert.equal(f.map.size,2)});
test('source change during authorization blocks recovery',async()=>{const f=fixture();assert.equal((await f.run({verifyAuthorization:async(_,c)=>{f.map.get(key).etag='changed';return f.proof(c)}})).status,'stale');assert.ok(!f.map.has(ak))});
test('authorization consumed even if destination write fails',async()=>{const f=fixture();const set=f.store.set;f.store.set=async(k,b,o)=>{if(k===ak)throw Error('offline');return set(k,b,o)};assert.equal((await f.run()).status,'uncertain');assert.equal((await f.run()).status,'denied');assert.ok(f.map.has(key));assert.ok(!f.map.has(ak))});
test('concurrent recovery consumes authorization once',async()=>{const f=fixture();const results=await Promise.all([f.run(),f.run()]);assert.equal(results.filter(r=>r.status==='destination-restored').length,1);assert.ok(f.map.has(key));assert.ok(f.map.has(ak))});

test('source changes after authorization reservation: no destination write',async()=>{const f=fixture();const set=f.store.set;f.store.set=async(k,b,o)=>{const r=await set(k,b,o);if(k.startsWith('moderation-recovery-authorizations/'))f.map.get(key).etag='changed';return r};assert.equal((await f.run()).status,'stale');assert.ok(f.map.has(key));assert.ok(!f.map.has(ak))});
test('expiry after authorization reservation blocks destination write',async()=>{const f=fixture();let time=1000;const set=f.store.set;f.store.set=async(k,b,o)=>{const r=await set(k,b,o);time=2000;return r};assert.equal((await f.run({now:()=>time})).status,'stale');assert.ok(!f.map.has(ak))});

test('audit readback mismatch or outage blocks destination without replay',async()=>{
 for(const fault of ['etag','operation','payload','metadataHash','extraMetadata','missingMetadata','body','missing','outage']){
  const f=fixture();
  const read=f.store.getWithMetadata;
  let reserved=false,destinationWrites=0;
  const set=f.store.set;
  f.store.set=async(k,b,o)=>{
   if(k===ak)destinationWrites++;
   const result=await set(k,b,o);
   if(k.startsWith('moderation-recovery-authorizations/'))reserved=true;
   return result;
  };
  f.store.getWithMetadata=async(k,o)=>{
   const v=await read(k,o);
   if(!reserved||!k.startsWith('moderation-recovery-authorizations/'))return v;
   assert.equal(o.consistency,'strong');
   if(fault==='outage')throw Error('offline');
   if(fault==='missing')return null;
   if(fault==='etag')v.etag='foreign';
   if(fault==='operation')v.metadata.ajseeOperationId='foreign';
   if(fault==='payload')v.metadata.ajseePayloadHash='foreign';
   if(fault==='metadataHash')v.metadata.ajseeMetadataHash='foreign';
   if(fault==='extraMetadata')v.metadata.extra=true;
   if(fault==='missingMetadata')delete v.metadata;
   if(fault==='body')v.data.actor='foreign';
   return v;
  };
  assert.equal((await f.run()).status,fault==='outage'?'unavailable':'uncertain',fault);
  assert.equal(destinationWrites,0,fault);
  assert.ok(f.map.has(key));
  assert.ok(!f.map.has(ak));
  f.store.getWithMetadata=read;
  assert.equal((await f.run()).status,'denied',fault);
  assert.equal(destinationWrites,0);
 }
});
test('lost audit acknowledgement recovers only verified own reservation',async()=>{
 const f=fixture(),set=f.store.set;
 f.store.set=async(k,b,o)=>{
  const result=await set(k,b,o);
  return k.startsWith('moderation-recovery-authorizations/')?{modified:false}:result;
 };
 assert.equal((await f.run()).status,'destination-restored');
 assert.ok(f.map.has(key));
 assert.ok(f.map.has(ak));
});
