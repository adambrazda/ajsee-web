import { protectedWritesAllowed } from '../storage/protected-write-mode.js';
// Runtime-only migration for exact PR 377. Caller must authenticate admin,
// verify same-origin POST and keep the committed translation policy disabled.
// Never access Azure, production destination or delete/overwrite existing data.
import {catalogPreviewContext} from './catalog-preview-context.js';
import {LEGACY_TRANSLATION_STORE,readLegacyMigrationRows} from './catalog-translation-migration.js';
import {TEST_TRANSLATION_V2_STORE,migrateAndVerifyRelease} from './catalog-verified-publication.js';
import {buildLocalizedRelease,readLocalizedRelease} from './catalog-localized-release.js';
export async function migratePreviewRelease({url,context,args,loadFullSources,getStoreFn,log=console}={}){
 if(!protectedWritesAllowed())throw Error('Protected writes held');
 if(!url||!catalogPreviewContext(url,context)||args?.deployId!==context.deploy.id||args?.translationPolicy?.enabled!==false)throw Error('Migration context forbidden');
 const {release,now,manifest,snapshot,deployId}=args;
 let stage='validate';
 try{
  const builtAt=new Date(release.generatedAt);
  if(!Number.isFinite(+builtAt)||+builtAt>+now||+now-+builtAt>24*60*60*1000||release.deployId!==deployId)throw Error('Invalid migration build time');
  readLocalizedRelease(args);
  // Reconstruct against build-time evidence; expiry after build never adds
  // indexable URLs, but does not erase previously verified translation text.
  const fullSourcesById=await loadFullSources({manifest,snapshot,deployId,now:builtAt});
  stage='legacy-read';
  const rows=await readLegacyMigrationRows(getStoreFn({name:LEGACY_TRANSLATION_STORE,consistency:'strong'}));
  stage='candidate-match';
  const rebuilt=buildLocalizedRelease({...args,now:builtAt,fullSourcesById,rows});
  if(JSON.stringify(rebuilt.release)!==JSON.stringify(release))throw Error('Migration candidate changed since build');
  stage='test-store-open';
  // This is a site-wide but explicitly named TEST store, accessible across
  // preview builds. Runtime, unlike the build plugin, can write site-wide.
  const destination=getStoreFn({name:TEST_TRANSLATION_V2_STORE,consistency:'strong'});
  const stats=await migrateAndVerifyRelease(release,{
   getWithMetadata:(...a)=>{if(stage!=='test-readback')stage='test-read';return destination.getWithMetadata(...a);},
   set:(...a)=>{stage='test-write';return destination.set(...a);}
  },{beforeVerify:()=>{stage='test-readback';}});
  const result={status:'verified',...stats,complete:rebuilt.summary.migrationComplete,blocked:rebuilt.summary.migrationBlocked,unmatchedLegacySlots:rebuilt.summary.unmatchedLegacySlots,translationCalls:0,productionWrites:0,published:false};
  log.info('[ATE test migration]',result);
  return result;
 }catch(error){
  const reason=error?.message==='Destination conflicts'?'conflict':error?.message==='Destination verification mismatch'?'readback-mismatch':error?.message==='Uncertain migration write'?'uncertain-write':'operation-failed';
  log.warn('[ATE test migration]',{status:'failed',stage,reason,translationCalls:0,productionWrites:0});
  throw Error('ATE test migration failed at '+stage);
 }
}
