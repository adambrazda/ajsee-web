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
