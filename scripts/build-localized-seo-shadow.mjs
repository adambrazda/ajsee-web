// Hosted PR 377 only: read old cache, produce a private candidate, never write
// a production store or alter the actual sitemap/IndexNow history.
import {getStore} from '@netlify/blobs';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {effectiveCatalogManifest} from '../shared/city-automatic-manifest.js';
import publication from '../content/catalog-publication.json' with {type:'json'};
import contentPolicy from '../content/city-partner-content-policy.json' with {type:'json'};
import translationPolicy from '../content/city-translation-policy.json' with {type:'json'};
import {catalogPreviewBuild} from '../shared/translations/catalog-preview-context.js';
import {readFullSourceBundle} from '../shared/translations/full-source-bundle.js';
import {catalogPreviewSample} from '../shared/translations/catalog-translation-preview.js';
import {PREVIEW_STORE} from '../shared/translations/operator-detail-preview.js';
import {readLegacyMigrationRows} from '../shared/translations/catalog-translation-migration.js';
import {buildLocalizedRelease,readLocalizedRelease} from '../shared/translations/catalog-localized-release.js';
import {projectLocalizedSitemap} from './project-localized-sitemap.mjs';
export async function buildLocalizedSeoShadow({env=process.env,getStoreFn=getStore,now=new Date()}={}){
 if(!catalogPreviewBuild(env))return;
 const snapshot=JSON.parse(await readFile('dist/event-detail-assets/catalog.json','utf8'));
 const manifest=effectiveCatalogManifest(publication,snapshot,contentPolicy,now);
 const bundle=JSON.parse(await readFile('generated/ate-full-source/sources.json','utf8'));
 const deployId=env.DEPLOY_ID;
 const fullSourcesById=readFullSourceBundle({bundle,manifest,snapshot,deployId,now});
 let rows=[],cacheStatus='read';
 try{rows=await readLegacyMigrationRows(getStoreFn({name:PREVIEW_STORE,consistency:'strong'}));}
 catch{cacheStatus='unavailable';}
 const args={manifest,snapshot,fullSourcesById,rows,translationPolicy,now,deployId,makeSample:catalogPreviewSample};
 const {release,summary}=buildLocalizedRelease(args);
 const clusters=readLocalizedRelease({...args,release});
 const projection=projectLocalizedSitemap(await readFile('dist/sitemap.xml','utf8'),clusters);
 await mkdir('generated/ate-full-source',{recursive:true,mode:0o700});
 await writeFile('generated/ate-full-source/seo-release.json',JSON.stringify(release),{mode:0o600});
 await writeFile('generated/ate-full-source/seo-sitemap.xml',projection.xml,{mode:0o600});
 console.log('[ATE localized sitemap shadow] '+JSON.stringify({...summary,cacheStatus,legacySlots:rows.length,baseline:projection.baseline,total:projection.total,additional:projection.additional,storeWrites:0}));
}
