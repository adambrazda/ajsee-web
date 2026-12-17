// Isolated adapter. No credentials, environment discovery, routes or scheduler.
import {candidate} from './publication.mjs';
const validId = id => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);
const pointerKey = 'active';
const releaseKey = id => { if (!validId(id)) throw Error('Invalid release ID'); return 'release/'+id; };
function rebuild(input) {
 const result = candidate(input.files, JSON.parse(input.manifest).parent);
 if(result.id!==input.id || result.manifest!==input.manifest) throw Error('Integrity mismatch');
 return result;
}
function checked(entry) {
 if(entry===null) return null;
 if(!entry || typeof entry.etag!=='string' || !entry.etag || !entry.data) throw Error('Invalid storage metadata');
 return entry;
}
function modified(result) {
 if(typeof result?.modified!=='boolean') throw Error('Uncertain write; reread before retry');
 return result.modified;
}
// Explicit dependency injection only; caller must supply a private isolated store.
export function createDurablePublication(store) {
 if(!store || typeof store.getWithMetadata!=='function' || typeof store.setJSON!=='function') throw Error('Missing isolated store');
 async function get(key) { return checked(await store.getWithMetadata(key,{type:'json'})); }
 async function pointer() {
  const entry=await get(pointerKey);
  if(!entry) return {id:null,revision:0,etag:null};
  const {id,revision}=entry.data;
  if(!validId(id)||!Number.isSafeInteger(revision)||revision<1) throw Error('Invalid pointer');
  return {id,revision,etag:entry.etag};
 }
 async function verify(id) {
  const entry=await get(releaseKey(id));
  if(!entry) throw Error('Missing release');
  const result=rebuild(entry.data);
  if(result.id!==id) throw Error('Wrong release');
  return result;
 }
 function same(a,b) { return a?.id===b.id && a.revision===b.revision && a.etag===b.etag; }
 async function switchTo(id,current) {
  if(current.revision>=Number.MAX_SAFE_INTEGER) throw Error('Revision exhausted');
  return modified(await store.setJSON(pointerKey,{id,revision:current.revision+1},current.etag===null?{onlyIfNew:true}:{onlyIfMatch:current.etag}));
 }
 return {
  pointer,
  async stage(input) {
   const value=rebuild(input);
   const key=releaseKey(value.id);
   await modified(await store.setJSON(key,value,{onlyIfNew:true}));
   await verify(value.id);
   return value.id;
  },
  async activate(id,expected) {
   const current=await pointer();
   if(!same(expected,current)) return false;
   const value=await verify(id);
   if(JSON.parse(value.manifest).parent!==current.id) throw Error('Wrong baseline');
   return switchTo(id,current);
  },
  async read() {
   const current=await pointer();
   return current.id===null?null:verify(current.id);
  },
  async rollback(id,expected) {
   const current=await pointer();
   if(!same(expected,current)) return false;
   if(!current.id || !validId(id) || JSON.parse((await verify(current.id)).manifest).parent!==id) throw Error('Not immediate predecessor');
   await verify(id);
   return switchTo(id,current);
  }
 };
}
