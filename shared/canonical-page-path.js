import londonRoutes from './london-musicals-routes.json' with { type: 'json' };

// Preserve the published URL convention; never move an indexed page simply
// to make its trailing slash look like another language's URL.
const languagePrefix = /^\/(cs|en|de|sk|pl|hu)(?=\/|$)/i;
const csFlatPages = new Set([
  '/events', '/accommodation', '/partners', '/about', '/blog', '/faq',
  '/privacy-policy', '/cookies-policy', '/thank-you', '/blog-detail'
]);
export function isFlatCsPage(pathname) {
  return csFlatPages.has(String(pathname || '').replace(/\/$/, ''));
}
function directoryPath(pathname) {
  let path = String(pathname || '/').replace(languagePrefix, '')
    .replace(/\/index\.html$/i, '/').replace(/\.html$/i, '')
    .replace(/\/{2,}/g, '/');
  if (!path.startsWith('/')) path = '/' + path;
  return path.endsWith('/') ? path : path + '/';
}
const londonPaths = new Set(Object.values(londonRoutes).map(directoryPath));

export function buildLocalizedPath(pathname = '/', lang = 'cs') {
  const language = String(lang || '').trim().toLowerCase().slice(0, 2);
  const targetLang = Object.hasOwn(londonRoutes, language) ? language : 'cs';
  const path = directoryPath(pathname);
  if (londonPaths.has(path)) return londonRoutes[targetLang];
  if (targetLang !== 'cs') return '/' + targetLang + path;
  const flat = path.slice(0, -1);
  return isFlatCsPage(flat) ? flat : path;
}

// Only used on internal hrefs, not for outbound partner destinations,
// downloads, data or other non-page routes.
export function isTechnicalPath(pathname) {
  return /^\/(?:\.netlify|api|go|assets|images|fonts|data|locales|content|blog-data|uploads|admin)(?:\/|$)/i.test(pathname)
    || /\.(?:js|css|map|json|png|jpe?g|webp|avif|gif|svg|ico|woff2?|ttf|otf|txt|xml|webmanifest|pdf|zip)$/i.test(pathname);
}

// Avoid rewriting query encoding on ordinary page arrival. Retain all
// campaign and filter parameters, including duplicate keys and the fragment.
export function clearLegacyLanguageQuery(url) {
  for (const key of ['lang','locale','hl']) {
    if (url.searchParams.has(key)) url.searchParams.delete(key);
  }
  return url;
}
