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
import { eventDateBounds,validCalendarDay } from '../src/event-calendar.js';
import { eventLocalStart } from '../src/event-date-time.js';
import { eventPriceRanges,eventInventoryState,eventStock } from '../src/event-commerce.js';
import { freshTimestamp,localDateTime,ORIGIN,pragueEventDate } from '../shared/event-details/state.js';
import { reviewCityDetails,cityDetailSlug } from '../shared/event-details/city-detail-publication.js';
import { catalogSlug } from '../shared/event-details/catalog-cohort.js';
import { HEAD_TOKEN,BODY_TOKEN } from '../shared/event-details/page.js';
import { extractPartnerContent,planPartnerContent,partnerPreviewSeed } from './prepare-city-partner-content.mjs';
import { renderEventPage } from '../shared/event-details/page.js';
import { renderCatalogPreview } from './build-catalog-detail-preview.mjs';
import { escapeHtml as e,dateText } from './event-detail-pilot.mjs';
import { installLandingExpiry } from '../shared/event-landing-expiry.js';
import { collectCityTicketmaster } from './collect-city-ticketmaster.mjs';
import { approvedArtwork,sufficientPartnerContent } from '../shared/event-details/city-partner-content.js';
import { cityPhotoMarkup,eventThumbnail,CITY_VISUAL_CSS,CITY_DETAIL_CSS,cityBackLink,cityOverviewBackLink,installCityOverviewBack,installCityBack,installCityReturn,installThumbnailFallback } from '../shared/event-details/city-visuals.js';
import { partnerTicketLinkRel } from '../src/partner-outbound.js';

export const ROOT='/previews/catalog-cities/';
export const CITIES=[
  {slug:'praha',name:'Praha',where:'v Praze',country:'CZ',
    teaser:'Velké koncerty, slavné divadelní scény a večery v historickém centru.',
    introduction:'Od koncertů v O2 areně po večer v Národním divadle – v Praze můžete zažít kulturu v mnoha podobách. Spojte návštěvu představení s procházkou historickým centrem.'},
  {slug:'brno',name:'Brno',where:'v Brně',country:'CZ',
    teaser:'Živá hudba, opera v Janáčkově divadle a atmosféra brněnských klubů.',
    introduction:'Vyrazte za živou hudbou, operou do Janáčkova divadla nebo za atmosférou hokejových zápasů. Po představení si užijte večer v centru Brna.'},
  {slug:'ostrava',name:'Ostrava',where:'v Ostravě',country:'CZ',
    teaser:'Muzikály, industriální kulisy a nezaměnitelná festivalová atmosféra.',
    introduction:'Muzikály Národního divadla moravskoslezského, festivaly v industriálních kulisách Dolních Vítkovic i sportovní zápasy dávají Ostravě osobitý charakter. Za kulturou sem stojí za to vyrazit i na celý víkend.'},
  {slug:'plzen',name:'Plzeň',where:'v Plzni',country:'CZ',
    teaser:'Divadlo J. K. Tyla, koncerty a fotbal v městě proslulém pivem.',
    introduction:'Plzeň nabízí mnohem víc než pivo: divadelní večery v Divadle J. K. Tyla, koncerty i fotbalovou atmosféru. Výlet za zážitkem můžete spojit s návštěvou historického centra.'},
  {slug:'zlin',name:'Zlín',where:'ve Zlíně',country:'CZ',
    teaser:'Divadlo, hudba a jedinečná baťovská architektura.',
    introduction:'Ve Zlíně můžete spojit koncert nebo návštěvu Městského divadla s objevováním baťovské architektury. Funkcionalistické město obklopené zelení nabízí příjemnou změnu od velkých metropolí.'},
  {slug:'bratislava',name:'Bratislava',where:'v Bratislavě',country:'SK',
    teaser:'Divadelní večery, koncerty a procházky podél Dunaje.',
    introduction:'Vyrazte za představením Slovenského národního divadla, na koncert nebo na hokej. Bratislava láká na spojení kulturního večera s procházkou historickým centrem a podél Dunaje.'}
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
    /\b(workshop|vyroba|dilna|kurz|generalka|generalni zk|generalni zkouska|parking|parkovani|darkovy poukaz|darcekovy poukaz|voucher|soutez skupin)\b/.test(title))return '';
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
// Ticket.cz normalizes an absent booking-end time to noon. Treat that
// ambiguous value as date-only; do not claim a precise end without evidence.
export function cityBookingDeadline(row){
  if(row.partner!=='smsticket')return Infinity;
  const raw=String(row.bookingEndsAt||'').trim();
  const day=validCalendarDay(raw.slice(0,10));
  if(!day)return Infinity;
  if(raw===day||/^T12:00(?::00)?$/.test(raw.slice(10))){
    const next=new Date(Date.parse(day+'T00:00:00Z')+86400000).toISOString().slice(0,10);
    return Date.parse(localDateTime(next+'T00:00:00'));
  }
  const exact=localDateTime(raw);
  return exact?Date.parse(exact):Infinity;
}
// A rolling, local-calendar-day inspiration window, independent of the
// 180-day source inventory used to refresh previously published identities.
export const CITY_CURATED_DAYS=60;
const CITY_BUCKET_DAYS=10,CITY_MAX_PER_DAY=2,CITY_LIMIT=50;
const dayOffset=(date,today)=>(Date.parse(date+'T00:00:00Z')-Date.parse(today+'T00:00:00Z'))/86400000;
const chronological=(a,b)=>a.date.localeCompare(b.date)||a.time.localeCompare(b.time)||a.id.localeCompare(b.id);
export function curateCityItems(candidates,today,qualityFor=()=>0){
  const buckets=Array.from({length:CITY_CURATED_DAYS/CITY_BUCKET_DAYS},()=>[]);
  for(const x of candidates){
    const offset=dayOffset(x.date,today);
    if(Number.isInteger(offset)&&offset>=1&&offset<=CITY_CURATED_DAYS)buckets[Math.floor((offset-1)/CITY_BUCKET_DAYS)].push(x);
  }
  const eligibleInWindow=buckets.reduce((n,b)=>n+b.length,0);
  const selected=[],productions=new Set(),days=new Map(),counts={concert:0,stage:0,sport:0};
  const bucketCounts=buckets.map(()=>0);
  // One choice per nonempty 10-day band each round. Prefer unused days,
  // soft category balance, then useful original text and approved artwork.
  // Never fill the list with repeats just to reach 50.
  while(selected.length<CITY_LIMIT){
    let added=0;
    for(const [index,bucket] of buckets.entries()){
      if(selected.length>=CITY_LIMIT)break;
      const available=bucket.filter(x=>!productions.has(x.production)&&(days.get(x.date)||0)<CITY_MAX_PER_DAY);
      if(!available.length)continue;
      available.sort((a,b)=>(days.get(a.date)||0)-(days.get(b.date)||0)||
        counts[a.category]/TARGETS[a.category]-counts[b.category]/TARGETS[b.category]||
        qualityFor(b)-qualityFor(a)||chronological(a,b));
      const x=available[0];
      selected.push({...x,expiresAt:Math.min(x.expiresAt,Date.parse(localDateTime(x.date+'T00:00:00')))});
      productions.add(x.production);days.set(x.date,(days.get(x.date)||0)+1);counts[x.category]++;bucketCounts[index]++;added++;
    }
    if(!added)break;
  }
  selected.sort(chronological);
  return {selected,eligibleInWindow,curation:{horizonDays:CITY_CURATED_DAYS,buckets:bucketCounts,distinctDates:days.size,
    maxPerDay:Math.max(0,...days.values()),distinctProductions:productions.size,withUsefulTextAndArtwork:selected.filter(x=>qualityFor(x)===3).length}};
}

export function selectCityCatalog(feeds,{now=new Date(),includeInventory=false}={}){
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
    const bookingDeadline=cityBookingDeadline(row);
    // A nightly sold-out date keeps its address and can return; it is only not picked below.
    const stock=eventInventoryState({...row,seats:undefined},+now);
    if(bookingDeadline<=+now||['sold_out','unavailable'].includes(stock.status)){reject(city,row.partner,'confirmedSaleUnavailable');continue;}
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
      artwork:approvedArtwork(row.partner,row.image),...(row.partner==='smsticket'&&row.imageOriginal?{artworkLarge:row.imageOriginal}:{}),category,date,time:time||'',startDate,endDate,observedAt,expiresAt:Math.min(deadline,bookingDeadline,Date.parse(observedAt)+86400000),
      tickets:row.tickets||row.url,price:range?{minimum:range.min,currency,observedAt,checkedAt:pragueEventDate(new Date(observedAt))}:null,
      ...(eventStock(row,now)?{stock:eventStock(row,now)}:{}),
      exact:country+'|'+exact,production:fold(title)});
  }
  const groups=new Map();
  for(const x of inventory){if(!groups.has(x.exact))groups.set(x.exact,[]);groups.get(x.exact).push(x);}
  // Hold all possible duplicate occurrences, not only the secondary seller.
  // This is a conservative review signal, not proof of equivalent inventory.
  const possibleDuplicates=inventory.filter(x=>groups.get(x.exact).length>1);
  const unique=inventory.filter(x=>groups.get(x.exact).length===1);
  const sourceRows=new Map(rows.map(row=>[row.id,row]));
  const quality=new Map(),qualityDom=new JSDOM('<!doctype html>');
  const qualityFor=x=>{
    if(!quality.has(x.id)){
      const content=extractPartnerContent(sourceRows.get(x.id),qualityDom.window.document);
      quality.set(x.id,(sufficientPartnerContent(content,x.title)?2:0)+(content.image?1:0));
    }
    return quality.get(x.id);
  };
  try{return CITIES.map(city=>{
    const candidates=unique.filter(x=>x.city===city.slug).sort(chronological);
    const today=pragueEventDate(now),future=candidates.filter(x=>x.date>today);
    const onSale=future.filter(x=>eventInventoryState(sourceRows.get(x.id),+now).status!=='sold_out');
    const {selected,eligibleInWindow,curation}=curateCityItems(onSale,today,qualityFor);
    const sources=Object.fromEntries(PROVIDERS.map(p=>[p,observation(feeds[p],p,city.country,now,city.slug)]));
    return {...city,sources,ticketmasterCoverage:feeds.ticketmaster?.coverage?.[city.slug]||null,byProvider:Object.fromEntries(PROVIDERS.map(p=>[p,selected.filter(x=>x.provider===p).length])),eligible:candidates.length,eligibleFromTomorrow:future.length,eligibleInWindow,curation,eligibleByProvider:Object.fromEntries(PROVIDERS.map(p=>[p,candidates.filter(x=>x.provider===p).length])),eligibleByProviderCategory:Object.fromEntries(PROVIDERS.map(p=>[p,Object.fromEntries(Object.keys(TARGETS).map(k=>[k,candidates.filter(x=>x.provider===p&&x.category===k).length]))])),rejectedByProvider:rejected[city.slug]||{},duplicateHolds:possibleDuplicates.filter(x=>x.city===city.slug).length,
      counts:Object.fromEntries(Object.keys(TARGETS).map(k=>[k,selected.filter(x=>x.category===k).length])),items:selected,...(includeInventory?{inventory:candidates}:{})};
  });}finally{qualityDom.window.close();}
}
const detailHref=x=>ROOT+'detail/'+x.slug+'/';
const cityHref=x=>ROOT+x.slug+'/';
export function cityNavigation(cities,{publicRoutes=false}={}){
  return CITY_VISUAL_CSS+'<section class="event-detail-links" data-city-catalogue aria-labelledby="city-catalogue-title"><h2 id="city-catalogue-title">Kam vyrazíte za zážitky?</h2><p>Objevte koncerty, divadlo a sport ve svém oblíbeném městě.</p><div class="detail-related-grid city-card-grid">'+cities.map(c=>{
    const href=publicRoutes?'/akce/'+c.slug+'/':cityHref(c);
    return '<article class="detail-related-card city-card">'+cityPhotoMarkup(c.slug,{href,cityName:c.name})+'<div class="city-card-copy"><h3><a class="city-name-link" href="'+e(href)+'">'+e(c.name)+'</a></h3><p class="city-teaser">'+e(c.teaser)+'</p><p>'+c.items.length+' vybraných termínů</p><a class="detail-text-link city-action" href="'+href+'" aria-label="Prohlédnout akce '+e(c.where)+'">Prohlédnout akce <span aria-hidden="true">→</span></a></div></article>';
  }).join('')+'</div></section>';
}
// Native radio controls work without a JS click handler via the CSS :has
// rules. This enhancement also keeps hidden state, live counts and expiry
// in sync, and covers browsers without :has support.
function installCityFilters(document){
  const root=document.querySelector('[data-city-events]');
  if(!root)return;
  const filters=root.querySelector('[data-city-filters]');
  if(!filters)return;
  const controls=[...filters.querySelectorAll('input[type="radio"][data-city-filter]')];
  const refresh=()=>{
    const current=controls.find(control=>control.checked)?.value||'all';
    const cards=[...root.querySelectorAll('[data-city-category]')];
    let shown=0;
    for(const card of cards){
      const visible=current==='all'||card.dataset.cityCategory===current;
      card.hidden=!visible;
      // Do not rely on the UA hidden rule when shared card CSS sets display.
      if(visible)card.style.removeProperty('display');
      else card.style.setProperty('display','none');
      if(visible)shown++;
    }
    for(const control of controls){
      const count=control.value==='all'?cards.length:cards.filter(card=>card.dataset.cityCategory===control.value).length;
      const label=filters.querySelector('[data-city-filter-count="'+control.value+'"]');
      if(label)label.textContent=' ('+count+')';
    }
    root.querySelector('[data-city-count]').textContent=(root.dataset.cityCountLabel||'Zobrazené termíny: ')+shown;
    const empty=root.querySelector('[data-city-empty]');
    empty.hidden=shown!==0||Boolean(root.querySelector('[data-landing-empty]'));
    empty.style.display=empty.hidden?'none':'';
  };
  filters.addEventListener('change',refresh);
  const observer=new document.defaultView.MutationObserver(refresh);
  const grid=root.querySelector('[data-landing-grid]');
  if(grid)observer.observe(grid,{childList:true});
  // The expiry helper replaces the grid when the last term disappears.
  observer.observe(root,{childList:true});
  document.defaultView.addEventListener('pageshow',refresh);
  refresh();
}

function shellPage(shell,title,body,metadata=null){
  if(!shell.includes(HEAD_TOKEN)||!shell.includes(BODY_TOKEN))throw Error('Missing city shell');
  const css='<style>.city-filters{display:flex;flex-wrap:wrap;gap:.5rem;margin-block:1rem;padding:0;border:0;min-inline-size:0}.city-filters legend{margin-bottom:.5rem;font:inherit}.city-filter-option{position:relative;display:inline-flex}.city-filters input{position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}.city-filters label{display:inline-flex;align-items:center;font:inherit;color:inherit;background:transparent;border:1px solid currentColor;border-radius:999px;padding:.55rem .9rem;cursor:pointer;min-height:44px;box-sizing:border-box}.city-filters input:checked+label{background:#08758a;color:#fff;border-color:#08758a}.city-filters input:focus-visible+label{outline:2px solid currentColor;outline-offset:3px}[data-city-category][hidden],[data-city-empty][hidden]{display:none}[data-city-events]:has(input[data-city-filter][value="concert"]:checked) [data-city-category]:not([data-city-category="concert"]),[data-city-events]:has(input[data-city-filter][value="stage"]:checked) [data-city-category]:not([data-city-category="stage"]),[data-city-events]:has(input[data-city-filter][value="sport"]:checked) [data-city-category]:not([data-city-category="sport"]){display:none}</style>';

  return shell.replace('data-page="event-detail"','data-page="event-landing"').replace(HEAD_TOKEN,()=>'<title>'+e(title)+(metadata?' | AJSEE':' | AJSEE – test')+'</title>'+(metadata?'<meta name="description" content="'+e(metadata.description)+'"><link rel="canonical" href="'+e(metadata.canonical)+'"><meta property="og:type" content="website"><meta property="og:locale" content="cs_CZ"><meta property="og:title" content="'+e(title)+' | AJSEE"><meta property="og:description" content="'+e(metadata.description)+'"><meta property="og:url" content="'+e(metadata.canonical)+'">':'<meta name="robots" content="noindex, nofollow">')+css+CITY_VISUAL_CSS).replace(BODY_TOKEN,()=>body);
}
export function renderCityPage(shell,city,{publicRoutes=false,approvedDetails=new Map(),additionalDetails=[]}={}){
  const sellers={smsticket:'Ticket.cz',colosseumticket:'Colosseum Ticket',ticketmaster:'Ticketmaster'};
  const metadata=publicRoutes?{canonical:ORIGIN+'/akce/'+city.slug+'/',description:'Koncerty, festivaly, divadlo a sport '+city.where+'. Prohlédněte si nadcházející termíny a možnosti nákupu vstupenek na AJSEE.'}:null;
  const search='/events?'+new URLSearchParams({city:city.name,cityCc:city.country});
  const cards=city.items.map(x=>{
    const price=x.price?'Od '+new Intl.NumberFormat('cs-CZ',{style:'currency',currency:x.price.currency,maximumFractionDigits:2}).format(x.price.minimum):'Cena u prodejce';
    const approved=publicRoutes?approvedDetails.get(x.id):null;
    const href=publicRoutes?(approved||x.tickets):detailHref(x);
    const direct=publicRoutes&&!approved;
    const title=direct?e(x.title):'<a href="'+e(href)+'">'+e(x.title)+'</a>';
    const attrs=direct?' target="_blank" rel="'+e(partnerTicketLinkRel(href,x.provider))+'" data-placement="event_landing" data-partner="'+e(x.provider)+'" data-event-id="'+e(x.id)+'" data-event-title="'+e(x.title)+'" data-event-city="'+e(x.actualCity)+'"':'';
    const action=direct?'Vstupenky · '+sellers[x.provider]:'Detail události';
    return '<article class="detail-related-card city-event-card" id="city-event-'+e(x.slug)+'" data-city-category="'+x.category+'" data-landing-expires="'+x.expiresAt+'">'+eventThumbnail(x)+'<div class="city-event-card-copy"><p>'+e(LABELS[x.category])+'</p><h3>'+title+'</h3><p><time datetime="'+e(x.startDate)+'">'+e(dateText(x.startDate,'cs')+(x.endDate?' – '+dateText(x.endDate,'cs'):'')+(x.time?' · '+x.time:''))+'</time><br>'+e(x.venue)+'</p><p>'+e(price)+'</p><a class="detail-text-link" href="'+e(href)+'"'+attrs+' aria-label="'+e(action+' · '+x.title)+'">'+e(action)+'</a></div></article>';
  }).join('');
  // Native disclosure: links are present in initial HTML and accessible
  // without scripts. No duplicate of the selected cards or fake translations.
  const extra=publicRoutes&&additionalDetails.length?'<details class="city-additional-events" data-city-additional-events><summary>Zobrazit další termíny ('+additionalDetails.length+')</summary><p>Další nadcházející události mimo hlavní výběr.</p><ul>'+additionalDetails.map(record=>{
    const b=record.baseline;
    return '<li><a href="/udalosti/'+e(record.slug)+'/">'+e(b.title)+'</a><span><time datetime="'+e(b.startDate)+'">'+e(dateText(b.startDate,'cs')+(b.endDate?' – '+dateText(b.endDate,'cs'):'')+(b.time?' · '+b.time:''))+'</time> · '+e(b.venue)+'</span></li>';
  }).join('')+'</ul></details><style>.city-additional-events{margin:24px 0;padding:16px;border:1px solid currentColor;border-radius:12px;min-width:0}.city-additional-events summary{cursor:pointer;font-weight:600;line-height:1.5;padding:4px 0}.city-additional-events summary:focus-visible,.city-additional-events a:focus-visible{outline:2px solid currentColor;outline-offset:3px}.city-additional-events ul{list-style:none;padding:0;margin:12px 0 0}.city-additional-events li{display:flex;flex-direction:column;gap:4px;padding:12px 0;overflow-wrap:anywhere}.city-additional-events li+li{border-top:1px solid currentColor}.city-additional-events a{color:inherit;text-decoration:underline;text-underline-offset:3px}.city-additional-events li span{font-size:.875rem;line-height:1.5}</style>':'';
  const buttons=[['all','Vše'],...Object.entries(LABELS)].map(([key,label])=>{
    const id='city-filter-'+key;
    const count=key==='all'?city.items.length:city.counts[key];
    return '<span class="city-filter-option"><input type="radio" name="city-category" id="'+id+'" data-city-filter value="'+key+'"'+(key==='all'?' checked':'')+'><label for="'+id+'">'+e(label)+'<span data-city-filter-count="'+key+'"> ('+count+')</span></label></span>';
  }).join('');

  return shellPage(shell,publicRoutes?'Akce '+city.where+' – koncerty, divadlo a sport':'Co zažít '+city.where,'<a class="skip-link" href="#main">Přeskočit na obsah</a><main id="main" class="detail-main" tabindex="-1"><div class="detail-container"><div data-city-overview-bar>'+cityOverviewBackLink({preview:!publicRoutes})+'</div><header class="detail-heading"><h1 class="detail-title">Co zažít '+e(city.where)+'</h1><p class="detail-lead" data-city-introduction>'+e(city.introduction)+'</p></header>'+cityPhotoMarkup(city.slug,{hero:true})+(publicRoutes?'':'<p>Testovací výběr – neindexovat.</p>')+'<section data-city-events data-landing-upcoming aria-label="Výběr událostí od zítřka"><fieldset class="city-filters" data-city-filters><legend>Kategorie událostí</legend>'+buttons+'</fieldset><p data-city-count role="status">Zobrazené termíny: '+city.items.length+'</p><div class="detail-related-grid" data-landing-grid>'+cards+'</div><p data-city-empty role="status" '+(city.items.length?'hidden':'')+'>V tomto výběru od zítřka nejsou žádné termíny.</p>'+(publicRoutes?'<p class="detail-affiliate-note">Při nákupu přes partnerský odkaz může AJSEE získat provizi.</p>':'')+extra+'<p class="city-all-events"><a data-landing-catalogue href="'+e(search)+'">Zobrazit kompletní nabídku '+e(city.where)+'</a></p></section><script>('+installLandingExpiry.toString()+')(document);('+installCityFilters.toString()+')(document);('+installCityReturn.toString()+')(document);('+installCityOverviewBack.toString()+')(document);('+installThumbnailFallback.toString()+')(document);</script></div></main>',metadata);
}
export function renderCityDetail(shell,x,city,now,material=null){
  if(material){
    const seed=partnerPreviewSeed(x,material),dom=new JSDOM(renderEventPage(shell,seed,null,{lang:'cs',now,catalog:true,citySlug:city.slug,cityPreview:true}));
    try{
      const doc=dom.window.document;
      doc.querySelectorAll('meta[name=robots],link[rel=canonical],link[hreflang],meta[property="og:url"],script[type="application/ld+json"]').forEach(n=>n.remove());
      const robots=doc.createElement('meta');robots.name='robots';robots.content='noindex, nofollow';doc.head.append(robots);
      const section=doc.createElement('section');section.className='detail-container';const note=doc.createElement('p');note.textContent=material.eligible?'Testovací náhled skutečného partnerského obsahu – bez veřejné indexace.':'Testovací náhled – nedostatečný popis pro samostatnou indexaci.';
      section.append(note);doc.querySelector('main').prepend(section);
      return dom.serialize();
    }finally{dom.window.close();}
  }
  const seed={id:x.id,slug:cityDetailSlug(x.id),featured:true,title:x.title,category:x.category,startDate:x.startDate,...(x.endDate?{endDate:x.endDate}:{}),partner:x.provider,tickets:x.tickets,
    venue:{name:x.venue,city:x.actualCity,country:x.country,street:x.street},image:{url:ORIGIN+'/images/fallbacks/concert0.jpg',alt:''},
    descriptions:{cs:x.title+' · '+x.venue+' · '+dateText(x.startDate,'cs')+'.'},status:'scheduled',lastVerifiedAt:x.observedAt,price:x.price};
  const dom=new JSDOM(renderCatalogPreview(shell,seed,[],now));
  try{
    const doc=dom.window.document;
    const back=doc.querySelector('main > section a');if(back)back.remove();
    doc.querySelector('.detail-heading').insertAdjacentHTML('beforebegin',cityBackLink(city.slug,{preview:true}));
    doc.head.insertAdjacentHTML('beforeend',CITY_DETAIL_CSS);
    doc.body.insertAdjacentHTML('beforeend','<script>('+installCityBack.toString()+')(document);</script>');
    return dom.serialize();
  }finally{dom.window.close();}
}
export async function buildCityCatalogPreview({rehearse=null}={}){
  const publication=JSON.parse(await readFile('content/city-catalog-publication.json','utf8'));
  if(publication.enabled)return; // public integration owns the routes and fetch budget
  const now=new Date(),shell=await readFile('dist/event-detail-assets/cs.txt','utf8');
  const feeds=Object.fromEntries(await Promise.all(LOCAL_PROVIDERS.map(async p=>[p,JSON.parse(await readFile('public/data/'+p+'-events.json','utf8'))])));
  feeds.ticketmaster=await collectCityTicketmaster(CITIES,{now});
  // Rehearse on a private copy before adding any review-only navigation to dist.
  const cities=selectCityCatalog(feeds,{now});
  const policy=JSON.parse(await readFile('content/city-partner-content-policy.json','utf8'));
  const material=planPartnerContent(cities,feeds,policy,now);
  console.log('[city real content] '+JSON.stringify({...material.stats,publicationApproved:false,heldReasons:material.held.reduce((counts,x)=>(counts[x.reason]=(counts[x.reason]||0)+1,counts),{})}));
  if(rehearse)await rehearse(feeds,{now,material});
  const review=reviewCityDetails(cities);
  console.log('[city detail review] '+JSON.stringify({count:review.length,approved:0,byProvider:Object.fromEntries(PROVIDERS.map(p=>[p,review.filter(x=>x.provider===p).length])),byCity:Object.fromEntries(CITIES.map(c=>[c.slug,review.filter(x=>x.baseline.citySlug===c.slug).length]))}));
  await mkdir('dist'+ROOT,{recursive:true});
  await writeFile('dist'+ROOT+'content-review.json',JSON.stringify({version:1,generatedAt:now.toISOString(),publicationApproved:false,stats:material.stats,held:material.held,entries:review.map(x=>({id:x.id,provider:x.provider,path:detailHref(cities.flatMap(c=>c.items).find(i=>i.id===x.id)),eligible:material.byId.get(x.id)?.eligible===true,hasDescription:!!material.byId.get(x.id)?.partnerContent.description,hasArtwork:!!material.byId.get(x.id)?.partnerContent.image}))},null,2));
  await writeFile('dist'+ROOT+'detail-review.json',JSON.stringify({version:2,generatedAt:now.toISOString(),publicationApproved:false,entries:review},null,2));
  const write=async(path,html)=>{await mkdir('dist'+path,{recursive:true});await writeFile('dist'+path+'index.html',html);};
  await write(ROOT,shellPage(shell,'Kam vyrazíte za zážitky','<a class="skip-link" href="#main">Přeskočit na obsah</a><main id="main" class="detail-main" tabindex="-1"><div class="detail-container"><h1 class="detail-title">Akce podle města</h1><p>Testovací katalog – bez veřejné indexace.</p>'+cityNavigation(cities)+'</div></main>'));
  for(const city of cities){
    await write(cityHref(city),renderCityPage(shell,city));
    for(const item of city.items)await write(detailHref(item),renderCityDetail(shell,item,city,now,material.byId.get(item.id)));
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
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url&&process.env.CONTEXT==='deploy-preview')await buildCityCatalogPreview();
