import { protectedWritesAllowed } from '../../shared/storage/protected-write-mode.js';
import { legacySchedulerAllowed } from '../../shared/storage/legacy-catalog-capability.js';
import { randomUUID } from 'node:crypto';
import { conditionalWrite, writeLegacyPilotSnapshot } from '../../shared/storage/conditional-write-candidate.js';
import { getStore } from '@netlify/blobs';
import pilot from '../../content/event-detail-pilot.json' with { type: 'json' };
import { collectEventDetails } from '../../shared/event-details/sources.js';

export function createEventDetailRefresh({ getStoreFn = getStore, collect = collectEventDetails, now = () => new Date() } = {}) {
  return async (_request, context) => {
    if (context?.deploy?.context !== 'production' || context.deploy.published !== true) return;
    if (!protectedWritesAllowed() && !legacySchedulerAllowed(context.deploy)) return;
    const started = now();
    if (!Number.isFinite(+started)) throw Error('Invalid detail refresh time');
    const store = getStoreFn({ name: 'event-details-v1', consistency: 'strong' });
    const entry = await store.getWithMetadata('current', { type: 'json', consistency: 'strong' });
    const previous = entry?.data;
    if (entry && (typeof entry.etag !== 'string' || !entry.etag.trim() || previous?.version !== 1 || !Array.isArray(previous.events) || !Number.isFinite(Date.parse(previous.generatedAt)))) throw Error('Invalid detail snapshot baseline');
    if (entry && Date.parse(previous.generatedAt) >= +started) return;
    const snapshot = await collect(pilot.events, { previous, now: started, apiKey: process.env.TM_API_KEY || process.env.TICKETMASTER_API_KEY || '', affiliateBox: process.env.COLOSSEUMTICKET_A_BOX || '' });
    // Each provider advances independently; failed/missing records retain their
    // last known term. Their price expires at read time, even during an outage.
    if (snapshot?.version !== 1 || Date.parse(snapshot.generatedAt) !== +started || !Array.isArray(snapshot.events) || snapshot.events.length !== pilot.events.length || new Set(snapshot.events.map(e=>e.id)).size !== pilot.events.length || pilot.events.some(e=>!snapshot.events.some(row=>row.id===e.id&&row.partner===e.partner))) throw Error('Invalid detail snapshot candidate');
    const condition=entry?{previousEtag:entry.etag}:{create:true};
    const operationId=randomUUID();
    const result=protectedWritesAllowed()
      ? await conditionalWrite({store,key:'current',data:snapshot,operationId,...condition})
      : await writeLegacyPilotSnapshot({deploy:context.deploy,getStoreFn,data:snapshot,operationId,...condition});
    if (!['COMMITTED','RECOVERED'].includes(result.status)) throw Error('Detail snapshot uncertain write');
    // Keep diagnostics limited to operational metadata; never log upstream URLs
    // or credentials used to collect the provider data.
    const summary = {
      generatedAt: snapshot.generatedAt,
      sources: Object.entries(snapshot.sources || {}).map(([provider, source]) => ({
        provider, state: source.state,
        count: Number.isFinite(source.count) ? source.count : null,
        observedAt: source.observedAt || null
      })),
      events: snapshot.events.map(({ id, partner, sourceState, lastVerifiedAt }) => ({
        id, partner, sourceState, lastVerifiedAt
      }))
    };
    console.log('[event details] scheduled refresh completed', JSON.stringify(summary));
  };
}
export default createEventDetailRefresh();
export const config = { schedule: '15 */6 * * *' };
