import test from 'node:test';
import assert from 'node:assert/strict';
import {chunkCandidate} from './chunked.mjs';
import {planRetention,estimateBudget} from './retention.mjs';
const DAY=86400000,now=20*DAY;
const names=['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','sitemap.xml','indexnow-manifest.json','history.json','refresh-status.json'];
const sample=n=>Object.fromEntries(names.map(k=>[k,k.endsWith('.xml')?'<urlset/>':JSON.stringify({n:k==='catalog.json'?n:0})]));
function fixture(){
 const a=chunkCandidate(sample(1)),b=chunkCandidate(sample(2),a.id),c=chunkCandidate(sample(3),b.id),d=chunkCandidate(sample(4),c.id),e=chunkCandidate(sample(5),c.id);
 const all=[a,b,c,d,e],blocks=new Map();
 for(const x of all)for(const [id,value] of x.blocks)blocks.set(id,{id,value,createdAt:DAY});
 return {a,b,c,d,e,input:{now,active:{id:c.id,revision:3},backups:[],complete:true,quiescent:true,manifests:all.map((x,i)=>({id:x.id,manifest:x.manifest,createdAt:i===3?now-1000:DAY,state:i>=3?'staged':'published'})),blocks:[...blocks.values()]}};
}
test('dry-run retains active, parent, recent staging and shared blocks',()=>{
 const {a,b,c,d,e,input}=fixture(),p=planRetention(input);
 assert.equal(p.mode,'dry-run');assert.deepEqual(p.keepManifests,[b.id,c.id,d.id].sort());assert.deepEqual(p.deleteManifests,[a.id,e.id].sort());
 for(const x of [b,c,d])for(const id of x.blocks.keys())assert.ok(!p.deleteBlocks.includes(id));
 assert.equal(p.deleteBlocks.length,2);
});
test('explicit backup and recent history protected',()=>{
 const {a,e,input}=fixture();input.backups=[a.id];input.manifests.find(x=>x.id===e.id).createdAt=now-1000;
 assert.equal(planRetention(input).deleteManifests.length,0);
});
test('incomplete, concurrent, missing or corrupt inventory fails closed',()=>{
 const {input,b}=fixture();
 assert.throws(()=>planRetention({...input,complete:false}),/Unverified/);
 assert.throws(()=>planRetention({...input,quiescent:false}),/Unverified/);
 assert.throws(()=>planRetention({...input,manifests:input.manifests.filter(x=>x.id!==b.id)}),/Missing backup/);
 assert.throws(()=>planRetention({...input,blocks:input.blocks.slice(1)}),/Missing block/);
 assert.throws(()=>planRetention({...input,blocks:input.blocks.map((x,i)=>i===0?{...x,value:'bad'}:x)}),/integrity/i);
});
test('budget includes incremental costs and existing usage',()=>{
 const p=estimateBudget({bytesPerRelease:70738956,redisCommandsPerRefresh:10,existingRedisCommands:13000,baseCredits:100,extraCredits:30});
 assert.equal(p.netSavings,420);assert.equal(p.redisCommands,13300);assert.equal(p.newCredits,280);
 assert.equal(estimateBudget({bytesPerRelease:1,redisCommandsPerRefresh:20000}).withinModelLimits,false);
});
test('isolated memory and encoded capacity measurement',()=>{
 const before=process.memoryUsage(),start=performance.now();
 const files=sample(0);files['catalog.json']=JSON.stringify(Array.from({length:25000},(_,i)=>({id:i,description:'ž'.repeat(1400)})));
 const c=chunkCandidate(files),after=process.memoryUsage();
 const encoded=[...c.blocks.values()].reduce((s,x)=>s+Buffer.byteLength(JSON.stringify(x)),0)+Buffer.byteLength(JSON.stringify(c.manifest));
 assert.ok(c.total<=128*1048576);assert.ok(encoded<=Math.ceil(c.total*4/3)+1024*1024);
 console.log(JSON.stringify({rawBytes:c.total,encodedBytes:encoded,blocks:c.blocks.size,rssBefore:before.rss,rssAfter:after.rss,heapBefore:before.heapUsed,heapAfter:after.heapUsed,externalBefore:before.external,externalAfter:after.external,elapsedMs:performance.now()-start}));
});
