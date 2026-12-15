import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {captureTranslationCache,consumeTranslationCache,cleanupTranslationCache} from '../shared/translations/cache-build-handoff.js';
import {LEGACY_TRANSLATION_STORE} from '../shared/translations/catalog-translation-migration.js';
const env={CONTEXT:'deploy-preview',REVIEW_ID:'377',DEPLOY_ID:'test-deploy-000001'};
const key='a'.repeat(64),slot='detail-'+key;
const description='Original cached translation, with enough text to meet the exact preservation contract.';
const data={key,targetLanguage:'en',status:'complete',description};
const log={info(){},warn(){}};
async function fixture(t){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ate-cache-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 return path.join(dir,'private','cache.json');
}
const store={list:async()=>({blobs:[{key:slot}]}),getWithMetadata:async k=>{assert.equal(k,slot);return {data};},setJSON:()=>assert.fail('write'),delete:()=>assert.fail('delete')};
test('plugin reads exact cache once; npm build consumes deploy-bound private file and never accesses storage',async t=>{
 const file=await fixture(t);let opens=0;
 await captureTranslationCache({env,file,log,getStoreFn:options=>{opens++;assert.deepEqual(options,{name:LEGACY_TRANSLATION_STORE,consistency:'strong'});return store;}});
 assert.equal(opens,1);assert.equal((await fs.stat(file)).mode&0o777,0o600);
 const result=await consumeTranslationCache({env,file});
 assert.deepEqual(result,{rows:[{slot,data:{key,targetLanguage:'en',status:'complete',description}}],cacheStatus:'read',cacheReason:'none'});
 assert.equal(opens,1);
 assert.equal((await consumeTranslationCache({env,file})).cacheReason,'handoff-missing');
});
test('cache handoff never opens stores or touches files in production or other previews',async t=>{
 const file=await fixture(t);
 await fs.mkdir(path.dirname(file),{recursive:true});
 await fs.writeFile(file,'keep');
 for(const context of [{...env,CONTEXT:'production'},{...env,REVIEW_ID:'378'},{...env,DEPLOY_ID:'bad'}]){
  await captureTranslationCache({env:context,file,log,getStoreFn:()=>assert.fail('store')});
  assert.equal((await consumeTranslationCache({env:context,file})).cacheReason,'wrong-context');
  await cleanupTranslationCache({env:context,file});
  assert.equal(await fs.readFile(file,'utf8'),'keep');
 }
 await cleanupTranslationCache({env,file});
 await assert.rejects(fs.stat(file),{code:'ENOENT'});
});
test('cache handoff reports fixed failure reasons and refuses mismatched deploy or tampered content',async t=>{
 const file=await fixture(t);
 for(const [getStoreFn,reason] of [
  [()=>{throw Error('SECRET');},'open-failed'],
  [()=>({...store,list:async()=>{throw Error('SECRET');}}),'list-failed'],
  [()=>({...store,list:async()=>({blobs:[{key:'unexpected'}]})}),'unexpected-slot'],
  [()=>({...store,getWithMetadata:async()=>{throw Error('SECRET');}}),'read-failed'],
  [()=>({...store,getWithMetadata:async()=>({data:{...data,key:'b'.repeat(64)}})}),'invalid-row']
 ]){
  await captureTranslationCache({env,file,log,getStoreFn});
  assert.ok(!(await fs.readFile(file,'utf8')).includes('SECRET'));
  assert.deepEqual(await consumeTranslationCache({env,file}),{rows:[],cacheStatus:'unavailable',cacheReason:reason});
 }
 await captureTranslationCache({env,file,log,getStoreFn:()=>store});
 assert.equal((await consumeTranslationCache({env:{...env,DEPLOY_ID:'other-deploy-00001'},file})).cacheReason,'handoff-invalid');
 await captureTranslationCache({env,file,log,getStoreFn:()=>store});
 const envelope=JSON.parse(await fs.readFile(file,'utf8'));envelope.rows[0].data.description+=' modified';
 await fs.writeFile(file,JSON.stringify(envelope));
 assert.equal((await consumeTranslationCache({env,file})).cacheReason,'handoff-invalid');
});
test('empty cache is distinguishable from unavailable; uncertain and malformed claims stay blocked',async t=>{
 const file=await fixture(t);
 await captureTranslationCache({env,file,log,getStoreFn:()=>({...store,list:async()=>({blobs:[]})})});
 assert.deepEqual(await consumeTranslationCache({env,file}),{rows:[],cacheStatus:'read',cacheReason:'none'});
 await captureTranslationCache({env,file,log,getStoreFn:()=>({...store,getWithMetadata:async()=>({data:{...data,description:'<bad>',unexpected:'SECRET'}})})});
 const result=await consumeTranslationCache({env,file});
 assert.deepEqual(result.rows,[{slot,data:{key,targetLanguage:'en',status:'reserved'}}]);
});

import {publicationV2Store,captureV2PublicationCache,consumeV2PublicationCache} from '../shared/translations/v2-publication-handoff.js';
import {TRANSLATION_V2_STORE} from '../shared/translations/catalog-translation-migration.js';
import {TEST_TRANSLATION_V2_STORE} from '../shared/translations/catalog-verified-publication.js';
test('V2 preparation reads only the explicitly selected store; cross-context handoff fails closed',async t=>{
 const file=await fixture(t),prod={CONTEXT:'production',BRANCH:'main',DEPLOY_ID:env.DEPLOY_ID,AJSEE_ATE_PREPARE_PRODUCTION:'true'};
 assert.equal(publicationV2Store(env),TEST_TRANSLATION_V2_STORE);assert.equal(publicationV2Store(prod),TRANSLATION_V2_STORE);
 assert.equal(publicationV2Store({...prod,AJSEE_ATE_PREPARE_PRODUCTION:'false'}),null);
 let opened=[];const getStoreFn=o=>{opened.push(o.name);return {list:async()=>({blobs:[]}),setJSON:()=>assert.fail('write')};};
 await captureV2PublicationCache({env:prod,file,log,getStoreFn});
 assert.equal(await consumeV2PublicationCache({env,file}),null);
 await captureV2PublicationCache({env:prod,file,log,getStoreFn});
 assert.deepEqual(await consumeV2PublicationCache({env:prod,file}),[]);
 await captureV2PublicationCache({env:{...prod,BRANCH:'other'},file,log,getStoreFn});
 assert.deepEqual(opened,[TRANSLATION_V2_STORE,TRANSLATION_V2_STORE]);
});
