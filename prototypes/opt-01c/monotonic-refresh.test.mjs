import test from 'node:test';
import assert from 'node:assert/strict';
import {createMonotonicRefresh} from './monotonic-refresh.mjs';
import {createChunkedPublication} from './chunked.mjs';
const run='a'.repeat(32),next='b'.repeat(32);
async function fixture(){
 const map=new Map();let pointer=null,lose=false,now=Date.parse('2026-12-18T04:00:00Z');
 const blobs={getWithMetadata:async k=>map.has(k)?{data:map.get(k)}:null,setJSON:async(k,v)=>{if(map.has(k))return {modified:false};map.set(k,v);return {modified:true};}};
 const redis={get:async()=>pointer,eval:async(_s,_k,[old,value])=>{const p=pointer??{id:null,revision:0};if(JSON.stringify(p)!==old)return 0;pointer=JSON.parse(value);if(lose){lose=false;throw Error('lost response');}return 1;}};
 const publication=createChunkedPublication({blobs,redis,key:'opt-01e3g-test:monotonic-fixture:active',validateSEO:async()=>true});
 const files=Object.fromEntries(['catalog','approvals','registry','full-sources','title-sources','localized-release','indexnow-manifest','history'].map(n=>[n+'.json','{}']));
 files['sitemap.xml']='<urlset/>';files['refresh-status.json']='{"version":1}';
 const id=await publication.stage(files);await publication.activate(id,{id:null,revision:0});
 const base=await publication.read();
 const opts={publication,clock:()=>now,prepare:async f=>({...f,'catalog.json':'{"new":true}'}),validate:async()=>true};
 return {publication,base,opts,lose:()=>{lose=true;},advance:()=>{now+=86400000;}};
}
test('forward restore preserves completed slot and revision',async()=>{
 const f=await fixture(),c=createMonotonicRefresh(f.opts);
 assert.equal((await c.refresh(run)).status,'activated');
 assert.equal((await c.restore(f.base.id)).status,'activated');
 assert.equal((await f.publication.pointer()).revision,3);
 assert.equal((await f.publication.read()).files['catalog.json'],'{}');
 assert.equal((await c.refresh(next)).status,'already-covered');
 assert.equal((await c.inspect(run)).completed,true);
 f.advance();assert.equal((await c.refresh(next)).status,'activated');
});
test('lost response reconciles through durable ledger without retry',async()=>{
 const f=await fixture(),c=createMonotonicRefresh(f.opts);f.lose();
 await assert.rejects(c.refresh(run),/lost response/);
 const restarted=createMonotonicRefresh(f.opts);
 assert.equal((await restarted.inspect(run)).completed,true);
 assert.equal((await restarted.refresh(run)).status,'already-covered');
});
test('protected changes and rejected validation cannot publish',async()=>{
 const f=await fixture();
 await assert.rejects(createMonotonicRefresh({...f.opts,prepare:async x=>({...x,'history.json':'{"lost":true}'})}).refresh(run),/Protected/);
 await assert.rejects(createMonotonicRefresh({...f.opts,validate:async()=>false}).refresh(run),/Validation/);
 assert.equal((await f.publication.pointer()).revision,1);
});
test('concurrent refresh has one winner',async()=>{
 const f=await fixture(),c=createMonotonicRefresh(f.opts);
 const r=await Promise.allSettled([c.refresh(run),c.refresh(next)]);
 assert.equal(r.filter(x=>x.status==='fulfilled'&&x.value.status==='activated').length,1);
 assert.equal((await f.publication.pointer()).revision,2);
});

test('restore rejects caller-supplied content and corrupted stored parent',async()=>{
 const f=await fixture(),c=createMonotonicRefresh(f.opts);
 await c.refresh(run);const before=await f.publication.pointer();
 await assert.rejects(c.restore(f.base),/Wrong restore target/);
 const broken=createMonotonicRefresh({...f.opts,publication:{...f.publication,readVerified:async()=>{throw Error('Manifest integrity');}}});
 await assert.rejects(broken.restore(f.base.id),/Manifest integrity/);
 assert.deepEqual(await f.publication.pointer(),before);
});
test('restore and next daily publication compete on the same revision',async()=>{
 const f=await fixture(),c=createMonotonicRefresh(f.opts);await c.refresh(run);f.advance();
 const results=await Promise.allSettled([c.restore(f.base.id),c.refresh(next)]);
 assert.equal(results.filter(x=>x.status==='fulfilled'&&x.value.status==='activated').length,1);
 assert.equal((await f.publication.pointer()).revision,3);
 assert.equal((await c.inspect(run)).completed,true);
});
