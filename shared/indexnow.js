export const ORIGIN = 'https://ajsee.cz';
export const KEY = 'a4bc79e836d94211a6f0e2b59c753d84'; // IndexNow verification key is intentionally public.
export const KEY_URL = ORIGIN + '/' + KEY + '.txt';
export const ENDPOINT = 'https://api.indexnow.org/indexnow';
export const MANIFEST = 'dist/indexnow-assets/manifest.json';
export const STORE = 'indexnow-v1';

export function validatePages(pages) {
  if (!pages || typeof pages !== 'object' || Array.isArray(pages)) throw Error('Invalid IndexNow manifest');
  const entries = Object.entries(pages);
  if (!entries.length || entries.length > 10000) throw Error('Unexpected IndexNow manifest size');
  for (const [url, hash] of entries) {
    const u = new URL(url);
    if (u.origin !== ORIGIN || u.href !== url || u.username || u.password || u.search || u.hash ||
        !/^\/(?:[a-z0-9-]+\/)*[a-z0-9-]*$/i.test(u.pathname) ||
        /(?:^|\/)(?:admin|previews|coming-soon|thank-you|blog-detail)(?:\/|$)/i.test(u.pathname) ||
        !/^[a-f0-9]{64}$/.test(hash)) throw Error('Invalid IndexNow entry: ' + url);
  }
  return pages;
}

export function changedUrls(previous, current) {
  const prior = previous || {};
  return [...new Set([...Object.keys(current), ...Object.keys(prior)])]
    .filter(url => prior[url] !== current[url]).sort();
}
