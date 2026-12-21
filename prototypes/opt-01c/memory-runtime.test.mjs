import test from 'node:test';
import assert from 'node:assert/strict';
import {PAGE_URLS,DEPENDENTS,parseDependent,parseManifest,encodePage,hash,verifyDependentAsset} from './page-storage.mjs';
import {createChunkedPublication} from './chunked.mjs';
import {DEFAULT_VERIFICATION_CACHE} from './verification-cache.mjs';
import {createMemoryRuntime,PATH,SITE,STORE} from './memory-runtime.mjs';
import {cloudVerificationBenchmark} from './verification-cloud.mjs';
const html=()=>Object.fromEntries(PAGE_URLS.map((url,i)=>[url,'<main>'+i+' Příliš žluťoučký kůň 😀 " \\ \u2028 \n \t </main>']));
const asset=h=>JSON.stringify({version:1,html:h});
const files=h=>({...Object.fromEntries(['catalog','approvals','registry','full-sources','title-sources','localized-release','indexnow-manifest','history','refresh-status'].map(n=>[n+'.json','{}'])),'sitemap.xml':'<urlset/>',[DEPENDENTS]:asset(h)});
function fixture(stream){
 const values=new Map();let pointer=null,cas=0;const calls=[];
 const options={blobs:{getWithMetadata:async(k,o)=>{assert.equal(o.consistency,'strong');calls.push(k);return values.has(k)?{data:values.get(k)}:null;},setJSON:async(k,v,o)=>{assert.equal(o.onlyIfNew,true);if(values.has(k))return {modified:false};values.set(k,v);return {modified:true};}},redis:{get:async()=>pointer,eval:async(_s,_k,[old,next])=>{cas++;if(JSON.stringify(pointer??{id:null,revision:0})!==old)return 0;pointer=JSON.parse(next);return 1;}},key:'opt-01e3g-test:f4e17-test-fixture:active',validateSEO:async()=>true,compressDependentPages:true,verificationCacheBytes:DEFAULT_VERIFICATION_CACHE,streamStageVerification:stream};
 return {p:createChunkedPublication(options),values,calls,cas:()=>cas,options};
}
test('incremental canonical verification preserves exact serialization and rejects whitespace, reordered keys and malformed input',()=>{
 const h=html(),raw=asset(h);
 assert.deepEqual(parseDependent(raw),parseDependent(raw,{incrementalCanonical:true}));
 for(const v of [' '+raw,raw+' ',raw.replace('{"version":1,"html":{','{"version":1, "html":{'),JSON.stringify({html:h,version:1}),JSON.stringify({version:1,html:h,extra:true})]){
  assert.throws(()=>parseDependent(v,{incrementalCanonical:true}),/Noncanonical/);
 }
 assert.throws(()=>parseDependent(asset({...h,[PAGE_URLS[0]]:'\ud800'}),{incrementalCanonical:true}),/Invalid dependent page/);
});
test('streamed staging preserves release IDs, stored objects and reads; activation and rollback keep full validator inputs',async()=>{
 const h=html(),n={...h,[PAGE_URLS[0]]:'<main>changed 😀</main>'};
 const a=fixture(false),b=fixture(true);
 for(const f of [a,b]){
  f.first=await f.p.stage(files(h));assert.equal(await f.p.activate(f.first,{id:null,revision:0}),true);
  f.calls.length=0;f.next=await f.p.stage(files(n),f.first);f.stageCalls=[...f.calls];
  const validator=createChunkedPublication({...f.options,validateSEO:async(next,prev)=>next.files[DEPENDENTS]===asset(n)&&prev.files[DEPENDENTS]===asset(h)});
  assert.equal(await validator.activate(f.next,{id:f.first,revision:1}),true);
  assert.equal(await f.p.rollback(f.first,{id:f.next,revision:2}),true);assert.equal((await f.p.read()).files[DEPENDENTS],asset(h));
 }
 assert.equal(a.first,b.first);assert.equal(a.next,b.next);assert.deepEqual(a.stageCalls,b.stageCalls);assert.deepEqual([...a.values],[...b.values]);
});
test('streamed logical digest rejects false hash, false size and page order even when all blocks are valid',async()=>{
 const h=html(),f=fixture(true),id=await f.p.stage(files(h)),e=parseManifest(f.values.get('manifest/'+id)).entries.get(DEPENDENTS);
 const get=async id=>Buffer.from(f.values.get('block/'+id),'base64');
 await verifyDependentAsset(e,get);
 for(const bad of [{...e,hash:'0'.repeat(64)},{...e,bytes:e.bytes+1},{...e,pages:[e.pages[1],e.pages[0],...e.pages.slice(2)]}]){
  await assert.rejects(verifyDependentAsset(bad,get),/Dependent asset integrity/);
 }
 const k='block/'+e.pages[0].parts[0],original=f.values.get(k);f.values.set(k,'YQ==');
 await assert.rejects(f.p.stage(files(h)),/integrity/i);assert.equal(f.cas(),0);f.values.set(k,original);
});
const deploy='a'.repeat(24),commit='b'.repeat(40),origin='https://'+deploy+'--ajsee-demo.netlify.app';
const context={site:{id:SITE,name:'ajsee-demo'},deploy:{id:deploy,context:'deploy-preview',published:false}};
const request=(method='GET',host=origin,headers={})=>new Request(host+PATH,{method,headers:method==='POST'?{'origin':host,'content-type':'application/x-www-form-urlencoded',...headers}:headers,...(method==='POST'?{body:'action=run'}:{})});
function runtimeFixture({expired=false,benchmark}={}){
 const now=1000,values=new Map([['marker',{version:1,site:SITE,deployId:deploy,commit,expires:expired?999:2000}],['fixture',{version:1,deployId:deploy,commit,html:html()}]]);
 let opens=0,runs=0;
 const store={getWithMetadata:async(k,o)=>{assert.equal(o.consistency,'strong');return values.has(k)?{data:values.get(k)}:null;},setJSON:async(k,v,o)=>{assert.equal(o.onlyIfNew,true);if(values.has(k))return {modified:false};values.set(k,v);return {modified:true};},delete:async k=>{values.delete(k);}};
 const handler=createMemoryRuntime({clock:()=>now,openStore:o=>{assert.equal(o.name,STORE);opens++;return store;},benchmark:async args=>{runs++;assert.equal(args.memoryMode,true);return benchmark?benchmark(args):{test:true};}});
 return {handler,values,opens:()=>opens,runs:()=>runs};
}
test('runtime denies wrong site/context/host/method/origin before storage and expired marker before execution',async()=>{
 const f=runtimeFixture();
 for(const [req,ctx] of [[request('GET','https://ajsee.cz'),context],[request('GET'),{...context,deploy:{...context.deploy,published:true}}],[request('GET'),{...context,site:{...context.site,id:'wrong'}}],[request('POST',origin,{origin:'https://other.invalid'}),context]]){
  assert.ok([403,404].includes((await f.handler(req,ctx)).status));
 }
 assert.equal(f.opens(),0);assert.equal(f.runs(),0);
 const expired=runtimeFixture({expired:true});
 assert.equal((await expired.handler(request('POST'),context)).status,404);assert.equal(expired.runs(),0);
});
test('runtime GET is read-only, simultaneous POST claims only one run, verifies fixture deletion and caches aggregate result',async()=>{
 const f=runtimeFixture({benchmark:async()=>{await new Promise(r=>setTimeout(r,10));return {test:true};}});
 assert.match(await (await f.handler(request(),context)).text(),/Run one test/);assert.equal(f.runs(),0);assert.equal(f.values.has('claim'),false);
 const results=await Promise.all([f.handler(request('POST'),context),f.handler(request('POST'),context)]);assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
 assert.equal(f.runs(),1);assert.equal(f.values.has('fixture'),false);assert.equal(f.values.get('report').fixtureDeleted,true);
 assert.equal((await f.handler(request(),context)).status,200);assert.equal(f.runs(),1);
});
test('actual E17 cloud benchmark simulated against deploy-only store preserves parity and cleans all object writes',async()=>{
 const data=new Map(),store={getWithMetadata:async k=>data.has(k)?{data:data.get(k)}:null,setJSON:async(k,v)=>{if(data.has(k))return {modified:false};data.set(k,v);return {modified:true};},delete:async k=>{data.delete(k);}};
 const r=await cloudVerificationBenchmark({store,html:html(),memoryMode:true});
 assert.equal(r.pages,48);assert.equal(r.modes.e16.stage.gets,r.modes.e17.stage.gets);assert.equal(r.cleanup.cleaned,r.cleanup.createdOrAttempted);assert.equal(data.size,0);
});
test('failed one-shot benchmark clears fixture, records failure and cannot silently run again',async()=>{
 const f=runtimeFixture({benchmark:async()=>{throw Error('private data must not be exposed');}});
 const r=await f.handler(request('POST'),context);assert.equal(r.status,503);
 assert.equal(f.values.has('fixture'),false);assert.equal(f.values.get('report').status,'failed');
 assert.doesNotMatch(JSON.stringify(f.values.get('report')),/private data/);
 assert.equal((await f.handler(request('POST'),context)).status,503);assert.equal(f.runs(),1);
});
