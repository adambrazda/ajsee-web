import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {isE16Preview} from '../../prototypes/opt-01c/verification-cloud.mjs';
import {SUBJECT,MODES,storeName,SITE} from '../../prototypes/opt-01c/isolated-memory-runtime.mjs';
// E18-specific seeding after the normal build. Production, subsequent commits,
// unrelated PRs and branch deploys do not open a storage handle.
export const onPostBuild=async({constants})=>{
 const e=process.env;if(!isE16Preview(e))return;
 if(execFileSync('git',['show','-s','--format=%s',e.COMMIT_REF],{encoding:'utf8'}).trim()!==SUBJECT)return;
 const [{JSDOM},{getDeployStore},{dependentRoutes}]=await Promise.all([import('jsdom'),import('@netlify/blobs'),import('../../prototypes/opt-01c/daily-dependent-pages.mjs')]);
 const html={};let total=0;
 for(const route of dependentRoutes){
  const u=new URL(route.url),file=join(constants.PUBLISH_DIR,u.pathname.endsWith('/')?u.pathname+'index.html':u.pathname+'.html');
  const body=await readFile(file,'utf8');total+=Buffer.byteLength(body);if(total>16*1024*1024)throw Error('Fixture capacity');
  const dom=new JSDOM(body,{url:route.url});
  try{const d=dom.window.document;if(d.documentElement.lang!==route.lang||d.querySelectorAll('head link[rel=canonical]').length!==1||d.querySelector('head link[rel=canonical]').href!==route.url||d.querySelectorAll('main').length!==1)throw Error('Preview identity mismatch');}
  finally{dom.window.close();}
  html[route.url]=body;
 }
 if(Object.keys(html).length!==48)throw Error('Preview route coverage');
 const stores=[];
 try{
 for(const mode of MODES){
  const store=getDeployStore({name:storeName(mode),consistency:'strong'});stores.push(store);
  const result=await store.setJSON('fixture',{version:1,mode,deployId:e.DEPLOY_ID,commit:e.COMMIT_REF,html},{onlyIfNew:true});
  if(result?.modified!==true)throw Error('Fixture not fresh');
  const marker=await store.setJSON('marker',{version:1,mode,site:SITE,deployId:e.DEPLOY_ID,commit:e.COMMIT_REF,expires:Date.now()+12*3600000},{onlyIfNew:true});
  if(marker?.modified!==true)throw Error('Marker not fresh');
 }
 }catch(e){for(const store of stores){try{await store.delete('fixture');await store.delete('marker');}catch{}}throw e;}
 console.log('OPT-01F4E18_FIXTURE '+JSON.stringify({pages:48,modes:MODES,bytesPerMode:total,deployId:e.DEPLOY_ID,commit:e.COMMIT_REF,scope:'deploy-only, expires for runtime use in 12 hours'}));
};
