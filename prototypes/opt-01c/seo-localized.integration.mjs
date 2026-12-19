import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {planPartnerContent} from '../../scripts/prepare-city-partner-content.mjs';
import {buildCityDetailRecords} from '../../shared/event-details/city-detail-publication.js';
import {buildFullSourcePreview} from '../../scripts/build-full-source-preview.mjs';
import {readFullSourceBundle} from '../../shared/translations/full-source-bundle.js';
import {createRuntimeReleaseMarker} from '../../shared/translations/catalog-runtime-release.js';
import {createCityTitleBundle} from '../../shared/translations/city-title-bundle.js';
import {readLocalizedRelease,buildLocalizedRelease} from '../../shared/translations/catalog-localized-release.js';
import {catalogPreviewSample} from '../../shared/translations/catalog-translation-preview.js';
import translationPolicy from '../../content/city-translation-policy.json' with {type:'json'};
import {createEventDetailPage} from '../../netlify/functions/event-detail-page.js';
import {chunkCandidate} from './chunked.mjs';
import {createShadowReader} from './shadow-reader.mjs';
import {fingerprint} from '../../scripts/build-indexnow.mjs';
const sourceNow=new Date('2026-12-15T12:00:00Z'),sourceDeploy='abcdefghijkl',sourceStamp=sourceNow.toISOString();
const fullText='Večer nabídne živou hudbu a pestrý program. Návštěvníci uslyší známé skladby v podání hudebního souboru, který představí také další část svého repertoáru v samostatném koncertním vystoupení. '.repeat(20).trim()+' KONEC';
function sourceFixture(provider='smsticket') {
 const providers=['smsticket','colosseumticket','ticketmaster'];
 const item={id:'smsticket-full-1',provider:'smsticket',city:'praha',country:'CZ',actualCity:'Praha',venue:'Sál',title:'Koncert test',category:'concert',date:'2027-01-10',time:'19:00',startDate:'2027-01-10T19:00:00+01:00',observedAt:sourceStamp,tickets:'https://www.smsticket.cz/event?a_box=test',price:null};
 if(provider!=='smsticket')Object.assign(item,{id:provider+'-test-content',provider,tickets:provider==='ticketmaster'?'/.netlify/functions/tmOutbound?to=https%3A%2F%2Fwww.ticketmaster.cz%2Fevent&eid=ticketmaster-test-content':'https://colosseumticket.cz/event?a_box=test'});
 const city={slug:'praha',sources:Object.fromEntries(providers.map(p=>[p,sourceStamp])),items:[item]};
 const rights={version:1,productionEnabled:false,ownerConfirmed:true,confirmedAt:sourceStamp,providers:Object.fromEntries(providers.map(p=>[p,{descriptions:true,artwork:true}]))};
 const feeds={smsticket:{events:[{id:item.id,partner:item.provider,description:{cs:fullText.slice(0,800)},image:'https://www.smsticket.cz/cdn/events/a.jpg'}]},colosseumticket:{events:[]},ticketmaster:{events:[]}};
 if(provider!=='smsticket'){feeds.smsticket.events=[];feeds[provider].events=[{id:item.id,partner:provider,description:{cs:provider==='ticketmaster'?'Enjoy the unforgettable evening with your friends and family. The performance will feature music from their favourite composers throughout this concert. Tickets are available. The audience will enjoy this experience with their friends.':fullText.slice(0,800)},image:provider==='ticketmaster'?'https://s1.ticketm.net/a.jpg':'https://www.datocms-assets.com/123/photo.jpg',...(provider==='ticketmaster'?{catalogSourceLanguage:'en',descriptionSourceLanguage:'en',descriptionSourceKey:'cs'}:{})}];}
 const material=planPartnerContent([city],feeds,rights,sourceNow);
 const manifest={version:2,enabled:true,entries:material.entries};
 const snapshot=buildCityDetailRecords(manifest,[city],sourceNow,{partnerContentById:material.byId});
 return {manifest,snapshot,feeds,fullSms:new Map(provider==='smsticket'?[[item.id,fullText]]:[]),now:sourceNow,deployId:sourceDeploy,id:item.id};
}

import {prepareDailyLocalization} from './daily-source-adapter.mjs';
import {rebuildDailyLocalization} from './daily-localization.mjs';
const langs=['cs','en','de','sk','pl','hu'];
const shell=l=>'<!doctype html><html lang="'+l+'"><head><!--AJSEE_EVENT_HEAD--></head><body><header class="site-header"><nav></nav></header><!--AJSEE_EVENT_BODY--></body></html>';
const cached='Enjoy an unforgettable evening with your friends. The performance will feature music from their favourite composers throughout this concert. The audience will enjoy this experience.';
for(const provider of ['smsticket','colosseumticket','ticketmaster'])test('localized shadow parity: '+provider,async t=>{
 const x=sourceFixture(provider),dir=await mkdtemp(join(tmpdir(),'opt-seo-p-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 await buildFullSourcePreview({...x,dir});
 const bundle=JSON.parse(await readFile(join(dir,'sources.json'),'utf8'));
 const fullSourcesById=readFullSourceBundle({...x,bundle});
 const record=x.snapshot.records[0],approval=x.manifest.entries[0],source=fullSourcesById.get(record.id);
 assert.ok(source,'verified private source');
 const sample=catalogPreviewSample({record,approval,source,lang:'en',translationPolicy,now:x.now});
 const rows=provider==='smsticket'?[{slot:'detail-'+sample.key,data:{key:sample.key,targetLanguage:'en',status:'complete',description:cached}}]:[];
 const {release}=buildLocalizedRelease({...x,fullSourcesById,translationPolicy,makeSample:catalogPreviewSample,rows});
 const {bundle:titles}=createCityTitleBundle(x);
 // Rebuild using existing cache evidence only; never invoke a translator.
 const args={...x,fullSourcesById,translationPolicy,makeSample:catalogPreviewSample};
 const rebuilt=buildLocalizedRelease({...args,v2Records:release.migration});
 assert.deepEqual(rebuilt.release,release);
 const daily=rebuildDailyLocalization({...x,bundle,translationPolicy,previous:{'localized-release.json':JSON.stringify(release)}});
 assert.deepEqual(JSON.parse(daily.protectedFiles['localized-release.json']),release);
 assert.deepEqual(JSON.parse(daily.protectedFiles['title-sources.json']),titles);
 assert.equal(daily.summary.translationCalls,0);
 assert.deepEqual(JSON.parse(daily.protectedFiles['runtime-release.json']),createRuntimeReleaseMarker({...x,release,bundle,titles,mode:'rehearsal'}));
 assert.throws(()=>rebuildDailyLocalization({...x,bundle,translationPolicy,previous:{'localized-release.json':'{}'}}),/Verified previous localization required/);
 assert.equal(rebuilt.summary.translationCalls,0);
 const clusters=readLocalizedRelease({...args,release});
 if(provider==='smsticket'){
  assert.equal(clusters.get(record.slug).variants.get('en').description,cached);
  const changed=structuredClone(source);
  changed.sourceText+=' Nový program.';
  changed.partner[changed.sourceLanguage]=changed.sourceText;
  const changedSources=new Map(fullSourcesById);changedSources.set(record.id,changed);
  const changedArgs={...args,fullSourcesById:changedSources};
  assert.throws(()=>readLocalizedRelease({...changedArgs,release}),/Release source mismatch/);
  const next=buildLocalizedRelease({...changedArgs,v2Records:release.migration});
  assert.equal(next.summary.translationCalls,0);
  assert.ok(!next.release.entries.some(e=>e.variants.en?.kind==='cached'));
  assert.equal(next.summary.unmatchedV2Records,1);
 }
 // Exercise independent source reconstruction with identical source content.
 const nextSnapshot=structuredClone(x.snapshot);
 const nextDir=await mkdtemp(join(tmpdir(),'opt-daily-cache-'));t.after(()=>rm(nextDir,{recursive:true,force:true}));
 // Rebuild the private source bundle independently rather than trusting candidate cache.
 await buildFullSourcePreview({...x,dir:nextDir});
 const nextBundle=JSON.parse(await readFile(join(nextDir,'sources.json'),'utf8'));
 const nextDaily=rebuildDailyLocalization({...x,snapshot:nextSnapshot,bundle:nextBundle,translationPolicy,previous:{'localized-release.json':JSON.stringify(release)}});
 assert.deepEqual(JSON.parse(nextDaily.protectedFiles['localized-release.json']),release);
 assert.equal(nextDaily.summary.translationCalls,0);
 const prepared=await prepareDailyLocalization({planned:{manifest:x.manifest,snapshot:x.snapshot},previous:{'localized-release.json':JSON.stringify(release)},input:{feeds:x.feeds,fullSms:x.fullSms},now:x.now,deployId:x.deployId,translationPolicy});
 assert.deepEqual(prepared.protectedFiles,nextDaily.protectedFiles);
 assert.equal(prepared.summary.translationCalls,0);
 await assert.rejects(prepareDailyLocalization({planned:{manifest:x.manifest,snapshot:x.snapshot},input:{feeds:x.feeds},now:x.now,deployId:x.deployId,translationPolicy}),/Full SMS source map required/);
 const marker=createRuntimeReleaseMarker({...x,release,bundle,titles,mode:'production'});
 const privateFiles={'runtime-release.json':marker,'production-candidate.json':release,'sources.json':bundle,'titles.json':titles};
 const mapping={'runtime-release.json':'runtime-release.json','production-candidate.json':'localized-release.json','sources.json':'full-sources.json','titles.json':'title-sources.json'};
 const files=Object.fromEntries(['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','sitemap.xml','indexnow-manifest.json','history.json','refresh-status.json'].map(n=>[n,n.endsWith('.xml')?'<urlset/>':'{}']));
 files['catalog.json']=JSON.stringify(x.snapshot);files['approvals.json']=JSON.stringify(x.manifest);
 for(const [n,v] of Object.entries(privateFiles))files[mapping[n]]=JSON.stringify(v);
 const candidate=chunkCandidate(files),blobs=new Map([['manifest/'+candidate.id,candidate.manifest],...[...candidate.blocks].map(([h,v])=>['block/'+h,v])]);
 const open=()=>createShadowReader({cacheBytes:0,blobs:{async getWithMetadata(k){return blobs.has(k)?{data:blobs.get(k)}:null;}},readPointer:async()=>({id:candidate.id,revision:1})}).open();
 const session=await open();
 const opts={publication:x.manifest,policy:{productionEnabled:false},now:()=>x.now,runtimeEnv:{AJSEE_ATE_PUBLIC_RELEASE:'true',AJSEE_ATE_SIX_LANGUAGE_UI:'true',AJSEE_ATE_DEMAND_ENABLED:'false',AJSEE_TRANSLATION_ENABLED:'false'},getStoreFn:()=>({getWithMetadata:async()=>null,setJSON:()=>assert.fail('write forbidden')}),previewOptions:{fetchImpl:()=>assert.fail('transport forbidden')}};
 const context={site:{name:'ajsee-demo'},deploy:{id:x.deployId,context:'production',published:true}};
 const handler=s=>createEventDetailPage({...opts,loadAsset:n=>n==='catalog.json'?(s?s.read(n):files[n]):shell(n.slice(0,2)),loadLocalizedAsset:n=>s?s.read(mapping[n]):JSON.stringify(privateFiles[n])});
 const baseline=handler(null),shadow=handler(session),route=l=>'https://ajsee.cz'+(l==='cs'?'':'/'+l)+'/udalosti/'+record.slug+'/';
 const response=async(h,url,method)=>{const r=await h(new Request(url,{method}),context);return {status:r.status,headers:[...r.headers],body:await r.text()};};
 for(const lang of langs)for(const method of ['GET','HEAD']){
  const url=route(lang),a=await response(baseline,url,method),b=await response(shadow,url,method);
  assert.equal(a.status,200,provider+' '+lang);assert.deepEqual(b,a);
  if(method==='HEAD'){assert.equal(a.body,'');continue;}
  const dom=new JSDOM(a.body);try{
   const d=dom.window.document;assert.equal(d.documentElement.lang,lang);
   assert.equal(d.querySelector('.detail-cta').getAttribute('href'),(provider==='smsticket'?'https://www.smsticket.cz/event?a_box=test':provider==='colosseumticket'?'https://colosseumticket.cz/event?a_box=test':'/.netlify/functions/tmOutbound?to=https%3A%2F%2Fwww.ticketmaster.cz%2Fevent&eid=ticketmaster-test-content'));
   assert.ok(!a.body.includes('approvedContentHash'));assert.ok(!a.body.includes('snapshotHash'));
   if(provider==='smsticket'&&lang==='en')assert.ok(d.body.textContent.includes(cached));
   if(!a.headers.some(([k,v])=>k==='x-robots-tag'&&v.includes('noindex')))assert.equal(fingerprint(b.body,url),fingerprint(a.body,url));
  }finally{dom.window.close();}
 }
 const expected=await response(baseline,route('en'),'GET');
 const part=JSON.parse(candidate.manifest).entries.find(e=>e.name==='full-sources.json').parts[0],key='block/'+part,original=blobs.get(key);
 for(const value of [null,'corrupted']){
  if(value===null)blobs.delete(key);else blobs.set(key,value);
  const broken=handler(await open());assert.equal((await response(broken,route('en'),'GET')).status,503);
  assert.deepEqual(await response(baseline,route('en'),'GET'),expected);
 }
 blobs.set(key,original);
});
