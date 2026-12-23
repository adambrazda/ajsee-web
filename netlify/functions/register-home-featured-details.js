import { protectedWritesAllowed } from '../../shared/storage/protected-write-mode.js';
import { legacyHistoryAllowed } from '../../shared/storage/legacy-catalog-capability.js';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getStore } from '@netlify/blobs';
import { FEATURED_EVENT_STORE, publishFeaturedPages } from '../../shared/event-details/featured.js';

export default {
  async deploySucceeded({ deploy }) {
    if (deploy?.context !== 'production') return;
    if (!protectedWritesAllowed() && !legacyHistoryAllowed(deploy)) return;
    const pages = JSON.parse(await readFile(join(process.cwd(), 'dist/event-detail-assets/featured.json'), 'utf8'));
    await publishFeaturedPages(getStore({ name: FEATURED_EVENT_STORE, consistency: 'strong' }), pages, {deploy,getStoreFn:getStore});
  }
};
