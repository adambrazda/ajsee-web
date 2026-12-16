// Private one-use handoff between the authenticated Netlify plugin process and
// the npm build. Never place it in dist or the bundled full-source directory.
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {catalogPreviewBuild,productionPreparationBuild} from './catalog-preview-context.js';
import {LEGACY_TRANSLATION_STORE,readLegacyMigrationRows,validateLegacyMigrationRows,MigrationReadError} from './catalog-translation-migration.js';
export const CACHE_HANDOFF='generated/ate-cache-handoff/cache.json';
const maxBytes=17*1024*1024;
const reasons=new Set(['open-failed','list-failed','invalid-inventory','unexpected-slot','read-failed','invalid-row','size-limit']);
const digest=rows=>createHash('sha256').update(JSON.stringify(rows)).digest('hex');
const enabled=env=>(catalogPreviewBuild(env)||productionPreparationBuild(env))&&typeof env.DEPLOY_ID==='string'&&/^[a-zA-Z0-9_-]{12,80}$/.test(env.DEPLOY_ID);
export async function captureTranslationCache({env=process.env,getStoreFn,io=fs,file=CACHE_HANDOFF,log=console}={}){
 if(!enabled(env))return;
 await io.rm(file,{force:true});
 let rows=[],status='read',reason='none';
 try{
  let store;
  try{store=getStoreFn({name:LEGACY_TRANSLATION_STORE,consistency:'strong'});}
  catch{throw new MigrationReadError('open-failed');}
  rows=await readLegacyMigrationRows(store);
 }catch(error){status='unavailable';reason=reasons.has(error?.reason)?error.reason:'open-failed';}
 const envelope={version:1,deployId:env.DEPLOY_ID,status,reason,rows,hash:digest(rows)};
 try{
  await io.mkdir(path.dirname(file),{recursive:true,mode:0o700});
  await io.writeFile(file,JSON.stringify(envelope),{mode:0o600,flag:'wx'});
 }catch{
  await io.rm(file,{force:true});
  log.warn('[ATE cache prebuild]',{status:'unavailable',reason:'handoff-write-failed',slots:0,storeWrites:0});
  return;
 }
 log[status==='read'?'info':'warn']('[ATE cache prebuild]',{status,reason,slots:rows.length,storeWrites:0});
}
export async function consumeTranslationCache({env=process.env,io=fs,file=CACHE_HANDOFF}={}){
 if(!enabled(env))return {rows:[],cacheStatus:'unavailable',cacheReason:'wrong-context'};
 const fallback=cacheReason=>({rows:[],cacheStatus:'unavailable',cacheReason});
 try{
  const stat=await io.stat(file);
  if(!stat.isFile()||stat.size>maxBytes)return fallback('handoff-invalid');
  const envelope=JSON.parse(await io.readFile(file,'utf8'));
  if(envelope?.version!==1||envelope.deployId!==env.DEPLOY_ID||!['read','unavailable'].includes(envelope.status)||
     !Array.isArray(envelope.rows)||envelope.hash!==digest(envelope.rows))return fallback('handoff-invalid');
  if(envelope.status==='unavailable')return fallback(envelope.rows.length===0&&reasons.has(envelope.reason)?envelope.reason:'handoff-invalid');
  if(envelope.reason!=='none')return fallback('handoff-invalid');
  const rows=validateLegacyMigrationRows(envelope.rows);
  if(digest(rows)!==envelope.hash)return fallback('handoff-invalid');
  return {rows,cacheStatus:'read',cacheReason:'none'};
 }catch(error){return fallback(error?.code==='ENOENT'?'handoff-missing':'handoff-invalid');}
 finally{await io.rm(file,{force:true});}
}
export async function cleanupTranslationCache({env=process.env,io=fs,file=CACHE_HANDOFF}={}){
 if(enabled(env))await io.rm(file,{force:true});
}
