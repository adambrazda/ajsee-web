import { catalogPreviewBuild, fullSourcePreparationBuild, productionPreparationBuild } from '../shared/translations/catalog-preview-context.js';
import { installPreviewHeaderLanguages } from '../shared/translations/operator-detail-preview.js';
import { buildCityTitlePreview,loadCityTitleSources } from '../shared/translations/city-title-bundle.js';
import { buildFullSourcePreview } from './build-full-source-preview.mjs';
import { auditNormalizedDescriptions } from './normalize-translation-sources.mjs';
import { previewDescriptionPath,readPreviewDescriptions } from './ate-preview-source.mjs';
import { auditTranslationInventory } from './audit-translation-inventory.mjs';
import { planCityTranslationPilot } from '../shared/event-details/city-translation-plan.js';
// Real city publication pipeline; approval is independent of individual event details.
import { cityRefreshEvidence } from '../shared/city-refresh-evidence.js';
import { automaticCityEnabled } from '../shared/city-automatic-manifest.js';
import { planAutomaticCityPublication,CITY_BUILD_MIN_REMAINING_MS } from './plan-automatic-city-publication.mjs';
import { HISTORY_BASELINE } from '../shared/sitemap-history.js';
import { resolveCityRouteBaseline } from '../shared/city-release-safety.js';
import { readFile,mkdir,writeFile,access } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { CITIES,selectCityCatalog,cityNavigation,renderCityPage } from './build-city-catalog-preview.mjs';
import { collectCityTicketmaster } from './collect-city-ticketmaster.mjs';
import { isHomeFeaturedTicketUrl } from '../src/home-featured-selection.js';
import { catalogCurrent,catalogApprovalMap,validateCatalogApprovals } from '../shared/event-details/catalog-publication.js';
import { buildCityDetailRecords } from '../shared/event-details/city-detail-publication.js';
import { renderCatalogRecord } from '../shared/event-details/catalog-publication.js';
import { ORIGIN,detailPath,freshTimestamp } from '../shared/event-details/state.js';

import { writeLocalizedCityPages,verifyLocalizedCityPages } from './build-localized-city-pages.mjs';
import { writeHomeCityNavigation,verifyHomeCityPages } from './city-home-navigation.mjs';

const providers=['smsticket','colosseumticket','ticketmaster'];
const route=city=>'/akce/'+city.slug+'/';
const ttl=2*3600000;
const json=async path=>JSON.parse(await readFile(path,'utf8'));
export function validateCityPublication(config,now=new Date()){
  if(config?.version!==1||typeof config.enabled!=='boolean'||!config.providers||typeof config.providers!=='object'||Array.isArray(config.providers))throw Error('Invalid city publication configuration');
  const keys=Object.keys(config.providers);
  if(!config.enabled){if(keys.length)throw Error('Disabled city publication must have empty provider approval registry');return config;}
  if(keys.length!==providers.length||providers.some(p=>!keys.includes(p)))throw Error('All three provider factual listing permissions must be recorded before activation');
  for(const p of providers){
    const approval=config.providers[p];
    if(approval?.factualListingsConfirmed!==true||typeof approval.rightsRef!=='string'||!approval.rightsRef.trim()||
      !Number.isFinite(Date.parse(approval.approvedAt))||Date.parse(approval.approvedAt)>+now)throw Error('Unconfirmed city listing rights: '+p);
  }
  return config;
}
export function prepareCityPublication(config,feeds,detailManifest,snapshot,now=new Date()){
  validateCityPublication(config,now);
  if(!config.enabled)return {enabled:false,cities:[],approvedDetails:new Map()};
  validateCatalogApprovals(detailManifest);
  const cities=selectCityCatalog(feeds,{now,includeInventory:true});
  const approvedDetails=new Map(),approvals=catalogApprovalMap(detailManifest),records=new Map((snapshot?.records||[]).map(r=>[r.id,r]));
  for(const city of cities){
    // Do not publish a degraded replacement over the previous good production build.
    if(!city.inventory.length||providers.some(p=>!freshTimestamp(city.sources[p],now,ttl)))throw Error('City publication source unavailable or empty: '+city.slug);
    for(const x of city.items){
      if(!isHomeFeaturedTicketUrl({partner:x.provider,tickets:x.tickets,location:{country:x.country}},{allowSlovakColosseum:x.country==='SK'})||
        !Number.isSafeInteger(x.expiresAt)||x.expiresAt<=+now)throw Error('Unsafe or expired city listing');
      const record=records.get(x.id);
      if(!record)continue;
      const approval=approvals.get(record.slug),ev=record.event;
      if(catalogCurrent(record,approval,now)&&ev.title===x.title&&ev.startDate===x.startDate&&ev.venue.name===x.venue&&
        ev.venue.city===x.actualCity&&ev.venue.country===x.country&&ev.tickets===x.tickets)approvedDetails.set(x.id,detailPath(record.slug));
    }
  }
  const additionalDetails=groupAdditionalCityDetails(cities,approvedDetails,detailManifest,snapshot,now);
  return {enabled:true,cities,approvedDetails,additionalDetails};
}
// Keep every currently indexable occurrence discoverable in its own city.
// The selected cards already link to approved details; do not repeat them.
export function groupAdditionalCityDetails(cities,approvedDetails,manifest,snapshot,now){
  const groups=new Map(cities.map(c=>[c.slug,[]]));
  if(!manifest.enabled||manifest.version!==2)return groups;
  const approvals=catalogApprovalMap(manifest);
  for(const record of snapshot.records){
    if(!catalogCurrent(record,approvals.get(record.slug),now))continue;
    const group=groups.get(record.baseline.citySlug);
    if(!group)throw Error('Current detail has no city page: '+record.slug);
    if(approvedDetails.get(record.id)===detailPath(record.slug))continue;
    group.push(record);
  }
  for(const group of groups.values())group.sort((a,b)=>a.baseline.startDate.localeCompare(b.baseline.startDate)||a.baseline.title.localeCompare(b.baseline.title,'cs')||a.slug.localeCompare(b.slug));
  return groups;
}
export async function writeCityDetailPublication(dist,shell,manifest,snapshot,now,{detailTranslations=false}={}){
  validateCatalogApprovals(manifest);
  if(!manifest.enabled||manifest.version!==2)throw Error('City detail publication not enabled');
  const approvals=catalogApprovalMap(manifest);
  for(const record of snapshot.records){
    const approval=approvals.get(record.slug);
    const page=renderCatalogRecord(shell,record,approval,now);
    if(page.status===410)continue; // runtime handler supplies real HTTP 410, never a static 200 tombstone
    const dir=join(dist,'udalosti',record.slug);
    await mkdir(dir,{recursive:true});
    await writeFile(join(dir,'index.html'),detailTranslations&&page.indexable?installPreviewHeaderLanguages(page.html,record.event.partner,'cs',record.slug,{staticPreview:true}):page.html);
  }
}

export const CITY_TICKETMASTER_CACHE='node_modules/.cache/ajsee/city-ticketmaster.json';
export async function writeCityPublication(dist,shell,plan){
  if(!plan.enabled)return;
  for(const city of plan.cities){
    const path=join(dist,'akce',city.slug);
    await mkdir(path,{recursive:true});
    await writeFile(join(path,'index.html'),renderCityPage(shell,city,{publicRoutes:true,approvedDetails:plan.approvedDetails,additionalDetails:plan.additionalDetails?.get(city.slug)||[]}));
  }
  for(const file of ['events.html','events/index.html']){
    const path=join(dist,file),dom=new JSDOM(await readFile(path,'utf8'));
    try{
      const section=dom.window.document.querySelector('[data-event-landings]');
      if(!section)throw Error('Missing thematic navigation');
      section.insertAdjacentHTML('beforebegin',cityNavigation(plan.cities,{publicRoutes:true}));
      section.remove();
      await writeFile(path,dom.serialize());
    }finally{dom.window.close();}
  }
  await writeHomeCityNavigation(dist,plan.cities);
}
export async function verifyCityPublication(dist,config,{localized=false,detailTranslations=false,titleSources=new Map()}={}){
  validateCityPublication(config);
  const sitemap=new JSDOM(await readFile(join(dist,'sitemap.xml'),'utf8'),{contentType:'text/xml'});
  let locs;
  try{locs=new Set([...sitemap.window.document.getElementsByTagNameNS('*','loc')].map(n=>n.textContent.trim()));}
  finally{sitemap.window.close();}
  if(!locs.size)throw Error('Empty sitemap');
  if(config.enabled&&['koncerty-praha','divadlo-brno','sport-praha'].some(slug=>!locs.has(ORIGIN+'/akce/'+slug+'/')))throw Error('Existing thematic page missing from sitemap');
  for(const city of CITIES){
    const url=ORIGIN+route(city),file=join(dist,'akce',city.slug,'index.html');
    if(locs.has(url)!==config.enabled)throw Error('City sitemap permission mismatch: '+city.slug);
    if(!localized&&['en','sk','de','pl','hu'].some(lang=>locs.has(ORIGIN+'/'+lang+route(city))))throw Error('Unexpected city translation');
    if(!config.enabled){
      let exists=true;try{await access(file);}catch(error){if(error.code!=='ENOENT')throw error;exists=false;}
      if(exists)throw Error('Disabled public city route exists');
      continue;
    }
    const dom=new JSDOM(await readFile(file,'utf8'));
    try{
      const doc=dom.window.document;
      if(doc.querySelector('link[rel=canonical]')?.href!==url||doc.querySelector('meta[name=robots]')?.content.includes('noindex')||
        (!localized&&doc.querySelectorAll('link[hreflang]').length)||!doc.querySelector('meta[name=description]')?.content||
        !doc.querySelector('[data-city-introduction]')?.textContent.trim())throw Error('Invalid city SEO metadata');
      const back=doc.querySelector('[data-city-overview-back]');
      if(!back||back.getAttribute('href')!=='/events#city-catalogue-title'||doc.querySelectorAll('[data-city-overview-back]').length!==1)throw Error('Missing city overview return: '+city.slug);
      const cards=[...doc.querySelectorAll('[data-city-category]')];
      if(cards.length>50||(!cards.length&&!doc.querySelector('[data-city-empty]:not([hidden])')))throw Error('Invalid city catalogue count');
      if(doc.querySelector('[data-city-events] h2'))throw Error('Redundant city heading');
      for(const card of cards){
        const link=card.querySelector('.detail-text-link'),href=link?.getAttribute('href')||'';
        if(href.startsWith('/udalosti/')){
          if(!locs.has(ORIGIN+href))throw Error('City links to an unapproved detail');
        }else if(!link||!link.rel.split(/\s+/).includes('sponsored')||!isHomeFeaturedTicketUrl({
          partner:link.dataset.partner,tickets:href,location:{country:city.country}},{allowSlovakColosseum:city.country==='SK'}))throw Error('City contains invalid sales link');
      }
      if([...doc.querySelectorAll('a[href]')].some(a=>a.getAttribute('href').startsWith('/previews/')))throw Error('Public city links into preview');
    }finally{dom.window.close();}
  }
  for(const file of ['events.html','events/index.html']){
    const dom=new JSDOM(await readFile(join(dist,file),'utf8'));
    try{
      if(config.enabled&&dom.window.document.querySelector('[data-event-landings]'))throw Error('Legacy thematic navigation remains on events');
      for(const selector of ['.city-action','.city-photo-link','.city-name-link']){
        const links=[...dom.window.document.querySelectorAll('[data-city-catalogue] '+selector)].map(a=>a.getAttribute('href'));
        if(config.enabled?JSON.stringify(links)!==JSON.stringify(CITIES.map(route)):links.length!==0)throw Error('City navigation permission mismatch: '+selector);
      }
    }finally{dom.window.close();}
  }
  await verifyHomeCityPages(dist,config.enabled,{localized});
  const localizedPages=localized?await verifyLocalizedCityPages(dist,config.enabled,locs,{detailTranslations,titleSources}):0;
  return {enabled:config.enabled,indexedCities:config.enabled?CITIES.length:0,sitemapCount:locs.size,...(localized?{localizedPages}:{})};
}
// The same activation writer runs in the real hosted build and the private
// rehearsal. The caller supplies already acquired feeds; no additional fetches.
export async function writeAutomaticCityRelease({dist,shell,config,committed,policy,previous,feeds,now,env=process.env}){
  validateCityPublication(config,now);
  if(!config.enabled||!automaticCityEnabled(committed,policy,now))throw Error('All city activation gates must be enabled together');
  if(Object.values(config.providers).some(p=>/^(?:test|rehearsal)/i.test(p.rightsRef)))throw Error('Synthetic city listing rights are forbidden');
  const {history}=resolveCityRouteBaseline(previous,committed,env);
  if(!history)throw Error('Automatic city publication requires verified history');
  const markerPath=join(dist,'data/refresh-status.json'),marker=await json(markerPath);
  if(marker.deployId!==env.DEPLOY_ID)throw Error('City refresh marker deploy mismatch');
  const result=planAutomaticCityPublication(selectCityCatalog(feeds,{now,includeInventory:true}),feeds,policy,history,now,{publicationLeadMs:CITY_BUILD_MIN_REMAINING_MS});
  const plan=prepareCityPublication(config,feeds,result.manifest,result.snapshot,now);
  await writeCityDetailPublication(dist,shell,result.manifest,result.snapshot,now,{detailTranslations:catalogPreviewBuild(env)});
  await writeCityPublication(dist,shell,plan);
  await writeFile(join(dist,'event-detail-assets/catalog.json'),JSON.stringify(result.snapshot));
  await writeFile(markerPath,JSON.stringify({...marker,cityCatalog:cityRefreshEvidence(result.snapshot)})+'\n');
  return {...result,plan};
}

async function main(){
  const config=validateCityPublication(await json('content/city-catalog-publication.json'));
  if(process.argv.includes('--verify')){
    const snapshot=await json('dist/event-detail-assets/catalog.json');
    const marker=await json('dist/data/refresh-status.json');
    if(JSON.stringify(marker.cityCatalog)!==JSON.stringify(cityRefreshEvidence(snapshot)))throw Error('City refresh marker does not match the verified snapshot');
    const titleSources=catalogPreviewBuild()?await loadCityTitleSources({snapshot,deployId:process.env.DEPLOY_ID}):new Map();
    console.log('[city publication verified] '+JSON.stringify(await verifyCityPublication('dist',config,{localized:true,detailTranslations:catalogPreviewBuild(),titleSources})));
    return;
  }
  let detailManifest=validateCatalogApprovals(await json('content/catalog-publication.json'));
  const policy=await json('content/city-partner-content-policy.json');
  const automatic=automaticCityEnabled(detailManifest,policy);
  if(automatic&&!config.enabled)throw Error('Automatic details require city publication');
  if(config.enabled&&!automatic&&detailManifest.version===2)throw Error('City activation requires all three automatic gates');
  if(!config.enabled){if(detailManifest.enabled&&detailManifest.version===2)throw Error('City detail publication requires city publication');console.log('[city publication] disabled; no public city routes');return;}
  const now=new Date();
  const feeds=Object.fromEntries(await Promise.all(providers.slice(0,2).map(async p=>[p,await json('public/data/'+p+'-events.json')])));
  feeds.ticketmaster=await collectCityTicketmaster(CITIES,{now,allowProduction:true,extraPages:8});
  // Reused by the title lists later in this build, without another request.
  await mkdir('node_modules/.cache/ajsee',{recursive:true});
  await writeFile(CITY_TICKETMASTER_CACHE,JSON.stringify({observedAt:now.toISOString(),events:[...feeds.ticketmaster.events,...feeds.ticketmaster.more]}));
  console.log('[title lists] '+JSON.stringify({ticketmaster:feeds.ticketmaster.events.length,later:feeds.ticketmaster.more.length}));
  let fullSms=new Map();
  if(fullSourcePreparationBuild()){
    console.log('[ATE inventory audit] '+JSON.stringify(auditTranslationInventory(feeds)));
    fullSms=await readPreviewDescriptions(previewDescriptionPath(),feeds.smsticket);
    console.log('[ATE source normalization] '+JSON.stringify(auditNormalizedDescriptions(feeds,fullSms)));
  }
  const shell=await readFile('dist/event-detail-assets/cs.txt','utf8');
  let snapshot=await json('dist/event-detail-assets/catalog.json');
  if(automatic){
    const result=await writeAutomaticCityRelease({dist:'dist',shell,config,committed:detailManifest,policy,previous:await json(HISTORY_BASELINE),feeds,now});
    let titleSources=new Map();
    if(catalogPreviewBuild()||productionPreparationBuild()){
      const titles=await buildCityTitlePreview({manifest:result.manifest,snapshot:result.snapshot,feeds,now,deployId:process.env.DEPLOY_ID});
      titleSources=titles.sources;
      console.log('[ATE title inventory] '+JSON.stringify(titles.summary));
    }
    await writeLocalizedCityPages('dist',result.plan,{detailTranslations:catalogPreviewBuild(),titleSources:catalogPreviewBuild()?titleSources:new Map()});
    if(fullSourcePreparationBuild()){
      const sourceSummary=await buildFullSourcePreview({manifest:result.manifest,snapshot:result.snapshot,feeds,fullSms,now,deployId:process.env.DEPLOY_ID});
      console.log('[ATE private source linkage] '+JSON.stringify(sourceSummary));
      const translationPolicy=await json('content/city-translation-policy.json');
      const pilot=planCityTranslationPilot({manifest:result.manifest,snapshot:result.snapshot,policy:translationPolicy,now});
      // Log counts only: no partner descriptions, URLs, credentials or paid work.
      console.log('[city translation pilot] '+JSON.stringify(pilot.summary));
    }
    console.log('[city automatic publication] '+JSON.stringify(result.stats));
    console.log('[city curation] '+JSON.stringify(result.plan.cities.map(c=>({city:c.slug,selected:c.items.length,eligibleInWindow:c.eligibleInWindow,coverage:c.ticketmasterCoverage?.state??null,...c.curation}))));
    console.log('[city publication] '+JSON.stringify({enabled:true,cities:result.plan.cities.length,items:result.plan.cities.reduce((n,c)=>n+c.items.length,0),ticketmasterRequests:feeds.ticketmaster.requests}));
    return;
  }else if(detailManifest.version===2&&detailManifest.enabled){
    if(detailManifest.entries.some(a=>/^(?:test|rehearsal)/i.test(a.rightsRef)))throw Error('Synthetic approval is forbidden in actual publication');
    if(detailManifest.entries.some(a=>a.automatic===true||a.partnerContent))throw Error('Real partner content activation requires automated verified approval history integration');
    snapshot={...buildCityDetailRecords(detailManifest,selectCityCatalog(feeds,{now,includeInventory:true}),now),...(snapshot.retiredSlugs?{retiredSlugs:snapshot.retiredSlugs}:{})};
    await writeCityDetailPublication('dist',shell,detailManifest,snapshot,now);
    await writeFile('dist/event-detail-assets/catalog.json',JSON.stringify(snapshot));
  }
  const plan=prepareCityPublication(config,feeds,detailManifest,snapshot,now);
  await writeCityPublication('dist',shell,plan);
  await writeLocalizedCityPages('dist',plan);
  console.log('[city publication] '+JSON.stringify({enabled:true,cities:plan.cities.length,items:plan.cities.reduce((n,c)=>n+c.items.length,0),ticketmasterRequests:feeds.ticketmaster.requests}));
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)await main();
