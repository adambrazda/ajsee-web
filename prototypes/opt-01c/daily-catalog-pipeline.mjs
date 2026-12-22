import {planAutomaticCityPublication} from '../../scripts/plan-automatic-city-publication.mjs';
import {createSemanticRefresh} from './monotonic-refresh.mjs';
import {prepareDailyLocalization} from './daily-source-adapter.mjs';
import {createEvidenceGate} from './semantic-evidence.mjs';
import {prepareDailyDependentHtmlAsync} from './daily-dependent-pages.mjs';
import {matchesDependentAsset} from './asset-equality.mjs';
// Offline composition only. Source and artifact adapters must be explicitly supplied.
export function createDailyCatalogPipeline({storage,clock,policy,loadSources,buildArtifacts,renderEvidence,rebuild,validateBaseline,validate,localization,onProgress}){
 for(const fn of [clock,loadSources,buildArtifacts,renderEvidence,rebuild,validateBaseline,validate])if(typeof fn!=='function')throw Error('Missing daily pipeline dependency');
 const rights=structuredClone(policy);
 const localized=localization===undefined?null:structuredClone(localization);
 if(onProgress!==undefined&&typeof onProgress!=="function")throw Error("Invalid progress observer");
 if(localized&&(!localized.translationPolicy||typeof localized.deployId!=='string'))throw Error('Missing localization configuration');
 return createSemanticRefresh({
  storage:{...storage,renderEvidence,validateBaseline,validateLocalized:createEvidenceGate({rebuild,dailyCatalog:true,onProgress})},
  clock,validate,onProgress,
  prepare:async(previous,identity)=>{
   const now=new Date(clock());
   const input=await loadSources({ ...identity,observedAt:now.toISOString() });
   for(const provider of ['smsticket','colosseumticket','ticketmaster']){
    if(!Array.isArray(input?.feeds?.[provider]?.events))throw Error('Missing provider: '+provider);
   }
   const planned=planAutomaticCityPublication(input.cities,input.feeds,structuredClone(rights),JSON.parse(previous['history.json']),now);
   const prepared=localized?await prepareDailyLocalization({planned,previous,input,now,...localized}):null;
   onProgress?.({phase:"planner-localization",processed:1});
   const dependentHtml=await prepareDailyDependentHtmlAsync({previous,planned,input,localization:prepared,now},onProgress);
   const files=await buildArtifacts({...structuredClone({planned,input,now,identity,localization:prepared}),previous:{...previous},dependentHtml:dependentHtml===undefined?undefined:{...dependentHtml}});
   if(!matchesDependentAsset(files['dependent-pages.json'],dependentHtml))throw Error('Dependent artifact mismatch');
   if(prepared){
    if(prepared.summary.translationCalls!==0)throw Error('Unexpected translation calls');
    for(const [name,value] of Object.entries(prepared.protectedFiles))if(files[name]!==value)throw Error('Localization artifact mismatch: '+name);
   }
   if(files['catalog.json']!==JSON.stringify(planned.snapshot)||files['registry.json']!==JSON.stringify(planned.snapshot.cityRegistry)||files['approvals.json']!==JSON.stringify(planned.manifest))throw Error('Planner artifact mismatch');
   return files;
  }
 });
}
