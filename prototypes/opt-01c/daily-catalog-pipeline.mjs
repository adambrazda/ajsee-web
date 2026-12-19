import {planAutomaticCityPublication} from '../../scripts/plan-automatic-city-publication.mjs';
import {createSemanticRefresh} from './monotonic-refresh.mjs';
import {createEvidenceGate} from './semantic-evidence.mjs';
// Offline composition only. Source and artifact adapters must be explicitly supplied.
export function createDailyCatalogPipeline({storage,clock,policy,loadSources,buildArtifacts,renderEvidence,rebuild,validateBaseline,validate}){
 for(const fn of [clock,loadSources,buildArtifacts,renderEvidence,rebuild,validateBaseline,validate])if(typeof fn!=='function')throw Error('Missing daily pipeline dependency');
 const rights=structuredClone(policy);
 return createSemanticRefresh({
  storage:{...storage,renderEvidence,validateBaseline,validateLocalized:createEvidenceGate({rebuild})},
  clock,validate,
  prepare:async(previous,identity)=>{
   const now=new Date(clock());
   const input=await loadSources({ ...identity,observedAt:now.toISOString() });
   for(const provider of ['smsticket','colosseumticket','ticketmaster']){
    if(!Array.isArray(input?.feeds?.[provider]?.events))throw Error('Missing provider: '+provider);
   }
   const planned=planAutomaticCityPublication(input.cities,input.feeds,structuredClone(rights),JSON.parse(previous['history.json']),now);
   const files=await buildArtifacts({planned,previous,input,now,identity});
   if(files['catalog.json']!==JSON.stringify(planned.snapshot)||files['registry.json']!==JSON.stringify(planned.snapshot.cityRegistry)||files['approvals.json']!==JSON.stringify(planned.manifest))throw Error('Planner artifact mismatch');
   return files;
  }
 });
}
