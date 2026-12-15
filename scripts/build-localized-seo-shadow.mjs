// Hosted PR 377 and explicitly gated production preparation: private only.
// Never alter the actual sitemap/IndexNow history or write a store.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {effectiveCatalogManifest} from '../shared/city-automatic-manifest.js';
import publication from '../content/catalog-publication.json' with {type:'json'};
import contentPolicy from '../content/city-partner-content-policy.json' with {type:'json'};
import translationPolicy from '../content/city-translation-policy.json' with {type:'json'};
import {catalogPreviewBuild,productionPreparationBuild} from '../shared/translations/catalog-preview-context.js';
import {readFullSourceBundle} from '../shared/translations/full-source-bundle.js';
import {catalogPreviewSample} from '../shared/translations/catalog-translation-preview.js';
import {consumeTranslationCache} from '../shared/translations/cache-build-handoff.js';
import {buildLocalizedRelease,readLocalizedRelease} from '../shared/translations/catalog-localized-release.js';
import {projectLocalizedSitemap} from './project-localized-sitemap.mjs';
import {consumeV2PublicationCache} from '../shared/translations/v2-publication-handoff.js';
import {productionCatalogClusters,renderPublicCatalogVariant} from '../shared/translations/catalog-public-renderer.js';
import {loadCityTitleSources} from '../shared/translations/city-title-bundle.js';
import {fingerprint} from './build-indexnow.mjs';
import {MANIFEST} from '../shared/indexnow.js';
import {projectLocalizedIndexNow} from './project-localized-indexnow.mjs';
export async function buildLocalizedSeoShadow({env=process.env,now=new Date()}={}){
 const preview=catalogPreviewBuild(env);
 if(!preview&&!productionPreparationBuild(env))return;
 const snapshot=JSON.parse(await readFile('dist/event-detail-assets/catalog.json','utf8'));
 const manifest=effectiveCatalogManifest(publication,snapshot,contentPolicy,now);
 const bundle=JSON.parse(await readFile('generated/ate-full-source/sources.json','utf8'));
 const deployId=env.DEPLOY_ID;
 const fullSourcesById=readFullSourceBundle({bundle,manifest,snapshot,deployId,now});
 const args={manifest,snapshot,fullSourcesById,translationPolicy,now,deployId,makeSample:catalogPreviewSample};
 const base=await readFile('dist/sitemap.xml','utf8');
 await mkdir('generated/ate-full-source',{recursive:true,mode:0o700});
 if(preview){
 const {rows,cacheStatus,cacheReason}=await consumeTranslationCache({env});
 const legacyArgs={...args,rows};
 const {release,summary}=buildLocalizedRelease(legacyArgs);
 const clusters=readLocalizedRelease({...legacyArgs,release});
 const projection=projectLocalizedSitemap(base,clusters);
 await writeFile('generated/ate-full-source/seo-release.json',JSON.stringify(release),{mode:0o600});
 await writeFile('generated/ate-full-source/seo-sitemap.xml',projection.xml,{mode:0o600});
 console.log('[ATE localized sitemap shadow] '+JSON.stringify({...summary,cacheStatus,cacheReason,legacySlots:rows.length,baseline:projection.baseline,total:projection.total,additional:projection.additional,storeWrites:0}));
 }
 const v2Records=await consumeV2PublicationCache({env});
 if(v2Records===null){console.warn('[ATE production candidate] '+JSON.stringify({status:'v2-unavailable',published:false}));return;}
 const v2Args={...args,rows:[],v2Records};
 const candidate=buildLocalizedRelease(v2Args);
 const publicClusters=productionCatalogClusters({...v2Args,release:candidate.release});
 const publicProjection=projectLocalizedSitemap(base,publicClusters);
 const titles=await loadCityTitleSources({snapshot,deployId});
 const shells=new Map(),pages={};
 for(const cluster of publicClusters.values())for(const item of cluster.sitemapCandidates){
  if(!shells.has(item.language))shells.set(item.language,await readFile('dist/event-detail-assets/'+item.language+'.txt','utf8'));
  const html=renderPublicCatalogVariant(shells.get(item.language),cluster,item.language,now,{titleSources:titles});
  pages[item.loc]=fingerprint(html,item.loc);
 }
 const baseline=JSON.parse(await readFile(MANIFEST,'utf8'));
 const indexProjection=projectLocalizedIndexNow({baseline,baseXml:base,candidateXml:publicProjection.xml,renderedPages:pages,deployId});
 await writeFile('generated/ate-full-source/production-indexnow.json',JSON.stringify(indexProjection.manifest),{mode:0o600});
 await writeFile('generated/ate-full-source/production-rollback.json',JSON.stringify(indexProjection.rollback),{mode:0o600});
 console.log('[ATE IndexNow rollback candidate] '+JSON.stringify({...indexProjection.summary,submitted:0,published:false}));
 await writeFile('generated/ate-full-source/production-candidate.json',JSON.stringify(candidate.release),{mode:0o600});
 await writeFile('generated/ate-full-source/production-sitemap.xml',publicProjection.xml,{mode:0o600});
 console.log('[ATE production candidate] '+JSON.stringify({status:'verified',v2Records:v2Records.length,matched:candidate.release.migration.length,unmatched:candidate.summary.unmatchedV2Records,renderedPages:Object.keys(pages).length,additional:publicProjection.additional,total:publicProjection.total,translationCalls:0,productionWrites:0,published:false}));
}
