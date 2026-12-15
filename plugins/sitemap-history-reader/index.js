import fs from 'node:fs/promises';
import { HISTORY_BASELINE } from '../../shared/sitemap-history.js';
import { readBaseline } from './read-baseline.js';
import { getStore } from '@netlify/blobs';
import { captureTranslationCache,cleanupTranslationCache } from '../../shared/translations/cache-build-handoff.js';
import { captureV2PublicationCache,cleanupV2PublicationCache } from '../../shared/translations/v2-publication-handoff.js';

// Netlify interprets every exported name as a build lifecycle event.
export const onPreBuild = async () => {
  await readBaseline();
  await captureTranslationCache({getStoreFn:getStore});
  await captureV2PublicationCache({getStoreFn:getStore});
};
export const onEnd = async () => {
  await fs.rm(HISTORY_BASELINE,{force:true});
  await cleanupTranslationCache();
  await cleanupV2PublicationCache();
};
