import { planPartnerContent,factualLead,verifyContentPolicy } from './prepare-city-partner-content.mjs';
import { reviewCityDetails,buildCityDetailRecords,cityDetailSlug,sameCityBaseline,cityDeadline } from '../shared/event-details/city-detail-publication.js';
import { validateCatalogApprovals } from '../shared/event-details/catalog-publication.js';
import { registryForHistory,registryExpired,validateCityRegistry,AUTOMATIC_RIGHTS_REF } from '../shared/city-identity-registry.js';
import { knownCityRoutes,retiredCityRoutes } from '../shared/city-route-history.js';
import { freshTimestamp } from '../shared/event-details/state.js';

// This exact planner is also used in the isolated deploy-preview rehearsal.
// A selected candidate enters the registry only when currently eligible.
// Previously published IDs are retained even if not selected today.
// A hosted release may take several minutes after catalogue rendering. Do not
// publish commerce or sitemap entries that will expire inside this window.
// This does not change request-time expiry or remove existing identities.
export const CITY_BUILD_MIN_REMAINING_MS=15*60*1000;
export function planAutomaticCityPublication(cities,feeds,policy,history,now,{rehearsal=false,publicationLeadMs=0}={}){
  if(!Number.isSafeInteger(publicationLeadMs)||publicationLeadMs<0||publicationLeadMs>CITY_BUILD_MIN_REMAINING_MS)throw Error('Invalid city publication lead');
  verifyContentPolicy(policy,now,{production:!rehearsal});
  if(!history?.deployId)throw Error('Verified history required for automatic city publication');
  if(cities.length!==6||new Set(cities.map(c=>c.slug)).size!==6||cities.some(c=>!(c.inventory||c.items).length||
      ['smsticket','colosseumticket','ticketmaster'].some(p=>!freshTimestamp(c.sources[p],now,2*3600000))))throw Error('City publication source unavailable or empty');
  const old=registryForHistory(history,now),known=new Set(knownCityRoutes(history));
  const kept=old.entries.filter(r=>!registryExpired(r,now));
  const ids=new Set(kept.map(r=>r.id));
  const selected=new Set(reviewCityDetails(cities).map(x=>x.id));
  const working=cities.map(c=>({...c,items:(c.inventory||c.items).filter(x=>selected.has(x.id)||ids.has(x.id))}));
  const material=planPartnerContent(working,feeds,policy,now,{production:!rehearsal});
  const eligible=new Map(material.entries.filter(a=>cityDeadline(a.baseline)>+now+publicationLeadMs).map(a=>[a.id,a]));
  const entries=[...kept];
  for(const id of selected){
    const a=eligible.get(id);
    if(!a||ids.has(id)||known.has(cityDetailSlug(id)))continue;
    entries.push({id,baseline:a.baseline,firstApprovedAt:now.toISOString()});ids.add(id);
  }
  entries.sort((a,b)=>a.id.localeCompare(b.id));
  const cityRegistry=validateCityRegistry({version:1,entries},now);
  const approvals=entries.map(r=>{
    const a=eligible.get(r.id),current=a&&sameCityBaseline(a.baseline,r.baseline);
    return {id:r.id,baseline:r.baseline,approvedAt:r.firstApprovedAt,rightsRef:rehearsal?'REHEARSAL-OWNER-CONFIRMED-CONTENT':AUTOMATIC_RIGHTS_REF,
      automatic:true,editorialApproved:false,identityReviewed:false,rightsConfirmed:true,
      description:factualLead(r.baseline),...(current?{partnerContent:a.partnerContent}:{})};
  });
  const manifest=validateCatalogApprovals({version:2,enabled:true,entries:approvals});
  const records=buildCityDetailRecords(manifest,cities,now,{partnerContentById:material.byId});
  const retiredSlugs=retiredCityRoutes(history,manifest,cityDetailSlug);
  const snapshot={...records,...(retiredSlugs.length?{retiredSlugs}:{}),cityRegistry,automaticManifest:manifest};
  return {manifest,snapshot,stats:{registered:entries.length,new:entries.length-kept.length,retained:kept.length,expired:old.entries.length-kept.length,
    current:records.records.filter(r=>r.state==='current').length,held:records.records.filter(r=>r.state==='held').length,
    offSelection:records.records.filter(r=>!selected.has(r.id)).length,withdrawn:retiredSlugs.length}};
}
