// Synthetic offline rehearsal, not provider requests or a production storage adapter.
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {performance} from 'node:perf_hooks';
import {getHeapStatistics} from 'node:v8';
import {createDailyMemoryBudget} from './daily-memory-budget.mjs';
import {readDailyCheckpoint,writeDailyCheckpoint,E22_RELEASE_DIGESTS} from './daily-isolation.mjs';
import {createHash} from 'node:crypto';
import {parseManifest,readAsset,decodeBlock,hash as assetHash,valid} from './page-storage.mjs';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {CITIES,selectCityCatalog} from '../../scripts/build-city-catalog-preview.mjs';
import {CITY_LANGS,cityLocalePath,cityEventsPath} from '../../scripts/city-locale-copy.mjs';
import {localizeCityPage} from '../../scripts/build-localized-city-pages.mjs';
import {insertHomeCityNavigation} from '../../scripts/city-home-navigation.mjs';
import {fingerprint} from '../../scripts/build-indexnow.mjs';
import {planAutomaticCityPublication} from '../../scripts/plan-automatic-city-publication.mjs';
import {catalogCurrent,renderCatalogRecord} from '../../shared/event-details/catalog-publication.js';
import {cityDetailSlug} from '../../shared/event-details/city-detail-publication.js';
import {changedUrls} from '../../shared/indexnow.js';
import {catalogSeoCluster} from '../../shared/translations/catalog-seo.js';
import {createIsolatedDailyRuntime,createIsolatedRuntimePublication} from './isolated-runtime-publication.mjs';
import {createDailyCatalogPipeline} from './daily-catalog-pipeline.mjs';
import {prepareDailyLocalization} from './daily-source-adapter.mjs';
import {dependentRoutes,prepareDailyDependentHtmlAsync} from './daily-dependent-pages.mjs';
import {createSemanticPublication} from './semantic-publication.mjs';
import {buildDailyArtifactsAsync} from './daily-artifacts.mjs';
import translationPolicy from '../../content/city-translation-policy.json' with {type:'json'};

const size=Number(process.argv[2]);
assert.ok([10,60].includes(size),'Supported synthetic inventory: 10 or 60 per city');
const mode=process.argv[3]??'control',days=Number(process.argv[4]??1);
assert.ok(days===1||(days===4&&size===60&&mode==='phase-checkpoints'),'Longitudinal scenario requires 4 days, full capacity and checkpoints');
const isolation=process.argv[5]===undefined?null:{day:Number(process.argv[5]),path:process.argv[6]};
if(isolation)assert.ok(days===4&&Number.isSafeInteger(isolation.day)&&isolation.day>=0&&isolation.day<4&&typeof isolation.path==='string','Invalid isolated daily worker');
const restored=isolation&&isolation.day>0?await readDailyCheckpoint(isolation.path,isolation.day):null;
const budget=createDailyMemoryBudget({mode,collect:globalThis.gc,samplePeak:()=>process.resourceUsage().maxRSS*1024,heapLimitBytes:getHeapStatistics().heap_size_limit});
console.log('OPT-01F4E21_CONFIG '+JSON.stringify({mode,size,node:process.version,execArgv:process.execArgv,heapLimitBytes:getHeapStatistics().heap_size_limit}));
const initialTime=Date.parse('2026-12-16T12:00:00Z'),DAY=86400000,hash='a'.repeat(64);
let now=new Date(initialTime),stamp=now.toISOString(),day=0;
const providers=['smsticket','colosseumticket','ticketmaster'];
const policy={version:1,productionEnabled:true,ownerConfirmed:true,confirmedAt:'2026-12-15T00:00:00Z',providers:Object.fromEntries(providers.map(p=>[p,{descriptions:true,artwork:true}]))};
const cityConfig={version:1,enabled:true,providers:Object.fromEntries(providers.map(p=>[p,{factualListingsConfirmed:true,rightsRef:'TEST-ONLY',approvedAt:stamp}]))};
const desc='Večer nabídne živou hudbu a pestrý program. Návštěvníci uslyší známé skladby v podání hudebního souboru, který představí také další část svého repertoáru v samostatném koncertním vystoupení.';
const config={deployId:'abcdefghijkl',translationPolicy};
let externalCalls=0;
globalThis.fetch=async()=>{externalCalls++;throw Error('Network forbidden in offline capacity fixture');};
const elapsedStart=performance.now();
function baselineSitemap(history){
 return '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">'+Object.entries(history.pages).map(([url,entry])=>'<url><loc>'+url+'</loc>'+(entry.date?'<lastmod>'+entry.date+'</lastmod>':'')+'</url>').join('')+'</urlset>';
}
 const shell=l=>'<!doctype html><html lang="'+l+'"><head><!--AJSEE_EVENT_HEAD--></head><body><header class="site-header"><div class="header-inner"><nav class="main-nav"><ul></ul></nav></div></header><!--AJSEE_EVENT_BODY--></body></html>';
 const cityShells=new Map(CITY_LANGS.map(l=>[l,shell(l)])),registry={version:1,entries:[]};
 const cityPlan={enabled:true,cities:CITIES.map(c=>({...c,items:[],counts:{concert:0,stage:0,sport:0}})),approvedDetails:new Map(),additionalDetails:new Map()};
 const baseHtml={};
 let setupPages=0;
 for(const r of restored?[]:dependentRoutes){
  if(++setupPages%4===0)await yieldTurn();
  budget.checkpoint({phase:"setup-pages",processed:setupPages});
  if(r.kind==='guide'){baseHtml[r.url]=localizeCityPage(shell(r.lang),cityPlan.cities.find(c=>c.slug===r.city),{lang:r.lang});continue;}
  const href=l=>'https://ajsee.cz'+(r.kind==='home'?(l==='cs'?'/':'/'+l+'/'):cityEventsPath(l));
  const links=[...CITY_LANGS,'x-default'].map(l=>'<link rel="alternate" hreflang="'+l+'" href="'+href(l==='x-default'?'cs':l)+'"/>').join('');
  const tips=r.kind==='home'?'<div id="eventsList"></div><script id="home-featured-data" type="application/json">{}</script>':'<div id="eventsList"><div data-events-static><div class="events-list"></div></div></div><script id="events-static-data" type="application/json">{}</script>';
  const dom=new JSDOM('<html lang="'+r.lang+'"><head><title>Fixture</title><link rel="canonical" href="'+r.url+'"/>'+links+'</head><body><main><h1>Fixture</h1><section class="home-partners--tickets"><p>Static editorial</p></section>'+tips+'<script data-city-overview-i18n></script></main></body></html>',{url:r.url});
  try{
   const doc=dom.window.document;insertHomeCityNavigation(doc,cityPlan.cities,r.lang);
   for(const [i,card] of [...doc.querySelectorAll('.city-card')].entries())for(const a of card.querySelectorAll('.city-name-link,.city-photo-link,.city-action')){a.setAttribute('href',cityLocalePath(CITIES[i].slug,r.lang));a.hreflang=r.lang;}
   baseHtml[r.url]=dom.serialize();
  }finally{dom.window.close();}
 }
 const priorPages={};let setupHashed=0;
 for(const [url,html] of Object.entries(baseHtml)){
  priorPages[url]={hash:fingerprint(html,url),date:'2026-12-14'};
  if(++setupHashed%4===0)await yieldTurn();
  budget.checkpoint({phase:"setup-fingerprints",processed:setupHashed});
 }
 priorPages['https://ajsee.cz/blog/editorial-fixture/']={hash,date:'2026-12-13'};
 const history={version:2,deployId:'dep-base',publishedAt:'2026-12-15T11:00:00Z',pages:priorPages,retired:{},cityRegistry:registry};
 const previous={'history.json':JSON.stringify(history),'registry.json':JSON.stringify(registry),'sitemap.xml':baselineSitemap(history),'indexnow-manifest.json':JSON.stringify({version:1,pages:Object.fromEntries(Object.entries(priorPages).map(([url,e])=>[url,e.hash]))})};

const baseFiles=restored?null:{...previous,'dependent-pages.json':JSON.stringify({version:1,html:baseHtml}),'catalog.json':JSON.stringify({version:1,records:[],cityRegistry:registry}),'approvals.json':'{"version":2,"enabled":true,"entries":[]}','refresh-status.json':'{"version":1}','localized-release.json':'{"version":1,"migration":[]}','full-sources.json':'{}','title-sources.json':'{}'};
// Keep the initial fixture byte-for-byte identical. Later days use a rolling
// inventory; a visible occurrence is replaced for one day, then returns.
const replacementIds=new Set(restored?.replacementIds),driftIds=new Set(restored?.driftIds);
function sourcesForDay(offset,{mutate=true}={}){
 const rows=CITIES.flatMap(c=>Array.from({length:size},(_,j)=>{
  const i=j+offset,partner=c.country==='SK'||i%2===1?'colosseumticket':'smsticket';
  const date=new Date(initialTime+(i+1)*DAY).toISOString().slice(0,10);
  const id=partner+'-e18-'+c.slug+'-'+i;
  return {id:mutate&&offset===1&&replacementIds.has(id)?id+'-replacement':id,partner,sourceMarket:c.country,title:{cs:'Koncert '+c.name+' '+i+(mutate&&offset===2&&driftIds.has(id)?' změněný název':'')},description:{cs:desc},date,time:'19:00',datetime:date+'T19:00:00',location:{city:c.name,country:c.country},venue:{name:'Sál',city:c.name},image:partner==='smsticket'?'https://www.smsticket.cz/cdn/events/a.jpg':'https://www.datocms-assets.com/123/photo.jpg',tickets:partner==='smsticket'?'https://www.smsticket.cz/event?a_box=test':'https://colosseumticket.'+c.country.toLowerCase()+'/event?a_box=test',categories:['Hudba'],category:'music',taxonomy:{domains:['music'],eventTypes:['concert'],genres:[]}};
 }));
 const events=p=>rows.filter(r=>r.partner===p),sms=events('smsticket'),col=events('colosseumticket');
 const observed=new Date(initialTime+offset*DAY),observedStamp=observed.toISOString();
 const feeds={smsticket:{events:sms,count:sms.length,syncedAt:observedStamp,lastSyncAttemptAt:observedStamp,lastSyncStatus:'ok'},colosseumticket:{events:col,count:col.length,generatedAt:observedStamp,markets:Object.fromEntries(['CZ','SK'].map(country=>[country,{market:country,sourceUrl:'https://example.test/'+country,count:col.filter(r=>r.sourceMarket===country).length,generatedAt:observedStamp}]))},ticketmaster:{events:[],count:0,coverage:Object.fromEntries(CITIES.map(c=>[c.slug,{state:'ok',observedAt:observedStamp}]))}};
 const cities=selectCityCatalog(feeds,{now:observed,includeInventory:true});
 assert.ok(cities.every(c=>c.inventory.length===size&&c.items.length===Math.min(size,50)),JSON.stringify(cities.map(c=>[c.slug,c.inventory.length,c.items.length,c.rejectedByProvider])));
 const tips=sms.slice(0,6);
 const homeSnapshot={version:1,generatedAt:observedStamp,policy:{},events:tips,recommendedIds:tips.map(x=>x.id),sources:Object.fromEntries(['smsticket','colosseumticket','ticketmaster-CZ','ticketmaster-SK','ticketmaster-AT'].map(p=>[p,{state:'ok',observedAt:observedStamp}]))};
 return {cities,feeds,fullSms:new Map(sms.map(r=>[r.id,desc.repeat(8)])),dependents:{cityConfig,baseHtml,cityShells,homeSnapshot,translations:Object.fromEntries(CITY_LANGS.map(l=>[l,{}]))}};
}
let input=restored?null:sourcesForDay(0),expectedCurrent=6*Math.min(size,50);
if(days>1&&!restored){
 const next=sourcesForDay(1,{mutate:false});
 for(const c of input.cities){
  const following=new Set(next.cities.find(x=>x.slug===c.slug).items.map(x=>x.id));
  const eligible=c.items.filter(x=>following.has(x.id)&&Date.parse(x.date+'T12:00:00Z')>=initialTime+8*DAY);
  assert.ok(eligible.length>=2,'Need distinct previously published future identities');
  replacementIds.add(eligible[0].id);driftIds.add(eligible[1].id);
 }
 assert.equal(replacementIds.size,6);assert.equal(driftIds.size,6);
}
const values=restored?.values??new Map();let pointer=restored?.pointer??null,cas=restored?.cas??0;
const counters={gets:0,sets:0,readBytes:0,writeBytes:0};
// Bound accounting memory to stored keys; never retain payloads as cache keys.
const byteSizes=new Map();
const bytes=(key,value)=>{
 if(byteSizes.has(key))return byteSizes.get(key);
 const n=Buffer.byteLength(JSON.stringify(value));byteSizes.set(key,n);return n;
};
function sumStoredBytes(){let total=0;for(const [key,value] of values)total+=bytes(key,value);return total;}
const storage={key:'opt-01e3g-test:f4e18-daily-fixture:active',blobs:{
 getWithMetadata:async(k,o)=>{assert.equal(o.consistency,'strong');counters.gets++;if(!values.has(k))return null;const data=values.get(k);counters.readBytes+=bytes(k,data);return {data};},
 setJSON:async(k,v,o)=>{assert.equal(o.onlyIfNew,true);counters.sets++;if(values.has(k))return {modified:false};values.set(k,v);counters.writeBytes+=bytes(k,v);return {modified:true};}},
 redis:{get:async()=>pointer,eval:async(_s,_k,[old,value])=>{cas++;if(JSON.stringify(pointer??{id:null,revision:0})!==old)return 0;pointer=JSON.parse(value);return 1;}}};
const deployProbe=process.argv[7]==='deploy-probe';
if(deployProbe){
 assert.equal(isolation?.day,3);
 const {connectProbe}=await import('./e34-client.mjs');
 connectProbe(storage,values,counters,()=>{cas++;});
}
const scopedNamespace='opt-01e3g-test:f4e18-daily-fixture';
const scopedBlobs={getWithMetadata:(key,opts)=>{assert.ok(key.startsWith(scopedNamespace+'/'));return storage.blobs.getWithMetadata(key.slice(scopedNamespace.length+1),opts);},set:(key,value,opts)=>{assert.ok(key.startsWith(scopedNamespace+'/'));return storage.blobs.setJSON(key.slice(scopedNamespace.length+1),JSON.parse(value),opts);}};
const scopedRedis={get:key=>{assert.equal(key,storage.key);return storage.redis.get(key);},eval:(script,keys,args)=>{assert.deepEqual(keys,[storage.key]);return storage.redis.eval(script,keys,args);}};
const seedOptions={validateBaseline:async files=>baseFiles!==null&&Object.entries(baseFiles).every(([k,v])=>files[k]===v),validateLocalized:async()=>false,renderEvidence:async()=>assert.fail('unexpected seed rendering')};
const scoped=!deployProbe;
const runtimeSeed=scoped?createIsolatedRuntimePublication({blobs:scopedBlobs,redis:scopedRedis,namespace:scopedNamespace,...seedOptions}):null;
const seed=runtimeSeed?.publication??createSemanticPublication({...storage,...seedOptions});
if(!restored){budget.checkpoint({phase:'seed',processed:1});
 const base=await seed.stage(baseFiles);assert.equal(await seed.activate(base,{id:null,revision:0}),true);}
const start=performance.now(),cpu=process.cpuUsage(),rssAtRefreshStart=process.memoryUsage().rss;
let evidenceBuilds=restored?.evidenceBuilds??0,context='prepare',lastPhase=null;
const memoryProfile={},tailPeaks=[];
// Pure measurement at transaction boundaries: unlike existing phase
// checkpoints, these samples do not invoke the collector or modify the test.
function tailSample(phase){
 const m=process.memoryUsage();
 tailPeaks.push({day:day+1,phase,rssBytes:m.rss,heapUsedBytes:m.heapUsed,externalBytes:m.external,arrayBufferBytes:m.arrayBuffers,heapTotalBytes:m.heapTotal,nonHeapRssEstimateBytes:Math.max(0,m.rss-m.heapTotal),processPeakRssBytes:process.resourceUsage().maxRSS*1024});
}
function progress({phase,processed}){
 const key=context+'/'+phase,m=process.memoryUsage(),maxRSS=process.resourceUsage().maxRSS*1024;
 budget.checkpoint({phase:key,processed});
 const row=memoryProfile[key]??={samples:0,peakRssBytes:0,peakHeapUsedBytes:0,peakHeapTotalBytes:0,peakExternalBytes:0,peakArrayBufferBytes:0,peakNonHeapRssEstimateBytes:0,processPeakRssBytes:0};
 row.samples++;row.peakRssBytes=Math.max(row.peakRssBytes,m.rss);row.peakHeapUsedBytes=Math.max(row.peakHeapUsedBytes,m.heapUsed);row.processPeakRssBytes=Math.max(row.processPeakRssBytes,maxRSS);
 row.peakHeapTotalBytes=Math.max(row.peakHeapTotalBytes,m.heapTotal);row.peakExternalBytes=Math.max(row.peakExternalBytes,m.external);row.peakArrayBufferBytes=Math.max(row.peakArrayBufferBytes,m.arrayBuffers);row.peakNonHeapRssEstimateBytes=Math.max(row.peakNonHeapRssEstimateBytes,m.rss-m.heapTotal);
 if(lastPhase!==key||processed%48===1)console.log('OPT-01F4E20_PHASE '+JSON.stringify({phase:key,processed,rssBytes:m.rss,heapUsedBytes:m.heapUsed,heapTotalBytes:m.heapTotal,externalBytes:m.external,arrayBufferBytes:m.arrayBuffers,nonHeapRssEstimateBytes:Math.max(0,m.rss-m.heapTotal),processPeakRssBytes:maxRSS,elapsedMs:Math.round(performance.now()-start)}));
 lastPhase=key;
}
async function evidence(previous,planned=null,localization=null,dependentHtml=undefined){
 evidenceBuilds++;context="evidence-"+evidenceBuilds;
 progress({phase:"start",processed:1});
 planned??=planAutomaticCityPublication(input.cities,input.feeds,policy,JSON.parse(previous['history.json']),now);
 assert.equal(planned.stats.current,expectedCurrent);
 const local=localization??await prepareDailyLocalization({planned,previous,input,now,...config});
 assert.equal(local.summary.translationCalls,0);
 progress({phase:"planner-localization",processed:1});
 dependentHtml??=await prepareDailyDependentHtmlAsync({previous,planned,input,localization:local,now},progress);
 assert.equal(Object.keys(dependentHtml).length,48);
 const html={},affiliate={},clusters=[];
 let rendered=0;
 for(const record of planned.snapshot.records){
  const approval=planned.manifest.entries.find(a=>a.id===record.id);
  if(!catalogCurrent(record,approval,now))continue;
  const cluster=catalogSeoCluster(record.slug,new Map([['cs',{}]]));
  const verified=local.clusters.get(record.slug);
  if(verified)assert.deepEqual(verified.sitemapCandidates,cluster.sitemapCandidates);
  clusters.push(cluster);
  const url=cluster.sitemapCandidates[0].loc;
  html[url]=renderCatalogRecord(shell('cs'),record,approval,now).html;
  affiliate[url]=[record.event.tickets];
  if(++rendered%16===0){await yieldTurn();progress({phase:"detail-render",processed:rendered});}
 }
 progress({phase:"detail-render",processed:rendered});
 const publicationId='daily-e18-'+size+(day===0?'':'-day-'+day);
 const files=await buildDailyArtifactsAsync({planned,previous,observedAt:stamp,publicationId,html,clusters,protectedFiles:local.protectedFiles,dependentHtml},progress);
 progress({phase:"artifacts-complete",processed:1});
 return {files,html,clusters,affiliate,dependentHtml,renderedPages:JSON.parse(files['indexnow-manifest.json']).pages,renderedHistoryPages:Object.fromEntries(Object.entries(JSON.parse(files['history.json']).pages).map(([url,value])=>[url,value.hash])),observedAt:stamp,publicationId};
}
const pipelineOptions={onProgress:progress,clock:()=>+now,policy,loadSources:async()=>input,localization:config,buildArtifacts:async({previous,planned,localization,dependentHtml})=>(await evidence(previous,planned,localization,dependentHtml)).files,renderEvidence:async(_next,previous)=>evidence(previous),rebuild:async previous=>{const e=await evidence(previous);context="final-semantic-gate";return e;},validateBaseline:async()=>false,validate:async()=>true};
const runtime=scoped?createIsolatedDailyRuntime({blobs:scopedBlobs,redis:scopedRedis,namespace:scopedNamespace,...pipelineOptions}):null;
const pipeline=runtime?{...runtime,pointer:seed.pointer}:createDailyCatalogPipeline({storage,...pipelineOptions});
const initialRun='e'.repeat(32);
// Preserve the exact sorted JSON byte stream without allocating a full-release string.
const digestFiles=files=>{
 const hash=createHash('sha256');hash.update('[');
 let first=true;
 for(const entry of Object.entries(files).sort(([a],[b])=>a.localeCompare(b))){
  if(!first)hash.update(',');
  hash.update(JSON.stringify(entry));first=false;
 }
 return hash.update(']').digest('hex');
};
// Independently verify every logical asset, retaining only assertion inputs.
async function readCapacityRelease(){
 if(deployProbe){const active=await seed.read();return {...active,artifactDigest:digestFiles(active.files)};}
 const p=await seed.pointer();assert.ok(valid(p.id));
 const manifest=(await storage.blobs.getWithMetadata('manifest/'+p.id,{consistency:'strong',type:'json'}))?.data;
 assert.equal(typeof manifest,'string');assert.equal(assetHash(manifest),p.id);
 const parsed=parseManifest(manifest),files=Object.create(null);
 const keep=new Set(['history.json','registry.json','indexnow-manifest.json','catalog.json','daily-ledger.json','sitemap.xml']);
 const digest=createHash('sha256');digest.update('[');let first=true;
 for(const [name,entry] of [...parsed.entries].sort(([a],[b])=>a.localeCompare(b))){
  const value=await readAsset(entry,async id=>decodeBlock((await storage.blobs.getWithMetadata('block/'+id,{consistency:'strong',type:'json'}))?.data));
  if(!first)digest.update(',');first=false;
  digest.update(JSON.stringify([name,value]));
  if(keep.has(name))files[name]=value;
 }
 assert.deepEqual(await seed.pointer(),p);
 return {id:p.id,manifest,files,artifactDigest:digest.update(']').digest('hex')};
}
const detailUrl=id=>'https://ajsee.cz/udalosti/'+cityDetailSlug(id)+'/';
const e19Digest={10:'d7f937269e759df2a1a29fb971ee3825c3b680eeb4155e12d9d1c3982b7282a4',60:'70e7b26d7bde244174c514496145c269c44f19796c3d2652b28fd8431c1d6cb7'}[size];
let priorRegistry=registry,priorIndex=baseFiles?JSON.parse(baseFiles['indexnow-manifest.json']).pages:null;
if(restored){
 // The persisted pointer must be readable through the original strong-read
 // adapter; compare the complete logical prior release with E22 before reuse.
 const active=await readCapacityRelease();assert.equal(active.id,restored.pointer.id);
 assert.equal(active.artifactDigest,E22_RELEASE_DIGESTS[isolation.day-1],'Checkpoint previous release parity');
 priorRegistry=JSON.parse(active.files['registry.json']);priorIndex=JSON.parse(active.files['indexnow-manifest.json']).pages;
 budget.checkpoint({phase:'restored-baseline',processed:1});
}
const reports=[];
async function runDay(){
 const run=day===0?initialRun:day.toString(16).padStart(32,'0');
 const oldIds=new Set(priorRegistry.entries.map(x=>x.id));
 const selected=new Set(input.cities.flatMap(c=>c.items.map(x=>x.id)));
 const inventory=new Set(input.cities.flatMap(c=>c.inventory.map(x=>x.id)));
 const registered=new Set([...oldIds,...selected]); // All archives are younger than 90 days in these four cycles.
 const current=new Set([...registered].filter(id=>inventory.has(id)&&!(day===2&&driftIds.has(id))));
 expectedCurrent=current.size;
 assert.equal(selected.size,6*Math.min(size,50));assert.ok(expectedCurrent>=selected.size-6);
 const pinned=runtime?await runtime.open():null;
 const pinnedCatalog=pinned?await pinned.read('catalog.json'):null;
 const previousPointer=await pipeline.pointer(),before={...counters},startDay=performance.now(),beforeEvidence=evidenceBuilds;
 if(day===2){
  const correct=input,sets=counters.sets,attempts=cas;
  try{const feeds={...input.feeds};delete feeds.ticketmaster;input={...input,feeds};
   await assert.rejects(pipeline.refresh(run),/Missing provider: ticketmaster/);
  }finally{input=correct;}
  assert.deepEqual(await pipeline.pointer(),previousPointer);assert.equal(counters.sets,sets);assert.equal(cas,attempts);
  assert.equal((await pipeline.inspect(run)).completed,false);
 }
 context='day-'+day+'/prepare';
 let result;
 if(deployProbe){
  await assert.rejects(pipeline.refresh(run),/E34 lost acknowledgement/);
  assert.equal((await pipeline.inspect(run)).completed,true);
  const recovered=await pipeline.pointer();
  assert.equal(recovered.revision,previousPointer.revision+1);
  result={status:'activated',id:recovered.id};
 }else result=await pipeline.refresh(run);
 assert.equal(result.status,'activated');
 tailSample('activation-returned');
 const refreshMs=Math.round(performance.now()-startDay),refreshIO=Object.fromEntries(Object.keys(counters).map(k=>[k,counters[k]-before[k]]));
 const currentPointer=await pipeline.pointer();assert.equal(currentPointer.revision,day+2);assert.equal(currentPointer.id,result.id);assert.equal(cas,day+2);
 assert.equal(evidenceBuilds-beforeEvidence,3);
 const sets=counters.sets;assert.equal((await pipeline.refresh(run)).status,'already-covered');assert.equal(counters.sets,sets);assert.equal(cas,day+2);
 if(day>0){assert.equal((await pipeline.refresh(initialRun)).status,'already-covered');assert.equal(counters.sets,sets);assert.equal(cas,day+2);}
 assert.equal((await pipeline.inspect(run)).completed,true);
 tailSample('idempotency-and-ledger-verified');
 const active=await readCapacityRelease();
 if(runtime){const latest=await runtime.open();assert.equal(latest.id,active.id);assert.equal(await latest.read('catalog.json'),active.files['catalog.json']);assert.equal(await latest.read('sitemap.xml'),active.files['sitemap.xml']);assert.equal(await pinned.read('catalog.json'),pinnedCatalog);}
 const nextHistory=JSON.parse(active.files['history.json']),pages=JSON.parse(active.files['indexnow-manifest.json']).pages;
 tailSample('active-release-read');
 const nextRegistry=JSON.parse(active.files['registry.json']),snapshot=JSON.parse(active.files['catalog.json']),ledger=JSON.parse(active.files['daily-ledger.json']);
 assert.equal(JSON.parse(active.manifest).parent,previousPointer.id);
 assert.equal(ledger.runs.length,day+1);assert.equal(ledger.runs.at(-1).runId,run);
 assert.equal(nextHistory.publishedAt,stamp);assert.deepEqual(nextRegistry,nextHistory.cityRegistry);
 assert.deepEqual(new Set(nextRegistry.entries.map(x=>x.id)),registered);
 assert.deepEqual(new Set(nextHistory.cityDetailRoutes),new Set([...registered].map(cityDetailSlug)));
 for(const old of priorRegistry.entries)assert.deepEqual(nextRegistry.entries.find(x=>x.id===old.id),old,'Published identity must not drift');
 for(const entry of nextRegistry.entries.filter(x=>!oldIds.has(x.id)))assert.equal(entry.firstApprovedAt,stamp);
 assert.deepEqual(new Set(snapshot.records.filter(x=>x.state==='current').map(x=>x.id)),current);
 assert.equal(snapshot.records.length,registered.size);
 assert.equal(Object.keys(pages).length,49+current.size);
 for(const id of registered){
  const url=detailUrl(id),isCurrent=current.has(id);
  assert.equal(Object.hasOwn(pages,url),isCurrent);assert.equal(Object.hasOwn(nextHistory.pages,url),isCurrent);
  assert.equal(active.files['sitemap.xml'].includes('<loc>'+url+'</loc>'),isCurrent);
 }
 assert.deepEqual(nextHistory.pages['https://ajsee.cz/blog/editorial-fixture/'],priorPages['https://ajsee.cz/blog/editorial-fixture/']);
 assert.equal(externalCalls,0);
 const changed=changedUrls(priorIndex,pages),removed=Object.keys(priorIndex).filter(u=>!Object.hasOwn(pages,u)),added=Object.keys(pages).filter(u=>!Object.hasOwn(priorIndex,u));
 assert.ok([...removed,...added].every(u=>changed.includes(u)));
 if(day===1){for(const id of replacementIds){assert.ok(removed.includes(detailUrl(id)));assert.ok(added.includes(detailUrl(id+'-replacement')));}}
 if(day===2){for(const id of replacementIds){assert.ok(added.includes(detailUrl(id)));assert.ok(removed.includes(detailUrl(id+'-replacement')));}for(const id of driftIds)assert.ok(removed.includes(detailUrl(id)));}
 if(day===3)for(const id of driftIds)assert.ok(added.includes(detailUrl(id)));
 tailSample('before-release-digest');
 const artifactDigest=active.artifactDigest;
 tailSample('after-release-digest');
 if(day===0)assert.equal(artifactDigest,e19Digest,'E19 exact full-release parity');
 if(isolation)assert.equal(artifactDigest,E22_RELEASE_DIGESTS[day],'E22 exact full-release parity for every isolated day');
 if(deployProbe){
  await assert.rejects(pipeline.restore(previousPointer.id),/Unsafe restore:/);
  assert.deepEqual(await pipeline.pointer(),currentPointer);
  console.log('E34_VERIFIED lost-ack-recovered duplicate-skipped incompatible-restore-rejected');
 }
 priorRegistry=nextRegistry;priorIndex=pages;
 return {day:day+1,stamp,refreshMs,refreshIO,artifactDigest,selected:selected.size,details:current.size,held:registered.size-current.size,registered:registered.size,knownRoutes:nextHistory.cityDetailRoutes.length,indexedUrls:Object.keys(pages).length,added:added.length,removed:removed.length,changed:changed.length,storedObjects:values.size,storedBytes:sumStoredBytes(),revision:currentPointer.revision,ledger:ledger.runs.length,evidenceBuilds:evidenceBuilds-beforeEvidence,missingProviderRejected:day===2};
}
for(day=isolation?.day??0;day<(isolation?isolation.day+1:days);day++){
 now=new Date(initialTime+day*DAY);stamp=now.toISOString();
 if(day>0)input=sourcesForDay(day);
 const report=await runDay();
 tailSample('day-report-complete');
 // The previous run's rendered output is no longer retained by the test driver.
 // RSS is a high-water mark over this entire process; retained heap is sampled
 // after the collector and includes the simulated immutable object store.
 await yieldTurn();budget.checkpoint({phase:'day-'+day+'/post-verification',processed:1});
 tailSample('post-verification-checkpoint');
 const m=process.memoryUsage();Object.assign(report,{postCheckpointHeapBytes:m.heapUsed,postCheckpointRssBytes:m.rss,processPeakRssBytes:process.resourceUsage().maxRSS*1024});
 reports.push(report);console.log('OPT-01F4E22_DAY '+JSON.stringify(report));
}
if(isolation){
 tailSample('before-checkpoint-write');
 await writeDailyCheckpoint(isolation.path,{nextDay:isolation.day+1,pointer:await pipeline.pointer(),cas,evidenceBuilds,replacementIds,driftIds,values});
 tailSample('after-checkpoint-write');
 await yieldTurn();budget.checkpoint({phase:'checkpoint-written',processed:1});
 tailSample('checkpoint-written');
 const memoryBudget=budget.result();
 console.log('OPT-01F4E23_WORKER '+JSON.stringify({integrity:'pass',pid:process.pid,day:isolation.day+1,cas,evidenceBuilds,externalCalls,translationCalls:0,elapsedMs:Math.round(performance.now()-elapsedStart),...memoryBudget,tailPeaks,phasePeaks:Object.entries(memoryProfile).map(([phase,m])=>({phase,...m})).sort((a,b)=>b.peakRssBytes-a.peakRssBytes).slice(0,8),report:reports[0]}));
 assert.equal(memoryBudget.withinBudget,true,'Process peak RSS must be below 1 GiB');
 if(deployProbe)process.disconnect();
}else{
const first=reports[0],used=process.cpuUsage(cpu);
// Keep the E18/E21 single-day log contract and exact artifact parity for regression comparisons.
if(days===1){
 console.log('OPT-01F4E18_DAILY '+JSON.stringify({status:'pass',scope:'offline synthetic fixture, real planner/localization/renderer/SEO/semantic CAS; local storage simulation',inventoryPerCity:size,inventory:6*size,selected:first.selected,details:first.details,dependentPages:48,indexedUrls:first.indexedUrls,providerRows:Object.fromEntries(providers.map(p=>[p,input.feeds[p].events.length])),externalCalls,translationCalls:0,cas,evidenceBuilds,refreshMs:first.refreshMs,cpuMs:Math.round((used.user+used.system)/1000),processPeakRssBytes:process.resourceUsage().maxRSS*1024,refreshIO:first.refreshIO,storedObjects:first.storedObjects,storedBytes:first.storedBytes,elapsedMs:Math.round(performance.now()-elapsedStart),artifactDigest:first.artifactDigest,e19ExactParity:true,rssAtRefreshStart}));
}
console.log('OPT-01F4E20_PROFILE '+JSON.stringify(memoryProfile));
const memoryBudget=budget.result();
if(days===1)console.log('OPT-01F4E21_BUDGET '+JSON.stringify({integrity:'pass',size,details:first.details,artifactDigest:first.artifactDigest,refreshMs:first.refreshMs,...memoryBudget}));
else console.log('OPT-01F4E22_LONGITUDINAL '+JSON.stringify({integrity:'pass',days,cas,evidenceBuilds,externalCalls,translationCalls:0,firstReleaseParity:true,elapsedMs:Math.round(performance.now()-elapsedStart),...memoryBudget,reports}));
if(mode==='phase-checkpoints')assert.equal(memoryBudget.withinBudget,true,'Process peak RSS must be below 1 GiB');
}
