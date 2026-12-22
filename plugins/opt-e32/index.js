import {execFileSync} from 'node:child_process';
import {isE16Preview} from '../../prototypes/opt-01c/verification-cloud.mjs';

// Package third-party code after application checks and before function bundling.
export async function onBuild(){
  const env = process.env;
  if (!isE16Preview(env)) return;
  const subject = execFileSync('git',['show','-s','--format=%s',env.COMMIT_REF],{encoding:'utf8'}).trim();
  if (subject !== 'OPT-01F4E32: measure isolated catalogue workers in PR 383 only') return;
  const {pack} = await import('./build.js');
  await pack();
  const {getDeployStore} = await import('@netlify/blobs');
  const store = getDeployStore({name:'opt-e32-v1',consistency:'strong'});
  const marker = {deploy:env.DEPLOY_ID,commit:env.COMMIT_REF,expires:Date.now()+12*3600000};
  if (!(await store.setJSON('marker',marker,{onlyIfNew:true})).modified) throw Error('Duplicate E32 marker');
}
