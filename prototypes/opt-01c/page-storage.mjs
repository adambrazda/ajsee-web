// Versioned, isolated manifest codec. The logical dependent-pages.json
// remains byte-identical across legacy V2 and compressed V3 releases.
import {createHash} from 'node:crypto';
import {brotliCompressSync,brotliDecompressSync,constants} from 'node:zlib';
export const CHUNK=1024*1024,MAX=128*CHUNK,MAX_PAGE=8*CHUNK,MAX_COMPRESSED=MAX_PAGE+65536;
export const DEPENDENTS='dependent-pages.json',CODEC='pages-br-v1';
export const REQUIRED=['catalog.json','approvals.json','registry.json','full-sources.json','title-sources.json','localized-release.json','sitemap.xml','indexnow-manifest.json','history.json','refresh-status.json'];
export const hash=v=>createHash('sha256').update(v).digest('hex');
export const valid=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const LANGS=['cs','en','de','sk','pl','hu'],CITIES=['praha','brno','ostrava','plzen','zlin','bratislava'];
export const PAGE_URLS=Object.freeze(LANGS.flatMap(lang=>{
 const prefix='https://ajsee.cz'+(lang==='cs'?'':'/'+lang);
 return [prefix+'/',prefix+(lang==='cs'?'/events':'/events/'),...CITIES.map(city=>prefix+'/akce/'+city+'/')];
}));
const urls=new Set(PAGE_URLS);
const exactUrls=entries=>entries.length===urls.size&&new Set(entries).size===urls.size&&entries.every(u=>urls.has(u));
const byteLength=v=>Buffer.byteLength(v);
const validSize=(n,max,min=0)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
export function parseDependent(raw,{incrementalCanonical=false}={}){
 if(typeof raw!=='string'||!raw.isWellFormed()||byteLength(raw)>MAX)throw Error('Invalid dependent asset');
 const doc=JSON.parse(raw);
 if(!doc||doc.version!==1||!doc.html||typeof doc.html!=='object'||Array.isArray(doc.html)||!exactUrls(Object.keys(doc.html)))throw Error('Invalid dependent page coverage');
 const entries=Object.entries(doc.html);
 for(const [,body] of entries)if(typeof body!=='string'||!body.isWellFormed()||!validSize(byteLength(body),MAX_PAGE,1))throw Error('Invalid dependent page');
 if(incrementalCanonical){
  // Compare exact canonical JSON in bounded page-sized fragments. No second
  // full serialization; startsWith uses the original UTF-16 offsets.
  let offset=0;
  const consume=fragment=>{if(!raw.startsWith(fragment,offset))throw Error('Noncanonical dependent asset');offset+=fragment.length;};
  consume('{"version":1,"html":{');
  for(const [i,[url,body]] of entries.entries()){if(i)consume(',');consume(JSON.stringify(url)+':');consume(JSON.stringify(body));}
  consume('}}');if(offset!==raw.length)throw Error('Noncanonical dependent asset');
 }else if(JSON.stringify({version:1,html:doc.html})!==raw)throw Error('Noncanonical dependent asset');
 return entries;
}
export function encodePage(url,body){
 if(!urls.has(url)||typeof body!=='string'||!body.isWellFormed()||!validSize(byteLength(body),MAX_PAGE,1))throw Error('Invalid dependent page');
 const raw=Buffer.from(body);
 const compressed=brotliCompressSync(raw,{params:{[constants.BROTLI_PARAM_QUALITY]:4}});
 if(!validSize(compressed.length,MAX_COMPRESSED,1))throw Error('Compressed page capacity exceeded');
 const parts=[],blocks=[];
 for(let i=0;i<compressed.length;i+=CHUNK){
  const block=compressed.subarray(i,i+CHUNK),id=hash(block);
  parts.push(id);blocks.push([id,block]);
 }
 return {page:{url,bytes:raw.length,hash:hash(raw),compressedBytes:compressed.length,compressedHash:hash(compressed),parts},blocks};
}
const validParts=(parts,n)=>Array.isArray(parts)&&parts.length===Math.ceil(n/CHUNK)&&parts.every(valid);
function pageEntry(p){
 if(!p||!urls.has(p.url)||!validSize(p.bytes,MAX_PAGE,1)||!valid(p.hash)||!validSize(p.compressedBytes,MAX_COMPRESSED,1)||!valid(p.compressedHash)||!validParts(p.parts,p.compressedBytes))throw Error('Invalid compressed page entry');
 return {url:p.url,bytes:p.bytes,hash:p.hash,compressedBytes:p.compressedBytes,compressedHash:p.compressedHash,parts:p.parts};
}
export function parseManifest(raw){
 if(typeof raw!=='string'||byteLength(raw)>256*1024)throw Error('Manifest capacity');
 const m=JSON.parse(raw);
 if(!m||![2,3].includes(m.version)||(m.parent!==null&&!valid(m.parent))||!Array.isArray(m.entries)||m.entries.length>32)throw Error('Invalid manifest');
 const entries=new Map();let total=0,compressed=0;
 for(const e of m.entries){
  if(!e||!(/^[a-z][a-z0-9-]*\.(json|xml)$/).test(e.name)||entries.has(e.name)||!validSize(e.bytes,MAX)||!valid(e.hash))throw Error('Invalid entry');
  total+=e.bytes;if(total>MAX)throw Error('Capacity exceeded');
  let canonical;
  if(e.codec!==undefined){
   if(m.version!==3||e.name!==DEPENDENTS||e.codec!==CODEC||!Array.isArray(e.pages)||!exactUrls(e.pages.map(p=>p?.url)))throw Error('Invalid page codec');
   const pages=e.pages.map(pageEntry);
   if(pages.reduce((n,p)=>n+p.bytes,0)>e.bytes)throw Error('Invalid page size');
   canonical={name:e.name,bytes:e.bytes,hash:e.hash,codec:CODEC,pages};compressed++;
  }else{
   if(!validParts(e.parts,e.bytes))throw Error('Invalid entry');
   canonical={name:e.name,bytes:e.bytes,hash:e.hash,parts:e.parts};
  }
  entries.set(e.name,canonical);
 }
 if((m.version===3?compressed!==1:compressed!==0)||REQUIRED.some(n=>!entries.has(n)))throw Error('Incomplete candidate');
 const canonical=JSON.stringify({version:m.version,parent:m.parent,entries:[...entries.keys()].sort().map(n=>entries.get(n))});
 if(canonical!==raw)throw Error('Noncanonical manifest');
 return {version:m.version,parent:m.parent,entries};
}
export function decodeBlock(raw){
 if(typeof raw!=='string'||raw.length>Math.ceil(CHUNK/3)*4)throw Error('Missing or oversized block');
 const b=Buffer.from(raw,'base64');
 if(b.toString('base64')!==raw)throw Error('Block integrity');
 return b;
}
export function verifyBlock(b,id,length){
 if(!Buffer.isBuffer(b)||b.length!==length||hash(b)!==id)throw Error('Block integrity');
 return b;
}
function utf8(buffer){
 const value=buffer.toString('utf8');
 if(!Buffer.from(value).equals(buffer))throw Error('Invalid Unicode');
 return value;
}
export function verifiedText(buffer,bytes,id){
 if(buffer.length!==bytes||hash(buffer)!==id)throw Error('Asset integrity');
 return utf8(buffer);
}
export function decodePage(p,compressed){
 if(compressed.length!==p.compressedBytes||hash(compressed)!==p.compressedHash)throw Error('Compressed page integrity');
 // The declared output length is bounded by the validated manifest. Never
 // decompress unbounded data; a valid compressed hash alone is insufficient.
 let raw;try{raw=brotliDecompressSync(compressed,{maxOutputLength:p.bytes});}
 catch{throw Error('Compressed page decode rejected');}
 return verifiedText(raw,p.bytes,p.hash);
}
export function materializeDependent(e,entries){
 const raw=JSON.stringify({version:1,html:Object.fromEntries(entries)});
 if(byteLength(raw)!==e.bytes||hash(raw)!==e.hash)throw Error('Dependent asset integrity');
 return raw;
}
export async function collectParts({bytes,hash:id,parts},getBlock){
 const result=Buffer.alloc(bytes);
 for(let i=0;i<parts.length;i++){
  const block=verifyBlock(await getBlock(parts[i]),parts[i],Math.min(CHUNK,bytes-i*CHUNK));
  block.copy(result,i*CHUNK);
 }
 if(hash(result)!==id)throw Error('Asset integrity');
 return result;
}
export async function readPage(p,getBlock){
 return decodePage(p,await collectParts({bytes:p.compressedBytes,hash:p.compressedHash,parts:p.parts},getBlock));
}
export async function readAsset(e,getBlock){
 if(e.codec===CODEC){
  const entries=[];
  for(const p of e.pages)entries.push([p.url,await readPage(p,getBlock)]);
  return materializeDependent(e,entries);
 }
 const value=utf8(await collectParts(e,getBlock));
 if(e.name.endsWith('.json'))JSON.parse(value);
 return value;
}


// Verify the exact canonical logical asset without retaining all decoded pages.
// The manifest has already validated coverage/order/size. Every physical part,
// compressed hash, decompressed length/hash, UTF-8 and logical digest is checked.
export async function verifyDependentAsset(e,getBlock){
 if(e.codec!==CODEC)throw Error('Unexpected page codec');
 const digest=createHash('sha256');let bytes=0;
 function add(fragment){bytes+=byteLength(fragment);if(bytes>e.bytes)throw Error('Dependent asset integrity');digest.update(fragment);}
 add('{"version":1,"html":{');
 for(const [i,p] of e.pages.entries()){
  if(i)add(',');add(JSON.stringify(p.url)+':');add(JSON.stringify(await readPage(p,getBlock)));
 }
 add('}}');
 if(bytes!==e.bytes||digest.digest('hex')!==e.hash)throw Error('Dependent asset integrity');
}
