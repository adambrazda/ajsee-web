import {createHash} from 'node:crypto';
const hash=v=>createHash('sha256').update(v).digest('hex');
const valid=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const CHUNK=1048576,MAX=128*CHUNK;
const required=['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','sitemap.xml','indexnow-manifest.json','history.json','refresh-status.json'];
export function createShadowReader({blobs,readPointer,cacheBytes=4*CHUNK}){
 if(typeof readPointer!=='function'||!Number.isSafeInteger(cacheBytes)||cacheBytes<0||cacheBytes>16*CHUNK)throw Error('Invalid configuration');
 const cache=new Map();let used=0;
 async function get(key,expected,limit,decode){
  if(cache.has(key)){const v=cache.get(key);cache.delete(key);cache.set(key,v);return v.value;}
  const raw=(await blobs.getWithMetadata(key,{type:'json',consistency:'strong'}))?.data;
  if(typeof raw!=='string'||Buffer.byteLength(raw)>limit)throw Error('Missing or oversized object');
  const value=decode(raw);if(hash(value)!==expected)throw Error('Integrity failure');
  const size=Buffer.byteLength(raw);
  if(size<=cacheBytes){if(cache.has(key)){used-=cache.get(key).size;cache.delete(key);}while(used+size>cacheBytes){const k=cache.keys().next().value;used-=cache.get(k).size;cache.delete(k);}cache.set(key,{value,size});used+=size;}
  return value;
 }
 return {async open(){
  const p=await readPointer();
  if(!valid(p?.id)||!Number.isSafeInteger(p.revision)||p.revision<1||p.revision>1e12)throw Error('Invalid pointer');
  const {id,revision}=p;
  const raw=await get('manifest/'+id,id,256*1024,x=>x);
  const m=JSON.parse(raw);
  if(m.version!==2||(m.parent!==null&&!valid(m.parent))||!Array.isArray(m.entries)||m.entries.length>32)throw Error('Invalid manifest');
  const entries=new Map();let total=0;
  for(const e of m.entries){
   if(!/^[a-z][a-z0-9-]*\.(json|xml)$/.test(e.name)||entries.has(e.name)||!valid(e.hash)||!Number.isSafeInteger(e.bytes)||e.bytes<0||!Array.isArray(e.parts)||e.parts.length!==Math.ceil(e.bytes/CHUNK)||!e.parts.every(valid))throw Error('Invalid entry');
   total+=e.bytes;if(total>MAX)throw Error('Capacity exceeded');entries.set(e.name,e);
  }
  if(required.some(n=>!entries.has(n))||JSON.stringify({version:2,parent:m.parent,entries:[...entries.keys()].sort().map(n=>{const e=entries.get(n);return {name:n,bytes:e.bytes,hash:e.hash,parts:e.parts};})})!==raw)throw Error('Noncanonical manifest');
  return Object.freeze({id,revision,async read(name){
   const e=entries.get(name);if(!e)throw Error('Unknown asset');
   const asset=Buffer.alloc(e.bytes);
   for(let i=0;i<e.parts.length;i++){
    const h=e.parts[i],b=await get('block/'+h,h,Math.ceil(CHUNK/3)*4,x=>{const b=Buffer.from(x,'base64');if(b.toString('base64')!==x)throw Error('Invalid encoding');return b;});
    if(b.length!==Math.min(CHUNK,e.bytes-i*CHUNK))throw Error('Invalid block length');b.copy(asset,i*CHUNK);
   }
   if(hash(asset)!==e.hash)throw Error('Asset integrity');
   const value=asset.toString();if(!Buffer.from(value).equals(asset))throw Error('Invalid Unicode');
   if(name.endsWith('.json'))JSON.parse(value);return value;
  }});
 }};
}
// Shadow comparison never replaces the existing response or publishes anything.
export async function compareShadow(session,baseline,names){
 const differences=[];
 for(const name of names)if(await session.read(name)!==await baseline(name))differences.push(name);
 return {id:session.id,revision:session.revision,match:differences.length===0,differences};
}
