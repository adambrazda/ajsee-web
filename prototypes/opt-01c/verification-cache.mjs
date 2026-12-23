// Operation-local bounded cache. Never used across stage/activate calls,
// never stores a missing/unverified object. Size counts serialized UTF-8 bytes;
// runtime object overhead is additional and entry count is separately capped.
import {hash,valid,CHUNK,decodeBlock} from './page-storage.mjs';
export const DEFAULT_VERIFICATION_CACHE=2*CHUNK,MAX_VERIFICATION_CACHE=8*CHUNK;
export function createVerificationCache(get,{maxBytes=DEFAULT_VERIFICATION_CACHE,maxEntries=256}={}){
 if(typeof get!=='function'||!Number.isSafeInteger(maxBytes)||maxBytes<0||maxBytes>MAX_VERIFICATION_CACHE||!Number.isSafeInteger(maxEntries)||maxEntries<1||maxEntries>512)throw Error('Invalid verification cache');
 const entries=new Map();let used=0;
 function check(key,value){
  if(typeof value!=='string')throw Error('Missing or invalid storage object');
  const [kind,id,...rest]=key.split('/');
  if(rest.length||!valid(id))throw Error('Invalid storage key');
  if(kind==='manifest'){
   if(Buffer.byteLength(value)>256*1024||hash(value)!==id)throw Error('Manifest integrity');
  }else if(kind==='block'){
   if(hash(decodeBlock(value))!==id)throw Error('Block integrity');
  }else throw Error('Invalid storage key');
 }
 function insert(key,value){
  const bytes=Buffer.byteLength(value);
  if(!maxBytes||bytes>maxBytes)return;
  if(entries.has(key)){used-=entries.get(key).bytes;entries.delete(key);}
  while(entries.size>=maxEntries||used+bytes>maxBytes){const oldest=entries.keys().next().value;used-=entries.get(oldest).bytes;entries.delete(oldest);}
  entries.set(key,{value,bytes});used+=bytes;
 }
 return Object.freeze({
  async read(key){
   if(entries.has(key)){
    const entry=entries.get(key);entries.delete(key);entries.set(key,entry);return entry.value;
   }
   const actual=await get(key);
   if(actual===null||actual===undefined)return actual;
   // Hash/digest validation before caching: the cache holds only strong-read
   // values, never submitted values, failed checks or missing objects.
   check(key,actual);insert(key,actual);return actual;
  },
  usage:()=>({entries:entries.size,bytes:used})
 });
}
