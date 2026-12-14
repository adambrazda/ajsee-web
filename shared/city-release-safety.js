import { validateHistory } from './sitemap-history.js';
import { knownCityRoutes,retiredCityRoutes } from './city-route-history.js';
import { cityDetailSlug } from './event-details/city-detail-publication.js';

// A new Netlify v2 build is not a recovery path if its published baseline
// cannot be verified. Applies equally to disabling the feature (rollback).
export function resolveCityRouteBaseline(previous,manifest,env=process.env){
  const hosted=['production','deploy-preview'].includes(env.CONTEXT);
  if(!hosted){
    if(manifest.version===2&&manifest.enabled)throw Error('Enabled city detail publication requires a verified hosted build');
    return {history:null,retiredSlugs:[]};
  }
  const history=previous?.history?validateHistory(previous.history):null;
  const verified=!!(history&&env.DEPLOY_ID&&previous.deployId===env.DEPLOY_ID&&
    previous.publishedDeployId&&previous.publishedDeployId===history.deployId);
  if(!verified&&(manifest.version===2||knownCityRoutes(history).length))throw Error('Verified published route history required, including disabled rollback builds');
  const trusted=verified?history:null;
  return {history:trusted,retiredSlugs:retiredCityRoutes(trusted,manifest,cityDetailSlug)};
}

// Prevent a later SEO fallback from weakening the earlier build guard.
// Check the actual bundled tombstones against the very same verified floor.
export function assertCityHistoryProjection({previous,approval,projection,snapshot},env=process.env){
  if(!['production','deploy-preview'].includes(env.CONTEXT)||approval.version!==2)return;
  const {history,retiredSlugs}=resolveCityRouteBaseline(previous,approval,env);
  if(projection?.deployId!==env.DEPLOY_ID||projection?.activation?.mode!=='history'||
    projection.baselineDeployId!==history.deployId||projection.activation.floorDeployId!==history.deployId||
    projection.activation.storedFloorDeployId!==history.deployId)throw Error('City route history changed during build; retry with verified baseline');
  const actual=snapshot?.retiredSlugs??[];
  if(!Array.isArray(actual)||JSON.stringify(actual)!==JSON.stringify(retiredSlugs))throw Error('City route history snapshot mismatch');
}
