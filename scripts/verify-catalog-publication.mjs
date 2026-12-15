// Check the actual final static sitemap and catalogue HTML, not a proposal.
import { verifyCityDetailNavigation } from './verify-city-detail-navigation.mjs';
import { effectiveCatalogManifest } from '../shared/city-automatic-manifest.js';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { validateCityRouteHistory } from '../shared/city-route-history.js';
import { cityDetailSlug,cityLifecycle,cityDeadline } from '../shared/event-details/city-detail-publication.js';
import { catalogSlug } from '../shared/event-details/catalog-cohort.js';
import { validateCatalogApprovals,catalogApprovalMap,catalogCurrent } from '../shared/event-details/catalog-publication.js';
import { ORIGIN,detailPath } from '../shared/event-details/state.js';
const json=async path=>JSON.parse(await readFile(path,'utf8'));
const committed=validateCatalogApprovals(await json('content/catalog-publication.json'));
const cohort=await json('content/catalog-review-cohort.json');
const snapshot=await json('dist/event-detail-assets/catalog.json');
const manifest=effectiveCatalogManifest(committed,snapshot,await json('content/city-partner-content-policy.json'));
if(snapshot.version!==1||!Array.isArray(snapshot.records)||snapshot.records.length!==manifest.entries.length)throw Error('Catalogue snapshot/approval mismatch');
const sitemap=new JSDOM(await readFile('dist/sitemap.xml','utf8'),{contentType:'text/xml'});
let locs;
try{locs=new Set([...sitemap.window.document.getElementsByTagNameNS('*','loc')].map(n=>n.textContent.trim()));}
finally{sitemap.window.close();}
if(!locs.size)throw Error('Empty final sitemap');
const cityNamespace=/^https:\/\/ajsee\.cz\/udalosti\/akce-[0-9a-f]{24}\/$/;
const records=new Map(snapshot.records.map(record=>[record.id,record])),approvals=catalogApprovalMap(manifest);
const now=new Date();
const withdrawn=validateCityRouteHistory(snapshot.retiredSlugs??[]);
for(const slug of withdrawn){
  if(locs.has(ORIGIN+detailPath(slug))||approvals.get(slug))throw Error('Withdrawn route is indexable or still approved');
  try{await readFile('dist'+detailPath(slug)+'index.html');throw Error('Withdrawn route has static HTML');}catch(error){if(error.code!=='ENOENT')throw error;}
}
let indexed=0;
for(const item of manifest.version===2?manifest.entries:cohort.entries){
  const slug=manifest.version===2?cityDetailSlug(item.id):catalogSlug(item.id),path=detailPath(slug),url=ORIGIN+path;
  const record=records.get(item.id);
  const approval=approvals.get(slug);
  const expected=catalogCurrent(record,approval,now);
  if(locs.has(url)!==expected){
    const deadline=cityDeadline(approval?.baseline);
    console.error('[catalog verification mismatch]',JSON.stringify({slug,inSitemap:locs.has(url),expected,state:record?.state??null,
      verificationAt:now.toISOString(),deadline:Number.isFinite(deadline)?new Date(deadline).toISOString():null}));
    throw Error('Unexpected catalogue sitemap membership: '+slug);
  }
  if(['en','de','sk','pl','hu'].some(lang=>locs.has(ORIGIN+detailPath(slug,lang))))throw Error('Unexpected catalogue translation in sitemap');
  if(!approval)continue;
  if(!record)throw Error('Missing approved catalogue record');
  if(manifest.version===2&&cityLifecycle(record,approval,now)==='gone'){
    try{await readFile('dist'+path+'index.html');throw Error('Gone route has static HTML');}catch(error){if(error.code!=='ENOENT')throw error;}
    continue;
  }
  const dom=new JSDOM(await readFile('dist'+path+'index.html','utf8'));
  try{
    const doc=dom.window.document;
    if(doc.querySelector('link[rel=canonical]')?.href!==url||doc.querySelectorAll('link[hreflang]').length||
      Boolean(doc.querySelector('meta[name=robots]')?.content.includes('noindex'))===expected||
      Boolean(doc.querySelector('.detail-cta'))!==expected)throw Error('Catalogue static HTML policy mismatch');
  }finally{dom.window.close();}
  if(expected)indexed++;
}
if([...locs].some(url=>/^https:\/\/ajsee\.cz\/(?:en|de|sk|pl|hu)\/udalosti\/akce-[0-9a-f]{24}\/?$/.test(url)))throw Error('Unexpected translated city detail');
if([...locs].filter(url=>cityNamespace.test(url)).length!==(manifest.version===2?indexed:0))throw Error('Unapproved city detail in sitemap');
if(manifest.version===2){
  const navigation=await verifyCityDetailNavigation('dist',snapshot.records,approvals,now);
  console.log('[city detail navigation verified] '+JSON.stringify(navigation));
}else for(const file of ['dist/events.html','dist/events/index.html']){
  const dom=new JSDOM(await readFile(file,'utf8'));
  try{
    const doc=dom.window.document;
    for(const record of snapshot.records){
      const links=doc.querySelectorAll('a[href="'+detailPath(record.slug)+'"]');
      const active=catalogCurrent(record,approvals.get(record.slug),now);
      if(active&&!links.length)throw Error('Indexable catalogue URL lacks a native catalogue link');
      if(!active&&links.length)throw Error('Non-indexable catalogue URL has catalogue link');
    }
  }finally{dom.window.close();}
}
console.log('[catalog integration verified] '+JSON.stringify({enabled:manifest.enabled,approved:manifest.entries.length,indexed,withdrawn:withdrawn.length,publicSitemapCount:locs.size}));
