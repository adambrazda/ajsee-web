import {resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {isE16Preview} from '../../prototypes/opt-01c/verification-cloud.mjs';

// Package third-party code after application checks and before function bundling.
export async function onBuild(){
  const env = process.env;
  if (!isE16Preview(env)) return;
  const subject = execFileSync('git',['show','-s','--format=%s',env.COMMIT_REF],{encoding:'utf8'}).trim();
  if (subject !== 'OPT-01F4E32: verify day four from an offline day-three checkpoint') return;
  const {pack} = await import('./build.js');
  await pack();
  // Prepare an offline fixture outside the timed function. No build secrets in workers.
  const checkpoint = resolve('generated/e32/day-three.json');
  for(let day=0;day<3;day++){
    const stdout=execFileSync(process.execPath,[
      '--max-old-space-size=288','--max-semi-space-size=4','--expose-gc',
      resolve('generated/e32/start.mjs'),'60','phase-checkpoints','4',String(day),checkpoint
    ],{env:{TZ:'UTC',LANG:'C.UTF-8',MALLOC_ARENA_MAX:'2',MALLOC_TRIM_THRESHOLD_:'65536',MALLOC_MMAP_THRESHOLD_:'131072'},
       timeout:300000,maxBuffer:2**21,encoding:'utf8'});
    const line=stdout.split('\n').find(row=>row.startsWith('OPT-01F4E23_WORKER '));
    const report=JSON.parse(line.slice(line.indexOf(' ')+1));
    if(report.integrity!=='pass'||report.externalCalls!==0||report.translationCalls!==0||report.day!==day+1)
      throw Error('E32 checkpoint precondition failed');
    console.log('E32 offline checkpoint',report.day,report.report.artifactDigest);
  }
  const {getDeployStore} = await import('@netlify/blobs');
  const store = getDeployStore({name:'opt-e32-v1',consistency:'strong'});
  const marker = {deploy:env.DEPLOY_ID,commit:env.COMMIT_REF,expires:Date.now()+12*3600000};
  if (!(await store.setJSON('marker',marker,{onlyIfNew:true})).modified) throw Error('Duplicate E32 marker');
}
