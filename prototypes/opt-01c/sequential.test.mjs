import test from 'node:test';
import assert from 'node:assert/strict';
import {chunkCandidate,stageSequential} from './chunked.mjs';
const names=['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','sitemap.xml','indexnow-manifest.json','history.json','refresh-status.json'];
const sample=()=>Object.fromEntries(names.map(k=>[k,k.endsWith('.xml')?'<urlset/>':'{}']));
test('sequential stage preserves exact v2 manifest and Unicode boundaries',async()=>{
 const files=sample();files['catalog.json']=JSON.stringify({text:'a'.repeat(262134)+'😀ž'.repeat(400000)});
 const old=chunkCandidate(files),data=new Map();
 const id=await stageSequential(files,null,async(k,v)=>data.set(k,v));
 assert.equal(id,old.id);assert.equal(data.get('manifest/'+id),old.manifest);
 for(const [h,v] of old.blocks)assert.equal(data.get('block/'+h),v);
});
test('invalid input or interrupted staging never writes manifest',async()=>{
 const files=sample(),keys=[];files['catalog.json']='invalid';
 await assert.rejects(stageSequential(files,null,async k=>keys.push(k)));assert.equal(keys.length,0);
 files['catalog.json']='{}';
 await assert.rejects(stageSequential(files,null,async k=>{keys.push(k);throw Error('offline');}),/offline/);
 assert.ok(keys.every(k=>k.startsWith('block/')));
});
test('sequential capacity 5000 to 40000 events, non-retaining sink',async()=>{
 for(const n of [5000,10000,25000,40000]){
  const files=sample();files['catalog.json']=JSON.stringify(Array.from({length:n},(_,i)=>({id:i,description:'ž'.repeat(1400)})));
  const before=process.memoryUsage(),start=performance.now();let peak=before.rss,blocks=0,encoded=0,manifest;
  const id=await stageSequential(files,null,async(k,v)=>{peak=Math.max(peak,process.memoryUsage().rss);if(k.startsWith('block/')){blocks++;encoded+=Buffer.byteLength(v);assert.ok(v.length<=Math.ceil(1048576/3)*4);}else manifest=v;});
  assert.equal(id.length,64);assert.equal(JSON.parse(manifest).entries.find(e=>e.name==='catalog.json').bytes,Buffer.byteLength(files['catalog.json']));
  console.log(JSON.stringify({n,rawBytes:Buffer.byteLength(files['catalog.json']),encoded,blocks,rssBefore:before.rss,rssSampledPeak:peak,rssAfter:process.memoryUsage().rss,elapsedMs:performance.now()-start}));
 }
});
