// One immutable, private rehearsal snapshot for metadata and XML. The
// production Czech baseline is deliberately retained; no public changes.
import {createHash} from 'node:crypto';
import {catalogCurrent} from '../event-details/catalog-publication.js';
import {cityDeadline} from '../event-details/city-detail-publication.js';
import {LANGUAGES,detailPath,ORIGIN} from '../event-details/state.js';
import {catalogSeoCluster,nativeCatalogSeoDescription,cachedCatalogSeoDescription} from './catalog-seo.js';
import {migrationRecord,assertMigrationRecord} from './catalog-translation-migration.js';
import {validateTranslationPolicy} from '../event-details/city-translation-plan.js';
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const deployOk=d=>typeof d==='string'&&/^[a-zA-Z0-9_-]{12,80}$/.test(d);
const bound=16*1024*1024;
export function buildLocalizedRelease({manifest,snapshot,fullSourcesById,rows=[],v2Records=null,translationPolicy,now,deployId,makeSample}){
 validateTranslationPolicy(translationPolicy,now);
 if(!deployOk(deployId)||!(fullSourcesById instanceof Map)||!Array.isArray(rows)||!Array.isArray(snapshot.records)||snapshot.records.length>5000)throw Error('Invalid localized release inputs');
 const approvals=new Map(manifest.entries.map(a=>[a.id,a])),migrated=new Map(),entries=[],matchedSlots=new Set();
 const v2=v2Records===null?null:new Map();
 if(v2){if(!Array.isArray(v2Records)||v2Records.length>5000||rows.length)throw Error('Invalid v2 release inputs');for(const m of v2Records){assertMigrationRecord(m);if(v2.has(m.key))throw Error('Duplicate v2 release key');v2.set(m.key,m);}}
 const counts=Object.fromEntries(LANGUAGES.map(l=>[l,{native:0,cached:0}]));
 for(const record of snapshot.records){
  const approval=approvals.get(record.id),source=fullSourcesById.get(record.id);
  if(!source||!catalogCurrent(record,approval,now))continue;
  const variants={};
  for(const lang of LANGUAGES){
   const sample=makeSample({record,approval,source,lang,translationPolicy,now});
   const native=nativeCatalogSeoDescription(source,record.event.partner,lang);
   if(native&&sample.source.partner[lang]===native){variants[lang]={kind:'native',description:native};counts[lang].native++;continue;}
   if(!sample.key||!sample.demandPilot)continue;
   const stored=v2?.get(sample.key);
   const candidate=v2?(stored?migrationRecord(sample,[{slot:'detail-'+stored.key,data:stored}]):null):migrationRecord(sample,rows);
   if(!candidate)continue;
   if(v2&&digest(candidate)!==digest(stored))throw Error('V2 source identity mismatch');
   if(migrated.has(candidate.key)&&digest(migrated.get(candidate.key))!==digest(candidate))throw Error('Migration identity conflict');
   migrated.set(candidate.key,candidate);
   for(const row of rows)if(row.data.key===candidate.key&&row.data.targetLanguage===lang)matchedSlots.add(row.slot);
   if(candidate.status!=='complete')continue;
   const description=cachedCatalogSeoDescription(source,lang,candidate.description);
   if(description){variants[lang]={kind:'cached',description,key:candidate.key};counts[lang].cached++;}
  }
  if(Object.keys(variants).length)entries.push({id:record.id,slug:record.slug,sourceHash:digest(source),validUntil:new Date(Math.min(cityDeadline(record.baseline),Date.parse(record.observedAt)+86400000)).toISOString(),variants});
 }
 const release={version:1,deployId,snapshotHash:digest(snapshot),policyHash:digest(translationPolicy),generatedAt:now.toISOString(),entries,migration:[...migrated.values()]};
 if(Buffer.byteLength(JSON.stringify(release))>bound)throw Error('Localized release size exceeded');
 return {release,summary:{counts,occurrences:entries.length,eligibleUrls:Object.values(counts).reduce((n,c)=>n+c.native+c.cached,0),migrationComplete:release.migration.filter(r=>r.status==='complete').length,migrationBlocked:release.migration.filter(r=>r.status==='blocked').length,unmatchedLegacySlots:rows.length-matchedSlots.size,...(v2?{unmatchedV2Records:v2.size-migrated.size}:{}),translationCalls:0,published:false}};
}
export function readLocalizedRelease({release,manifest,snapshot,fullSourcesById,translationPolicy,now,deployId,makeSample}){
 validateTranslationPolicy(translationPolicy,now);
 if(!deployOk(deployId)||release?.version!==1||release.deployId!==deployId||release.snapshotHash!==digest(snapshot)||release.policyHash!==digest(translationPolicy)||!Number.isFinite(Date.parse(release.generatedAt))||Date.parse(release.generatedAt)>+now||!Array.isArray(release.entries)||!Array.isArray(release.migration)||Buffer.byteLength(JSON.stringify(release))>bound)throw Error('Localized release mismatch');
 const records=new Map(snapshot.records.map(r=>[r.id,r])),approvals=new Map(manifest.entries.map(a=>[a.id,a])),migration=new Map(),result=new Map(),seen=new Set();
 for(const r of release.migration){assertMigrationRecord(r);if(migration.has(r.key))throw Error('Duplicate migration key');migration.set(r.key,r);}
 for(const entry of release.entries){
  const record=records.get(entry.id),approval=approvals.get(entry.id),source=fullSourcesById.get(entry.id);
  if(!record||entry.slug!==record.slug||seen.has(entry.id)||!entry.variants||typeof entry.variants!=='object'||Array.isArray(entry.variants))throw Error('Invalid release occurrence');
  seen.add(entry.id);
  if(!catalogCurrent(record,approval,now))continue;
  if(!source||entry.sourceHash!==digest(source)||entry.validUntil!==new Date(Math.min(cityDeadline(record.baseline),Date.parse(record.observedAt)+86400000)).toISOString()||Date.parse(entry.validUntil)<=+now)throw Error('Release source mismatch');
  const variants=new Map();
  for(const [lang,v] of Object.entries(entry.variants)){
   if(!LANGUAGES.includes(lang))throw Error('Invalid release locale');
   const sample=makeSample({record,approval,source,lang,translationPolicy,now});
   if(v.kind==='native'){
    if(v.description!==nativeCatalogSeoDescription(source,record.event.partner,lang)||v.description!==sample.source.partner[lang])throw Error('Invalid release native text');
   }else if(v.kind==='cached'){
    const m=migration.get(v.key);
    if(!sample.demandPilot||sample.key!==v.key||!m||m.status!=='complete'||m.provider!==record.event.partner||m.targetLanguage!==lang||m.recipe!==sample.recipeVersion||m.sourceHash!==digest([sample.source.sourceLanguage,sample.source.sourceText,sample.translationSegments||null])||m.description!==v.description||cachedCatalogSeoDescription(source,lang,v.description)!==v.description)throw Error('Invalid release cached text');
   }else throw Error('Invalid release kind');
   variants.set(lang,{sample,kind:v.kind,description:v.description});
  }
  result.set(record.slug,{record,variants,...catalogSeoCluster(record.slug,variants)});
 }
 return result;
}
