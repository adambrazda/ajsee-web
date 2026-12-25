import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {execFileSync} from 'node:child_process';
import {cloudVerificationBenchmark,isE16Preview,BENCHMARK_SUBJECT} from '../../prototypes/opt-01c/verification-cloud.mjs';

// One approved E16 commit subject, exact site/PR/branch/deploy context.
// Subsequent commits and every production/branch/dev context are no-ops.
export const onPostBuild=async({constants})=>{
 const e=process.env;if(!isE16Preview(e))return;
 if(execFileSync('git',['show','-s','--format=%s',e.COMMIT_REF],{encoding:'utf8'}).trim()!==BENCHMARK_SUBJECT)return;
 const [{JSDOM},{getDeployStore},{dependentRoutes}]=await Promise.all([
  import('jsdom'),import('@netlify/blobs'),import('../../prototypes/opt-01c/daily-dependent-pages.mjs')
 ]);
 const root=constants.PUBLISH_DIR;
 const html={};let total=0;
 for(const route of dependentRoutes){
  const u=new URL(route.url),file=join(root,u.pathname.endsWith('/')?u.pathname+'index.html':u.pathname+'.html');
  const body=await readFile(file,'utf8');total+=Buffer.byteLength(body);
  if(total>16*1024*1024)throw Error('Preview benchmark input capacity');
  const dom=new JSDOM(body,{url:route.url});
  try{
   const d=dom.window.document;
   if(d.documentElement.lang!==route.lang||d.querySelectorAll('head link[rel=canonical]').length!==1||d.querySelector('head link[rel=canonical]').href!==route.url||d.querySelectorAll('main').length!==1)throw Error('Preview page identity mismatch');
  }finally{dom.window.close();}
  html[route.url]=body;
 }
 if(Object.keys(html).length!==48)throw Error('Preview dependent route coverage');
 // Never use getStore or touch a site-wide/production store.
 const store=getDeployStore({name:'opt-01f4e16-preview-v1',consistency:'strong'});
 const report=await cloudVerificationBenchmark({store,html});
 const data={...report,commit:e.COMMIT_REF,deployId:e.DEPLOY_ID};
 const output=join(root,'opt-01f4e16-report.json');
 await mkdir(dirname(output),{recursive:true});await writeFile(output,JSON.stringify(data)+'\n');
 console.log('OPT-01F4E16_CLOUD '+JSON.stringify(data));
};
