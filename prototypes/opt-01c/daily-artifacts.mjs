import {nextHistory} from '../../shared/sitemap-history.js';
import {composeDailySiteSEO} from './site-seo.mjs';
export function buildDailyArtifacts({planned,previous,observedAt,publicationId,html,clusters,protectedFiles}){
 const registry=planned.snapshot.cityRegistry;
 const {xml,pages}=composeDailySiteSEO({previous,registry,observedAt,html,clusters});
 const transition=nextHistory(JSON.parse(previous['history.json']),{version:2,deployId:publicationId,observedAt,pages:Object.fromEntries(Object.entries(pages).map(([url,hash])=>[url,{hash,date:null}])),cityRegistry:registry},{id:publicationId,publishedAt:observedAt});
 if(!transition)throw Error('Stale daily publication');
 const history=transition.state;
 const files={};
 for(const n of ['localized-release.json','full-sources.json','title-sources.json']){
  if(typeof protectedFiles[n]!=='string')throw Error('Missing protected artifact: '+n);
  JSON.parse(protectedFiles[n]);files[n]=protectedFiles[n];
 }
 if(protectedFiles['runtime-release.json']!==undefined){JSON.parse(protectedFiles['runtime-release.json']);files['runtime-release.json']=protectedFiles['runtime-release.json'];}
 return {...files,'catalog.json':JSON.stringify(planned.snapshot),'approvals.json':JSON.stringify(planned.manifest),'registry.json':JSON.stringify(registry),'history.json':JSON.stringify(history),'sitemap.xml':xml,'indexnow-manifest.json':JSON.stringify({version:1,pages}),'refresh-status.json':'{"version":1}'};
}
