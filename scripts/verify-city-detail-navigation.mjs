import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { CITIES } from './build-city-catalog-preview.mjs';
import { catalogCurrent } from '../shared/event-details/catalog-publication.js';
import { detailPath,ORIGIN } from '../shared/event-details/state.js';

const namespace=/^\/udalosti\/akce-[0-9a-f]{24}\/?$/;
function targets(doc,selector='a[href]'){
  return [...doc.querySelectorAll(selector)].flatMap(a=>{
    const url=new URL(a.getAttribute('href'),ORIGIN);
    if(url.origin!==ORIGIN||!namespace.test(url.pathname))return [];
    if(a.rel.split(/\s+/).includes('nofollow'))throw Error('Non-followable city detail link');
    return [url.pathname.replace(/\/?$/,'/')];
  });
}
export async function verifyCityDetailNavigation(dist,records,approvals,now){
  const expected=new Map(CITIES.map(c=>[c.slug,new Set()]));
  for(const r of records)if(catalogCurrent(r,approvals.get(r.slug),now)){
    if(!expected.has(r.baseline.citySlug))throw Error('Current detail lacks city');
    expected.get(r.baseline.citySlug).add(detailPath(r.slug));
  }
  for(const file of ['events.html','events/index.html']){
    const dom=new JSDOM(await readFile(join(dist,file),'utf8'));
    try{
      if(dom.window.document.querySelector('[data-city-detail-links]')||targets(dom.window.document).length)throw Error('Legacy city detail link dump on /events');
    }finally{dom.window.close();}
  }
  let primary=0,additional=0;
  for(const city of CITIES){
    let html;
    try{html=await readFile(join(dist,'akce',city.slug,'index.html'),'utf8');}
    catch(error){if(error.code==='ENOENT'&&!expected.get(city.slug).size)continue;throw error;}
    const dom=new JSDOM(html);
    try{
      const doc=dom.window.document;
      const main=targets(doc,'[data-city-events] [data-city-category] a.detail-text-link[href]');
      const sections=doc.querySelectorAll('[data-city-additional-events]');
      const extras=targets(doc,'[data-city-additional-events] a[href]');
      const actual=new Set([...main,...extras]);
      if(sections.length!==(extras.length?1:0)||sections.length&&(sections[0].tagName!=='DETAILS'||sections[0].open||!sections[0].querySelector('summary')))throw Error('Invalid additional city disclosure');
      if(actual.size!==main.length+extras.length||actual.size!==expected.get(city.slug).size||
        [...actual].some(href=>!expected.get(city.slug).has(href)))throw Error('City detail coverage mismatch: '+city.slug);
      if(targets(doc).some(href=>!actual.has(href)))throw Error('Unexpected city detail link: '+city.slug);
      primary+=main.length;additional+=extras.length;
    }finally{dom.window.close();}
  }
  return {primary,additional,total:primary+additional,legacyList:false};
}
