import test from 'node:test';
import assert from 'node:assert/strict';
import {chunkCandidate,createChunkedPublication} from './chunked.mjs';
const names=['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','sitemap.xml','indexnow-manifest.json','history.json','refresh-status.json'];
const sample=n=>Object.fromEntries(names.map(k=>[k,k.endsWith('.xml')?'<urlset/>':JSON.stringify({n:k==='catalog.json'?n:0})]));
function fixture(){
 const data=new Map();let active=null,writes=0;
 const blobs={async getWithMetadata(k){return data.has(k)?{data:data.get(k)}:null;},async setJSON(k,v){if(data.has(k))return {modified:false};data.set(k,v);writes++;return {modified:true};}};
 const redis={async get(){return active;},async eval(s,k,[old,next]){const p=JSON.parse(old);if(JSON.stringify(p)!==JSON.stringify(active??{id:null,revision:0}))return 0;active=JSON.parse(next);return 1;}};
 const options={blobs,redis,key:'opt-01e3g-test:isolated-fixture:active',validateSEO:async()=>true};
 return {data,options,p:createChunkedPublication(options),writes:()=>writes};
}
test('deduplication, invisible staging, atomic manifest, rollback',async()=>{
 const f=fixture(),p=f.p,a=await p.stage(sample(1));assert.equal(await p.read(),null);
 assert.equal(await p.activate(a,await p.pointer()),true);const old=await p.pointer(),w=f.writes();
 const b=await p.stage(sample(2),a);assert.equal(f.writes()-w,2);
 const c=await p.stage(sample(3),a);
 const results=await Promise.all([p.activate(b,old),p.activate(c,old)]);assert.equal(results.filter(Boolean).length,1);
 const now=await p.pointer();assert.equal(await p.rollback(a,now),true);assert.equal((await p.read()).id,a);assert.equal((await p.pointer()).revision,3);
});
test('corrupt or missing block and SEO rejection preserve pointer',async()=>{
 const f=fixture(),p=f.p,a=await p.stage(sample(1));await p.activate(a,await p.pointer());
 const old=await p.pointer(),b=await p.stage(sample(2),a);
 const denied=createChunkedPublication({...f.options,validateSEO:async()=>false});
 await assert.rejects(denied.activate(b,old),/SEO rejected/);
 const block='block/'+JSON.parse(f.data.get('manifest/'+b)).entries.find(e=>e.name==='catalog.json').parts[0];
 f.data.set(block,'bad');await assert.rejects(p.activate(b,old),/integrity/i);
 f.data.delete(block);await assert.rejects(p.activate(b,old),/Missing/);assert.deepEqual(await p.pointer(),old);
});
test('synthetic 5000, 10000 and 25000 events round trip across bounded chunks',async()=>{
 for(const n of [5000,10000,25000]){
  const files=sample(0);files['catalog.json']=JSON.stringify(Array.from({length:n},(_,i)=>({id:i,description:'ž'.repeat(1400)})));
  const c=chunkCandidate(files);assert.ok(c.total>0);assert.ok([...c.blocks.values()].every(b=>Buffer.from(b,'base64').length<=1048576));
  const {p}=fixture(),id=await p.stage(files);await p.activate(id,await p.pointer());assert.equal((await p.read()).files['catalog.json'],files['catalog.json']);
  console.log(JSON.stringify({n,bytes:c.total,uniqueBlocks:c.blocks.size}));
 }
});
