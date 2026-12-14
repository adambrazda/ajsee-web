// Persist only identities of city detail URLs actually included in a published
// sitemap. No partner content, rights grant, offers or personal data.
export const CITY_ROUTE=/^akce-[0-9a-f]{24}$/;
const URL_PATTERN=/^https:\/\/ajsee\.cz\/udalosti\/(akce-[0-9a-f]{24})\/$/;
export const MAX_CITY_ROUTE_HISTORY=50000;
export function validateCityRouteHistory(routes){
  if(!Array.isArray(routes)||routes.length>MAX_CITY_ROUTE_HISTORY||
    routes.some(x=>typeof x!=='string'||!CITY_ROUTE.test(x))||new Set(routes).size!==routes.length)throw Error('Invalid city route history');
  return routes;
}
export function knownCityRoutes(history,current={}){
  const retained=validateCityRouteHistory(history?.cityDetailRoutes??[]);
  const slugs=Object.keys({...history?.pages,...current}).map(url=>url.match(URL_PATTERN)?.[1]).filter(Boolean);
  return validateCityRouteHistory([...new Set([...retained,...slugs])].sort());
}
export function retiredCityRoutes(history,manifest,slugFor){
  const approved=new Set(manifest.enabled&&manifest.version===2?manifest.entries.map(a=>slugFor(a.id)):[]);
  return knownCityRoutes(history).filter(slug=>!approved.has(slug));
}
