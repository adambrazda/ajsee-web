import {createHash} from 'node:crypto';
const hash=x=>createHash('sha256').update(x).digest('hex');
const valid=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
import {CHUNK,CODEC,parseManifest,verifyBlock,decodePage,materializeDependent} from './page-storage.mjs';
const DAY=86400000;
export function planRetention({now,active,backups,manifests,blocks,complete,quiescent}){
 if(complete!==true||quiescent!==true||!Number.isSafeInteger(now)||!valid(active?.id)||!Number.isSafeInteger(active.revision)||active.revision<1||!Array.isArray(backups)||!Array.isArray(manifests)||!Array.isArray(blocks))throw Error('Unverified inventory');
 const m=new Map(),b=new Map();
 const age=t=>{if(!Number.isSafeInteger(t)||t<0||t>now)throw Error('Invalid timestamp');return now-t;};
 for(const x of blocks){
  if(!valid(x.id)||b.has(x.id)||typeof x.value!=='string')throw Error('Invalid block inventory');
  const raw=Buffer.from(x.value,'base64');
  if(raw.length>1048576||raw.toString('base64')!==x.value||hash(raw)!==x.id)throw Error('Block integrity');
  age(x.createdAt);b.set(x.id,x);
 }
 for(const x of manifests){
  if(!valid(x.id)||m.has(x.id)||typeof x.manifest!=='string'||hash(x.manifest)!==x.id||!['published','staged'].includes(x.state))throw Error('Manifest integrity');
  age(x.createdAt);const v=parseManifest(x.manifest);
  const refs=new Set();
  function verifyParts(entry,collect=false){
   const h=createHash('sha256');let size=0;const data=collect?Buffer.alloc(entry.bytes):null;
   for(let i=0;i<entry.parts.length;i++){
    const id=entry.parts[i];if(!b.has(id))throw Error('Missing block');
    const raw=verifyBlock(Buffer.from(b.get(id).value,'base64'),id,Math.min(CHUNK,entry.bytes-i*CHUNK));
    h.update(raw);if(data)raw.copy(data,size);size+=raw.length;refs.add(id);
   }
   if(size!==entry.bytes||h.digest('hex')!==entry.hash)throw Error('Asset integrity');
   return data;
  }
  for(const e of v.entries.values()){
   if(e.codec===CODEC){
    const pages=[];
    for(const p of e.pages){
     const data=verifyParts({bytes:p.compressedBytes,hash:p.compressedHash,parts:p.parts},true);
     pages.push([p.url,decodePage(p,data)]);
    }
    materializeDependent(e,pages);
   }else verifyParts(e);
  }
  m.set(x.id,{...x,parent:v.parent,refs});
 }
 if(!m.has(active.id)||m.get(active.id).state!=='published')throw Error('Missing active');
 const keep=new Set([active.id,...backups]);
 const previous=m.get(active.id).parent;if(previous!==null)keep.add(previous);
 for(const id of keep)if(!m.has(id)||m.get(id).state!=='published')throw Error('Missing backup');
 for(const x of m.values())if(age(x.createdAt)<(x.state==='published'?7:1)*DAY)keep.add(x.id);
 const referenced=new Set();for(const id of keep)for(const h of m.get(id).refs)referenced.add(h);
 return {mode:'dry-run',revision:active.revision,active:active.id,keepManifests:[...keep].sort(),deleteManifests:[...m.keys()].filter(id=>!keep.has(id)).sort(),deleteBlocks:[...b.keys()].filter(id=>!referenced.has(id)&&age(b.get(id).createdAt)>=DAY).sort()};
}
export function estimateBudget({dailyRefreshes=30,codeDeploys=10,creditsPerDeploy=15,extraCredits=0,baseCredits=0,creditLimit=1000,bytesPerRelease,uniqueFraction=1,retainedReleases=9,redisCommandsPerRefresh,existingRedisCommands=0,redisLimit=500000}){
 const values=[dailyRefreshes,codeDeploys,creditsPerDeploy,extraCredits,baseCredits,creditLimit,bytesPerRelease,uniqueFraction,retainedReleases,redisCommandsPerRefresh,existingRedisCommands,redisLimit];
 if(values.some(v=>!Number.isFinite(v)||v<0)||uniqueFraction>1||retainedReleases<2)throw Error('Invalid assumptions');
 const old=baseCredits+(dailyRefreshes+codeDeploys)*creditsPerDeploy,newCredits=baseCredits+codeDeploys*creditsPerDeploy+extraCredits;
 const redisCommands=existingRedisCommands+dailyRefreshes*redisCommandsPerRefresh;
 return {oldCredits:old,newCredits,netSavings:old-newCredits,remainingCredits:creditLimit-newCredits,redisCommands,redisRemaining:redisLimit-redisCommands,estimatedEncodedBytes:Math.ceil(bytesPerRelease*(1+(retainedReleases-1)*uniqueFraction)*4/3),withinModelLimits:newCredits<=creditLimit&&redisCommands<=redisLimit};
}
