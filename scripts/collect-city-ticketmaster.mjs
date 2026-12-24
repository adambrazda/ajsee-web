// Bounded build-only Ticketmaster acquisition; never use maintenance reserve in preview.
// The same Redis quota gate is required even if local environment defaults to off.
import { fullSourcePreparationBuild } from '../shared/translations/catalog-preview-context.js';
import { fetchTicketmasterGuarded } from '../shared/ticketmaster-quota.js';
import { mapTicketmasterEvent } from '../src/adapters/ticketmaster.js';
import { matchesCityIdentity } from '../shared/city/canonical.js';

// Prague district labels can be missed by an exact city query. Search a bounded
// geographic envelope instead; only verified Prague city identities survive below.
const QUERY_NAMES={praha:'Praha',brno:'Brno',ostrava:'Ostrava',plzen:'Plzen',zlin:'Zlin',bratislava:'Bratislava'};
const mapRows=(raw,city,env)=>raw.filter(x=>typeof x?.id==='string'&&x.id.trim()&&typeof x.name==='string'&&x.name.trim()&&
  x?._embedded?.venues?.[0]?.country?.countryCode===city.country&&
  matchesCityIdentity(x._embedded.venues[0]?.city?.name||'',city.name))
  .map(x=>({...mapTicketmasterEvent(x,'cs'),catalogSourceLanguage:typeof x.locale==='string'?x.locale.toLowerCase().split(/[-_]/)[0]:'und',
    ...(fullSourcePreparationBuild(env)?{catalogTranslationFields:[x.info,x.pleaseNote].filter(Boolean)}:{})}));
export async function collectCityTicketmaster(cities,{env=process.env,now=new Date(),fetchGuarded=fetchTicketmasterGuarded,allowProduction=false,extraPages=0}={}){
  // Later pages only complete the A-Z lists. They never enter the curated city
  // selection and run last, so a denial cannot cost any city its first page.
  const events=[],more=[],pending=[],coverage={};
  let stopped=false,requests=0;
  const apiKey=env.TM_API_KEY||env.TICKETMASTER_API_KEY;
  for(const city of cities){
    coverage[city.slug]={state:'unavailable',observedAt:null,received:0,total:null};
    if(stopped||!(env.CONTEXT==='deploy-preview'||(allowProduction&&env.CONTEXT==='production'))||env.AJSEE_TM_QUOTA_MODE!=='enforce'||!apiKey||!QUERY_NAMES[city.slug])continue;
    const url=new URL('https://app.ticketmaster.com/discovery/v2/events.json');
    for(const [key,value] of Object.entries({apikey:apiKey,countryCode:city.country,...(city.slug==='praha'?{latlong:'50.0755,14.4378',radius:'30',unit:'km'}:{city:QUERY_NAMES[city.slug]}),locale:'*',size:'100',sort:'date,asc',
      startDateTime:now.toISOString().replace(/\.\d{3}Z$/,'Z'),endDateTime:new Date(+now+180*86400000).toISOString().replace(/\.\d{3}Z$/,'Z')}))url.searchParams.set(key,value);
    try{
      requests++;
      const res=await fetchGuarded(url,{signal:AbortSignal.timeout(12000)},{lane:'public',env,maxWaitMs:1100});
      if(res.status===429){stopped=true;continue;}
      if(!res.ok)continue;
      const data=await res.json();
      const raw=data?._embedded?.events??[];
      const total=data?.page?.totalElements;
      if(!Array.isArray(raw)||raw.length>100||!Number.isSafeInteger(total)||total<raw.length||(!raw.length&&total>0))continue;
      const rows=mapRows(raw,city,env);
      events.push(...rows);
      for(let page=1;page<10&&raw.length===100&&page*100<total;page++)pending.push({city,url,page});
      coverage[city.slug]={state:total>raw.length?'partial':'ok',observedAt:now.toISOString(),received:rows.length,total,rawReceived:raw.length,queryMode:city.slug==='praha'?'radius-exact-city-filter':'city'};
    }catch(error){
      if(error?.code==='TM_QUOTA_DENIED')stopped=true;
    }
  }
  for(const {city,url,page} of pending.slice(0,extraPages)){
    if(stopped)break;
    const next=new URL(url);next.searchParams.set('page',String(page));
    try{
      requests++;
      const res=await fetchGuarded(next,{signal:AbortSignal.timeout(12000)},{lane:'public',env,maxWaitMs:1100});
      if(res.status===429)break;
      if(!res.ok)continue;
      const raw=(await res.json())?._embedded?.events;
      if(Array.isArray(raw)&&raw.length<=100)more.push(...mapRows(raw,city,env));
    }catch(error){if(error?.code==='TM_QUOTA_DENIED')break;}
  }
  const known=new Set(events.map(event=>event.id));
  return {events,count:events.length,coverage,requests,more:more.filter(event=>!known.has(event.id)&&known.add(event.id))};
}
