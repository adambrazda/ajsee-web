import {getStore} from '@netlify/blobs';
import {getUser,verifyRequestOrigin} from '@netlify/identity';
import {readFile} from 'node:fs/promises';
import publication from '../../content/catalog-publication.json' with {type:'json'};
import contentPolicy from '../../content/city-partner-content-policy.json' with {type:'json'};
import translationPolicy from '../../content/city-translation-policy.json' with {type:'json'};
import {effectiveCatalogManifest} from '../../shared/city-automatic-manifest.js';
import {catalogPreviewSample} from '../../shared/translations/catalog-translation-preview.js';
import {readFullSourceBundle} from '../../shared/translations/full-source-bundle.js';
import {migrateProductionRelease,productionMigrationContext} from '../../shared/translations/migrate-production-release.js';
const headers={'Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow'};
const reply=(status,data)=>Response.json(data,{status,headers});
const json=async path=>JSON.parse(await readFile(path,'utf8'));
export function createProductionMigrationHandler({env=process.env,getStoreFn=getStore,getUserFn=getUser,verifyOriginFn=verifyRequestOrigin,loadJson=json,clock=()=>new Date()}={}){
 return async(request,context)=>{
  const url=new URL(request.url);
  if(!productionMigrationContext(url,context,env)||url.pathname!=='/api/ate/migrate-v2'||url.search)return reply(404,{error:'not-found'});
  if(request.method!=='POST')return reply(405,{error:'method'});
  if(request.body!==null||request.headers.get('origin')!==url.origin||request.headers.get('sec-fetch-site')==='cross-site'||
    request.headers.get('x-ajsee-migration-confirm')!=='copy-existing-v2-production'||request.headers.get('x-ajsee-deploy-id')!==context.deploy.id)return reply(403,{error:'invalid-request'});
  try{verifyOriginFn(request);if(!(await getUserFn())?.roles?.includes('admin'))return reply(403,{error:'forbidden'});}catch{return reply(403,{error:'forbidden'});}
  try{
   const now=clock(),deployId=context.deploy.id;
   const [snapshot,release,bundle]=await Promise.all(['dist/event-detail-assets/catalog.json','generated/ate-full-source/seo-release.json','generated/ate-full-source/sources.json'].map(loadJson));
   const manifest=effectiveCatalogManifest(publication,snapshot,contentPolicy,now);
   const loadFullSources=async args=>readFullSourceBundle({...args,bundle});
   const result=await migrateProductionRelease({url,context,env,args:{release,now,manifest,snapshot,deployId,translationPolicy,makeSample:catalogPreviewSample},loadFullSources,getStoreFn});
   return reply(200,result);
  }catch{return reply(409,{error:'migration-blocked-review-before-retry'});}
 };
}
export default createProductionMigrationHandler();
export const config={path:'/api/ate/migrate-v2'};
