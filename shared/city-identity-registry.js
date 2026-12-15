// Persist only factual occurrence identity, never prices, descriptions, photos
// or purchase URLs. The verified published sitemap history is the sole floor.
import { cityDetailSlug,cityApprovalValid,validCityBaseline,sameCityBaseline,cityArchiveEnd,CITY_ARCHIVE_DAYS } from './event-details/city-detail-publication.js';
import { knownCityRoutes } from './city-route-history.js';
export const MAX_CITY_REGISTRY=5000;
export const AUTOMATIC_RIGHTS_REF='AJSEE-OWNER-CONFIRMED-CONTENT-POLICY-V1';
const keys=['category','city','citySlug','country','date','endDate','startDate','time','title','venue'];
export const registryExpired=(r,now)=>+now>=cityArchiveEnd(r.baseline)+CITY_ARCHIVE_DAYS*86400000;
export const registryUrl=r=>'https://ajsee.cz/udalosti/'+cityDetailSlug(r.id)+'/';
export function validateCityRegistry(registry,now){
  if(registry?.version!==1||!Array.isArray(registry.entries)||registry.entries.length>MAX_CITY_REGISTRY||Object.keys(registry).sort().join(',')!=='entries,version')throw Error('Invalid city identity registry');
  const ids=new Set(),slugs=new Set();
  for(const r of registry.entries){
    if(!r||Object.keys(r).sort().join(',')!=='baseline,firstApprovedAt,id'||typeof r.id!=='string'||r.id.length>200||
      !/^(smsticket|colosseumticket|ticketmaster)-[a-zA-Z0-9_-]+$/.test(r.id)||ids.has(r.id)||slugs.has(cityDetailSlug(r.id))||
      !validCityBaseline(r.baseline)||Object.keys(r.baseline).sort().join(',')!==keys.join(',')||!cityApprovalValid(r)||
      !Number.isFinite(Date.parse(r.firstApprovedAt))||Date.parse(r.firstApprovedAt)>+now)throw Error('Invalid city registry identity');
    ids.add(r.id);slugs.add(cityDetailSlug(r.id));
  }
  return registry;
}
export function registryForHistory(history,now){
  const registry=validateCityRegistry(history?.cityRegistry??{version:1,entries:[]},now);
  const known=new Set(knownCityRoutes(history));
  if(registry.entries.some(r=>!known.has(cityDetailSlug(r.id))))throw Error('City registry identity was never published');
  return registry;
}
export function transitionCityRegistry(previous,candidate,pages,now){
  const old=registryForHistory(previous,now);
  if(candidate===undefined)return previous?.cityRegistry;
  validateCityRegistry(candidate,now);
  const prior=new Map(old.entries.map(r=>[r.id,r])),next=new Map(candidate.entries.map(r=>[r.id,r]));
  const known=new Set(knownCityRoutes(previous));
  for(const r of old.entries){
    if(registryExpired(r,now)){if(next.has(r.id))throw Error('Expired city registry record retained');continue;}
    const current=next.get(r.id);
    if(!current||current.firstApprovedAt!==r.firstApprovedAt||!sameCityBaseline(current.baseline,r.baseline))throw Error('City registry lost or changed published identity');
  }
  for(const r of candidate.entries){
    if(registryExpired(r,now))throw Error('Expired city identity cannot enter registry');
    if(!prior.has(r.id)&&(known.has(cityDetailSlug(r.id))||!Object.hasOwn(pages,registryUrl(r))))throw Error('New city registry identity not in published sitemap or previously retired');
  }
  // An enabled automatic registry must account for every active city URL.
  const urls=new Set(candidate.entries.map(registryUrl));
  if(Object.keys(pages).some(u=>/^https:\/\/ajsee\.cz\/udalosti\/akce-[0-9a-f]{24}\/$/.test(u)&&!urls.has(u)))throw Error('Indexable city route lacks registry identity');
  return candidate;
}
