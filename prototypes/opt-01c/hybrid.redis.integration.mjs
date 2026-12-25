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

test('fault injection against real Redis CAS and isolated Blob double',async()=>{
 const key='opt-01e3-test:'+randomUUID()+':active',data=new Map();
 let blobOffline=false,redisOffline=false,mode='normal',calls=0;
 const blobs={async getWithMetadata(k){if(blobOffline)throw Error('Blob offline');return data.has(k)?{data:structuredClone(data.get(k))}:null;},async setJSON(k,v){if(blobOffline)throw Error('Blob offline');if(data.has(k))return {modified:false};data.set(k,structuredClone(v));return {modified:true};}};
 const faultRedis={async get(k){if(redisOffline)throw Error('Redis offline');return redis.get(k);},async eval(...args){calls++;if(mode==='before')throw Error('before write');const result=await redis.eval(...args);if(mode==='after')throw Error('lost response');if(mode==='invalid')return null;return result;}};
 const options={blobs,redis:faultRedis,key,validateSEO:async()=>true},p=createHybridPublication(options);
 try{
  const a=sample(1),b=sample(2,a.id),c=sample(3,b.id);
  await p.stage(a);assert.equal(await p.activate(a.id,await p.pointer()),true);
  await p.stage(b);await p.stage(c);const old=await p.pointer();
  redisOffline=true;await assert.rejects(p.activate(b.id,old),/Redis offline/);await assert.rejects(p.read(),/Redis offline/);redisOffline=false;
  assert.deepEqual(await p.pointer(),old);
  mode='before';let count=calls;await assert.rejects(p.activate(b.id,old),/before write/);assert.equal(calls,count+1);assert.deepEqual(await p.pointer(),old);
  mode='after';count=calls;await assert.rejects(p.activate(b.id,old),/lost response/);assert.equal(calls,count+1);mode='normal';
  const now=await p.pointer();assert.deepEqual(now,{id:b.id,revision:2});assert.equal(await p.activate(b.id,old),false);
  blobOffline=true;await assert.rejects(p.activate(c.id,now),/Blob offline/);await assert.rejects(p.read(),/Blob offline/);blobOffline=false;
  assert.deepEqual(await p.pointer(),now);
  const original=structuredClone(data.get('release/'+c.id));data.get('release/'+c.id).files['sitemap.xml']='corrupt';
  await assert.rejects(p.activate(c.id,now),/Integrity/);assert.deepEqual(await p.pointer(),now);data.set('release/'+c.id,original);
  for(const validateSEO of [async()=>false,async()=>{throw Error('SEO unavailable');},async()=>undefined]){
   const q=createHybridPublication({...options,validateSEO});count=calls;await assert.rejects(q.activate(c.id,now),/SEO/);assert.equal(calls,count);assert.deepEqual(await p.pointer(),now);
  }
  const results=await Promise.all([p.rollback(a.id,now),createHybridPublication(options).activate(c.id,now)]);
  assert.equal(results.filter(Boolean).length,1);const winner=await p.pointer();assert.deepEqual(winner,{id:results[0]?a.id:c.id,revision:3});assert.equal((await p.read()).id,winner.id);
  const d=sample(4,winner.id);await p.stage(d);mode='invalid';count=calls;await assert.rejects(p.activate(d.id,winner),/Uncertain CAS/);assert.equal(calls,count+1);mode='normal';assert.deepEqual(await p.pointer(),{id:d.id,revision:4});
  data.delete('release/'+d.id);await assert.rejects(p.read(),/Missing release/);assert.deepEqual(await p.pointer(),{id:d.id,revision:4});
  console.log('Fault injection: before/after CAS, ambiguous response, Redis/Blob outage, integrity, SEO gate, rollback race, missing active release');
 }finally{await command(['DEL',key]);assert.equal(await redis.get(key),null);}
});

test('capacity and latency benchmark, isolated Redis and serialized Blob double',async()=>{
 const percentile=(a,p)=>Math.round(a.slice().sort((x,y)=>x-y)[Math.ceil(a.length*p)-1]*1000)/1000;
 const stats=a=>({n:a.length,p50:percentile(a,.5),p95:percentile(a,.95),p99:percentile(a,.99)});
 for(const n of [1000,5000,10000,25000]){
  const rows=Array.from({length:n},(_,i)=>({id:'synthetic-'+i,title:'Synthetic event '+i,city:'Prague',description:'Synthetic description '.repeat(60),date:'2027-01-15',url:'https://example.invalid/event/'+i}));
  const files=Object.fromEntries(names.map(k=>[k,k.endsWith('.xml')?'<urlset>'+rows.map(r=>'<url><loc>'+r.url+'</loc></url>').join('')+'</urlset>':JSON.stringify(k==='catalog.json'?rows:k==='registry.json'?rows.map(({id,url})=>({id,url})):k==='full-sources.json'?rows.map(({id,description})=>({id,description})):[])]));
  const rawBytes=Object.values(files).reduce((s,v)=>s+Buffer.byteLength(v),0);
  let a;try{a=candidate(files);}catch(e){assert.ok(rawBytes>16*1024*1024);assert.match(e.message,/Candidate too large/);console.log(JSON.stringify({n,rawBytes,status:'rejected-capacity'}));continue;}
  const key='opt-01e3-test:'+randomUUID()+':active',data=new Map(),counts={get:0,eval:0,blobGet:0,blobSet:0};
  const measuredRedis={get(k){counts.get++;return redis.get(k);},eval(...args){counts.eval++;return redis.eval(...args);}};
  const blobs={async getWithMetadata(k){counts.blobGet++;return data.has(k)?{data:JSON.parse(data.get(k))}:null;},async setJSON(k,v){counts.blobSet++;if(data.has(k))return {modified:false};data.set(k,JSON.stringify(v));return {modified:true};}};
  const p=createHybridPublication({blobs,redis:measuredRedis,key,validateSEO:async()=>true});
  const timings={stage:[],activate:[],read:[],rollback:[]};
  const measure=async(k,fn)=>{const t=performance.now();const result=await fn();timings[k].push(performance.now()-t);return result;};
  try{
   await p.stage(a);assert.equal(await p.activate(a.id,await p.pointer()),true);
   for(let i=0;i<20;i++){
    const b=candidate({...files,'refresh-status.json':JSON.stringify({iteration:i})},a.id);
    await measure('stage',()=>p.stage(b));const before=await p.pointer();
    assert.equal(await measure('activate',()=>p.activate(b.id,before)),true);
    for(let j=0;j<5;j++)assert.equal((await measure('read',()=>p.read())).id,b.id);
    const now=await p.pointer();assert.equal(await measure('rollback',()=>p.rollback(a.id,now)),true);
    data.delete('release/'+b.id);
   }
   console.log(JSON.stringify({n,rawBytes,envelopeBytes:Buffer.byteLength(JSON.stringify(a)),status:'pass',latencyMs:Object.fromEntries(Object.entries(timings).map(([k,v])=>[k,stats(v)])),counts,retainedBytes:Buffer.byteLength(data.get('release/'+a.id))}));
  }finally{await command(['DEL',key]);assert.equal(await redis.get(key),null);data.clear();}
 }
});

test('E34 isolated Redis lease ownership, lost CAS reply and forward catalogue recovery',async()=>{
 const {createChunkedPublication}=await import('./chunked.mjs');
 const {createMonotonicRefresh}=await import('./monotonic-refresh.mjs');
 const prefix='opt-01e3g-test:'+randomUUID(),key=prefix+':active',lock=prefix+':lease';
 const release="if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) else return 0 end";
 const owners=Array.from({length:8},()=>randomUUID());
 const blocks=new Map();
 let gets=0,swaps=0,lose=false;
 const adapter={
  async get(k){assert.equal(k,key);gets++;return redis.get(k);},
  async eval(script,keys,args){
   assert.equal(script,CAS_LUA);assert.deepEqual(keys,[key]);swaps++;
   const result=await redis.eval(script,keys,args);
   if(lose){lose=false;throw Error('E34 lost reply');}
   return result;
  }
 };
 const blobs={async getWithMetadata(k){return blocks.has(k)?{data:blocks.get(k)}:null;},
  async setJSON(k,v){if(blocks.has(k))return {modified:false};blocks.set(k,v);return {modified:true};}};
 const publication=createChunkedPublication({blobs,redis:adapter,key,validateSEO:async()=>true});
 try{
  const results=await Promise.all(owners.map(owner=>command(['SET',lock,owner,'NX','PX','30000'])));
  assert.equal(results.filter(x=>x==='OK').length,1);
  const winner=owners[results.indexOf('OK')];
  assert.equal(await redis.eval(release,[lock],[owners.find(x=>x!==winner)]),0);
  assert.equal(await redis.get(lock),winner);
  const files=Object.fromEntries(names.map(k=>[k,k==='sitemap.xml'?'<urlset/>':'{}']));
  files['refresh-status.json']='{"version":1}';
  const base=await publication.stage(files);
  assert.equal(await publication.activate(base,await publication.pointer()),true);
  const options={publication,clock:()=>Date.parse('2026-12-19T12:00:00Z'),
    prepare:async previous=>({...previous,'catalog.json':'{"updated":true}'}),validate:async()=>true};
  const run='d'.repeat(32),startGets=gets,startSwaps=swaps;
  lose=true;
  await assert.rejects(createMonotonicRefresh(options).refresh(run),/E34 lost reply/);
  const normalGets=gets-startGets,normalSwaps=swaps-startSwaps;
  const restarted=createMonotonicRefresh(options);
  assert.equal((await restarted.inspect(run)).completed,true);
  assert.equal((await restarted.refresh(run)).status,'already-covered');
  assert.equal(swaps-startSwaps,1);
  const before=await publication.read();
  assert.equal((await restarted.restore(base)).status,'activated');
  const after=await publication.read();
  assert.notEqual(after.id,base);
  assert.equal(after.files['catalog.json'],files['catalog.json']);
  assert.equal(after.files['daily-ledger.json'],before.files['daily-ledger.json']);
  assert.equal((await publication.pointer()).revision,3);
  assert.equal((await restarted.inspect(run)).completed,true);
  assert.equal(await redis.eval(release,[lock],[winner]),1);
  console.log('E34_REDIS '+JSON.stringify({normalGets,normalSwaps,contenders:8,winners:1,restoredRevision:3,protectedLedger:true}));
 }finally{
  await command(['DEL',key,lock]);assert.equal(await redis.get(key),null);assert.equal(await redis.get(lock),null);
 }
});
