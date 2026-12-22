import {copyFileSync} from 'node:fs';
import {workerFlags,workerEnv,verifyDay} from '../../prototypes/opt-01c/e33-measure.mjs';
import {resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {isE16Preview} from '../../prototypes/opt-01c/verification-cloud.mjs';

// Package third-party code after application checks and before function bundling.
export async function onBuild(){
  const env = process.env;
  if (!isE16Preview(env)) return;
  const subject = execFileSync('git',['show','-s','--format=%s',env.COMMIT_REF],{encoding:'utf8'}).trim();
  if (subject !== 'OPT-01F4E33: reuse Prague date formatters and measure isolated daily RSS on PR 383') return;
  const {pack} = await import('./build.js');
  await pack();
  // Prepare an offline fixture outside the timed function. No build secrets in workers.
  const checkpoint = resolve('generated/e32/day-3.json');
  for(let day=0;day<3;day++){
    const stdout=execFileSync(process.execPath,[
      ...workerFlags,
      resolve('generated/e32/start.mjs'),'60','phase-checkpoints','4',String(day),checkpoint
    ],{env:workerEnv,
       timeout:300000,maxBuffer:2**21,encoding:'utf8'});
    const line=stdout.split('\n').find(row=>row.startsWith('OPT-01F4E23_WORKER '));
    const report=JSON.parse(line.slice(line.indexOf(' ')+1));
    verifyDay(report,day+1);
    if(day<2) copyFileSync(checkpoint,resolve('generated/e32/day-'+(day+1)+'.json'));
    console.log('E33 offline checkpoint',report.day,report.report.artifactDigest);
  }
  const {getDeployStore} = await import('@netlify/blobs');
  const store = getDeployStore({name:'opt-e33-v1',consistency:'strong'});
  const marker = {deploy:env.DEPLOY_ID,commit:env.COMMIT_REF,expires:Date.now()+12*3600000};
  if (!(await store.setJSON('marker',marker,{onlyIfNew:true})).modified) throw Error('Duplicate E33 marker');
}
