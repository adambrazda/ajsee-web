import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import {randomUUID} from 'node:crypto';
import {candidate} from './publication.mjs';
import {createHybridPublication,CAS_LUA} from './hybrid.mjs';
const port=Number(process.env.OPT_TEST_REDIS_PORT);
assert.ok(process.env.GITHUB_ACTIONS==='true' && Number.isInteger(port)&&port>0&&port<=65535,'CI service only');
function command(args){
 return new Promise((resolve,reject)=>{
  const socket=net.createConnection({host:'127.0.0.1',port});
  let buf=Buffer.alloc(0);
  socket.setTimeout(3000,()=>socket.destroy(Error('Redis timeout')));
  socket.on('error',reject);
  socket.on('end',()=>reject(Error('Incomplete Redis response')));
  socket.on('connect',()=>socket.write('*'+args.length+'\r\n'+args.map(a=>'$'+Buffer.byteLength(String(a))+'\r\n'+a+'\r\n').join('')));
  socket.on('data',chunk=>{
   buf=Buffer.concat([buf,chunk]);const end=buf.indexOf('\r\n');if(end<0)return;
   const type=String.fromCharCode(buf[0]),line=buf.subarray(1,end).toString();
   let value;
   if(type==='$'){const n=Number(line);if(n===-1)value=null;else{if(buf.length<end+2+n+2)return;value=buf.subarray(end+2,end+2+n).toString();}}
   else if(type===':')value=Number(line);
   else if(type==='+')value=line;
   else {socket.destroy();reject(Error('Redis response: '+line));return;}
   socket.end();resolve(value);
  });
 });
}
const redis={get:k=>command(['GET',k]),eval:(s,keys,args)=>command(['EVAL',s,keys.length,...keys,...args])};
const names=['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','sitemap.xml','indexnow-manifest.json','history.json','refresh-status.json'];
const sample=(n,parent=null)=>candidate(Object.fromEntries(names.map(k=>[k,k.endsWith('.xml')?'<urlset/>':JSON.stringify({n})])),parent);
test('real Redis Lua CAS, independent TCP connections, rollback and integrity',async()=>{
 assert.equal(await command(['PING']),'PONG');
 const key='opt-01e3-test:'+randomUUID()+':active',data=new Map();
 const blobs={async getWithMetadata(k){return data.has(k)?{data:structuredClone(data.get(k))}:null;},async setJSON(k,v){if(data.has(k))return {modified:false};data.set(k,structuredClone(v));return {modified:true};}};
 const options={blobs,redis,key,validateSEO:async()=>true};
 const p=createHybridPublication(options);
 try{
  const a=sample(1);await p.stage(a);const initial=await p.pointer();
  const bootstrap=await Promise.all(Array.from({length:16},()=>createHybridPublication(options).activate(a.id,initial)));
  assert.equal(bootstrap.filter(Boolean).length,1);
  for(let round=0;round<10;round++){
   const old=await p.pointer(),values=Array.from({length:16},(_,i)=>sample(round*16+i+2,a.id));
   for(const v of values)await p.stage(v);
   const results=await Promise.all(values.map(v=>createHybridPublication(options).activate(v.id,old)));
   assert.equal(results.filter(Boolean).length,1);
   const now=await p.pointer();assert.equal(now.id,values[results.indexOf(true)].id);assert.equal(now.revision,old.revision+1);
   assert.equal(await p.activate(values[0].id,old),false);
   assert.equal(await p.rollback(a.id,now),true);
   assert.equal((await p.pointer()).revision,old.revision+2);
  }
  const old=await p.pointer(),b=sample(999,a.id);await p.stage(b);
  const denied=createHybridPublication({...options,validateSEO:async()=>false});
  await assert.rejects(denied.activate(b.id,old),/SEO rejected/);
  data.delete('release/'+b.id);await assert.rejects(p.activate(b.id,old),/Missing release/);
  assert.deepEqual(await p.pointer(),old);
  assert.equal(await command(['TTL',key]),-1);
  await assert.rejects(redis.eval(CAS_LUA,[key],[JSON.stringify(old),JSON.stringify({id:a.id,revision:old.revision+2})]),/invalid revision/);
  assert.deepEqual(await p.pointer(),old);
  console.log('Redis: 16 bootstrap contenders, 10 x 16 activation contenders, 10 rollbacks; exactly one winner per race');
 }finally{await command(['DEL',key]);assert.equal(await redis.get(key),null);}
});
