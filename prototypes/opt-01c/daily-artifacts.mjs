import {nextHistory} from '../../shared/sitemap-history.js';
import {composeDailySiteSEO,composeDailySiteSEOAsync} from './site-seo.mjs';
function assemble({planned,previous,observedAt,publicationId,protectedFiles,dependentHtml},{xml,pages,historyPages}){
 const registry=planned.snapshot.cityRegistry;
 const transition=nextHistory(JSON.parse(previous['history.json']),{version:2,deployId:publicationId,observedAt,pages:Object.fromEntries(Object.entries(historyPages).map(([url,hash])=>[url,{hash,date:null}])),cityRegistry:registry},{id:publicationId,publishedAt:observedAt});
 if(!transition)throw Error('Stale daily publication');
 const history=transition.state;
 const files={};
 if(dependentHtml!==undefined)files['dependent-pages.json']=JSON.stringify({version:1,html:dependentHtml});
 for(const n of ['localized-release.json','full-sources.json','title-sources.json']){
  if(typeof protectedFiles[n]!=='string')throw Error('Missing protected artifact: '+n);
  JSON.parse(protectedFiles[n]);files[n]=protectedFiles[n];
 }
 if(protectedFiles['runtime-release.json']!==undefined){JSON.parse(protectedFiles['runtime-release.json']);files['runtime-release.json']=protectedFiles['runtime-release.json'];}
 return {...files,'catalog.json':JSON.stringify(planned.snapshot),'approvals.json':JSON.stringify(planned.manifest),'registry.json':JSON.stringify(registry),'history.json':JSON.stringify(history),'sitemap.xml':xml,'indexnow-manifest.json':JSON.stringify({version:1,pages}),'refresh-status.json':'{"version":1}'};
}

const seoInput=({planned,previous,observedAt,html,clusters,dependentHtml})=>({previous,registry:planned.snapshot.cityRegistry,observedAt,html,clusters,dependentHtml});
export const buildDailyArtifacts=args=>assemble(args,composeDailySiteSEO(seoInput(args)));
export async function buildDailyArtifactsAsync(args,onProgress){
 return assemble(args,await composeDailySiteSEOAsync(seoInput(args),onProgress));
}
