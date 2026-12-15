import fs from 'node:fs/promises';
import { HISTORY_BASELINE } from '../../shared/sitemap-history.js';
import { readBaseline } from './read-baseline.js';
import { getStore,getDeployStore } from '@netlify/blobs';
import { captureTranslationCache,cleanupTranslationCache } from '../../shared/translations/cache-build-handoff.js';
import { migratePreviewRelease } from '../../shared/translations/migrate-preview-release.js';

// Netlify interprets every exported name as a build lifecycle event.
export const onPreBuild = async () => {
  await readBaseline();
  await captureTranslationCache({getStoreFn:getStore});
};
export const onPostBuild = () => migratePreviewRelease({getStoreFn:getStore,getDeployStoreFn:getDeployStore});
export const onEnd = async () => {
  await fs.rm(HISTORY_BASELINE,{force:true});
  await cleanupTranslationCache();
};
