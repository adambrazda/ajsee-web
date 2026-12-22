import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnoseIndexNow,readIndexNowDiagnostic,batchDigest,manifestDigest } from '../shared/indexnow-reconciliation.js';
import { ORIGIN } from '../shared/indexnow.js';
const a=ORIGIN+'/events', b=ORIGIN+'/blog', h='a'.repeat(64), k='b'.repeat(64);
const now=200000, pages={[a]:h}, manifest={version:1,pages:{[b]:k,[a]:k}};
const entry=()=>({etag:'prior',data:{pages, http:200,acceptedAt:new Date(1000).toISOString(),leaseUntil:now+1,pendingSubmission:{version:1,operationId:'op-1',deployId:'deploy-1',at:new Date(100000).toISOString(),batchHash:batchDigest([a,b].sort()),manifestHash:manifestDigest(manifest.pages),baselineHash:manifestDigest(pages),count:2}}});
test('diagnostic distinguishes active and expired hold without authorizing release',()=>{
 const e=entry(), before=structuredClone(e);
 const active=diagnoseIndexNow(e,{now,manifest});
 assert.equal(active.status,'active-hold');assert.equal(active.manifestMatch,'match');assert.equal(active.baselineMatches,true);assert.equal(active.ageMs,100000);assert.equal(active.accepted.count,1);
 const expired=diagnoseIndexNow(e,{now:now+1,manifest});
 assert.equal(expired.status,'unresolved-hold');assert.equal(expired.canAutoRelease,false);
 assert.deepEqual(e,before);assert.ok(!JSON.stringify(expired).includes(a));assert.ok(!JSON.stringify(expired).includes('prior'));
});
test('manifest comparison is deterministic and detects mismatch or invalid evidence',()=>{
 const e=entry();
 for(const [m,status] of [[{version:1,pages:{[a]:k,[b]:k}},'match'],[{version:1,pages},'mismatch'],[{version:2,pages},'invalid'],[null,'unavailable']]){
  assert.equal(diagnoseIndexNow(e,{now,manifest:m}).manifestMatch,status);
 }
 e.data.pendingSubmission.count=3;
 assert.equal(diagnoseIndexNow(e,{now,manifest}).manifestMatch,'mismatch');
 e.data.pendingSubmission.baselineHash=k;
 assert.equal(diagnoseIndexNow(e,{now,manifest}).status,'baseline-mismatch');
});
test('legacy hold is never automatically released',()=>{
 const e=entry();e.data.pendingSubmission={operationId:'legacy',at:new Date(1000).toISOString()};
 assert.equal(diagnoseIndexNow(e,{now}).status,'legacy-hold');
 assert.equal(diagnoseIndexNow(e,{now}).canAutoRelease,false);
});
test('malformed state fails closed',()=>{
 for(const change of [e=>e.etag='',e=>e.data.pendingSubmission=null,e=>e.data.pendingSubmission.version=2,e=>e.data.pendingSubmission.count=0,e=>e.data.pendingSubmission.at='bad',e=>e.data.pendingSubmission.batchHash='bad',e=>e.data.leaseUntil=-1,e=>e.data.pages={}]) {
  const e=entry();change(e);assert.deepEqual(diagnoseIndexNow(e,{now}),{status:'invalid-state',canAutoRelease:false});
 }
});
test('empty idle lease and retry states remain distinguishable',()=>{
 assert.equal(diagnoseIndexNow(null,{now}).status,'empty');
 for(const [data,status] of [[{},'idle'],[{leaseUntil:now+1},'active-lease'],[{retryAfter:now+1},'retry-deferred']]) assert.equal(diagnoseIndexNow({etag:'x',data},{now}).status,status);
});
test('read-only adapter performs exactly one strong read and handles outage',async()=>{
 let reads=0;
 const store={async getWithMetadata(key,opts){reads++;assert.equal(key,'accepted');assert.deepEqual(opts,{type:'json',consistency:'strong'});return entry();}};
 assert.equal((await readIndexNowDiagnostic(store,{now,manifest})).status,'active-hold');assert.equal(reads,1);
 assert.deepEqual(await readIndexNowDiagnostic({async getWithMetadata(){throw Error('private details');}},{now}),{status:'unavailable',canAutoRelease:false});
});
