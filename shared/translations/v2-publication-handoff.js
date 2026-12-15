// Read-only, context-separated handoff. No legacy access or store writes.
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {catalogPreviewBuild,productionPreparationBuild} from './catalog-preview-context.js';
import {TEST_TRANSLATION_V2_STORE} from './catalog-verified-publication.js';
import {assertMigrationRecord,MAX_MIGRATION_ROWS,TRANSLATION_V2_STORE} from './catalog-translation-migration.js';
export const V2_HANDOFF='generated/ate-cache-handoff/v2.json';
const maxBytes=16*1024*1024;
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export const publicationV2Store=env=>productionPreparationBuild(env)?TRANSLATION_V2_STORE:catalogPreviewBuild(env)&&/^[a-zA-Z0-9_-]{12,80}$/.test(env.DEPLOY_ID||'')?TEST_TRANSLATION_V2_STORE:null;
const enabled=env=>publicationV2Store(env)!==null;
export function validateV2Inventory(records){
 if(!Array.isArray(records)||records.length>MAX_MIGRATION_ROWS)throw Error('Invalid v2 inventory');
 const seen=new Set();
 for(const r of records){assertMigrationRecord(r);if(seen.has(r.key))throw Error('Duplicate v2 key');seen.add(r.key);}
 if(Buffer.byteLength(JSON.stringify(records))>maxBytes)throw Error('V2 inventory size limit');
 return records;
}
export async function readV2Inventory(store){
 const result=await store.list();
 if(!Array.isArray(result?.blobs)||result.blobs.length>MAX_MIGRATION_ROWS)throw Error('Invalid v2 listing');
 const keys=result.blobs.map(x=>x.key);
 if(new Set(keys).size!==keys.length||keys.some(k=>typeof k!=='string'||!/^detail-[a-f0-9]{64}$/.test(k)))throw Error('Invalid v2 slot');
 const records=[];let bytes=0;
 for(let i=0;i<keys.length;i+=8){
  const batch=keys.slice(i,i+8);
  const items=await Promise.all(batch.map(k=>store.getWithMetadata(k,{type:'json'})));
  for(const [j,item] of items.entries()){
   const r=assertMigrationRecord(item?.data);
   if('detail-'+r.key!==batch[j])throw Error('V2 slot mismatch');
   bytes+=Buffer.byteLength(JSON.stringify(r));if(bytes>maxBytes)throw Error('V2 inventory size limit');
   records.push(r);
  }
 }
 return validateV2Inventory(records);
}
export async function captureV2PublicationCache({env=process.env,getStoreFn,io=fs,file=V2_HANDOFF,log=console}={}){
 if(!enabled(env))return;
 await io.rm(file,{force:true});
 let records=[],status='read';
 try{records=await readV2Inventory(getStoreFn({name:publicationV2Store(env),consistency:'strong'}));}
 catch{status='unavailable';}
 try{
  await io.mkdir(path.dirname(file),{recursive:true,mode:0o700});
  await io.writeFile(file,JSON.stringify({version:1,deployId:env.DEPLOY_ID,store:publicationV2Store(env),status,records,hash:hash(records)}),{flag:'wx',mode:0o600});
 }catch{await io.rm(file,{force:true});status='unavailable';records=[];}
 log.info('[ATE v2 prebuild]',{status,records:records.length,storeWrites:0});
}
export async function consumeV2PublicationCache({env=process.env,io=fs,file=V2_HANDOFF}={}){
 if(!enabled(env))return null;
 try{
  const stat=await io.stat(file);if(!stat.isFile()||stat.size>maxBytes+4096)return null;
  const e=JSON.parse(await io.readFile(file,'utf8'));
  if(e?.version!==1||e.deployId!==env.DEPLOY_ID||e.store!==publicationV2Store(env)||e.status!=='read'||e.hash!==hash(e.records))return null;
  return validateV2Inventory(e.records);
 }catch{return null;}
 finally{await io.rm(file,{force:true});}
}
export async function cleanupV2PublicationCache({env=process.env,io=fs,file=V2_HANDOFF}={}){
 if(enabled(env))await io.rm(file,{force:true});
}
