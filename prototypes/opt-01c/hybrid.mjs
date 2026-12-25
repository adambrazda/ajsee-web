// Isolated contract only: no environment, credentials, network or production routes.
import {candidate} from './publication.mjs';
const validId = id => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);
const empty = () => ({id:null,revision:0});
function pointer(value) {
 if(value===null) return empty();
 if(!value || !validId(value.id) || !Number.isSafeInteger(value.revision) || value.revision<1) throw Error('Invalid pointer');
 return {id:value.id,revision:value.revision};
}
const same=(a,b)=>a?.id===b.id && a?.revision===b.revision;
export const CAS_LUA = `
local raw = redis.call('GET', KEYS[1])
local current = {id=cjson.null,revision=0}
if raw then current=cjson.decode(raw) end
local expected=cjson.decode(ARGV[1])
local next=cjson.decode(ARGV[2])
if current.id ~= expected.id or current.revision ~= expected.revision then return 0 end
if next.revision ~= current.revision+1 then return redis.error_reply('invalid revision') end
redis.call('SET',KEYS[1],ARGV[2])
return 1
`;
export function createHybridPublication({blobs,redis,key,validateSEO}) {
 if(!/^opt-01e3-test:[a-z0-9-]{12,80}:active$/.test(key)||typeof validateSEO!=='function'||typeof blobs?.getWithMetadata!=='function'||typeof blobs?.setJSON!=='function'||typeof redis?.get!=='function'||typeof redis?.eval!=='function') throw Error('Missing isolated dependencies');
 const rebuild=input=>{
  const result=candidate(input.files,JSON.parse(input.manifest).parent);
  if(result.id!==input.id||result.manifest!==input.manifest) throw Error('Integrity mismatch');
  return result;
 };
 async function readPointer(){const raw=await redis.get(key);return pointer(typeof raw==='string'?JSON.parse(raw):raw);}
 async function verify(id){
  if(!validId(id)) throw Error('Invalid release');
  const entry=await blobs.getWithMetadata('release/'+id,{type:'json',consistency:'strong'});
  if(!entry?.data) throw Error('Missing release');
  const value=rebuild(entry.data);
  if(value.id!==id) throw Error('Wrong release');
  return value;
 }
 async function gate(value,current){if(await validateSEO(structuredClone(value),structuredClone(current))!==true)throw Error('SEO rejected');}
 async function change(id,expected,rollback){
  const current=await readPointer();
  if(!same(expected,current))return false;
  const value=await verify(id);
  const previous=current.id===null?null:await verify(current.id);
  if(rollback?(!previous||JSON.parse(previous.manifest).parent!==id):JSON.parse(value.manifest).parent!==current.id)throw Error('Wrong baseline');
  await gate(value,previous);
  if(current.revision>=Number.MAX_SAFE_INTEGER)throw Error('Revision exhausted');
  const next={id,revision:current.revision+1};
  const result=await redis.eval(CAS_LUA,[key],[JSON.stringify(current),JSON.stringify(next)]);
  if(result!==0&&result!==1)throw Error('Uncertain CAS; inspect before retry');
  return result===1;
 }
 return {
  pointer:readPointer,
  async stage(input){
   const value=rebuild(input);
   const result=await blobs.setJSON('release/'+value.id,value,{onlyIfNew:true});
   if(typeof result?.modified!=='boolean')throw Error('Uncertain stage');
   await verify(value.id);
   return value.id;
  },
  activate:(id,expected)=>change(id,expected,false),
  rollback:(id,expected)=>change(id,expected,true),
  async read(){const current=await readPointer();return current.id===null?null:verify(current.id);}
 };
}
