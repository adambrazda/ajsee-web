import { validateHistory, omitAutomaticDate } from './sitemap-history.js';

export const CANDIDATE_XML = 'generated/sitemap-history/candidate.xml';

// A matching deployment alone is insufficient: each URL, fingerprint and date
// must match the immutable candidate generated for this specific build.
export function candidateMatches(manifest, state, deployId) {
  try {
    if (!manifest || manifest.version !== 2 || !manifest.baselineDeployId ||
        manifest.deployId !== deployId || !deployId ||
        !state || state.version !== 2 || state.deployId !== deployId) return false;
    validateHistory(state);
    if(manifest.activation && (manifest.activation.mode!=='history'||state.activation?.mode!=='history'||state.activation?.baselineMatched!==true)) return false;
    const proposed = manifest.proposed;
    if (!proposed || !manifest.pages) return false;
    const urls = Object.keys(proposed);
    if (!urls.length || urls.length !== Object.keys(state.pages).length ||
        urls.length !== Object.keys(manifest.pages).length) return false;
    return urls.every(url => {
      const expected = proposed[url], actual = state.pages[url];
      return !!expected && !!actual && Object.hasOwn(state.pages,url) &&
        Object.hasOwn(manifest.pages,url) &&
        manifest.pages[url].hash === expected.hash &&
        actual.hash === expected.hash && actual.date === expected.date &&
        (!omitAutomaticDate(url) || actual.date === null);
    });
  } catch { return false; }
}
