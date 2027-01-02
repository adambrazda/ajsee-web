// City detail identities have their own namespace: never take over historical
// homepage tip routes or the four editorial pilot routes.
import { validPartnerContent,sufficientPartnerContent,equalPartnerContent,contentImage } from './city-partner-content.js';
import { createHash } from 'node:crypto';
import pilot from '../../content/event-detail-pilot.json' with {type:'json'};
import { ORIGIN,localDateTime,freshTimestamp } from './state.js';
import { isHomeFeaturedTicketUrl } from '../../src/home-featured-selection.js';
const cities={praha:'CZ',brno:'CZ',ostrava:'CZ',plzen:'CZ',zlin:'CZ',bratislava:'SK'};
const excluded=new Set(pilot.events.map(x=>x.id));
export const CITY_DETAIL_SLUG=/^akce-[0-9a-f]{24}$/;
export const cityDetailSlug=id=>'akce-'+createHash('sha256').update(id).digest('hex').slice(0,24);
const plain=x=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=400&&!/[<>]/.test(x);
export function cityBaseline(x){
  return {title:x.title,city:x.actualCity,citySlug:x.city,country:x.country,venue:x.venue,category:x.category,date:x.date,time:x.time,startDate:x.startDate,endDate:x.endDate||null};
}
export function cityDeadline(b){
  if(!b||!/^\d{4}-\d{2}-\d{2}$/.test(b.date||''))return NaN;
  if(b.time){
    if(!/^\d{2}:\d{2}$/.test(b.time)||localDateTime(b.date+'T'+b.time+':00')!==b.startDate)return NaN;
    return Date.parse(b.startDate);
  }
  if(b.category!=='concert'||b.startDate!==b.date)return NaN;
  return Date.parse(localDateTime(b.date+'T00:00:00'));
}
export function validCityBaseline(b){
  return !!(b&&plain(b.title)&&plain(b.city)&&plain(b.venue)&&Object.hasOwn(cities,b.citySlug)&&cities[b.citySlug]===b.country&&
    ['concert','stage','sport'].includes(b.category)&&Number.isFinite(cityDeadline(b))&&
    (b.endDate===null||(b.category==='concert'&&/^\d{4}-\d{2}-\d{2}$/.test(b.endDate)&&b.endDate>b.date&&
      !!localDateTime(b.endDate+'T00:00:00'))));
}
export function cityApprovalValid(a){
  return !excluded.has(a.id)&&validCityBaseline(a.baseline)&&(!a.partnerContent||(validPartnerContent(a.id.split('-')[0],a.partnerContent)&&sufficientPartnerContent(a.partnerContent,a.baseline.title)))&&(a.keepArchive===undefined||typeof a.keepArchive==='boolean');
}
export function sameCityBaseline(a,b){
  return validCityBaseline(a)&&validCityBaseline(b)&&Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>a[k]===b[k]);
}
export function cityDetailCurrent(record,approval,now){
  const ev=record?.event,b=approval?.baseline;
  if((approval?.automatic&&!approval.partnerContent)||!ev||!b||!sameCityBaseline(record.baseline,b)||record.id!==approval.id||record.slug!==cityDetailSlug(approval.id)||
     record.approvedAt!==approval.approvedAt||Date.parse(approval.approvedAt)>+now||record.state!=='current'||
     !freshTimestamp(record.observedAt,now,86400000)||cityDeadline(b)<=+now)return false;
  return ev.id===record.id&&ev.slug===record.slug&&ev.featured===true&&ev.status==='scheduled'&&ev.partner===record.id.split('-')[0]&&
    ev.title===b.title&&ev.category===b.category&&ev.startDate===b.startDate&&(ev.endDate||null)===b.endDate&&
    ev.venue?.name===b.venue&&ev.venue.city===b.city&&ev.venue.country===b.country&&
    ev.descriptions?.cs===approval.description&&ev.lastVerifiedAt===record.observedAt&&
    (approval.partnerContent?equalPartnerContent(ev.partnerContent,approval.partnerContent)&&JSON.stringify(ev.image)===JSON.stringify(contentImage(ev.partner,approval.partnerContent,b.title)):!ev.partnerContent&&ev.image?.url===ORIGIN+'/images/fallbacks/concert0.jpg')&&
    (!ev.price||(ev.price.currency===(b.country==='SK'?'EUR':'CZK')&&Number.isFinite(ev.price.minimum)&&ev.price.minimum>0&&ev.price.observedAt===record.observedAt))&&
    isHomeFeaturedTicketUrl({...ev,location:{country:b.country}},{allowSlovakColosseum:b.country==='SK'});
}
export function reviewCityDetails(cities){
  const seen=new Set(),entries=[];
  for(const city of cities)for(const x of city.items){
    if(excluded.has(x.id)||seen.has(x.id)||!validCityBaseline(cityBaseline(x)))continue;
    seen.add(x.id);
    entries.push({id:x.id,provider:x.provider,slug:cityDetailSlug(x.id),baseline:cityBaseline(x),observedAt:x.observedAt,
      sourceComplete:Object.values(city.sources).every(Boolean),publicationApproved:false});
  }
  return entries;
}
export function buildCityDetailRecords(manifest,cities,now,{partnerContentById=null}={}){
  if(!manifest.enabled)return {version:1,records:[]};
  const all=new Map();
  for(const city of cities)for(const x of city.inventory||city.items){
    if(all.has(x.id))throw Error('Duplicate city detail identity');
    all.set(x.id,{city,x});
  }
  const records=manifest.entries.map(a=>{
    const b=a.baseline;
    if(!cityApprovalValid(a)||Date.parse(a.approvedAt)>+now)throw Error('Invalid city detail approval');
    const found=all.get(a.id),x=found?.x;
    const record={id:a.id,slug:cityDetailSlug(a.id),baseline:b,approvedAt:a.approvedAt,observedAt:x?.observedAt||null,state:'held',event:null};
    if((a.automatic&&!a.partnerContent)||!x||!Object.values(found.city.sources).every(s=>freshTimestamp(s,now,2*3600000))||
      !sameCityBaseline(b,cityBaseline(x))||(a.partnerContent&&!equalPartnerContent(a.partnerContent,partnerContentById?.get(a.id)?.partnerContent))||cityDeadline(b)<=+now||!freshTimestamp(x.observedAt,now,2*3600000))return record;
    record.state='current';
    record.event={id:x.id,slug:record.slug,featured:true,title:b.title,category:b.category,startDate:b.startDate,...(b.endDate?{endDate:b.endDate}:{}),
      partner:x.provider,tickets:x.tickets,venue:{name:b.venue,city:b.city,country:b.country,street:x.street},
      image:a.partnerContent?contentImage(x.provider,a.partnerContent,b.title):{url:ORIGIN+'/images/fallbacks/concert0.jpg',alt:''},...(a.partnerContent?{partnerContent:a.partnerContent}:{}),descriptions:{cs:a.description},status:'scheduled',lastVerifiedAt:x.observedAt,price:x.price,...(x.stock?{stock:x.stock}:{})};
    if(!cityDetailCurrent(record,a,now))throw Error('Unsafe current city detail');
    return record;
  });
  return {version:1,records};
}

// Expiry of the advertised start stops commerce; the archive clock is based
// on the final scheduled local calendar day, not the time of a failed feed.
export const CITY_ARCHIVE_DAYS=90;
export function cityArchiveEnd(b){
  if(!validCityBaseline(b))return NaN;
  const day=b.endDate||b.date;
  const next=new Date(Date.parse(day+'T00:00:00Z')+86400000).toISOString().slice(0,10);
  return Date.parse(localDateTime(next+'T00:00:00'));
}
export function cityLifecycle(record,approval,now=new Date()){
  if(cityDetailCurrent(record,approval,now))return 'current';
  const end=cityArchiveEnd(approval?.baseline);
  if(!Number.isFinite(end)||+now<end)return 'held';
  return approval.keepArchive!==true&&+now>=end+CITY_ARCHIVE_DAYS*86400000?'gone':'archived';
}
