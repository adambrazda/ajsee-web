// Immutable, deploy-bound read-only runtime selection. Preparation and
// rehearsal cannot activate production, even when the runtime flag is set.
import {createHash} from 'node:crypto';
import {readFullSourceBundle} from './full-source-bundle.js';
import {readCityTitleBundle} from './city-title-bundle.js';
import {productionCatalogClusters} from './catalog-public-renderer.js';
import {ORIGIN} from '../event-details/state.js';
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const validId=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{12,80}$/.test(x);
export const RUNTIME_RELEASE_MARKER='runtime-release.json';
export const productionLocalizedContext=(url,context,env=process.env)=>env.AJSEE_ATE_PUBLIC_RELEASE==='true'&&
 url.origin===ORIGIN&&context?.site?.name==='ajsee-demo'&&context?.deploy?.context==='production'&&
 context.deploy.published===true&&validId(context.deploy.id);
export function createRuntimeReleaseMarker({deployId,release,bundle,titles,mode='rehearsal'}){
 if(!validId(deployId)||!['rehearsal','production'].includes(mode)||[release,bundle,titles].some(x=>x?.deployId!==deployId))throw Error('Invalid runtime release inputs');
 return {version:1,mode,deployId,releaseHash:hash(release),sourceHash:hash(bundle),titleHash:hash(titles)};
}
export function readRuntimeRelease({marker,release,bundle,titles,deployId,mode='production',snapshot,manifest,translationPolicy,now,makeSample}){
 const expected=createRuntimeReleaseMarker({deployId,release,bundle,titles,mode});
 if(hash(marker)!==hash(expected))throw Error('Runtime release marker mismatch');
 const fullSourcesById=readFullSourceBundle({bundle,manifest,snapshot,deployId,now});
 const titleSources=readCityTitleBundle(titles,{snapshot,deployId});
 const clusters=productionCatalogClusters({release,manifest,snapshot,fullSourcesById,translationPolicy,now,deployId,makeSample});
 return {clusters,titleSources,fullSourcesById};
}
export function createBundledLocalizedSelector({loadAsset,translationPolicy,makeSample,mode='production'}){
 let cache=null;
 const getVerified=async ({snapshot,manifest,now,deployId})=>{
  // The actual handler checks current occurrence freshness on each request.
  // Cache only immutable verified assets for this exact deploy and snapshot.
  if(!cache||cache.deployId!==deployId||cache.snapshot!==snapshot){
   const [marker,release,bundle,titles]=await Promise.all([RUNTIME_RELEASE_MARKER,'production-candidate.json','sources.json','titles.json'].map(async name=>JSON.parse(await loadAsset(name))));
   const result=readRuntimeRelease({marker,release,bundle,titles,deployId,mode,snapshot,manifest,translationPolicy,now,makeSample});
   cache={...result,deployId,snapshot};
  }
  return cache;
 };
 const select=async args=>{const loaded=await getVerified(args),cluster=loaded.clusters.get(args.record.slug);return cluster?.variants.has(args.lang)?{cluster,titleSources:loaded.titleSources}:null;};
 select.getVerified=getVerified;
 return select;
}
