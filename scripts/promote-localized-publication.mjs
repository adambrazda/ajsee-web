// Last build step: all existing baseline checks run first. The overlay is
// separately verified as a single immutable deployment, never deployed here.
import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {JSDOM} from 'jsdom';
import {assertPublicBuildGate} from '../shared/translations/catalog-preview-context.js';
import {createRuntimeReleaseMarker,readRuntimeRelease,RUNTIME_RELEASE_MARKER} from '../shared/translations/catalog-runtime-release.js';
import {catalogPreviewSample} from '../shared/translations/catalog-translation-preview.js';
import {effectiveCatalogManifest} from '../shared/city-automatic-manifest.js';
import {MANIFEST,validatePages,changedUrls} from '../shared/indexnow.js';
import {HISTORY_BASELINE,HISTORY_MANIFEST,nextHistory} from '../shared/sitemap-history.js';
import {CANDIDATE_XML} from '../shared/sitemap-candidate.js';
import {REGISTRY_XML,verifyPublicationIdentity} from './sitemap-publication.mjs';
import {historyFingerprint,renderCandidateXml} from './sitemap-artifacts.mjs';
import {fingerprint} from './build-indexnow.mjs';
import {routeFile} from './stage-localized-publication.mjs';
import {auditLocalizedRetirements} from './build-localized-seo-shadow.mjs';
import {auditCrawlDiscovery} from './audit-crawl-discovery.mjs';
const json=async path=>JSON.parse(await readFile(path,'utf8'));
async function walk(dir,prefix=''){
 const entries=await readdir(dir,{withFileTypes:true}),out=[];
 for(const e of entries){
  if(e.isDirectory())out.push(...await walk(join(dir,e.name),prefix+e.name+'/'));
  else if(e.isFile())out.push(prefix+e.name);
  else throw Error('Unexpected overlay entry');
 }
 return out;
}
export async function promoteLocalizedPublication({env=process.env}={}){
 const publish=assertPublicBuildGate(env);
 if(env.CONTEXT!=='production')return;
 const [snapshot,committed,contentPolicy,baseIndex,baseHistory,prior]=await Promise.all([
  'dist/event-detail-assets/catalog.json','content/catalog-publication.json','content/city-partner-content-policy.json',MANIFEST,HISTORY_MANIFEST,HISTORY_BASELINE].map(json));
 const now=new Date(),manifest=effectiveCatalogManifest(committed,snapshot,contentPolicy,now);
 if(!publish){
  // Forward rollback is a fresh baseline build, not a stale Netlify restore.
  // Verify previously published foreign routes are actually removed/noindex.
  if(Object.keys(prior.history.pages).some(u=>/^https:\/\/ajsee\.cz\/(en|de|sk|pl|hu)\/udalosti\/akce-[a-f0-9]{24}\/$/.test(u))){
   const audit=await auditLocalizedRetirements({history:prior.history,publicationIdentity:baseHistory.activation,candidatePages:baseIndex.pages,snapshot,manifest,now,loadAsset:n=>readFile('dist/event-detail-assets/'+n,'utf8')});
   if(audit.unresolved)throw Error('ATE rollback has unresolved historical URLs');
   console.info('[ATE forward rollback verified]',JSON.stringify({removed:audit.removed.length,unresolved:0,published:false}));
  }
  return;
 }
 const dir='generated/ate-full-source/',staged=dir+'staged-release/';
 const [index,history,delta,release,bundle,titles,marker,retirements,policy]=await Promise.all([
  staged+'indexnow.json',staged+'history.json',staged+'rollback.json',dir+'production-candidate.json',dir+'sources.json',dir+'titles.json',dir+RUNTIME_RELEASE_MARKER,dir+'production-retirement-audit.json','content/city-translation-policy.json'].map(json));
 const xml=await readFile(staged+'sitemap.xml','utf8');
 const deployId=env.DEPLOY_ID;
 if(prior.deployId!==deployId||prior.publishedDeployId!==prior.history.deployId||baseHistory.deployId!==deployId||history.deployId!==deployId||delta.deployId!==deployId||retirements.status!=='verified'||retirements.unresolved!==0||retirements.baselineDeployId!==prior.history.deployId)throw Error('ATE promotion identity mismatch');
 if(JSON.stringify(history.activation)!==JSON.stringify(baseHistory.activation)||history.baselineDeployId!==baseHistory.baselineDeployId||JSON.stringify(history.cityRegistry)!==JSON.stringify(baseHistory.cityRegistry))throw Error('ATE promotion history mismatch');
 const {clusters}=readRuntimeRelease({marker,release,bundle,titles,deployId,mode:'rehearsal',snapshot,manifest,translationPolicy:policy,now,makeSample:catalogPreviewSample});
 validatePages(index.pages);validatePages(baseIndex.pages);
 const eligible=new Map([...clusters.values()].flatMap(c=>c.sitemapCandidates.map(v=>[v.loc,v])));
 const foreign=u=>/^https:\/\/ajsee\.cz\/(en|de|sk|pl|hu)\/udalosti\/akce-[a-f0-9]{24}\/$/.test(u);
 const expectedForeign=[...eligible.keys()].filter(foreign).sort(),actualForeign=Object.keys(index.pages).filter(foreign).sort();
 if(JSON.stringify(expectedForeign)!==JSON.stringify(actualForeign)||Object.keys(baseIndex.pages).some(u=>!Object.hasOwn(index.pages,u)))throw Error('ATE promotion locale coverage mismatch');
 const files=await walk(staged+'overlay'),overlays=new Map(files.map(f=>['https://ajsee.cz/'+f.replace(/index\.html$/,''),f]));
 if(files.some(f=>!f.endsWith('/index.html'))||overlays.size!==files.length||[...overlays].some(([u,f])=>routeFile(u)!==f||!Object.hasOwn(index.pages,u))||changedUrls(baseIndex.pages,index.pages).some(u=>!overlays.has(u)))throw Error('ATE promotion overlay coverage mismatch');
 const dom=new JSDOM(xml,{contentType:'application/xml'}),xmlEntries=new Map();
 try{
  for(const node of dom.window.document.querySelectorAll('url')){
   const u=node.querySelector('loc')?.textContent;
   if(!u||xmlEntries.has(u))throw Error('ATE duplicate sitemap entry');
   const links=[...node.getElementsByTagNameNS('http://www.w3.org/1999/xhtml','link')].map(a=>[a.getAttribute('hreflang'),a.getAttribute('href')]).sort();
   xmlEntries.set(u,links);
  }
  if(xmlEntries.size!==Object.keys(index.pages).length||[...xmlEntries.keys()].some(u=>!Object.hasOwn(index.pages,u)))throw Error('ATE sitemap coverage mismatch');
  for(const [u,v] of eligible)if(JSON.stringify(xmlEntries.get(u))!==JSON.stringify(v.alternates.map(a=>[a.language,a.url]).sort()))throw Error('ATE sitemap alternate mismatch');
 }finally{dom.window.close();}
 for(const [u,hash] of Object.entries(index.pages)){
  const pathname=new URL(u).pathname,file=overlays.has(u)?staged+'overlay/'+overlays.get(u):'dist'+(pathname.endsWith('/')?pathname+'index.html':pathname+'.html');
  const html=await readFile(file,'utf8');
  if(fingerprint(html,u)!==hash||history.pages[u]?.hash!==historyFingerprint(html,u))throw Error('ATE final HTML mismatch');
  const variant=eligible.get(u);
  if(variant){
   const d=new JSDOM(html);
   try{
    const doc=d.window.document,links=[...doc.querySelectorAll('head link[hreflang]')].map(a=>[a.hreflang,a.href]).sort();
    if(doc.documentElement.lang!==variant.language||JSON.stringify(links)!==JSON.stringify(variant.alternates.map(a=>[a.language,a.url]).sort())||!doc.querySelector('.detail-cta'))throw Error('ATE final localized metadata mismatch');
   }finally{d.window.close();}
  }
 }
 if(!nextHistory(prior.history,history,{id:deployId,publishedAt:now.toISOString()}))throw Error('ATE history transition refused');
 await verifyPublicationIdentity(history,{env});
 for(const [u,f] of overlays){
  const target=join('dist',f);await mkdir(dirname(target),{recursive:true});await writeFile(target,await readFile(staged+'overlay/'+f));
 }
 await writeFile('dist/sitemap.xml',xml);
 await writeFile(CANDIDATE_XML,xml);
 await writeFile(REGISTRY_XML,renderCandidateXml(xml,history.pages));
 await writeFile(MANIFEST,JSON.stringify(index));
 await writeFile(HISTORY_MANIFEST,JSON.stringify(history));
 const audit=await auditCrawlDiscovery();
 if(audit.unreachable.length||audit.orphans.length||audit.pages.some(p=>p.canonical!==p.url||p.noindex))throw Error('ATE final crawl discovery mismatch');
 await verifyPublicationIdentity(history,{env});
 // Write production marker last. A failed build never publishes partial output.
 await writeFile(dir+RUNTIME_RELEASE_MARKER,JSON.stringify(createRuntimeReleaseMarker({deployId,release,bundle,titles,mode:'production'})),{mode:0o600});
 console.info('[ATE public build verified]',JSON.stringify({urls:Object.keys(index.pages).length,localized:actualForeign.length,overlayFiles:files.length,published:false,productionWrites:0,submitted:0}));
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)await promoteLocalizedPublication();
