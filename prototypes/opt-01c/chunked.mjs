import {createHash} from 'node:crypto';
import {CAS_LUA} from './hybrid.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const valid=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const required=['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','sitemap.xml','indexnow-manifest.json','history.json','refresh-status.json'];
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
export async function stageSequential(files,parent,put){
 if(parent!==null&&!valid(parent))throw Error('Invalid parent');
 const names=Object.keys(files).sort();
 if(names.length>32||required.some(n=>!names.includes(n)))throw Error('Incomplete candidate');
 let total=0;
 for(const name of names){
  if(!/^[a-z][a-z0-9-]*\.(json|xml)$/.test(name)||typeof files[name]!=='string')throw Error('Invalid asset');
  total+=Buffer.byteLength(files[name]);if(total>MAX)throw Error('Capacity exceeded');
  if(name.endsWith('.json'))JSON.parse(files[name]);
  if(!files[name].isWellFormed())throw Error('Invalid Unicode');
 }
 const entries=[];
 for(const name of names){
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
 const manifest=JSON.stringify({version:2,parent,entries}),id=hash(manifest);
 await put('manifest/'+id,manifest);return id;
}
export function createChunkedPublication({blobs,redis,key,validateSEO}){
 if(!/^opt-01e3g-test:[a-z0-9-]{12,80}:active$/.test(key)||typeof validateSEO!=='function')throw Error('Isolated dependencies required');
 const get=async k=>(await blobs.getWithMetadata(k,{type:'json',consistency:'strong'}))?.data;
 async function put(k,value){
  const old=await get(k);
  if(old===undefined||old===null){const result=await blobs.setJSON(k,value,{onlyIfNew:true});if(typeof result?.modified!=='boolean')throw Error('Uncertain write');}
  if(await get(k)!==value)throw Error('Stored integrity mismatch');
 }
 async function pointer(){
  let p=await redis.get(key);if(typeof p==='string')p=JSON.parse(p);
  if(p===null)return {id:null,revision:0};
  if(!valid(p?.id)||!Number.isSafeInteger(p.revision)||p.revision<1||p.revision>1e12)throw Error('Invalid pointer');
  return {id:p.id,revision:p.revision};
 }
 async function verify(id){
  if(!valid(id))throw Error('Invalid release');
  const manifest=await get('manifest/'+id);
  if(typeof manifest!=='string'||manifest.length>256*1024||hash(manifest)!==id)throw Error('Manifest integrity');
  const m=JSON.parse(manifest);
  if(m.version!==2||!Array.isArray(m.entries)||m.entries.length>32)throw Error('Invalid manifest');
  const files=Object.create(null);let total=0;
  for(const e of m.entries){
   if(!/^[a-z][a-z0-9-]*\.(json|xml)$/.test(e.name)||Object.hasOwn(files,e.name)||!Number.isSafeInteger(e.bytes)||e.bytes<0||!Array.isArray(e.parts)||e.parts.length!==Math.ceil(e.bytes/CHUNK))throw Error('Invalid entry');
   total+=e.bytes;if(total>MAX)throw Error('Capacity exceeded');
   const asset=Buffer.alloc(e.bytes);const digest=createHash('sha256');
   for(let i=0;i<e.parts.length;i++){
    const h=e.parts[i];if(!valid(h))throw Error('Invalid block');
    const raw=await get('block/'+h);
    if(typeof raw!=='string'||raw.length>Math.ceil(CHUNK/3)*4)throw Error('Missing or oversized block');
    const b=Buffer.from(raw,'base64');
    if(b.toString('base64')!==raw||hash(b)!==h||b.length!==Math.min(CHUNK,e.bytes-i*CHUNK))throw Error('Block integrity');
    digest.update(b);b.copy(asset,i*CHUNK);
   }
   if(digest.digest('hex')!==e.hash)throw Error('Asset integrity');
   const value=asset.toString();if(!Buffer.from(value).equals(asset))throw Error('Invalid Unicode');
   if(e.name.endsWith('.json'))JSON.parse(value);
   files[e.name]=value;
  }
  const names=Object.keys(files).sort();
  if(m.parent!==null&&!valid(m.parent)||required.some(n=>!names.includes(n)))throw Error('Incomplete candidate');
  const canonical=JSON.stringify({version:2,parent:m.parent,entries:names.map(name=>{const e=m.entries.find(x=>x.name===name);return {name,bytes:e.bytes,hash:e.hash,parts:e.parts};})});
  if(canonical!==manifest)throw Error('Noncanonical manifest');
  return {id,manifest,files};
 }
 async function change(id,expected,rollback){
  const p=await pointer();if(p.id!==expected?.id||p.revision!==expected?.revision)return false;
  const next=await verify(id),prev=p.id===null?null:await verify(p.id);
  if(rollback?(!prev||JSON.parse(prev.manifest).parent!==id):JSON.parse(next.manifest).parent!==p.id)throw Error('Wrong baseline');
  if(await validateSEO(structuredClone(next),structuredClone(prev))!==true)throw Error('SEO rejected');
  if(p.revision>=1e12)throw Error('Revision exhausted');
  const result=await redis.eval(CAS_LUA,[key],[JSON.stringify(p),JSON.stringify({id,revision:p.revision+1})]);
  if(result!==0&&result!==1)throw Error('Uncertain CAS; inspect before retry');
  return result===1;
 }
 return {pointer,readVerified:verify,async stage(files,parent=null){
  const id=await stageSequential(files,parent,put);await verify(id);return id;
 },activate:(id,p)=>change(id,p,false),rollback:(id,p)=>change(id,p,true),async read(){const p=await pointer();return p.id===null?null:verify(p.id);}};
}
