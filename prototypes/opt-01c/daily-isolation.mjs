// Offline test harness checkpoint. This is not a production storage adapter.
import {createHash} from 'node:crypto';
import {readFile,stat,writeFile,rename,rm} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
const MAX_BYTES=64*1024**2;
// Exact, independently reported E22 artifacts from all four warm-process cycles.
export const E22_RELEASE_DIGESTS=Object.freeze([
 '70e7b26d7bde244174c514496145c269c44f19796c3d2652b28fd8431c1d6cb7',
 'dab66be2deaa8664073ae6f958f8c87309696487fd029fcaf808aba57cecd1cb',
 'c43d270dde1fcfe880154ad62c2053fc9895622e4cf4d5b2383b089d68d4dc41',
 '93d0d998a5b76e8b6a0cb329dc27d0e2b0c8fc7ea7dd5317a31ec3c15bc4efcf'
]);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const hash=x=>createHash('sha256').update(x).digest('hex');
const validIds=ids=>Array.isArray(ids)&&ids.length===6&&new Set(ids).size===6&&ids.every(id=>typeof id==='string'&&/^(smsticket|colosseumticket)-e18-[a-z]+-\d+$/.test(id));
function validate(raw,nextDay){
 if(!Number.isSafeInteger(nextDay)||nextDay<1||nextDay>4||raw?.version!==1||raw.nextDay!==nextDay||raw.cas!==nextDay+1||raw.evidenceBuilds!==nextDay*3||raw.pointer?.revision!==nextDay+1||!hex(raw.pointer.id)||!validIds(raw.replacementIds)||!validIds(raw.driftIds)||raw.replacementIds.some(id=>raw.driftIds.includes(id))||!Array.isArray(raw.objects)||raw.objects.length>10000)throw Error('Invalid isolated day checkpoint');
 const values=new Map();
 for(const row of raw.objects){
  if(!Array.isArray(row)||row.length!==2)throw Error('Invalid checkpoint object');
  const [key,value]=row;
  if(typeof key!=='string'||typeof value!=='string'||values.has(key))throw Error('Invalid or duplicate checkpoint object');
  const match=key.match(/^(block|manifest)\/([a-f0-9]{64})$/);
  if(!match)throw Error('Invalid checkpoint object address');
  const data=match[1]==='block'?Buffer.from(value,'base64'):value;
  if(match[1]==='block'&&(data.length>1024**2||data.toString('base64')!==value))throw Error('Invalid checkpoint block');
  if(hash(data)!==match[2])throw Error('Checkpoint object integrity mismatch');
  values.set(key,value);
 }
 if(!values.has('manifest/'+raw.pointer.id))throw Error('Checkpoint active manifest missing');
 return {pointer:raw.pointer,cas:raw.cas,evidenceBuilds:raw.evidenceBuilds,replacementIds:raw.replacementIds,driftIds:raw.driftIds,values};
}
function pathAllowed(path){if(typeof path!=='string'||!isAbsolute(path))throw Error('Absolute isolated checkpoint path required');}
export async function readDailyCheckpoint(path,nextDay){
 pathAllowed(path);const info=await stat(path);if(!info.isFile()||info.size>MAX_BYTES)throw Error('Invalid checkpoint size');
 return validate(JSON.parse(await readFile(path,'utf8')),nextDay);
}
export async function writeDailyCheckpoint(path,{nextDay,pointer,cas,evidenceBuilds,replacementIds,driftIds,values}){
 pathAllowed(path);if(!(values instanceof Map))throw Error('Invalid simulated object store');
 const data={version:1,nextDay,pointer,cas,evidenceBuilds,replacementIds:[...replacementIds],driftIds:[...driftIds],objects:[...values]};
 validate(data,nextDay);
 const payload=JSON.stringify(data);if(Buffer.byteLength(payload)>MAX_BYTES)throw Error('Checkpoint exceeds capacity');
 const temp=path+'.next';
 try{await writeFile(temp,payload,{flag:'wx',mode:0o600});await rename(temp,path);}
 finally{await rm(temp,{force:true});}
}
// All workers run sequentially. These separately measured OS high-water
// marks are added as a conservative upper bound, not a simultaneous sample.
export function isolatedRssUpperBound(parentPeak,workerPeaks){
 if(!Number.isSafeInteger(parentPeak)||parentPeak<=0||!Array.isArray(workerPeaks)||workerPeaks.length===0||workerPeaks.some(n=>!Number.isSafeInteger(n)||n<=0))throw Error('Invalid isolated RSS measurement');
 const upperBound=parentPeak+Math.max(...workerPeaks);
 if(!Number.isSafeInteger(upperBound))throw Error('Invalid isolated RSS sum');
 return upperBound;
}
