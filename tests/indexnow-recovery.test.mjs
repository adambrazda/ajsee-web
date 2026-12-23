import test from 'node:test';
import {createHash} from 'node:crypto';
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
import assert from 'node:assert/strict';
import {recoverIndexNow} from '../shared/indexnow-recovery.js';
import {batchDigest,manifestDigest} from '../shared/indexnow-reconciliation.js';
import {ORIGIN} from '../shared/indexnow.js';
const a=ORIGIN+'/events',h='a'.repeat(64),k='b'.repeat(64),now=300000;
function fixture(mode='normal'){
 const pages={[a]:h},manifest={version:1,pages:{[a]:k}};
 let entry={etag:'old',data:{pages,http:200,acceptedAt:new Date(1000).toISOString(),leaseUntil:200000,pendingSubmission:{version:1,operationId:'op',deployId:'deploy',at:new Date(80000).toISOString(),batchHash:batchDigest([a]),manifestHash:manifestDigest(manifest.pages),baselineHash:manifestDigest(pages),count:1}}};
 let writes=0;
 const store={async getWithMetadata(key,opts){assert.equal(key,'accepted');return {...structuredClone(entry),data:opts.type==='text'?JSON.stringify(entry.data):structuredClone(entry.data)};},async set(key,body,opts){writes++;assert.equal(key,'accepted');if(mode==='before')throw Error('offline');if(mode==='conflict'||opts.onlyIfMatch!==entry.etag)return {modified:false};entry={etag:'new',data:JSON.parse(body),metadata:opts.metadata};return mode==='lost'?{modified:false}:{modified:true,etag:'new'};}};
 const proof={authorized:true,actor:'admin',evidenceId:'evidence',authorizationId:'auth',expiresAt:now+1000,outcome:'not-submitted'};
 const args={store,manifest,expectedEtag:'old',authorization:'signed-test',now:()=>now,verifyAuthorization:async(auth,c)=>{assert.equal(auth,'signed-test');assert.equal(c.operationId,'op');assert.equal(c.etag,'old');assert.equal(c.batchHash,batchDigest([a]));return {challengeHash:digest(c),...proof};}};
 return {args,proof,entry:()=>entry,writes:()=>writes};
}
test('verified non-submission preserves baseline and records authorization',async()=>{
 const f=fixture();assert.deepEqual(await recoverIndexNow(f.args),{status:'resolved',outcome:'not-submitted'});
 assert.equal(f.entry().data.pages[a],h);assert.equal(f.entry().data.pendingSubmission,undefined);assert.equal(f.entry().data.lastRecovery.authorizationId,'auth');
 assert.equal((await recoverIndexNow(f.args)).status,'stale');assert.equal(f.writes(),1);
});
test('verified acceptance records only matching manifest and actual HTTP evidence',async()=>{
 for(const http of [200,202]){
  const f=fixture();Object.assign(f.proof,{outcome:'accepted',http,acceptedAt:150000});
  assert.equal((await recoverIndexNow(f.args)).status,'resolved');assert.equal(f.entry().data.pages[a],k);assert.equal(f.entry().data.http,http);assert.equal(f.entry().data.verification,http===200?'confirmed':'pending');
 }
});
test('unknown outcome, expired or missing authorization and invalid acceptance are denied',async()=>{
 for(const patch of [{outcome:'unknown'},{expiresAt:now},{authorized:false},{outcome:'accepted',http:500,acceptedAt:150000},{outcome:'accepted',http:200,acceptedAt:1}]){
  const f=fixture();Object.assign(f.proof,patch);assert.equal((await recoverIndexNow(f.args)).status,'denied');assert.equal(f.writes(),0);
 }
 const f=fixture();delete f.args.verifyAuthorization;assert.equal((await recoverIndexNow(f.args)).status,'denied');assert.equal(f.writes(),0);
});
test('active lease, grace period, legacy hold and mismatched manifest block recovery',async()=>{
 for(const change of [f=>f.entry().data.leaseUntil=now+1,f=>f.entry().data.leaseUntil=now-1,f=>f.entry().data.pendingSubmission={operationId:'op',at:new Date(80000).toISOString()},f=>f.args.manifest.pages[a]=h]){
  const f=fixture();change(f);assert.equal((await recoverIndexNow(f.args)).status,'blocked');assert.equal(f.writes(),0);
 }
});
test('CAS conflict and outage retain hold; lost acknowledgement recovers own mutation',async()=>{
 for(const mode of ['conflict','before','lost']){
  const f=fixture(mode);assert.equal((await recoverIndexNow(f.args)).status,mode==='lost'?'resolved':'uncertain');assert.equal(f.writes(),1);assert.equal(Boolean(f.entry().data.pendingSubmission),mode!=='lost');
 }
});
test('concurrent authorized recoveries cannot both commit',async()=>{
 const f=fixture();const results=await Promise.all([recoverIndexNow(f.args),recoverIndexNow(f.args)]);
 assert.equal(results.filter(r=>r.status==='resolved').length,1);
});

test('authorization replay across operations is blocked by retained history',async()=>{
 const f=fixture();f.entry().data.recoveryHistory=[{authorizationId:'auth'}];
 assert.equal((await recoverIndexNow(f.args)).status,'denied');assert.equal(f.writes(),0);
});
test('recovery history is appended, not replaced',async()=>{
 const f=fixture();f.entry().data.recoveryHistory=[{authorizationId:'previous'}];
 assert.equal((await recoverIndexNow(f.args)).status,'resolved');
 assert.deepEqual(f.entry().data.recoveryHistory.map(x=>x.authorizationId),['previous','auth']);
});
test('invalid lease duration cannot authorize recovery',async()=>{
 const f=fixture();f.entry().data.leaseUntil=0;
 assert.equal((await recoverIndexNow(f.args)).status,'blocked');assert.equal(f.writes(),0);
});

test('missing or foreign challenge hash denies recovery before any write',async()=>{
 for(const field of ['etag','operationId','deployId','batchHash','manifestHash','baselineHash','count',null]){
  const f=fixture();
  const original=f.args.verifyAuthorization;
  f.args.verifyAuthorization=async(auth,c)=>{
   const proof=await original(auth,c);
   if(field===null) delete proof.challengeHash;
   else proof.challengeHash=digest({...c,[field]:field==='count'?c.count+1:'foreign'});
   return proof;
  };
  assert.equal((await recoverIndexNow(f.args)).status,'denied');
  assert.equal(f.writes(),0);
  assert.ok(f.entry().data.pendingSubmission);
 }
});

test('final recovery readback rejects corruption, foreign state and outage without retry',async()=>{
 for(const fault of ['etag','operation','payload','metadataHash','extraMetadata','missingMetadata','body','history','missing','outage']){
  const f=fixture(),read=f.args.store.getWithMetadata;
  f.args.store.getWithMetadata=async(key,opts)=>{
   const v=await read(key,opts);
   if(!f.writes())return v;
   assert.equal(opts.consistency,'strong');
   assert.equal(opts.type,'text');
   if(fault==='outage')throw Error('offline');
   if(fault==='missing')return null;
   if(fault==='etag')v.etag='foreign';
   if(fault==='operation')v.metadata.ajseeOperationId='foreign';
   if(fault==='payload')v.metadata.ajseePayloadHash='foreign';
   if(fault==='metadataHash')v.metadata.ajseeMetadataHash='foreign';
   if(fault==='extraMetadata')v.metadata.extra=true;
   if(fault==='missingMetadata')delete v.metadata;
   if(fault==='body')v.data=JSON.stringify({...JSON.parse(v.data),leaseUntil:1});
   if(fault==='history')v.data=JSON.stringify({...JSON.parse(v.data),recoveryHistory:[]});
   return v;
  };
  assert.equal((await recoverIndexNow(f.args)).status,'uncertain',fault);
  assert.equal(f.writes(),1,fault);
  f.args.store.getWithMetadata=read;
  assert.equal((await recoverIndexNow(f.args)).status,'stale',fault);
  assert.equal(f.writes(),1);
  assert.equal(f.entry().data.lastRecovery.authorizationId,'auth');
 }
});
test('lost acknowledgement requires a second independent readback',async()=>{
 const f=fixture('lost'),read=f.args.store.getWithMetadata;
 let reads=0;
 f.args.store.getWithMetadata=async(key,opts)=>{
  const v=await read(key,opts);
  if(f.writes()&&++reads===2)throw Error('offline');
  return v;
 };
 assert.equal((await recoverIndexNow(f.args)).status,'uncertain');
 assert.equal(reads,2);
 assert.equal(f.writes(),1);
});

test('retention ceiling preserves every consumed authorization and blocks further recovery',async()=>{
 const f=fixture();
 f.entry().data.recoveryHistory=Array.from({length:999},(_,i)=>({authorizationId:'old-'+i}));
 assert.equal((await recoverIndexNow(f.args)).status,'resolved');
 assert.equal(f.entry().data.recoveryHistory.length,1000);
 assert.equal(f.entry().data.recoveryHistory[0].authorizationId,'old-0');
 const g=fixture();
 g.entry().data.recoveryHistory=structuredClone(f.entry().data.recoveryHistory);
 g.entry().data.lastRecovery=structuredClone(f.entry().data.lastRecovery);
 g.proof.authorizationId='fresh';
 assert.equal((await recoverIndexNow(g.args)).status,'blocked');
 assert.equal(g.writes(),0);
 assert.equal(g.entry().data.recoveryHistory.length,1000);
});
test('malformed or inconsistent history cannot discard consumed authorizations',async()=>{
 for(const patch of [{recoveryHistory:null},{recoveryHistory:[] ,lastRecovery:{authorizationId:'auth'}},{recoveryHistory:[{authorizationId:'old'},{authorizationId:'old'}]},{recoveryHistory:[{authorizationId:'old'}],lastRecovery:{authorizationId:'auth'}},{lastRecovery:null}]){
  const f=fixture();Object.assign(f.entry().data,patch);
  assert.equal((await recoverIndexNow(f.args)).status,'blocked');
  assert.equal(f.writes(),0);
 }
});
test('legacy lastRecovery remains replay protected and migrates without loss',async()=>{
 const f=fixture();f.entry().data.lastRecovery={authorizationId:'auth'};
 assert.equal((await recoverIndexNow(f.args)).status,'denied');
 assert.equal(f.writes(),0);
 f.proof.authorizationId='fresh';
 assert.equal((await recoverIndexNow(f.args)).status,'resolved');
 assert.deepEqual(f.entry().data.recoveryHistory.map(x=>x.authorizationId),['auth','fresh']);
});
