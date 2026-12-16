// Assemble and verify a private overlay of the eventual published artifact.
// Never mutate dist, publish a deployment, submit IndexNow or open a store.
import {mkdir,readFile,writeFile,access} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {JSDOM} from 'jsdom';
import {fingerprint} from './build-indexnow.mjs';
import {historyFingerprint,renderCandidateXml} from './sitemap-artifacts.mjs';
import {projectHistory,nextHistory} from '../shared/sitemap-history.js';
import {selectPublicPages} from './sitemap-publication.mjs';
import {validatePages,changedUrls} from '../shared/indexnow.js';
import {ORIGIN} from '../shared/event-details/state.js';

export const routeFile=url=>{
 const u=new URL(url);
 if(u.origin!==ORIGIN||u.search||u.hash||!/^\/(?:(?:en|de|sk|pl|hu)\/)?(?:udalosti\/akce-[a-f0-9]{24}|akce\/(?:praha|brno|ostrava|plzen|zlin|bratislava))\/$/.test(u.pathname))throw Error('Invalid localized overlay route');
 return u.pathname.slice(1)+'index.html';
};
export async function stageLocalizedPublication({dir,dist='dist',baseIndex,indexProjection,baseHistory,priorHistory,candidateXml,htmlByUrl,now}){
 const next=indexProjection.manifest.pages,previous=baseIndex.pages,delta=indexProjection.rollback;
 validatePages(previous);validatePages(next);
 if(!(htmlByUrl instanceof Map)||baseHistory.deployId!==delta.deployId||baseHistory.baselineDeployId!==priorHistory.deployId||
    baseHistory.activation?.mode!=='history'||baseHistory.activation.floorDeployId!==priorHistory.deployId||
    baseHistory.activation.storedFloorDeployId!==priorHistory.deployId||
    Object.keys(baseHistory.pages).length!==Object.keys(previous).length||
    Object.keys(previous).some(u=>!Object.hasOwn(baseHistory.pages,u)))throw Error('Invalid localized overlay baseline');
 const changed=changedUrls(previous,next),added=new Set(delta.remove);
 if(changed.some(u=>!Object.hasOwn(next,u)||!htmlByUrl.has(u))||
    Object.keys(next).some(u=>!Object.hasOwn(previous,u)&&!added.has(u)))throw Error('Missing localized overlay HTML');
 const pages={...baseHistory.pages};
 let verified=0,restored=0;
 for(const [url,html] of htmlByUrl){
  const file=routeFile(url);
  if(!Object.hasOwn(next,url)||fingerprint(html,url)!==next[url])throw Error('Localized overlay fingerprint mismatch');
  const output=join(dir,'overlay',file);
  await mkdir(dirname(output),{recursive:true,mode:0o700});
  await writeFile(output,html,{mode:0o600,flag:'wx'});
  const saved=await readFile(output,'utf8');
  if(saved!==html||fingerprint(saved,url)!==next[url])throw Error('Localized overlay readback mismatch');
  pages[url]={hash:historyFingerprint(saved,url),date:baseHistory.pages[url]?.date??null};
  verified++;
  if(added.has(url)){
   try{await access(join(dist,file));throw Error('Foreign overlay route already exists in baseline');}
   catch(error){if(error.code!=='ENOENT')throw error;}
  }else{
   const original=await readFile(join(dist,file),'utf8');
   if(fingerprint(original,url)!==previous[url]||historyFingerprint(original,url)!==baseHistory.pages[url].hash)throw Error('Localized rollback baseline mismatch');
   if(delta.restore[url]!==undefined&&delta.restore[url]!==previous[url])throw Error('Localized rollback hash mismatch');
   restored++;
  }
 }
 if(Object.keys(pages).length!==Object.keys(next).length||Object.keys(next).some(u=>!Object.hasOwn(pages,u)))throw Error('Localized history coverage mismatch');
 const observedAt=now.toISOString();
 const projection=projectHistory(priorHistory,pages,observedAt);
 // Preserve both existing verified live/registry floors and the new history dates.
 const floor=Object.fromEntries(Object.entries(baseHistory.proposed).map(([u,x])=>[u,x.date]));
 const proposed=selectPublicPages(pages,projection.pages,floor);
 const history={...baseHistory,observedAt,pages,proposed};
 const xml=renderCandidateXml(candidateXml,proposed);
 const dom=new JSDOM(xml,{contentType:'application/xml'});
 try{
  const urls=[...dom.window.document.querySelectorAll('url > loc')].map(n=>n.textContent);
  if(urls.length!==Object.keys(next).length||new Set(urls).size!==urls.length||urls.some(u=>!Object.hasOwn(next,u)))throw Error('Localized staged sitemap mismatch');
 }finally{dom.window.close();}
 // Invoke the same persisted history transition as a real release, with
 // simulated publish time only. This never writes the history store.
 const transition=nextHistory(priorHistory,history,{id:history.deployId,publishedAt:observedAt});
 if(!transition||Object.keys(transition.state.pages).length!==Object.keys(next).length)throw Error('Localized staged history transition mismatch');
 await writeFile(join(dir,'sitemap.xml'),xml,{mode:0o600,flag:'wx'});
 await writeFile(join(dir,'indexnow.json'),JSON.stringify(indexProjection.manifest),{mode:0o600,flag:'wx'});
 await writeFile(join(dir,'history.json'),JSON.stringify(history),{mode:0o600,flag:'wx'});
 await writeFile(join(dir,'rollback.json'),JSON.stringify(delta),{mode:0o600,flag:'wx'});
 return {status:'verified',urls:Object.keys(next).length,overlayFiles:verified,baselineFilesVerified:restored,addedRoutes:added.size,changedUrls:changed.length,historyTransition:true,productionWrites:0,submitted:0,published:false};
}

// All prior claims must survive the cutover. Expired occurrences need not
// enter the current sitemap but their exact completed cache key must survive.
export function assertLegacyV2Coverage(rows,records){
 const byKey=new Map(records.map(r=>[r.key,r]));
 for(const {data} of rows){
  const v=byKey.get(data.key);
  if(!v||data.status!=='complete'||v.status!=='complete'||v.targetLanguage!==data.targetLanguage||v.description!==data.description)throw Error('ATE legacy V2 coverage incomplete');
 }
 return rows.length;
}
