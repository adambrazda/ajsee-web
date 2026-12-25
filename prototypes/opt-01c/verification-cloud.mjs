// Explicit deploy-only adapter; caller must construct getDeployStore after
// checking the preview context. No site store, actual Redis, provider or index calls.
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {createChunkedPublication} from './chunked.mjs';
import {createShadowReader} from './shadow-reader.mjs';
import {parseDependent,DEPENDENTS} from './page-storage.mjs';
import {DEFAULT_VERIFICATION_CACHE} from './verification-cache.mjs';
export const BENCHMARK_SUBJECT='OPT-01F4E16: bound verification reads and measure isolated deploy storage';
export function isE16Preview(e){
 return e.NETLIFY==='true'&&e.CONTEXT==='deploy-preview'&&e.PULL_REQUEST==='true'&&e.REVIEW_ID==='383'&&e.HEAD==='opt-01c-atomic-publication-prototype'&&
  e.SITE_ID==='d60f907d-3f5b-4480-aefa-1596440f31c7'&&/^[a-f0-9]{24}$/.test(e.DEPLOY_ID||'')&&/^[a-f0-9]{40}$/.test(e.COMMIT_REF||'')&&
  e.DEPLOY_PRIME_URL?.replace(/\/$/,'')==='https://deploy-preview-383--ajsee-demo.netlify.app';
}
const names=['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','indexnow-manifest.json','history.json','refresh-status.json'];
const base=Object.fromEntries(names.map(n=>[n,'{}']));
base['sitemap.xml']='<urlset/>';
const asset=html=>JSON.stringify({version:1,html});
const files=html=>({...base,[DEPENDENTS]:asset(html)});
const bytes=v=>Buffer.byteLength(JSON.stringify(v));
export async function cloudVerificationBenchmark({store,html,memoryMode=false,onlyMode=null}){
 if(typeof store?.getWithMetadata!=='function'||typeof store?.setJSON!=='function'||typeof store?.delete!=='function')throw Error('Explicit deploy-only store required');
 if(onlyMode!==null&&(!memoryMode||!['e16','e17'].includes(onlyMode)))throw Error('Invalid isolated benchmark mode');
 const ordered=Object.fromEntries(Object.entries(html).sort(([a],[b])=>a.localeCompare(b)));
 const payload=asset(ordered);
 if(Buffer.byteLength(payload)>16*1024*1024)throw Error('Isolated benchmark capacity');
 parseDependent(payload,{incrementalCanonical:memoryMode});
 const url=Object.keys(ordered)[0],next={...ordered,[url]:ordered[url].replace('</main>','<p>OPT-01F4E16 synthetic edit</p></main>')};
 assert.notEqual(next[url],ordered[url]);
 const firstFiles=files(ordered),secondFiles=files(next);
 const prefix='f4e16/'+randomUUID()+'/',attempted=new Set();
 const key=k=>{if(typeof k!=='string'||!/^(manifest|block)\/[a-f0-9]{64}$/.test(k))throw Error('Unexpected benchmark key');return prefix+k;};
 let operations=0,stats,phase='seed';
 const reset=()=>stats={gets:0,sets:0,readBytes:0,writeBytes:0,peakRssBytes:process.memoryUsage().rss,peakHeapUsedBytes:process.memoryUsage().heapUsed};
 const sample=()=>{const m=process.memoryUsage();stats.peakRssBytes=Math.max(stats.peakRssBytes,m.rss);stats.peakHeapUsedBytes=Math.max(stats.peakHeapUsedBytes,m.heapUsed);};
 const checkBudget=()=>{if(++operations>650)throw Error('Benchmark operation budget');};
 reset();
 const blobs={
  async getWithMetadata(k,o){checkBudget();stats.gets++;
   const r=await store.getWithMetadata(key(k),{...o,type:'json',consistency:'strong'});
   if(r?.data!==undefined&&r?.data!==null)stats.readBytes+=bytes(r.data);sample();return r;
  },
  async setJSON(k,v,o){checkBudget();stats.sets++;const scoped=key(k);
   if(o?.onlyIfNew!==true||attempted.size>=128&&!attempted.has(scoped))throw Error('Benchmark write budget');
   // The random, deploy-local namespace is exclusively owned by this invocation.
   // Track attempted writes even if the SDK result is uncertain, for cleanup.
   attempted.add(scoped);
   const r=await store.setJSON(scoped,v,{onlyIfNew:true});
   if(r?.modified!==true)throw Error('Unexpected object in fresh isolated namespace');
   stats.writeBytes+=bytes(v);sample();return r;
  }
 };
 function publication(cache,initial=null,validateSEO=async()=>true,streamStageVerification=false){
  let active=initial;
  return createChunkedPublication({blobs,compressDependentPages:true,verificationCacheBytes:cache,streamStageVerification,validateSEO,key:'opt-01e3g-test:f4e16-cloud-fixture:active',
   redis:{get:async()=>active,eval:async(_s,_k,[old,value])=>{
    if(JSON.stringify(active??{id:null,revision:0})!==old)return 0;active=JSON.parse(value);return 1;
   }}});
 }
 async function measure(name,fn){phase=name;reset();const cpu=process.cpuUsage(),began=performance.now(),value=await fn();sample();const used=process.cpuUsage(cpu);return {value,metrics:{...stats,ms:Math.round(performance.now()-began),cpuMs:Math.round((used.user+used.system)/1000)}};}
 const matches=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.entries(a).every(([name,value])=>b[name]===value);
 let result,failed;
 try{
  // Seed the two identical immutable releases once. Both measured modes begin
  // with the same already-present objects, so read counts/latency are comparable.
  const seeded=publication(DEFAULT_VERIFICATION_CACHE,null,undefined,memoryMode);
  const a=await measure('seed-base',()=>seeded.stage(firstFiles));
  const b=await measure('seed-next',()=>seeded.stage(secondFiles,a.value));
  const modes={};
  const variants=memoryMode?[['e16',DEFAULT_VERIFICATION_CACHE,false],['e17',DEFAULT_VERIFICATION_CACHE,true]]:[['uncached',0,false],['optimized',DEFAULT_VERIFICATION_CACHE,false]];
  for(const [name,cache,stream] of variants.filter(([name])=>onlyMode===null||name===onlyMode)){
   const pub=publication(cache,{id:a.value,revision:1},async(n,p)=>matches(n.files,secondFiles)&&matches(p.files,firstFiles),stream);
   const stage=await measure(name+'-stage',()=>pub.stage(secondFiles,a.value));
   assert.equal(stage.value,b.value);assert.equal(stage.metrics.sets,0);
   const activated=await measure(name+'-activate',()=>pub.activate(b.value,{id:a.value,revision:1}));assert.equal(activated.value,true);
   const selective=await measure(name+'-selective',async()=>{
    const session=await createShadowReader({blobs,readPointer:pub.pointer,cacheBytes:0}).open();return session.readPage(url);
   });
   assert.equal(selective.value,next[url]);
   modes[name]={stage:stage.metrics,activate:activated.metrics,selective:selective.metrics};
  }
  if(memoryMode&&onlyMode===null){
   for(const phase of ['stage','activate','selective'])for(const field of ['gets','sets','readBytes','writeBytes'])assert.equal(modes.e16[phase][field],modes.e17[phase][field]);
  }else if(!memoryMode)assert.ok(modes.optimized.stage.gets<modes.uncached.stage.gets&&modes.optimized.activate.gets<modes.uncached.activate.gets);
  result={version:1,scope:'deploy-only SDK, preseeded V3 objects, local CAS, 48 HTML pages, synthetic edit; no site-store writes',memoryMode,...(onlyMode?{onlyMode,fixtureHash:createHash('sha256').update(payload).digest('hex'),releaseIds:{baseline:a.value,candidate:b.value}}:{}),rawBytes:Buffer.byteLength(payload),pages:48,
   seed:{baseline:a.metrics,candidate:b.metrics},modes,operations,processPeakRssBytes:process.resourceUsage().maxRSS*1024};
 }catch(e){failed=Error('Isolated cloud benchmark failed in '+phase+': '+e.name);}
 // No list/deleteAll; only this invocation's attempted content-addressed keys.
 let cleaned=0,cleanupErrors=0;
 for(const k of attempted){try{await store.delete(k);const r=await store.getWithMetadata(k,{type:'json',consistency:'strong'});if(r!==null&&r!==undefined)throw Error('Cleanup not verified');cleaned++;}catch{cleanupErrors++;}}
 if(cleanupErrors||cleaned!==attempted.size)throw Error('Isolated benchmark cleanup incomplete');
 if(failed)throw failed;
 return {...result,cleanup:{createdOrAttempted:attempted.size,cleaned,errors:0,operations:cleaned*2}};
}
