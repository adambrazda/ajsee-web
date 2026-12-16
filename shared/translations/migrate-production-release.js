// Explicit operator-only production migration. Never translates or deletes.
import {createHash} from 'node:crypto';
import {buildLocalizedRelease,readLocalizedRelease} from './catalog-localized-release.js';
import {LEGACY_TRANSLATION_STORE,TRANSLATION_V2_STORE,readLegacyMigrationRows} from './catalog-translation-migration.js';
import {migrateAndVerifyRelease} from './catalog-verified-publication.js';
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function productionMigrationContext(url,context,env=process.env){
 return url.origin==='https://ajsee.cz'&&context?.site?.name==='ajsee-demo'&&context?.deploy?.context==='production'&&
 context.deploy.published===true&&/^[a-zA-Z0-9_-]{12,80}$/.test(context.deploy.id||'')&&
 env.AJSEE_ATE_MIGRATE_V2==='true'&&env.AJSEE_ATE_PUBLIC_RELEASE!=='true'&&env.AJSEE_TRANSLATION_ENABLED==='false';
}
export async function migrateProductionRelease({url,context,env,args,loadFullSources,getStoreFn,log=console}){
 if(!productionMigrationContext(url,context,env)||args?.deployId!==context.deploy.id||args?.translationPolicy?.enabled!==false)throw Error('Production migration forbidden');
 const {release,now,manifest,snapshot,deployId}=args,builtAt=new Date(release.generatedAt);
 if(!Number.isFinite(+builtAt)||+builtAt>+now||+now-+builtAt>86400000||release.deployId!==deployId)throw Error('Migration candidate expired');
 const fullSourcesById=await loadFullSources({manifest,snapshot,deployId,now:builtAt});
 const initial=readLocalizedRelease({...args,now:builtAt,fullSourcesById});
 if(!(initial instanceof Map))throw Error('Invalid migration source');
 const legacy=getStoreFn({name:LEGACY_TRANSLATION_STORE,consistency:'strong'});
 const rows=await readLegacyMigrationRows(legacy);
 const rebuilt=buildLocalizedRelease({...args,now:builtAt,fullSourcesById,rows});
 if(digest(rebuilt.release)!==digest(release)||rebuilt.summary.unmatchedLegacySlots||rebuilt.summary.migrationBlocked)throw Error('Migration requires exact complete legacy coverage');
 const destination=getStoreFn({name:TRANSLATION_V2_STORE,consistency:'strong'});
 // Preflight every key before any write. Conditional writes and readback
 // still protect against concurrent updates; never overwrite a conflict.
 for(const record of release.migration){
  const prior=await destination.getWithMetadata('detail-'+record.key,{type:'json'});
  if(prior&&digest(prior.data)!==digest(record))throw Error('Destination conflicts');
 }
 const inventoryAgain=await readLegacyMigrationRows(legacy);
 const ordered=xs=>[...xs].sort((a,b)=>a.slot.localeCompare(b.slot));
 if(digest(ordered(rows))!==digest(ordered(inventoryAgain)))throw Error('Legacy inventory changed');
 const stats=await migrateAndVerifyRelease(release,destination);
 const result={status:'verified',...stats,complete:release.migration.length,unmatchedLegacySlots:0,translationCalls:0,productionWrites:stats.copied,published:false};
 log.info('[ATE production migration]',result);
 return result;
}
