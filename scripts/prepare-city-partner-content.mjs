import { JSDOM } from 'jsdom';
import { approvedArtwork,validPartnerContent,sufficientPartnerContent,CONTENT_PROVIDERS,contentImage } from '../shared/event-details/city-partner-content.js';
import { cityBaseline,reviewCityDetails,cityDetailSlug } from '../shared/event-details/city-detail-publication.js';
import { dateText } from './event-detail-pilot.mjs';
import { freshTimestamp } from '../shared/event-details/state.js';

export function verifyContentPolicy(policy,now=new Date(),{production=false}={}){
  if(policy?.version!==1||policy.productionEnabled!==production||policy.ownerConfirmed!==true||
    !Number.isFinite(Date.parse(policy.confirmedAt))||Date.parse(policy.confirmedAt)>+now||
    Object.keys(policy.providers||{}).length!==3||
    CONTENT_PROVIDERS.some(p=>policy.providers[p]?.descriptions!==true||policy.providers[p]?.artwork!==true))throw Error('Missing explicit partner content permission');
  return policy;
}
function cleanText(raw,doc){
  if(typeof raw!=='string'||raw.length>100000)return '';
  const template=doc.createElement('template');template.innerHTML=raw;
  template.content.querySelectorAll('script,style,template,noscript,iframe,object,embed,svg,math,[hidden]').forEach(n=>n.remove());
  for(const n of template.content.querySelectorAll('br,p,div,li,section,h1,h2,h3,h4,table,tr'))n.append(doc.createTextNode(' '));
  const value=template.content.textContent.replace(/[<>\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim();
  return value.length<=2000?value:value.slice(0,1999).replace(/\s+\S*$/,'')+'…';
}
export function extractPartnerContent(row,doc){
  const provider=row.partner;
  let language='und',raw='';
  if(provider==='ticketmaster'){
    raw=row.description?.cs||'';
    language=['cs','sk','en','de','pl','hu'].includes(row.catalogSourceLanguage)?row.catalogSourceLanguage:'und';
  }else if(typeof row.description==='string'){raw=row.description;}
  else for(const lang of ['cs','sk','en','de','pl','hu'])if(typeof row.description?.[lang]==='string'&&row.description[lang].trim()){raw=row.description[lang];language=lang;break;}
  return {description:cleanText(raw,doc),language,image:approvedArtwork(provider,row.image)};
}
export function factualLead(b){
  const term=dateText(b.startDate,'cs')+(b.endDate?' – '+dateText(b.endDate,'cs'):'');
  return b.title+' · '+term+' · '+b.venue+', '+b.city+'. Na AJSEE najdete termín, místo konání a odkaz na nákup vstupenek u partnerského prodejce.';
}
export function planPartnerContent(cities,feeds,policy,now=new Date(),{production=false}={}){
  verifyContentPolicy(policy,now,{production});
  const rows=new Map(),dupes=new Set();
  for(const p of CONTENT_PROVIDERS)for(const row of feeds[p]?.events||[]){
    if(row.partner!==p||typeof row.id!=='string')continue;
    if(rows.has(row.id))dupes.add(row.id);rows.set(row.id,row);
  }
  const dom=new JSDOM('<!doctype html>');const entries=[],byId=new Map(),held=[];
  try{
    const items=new Map(cities.flatMap(c=>c.items.map(x=>[x.id,x])));
    for(const review of reviewCityDetails(cities)){
      const x=items.get(review.id),row=rows.get(review.id),b=review.baseline;
      if(!row||dupes.has(review.id)||row.partner!==review.provider||!review.sourceComplete||!freshTimestamp(review.observedAt,now,2*3600000)){
        held.push({id:review.id,reason:'unverified-source'});continue;
      }
      const c=extractPartnerContent(row,dom.window.document);
      if(!validPartnerContent(row.partner,c))throw Error('Invalid partner content extraction');
      const lead=factualLead(b),quality=sufficientPartnerContent(c,b.title);
      const material={id:review.id,baseline:b,description:lead,partnerContent:c};
      byId.set(review.id,{...material,eligible:quality});
      if(!quality){held.push({id:review.id,reason:'insufficient-description'});continue;}
      // These approvals exist ONLY in an isolated rehearsal, not a live registry.
      entries.push({...material,rightsRef:'REHEARSAL-OWNER-CONFIRMED-CONTENT',approvedAt:now.toISOString(),editorialApproved:true,rightsConfirmed:true,identityReviewed:true});
    }
  }finally{dom.window.close();}
  return {entries,byId,held,stats:{total:byId.size,eligible:entries.length,held:held.length,
    withDescription:[...byId.values()].filter(x=>x.partnerContent.description).length,
    withArtwork:[...byId.values()].filter(x=>x.partnerContent.image).length,
    fallback:[...byId.values()].filter(x=>!x.partnerContent.image).length,
    byProvider:Object.fromEntries(CONTENT_PROVIDERS.map(p=>[p,{total:[...byId.values()].filter(x=>x.id.startsWith(p+'-')).length,eligible:entries.filter(x=>x.id.startsWith(p+'-')).length}]))}};
}
export function partnerPreviewSeed(item,material){
  const b=cityBaseline(item),c=material?.partnerContent;
  return {id:item.id,slug:cityDetailSlug(item.id),featured:true,title:b.title,category:b.category,startDate:b.startDate,...(b.endDate?{endDate:b.endDate}:{}),
    partner:item.provider,tickets:item.tickets,venue:{name:b.venue,city:b.city,country:b.country,street:item.street},
    image:contentImage(item.provider,c,b.title),descriptions:{cs:material?.description||factualLead(b)},...(c?{partnerContent:c}:{}),
    status:'scheduled',lastVerifiedAt:item.observedAt,price:item.price};
}
