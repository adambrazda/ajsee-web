// Repeat E14 against the same immutable HTML and the actual V3 adapter.
// Local in-memory storage only; no provider, Redis or Blobs credentials.
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {createChunkedPublication} from './chunked.mjs';
import {createShadowReader} from './shadow-reader.mjs';
import {DEPENDENTS,parseManifest,parseDependent,CODEC} from './page-storage.mjs';
const names=['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','indexnow-manifest.json','history.json','refresh-status.json'];
const base=Object.fromEntries(names.map(n=>[n,'{}']));
base['sitemap.xml']='<urlset/>';
const asset=html=>JSON.stringify({version:1,html});
const files=html=>({...base,[DEPENDENTS]:asset(html)});
const size=value=>Buffer.byteLength(JSON.stringify(value));
function adapters(compressed,seed=new Map(),initial=null,verificationCacheBytes=0,streamStageVerification=false){
 const values=new Map(seed);let pointer=initial;
 let stats;
 const reset=()=>stats={gets:0,sets:0,readBytes:0,writeBytes:0,redisGets:0,redisCAS:0,peakRssBytes:process.memoryUsage().rss,peakHeapUsedBytes:process.memoryUsage().heapUsed};
 const sample=()=>{const m=process.memoryUsage();stats.peakRssBytes=Math.max(stats.peakRssBytes,m.rss);stats.peakHeapUsedBytes=Math.max(stats.peakHeapUsedBytes,m.heapUsed);};
 reset();
 const blobs={getWithMetadata:async k=>{
  stats.gets++;const data=values.get(k);if(data!==undefined)stats.readBytes+=size(data);sample();
  return data===undefined?null:{data};
 },setJSON:async(k,v)=>{
  stats.sets++;stats.writeBytes+=size(v);sample();
  if(values.has(k))return {modified:false};values.set(k,v);return {modified:true};
 }};
 const redis={get:async()=>{stats.redisGets++;return pointer;},eval:async(_s,_k,[old,next])=>{
  stats.redisCAS++;if(JSON.stringify(pointer??{id:null,revision:0})!==old)return 0;pointer=JSON.parse(next);return 1;
 }};
 const publication=createChunkedPublication({blobs,redis,key:'opt-01e3g-test:f4e15-storage-benchmark:active',validateSEO:async()=>true,compressDependentPages:compressed,verificationCacheBytes,streamStageVerification});
 return {publication,blobs,values,async phase(fn){reset();let start=performance.now();const value=await fn();sample();return {value,metrics:{...stats,ms:Math.round(performance.now()-start)}};}};
}
function mutation(html,select){
 const update='<p data-opt-benchmark="true">Změna obsahu události – pouze umělá simulace.</p>';
 return Object.fromEntries(Object.entries(html).map(([url,body])=>[url,select(url)?body.replace('</main>',update+'</main>'):body]));
}
export async function runStorageMode(html,compressed,verificationCacheBytes=0,streamStageVerification=false){
 const f=adapters(compressed,new Map(),null,verificationCacheBytes,streamStageVerification),url=Object.keys(html)[0];
 const stage=await f.phase(()=>f.publication.stage(files(html))),id=stage.value;
 const activate=await f.phase(()=>f.publication.activate(id,{id:null,revision:0}));assert.equal(activate.value,true);
 const doc=parseManifest(f.values.get('manifest/'+id)),e=doc.entries.get(DEPENDENTS);
 assert.equal(doc.version,compressed?3:2);
 const baseline={releaseId:id,manifestVersion:doc.version,rawDependentBytes:e.bytes,storedBytes:[...f.values.values()].reduce((s,v)=>s+size(v),0),stage:stage.metrics,activate:activate.metrics};
 if(compressed){
  assert.equal(e.codec,CODEC);baseline.compressedPageBytes=e.pages.reduce((s,p)=>s+p.compressedBytes,0);
  baseline.pages=e.pages.length;baseline.parts=e.pages.reduce((s,p)=>s+p.parts.length,0);
 }
 const cold=await f.phase(async()=>{const session=await createShadowReader({blobs:f.blobs,readPointer:f.publication.pointer,cacheBytes:0}).open();return session.readPage(url);});
 assert.equal(cold.value,html[url]);baseline.coldPageRead=cold.metrics;
 const full=await f.phase(()=>f.publication.read());assert.equal(full.value.files[DEPENDENTS],asset(html));baseline.fullRead=full.metrics;
 const scenarios=[];
 for(const [name,select] of [
  ['unchanged',()=>false],['one-page',u=>u===url],
  ['six-homepages',u=>['/','/en/','/de/','/sk/','/pl/','/hu/'].includes(new URL(u).pathname)],
  ['36-city-guides',u=>new URL(u).pathname.includes('/akce/')]
 ]){
  const modified=mutation(html,select),a=adapters(compressed,f.values,{id,revision:1},verificationCacheBytes,streamStageVerification);
  const s=await a.phase(()=>a.publication.stage(files(modified),id));
  const activation=await a.phase(()=>a.publication.activate(s.value,{id,revision:1}));assert.equal(activation.value,true);
  const read=await a.phase(()=>a.publication.read());assert.equal(read.value.files[DEPENDENTS],asset(modified));
  const newBlocks=[...a.values.keys()].filter(k=>k.startsWith('block/')&&!f.values.has(k));
  const changedPages=Object.keys(modified).filter(u=>modified[u]!==html[u]).length;
  if(compressed){
   const next=parseManifest(a.values.get('manifest/'+s.value)).entries.get(DEPENDENTS);
   for(const [i,page] of e.pages.entries())if(modified[page.url]===html[page.url])assert.deepEqual(next.pages[i],page);
   const expected=new Set(next.pages.flatMap(p=>p.parts).map(h=>'block/'+h).filter(k=>!f.values.has(k)));
   assert.deepEqual(new Set(newBlocks),expected);
  }
  scenarios.push({name,releaseId:s.value,changedPages,newBlocks:newBlocks.length,newEncodedBlockBytes:newBlocks.reduce((n,k)=>n+size(a.values.get(k)),0),stage:s.metrics,activate:activation.metrics,fullRead:read.metrics});
 }
 assert.deepEqual(scenarios.map(s=>s.changedPages),[0,1,6,36]);
 return {baseline,scenarios};
}
export async function compressedBenchmark(html,{source='fixture'}={}){
 const ordered=Object.fromEntries(Object.entries(html).sort(([a],[b])=>a.localeCompare(b)));
 parseDependent(asset(ordered));
 const legacy=await runStorageMode(ordered,false),compressed=await runStorageMode(ordered,true);
 return {version:1,source,scope:'Verified 48 documents; placeholder other assets; in-memory operations; simulated content edits; no production writes',legacy,compressed,processPeakRssBytes:process.resourceUsage().maxRSS*1024};
}
