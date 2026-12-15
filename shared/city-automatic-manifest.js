import { validateCatalogApprovals } from './event-details/catalog-publication.js';
import { AUTOMATIC_RIGHTS_REF,validateCityRegistry } from './city-identity-registry.js';
import { sameCityBaseline } from './event-details/city-detail-publication.js';
export function automaticCityEnabled(committed,policy,now=new Date()){
  if(policy?.productionEnabled!==true)return false;
  if(policy.version!==1||policy.ownerConfirmed!==true||!Number.isFinite(Date.parse(policy.confirmedAt))||
    Date.parse(policy.confirmedAt)>+now||Object.keys(policy.providers||{}).length!==3||
    ['smsticket','colosseumticket','ticketmaster'].some(p=>policy.providers[p]?.descriptions!==true||policy.providers[p]?.artwork!==true)||
    committed.version!==2||committed.enabled!==true||committed.entries.length)throw Error('Automatic publication requires explicit content and empty v2 detail activation');
  return true;
}
export function effectiveCatalogManifest(committed,snapshot,policy,now=new Date()){
  validateCatalogApprovals(committed);
  if(!automaticCityEnabled(committed,policy,now)){
    if(snapshot?.automaticManifest!==undefined||snapshot?.cityRegistry!==undefined)throw Error('Automatic city snapshot without activation');
    return committed;
  }
  const m=validateCatalogApprovals(snapshot?.automaticManifest);
  const registry=validateCityRegistry(snapshot.cityRegistry,now);
  if(m.version!==2||!m.enabled||m.entries.length!==registry.entries.length)throw Error('Automatic approval snapshot mismatch');
  const byId=new Map(registry.entries.map(r=>[r.id,r]));
  for(const a of m.entries){
    const r=byId.get(a.id);
    if(a.automatic!==true||a.rightsRef!==AUTOMATIC_RIGHTS_REF||!r||r.firstApprovedAt!==a.approvedAt||!sameCityBaseline(r.baseline,a.baseline))throw Error('Unverified automatic approval snapshot');
  }
  return m;
}
