// Runs in the real build pipeline, before SEO and sitemap generation.
// No public catalogue output at all while the committed gate is disabled.
import { readFile,writeFile,mkdir } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { validateCatalogApprovals,buildCatalogRecords,renderCatalogRecord,catalogApprovalForSlug } from '../shared/event-details/catalog-publication.js';
import { reconcileCatalogCohort } from '../shared/event-details/catalog-cohort.js';
import { detailPath } from '../shared/event-details/state.js';
import { planDiscovery } from './build-catalog-discovery-preview.mjs';
import { previewSeed } from './build-catalog-detail-preview.mjs';
import { HISTORY_BASELINE,validateHistory } from '../shared/sitemap-history.js';
import { retiredCityRoutes,knownCityRoutes } from '../shared/city-route-history.js';
import { cityDetailSlug } from '../shared/event-details/city-detail-publication.js';
import { escapeHtml as e } from './event-detail-pilot.mjs';

const readJson=async path=>JSON.parse(await readFile(path,'utf8'));
const manifest=validateCatalogApprovals(await readJson('content/catalog-publication.json'));
const assets='dist/event-detail-assets';
const now=new Date();
let snapshot={version:1,records:[]};
if (manifest.enabled && manifest.version===1) {
  const cohort=await readJson('content/catalog-review-cohort.json');
  const providers=['smsticket','colosseumticket'];
  const feeds=Object.fromEntries(await Promise.all(providers.map(async p=>[p,await readJson('public/data/'+p+'-events.json')])));
  const report=reconcileCatalogCohort(cohort,feeds,{now});
  const pages=await readJson('content/event-landing-pages.json');
  const plan=planDiscovery(report,feeds,pages,now);
  const rows=new Map(providers.flatMap(p=>feeds[p].events.map(row=>[row.id,row])));
  const eligible=new Set(plan.candidates.map(x=>x.id));
  const seeds=new Map(report.entries.filter(x=>eligible.has(x.id)).map(x=>[x.id,previewSeed({...x.current,id:x.id,provider:x.provider},rows.get(x.id),x.observedAt,now)]));
  snapshot=buildCatalogRecords(manifest,cohort,report,plan,seeds,now);
  const featured=await readJson(assets+'/featured.json');
  if(snapshot.records.some(record=>featured.some(tip=>tip.slug===record.slug))) throw Error('Catalogue and current featured route overlap requires explicit migration');
  const shell=await readFile(assets+'/cs.txt','utf8');
  const active=[];
  for(const record of snapshot.records){
    const approval=catalogApprovalForSlug(manifest,record.slug);
    const page=renderCatalogRecord(shell,record,approval,now);
    const directory='dist'+detailPath(record.slug);
    await mkdir(directory,{recursive:true});
    await writeFile(directory+'index.html',page.html);
    if(page.indexable)active.push(record);
  }
  const addLinks=async(file,records)=>{
    if(!records.length)return;
    const dom=new JSDOM(await readFile(file,'utf8'));
    try{
      const main=dom.window.document.querySelector('main');
      if(!main)throw Error('Missing catalogue link target');
      const list=records.map(r=>'<li><a href="'+detailPath(r.slug)+'">'+e(r.baseline.title)+'</a> · '+e(r.baseline.city)+' · '+e(r.baseline.date)+'</li>').join('');
      main.insertAdjacentHTML('beforeend','<section class="event-detail-links" aria-label="Podrobnosti událostí"><h2>Podrobnosti událostí</h2><ul>'+list+'</ul></section>');
      await writeFile(file,dom.serialize());
    }finally{dom.window.close();}
  };
  for(const file of ['dist/events.html','dist/events/index.html'])await addLinks(file,active);
  const ids=new Set(active.map(x=>x.id));
  for(const page of plan.landings){
    const matching=new Set(page.items.map(x=>x.id).filter(id=>ids.has(id)));
    await addLinks('dist'+page.publicPath+'index.html',active.filter(x=>matching.has(x.id)));
  }
}
// A verified publication baseline is required before the new catalogue is
// activated. Keep known withdrawn identities even when detail gate is disabled.
let history=null;
if(['production','deploy-preview'].includes(process.env.CONTEXT)){
  let previous=null;
  try{previous=await readJson(HISTORY_BASELINE);}catch(error){if(error.code!=='ENOENT')throw error;}
  if(previous?.deployId===process.env.DEPLOY_ID&&previous.publishedDeployId&&previous.publishedDeployId===previous.history?.deployId){
    history=validateHistory(previous.history);
  }
  if(!history&&previous?.history&&knownCityRoutes(validateHistory(previous.history)).length)throw Error('Previously published city detail history is not verified');
  if(manifest.version===2&&manifest.enabled&&!history)throw Error('Verified published route history required for city detail activation');
}
const retiredSlugs=retiredCityRoutes(history,manifest,cityDetailSlug);
if(retiredSlugs.length)snapshot.retiredSlugs=retiredSlugs;
await writeFile(assets+'/catalog.json',JSON.stringify(snapshot));
console.log('[city route history] '+JSON.stringify({verifiedBaseline:!!history,withdrawn:retiredSlugs.length}));
console.log('[catalog publication] '+JSON.stringify({enabled:manifest.enabled,approved:manifest.entries.length,records:snapshot.records.length,current:snapshot.records.filter(x=>x.state==='current').length}));
