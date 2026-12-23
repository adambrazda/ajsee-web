import { protectedWritesAllowed } from '../storage/protected-write-mode.js';
// Public explicit-demand path shares the exact migration schema and source key.
import {randomUUID} from 'node:crypto';
import {conditionalWrite} from '../storage/conditional-write-candidate.js';
import {productionLocalizedContext} from './catalog-runtime-release.js';
import {assertMigrationRecord,migrationRecord} from './catalog-translation-migration.js';
import {TRANSLATION_LANGUAGES} from './demand.js';
export function productionDemandContext(url,context,env=process.env){
 return productionLocalizedContext(url,context,env)&&env.AJSEE_ATE_DEMAND_ENABLED==='true'&&
 env.AJSEE_ATE_MIGRATE_V2!=='true'&&env.AJSEE_TRANSLATION_ENABLED==='false';
}
function demandIdentity(sample){
 if(!sample?.demandPilot||!sample.key||!TRANSLATION_LANGUAGES.includes(sample.targetLanguage)||sample.source.partner[sample.targetLanguage])throw Error('Invalid demand');
 const key='detail-'+sample.key;
 const blocked=assertMigrationRecord(migrationRecord(sample,[{slot:key,data:{key:sample.key,targetLanguage:sample.targetLanguage,status:'reserved'}}]));
 const matches=r=>{
  assertMigrationRecord(r);
  return Object.keys(blocked).filter(k=>k!=='status').every(k=>r[k]===blocked[k]);
 };
 return {key,blocked,matches};
}
const cachedResult=(entry,matches)=>{
 if(!entry)return null;
 if(!matches(entry.data))throw Error('V2 cache identity mismatch');
 return entry.data.status==='complete'?{status:'cached',description:entry.data.description,translationCalls:0}:{status:'blocked',translationCalls:0};
};
// Safe read-only path for UI fallback and preview. No claim or transport.
export async function readV2Demand({sample,store}){
 const {key,matches}=demandIdentity(sample);
 return cachedResult(await store.getWithMetadata(key,{type:'json'}),matches);
}
export async function translateV2Demand({sample,store,translate}){
 const {key,blocked,matches}=demandIdentity(sample);
 const read=async()=>await store.getWithMetadata(key,{type:'json'});
 const existing=await read();
 if(existing)return cachedResult(existing,matches);
 if(!protectedWritesAllowed())throw Error('Protected writes held');
 // Claim before any transport. An ambiguous attempt is never automatically
 // retried. The same key across concurrent occurrences has one owner.
 const operationId=randomUUID();
 const claimed=await conditionalWrite({store,key,data:blocked,operationId,create:true});
 if(claimed.status!=='COMMITTED'&&claimed.status!=='RECOVERED'){
  const current=await read();
  if(!current)throw Error('Uncertain V2 claim');
  return cachedResult(current,matches);
 }
 const prior=await read();
 if(prior?.etag!==claimed.etag||prior.metadata?.ajseeOperationId!==operationId||!matches(prior.data)||prior.data.status!=='blocked')throw Error('V2 claim missing or ownership changed');
 if(!protectedWritesAllowed())throw Error('Protected writes held');
 const description=await translate(sample);
 const complete=assertMigrationRecord({...blocked,status:'complete',description});
 const result=await conditionalWrite({store,key,data:complete,operationId:randomUUID(),previousEtag:claimed.etag});
 if(result.status!=='COMMITTED'&&result.status!=='RECOVERED')throw Error('V2 settlement uncertain');
 const saved=await read();
 if(!saved||!matches(saved.data)||saved.data.status!=='complete'||saved.data.description!==description)throw Error('V2 settlement readback failed');
 return {status:'translated',description,translationCalls:1};
}
