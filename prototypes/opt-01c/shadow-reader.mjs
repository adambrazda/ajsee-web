import {hash,valid,CHUNK,DEPENDENTS,CODEC,PAGE_URLS,parseManifest,decodeBlock,parseDependent,readAsset,readPage as readCompressedPage} from './page-storage.mjs';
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
  const m=parseManifest(raw),entries=m.entries;
  const getBlock=id=>get('block/'+id,id,Math.ceil(CHUNK/3)*4,decodeBlock);
  async function read(name){
   const e=entries.get(name);if(!e)throw Error('Unknown asset');
   return readAsset(e,getBlock);
  }
  return Object.freeze({id,revision,read,async readPage(url){
   if(!PAGE_URLS.includes(url))throw Error('Unknown dependent URL');
   const e=entries.get(DEPENDENTS);if(!e)throw Error('Missing dependent asset');
   if(e.codec===CODEC)return readCompressedPage(e.pages.find(p=>p.url===url),getBlock);
   // A pinned legacy release must be read and verified in full.
   return new Map(parseDependent(await read(DEPENDENTS))).get(url);
  }});
 }};
}
// Shadow comparison never replaces the existing response or publishes anything.
export async function compareShadow(session,baseline,names){
 const differences=[];
 for(const name of names)if(await session.read(name)!==await baseline(name))differences.push(name);
 return {id:session.id,revision:session.revision,match:differences.length===0,differences};
}
