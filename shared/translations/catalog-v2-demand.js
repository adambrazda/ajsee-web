// Public explicit-demand path shares the exact migration schema and source key.
import {productionLocalizedContext} from './catalog-runtime-release.js';
import {assertMigrationRecord,migrationRecord} from './catalog-translation-migration.js';
import {TRANSLATION_LANGUAGES} from './demand.js';
export function productionDemandContext(url,context,env=process.env){
 return productionLocalizedContext(url,context,env)&&env.AJSEE_ATE_DEMAND_ENABLED==='true'&&
 env.AJSEE_ATE_MIGRATE_V2!=='true'&&env.AJSEE_TRANSLATION_ENABLED==='false';
}
export async function translateV2Demand({sample,store,translate}){
 if(!sample?.demandPilot||!sample.key||!TRANSLATION_LANGUAGES.includes(sample.targetLanguage)||sample.source.partner[sample.targetLanguage])throw Error('Invalid demand');
 const key='detail-'+sample.key;
 const blocked=assertMigrationRecord(migrationRecord(sample,[{slot:key,data:{key:sample.key,targetLanguage:sample.targetLanguage,status:'reserved'}}]));
 const matches=r=>{
  assertMigrationRecord(r);
  return Object.keys(blocked).filter(k=>k!=='status').every(k=>r[k]===blocked[k]);
 };
 const read=async()=>await store.getWithMetadata(key,{type:'json'});
 const existing=await read();
 if(existing){
  if(!matches(existing.data))throw Error('V2 cache identity mismatch');
  return existing.data.status==='complete'?{status:'cached',description:existing.data.description,translationCalls:0}:{status:'blocked',translationCalls:0};
 }
 // Claim before any transport. An ambiguous attempt is never automatically
 // retried. The same key across concurrent occurrences has one owner.
 const claimed=await store.setJSON(key,blocked,{onlyIfNew:true});
 if(claimed?.modified!==true){
  if(claimed?.modified!==false)throw Error('Uncertain V2 claim');
  const current=await read();
  if(!current||!matches(current.data))throw Error('V2 concurrent claim unavailable');
  return current.data.status==='complete'?{status:'cached',description:current.data.description,translationCalls:0}:{status:'blocked',translationCalls:0};
 }
 const prior=await read();
 if(!prior?.etag||!matches(prior.data)||prior.data.status!=='blocked')throw Error('V2 claim missing');
 const description=await translate(sample);
 const complete=assertMigrationRecord({...blocked,status:'complete',description});
 const result=await store.setJSON(key,complete,{onlyIfMatch:prior.etag});
 if(result?.modified!==true)throw Error('V2 settlement uncertain');
 const saved=await read();
 if(!saved||!matches(saved.data)||saved.data.status!=='complete'||saved.data.description!==description)throw Error('V2 settlement readback failed');
 return {status:'translated',description,translationCalls:1};
}
