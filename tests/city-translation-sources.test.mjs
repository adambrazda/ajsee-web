import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { providerLanguage } from '../shared/translations/source-language.js';
import { buildSmsticketPayload } from '../scripts/sync-smsticket-events.mjs';
import { mapTicketmasterEvent } from '../src/adapters/ticketmaster.js';
import { normalizeProviderDescriptions,auditNormalizedDescriptions } from '../scripts/normalize-translation-sources.mjs';
import { previewDescriptionPath,writePreviewDescriptions,readPreviewDescriptions } from '../scripts/ate-preview-source.mjs';
test('Ticketmaster metadata is independent of requested UI language; other source languages stay distinct',()=>{
 const dom=new JSDOM('');
 try{
  const row=mapTicketmasterEvent({id:'1',name:'Concert',locale:'fr-FR',info:'Un concert en France'},'de');
  assert.equal(row.description.de,'Un concert en France');
  assert.equal(row.descriptionSourceLanguage,'fr');
  const n=normalizeProviderDescriptions(row,dom.window.document);
  assert.equal(n.sourceLanguage,'fr');assert.equal(n.variants.de,undefined);
  assert.equal(normalizeProviderDescriptions(mapTicketmasterEvent({id:'2',name:'Concert',info:'Unknown'},'cs'),dom.window.document).sourceLanguage,'und');
  assert.equal(providerLanguage('*'),'und');assert.equal(providerLanguage('en-US'),'en');
 }finally{dom.window.close();}
});
test('all available native variants and full source survive without truncating or rewriting legacy feeds',()=>{
 const dom=new JSDOM('');
 try{
  const long='Dlouhý popis '.repeat(400).trim()+' KONEC';
  const row={id:'smsticket-1',partner:'smsticket',description:{cs:'Excerpt'}};
  const n=normalizeProviderDescriptions(row,dom.window.document,{fullSmsRaw:'<p>'+long+'</p><script>bad()</script>'});
  assert.equal(n.sourceText,long);assert.equal(n.completeness,'fresh-full-import');assert.equal(row.description.cs,'Excerpt');
  assert.equal(normalizeProviderDescriptions(row,dom.window.document).completeness,'legacy-excerpt-or-unverified');
  const multi=normalizeProviderDescriptions({partner:'colosseumticket',description:{cs:'Česky',sk:'Slovensky',en:'English'}},dom.window.document);
  assert.deepEqual(multi.variants,{cs:'Česky',sk:'Slovensky',en:'English'});
  assert.equal(normalizeProviderDescriptions({partner:'colosseumticket',description:{cs:'a'.repeat(100001)}},dom.window.document).oversized,true);
 }finally{dom.window.close();}
});
test('preview handoff matches fresh feed and is removed after reading; production cannot open it',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'ate-test-')),file=join(dir,'private.json');
 try{
  assert.equal(previewDescriptionPath({CONTEXT:'production',DEPLOY_ID:'abcdefghijkl'}),null);
  const feed={lastSyncStatus:'ok',syncedAt:'stamp',events:[{id:'smsticket-1'}]};
  await writePreviewDescriptions(file,'stamp',[['smsticket-1','Full description']]);
  assert.equal((await readPreviewDescriptions(file,feed)).get('smsticket-1'),'Full description');
  assert.equal((await readPreviewDescriptions(file,feed)).size,0);
  await writePreviewDescriptions(file,'old',[['smsticket-1','Stale']]);
  assert.equal((await readPreviewDescriptions(file,feed)).size,0);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('normalization audit contains aggregate counts only, never provider text or translation requests',()=>{
 const text='private source text';
 const a=auditNormalizedDescriptions({ticketmaster:{events:[{partner:'ticketmaster',description:{cs:text},catalogSourceLanguage:'it'}]}});
 assert.equal(a.providers.ticketmaster.otherSourceLanguage,1);
 assert.equal(a.providers.ticketmaster.sourceLanguages.it,1);
 assert.equal(a.paidRequests,0);assert.equal(JSON.stringify(a).includes(text),false);
});

test('real SMS import captures original description without enlarging or changing public payload',()=>{
 const raw='Text události '.repeat(200).trim()+' KONEC';
 const xml='<events><event><id>1</id><name>Concert 1</name><description>'+raw+'</description><booking_url>https://www.smsticket.cz/vstupenky/1</booking_url><dates><start_date>2099-01-01</start_date><start_time>19:00</start_time></dates><place><city>Brno</city></place></event></events>';
 const options={minimumEvents:1,syncedAt:'2026-12-15T12:00:00Z'};
 const original=buildSmsticketPayload(xml,options);let captured;
 const result=buildSmsticketPayload(xml,{...options,captureFullDescriptions:rows=>{captured=rows;}});
 assert.deepEqual(result,original);assert.equal(captured[0][0],'smsticket-1');assert.equal(captured[0][1],raw);
 assert.ok(result.events[0].description.cs.length<=901);assert.equal(result.events[0].description.cs.includes('KONEC'),false);
});

import { readFile } from 'node:fs/promises';
import { planPartnerContent } from '../scripts/prepare-city-partner-content.mjs';
import { buildCityDetailRecords } from '../shared/event-details/city-detail-publication.js';
import { buildFullSourcePreview } from '../scripts/build-full-source-preview.mjs';
import { readFullSourceBundle } from '../shared/translations/full-source-bundle.js';
const sourceNow=new Date('2026-12-15T12:00:00Z'),sourceDeploy='abcdefghijkl',sourceStamp=sourceNow.toISOString();
const fullText='Večer nabídne živou hudbu a pestrý program. Návštěvníci uslyší známé skladby v podání hudebního souboru, který představí také další část svého repertoáru v samostatném koncertním vystoupení. '.repeat(20).trim()+' KONEC';
function sourceFixture(){
 const providers=['smsticket','colosseumticket','ticketmaster'];
 const item={id:'smsticket-full-1',provider:'smsticket',city:'praha',country:'CZ',actualCity:'Praha',venue:'Sál',title:'Koncert test',category:'concert',date:'2027-01-10',time:'19:00',startDate:'2027-01-10T19:00:00+01:00',observedAt:sourceStamp,tickets:'https://www.smsticket.cz/event?a_box=test',price:null};
 const city={slug:'praha',sources:Object.fromEntries(providers.map(p=>[p,sourceStamp])),items:[item]};
 const rights={version:1,productionEnabled:false,ownerConfirmed:true,confirmedAt:sourceStamp,providers:Object.fromEntries(providers.map(p=>[p,{descriptions:true,artwork:true}]))};
 const feeds={smsticket:{events:[{id:item.id,partner:item.provider,description:{cs:fullText.slice(0,800)},image:'https://www.smsticket.cz/cdn/events/a.jpg'}]},colosseumticket:{events:[]},ticketmaster:{events:[]}};
 const material=planPartnerContent([city],feeds,rights,sourceNow);
 const manifest={version:2,enabled:true,entries:material.entries};
 const snapshot=buildCityDetailRecords(manifest,[city],sourceNow,{partnerContentById:material.byId});
 return {manifest,snapshot,feeds,fullSms:new Map([[item.id,fullText]]),now:sourceNow,deployId:sourceDeploy,id:item.id};
}
test('private source preview links the complete text to current approved identity without changing catalogue',async()=>{
 const x=sourceFixture(),before=JSON.stringify(x.snapshot),dir=await mkdtemp(join(tmpdir(),'ate-full-'));
 try{
  const result=await buildFullSourcePreview({...x,dir});
  assert.equal(result.linked,1);assert.equal(result.long,1);assert.equal(result.translationCalls,0);assert.equal(JSON.stringify(x.snapshot),before);assert.equal(JSON.stringify(result).includes('KONEC'),false);
  const bundle=JSON.parse(await readFile(join(dir,'sources.json'),'utf8'));
  const verified=readFullSourceBundle({...x,bundle});
  assert.equal(verified.get(x.id).sourceText,fullText);
  assert.throws(()=>readFullSourceBundle({...x,bundle,deployId:'otherdeployment'}),/mismatch/);
  assert.throws(()=>readFullSourceBundle({...x,bundle,snapshot:{...x.snapshot,extra:true}}),/mismatch/);
  assert.throws(()=>readFullSourceBundle({...x,bundle:{...bundle,rows:[{...bundle.rows[0],approvedContentHash:'bad'}]}}),/Invalid private source/);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('private source preview refuses missing complete SMS, duplicate source and changed approved text',async()=>{
 for(const scenario of ['missing','duplicate','changed']){
  const x=sourceFixture(),dir=await mkdtemp(join(tmpdir(),'ate-full-'));
  if(scenario==='missing')x.fullSms.clear();
  if(scenario==='duplicate')x.feeds.smsticket.events.push(x.feeds.smsticket.events[0]);
  if(scenario==='changed')x.feeds.smsticket.events[0].description.cs+=' Changed';
  try{assert.equal((await buildFullSourcePreview({...x,dir})).linked,0);}
  finally{await rm(dir,{recursive:true,force:true});}
 }
});

import {productionPreparationBuild,fullSourcePreparationBuild} from '../shared/translations/catalog-preview-context.js';
test('production source preparation is explicit, main-only and deploy-bound; preview is preserved',()=>{
 const env={CONTEXT:'production',BRANCH:'main',DEPLOY_ID:'abcdefghijkl',AJSEE_ATE_PREPARE_PRODUCTION:'true'};
 assert.equal(productionPreparationBuild(env),true);
 assert.ok(previewDescriptionPath(env));
 for(const bad of [{...env,AJSEE_ATE_PREPARE_PRODUCTION:'false'},{...env,BRANCH:'feature'},{...env,DEPLOY_ID:'bad'},{...env,CONTEXT:'branch-deploy'}]){
  assert.equal(productionPreparationBuild(bad),false);assert.equal(previewDescriptionPath(bad),null);
 }
 assert.equal(fullSourcePreparationBuild({CONTEXT:'deploy-preview'}),true);
});

import {createRuntimeReleaseMarker,readRuntimeRelease,createBundledLocalizedSelector,productionLocalizedContext} from '../shared/translations/catalog-runtime-release.js';
import {createCityTitleBundle} from '../shared/translations/city-title-bundle.js';
import {buildLocalizedRelease} from '../shared/translations/catalog-localized-release.js';
import {catalogPreviewSample} from '../shared/translations/catalog-translation-preview.js';
import translationPolicy from '../content/city-translation-policy.json' with {type:'json'};
test('runtime release reads exact bundled source/title/release, rejects rehearsal in production and rejects tampering',async()=>{
 const x=sourceFixture(),dir=await mkdtemp(join(tmpdir(),'ate-runtime-'));
 try{
  await buildFullSourcePreview({...x,dir});
  const bundle=JSON.parse(await readFile(join(dir,'sources.json'),'utf8'));
  const {bundle:titles}=createCityTitleBundle(x);
  const fullSourcesById=readFullSourceBundle({...x,bundle});
  const args={...x,fullSourcesById,translationPolicy,makeSample:catalogPreviewSample,v2Records:[]};
  const {release}=buildLocalizedRelease(args);
  const marker=createRuntimeReleaseMarker({...x,release,bundle,titles});
  const input={...args,release,bundle,titles,marker};
  assert.throws(()=>readRuntimeRelease(input),/marker mismatch/);
  const loaded=readRuntimeRelease({...input,mode:'rehearsal'});
  assert.ok(loaded.clusters instanceof Map);
  assert.throws(()=>readRuntimeRelease({...input,mode:'rehearsal',release:{...release,entries:[]}}),/marker mismatch/);
  const productionMarker=createRuntimeReleaseMarker({...x,release,bundle,titles,mode:'production'});
  assert.deepEqual([...readRuntimeRelease({...input,marker:productionMarker}).clusters.keys()],[...loaded.clusters.keys()]);
  const files={'runtime-release.json':marker,'production-candidate.json':release,'sources.json':bundle,'titles.json':titles};
  let reads=0;
  const selector=createBundledLocalizedSelector({loadAsset:async name=>{reads++;return JSON.stringify(files[name]);},translationPolicy,makeSample:catalogPreviewSample,mode:'rehearsal'});
  const request={...x,record:x.snapshot.records[0],lang:'cs'};
  await selector(request);await selector(request);assert.equal(reads,4);
  await assert.rejects(()=>selector({...request,deployId:'another-deploy-0001'}),/runtime release inputs/);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('runtime publication gate requires canonical origin, explicit flag and trusted published production deploy',()=>{
 const url=new URL('https://ajsee.cz'),context={site:{name:'ajsee-demo'},deploy:{context:'production',published:true,id:sourceDeploy}},env={AJSEE_ATE_PUBLIC_RELEASE:'true'};
 assert.equal(productionLocalizedContext(url,context,env),true);
 assert.equal(productionLocalizedContext(url,context,{}),false);
 assert.equal(productionLocalizedContext(url,{...context,deploy:{...context.deploy,published:false}},env),false);
 assert.equal(productionLocalizedContext(url,{...context,deploy:{...context.deploy,context:'deploy-preview'}},env),false);
 assert.equal(productionLocalizedContext(new URL('https://deploy-preview-377--ajsee-demo.netlify.app'),context,env),false);
});

import {translateV2Demand,productionDemandContext} from '../shared/translations/catalog-v2-demand.js';
import {createProductionDemandHandler} from '../netlify/functions/ate-translate.js';
import {migrateProductionRelease} from '../shared/translations/migrate-production-release.js';
import {LEGACY_TRANSLATION_STORE,TRANSLATION_V2_STORE} from '../shared/translations/catalog-translation-migration.js';
import {appendPublicDemandControls,runPublicCatalogDemand} from '../shared/translations/catalog-public-demand-client.js';
function memoryV2(){
 const entries=new Map();let seq=0;
 return {entries,getWithMetadata:async k=>entries.get(k)||null,setJSON:async(k,data,options)=>{
  const prior=entries.get(k);
  if(options.onlyIfNew&&prior||options.onlyIfMatch&&prior?.etag!==options.onlyIfMatch)return {modified:false};
  entries.set(k,{data,etag:String(++seq)});return {modified:true};
 }};
}
async function demandFixture(t){
 const x=sourceFixture(),dir=await mkdtemp(join(tmpdir(),'ate-v2-demand-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 await buildFullSourcePreview({...x,dir});
 const bundle=JSON.parse(await readFile(join(dir,'sources.json'),'utf8'));
 const fullSourcesById=readFullSourceBundle({...x,bundle});
 const record=x.snapshot.records[0],approval=x.manifest.entries[0],source=fullSourcesById.get(record.id);
 const sample=catalogPreviewSample({record,approval,source,lang:'en',translationPolicy,now:x.now});
 assert.ok(sample.demandPilot);
 return {...x,bundle,fullSourcesById,record,approval,source,sample};
}
const translated='An exact translated description with sufficient text to preserve the original event context.';
test('V2 demand claims once, reuses complete migration-compatible cache, and blocks uncertain attempts permanently',async t=>{
 const x=await demandFixture(t),store=memoryV2();let calls=0;
 const run=()=>translateV2Demand({sample:x.sample,store,translate:async()=>{calls++;return translated;}});
 const pair=await Promise.all([run(),run()]);assert.equal(calls,1);
 assert.ok(pair.some(r=>r.status==='translated'));
 const cached=await run();assert.equal(cached.status,'cached');assert.equal(cached.description,translated);assert.equal(calls,1);
 const failed=memoryV2();
 await assert.rejects(()=>translateV2Demand({sample:x.sample,store:failed,translate:async()=>{throw Error('transport');}}));
 assert.equal((await translateV2Demand({sample:x.sample,store:failed,translate:()=>assert.fail('retry')})).status,'blocked');
});
test('production migration copies exact current legacy claim once, verifies readback, and preflights conflicting destination',async t=>{
 const x=await demandFixture(t),slot='detail-'+x.sample.key,legacyData={key:x.sample.key,targetLanguage:'en',status:'complete',description:translated};
 const legacy={list:async()=>({blobs:[{key:slot}]}),getWithMetadata:async()=>({data:legacyData}),setJSON:()=>assert.fail('legacy write')};
 const args={...x,translationPolicy,makeSample:catalogPreviewSample,rows:[{slot,data:legacyData}]};
 const {release}=buildLocalizedRelease(args),store=memoryV2();
 const url=new URL('https://ajsee.cz/api/ate/migrate-v2'),context={site:{name:'ajsee-demo'},deploy:{id:x.deployId,context:'production',published:true}};
 const env={AJSEE_ATE_MIGRATE_V2:'true',AJSEE_TRANSLATION_ENABLED:'false'};
 const input={url,context,env,args:{...args,release},loadFullSources:async()=>x.fullSourcesById,getStoreFn:opts=>opts.name===LEGACY_TRANSLATION_STORE?legacy:opts.name===TRANSLATION_V2_STORE?store:assert.fail('other store'),log:{info(){}}};
 const first=await migrateProductionRelease(input);assert.equal(first.copied,1);assert.equal(first.verified,1);
 const second=await migrateProductionRelease(input);assert.equal(second.unchanged,1);assert.equal(second.productionWrites,0);
 const old=store.entries.get(slot);store.entries.set(slot,{...old,data:{...old.data,description:translated+' Changed.'}});
 await assert.rejects(()=>migrateProductionRelease(input),/Destination conflicts/);
 assert.equal(store.entries.get(slot).data.description,translated+' Changed.');
});
test('public demand endpoint denies unsupported contexts and request inputs before assets, store or transport',async()=>{
 const context={site:{name:'ajsee-demo'},deploy:{id:sourceDeploy,context:'production',published:true}},env={AJSEE_ATE_PUBLIC_RELEASE:'true',AJSEE_ATE_DEMAND_ENABLED:'true',AJSEE_TRANSLATION_ENABLED:'false'};
 const url='https://ajsee.cz/api/ate/translate';
 const handler=createProductionDemandHandler({env,loadSnapshot:()=>assert.fail('snapshot'),getStoreFn:()=>assert.fail('store'),fetchImpl:()=>assert.fail('transport')});
 assert.equal(productionDemandContext(new URL(url),context,env),true);
 assert.equal(productionDemandContext(new URL(url),context,{...env,AJSEE_ATE_DEMAND_ENABLED:'false'}),false);
 assert.equal((await handler(new Request(url),context)).status,405);
 assert.equal((await handler(new Request(url,{method:'POST',headers:{origin:'https://other.example'}}),context)).status,403);
 assert.equal((await handler(new Request(url,{method:'POST'}),{...context,deploy:{...context.deploy,published:false}})).status,404);
});
test('public description controls send only event and language after a click, restore original, and escape returned text',async()=>{
 const slug='akce-'+'a'.repeat(24);
 const html='<html lang="cs"><body><main><section aria-labelledby="partner-description"><h2 id="partner-description">O události</h2><p lang="cs">Původní popis</p></section></main></body></html>';
 const dom=new JSDOM(appendPublicDemandControls(html,{slug,lang:'cs',deployId:sourceDeploy,languages:['en','de']}));
 try{
  const doc=dom.window.document;let calls=0;
  runPublicCatalogDemand({doc,fetchFn:async(url,init)=>{calls++;assert.equal(url,'/api/ate/translate');assert.equal(init.body,undefined);assert.equal(init.headers['X-AJSEE-Event-Slug'],slug);assert.equal(init.headers['X-AJSEE-Target-Language'],'en');return Response.json({status:'translated',targetLanguage:'en',description:'<b>English</b>'});}});
  assert.equal(calls,0);assert.equal(doc.querySelector('[data-ate-public-demand]').hidden,false);
  doc.querySelector('[data-ate-submit]').click();await new Promise(r=>setImmediate(r));
  const p=doc.querySelector('p[lang]');assert.equal(calls,1);assert.equal(p.textContent,'<b>English</b>');assert.equal(p.lang,'en');assert.equal(p.children.length,0);
  doc.querySelector('[data-ate-reset]').click();assert.equal(p.textContent,'Původní popis');
  doc.querySelector('[data-ate-submit]').click();assert.equal(calls,1);
 }finally{dom.window.close();}
});


test('ATE demand applies shared admission before release assets, cache or Azure',async()=>{
 const context={ip:'192.0.2.10',site:{name:'ajsee-demo'},deploy:{id:sourceDeploy,context:'production',published:true}};
 const env={AJSEE_ATE_PUBLIC_RELEASE:'true',AJSEE_ATE_DEMAND_ENABLED:'true',AJSEE_TRANSLATION_ENABLED:'false'};
 const url='https://ajsee.cz/api/ate/translate';
 const request=()=>new Request(url,{method:'POST',headers:{origin:'https://ajsee.cz','x-ajsee-translate':'one-description','x-ajsee-deploy-id':sourceDeploy,'x-ajsee-event-slug':'akce-'+'a'.repeat(24),'x-ajsee-target-language':'en','x-forwarded-for':'203.0.113.99'}});
 for(const [admission,status] of [[{allowed:false,retryAfter:42},429],[null,503]]){
  let calls=0;
  const handler=createProductionDemandHandler({env,rateLimiter:async args=>{calls++;assert.deepEqual(args,{scope:'translation',ip:context.ip,origin:'https://ajsee.cz'});if(!admission)throw Error('offline');return admission;},loadSnapshot:()=>assert.fail('snapshot'),getStoreFn:()=>assert.fail('store'),fetchImpl:()=>assert.fail('transport')});
  const response=await handler(request(),context);assert.equal(response.status,status);assert.equal(calls,1);assert.equal(response.headers.get('cache-control'),'no-store');
  if(status===429)assert.equal(response.headers.get('retry-after'),'42');
  assert.equal((await handler(request(),{...context,deploy:{...context.deploy,published:false}})).status,404);assert.equal(calls,1);
 }
});
