// Production-shaped read-only publication contract. The only live destination
// wired in this phase is the isolated PR 377 store, never the production store.
import {createHash} from 'node:crypto';
import {assertMigrationRecord,copyMigrationRecords,MAX_MIGRATION_ROWS} from './catalog-translation-migration.js';
import {readLocalizedRelease} from './catalog-localized-release.js';
export const TEST_TRANSLATION_V2_STORE='city-detail-translations-v2-pr377-test';
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export async function verifyMigrationDestination(records,destination){
 if(!Array.isArray(records)||records.length>MAX_MIGRATION_ROWS)throw Error('Invalid migration verification');
 const seen=new Set();
 for(const r of records){
  assertMigrationRecord(r);
  if(seen.has(r.key))throw Error('Duplicate migration verification');
  seen.add(r.key);
 }
 let verified=0;
 for(let i=0;i<records.length;i+=8){
  const batch=records.slice(i,i+8);
  const copies=await Promise.all(batch.map(r=>destination.getWithMetadata('detail-'+r.key,{type:'json'})));
  for(const [j,entry] of copies.entries()){
   if(!entry?.data||digest(assertMigrationRecord(entry.data))!==digest(batch[j]))throw Error('Destination verification mismatch');
   verified++;
  }
 }
 return verified;
}
export async function migrateAndVerifyRelease(release,destination,{beforeVerify=()=>{}}={}){
 const stats=await copyMigrationRecords(release.migration,destination);
 if(stats.conflicts)throw Error('Destination conflicts');
 beforeVerify();
 const verified=await verifyMigrationDestination(release.migration,destination);
 return {...stats,verified};
}
// Revalidate the snapshot, rights and all exact migrated keys before either
// the HTML or sitemap is rendered. A failed store never yields an index claim.
export async function readVerifiedLocalizedPublication(args,destination){
 const clusters=readLocalizedRelease(args);
 const verified=await verifyMigrationDestination(args.release.migration,destination);
 return {clusters,verified};
}
