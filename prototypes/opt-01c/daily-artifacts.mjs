import {nextHistory} from '../../shared/sitemap-history.js';
import {verifySEO} from './semantic-seo.mjs';
const escape=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
export function buildDailyArtifacts({planned,previous,observedAt,publicationId,html,clusters,protectedFiles}){
 const xml='<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">'+clusters.flatMap(c=>c.sitemapCandidates).map(x=>'<url><loc>'+escape(x.loc)+'</loc>'+x.alternates.map(a=>'<xhtml:link rel="alternate" hreflang="'+escape(a.language)+'" href="'+escape(a.url)+'"/>').join('')+'</url>').join('')+'</urlset>';
 const pages=verifySEO({xml,html,clusters});
 const registry=planned.snapshot.cityRegistry;
 const history=nextHistory(JSON.parse(previous['history.json']),{version:2,deployId:publicationId,observedAt,pages:Object.fromEntries(Object.entries(pages).map(([url,hash])=>[url,{hash,date:null}])),cityRegistry:registry},{id:publicationId,publishedAt:observedAt}).state;
 const files={};
 for(const n of ['localized-release.json','full-sources.json','title-sources.json']){
  if(typeof protectedFiles[n]!=='string')throw Error('Missing protected artifact: '+n);
  JSON.parse(protectedFiles[n]);files[n]=protectedFiles[n];
 }
 if(protectedFiles['runtime-release.json']!==undefined){JSON.parse(protectedFiles['runtime-release.json']);files['runtime-release.json']=protectedFiles['runtime-release.json'];}
 return {...files,'catalog.json':JSON.stringify(planned.snapshot),'approvals.json':JSON.stringify(planned.manifest),'registry.json':JSON.stringify(registry),'history.json':JSON.stringify(history),'sitemap.xml':xml,'indexnow-manifest.json':JSON.stringify({version:1,pages}),'refresh-status.json':'{"version":1}'};
}
