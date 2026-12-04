import { JSDOM } from 'jsdom';
import { omitAutomaticDate, pragueDay, validateHistory } from '../shared/sitemap-history.js';
import { validatePages, ORIGIN } from '../shared/indexnow.js';
import { readPublishedDeploy } from '../shared/published-deploy.js';

export const REGISTRY_XML='generated/sitemap-history/registry.xml';

export function parseDateFloor(xml, observedAt) {
  if(typeof xml!=='string' || xml.length>5_000_000 || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw Error('Invalid live sitemap input');
  const dom=new JSDOM(xml,{contentType:'application/xml'});
  try {
    const root=dom.window.document.documentElement;
    if(root.localName!=='urlset'||root.namespaceURI!=='http://www.sitemaps.org/schemas/sitemap/0.9') throw Error('Invalid live sitemap root');
    const floor={};
    const day=pragueDay(observedAt);
    for(const node of root.children){
      if(node.localName!=='url'||node.querySelectorAll('loc').length!==1||node.querySelectorAll('lastmod').length>1) throw Error('Invalid live sitemap entry');
      const url=node.querySelector('loc').textContent.trim();
      if(Object.hasOwn(floor,url)) throw Error('Duplicate live sitemap URL');
      const date=node.querySelector('lastmod')?.textContent.trim()??null;
      if(date!==null&&(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date>day||pragueDay(date+'T12:00:00Z')!==date)) throw Error('Invalid live lastmod');
      floor[url]=date;
    }
    validatePages(Object.fromEntries(Object.keys(floor).map(url=>[url,'0'.repeat(64)])));
    return floor;
  } finally {dom.window.close();}
}

export async function readLiveFloor(observedAt,{fetchFn=fetch,readPublished=readPublishedDeploy}={}){
  const before=await readPublished();
  const response=await fetchFn(ORIGIN+'/sitemap.xml?ajseeDeploy='+encodeURIComponent(before),{
    redirect:'error',cache:'no-store',headers:{Accept:'application/xml, text/xml','Cache-Control':'no-cache'},signal:AbortSignal.timeout(8000)
  });
  if(!response.ok||!/(?:application|text)\/xml/i.test(response.headers.get('content-type')||'')) throw Error('Live sitemap unavailable or not XML');
  const floor=parseDateFloor(await response.text(),observedAt);
  if(await readPublished()!==before) throw Error('Published deploy changed while reading sitemap');
  return {deployId:before,floor};
}

// A mismatched history is evidence of previously published dates, not
// evidence that its fingerprints describe the currently live deployment.
export function storedDateFloor(history,observedAt){
  if(!history) return {};
  validateHistory(history);
  if(Date.parse(history.publishedAt)>Date.parse(observedAt)) throw Error('Stored date floor is newer than build');
  return Object.fromEntries([...Object.entries(history.retired||{}),...Object.entries(history.pages)].map(([url,entry])=>[url,entry.date]));
}

export async function resolvePublication({history,verifiedId,observedAt,env=process.env,readLive=readLiveFloor,log=console}){
  if(!['production','deploy-preview'].includes(env.CONTEXT)) return {baseline:null,live:null,storedFloor:{},activation:null};
  const storedFloor=storedDateFloor(history,observedAt);
  let live;
  try { live=await readLive(observedAt); }
  catch(error){
    if(env.CONTEXT!=='production'||env.AJSEE_SITEMAP_EMERGENCY!=='1'||!history||
       /changed while reading/.test(error.message)) throw error;
    log.warn('[sitemap-history] EMERGENCY publication; live floor unavailable; disable AJSEE_SITEMAP_EMERGENCY after recovery');
    return {baseline:null,live:null,storedFloor,activation:{mode:'emergency',floorDeployId:null,storedFloorDeployId:history.deployId}};
  }
  const baseline=history&&verifiedId===history.deployId&&live.deployId===history.deployId?history:null;
  return {baseline,live,storedFloor,activation:{mode:baseline?'history':'live-floor',floorDeployId:live.deployId,storedFloorDeployId:history?.deployId||null}};
}

export function selectPublicPages(current, projected, floor, storedFloor={}){
  return Object.fromEntries(Object.entries(current).map(([url,entry])=>{
    if(!Object.hasOwn(projected,url)||projected[url].hash!==entry.hash) throw Error('Public sitemap projection mismatch');
    const date=omitAutomaticDate(url)?null:[entry.date,projected[url].date,floor[url],storedFloor[url]].filter(Boolean).sort().at(-1)||null;
    return [url,{hash:entry.hash,date}];
  }));
}

export async function verifyPublicationIdentity(manifest,{env=process.env,readPublished=readPublishedDeploy}={}){
  if(env.CONTEXT!=='production') return;
  if(!manifest.activation||!env.DEPLOY_ID||manifest.deployId!==env.DEPLOY_ID) throw Error('Publication identity missing');
  if(manifest.activation.mode==='emergency'){
    if(env.AJSEE_SITEMAP_EMERGENCY!=='1'||manifest.activation.floorDeployId!==null||!manifest.activation.storedFloorDeployId) throw Error('Emergency publication not authorized');
    console.warn('[sitemap-history] EMERGENCY final identity check bypassed');
    return;
  }
  if(await readPublished()!==manifest.activation.floorDeployId) throw Error('Publication changed after sitemap projection; retry production build');
}
