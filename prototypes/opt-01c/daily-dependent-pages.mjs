import {runSteps,runStepsSync} from './ordered-work.mjs';
import {JSDOM} from 'jsdom';
import {createDetachedSeoParser} from './detached-seo-document.mjs';
import {isDeepStrictEqual} from 'node:util';
import {fingerprintDocument} from '../../scripts/build-indexnow.mjs';
import {CITIES} from '../../scripts/build-city-catalog-preview.mjs';
import {prepareCityPublication} from '../../scripts/build-city-publication.mjs';
import {catalogApprovalMap,catalogCurrent} from '../../shared/event-details/catalog-publication.js';
import {catalogSeoCluster} from '../../shared/translations/catalog-seo.js';
import {readCityTitleBundle} from '../../shared/translations/city-title-bundle.js';
import {CITY_LANGS,cityLocalePath,cityEventsPath} from '../../scripts/city-locale-copy.mjs';
import {localizeCityPage,localizeCityPageDom} from '../../scripts/build-localized-city-pages.mjs';
import {insertHomeCityNavigation} from '../../scripts/city-home-navigation.mjs';
import {projectLocalizedCityLinks,projectLocalizedCityDocument} from '../../scripts/project-localized-city-links.mjs';
import {finalizeSeoHtml,finalizeSeoDocument} from '../../scripts/finalize-seo.mjs';
import {installCityOverviewLanguage} from '../../shared/city-overview-i18n.js';
import {renderHomeFeaturedMarkup} from '../../src/home-featured.js';
import {ORIGIN,freshTimestamp} from '../../shared/event-details/state.js';

const home=lang=>ORIGIN+(lang==='cs'?'/':'/'+lang+'/');
const events=lang=>ORIGIN+cityEventsPath(lang);
const guide=(slug,lang)=>ORIGIN+cityLocalePath(slug,lang);
export const dependentRoutes=Object.freeze(CITY_LANGS.flatMap(lang=>[
 {url:home(lang),lang,kind:'home'},
 {url:events(lang),lang,kind:'events'},
 ...CITIES.map(city=>({url:guide(city.slug,lang),lang,kind:'guide',city:city.slug}))
]));
const exact=(obj,urls)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&isDeepStrictEqual(Object.keys(obj).sort(),[...urls].sort());
const routeUrls=dependentRoutes.map(r=>r.url);
const detailRoute=/^\/(?:(en|de|sk|pl|hu)\/)?udalosti\/(akce-[a-f0-9]{24})\/$/;
const alternates=doc=>[...doc.querySelectorAll('head link[rel=alternate][hreflang]')].map(a=>[a.hreflang,a.href]).sort((a,b)=>a[0].localeCompare(b[0]));
const keys=doc=>[...doc.querySelectorAll('head link[rel=canonical]')];
function checkDocument(doc,r){
 if(doc.documentElement.lang!==r.lang||keys(doc).length!==1||keys(doc)[0].getAttribute('href')!==r.url||
  [...doc.querySelectorAll('meta[name=robots]')].some(n=>/\bnoindex\b/i.test(n.content))||doc.querySelectorAll('main').length!==1)
  throw Error('Dependent page identity mismatch: '+r.url);
 const cluster=r.kind==='guide'?l=>guide(r.city,l):r.kind==='home'?home:events;
 const expected=[...CITY_LANGS,'x-default'].map(l=>[l,cluster(l==='x-default'?'cs':l)]).sort((a,b)=>a[0].localeCompare(b[0]));
 if(!isDeepStrictEqual(alternates(doc),expected))throw Error('Dependent page alternate mismatch: '+r.url);
}
export function dependentScope(previous){
 const pages=JSON.parse(previous['indexnow-manifest.json']).pages;
 const hasGuides=dependentRoutes.some(r=>r.kind==='guide'&&Object.hasOwn(pages,r.url));
 // Legacy occurrence-only fixtures may omit guides. A real catalogue baseline
 // may never silently downgrade to partial coverage.
 if(!hasGuides){if(previous['dependent-pages.json']!==undefined)throw Error('Missing published dependent routes');return [];}
 if(routeUrls.some(url=>!Object.hasOwn(pages,url)))throw Error('Incomplete dependent baseline coverage');
 return dependentRoutes;
}
export function* verifyDependentSteps({previous,html,eligible}){
 const scope=dependentScope(previous);
 if(!scope.length){if(html!==undefined)throw Error('Dependent pages require complete baseline');return {};}
 if(!exact(html,routeUrls))throw Error('Incomplete dependent HTML coverage');
 const result={},parser=createDetachedSeoParser();
 try{for(const r of scope){
  if(typeof html[r.url]!=='string'||!eligible.has(r.url))throw Error('Missing dependent canonical: '+r.url);
  parser.withDocument(html[r.url],r.url,d=>{
   checkDocument(d,r);
   if(r.kind==='guide'){
    if(d.querySelectorAll('[data-city-events]').length!==1)throw Error('Missing guide events '+r.url);
    for(const a of d.querySelectorAll('main a[href]')){
     const u=new URL(a.getAttribute('href'),r.url);
     if(u.origin===ORIGIN&&detailRoute.test(u.pathname)&&(!eligible.has(u.href)||u.search||u.hash))throw Error('Guide detail not indexable: '+u.href);
    }
   }else{
    if(d.querySelectorAll('[data-city-catalogue]').length!==1||d.querySelectorAll('#eventsList').length!==1)throw Error('Missing dependent overview: '+r.url);
    for(const a of d.querySelectorAll('#eventsList a[href]')){
     const u=new URL(a.getAttribute('href'),r.url);
     if(u.origin===ORIGIN&&/\/udalosti\//.test(u.pathname)&&!eligible.has(u.href))throw Error('Homepage detail requires verified route: '+u.href);
    }
   }
   result[r.url]=fingerprintDocument(d,r.url,{withoutClone:true});
  });
  yield "dependent-seo";
 }
 return result;
 }finally{parser.close();}
}
const one=(doc,selector)=>{const nodes=doc.querySelectorAll(selector);if(nodes.length!==1)throw Error('Invalid dependent anchor: '+selector);return nodes[0];};
const countSelector='.city-card-copy > p:not(.city-teaser)';
function updateOverview(d,r,counts,cityPlan){
 const cards=[...one(d,'[data-city-catalogue]').querySelectorAll('.city-card')];
 if(cards.length!==CITIES.length)throw Error('Dependent city coverage');
 for(const [i,card] of cards.entries()){
  const path=cityLocalePath(cityPlan.cities[i].slug,r.lang);
  for(const s of ['.city-name-link','.city-photo-link','.city-action'])if(one(card,s).getAttribute('href')!==path)throw Error('Dependent city identity mismatch');
  one(card,countSelector).textContent=counts[r.lang][i];
 }
}
function updateTips(d,r,snapshot,translations,now){
 const list=one(d,'#eventsList');
 const isHome=r.kind==='home';
 const {markup,events:recommended}=renderHomeFeaturedMarkup(snapshot,r.lang,{now,translate:(key,fallback)=>translations[r.lang][key]||fallback,withDetailLinks:isHome,withEditorialReasons:isHome,withHooks:isHome});
 if(recommended.length!==6)throw Error('Incomplete homepage recommendations');
 if(isHome)list.innerHTML=markup;
 else{
  const staticList=one(list,'[data-events-static] .events-list');
  staticList.innerHTML=markup;
  staticList.querySelectorAll('button.event-image-action').forEach(node=>node.remove());
  staticList.querySelectorAll('button.event-title-action').forEach(button=>{
   const span=d.createElement('span');span.className=button.className.replace('js-event-detail','');span.innerHTML=button.innerHTML;button.replaceWith(span);
  });
 }
 one(d,isHome?'#home-featured-data':'#events-static-data').textContent=JSON.stringify(snapshot).replace(/</g,'\\u003c');
}
function overviewDictionary(doc){
 const section=one(doc,'[data-city-catalogue]');
 return {title:one(section,'h2').textContent,lead:one(section,':scope > p').textContent,cards:[...section.querySelectorAll('.city-card')].map(card=>{
  const name=one(card,'.city-name-link'),action=one(card,'.city-action'),photo=one(card,'.city-photo-link'),caption=one(card,'figcaption');
  return {name:name.textContent,teaser:one(card,'.city-teaser').textContent,count:one(card,countSelector).textContent,
   action:action.firstChild.textContent,actionLabel:action.getAttribute('aria-label'),photoLabel:photo.getAttribute('aria-label'),alt:one(photo,'img').alt,
   creditPrefix:caption.firstChild.textContent,creditSuffix:caption.lastChild.textContent,href:name.getAttribute('href')};
 })};
}
// Offline render adapter: inputs must be acquired once and independently
// reconstructed from the same verified release and sources at the evidence gate.
// Copy only the dynamic main of a real city renderer; preserve the verified
// final document head, footer and other editorial sections.
export function* renderDependentSteps({previous,baseHtml,cityPlan,cityShells,homeSnapshot,translations,clusters,snapshot,now,titleSources=new Map(),reuseCityDom=true}){
 if(dependentScope(previous).length!==routeUrls.length||!exact(baseHtml,routeUrls)||
 !cityPlan?.enabled||!Array.isArray(cityPlan.cities)||!isDeepStrictEqual(cityPlan.cities.map(c=>c.slug),CITIES.map(c=>c.slug))||
 !(clusters instanceof Map)||!(cityShells instanceof Map)||!(titleSources instanceof Map)||!Number.isFinite(+now))throw Error('Missing trusted dependent rendering inputs');
 if(homeSnapshot?.version!==1||!Array.isArray(homeSnapshot.events)||homeSnapshot.events.length<6||
  !freshTimestamp(homeSnapshot.generatedAt,now,2*3600000)||!['smsticket','colosseumticket','ticketmaster-CZ','ticketmaster-SK','ticketmaster-AT'].every(p=>homeSnapshot.sources?.[p]?.state==='ok')||
  !CITY_LANGS.every(l=>translations?.[l]&&typeof translations[l]==='object'))throw Error('Incomplete homepage snapshot');
 if(previous['dependent-pages.json']!==undefined){const stored=JSON.parse(previous['dependent-pages.json']);if(stored.version!==1||!isDeepStrictEqual(stored.html,baseHtml))throw Error('Dependent baseline asset mismatch');}
 const prior=JSON.parse(previous['indexnow-manifest.json']).pages;
 const eligible=new Set([...Object.keys(prior).filter(u=>!detailRoute.test(new URL(u).pathname)),...([...clusters.values()].flatMap(c=>c.sitemapCandidates.map(v=>v.loc)))]);
 // Preserve the published asset order. Only six home DOMs are needed
 // to generate the shared dictionary; close them before opening events/guides.
 const counts={},rendered=Object.fromEntries(dependentRoutes.map(r=>[r.url,undefined])),homes=new Map();
 function openVerified(r){
  const dom=new JSDOM(baseHtml[r.url],{url:r.url});
  try{if(fingerprintDocument(dom.window.document,r.url,{withoutClone:reuseCityDom})!==prior[r.url])throw Error('Dependent baseline fingerprint mismatch: '+r.url);checkDocument(dom.window.document,r);return dom;}catch(e){dom.window.close();throw e;}
 }
 try{
  for(const l of CITY_LANGS){
   const temp=new JSDOM('<html lang="'+l+'"><body><main><section class="home-partners--tickets"></section></main></body></html>');
   try{insertHomeCityNavigation(temp.window.document,cityPlan.cities,l);counts[l]=[...temp.window.document.querySelectorAll('[data-city-catalogue] .city-card '+countSelector)].map(n=>n.textContent);}
   finally{temp.window.close();}
   yield "overview-counts";
  }
  for(const r of dependentRoutes.filter(r=>r.kind==='home')){
   const dom=openVerified(r);homes.set(r.url,dom);
   const d=dom.window.document;updateOverview(d,r,counts,cityPlan);updateTips(d,r,homeSnapshot,translations,now);
   yield "home-render";
  }
  const dictionary=Object.fromEntries(CITY_LANGS.map(l=>[l,overviewDictionary(homes.get(home(l)).window.document)]));
  const script='('+installCityOverviewLanguage.toString()+')(document,'+JSON.stringify(dictionary).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029')+');';
  for(const r of dependentRoutes.filter(r=>r.kind==='home')){
   const dom=homes.get(r.url),doc=dom.window.document;
   one(doc,'script[data-city-overview-i18n]').textContent=script;
   rendered[r.url]=dom.serialize();dom.window.close();homes.delete(r.url);
   yield "home-finalize";
  }
  for(const r of dependentRoutes.filter(r=>r.kind!=='home')){
   const dom=openVerified(r),d=dom.window.document;
   try{
    if(r.kind==='events'){
     updateOverview(d,r,counts,cityPlan);updateTips(d,r,homeSnapshot,translations,now);
     one(d,'script[data-city-overview-i18n]').textContent=script;
    }else{
     const city=cityPlan.cities.find(c=>c.slug===r.city);
     const expected=new Set((snapshot?.records||[]).filter(record=>record.state==='current'&&record.baseline.citySlug===city.slug).map(record=>record.slug));
     const options={lang:r.lang,approvedDetails:cityPlan.approvedDetails,additionalDetails:cityPlan.additionalDetails?.get(city.slug)||[],detailTranslations:titleSources.size>0,titleSources};
     if(reuseCityDom){
      const next=localizeCityPageDom(cityShells.get(r.lang),city,options);
      try{
       const doc=next.window.document;
       if(!finalizeSeoDocument(doc))throw Error('Unfinalized city document');
       // Project under the same canonical base URL as the previous string adapter.
       next.reconfigure({url:r.url});
       projectLocalizedCityDocument({doc,city:city.slug,lang:r.lang,expected,clusters,urls:eligible});
       checkDocument(doc,r);
       one(d,'main').replaceWith(d.importNode(one(doc,'main'),true));
      }finally{next.window.close();}
     }else{
     const fresh=localizeCityPage(cityShells.get(r.lang),city,options);
     const projected=projectLocalizedCityLinks({html:finalizeSeoHtml(fresh),city:city.slug,lang:r.lang,expected,clusters,urls:eligible});
     const next=new JSDOM(projected.html,{url:r.url});
     try{
      checkDocument(next.window.document,r);
      one(d,'main').replaceWith(d.importNode(one(next.window.document,'main'),true));
     }finally{next.window.close();}
     }
    }
    rendered[r.url]=dom.serialize();
   }finally{dom.window.close();}
   yield "dependent-render";
  }
  yield* verifyDependentSteps({previous,html:rendered,eligible});
  return rendered;
 }finally{for(const dom of homes.values())dom.window.close();}
}

// Full-site pipeline binding. Derive canonical coverage from actual approved
// records and verified locale variants, never from candidate HTML or caller URL lists.
function* prepareDependentSteps({previous,planned,input,localization,now,reuseCityDom=true}){
 if(!dependentScope(previous).length)return undefined;
 const data=input.dependents;
 if(!data)throw Error('Missing full-site rendering sources');
 const cityPlan=prepareCityPublication(data.cityConfig,input.feeds,planned.manifest,planned.snapshot,now);
 if(!isDeepStrictEqual(cityPlan.cities.map(c=>[c.slug,c.items.map(x=>x.id)]),input.cities.map(c=>[c.slug,c.items.map(x=>x.id)])))throw Error('City planner selection mismatch');
 const approvals=catalogApprovalMap(planned.manifest),clusters=new Map();
 for(const record of planned.snapshot.records){
  if(!catalogCurrent(record,approvals.get(record.slug),now))continue;
  const variants=new Map(localization?.clusters.get(record.slug)?.variants??[]);
  variants.set('cs',variants.get('cs')??{});
  clusters.set(record.slug,{record,variants,...catalogSeoCluster(record.slug,variants)});
 }
 const prior=JSON.parse(previous['indexnow-manifest.json']).pages;
 if(!localization&&Object.keys(prior).some(u=>/^https:\/\/ajsee\.cz\/(en|de|sk|pl|hu)\/udalosti\/akce-/.test(u)))throw Error('Verified localization required for dependent rendering');
 let titleSources=new Map();
 if(localization){
  const bundle=JSON.parse(localization.protectedFiles['title-sources.json']);
  titleSources=readCityTitleBundle(bundle,{snapshot:planned.snapshot,deployId:bundle.deployId});
 }
 const baseHtml=previous['dependent-pages.json']===undefined?data.baseHtml:JSON.parse(previous['dependent-pages.json']).html;
 return yield* renderDependentSteps({previous,baseHtml,cityPlan,cityShells:data.cityShells,homeSnapshot:data.homeSnapshot,translations:data.translations,clusters,snapshot:planned.snapshot,now,titleSources,reuseCityDom});
}

export const verifyDependentPages=args=>runStepsSync(verifyDependentSteps(args));
export const verifyDependentPagesAsync=(args,onProgress)=>runSteps(verifyDependentSteps(args),onProgress);
export const renderDailyDependentPages=args=>runStepsSync(renderDependentSteps({...args,reuseCityDom:false}));
export const renderDailyDependentPagesAsync=(args,onProgress)=>runSteps(renderDependentSteps(args),onProgress);
export const prepareDailyDependentHtml=args=>runStepsSync(prepareDependentSteps({...args,reuseCityDom:false}));
export const prepareDailyDependentHtmlAsync=(args,onProgress)=>runSteps(prepareDependentSteps(args),onProgress);
