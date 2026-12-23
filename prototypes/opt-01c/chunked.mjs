import {createHash} from 'node:crypto';
import {CAS_LUA} from './hybrid.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const valid=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const required=['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','sitemap.xml','indexnow-manifest.json','history.json','refresh-status.json'];
import {DEPENDENTS,CODEC,parseDependent,encodePage,parseManifest,decodeBlock,readAsset,verifyDependentAsset} from './page-storage.mjs';
import {createVerificationCache,MAX_VERIFICATION_CACHE} from './verification-cache.mjs';
const CHUNK=1024*1024, MAX=128*CHUNK;
export function chunkCandidate(files,parent=null){
 if(parent!==null&&!valid(parent))throw Error('Invalid parent');
 const names=Object.keys(files).sort();
 if(names.length>32||required.some(n=>!names.includes(n)))throw Error('Incomplete candidate');
 let total=0;const blocks=new Map();
 const entries=names.map(name=>{
  if(!/^[a-z][a-z0-9-]*\.(json|xml)$/.test(name)||typeof files[name]!=='string')throw Error('Invalid asset');
  const bytes=Buffer.from(files[name]);total+=bytes.length;
  if(total>MAX)throw Error('Capacity exceeded');
  if(bytes.toString()!==files[name])throw Error('Invalid Unicode');
  if(name.endsWith('.json'))JSON.parse(files[name]);
  const parts=[];
  for(let i=0;i<bytes.length;i+=CHUNK){const b=bytes.subarray(i,i+CHUNK),id=hash(b);blocks.set(id,b.toString('base64'));parts.push(id);}
  return {name,bytes:bytes.length,hash:hash(bytes),parts};
 });
 const manifest=JSON.stringify({version:2,parent,entries});
 return {id:hash(manifest),manifest,blocks,total};
}
// Sequential staging: retain only one encoded block at a time; manifest format unchanged.
export async function stageSequential(files,parent,put,{compressDependentPages=false,streamStageVerification=false}={}){
 if(typeof compressDependentPages!=='boolean'||typeof streamStageVerification!=='boolean')throw Error('Invalid storage codec configuration');
 if(parent!==null&&!valid(parent))throw Error('Invalid parent');
 const names=Object.keys(files).sort();
 if(names.length>32||required.some(n=>!names.includes(n)))throw Error('Incomplete candidate');
 let total=0;
 for(const name of names){
  if(!/^[a-z][a-z0-9-]*\.(json|xml)$/.test(name)||typeof files[name]!=='string')throw Error('Invalid asset');
  total+=Buffer.byteLength(files[name]);if(total>MAX)throw Error('Capacity exceeded');
  if(name.endsWith('.json')&&!(streamStageVerification&&compressDependentPages&&name===DEPENDENTS))JSON.parse(files[name]);
  if(!files[name].isWellFormed())throw Error('Invalid Unicode');
 }
 const dependent=compressDependentPages&&Object.hasOwn(files,DEPENDENTS)?parseDependent(files[DEPENDENTS],{incrementalCanonical:streamStageVerification}):null;
 const entries=[];
 for(const name of names){
  if(name===DEPENDENTS&&dependent){
   const pages=[];
   for(const [url,body] of dependent){
    const {page,blocks}=encodePage(url,body);
    for(const [id,block] of blocks)await put('block/'+id,block.toString('base64'));
    pages.push(page);
   }
   entries.push({name,bytes:Buffer.byteLength(files[name]),hash:hash(files[name]),codec:CODEC,pages});continue;
  }
  const value=files[name],digest=createHash('sha256'),parts=[];
  let pending=Buffer.alloc(0);
  async function emit(b){const id=hash(b);digest.update(b);await put('block/'+id,b.toString('base64'));parts.push(id);}
  for(let i=0;i<value.length;){
   let end=Math.min(i+CHUNK/4,value.length);
   if(end<value.length&&value.charCodeAt(end-1)>=0xd800&&value.charCodeAt(end-1)<=0xdbff)end++;
   const bytes=Buffer.from(value.slice(i,end));i=end;
   const joined=Buffer.concat([pending,bytes]);
   if(joined.length>=CHUNK){await emit(joined.subarray(0,CHUNK));pending=Buffer.from(joined.subarray(CHUNK));}
   else pending=joined;
  }
  if(pending.length)await emit(pending);
  entries.push({name,bytes:Buffer.byteLength(value),hash:digest.digest('hex'),parts});
 }
 const manifest=JSON.stringify({version:dependent?3:2,parent,entries}),id=hash(manifest);
 parseManifest(manifest);
 await put('manifest/'+id,manifest);return id;
}
export function createChunkedPublication({blobs,redis,key,validateSEO,compressDependentPages=false,verificationCacheBytes=0,streamStageVerification=false}){
 if(!Number.isSafeInteger(verificationCacheBytes)||verificationCacheBytes<0||verificationCacheBytes>MAX_VERIFICATION_CACHE||typeof compressDependentPages!=='boolean'||typeof streamStageVerification!=='boolean'||!/^opt-01e3g-test:[a-z0-9-]{12,80}:active$/.test(key)||typeof validateSEO!=='function')throw Error('Isolated dependencies required');
 const get=async k=>(await blobs.getWithMetadata(k,{type:'json',consistency:'strong'}))?.data;
 const operationRead=()=>verificationCacheBytes?createVerificationCache(get,{maxBytes:verificationCacheBytes}).read:get;
 // A cache is scoped to one operation. Activation always starts from fresh
 // strong reads, even if stage and activate share the same adapter object.
 async function put(k,value,read=get){
  const old=await read(k);
  if(compressDependentPages&&old!==undefined&&old!==null){if(old!==value)throw Error('Stored integrity mismatch');return;}
  if(old===undefined||old===null){const result=await blobs.setJSON(k,value,{onlyIfNew:true});if(typeof result?.modified!=='boolean')throw Error('Uncertain write');}
  if(await read(k)!==value)throw Error('Stored integrity mismatch');
 }
 async function pointer(){
  let p=await redis.get(key);if(typeof p==='string')p=JSON.parse(p);
  if(p===null)return {id:null,revision:0};
  if(!valid(p?.id)||!Number.isSafeInteger(p.revision)||p.revision<1||p.revision>1e12)throw Error('Invalid pointer');
  return {id:p.id,revision:p.revision};
 }
 async function verify(id,read=operationRead(),discard=false){
  if(!valid(id))throw Error('Invalid release');
  const manifest=await read('manifest/'+id);
  if(typeof manifest!=='string'||manifest.length>256*1024||hash(manifest)!==id)throw Error('Manifest integrity');
  const m=parseManifest(manifest);
  const files=Object.create(null);
  const getBlock=async id=>decodeBlock(await read('block/'+id));
  for(const [name,entry] of m.entries){
   if(discard&&entry.codec===CODEC)await verifyDependentAsset(entry,getBlock);
   else {const asset=await readAsset(entry,getBlock);if(!discard)files[name]=asset;}
  }
  return {id,manifest,files};
 }
 // Scope the shared, bounded strong-read cache to verification only,
 // not the independent semantic renderer or CAS. I/O and checks are identical.
 async function verifiedPair(id,previousId){
  const read=operationRead();
  const next=await verify(id,read),prev=previousId===null?null:await verify(previousId,read);
  return {next,prev};
 }
 async function change(id,expected,rollback){
  const p=await pointer();if(p.id!==expected?.id||p.revision!==expected?.revision)return false;
  const {next,prev}=await verifiedPair(id,p.id);
  if(rollback?(!prev||JSON.parse(prev.manifest).parent!==id):JSON.parse(next.manifest).parent!==p.id)throw Error('Wrong baseline');
  // Verified release fields and asset contents are immutable strings. Copies
  // isolate maps from callbacks without duplicating multi-megabyte strings.
  const copy=r=>r===null?null:{id:r.id,manifest:r.manifest,files:{...r.files}};
  if(await validateSEO(copy(next),copy(prev))!==true)throw Error('SEO rejected');
  if(p.revision>=1e12)throw Error('Revision exhausted');
  const result=await redis.eval(CAS_LUA,[key],[JSON.stringify(p),JSON.stringify({id,revision:p.revision+1})]);
  if(result!==0&&result!==1)throw Error('Uncertain CAS; inspect before retry');
  return result===1;
 }
 async function readLedger(id){
  if(!valid(id))throw Error('Invalid release');
  const read=operationRead(),manifest=await read('manifest/'+id);
  if(typeof manifest!=='string'||manifest.length>256*1024||hash(manifest)!==id)throw Error('Manifest integrity');
  const m=parseManifest(manifest),files=Object.create(null);
  for(const name of ['refresh-status.json','daily-ledger.json']){
   const entry=m.entries.get(name);
   if(!entry){if(name==='refresh-status.json')throw Error('Missing refresh status');continue;}
   files[name]=await readAsset(entry,async id=>decodeBlock(await read('block/'+id)));
  }
  return {id,files};
 }
 return {pointer,readLedger,readVerified:id=>verify(id),async stage(files,parent=null){
  const read=operationRead();
  const id=await stageSequential(files,parent,(k,v)=>put(k,v,read),{compressDependentPages,streamStageVerification});await verify(id,read,streamStageVerification);return id;
 },activate:(id,p)=>change(id,p,false),rollback:(id,p)=>change(id,p,true),async read(){const p=await pointer();return p.id===null?null:verify(p.id);}};
}
