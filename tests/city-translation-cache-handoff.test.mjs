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
const store={list:async()=>({blobs:[{key:slot}]}),getWithMetadata:async k=>{assert.equal(k,slot);return {data};},setJSON:()=>assert.fail('write'),set:()=>assert.fail('write'),delete:()=>assert.fail('delete')};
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
 let opened=[];const getStoreFn=o=>{opened.push(o.name);return {list:async()=>({blobs:[]}),setJSON:()=>assert.fail('write'),set:()=>assert.fail('write')};};
 await captureV2PublicationCache({env:prod,file,log,getStoreFn});
 assert.equal(await consumeV2PublicationCache({env,file}),null);
 await captureV2PublicationCache({env:prod,file,log,getStoreFn});
 assert.deepEqual(await consumeV2PublicationCache({env:prod,file}),[]);
 await captureV2PublicationCache({env:{...prod,BRANCH:'other'},file,log,getStoreFn});
 assert.deepEqual(opened,[TRANSLATION_V2_STORE,TRANSLATION_V2_STORE]);
});

import {projectLocalizedIndexNow} from '../scripts/project-localized-indexnow.mjs';
const indexSlug='akce-'+'a'.repeat(24),indexCs='https://ajsee.cz/udalosti/'+indexSlug+'/',indexEn='https://ajsee.cz/en/udalosti/'+indexSlug+'/',indexHome='https://ajsee.cz/';
const indexXml=urls=>'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+urls.map(u=>'<url><loc>'+u+'</loc></url>').join('')+'</urlset>';
const h1='1'.repeat(64),h2='2'.repeat(64),h3='3'.repeat(64);
const indexInput={baseline:{version:1,pages:{[indexHome]:h1,[indexCs]:h1}},baseXml:indexXml([indexHome,indexCs]),candidateXml:indexXml([indexHome,indexCs,indexEn]),renderedPages:{[indexCs]:h2,[indexEn]:h3},deployId:env.DEPLOY_ID};
test('private IndexNow projection covers the exact sitemap and reverses additions and changed hashes',()=>{
 const result=projectLocalizedIndexNow(indexInput);
 assert.deepEqual(result.manifest.pages,{[indexHome]:h1,[indexCs]:h2,[indexEn]:h3});
 assert.deepEqual(result.rollback.remove,[indexEn]);assert.deepEqual(result.rollback.restore,{[indexCs]:h1});
 assert.deepEqual(result.rollback.notify,[indexEn,indexCs].sort());
 assert.deepEqual(result.summary,{baseline:2,total:3,additional:1,changed:2,rollbackVerified:true});
 assert.equal(indexInput.baseline.pages[indexCs],h1);
});
test('private IndexNow projection refuses missing HTML, non-catalogue rewrites and baseline loss',()=>{
 for(const input of [{...indexInput,renderedPages:{[indexCs]:h2}},{...indexInput,renderedPages:{...indexInput.renderedPages,[indexHome]:h2}},{...indexInput,candidateXml:indexXml([indexCs,indexEn])},{...indexInput,baseXml:indexXml([indexCs])}])assert.throws(()=>projectLocalizedIndexNow(input));
});
test('private IndexNow projection does not add a foreign city URL without its exact Czech occurrence',()=>{
 const other='https://ajsee.cz/en/udalosti/akce-'+'b'.repeat(24)+'/';
 assert.throws(()=>projectLocalizedIndexNow({...indexInput,candidateXml:indexXml([indexHome,indexCs,other]),renderedPages:{[other]:h3}}));
});

import {projectLocalizedCityLinks} from '../scripts/project-localized-city-links.mjs';
const guide='https://ajsee.cz/en/akce/praha/',secondSlug='akce-'+'b'.repeat(24);
const secondCs='https://ajsee.cz/udalosti/'+secondSlug+'/';
const cityHtml='<html lang="en"><head><link rel="canonical" href="'+guide+'"></head><body><main><section data-city-events><article data-city-category="concert"><h3><a href="/en/udalosti/'+indexSlug+'/">Title</a></h3><a class="detail-text-link" href="/en/udalosti/'+indexSlug+'/">Event details</a></article></section><details data-city-additional-events><summary>More</summary><a href="/en/udalosti/'+secondSlug+'/">Second</a></details></main></body></html>';
const cityInput={html:cityHtml,city:'praha',lang:'en',expected:new Set([indexSlug,secondSlug]),clusters:new Map([[indexSlug,{variants:new Map([['en',{}]])}]]),urls:new Set([guide,indexCs,indexEn,secondCs])};
test('localized city links resolve exactly to eligible localized pages or Czech fallbacks',()=>{
 const result=projectLocalizedCityLinks(cityInput);
 assert.deepEqual(result.localized,[indexEn]);assert.equal(result.fallback,1);assert.equal(result.occurrences,2);
 assert.ok(result.html.includes('href="/udalosti/'+secondSlug+'/" hreflang="cs"'));
 assert.ok(!result.html.includes('/en/udalosti/'+secondSlug+'/'));
 assert.throws(()=>projectLocalizedCityLinks({...cityInput,urls:new Set([guide,indexCs,secondCs])}));
 assert.throws(()=>projectLocalizedCityLinks({...cityInput,expected:new Set([indexSlug])}));
});
test('city guide fingerprint is included in IndexNow and restored on rollback without allowing unrelated rewrites',()=>{
 const baseline={version:1,pages:{...indexInput.baseline.pages,[guide]:h1}};
 const input={...indexInput,baseline,baseXml:indexXml(Object.keys(baseline.pages)),candidateXml:indexXml([...Object.keys(baseline.pages),indexEn]),cityPages:{[guide]:h3}};
 const result=projectLocalizedIndexNow(input);
 assert.equal(result.manifest.pages[guide],h3);assert.equal(result.rollback.restore[guide],h1);
 assert.ok(result.rollback.notify.includes(guide));
 assert.throws(()=>projectLocalizedIndexNow({...input,cityPages:{[indexHome]:h3}}));
});

import {stageLocalizedPublication} from '../scripts/stage-localized-publication.mjs';
import {fingerprint} from '../scripts/build-indexnow.mjs';
test('localized staged release writes only a private overlay, replays history and rejects corrupted HTML',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ate-stage-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const dist=path.join(dir,'dist'),stage=path.join(dir,'stage');
 const html=(url,title)=>'<html><head><title>'+title+'</title><link rel="canonical" href="'+url+'"></head><body><main><h1>'+title+'</h1></main></body></html>';
 const cs=html(indexCs,'Original'),en=html(indexEn,'English'),csChanged=html(indexCs,'Updated Czech');
 const filename=path.join(dist,'udalosti',indexSlug,'index.html');
 await fs.mkdir(path.dirname(filename),{recursive:true});await fs.writeFile(filename,cs);
 const baseIndex={version:1,pages:{[indexHome]:h1,[indexCs]:fingerprint(cs,indexCs)}};
 const candidateXml=indexXml([indexHome,indexCs,indexEn]);
 const indexProjection=projectLocalizedIndexNow({baseline:baseIndex,baseXml:indexXml([indexHome,indexCs]),candidateXml,renderedPages:{[indexCs]:fingerprint(csChanged,indexCs),[indexEn]:fingerprint(en,indexEn)},deployId:env.DEPLOY_ID});
 const pages=Object.fromEntries(Object.entries(baseIndex.pages).map(([u,hash])=>[u,{hash,date:null}]));
 const priorHistory={version:1,deployId:'previous-deploy-0001',publishedAt:'2026-12-15T12:00:00Z',pages};
 const baseHistory={version:2,deployId:env.DEPLOY_ID,baselineDeployId:priorHistory.deployId,observedAt:'2026-12-16T08:00:00Z',pages,proposed:pages,activation:{mode:'history',floorDeployId:priorHistory.deployId,storedFloorDeployId:priorHistory.deployId}};
 const input={dir:stage,dist,baseIndex,indexProjection,baseHistory,priorHistory,candidateXml,htmlByUrl:new Map([[indexCs,csChanged],[indexEn,en]]),now:new Date('2026-12-16T08:01:00Z')};
 const result=await stageLocalizedPublication(input);
 assert.equal(result.status,'verified');assert.equal(result.urls,3);assert.equal(result.overlayFiles,2);assert.equal(result.baselineFilesVerified,1);
 assert.equal(await fs.readFile(filename,'utf8'),cs);
 await assert.rejects(fs.access(path.join(dist,'en','udalosti',indexSlug,'index.html')),{code:'ENOENT'});
 assert.equal(await fs.readFile(path.join(stage,'overlay','en','udalosti',indexSlug,'index.html'),'utf8'),en);
 await assert.rejects(()=>stageLocalizedPublication({...input,dir:path.join(dir,'bad'),htmlByUrl:new Map([[indexCs,csChanged],[indexEn,en.replace('English</h1>','Corrupted</h1>')]])}),/fingerprint mismatch|readback mismatch/);
});

import {productionMigrationContext} from '../shared/translations/migrate-production-release.js';
import {createProductionMigrationHandler} from '../netlify/functions/ate-migrate-v2.js';
test('production migration is explicitly gated and rejects anonymous, preview, wrong deploy and public activation before assets or stores',async()=>{
 const context={site:{name:'ajsee-demo'},deploy:{id:env.DEPLOY_ID,context:'production',published:true}};
 const flags={AJSEE_ATE_MIGRATE_V2:'true',AJSEE_TRANSLATION_ENABLED:'false'};
 const url='https://ajsee.cz/api/ate/migrate-v2',headers={origin:'https://ajsee.cz','x-ajsee-migration-confirm':'copy-existing-v2-production','x-ajsee-deploy-id':env.DEPLOY_ID};
 assert.equal(productionMigrationContext(new URL(url),context,flags),true);
 const handler=createProductionMigrationHandler({env:flags,getUserFn:async()=>null,verifyOriginFn:()=>{},loadJson:()=>assert.fail('assets'),getStoreFn:()=>assert.fail('store')});
 assert.equal((await handler(new Request(url,{method:'POST',headers}),context)).status,403);
 assert.equal((await handler(new Request(url,{method:'POST',headers:{...headers,'x-ajsee-deploy-id':'other'}}),context)).status,403);
 assert.equal((await handler(new Request(url,{method:'POST',headers}),{...context,deploy:{...context.deploy,context:'deploy-preview'}})).status,404);
 assert.equal(productionMigrationContext(new URL(url),context,{...flags,AJSEE_ATE_PUBLIC_RELEASE:'true'}),false);
 assert.equal(productionMigrationContext(new URL(url),context,{}),false);
});
test('explicit production preparation captures legacy inventory read-only and binds it to the deploy',async t=>{
 const file=await fixture(t),prod={CONTEXT:'production',BRANCH:'main',DEPLOY_ID:env.DEPLOY_ID,AJSEE_ATE_PREPARE_PRODUCTION:'true'};
 await captureTranslationCache({env:prod,file,log,getStoreFn:opts=>{assert.equal(opts.name,LEGACY_TRANSLATION_STORE);return store;}});
 assert.equal((await consumeTranslationCache({env:prod,file})).rows.length,1);
});

import {assertPublicBuildGate} from '../shared/translations/catalog-preview-context.js';
import {assertLegacyV2Coverage} from '../scripts/stage-localized-publication.mjs';
test('public build gate cannot activate preview, unprepared production or migration mode',()=>{
 const prod={CONTEXT:'production',BRANCH:'main',DEPLOY_ID:env.DEPLOY_ID,AJSEE_ATE_PREPARE_PRODUCTION:'true',AJSEE_ATE_PUBLIC_RELEASE:'true'};
 assert.equal(assertPublicBuildGate(prod),true);
 assert.equal(assertPublicBuildGate({...prod,CONTEXT:'deploy-preview'}),false);
 assert.equal(assertPublicBuildGate({...prod,AJSEE_ATE_PUBLIC_RELEASE:'false'}),false);
 assert.throws(()=>assertPublicBuildGate({...prod,AJSEE_ATE_PREPARE_PRODUCTION:'false'}));
 assert.throws(()=>assertPublicBuildGate({...prod,AJSEE_ATE_MIGRATE_V2:'true'}));
});
test('public V2 coverage refuses absent, uncertain or changed legacy claim even outside current catalogue',()=>{
 const rows=[{slot,data}];
 const v2={version:2,key,provider:'smsticket',targetLanguage:'en',recipe:'v1',sourceHash:h1,status:'complete',description};
 assert.equal(assertLegacyV2Coverage(rows,[v2]),1);
 assert.throws(()=>assertLegacyV2Coverage(rows,[]));
 assert.throws(()=>assertLegacyV2Coverage(rows,[{...v2,description:'changed'}]));
 assert.throws(()=>assertLegacyV2Coverage([{slot,data:{...data,status:'reserved'}}],[v2]));
});
