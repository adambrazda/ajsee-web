import test from 'node:test';
import assert from 'node:assert/strict';
import {createDailyDataRefresh} from './daily-data-refresh.mjs';
import {createChunkedPublication} from './chunked.mjs';
const names=['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','sitemap.xml','indexnow-manifest.json','history.json','refresh-status.json'];
const sample=()=>Object.fromEntries(names.map(n=>[n,n==='sitemap.xml'?'<urlset><url><loc>https://ajsee.cz/akce/test/</loc></url></urlset>':n==='refresh-status.json'?'{"version":1}':'{}']));
const run='a'.repeat(32),now=Date.parse('2026-12-18T04:00:00Z');
async function fixture(){
 const data=new Map();let active=null,lose=false,fail=false,attempts=0;
 const blobs={async getWithMetadata(k){return data.has(k)?{data:data.get(k)}:null;},async setJSON(k,v){if(fail)throw Error('Storage unavailable');if(data.has(k))return {modified:false};data.set(k,v);return {modified:true};}};
 const redis={async get(){return active;},async eval(s,k,[old,next]){attempts++;if(JSON.stringify(JSON.parse(old))!==JSON.stringify(active??{id:null,revision:0}))return 0;active=JSON.parse(next);if(lose)throw Error('Lost CAS response');return 1;}};
 const baseline=sample();
 const validateSEO=async next=>['sitemap.xml','indexnow-manifest.json','registry.json','history.json','localized-release.json','full-sources.json','title-sources.json','approvals.json'].every(n=>next.files[n]===baseline[n]);
 const p=createChunkedPublication({blobs,redis,key:'opt-01e3g-test:daily-integration:active',validateSEO});
 const a=await p.stage(baseline);assert.equal(await p.activate(a,await p.pointer()),true);
 const opts={publication:p,clock:()=>now,codeDeployId:'b'.repeat(24),validate:async()=>true,prepare:async({baseline})=>({...baseline.files,'catalog.json':'{"updated":true}'})};
 return {p,a,opts,data,lose:()=>{lose=true;},fail:()=>{fail=true;},attempts:()=>attempts};
}
test('daily integration: concurrent candidates, one activation, pinned assets and rollback',async()=>{
 const f=await fixture();let count=0,release;const barrier=new Promise(r=>{release=r;});
 const refresh=createDailyDataRefresh({...f.opts,prepare:async x=>{if(++count===2)release();await barrier;return f.opts.prepare(x);}});
 const results=await Promise.all([refresh(run),refresh('c'.repeat(32))]);
 assert.deepEqual(results.map(x=>x.status).sort(),['activated','conflict']);
 const p=await f.p.pointer(),current=await f.p.read();
 assert.equal(p.revision,2);assert.equal(current.files['catalog.json'],'{"updated":true}');
 const marker=JSON.parse(current.files['refresh-status.json']);assert.equal(marker.parent,f.a);assert.equal(marker.revision,2);
 assert.equal((await refresh(run)).status,'already-covered');
 assert.equal(await f.p.rollback(f.a,p),true);assert.equal((await f.p.pointer()).revision,3);assert.equal((await f.p.read()).id,f.a);
});
test('daily integration: provider, storage and SEO failures preserve baseline',async()=>{
 const f=await fixture(),old=await f.p.pointer();
 await assert.rejects(createDailyDataRefresh({...f.opts,prepare:async()=>{throw Error('Provider unavailable');}})(run),/Provider unavailable/);
 await assert.rejects(createDailyDataRefresh({...f.opts,prepare:async x=>({...await f.opts.prepare(x),'sitemap.xml':'<urlset/>'})})(run),/SEO rejected/);
 f.fail();await assert.rejects(createDailyDataRefresh(f.opts)(run),/Storage unavailable/);
 assert.deepEqual(await f.p.pointer(),old);assert.equal((await f.p.read()).id,f.a);assert.equal(f.attempts(),1);
});
test('daily integration: lost activation response reconciled by next invocation without another CAS',async()=>{
 const f=await fixture();f.lose();const refresh=createDailyDataRefresh(f.opts);
 await assert.rejects(refresh(run),/Lost CAS response/);
 assert.equal((await f.p.pointer()).revision,2);assert.equal((await refresh(run)).status,'already-covered');assert.equal(f.attempts(),2);
});
