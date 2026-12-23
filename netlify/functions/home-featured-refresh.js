import { protectedWritesAllowed } from '../../shared/storage/protected-write-mode.js';
import { getStore } from '@netlify/blobs';
import { randomUUID } from 'node:crypto';
import { legacySchedulerAllowed } from '../../shared/storage/legacy-catalog-capability.js';
import { conditionalWrite, writeLegacyHomeSnapshot } from '../../shared/storage/conditional-write-candidate.js';
import policy from '../../content/home/featured.json' with { type: 'json' };
import bundledTips from '../../public/data/home-featured-events.json' with { type: 'json' };
import { collectHomeFeaturedSources, createHomeFeaturedSnapshot } from '../../shared/home-featured-source.js';
import { FEATURED_EVENT_STORE, prepareHomeFeaturedPublication, publishFeaturedPages, refreshPublishedFeaturedPages } from '../../shared/event-details/featured.js';

export function createHomeFeaturedRefresh({ getStoreFn = getStore, collectSources = collectHomeFeaturedSources, now = () => new Date() } = {}) {
  return async (_request, context) => {
    const deploy=context?.deploy;
    if (!protectedWritesAllowed() && !legacySchedulerAllowed(deploy)) return;
    const current = now();
    const sources = await collectSources({ apiKey: process.env.TM_API_KEY || process.env.TICKETMASTER_API_KEY || '', now: current });
    // Keep the last complete snapshot during a source outage. Expired cards are
    // still excluded by the client; an outage must not replace good cached data.
    if (Object.values(sources.sources).some(source => source.state !== 'ok')) {
      console.warn('[home tips] refresh retained its last snapshot: a source is unavailable');
      return;
    }
    const { snapshot, pages } = prepareHomeFeaturedPublication(createHomeFeaturedSnapshot(sources, policy, { now: current }));
    if (snapshot.recommendedIds.length < 6) {
      console.warn('[home tips] refresh retained its last snapshot: fewer than six eligible events');
      return;
    }
    const home = getStoreFn({ name: 'home-featured-v1', consistency: 'strong' });
    const previous = await home.getWithMetadata('current', { type: 'json' });
    if (Date.parse(previous?.data?.generatedAt) >= +current) return;
    if (previous && (typeof previous.etag !== 'string' || !previous.etag.trim())) throw Error('Invalid homepage snapshot ETag');
    const retired = refreshPublishedFeaturedPages(snapshot, previous?.data, sources.events);
    const builtPages = prepareHomeFeaturedPublication(bundledTips).pages;
    const published = new Map([...builtPages, ...retired, ...pages].map(page => [page.slug, page]));
    await publishFeaturedPages(getStoreFn({ name: FEATURED_EVENT_STORE, consistency: 'strong' }), [...published.values()], {deploy,getStoreFn});
    const condition=previous ? {previousEtag:previous.etag} : {create:true};
    const operationId=randomUUID();
    const outcome=protectedWritesAllowed()
      ? await conditionalWrite({store:home,key:'current',data:snapshot,operationId,...condition})
      : await writeLegacyHomeSnapshot({deploy,getStoreFn,data:snapshot,operationId,...condition});
    if (outcome.status !== 'COMMITTED' && outcome.status !== 'RECOVERED') throw Error('Homepage snapshot uncertain write');
    console.log(`[home tips] refreshed ${snapshot.events.length} candidates`);
  };
}

export default createHomeFeaturedRefresh();
export const config = { schedule: '0 */6 * * *' };
