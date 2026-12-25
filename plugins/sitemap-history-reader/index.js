import fs from 'node:fs/promises';
import { HISTORY_BASELINE } from '../../shared/sitemap-history.js';
import { readBaseline } from './read-baseline.js';
import path from 'node:path';
import { getStore } from '@netlify/blobs';
import { readTitleTranslations, TITLE_TRANSLATION_HANDOFF } from '../../shared/translations/title-translations.js';
import { captureTranslationCache,cleanupTranslationCache } from '../../shared/translations/cache-build-handoff.js';
import { captureV2PublicationCache,cleanupV2PublicationCache } from '../../shared/translations/v2-publication-handoff.js';

// Missing translations only mean that a page keeps the original description.
const captureTitleTranslations = async () => {
  await fs.rm(TITLE_TRANSLATION_HANDOFF, { force: true });
  try {
    const titleTranslation = JSON.parse(await fs.readFile(new URL('../../content/title-auto-translation.json', import.meta.url), 'utf8'));
    if (!titleTranslation.enabled) return;
    const ready = await readTitleTranslations({ getStoreFn: getStore, languages: titleTranslation.languages });
    await fs.mkdir(path.dirname(TITLE_TRANSLATION_HANDOFF), { recursive: true });
    await fs.writeFile(TITLE_TRANSLATION_HANDOFF, JSON.stringify(ready));
    console.info('[title translations] ready', JSON.stringify(Object.fromEntries(Object.entries(ready).map(([lang, items]) => [lang, Object.keys(items).length]))));
  } catch (error) { console.warn('[title translations] not available:', error.message); }
};

// Netlify interprets every exported name as a build lifecycle event.
export const onPreBuild = async () => {
  await readBaseline();
  await captureTranslationCache({getStoreFn:getStore});
  await captureV2PublicationCache({getStoreFn:getStore});
  await captureTitleTranslations();
};
export const onEnd = async () => {
  await fs.rm(HISTORY_BASELINE,{force:true});
  await cleanupTranslationCache();
  await cleanupV2PublicationCache();
};
