// City-first catalogue. Deploy-preview only; no publication approvals or public routes.
import { readFile,mkdir,writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { matchesCityIdentity } from '../shared/city/canonical.js';
import { normalizeHomeFeaturedLocalEvent } from '../shared/home-featured-source.js';
import { homeFeaturedBucket,isHomeFeaturedEligible,featuredEventTitle } from '../src/home-featured-selection.js';
import { isSpectatorSport } from '../src/taxonomy/spectator-sport.js';
import { exactCrossProviderOccurrenceKey } from '../src/event-cross-provider-merge.js';
import { resolveEventLocation } from '../src/event-location.js';
import { eventDateBounds } from '../src/event-calendar.js';
import { eventLocalStart } from '../src/event-date-time.js';
import { eventPriceRanges } from '../src/event-commerce.js';
import { freshTimestamp,localDateTime,ORIGIN,pragueEventDate } from '../shared/event-details/state.js';
import { catalogSlug } from '../shared/event-details/catalog-cohort.js';
import { HEAD_TOKEN,BODY_TOKEN } from '../shared/event-details/page.js';
import { renderCatalogPreview } from './build-catalog-detail-preview.mjs';
import { escapeHtml as e,dateText } from './event-detail-pilot.mjs';
import { installLandingExpiry } from '../shared/event-landing-expiry.js';
import { collectCityTicketmaster } from './collect-city-ticketmaster.mjs';

export const ROOT='/previews/catalog-cities/';
export const CITIES=[
  {slug:'praha',name:'Praha',where:'Praze',country:'CZ'},
  {slug:'brno',name:'Brno',where:'Brně',country:'CZ'},
  {slug:'ostrava',name:'Ostrava',where:'Ostravě',country:'CZ'},
  {slug:'plzen',name:'Plzeň',where:'Plzni',country:'CZ'},
  {slug:'zlin',name:'Zlín',where:'Zlíně',country:'CZ'},
  {slug:'bratislava',name:'Bratislava',where:'Bratislavě',country:'SK'}
];
const TARGETS={concert:20,stage:20,sport:10};
const LABELS={concert:'Koncerty a festivaly',stage:'Divadlo',sport:'Sport'};
const LOCAL_PROVIDERS=['smsticket','colosseumticket'];
const PROVIDERS=[...LOCAL_PROVIDERS,'ticketmaster'];
const fold=s=>String(s||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const TTL=2*3600000;
function observation(feed,provider,country,now,slug){
  if(provider==='ticketmaster'){
    const source=feed?.coverage?.[slug];
    return ['ok','partial'].includes(source?.state)&&freshTimestamp(source.observedAt,now,TTL)?source.observedAt:null;
  }
  if(!Array.isArray(feed?.events)||!feed.events.length||feed.count!==feed.events.length)return null;
  if(provider==='smsticket')return feed.lastSyncStatus==='ok'&&feed.lastSyncAttemptAt===feed.syncedAt&&freshTimestamp(feed.syncedAt,now,TTL)?feed.syncedAt:null;
  const m=feed.markets?.[country];
  return m?.market===country&&m.sourceUrl&&Number.isSafeInteger(m.count)&&m.count>0&&m.generatedAt===feed.generatedAt&&freshTimestamp(m.generatedAt,now,TTL)?m.generatedAt:null;
}
export function cityCategory(event){
  const t=event.taxonomy||{},types=t.eventTypes||[],domains=t.domains||[],genres=t.genres||[];
  const title=fold(featuredEventTitle(event));
  if(types.some(x=>['workshop','course','tour','fair','conference','exhibition'].includes(x))||
    /\b(workshop|vyroba|dilna|kurz|generalka|generalni zkouska|parking|parkovani|darkovy poukaz|darcekovy poukaz|voucher|soutez skupin)\b/.test(title))return '';
  if(domains.includes('sport'))return isSpectatorSport(event)?'sport':'';
  if(types.includes('festival')){
    if(domains.includes('music')||types.includes('concert'))return 'concert';
    if(domains.includes('stage')||types.includes('theatre'))return 'stage';
    return '';
  }
  const bucket=homeFeaturedBucket(event);
  if(bucket==='stage'&&(types.includes('theatre')||genres.some(g=>['musical','drama','opera','ballet','operetta','comedy','mime','shadow-theatre','black-light-theatre','puppet-theatre','circus','contemporary-circus','cabaret','dance'].includes(g))||domains.includes('stage')))return 'stage';
  if(bucket==='concert')return 'concert';
  return '';
}
export function selectCityCatalog(feeds,{now=new Date()}={}){
  const ids=new Map(),rows=[];
  for(const provider of PROVIDERS)for(const row of feeds?.[provider]?.events||[]){
    if(typeof row?.id!=='string'||row.partner!==provider)continue;
    ids.set(row.id,(ids.get(row.id)||0)+1);
    rows.push(row);
  }
  const inventory=[], rejected={};
  const reject=(city,provider,reason)=>{const entry=(rejected[city.slug]??={});const counts=(entry[provider]??={});counts[reason]=(counts[reason]||0)+1;};
  for(const row of rows){
    if(ids.get(row.id)!==1)continue;
    const event=row.partner==='ticketmaster'?row:normalizeHomeFeaturedLocalEvent(row);
    const {actualCity,country,venueName}=resolveEventLocation(event);
    const city=CITIES.find(c=>c.country===country&&matchesCityIdentity(actualCity,c.name));
    if(!city)continue;
    if(!venueName){reject(city,row.partner,'missingVenue');continue;}
    const observedAt=observation(feeds[row.partner],row.partner,city.country,now,city.slug);
    if(!observedAt||(row.partner==='colosseumticket'&&row.sourceMarket!==country)){reject(city,row.partner,'sourceMarketOrFreshness');continue;}
    const sale=String(row.saleStatus||'').toLowerCase();
    if(['offsale','soldout','sold-out','sold_out','unavailable'].includes(sale)){reject(city,row.partner,'saleStatus');continue;}
    if(!isHomeFeaturedEligible(event,{now,leadHours:0,horizonDays:180,allowSlovakColosseum:country==='SK'})){reject(city,row.partner,'eventOrAffiliateEligibility');continue;}
    const category=cityCategory(event),title=featuredEventTitle(event);
    const {date,time}=eventLocalStart(event),bounds=eventDateBounds(event);
    const festival=category==='concert'&&event.taxonomy?.eventTypes?.includes('festival');
    const startDate=date&&(time?localDateTime(date+'T'+time+':00'):(festival?date:null));
    const deadline=startDate&&(time?Date.parse(startDate):Date.parse(localDateTime(date+'T00:00:00')));
    if(!category||!title||!startDate||!Number.isFinite(deadline)||deadline<=+now||bounds.uncertain||
      (!festival&&bounds.end&&bounds.end!==bounds.start)){reject(city,row.partner,'categoryOrDate');continue;}
    const endDate=festival&&bounds.end>date?bounds.end:undefined;
    const exact=time?exactCrossProviderOccurrenceKey({...event,datetime:date+'T'+time,location:{city:city.name}},{includeTicketmaster:true}):
      'date-only|'+fold(title)+'|'+date+'|'+city.slug;
    if(!exact){reject(city,row.partner,'occurrenceIdentity');continue;}
    const currency=country==='CZ'?'CZK':'EUR';
    const range=eventPriceRanges(event).find(r=>r.currency===currency&&Number.isFinite(r.min)&&r.min>0);
    inventory.push({id:row.id,provider:row.partner,slug:catalogSlug(row.id),city:city.slug,country,title,venue:venueName,actualCity,
      street:typeof row.venue?.address?.street==='string'?row.venue.address.street:'',
      category,date,time:time||'',startDate,endDate,observedAt,expiresAt:Math.min(deadline,Date.parse(observedAt)+86400000),
      tickets:row.tickets||row.url,price:range?{minimum:range.min,currency,observedAt,checkedAt:pragueEventDate(new Date(observedAt))}:null,
      exact:country+'|'+exact,production:fold(title)});
  }
  const groups=new Map();
  for(const x of inventory){if(!groups.has(x.exact))groups.set(x.exact,[]);groups.get(x.exact).push(x);}
  // Hold all possible duplicate occurrences, not only the secondary seller.
  // This is a conservative review signal, not proof of equivalent inventory.
  const possibleDuplicates=inventory.filter(x=>groups.get(x.exact).length>1);
  const unique=inventory.filter(x=>groups.get(x.exact).length===1);
  const compare=(a,b)=>a.date.localeCompare(b.date)||a.time.localeCompare(b.time)||a.id.localeCompare(b.id);
  return CITIES.map(city=>{
    const candidates=unique.filter(x=>x.city===city.slug).sort(compare);
    const selected=[],productions=new Map(),seen=new Set();
    const add=x=>{if(!x||selected.length>=50||seen.has(x.id)||(productions.get(x.production)||0)>=2)return false;
      selected.push(x);seen.add(x.id);productions.set(x.production,(productions.get(x.production)||0)+1);return true;};
    for(const [category,target] of Object.entries(TARGETS)){
      let count=0;for(const x of candidates.filter(x=>x.category===category)){if(count>=target)break;if(add(x))count++;}
    }
    for(const x of candidates)add(x);
    selected.sort(compare);
    const sources=Object.fromEntries(PROVIDERS.map(p=>[p,observation(feeds[p],p,city.country,now,city.slug)]));
    return {...city,sources,ticketmasterCoverage:feeds.ticketmaster?.coverage?.[city.slug]||null,byProvider:Object.fromEntries(PROVIDERS.map(p=>[p,selected.filter(x=>x.provider===p).length])),eligible:candidates.length,eligibleByProvider:Object.fromEntries(PROVIDERS.map(p=>[p,candidates.filter(x=>x.provider===p).length])),eligibleByProviderCategory:Object.fromEntries(PROVIDERS.map(p=>[p,Object.fromEntries(Object.keys(TARGETS).map(k=>[k,candidates.filter(x=>x.provider===p&&x.category===k).length]))])),rejectedByProvider:rejected[city.slug]||{},duplicateHolds:possibleDuplicates.filter(x=>x.city===city.slug).length,
      counts:Object.fromEntries(Object.keys(TARGETS).map(k=>[k,selected.filter(x=>x.category===k).length])),items:selected};
  });
}
const detailHref=x=>ROOT+'detail/'+x.slug+'/';
const cityHref=x=>ROOT+x.slug+'/';
export function cityNavigation(cities){
  return '<section class="event-detail-links" data-city-catalogue aria-labelledby="city-catalogue-title"><h2 id="city-catalogue-title">Kam vyrazíte za zážitky?</h2><p>Objevte koncerty, divadlo a sport ve svém oblíbeném městě.</p><div class="detail-related-grid">'+cities.map(c=>'<article class="detail-related-card"><h3><a class="detail-text-link" href="'+cityHref(c)+'">'+e(c.name)+'</a></h3><p>'+c.items.length+' vybraných termínů</p></article>').join('')+'</div></section>';
}
function installCityFilters(document){
  const root=document.querySelector('[data-city-events]');if(!root)return;
  const filters=root.querySelector('[data-city-filters]');if(!filters)return;
  const buttons=[...filters.querySelectorAll('button')];let current='all';
  const refresh=()=>{
    let shown=0;for(const card of root.querySelectorAll('[data-city-category]')){
      card.hidden=current!=='all'&&card.dataset.cityCategory!==current;
      if(!card.hidden)shown++;
    }
    const label=root.querySelector('[data-city-count]');label.textContent='Zobrazené termíny: '+shown;
    root.querySelector('[data-city-empty]').hidden=shown!==0;
  };
  filters.hidden=false;
  for(const button of buttons)button.addEventListener('click',()=>{
    current=button.dataset.category;
    for(const b of buttons)b.setAttribute('aria-pressed',String(b===button));
    refresh();
  });
  const observer=new document.defaultView.MutationObserver(refresh);
  const grid=root.querySelector('[data-landing-grid]');if(grid)observer.observe(grid,{childList:true});
  refresh();
}
function shellPage(shell,title,body){
  if(!shell.includes(HEAD_TOKEN)||!shell.includes(BODY_TOKEN))throw Error('Missing city shell');
  const css='<style>.city-filters{display:flex;flex-wrap:wrap;gap:.5rem;margin-block:1rem}.city-filters button{font:inherit;color:inherit;background:transparent;border:1px solid currentColor;border-radius:999px;padding:.55rem .9rem;cursor:pointer}.city-filters button[aria-pressed=true]{background:#08758a;color:#fff;border-color:#08758a}.city-filters button:focus-visible{outline:2px solid currentColor;outline-offset:3px}[data-city-category][hidden],[data-city-empty][hidden],[data-city-filters][hidden]{display:none}</style>';
  return shell.replace('data-page="event-detail"','data-page="event-landing"').replace(HEAD_TOKEN,()=>'<title>'+e(title)+' | AJSEE – test</title><meta name="robots" content="noindex, nofollow">'+css).replace(BODY_TOKEN,()=>body);
}
export function renderCityPage(shell,city){
  const search='/events?'+new URLSearchParams({city:city.name,cityCc:city.country});
  const cards=city.items.map(x=>{
    const price=x.price?'Od '+new Intl.NumberFormat('cs-CZ',{style:'currency',currency:x.price.currency,maximumFractionDigits:2}).format(x.price.minimum):'Cena u prodejce';
    return '<article class="detail-related-card" data-city-category="'+x.category+'" data-landing-expires="'+x.expiresAt+'"><p>'+e(LABELS[x.category])+'</p><h3><a href="'+detailHref(x)+'">'+e(x.title)+'</a></h3><p><time datetime="'+e(x.startDate)+'">'+e(dateText(x.startDate,'cs')+(x.endDate?' – '+dateText(x.endDate,'cs'):'')+(x.time?' · '+x.time:''))+'</time><br>'+e(x.venue)+'</p><p>'+e(price)+'</p><a class="detail-text-link" href="'+detailHref(x)+'">Detail události</a></article>';
  }).join('');
  const buttons=[['all','Vše'],...Object.entries(LABELS)].map(([key,label])=>'<button type="button" data-category="'+key+'" aria-pressed="'+(key==='all')+'">'+e(label)+' ('+(key==='all'?city.items.length:city.counts[key])+')</button>').join('');
  return shellPage(shell,'Co zažít v '+city.where,'<a class="skip-link" href="#main">Přeskočit na obsah</a><main id="main" class="detail-main" tabindex="-1"><div class="detail-container"><nav class="detail-breadcrumbs" aria-label="Drobečková navigace"><a href="'+ROOT+'">Všechna města</a><span aria-current="page">'+e(city.name)+'</span></nav><header class="detail-heading"><h1 class="detail-title">Co zažít v '+e(city.where)+'</h1><p class="detail-lead">Koncerty, festivaly, divadelní představení a sportovní události.</p></header><p>Testovací výběr – neindexovat. '+(Object.values(city.sources).every(Boolean)&&city.ticketmasterCoverage?.state!=='partial'?'':'Nabídka některých partnerů může být neúplná.')+'</p><section data-city-events data-landing-upcoming><h2>Nadcházející události</h2><div class="city-filters" data-city-filters role="group" aria-label="Kategorie událostí" hidden>'+buttons+'</div><p data-city-count role="status">Zobrazené termíny: '+city.items.length+'</p><div class="detail-related-grid" data-landing-grid>'+cards+'</div><p data-city-empty role="status" '+(city.items.length?'hidden':'')+'>V tomto výběru nejsou žádné termíny.</p><p><a class="detail-text-link" data-landing-catalogue href="'+e(search)+'">Zobrazit kompletní nabídku v '+e(city.where)+'</a></p></section><script>('+installCityFilters.toString()+')(document);('+installLandingExpiry.toString()+')(document);</script></div></main>');
}
export function renderCityDetail(shell,x,city,now){
  const seed={id:x.id,slug:x.slug,featured:true,title:x.title,category:x.category,startDate:x.startDate,...(x.endDate?{endDate:x.endDate}:{}),partner:x.provider,tickets:x.tickets,
    venue:{name:x.venue,city:x.actualCity,country:x.country,street:x.street},image:{url:ORIGIN+'/images/fallbacks/concert0.jpg',alt:''},
    descriptions:{cs:x.title+' · '+x.venue+' · '+dateText(x.startDate,'cs')+'.'},status:'scheduled',lastVerifiedAt:x.observedAt,price:x.price};
  const dom=new JSDOM(renderCatalogPreview(shell,seed,[],now));
  try{
    const doc=dom.window.document;
    const back=doc.querySelector('main > section a');if(back){back.href=cityHref(city);back.textContent='Zpět na nabídku města';}
    return dom.serialize();
  }finally{dom.window.close();}
}
async function build(){
  const now=new Date(),shell=await readFile('dist/event-detail-assets/cs.txt','utf8');
  const feeds=Object.fromEntries(await Promise.all(LOCAL_PROVIDERS.map(async p=>[p,JSON.parse(await readFile('public/data/'+p+'-events.json','utf8'))])));
  feeds.ticketmaster=await collectCityTicketmaster(CITIES,{now});
  const cities=selectCityCatalog(feeds,{now});
  const write=async(path,html)=>{await mkdir('dist'+path,{recursive:true});await writeFile('dist'+path+'index.html',html);};
  await write(ROOT,shellPage(shell,'Kam vyrazíte za zážitky','<a class="skip-link" href="#main">Přeskočit na obsah</a><main id="main" class="detail-main" tabindex="-1"><div class="detail-container"><h1 class="detail-title">Akce podle města</h1><p>Testovací katalog – bez veřejné indexace.</p>'+cityNavigation(cities)+'</div></main>'));
  for(const city of cities){
    await write(cityHref(city),renderCityPage(shell,city));
    for(const item of city.items)await write(detailHref(item),renderCityDetail(shell,item,city,now));
  }
  // Existing /events section in the deploy preview only. Preserve legacy links.
  for(const file of ['dist/events.html','dist/events/index.html']){
    const dom=new JSDOM(await readFile(file,'utf8'));
    try{
      const section=dom.window.document.querySelector('[data-event-landings]');
      if(!section)throw Error('Missing existing event landing navigation');
      section.insertAdjacentHTML('beforebegin',cityNavigation(cities));
      section.querySelector('h2').textContent='Další tematické přehledy';
      await writeFile(file,dom.serialize());
    }finally{dom.window.close();}
  }
  console.log('[city catalogue] '+JSON.stringify({mode:'review-only',publicationApproved:false,ticketmasterRequests:feeds.ticketmaster.requests,total:cities.reduce((n,c)=>n+c.items.length,0),cities:cities.map(({items,...c})=>({...c,selected:items.length}))}));
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url&&process.env.CONTEXT==='deploy-preview')await build();
