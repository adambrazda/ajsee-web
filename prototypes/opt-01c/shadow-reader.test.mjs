import test from 'node:test';
import assert from 'node:assert/strict';
import {chunkCandidate} from './chunked.mjs';
import {createShadowReader,compareShadow} from './shadow-reader.mjs';
const names=['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','sitemap.xml','indexnow-manifest.json','history.json','refresh-status.json'];
function fixture(){
 const files=Object.fromEntries(names.map(n=>[n,n.endsWith('.xml')?'<urlset/>':'{}']));
 files['catalog.json']=JSON.stringify({description:'ž'.repeat(600000)});
 const next={...files,'sitemap.xml':'<urlset><url><loc>https://ajsee.cz/events</loc></url></urlset>'};
 const a=chunkCandidate(files),b=chunkCandidate(next,a.id),data=new Map(),calls=[];
 for(const c of [a,b]){data.set('manifest/'+c.id,c.manifest);for(const [h,v] of c.blocks)data.set('block/'+h,v);}
 let p={id:a.id,revision:1},reads=0;
 const reader=createShadowReader({blobs:{async getWithMetadata(k){calls.push(k);return data.has(k)?{data:data.get(k)}:null;}},readPointer:async()=>{reads++;return p;}});
 return {files,next,a,b,data,calls,reader,reads:()=>reads,switch:()=>{p={id:b.id,revision:2};}};
}
test('selective read skips large unrelated catalog and pins version across activation',async()=>{
 const f=fixture(),s=await f.reader.open();f.switch();
 assert.equal(await s.read('sitemap.xml'),f.files['sitemap.xml']);
 assert.equal(f.calls.length,2);assert.equal(f.reads(),1);
 assert.equal(await s.read('sitemap.xml'),f.files['sitemap.xml']);assert.equal(f.calls.length,2);
 const n=await f.reader.open();assert.equal(n.revision,2);assert.equal(await n.read('sitemap.xml'),f.next['sitemap.xml']);
 assert.equal(await s.read('catalog.json'),f.files['catalog.json']);
});
test('shadow SEO assets compare exactly, differences never activate',async()=>{
 const f=fixture(),s=await f.reader.open(),seo=['sitemap.xml','indexnow-manifest.json','history.json','localized-release.json','registry.json','approvals.json'];
 assert.equal((await compareShadow(s,n=>f.files[n],seo)).match,true);
 f.switch();const result=await compareShadow(await f.reader.open(),n=>f.files[n],seo);
 assert.deepEqual(result.differences,['sitemap.xml']);assert.equal(result.match,false);
});
test('missing and corrupt blocks fail closed; failures are not cached',async()=>{
 const f=fixture(),s=await f.reader.open(),h=JSON.parse(f.a.manifest).entries.find(e=>e.name==='catalog.json').parts[0],k='block/'+h,v=f.data.get(k);
 f.data.delete(k);await assert.rejects(s.read('catalog.json'));
 f.data.set(k,'YQ==');await assert.rejects(s.read('catalog.json'));
 f.data.set(k,v);assert.equal(await s.read('catalog.json'),f.files['catalog.json']);
 await assert.rejects(s.read('unknown.json'));
});
test('pointer outage and corrupt manifest fail closed',async()=>{
 const f=fixture();f.data.set('manifest/'+f.a.id,'{}');await assert.rejects(f.reader.open());
 const r=createShadowReader({blobs:{},readPointer:async()=>{throw Error('offline');}});await assert.rejects(r.open());
});
