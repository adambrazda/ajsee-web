import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {diagnoseTranslation} from '../shared/translations/translation-reconciliation.js';
import {newFreeQuotaLedger} from '../shared/translations/free-quota.js';
const now=new Date('2026-12-15T12:00:00Z'),key='a'.repeat(64),engine='test:one',subscriptionId='12345678-1234-1234-1234-123456789abc',operationId='11111111-1111-4111-8111-111111111111';
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
function fixture(){
 const worker={etag:'w',data:{version:1,engine,day:'2026-12-15',jobs:1,characters:100,entries:[],claims:[{key,operationId,claimedAt:now.toISOString(),status:'reserved'}]}};
 const quota={etag:'q',data:newFreeQuotaLedger({subscriptionId,initialCharacters:100,now})};
 let reads=0;
 const store=(k,row)=>({async getWithMetadata(name,opts){assert.equal(name,k);assert.deepEqual(opts,{type:'json',consistency:'strong'});reads++;return structuredClone(row);},set(){assert.fail('write')},delete(){assert.fail('delete')}});
 const args={workerStore:store('state',worker),quotaStore:store('subscription-ledger',quota),key,engine,subscriptionId,now};
 return {worker,quota,args,reads:()=>reads};
}
for(const [name,change,status] of [
 ['reserved is unresolved',()=>{},'unresolved-hold'],
 ['failed remains held',f=>f.worker.data.claims[0].status='failed','failed'],
 ['legacy claim',f=>delete f.worker.data.claims[0].operationId,'legacy-hold'],
 ['identity mismatch',f=>f.args.expectedOperationId='other','identity-mismatch'],
 ['no record',f=>f.worker.data.claims=[],'no-record'],
 ['invalid claim',f=>f.worker.data.claims[0].operationId='bad','invalid-state'],
 ['duplicate claim',f=>f.worker.data.claims.push({...f.worker.data.claims[0]}),'invalid-state'],
 ['invalid quota',f=>f.quota.data.days[0].characters=40001,'invalid-quota'],
 ['foreign quota',f=>f.quota.data.subscriptionId='other','invalid-quota'],
 ['corrupt quota metadata',f=>f.quota.metadata={ajseeOperationId:'x'},'invalid-quota'],
 ['corrupt worker metadata',f=>f.worker.metadata={ajseeOperationId:'x'},'invalid-state']
]){
 test(name,async()=>{const f=fixture();change(f);const r=await diagnoseTranslation(f.args);assert.equal(r.status,status);assert.equal(r.canAutoRecover,false);assert.equal(f.reads(),4);});
}
test('protected quota and worker metadata verified',async()=>{const f=fixture();for(const row of [f.worker,f.quota])row.metadata={ajseeOperationId:operationId,ajseePayloadHash:digest(row.data),ajseeMetadataHash:digest({})};assert.deepEqual(await diagnoseTranslation(f.args),{status:'unresolved-hold',quota:'protected',canAutoRecover:false});});
test('invalid input reads nothing',async()=>{const f=fixture();assert.equal((await diagnoseTranslation({...f.args,key:'bad'})).status,'invalid-input');assert.equal(f.reads(),0);});
test('missing quota blocks diagnosis',async()=>{const f=fixture();f.args.quotaStore={getWithMetadata:async()=>null};assert.equal((await diagnoseTranslation(f.args)).status,'invalid-quota');});
test('missing worker is not initialized',async()=>{const f=fixture();f.args.workerStore={getWithMetadata:async()=>null};assert.equal((await diagnoseTranslation(f.args)).status,'no-state');});
test('changing observation blocks diagnosis',async()=>{const f=fixture();let i=0;f.args.workerStore={getWithMetadata:async()=>({...f.worker,etag:String(++i)})};assert.equal((await diagnoseTranslation(f.args)).status,'unstable');});
test('outage fails closed',async()=>{const f=fixture();f.args.workerStore={getWithMetadata:async()=>{throw Error('offline')}};assert.equal((await diagnoseTranslation(f.args)).status,'unavailable');});
