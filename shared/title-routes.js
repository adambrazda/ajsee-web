// Which permanent title page replaces a one-date occurrence page.
export const TITLE_ROUTES_SOURCE = 'generated/title-routes.json';
export const TITLE_ROUTES_ASSET = 'title-routes.json';
export const titleRouteFor = ([city, slug], lang = 'cs') => (lang === 'cs' ? '' : '/' + lang) + '/akce/' + city + '/' + slug + '/';
// A missing or damaged map only means that the occurrence page is shown.
export function titleRouteOf(raw, slug, lang) {
  try {
    const routes = JSON.parse(raw), route = Object.hasOwn(routes, slug) && routes[slug];
    return Array.isArray(route) && route.length === 2 && route.every(part => /^[a-z0-9-]+$/.test(part)) ? titleRouteFor(route, lang) : null;
  } catch { return null; }
}
