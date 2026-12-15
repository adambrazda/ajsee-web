// Live migration runs only in authenticated Netlify onPostBuild for PR 377.
// Recompute the candidate from live legacy rows before any destination write.
// No production store access, deletes, translator or quota operations.
import {readFile} from 'node:fs/promises';
import {catalogPreviewBuild} from './catalog-preview-context.js';
import {LEGACY_TRANSLATION_STORE,readLegacyMigrationRows} from './catalog-translation-migration.js';
import {TEST_TRANSLATION_V2_STORE,migrateAndVerifyRelease} from './catalog-verified-publication.js';
import {buildLocalizedRelease,readLocalizedRelease} from './catalog-localized-release.js';
import {readFullSourceBundle} from './full-source-bundle.js';
import {effectiveCatalogManifest} from '../city-automatic-manifest.js';
import publication from '../../content/catalog-publication.json' with {type:'json'};
import contentPolicy from '../../content/city-partner-content-policy.json' with {type:'json'};
import translationPolicy from '../../content/city-translation-policy.json' with {type:'json'};
import {catalogPreviewSample} from './catalog-translation-preview.js';
export async function migratePreviewRelease({env=process.env,getStoreFn,getDeployStoreFn,load=readFile,log=console,clock=()=>new Date(),committedManifest=publication,committedContentPolicy=contentPolicy,committedTranslationPolicy=translationPolicy}={}){
 if(!catalogPreviewBuild(env)||typeof env.DEPLOY_ID!=='string'||!/^[a-zA-Z0-9_-]{12,80}$/.test(env.DEPLOY_ID))return;
 let stage='validate';
 try{
  const read=async p=>JSON.parse(await load(p,'utf8'));
  const [snapshot,bundle,release]=await Promise.all(['dist/event-detail-assets/catalog.json','generated/ate-full-source/sources.json','generated/ate-full-source/seo-release.json'].map(read));
  const now=new Date(release.generatedAt);
  if(!Number.isFinite(+now)||+now>+clock()||+clock()-+now>30*60*1000||release.deployId!==env.DEPLOY_ID)throw Error('Invalid migration build time');
  const manifest=effectiveCatalogManifest(committedManifest,snapshot,committedContentPolicy,now);
  const fullSourcesById=readFullSourceBundle({bundle,manifest,snapshot,deployId:env.DEPLOY_ID,now});
  const args={manifest,snapshot,fullSourcesById,translationPolicy:committedTranslationPolicy,now,deployId:env.DEPLOY_ID,makeSample:catalogPreviewSample};
  readLocalizedRelease({...args,release});
  stage='legacy-read';
  const rows=await readLegacyMigrationRows(getStoreFn({name:LEGACY_TRANSLATION_STORE,consistency:'strong'}));
  stage='candidate-match';
  const rebuilt=buildLocalizedRelease({...args,rows});
  if(JSON.stringify(rebuilt.release)!==JSON.stringify(release))throw Error('Migration candidate changed during build');
  stage='test-store-open';
  // Build credentials may read site stores but may write only to the current deploy.
  const destination=getDeployStoreFn({name:TEST_TRANSLATION_V2_STORE,deployID:env.DEPLOY_ID,consistency:'strong'});
  stage='test-copy';
  const stats=await migrateAndVerifyRelease(release,{
   getWithMetadata:(...args)=>{if(stage!=='test-readback')stage='test-read';return destination.getWithMetadata(...args);},
   setJSON:(...args)=>{stage='test-write';return destination.setJSON(...args);}
  },{beforeVerify:()=>{stage='test-readback';}});
  log.info('[ATE test migration]',{status:'verified',...stats,complete:rebuilt.summary.migrationComplete,blocked:rebuilt.summary.migrationBlocked,unmatchedLegacySlots:rebuilt.summary.unmatchedLegacySlots,translationCalls:0,productionWrites:0});
  return stats;
 }catch(error){
  // Fixed error classes only; never log raw provider errors, keys or text.
  const reason=error?.message==='Destination conflicts'?'conflict':error?.message==='Destination verification mismatch'?'readback-mismatch':error?.message==='Uncertain migration write'?'uncertain-write':'operation-failed';
  log.warn('[ATE test migration]',{status:'failed',stage,reason,translationCalls:0,productionWrites:0});
  throw Error('ATE test migration failed at '+stage);
 }
}
