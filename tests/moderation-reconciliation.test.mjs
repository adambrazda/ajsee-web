import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {diagnoseModeration} from '../shared/moderation-reconciliation.js';
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const key='comments/pending/review/test/cs/20260721120000000-11111111-1111-4111-8111-111111111111';
const ck='moderation-claims/'+createHash('sha256').update(key).digest('hex');
const ak=key.replace('pending','approved'),rk=key.replace('pending','rejected');
function fixture(){
 const source={status:'pending',postType:'review',postId:'test',language:'cs',comment:'private',email:'private@example.com'};
 const dest={...source,status:'approved'};
 const c={version:1,operationId:'11111111-1111-4111-8111-111111111111',destinationOperationId:'22222222-2222-4222-8222-222222222222',destinationStatus:'approved',sourceEtag:'s',sourceHash:digest(source),destinationHash:digest(dest),claimedAt:'2026-07-21T12:00:00Z'};
 const map=new Map([[key,{etag:'s',data:source}],[ck,{etag:'c',data:c,metadata:{ajseeOperationId:c.operationId,ajseePayloadHash:digest(c),ajseeMetadataHash:digest({})}}],[ak,{etag:'a',data:dest,metadata:{type:'article-comment',status:'approved',postType:'review',postId:'test',language:'cs',ajseeOperationId:c.destinationOperationId,ajseePayloadHash:digest(dest),ajseeMetadataHash:digest({language:'cs',postId:'test',postType:'review',status:'approved',type:'article-comment'})}}]]);
 let reads=0;
 const store={async getWithMetadata(k,o){assert.deepEqual(o,{type:'json',consistency:'strong'});reads++;return structuredClone(map.get(k)??null)}};
 return {map,store,reads:()=>reads};
}
for(const [status,mutate] of [
 ['cleanup-pending',()=>{}],['completed',m=>m.delete(key)],['destination-missing',m=>m.delete(ak)],['records-missing',m=>{m.delete(key);m.delete(ak)}],['source-mismatch',m=>m.get(key).etag='changed'],['destination-mismatch',m=>m.get(ak).data.comment='corrupt'],['decision-conflict',m=>m.set(rk,m.get(ak))],['invalid-claim',m=>m.get(ck).data.sourceHash='bad'],['legacy-hold',m=>m.get(ck).data={destinationStatus:'approved'}],['no-claim',m=>m.delete(ck)]
]){
 test(status,async()=>{const f=fixture();mutate(f.map);assert.deepEqual(await diagnoseModeration(f.store,key),{status,canAutoRecover:false});assert.equal(f.reads(),8)});
}
test('invalid key performs no reads',async()=>{const f=fixture();assert.equal((await diagnoseModeration(f.store,'bad')).status,'invalid-key');assert.equal(f.reads(),0)});
test('outage fails closed',async()=>{assert.equal((await diagnoseModeration({getWithMetadata:async()=>{throw Error('offline')}},key)).status,'unavailable')});
test('changing observation is unstable',async()=>{const f=fixture();const read=f.store.getWithMetadata;f.store.getWithMetadata=async(k,o)=>{const v=await read(k,o);if(f.reads()>4&&k===key)v.etag='new';return v};assert.equal((await diagnoseModeration(f.store,key)).status,'unstable')});

test('corrupt claim metadata hash blocks diagnosis',async()=>{const f=fixture();f.map.get(ck).metadata.ajseeMetadataHash='bad';assert.equal((await diagnoseModeration(f.store,key)).status,'invalid-claim')});
test('unexpected destination metadata blocks diagnosis',async()=>{const f=fixture();f.map.get(ak).metadata.extra='bad';assert.equal((await diagnoseModeration(f.store,key)).status,'destination-mismatch')});
