// Same-build, private, ephemeral SMS full-description handoff. No public asset.
import { fullSourcePreparationBuild } from '../shared/translations/catalog-preview-context.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFile,writeFile,rm,stat } from 'node:fs/promises';
const MAX_BYTES=32*1024*1024;
export function previewDescriptionPath(env=process.env){
  return fullSourcePreparationBuild(env)&&/^[a-zA-Z0-9_-]{12,80}$/.test(env.DEPLOY_ID||'')?join(tmpdir(),'ajsee-ate-'+env.DEPLOY_ID+'.json'):null;
}
export async function writePreviewDescriptions(file,syncedAt,rows){
  const payload=JSON.stringify({syncedAt,rows});
  if(Buffer.byteLength(payload)>MAX_BYTES)throw Error('ATE private source exceeds limit');
  await writeFile(file,payload,{mode:0o600,flag:'wx'});
}
export async function readPreviewDescriptions(file,feed){
  if(!file)return new Map();
  try{
    if(feed?.lastSyncStatus!=='ok'||!feed.syncedAt)return new Map();
    if((await stat(file)).size>MAX_BYTES)return new Map();
    const data=JSON.parse(await readFile(file,'utf8'));
    if(data.syncedAt!==feed.syncedAt||!Array.isArray(data.rows))return new Map();
    const allowed=new Set(feed.events.map(x=>x.id)),result=new Map();
    for(const row of data.rows){
      if(!Array.isArray(row)||row.length!==2||!allowed.has(row[0])||result.has(row[0])||typeof row[1]!=='string'||row[1].length>100000)return new Map();
      result.set(row[0],row[1]);
    }
    return result;
  }catch{return new Map();}
  finally{await rm(file,{force:true}).catch(()=>{});}
}
