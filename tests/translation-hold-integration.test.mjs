import test from 'node:test';
import assert from 'node:assert/strict';
import {translateOperatorSample,readOperatorTranslation} from '../shared/translations/operator-detail-preview.js';
import {runPreviewSmoke} from '../shared/translations/preview-smoke.js';
import {copyMigrationRecords} from '../shared/translations/catalog-translation-migration.js';
import {migratePreviewRelease} from '../shared/translations/migrate-preview-release.js';
import {createFreeQuotaStore} from '../shared/translations/free-quota-store.js';

test('HOLD preserves operator cache and quota and denies smoke and migration',async(t)=>{
 const previous=process.env.AJSEE_PROTECTED_WRITE_MODE;
 t.after(()=>{if(previous===undefined)delete process.env.AJSEE_PROTECTED_WRITE_MODE;else process.env.AJSEE_PROTECTED_WRITE_MODE=previous;});
 process.env.AJSEE_PROTECTED_WRITE_MODE='hold';
 let calls=0;
 const forbidden=()=>{calls++;throw Error('unexpected side effect');};
 const sample={key:'a'.repeat(64),targetLanguage:'en',record:{event:{partner:'smsticket'}}};
 const description='A sufficiently long translated event description.';
 const row={status:'complete',key:sample.key,targetLanguage:'en',description};
 const store={getWithMetadata:async()=>({data:structuredClone(row)}),set:forbidden,delete:forbidden};
 assert.equal(await readOperatorTranslation(store,sample),description);
 assert.deepEqual(await translateOperatorSample({store,sample,translate:forbidden,clock:forbidden}),{status:'cached',translationCalls:0});
 assert.deepEqual(await translateOperatorSample({store:{...store,getWithMetadata:async()=>null},sample,translate:forbidden,clock:forbidden}),{status:'blocked',translationCalls:0});
 assert.deepEqual(await runPreviewSmoke({verifyFreeResource:forbidden,fetchImpl:forbidden,getStoreFn:forbidden,clock:forbidden}),{status:'blocked',translationCalls:0,reserved:false});
 await assert.rejects(copyMigrationRecords([],store),/Protected writes held/);
 await assert.rejects(migratePreviewRelease({loadFullSources:forbidden,getStoreFn:forbidden}),/Protected writes held/);
 const ledger={version:1,used:123};
 const quota=createFreeQuotaStore({getStoreFn:()=>({getWithMetadata:async()=>({data:structuredClone(ledger),etag:'old'}),set:forbidden})});
 const before=await quota.read();
 await assert.rejects(quota.compareAndSet(before,{...ledger,used:124}),/Uncertain free quota write/);
 assert.deepEqual(await quota.read(),before);
 assert.equal(calls,0);
});

test('F0 transition after verification or quota reservation never starts transport',async(t)=>{
 const {createAzureF0Translator}=await import('../shared/translations/azure-f0.js');
 const previous=process.env.AJSEE_PROTECTED_WRITE_MODE;
 t.after(()=>{if(previous===undefined)delete process.env.AJSEE_PROTECTED_WRITE_MODE;else process.env.AJSEE_PROTECTED_WRITE_MODE=previous;});
 for(const stage of ['verify','reserve']){
  process.env.AJSEE_PROTECTED_WRITE_MODE='active';
  let reserved=0,calls=0;
  const translator=createAzureF0Translator({
   verifyFreeResource:async()=>{if(stage==='verify')process.env.AJSEE_PROTECTED_WRITE_MODE='hold';return {sku:'F0',kind:'TextTranslation',key:'fixture',region:'northeurope'};},
   reserveFreeCharacters:async()=>{reserved++;process.env.AJSEE_PROTECTED_WRITE_MODE='hold';return true;},
   fetchImpl:async()=>{calls++;throw Error('unexpected transport');}
  });
  await assert.rejects(translator.translate({sourceLanguage:'cs',targetLanguage:'en',sourceText:'Testovací text'}),/Protected writes held/);
  assert.equal(reserved,stage==='verify'?0:1);
  assert.equal(calls,0);
 }
});

test('HOLD after operator claim preserves reservation and prevents replay',async(t)=>{
 const previous=process.env.AJSEE_PROTECTED_WRITE_MODE;
 t.after(()=>{if(previous===undefined)delete process.env.AJSEE_PROTECTED_WRITE_MODE;else process.env.AJSEE_PROTECTED_WRITE_MODE=previous;});
 process.env.AJSEE_PROTECTED_WRITE_MODE='active';
 let row=null,writes=0,calls=0;
 const sample={key:'a'.repeat(64),targetLanguage:'en',record:{event:{partner:'smsticket'}},source:{sourceLanguage:'cs',sourceText:'Testovací text'}};
 const store={getWithMetadata:async()=>row&&structuredClone(row),set:async(_key,body,opts)=>{writes++;if(row)return {modified:false};row={data:JSON.parse(body),metadata:opts.metadata,etag:'1'};process.env.AJSEE_PROTECTED_WRITE_MODE='hold';return {modified:true,etag:'1'};}};
 const run=()=>translateOperatorSample({store,sample,clock:()=>new Date('2026-12-23T10:00:00Z'),translate:async()=>{calls++;return 'A sufficiently long translated event description.';}});
 assert.deepEqual(await run(),{status:'blocked',translationCalls:0});assert.equal(writes,1);assert.equal(calls,0);
 const before=structuredClone(row);assert.equal(before.data.status,'reserved');
 process.env.AJSEE_PROTECTED_WRITE_MODE='active';
 assert.deepEqual(await run(),{status:'already-claimed',translationCalls:0});assert.equal(calls,0);assert.deepEqual(row,before);
});
