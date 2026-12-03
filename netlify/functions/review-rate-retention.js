import { getStore, listStores } from '@netlify/blobs';
import { cleanRateStore, isRateStore } from '../../shared/review-rate-limit.js';

export function createRateRetention({ getStoreFn = getStore, listStoresFn = listStores, now = Date.now } = {}) {
  return async (_request, context) => {
    if (context?.deploy?.context !== 'production' || context.deploy.published !== true) return;
    const { stores = [] } = await listStoresFn();
    const timestamp = now();
    let deleted = 0;
    for (const name of stores.filter(isRateStore)) {
      deleted += await cleanRateStore(getStoreFn({ name, consistency: 'strong' }), timestamp);
    }
    console.info('[review-rate-retention]', { deleted });
  };
}
export default createRateRetention();
export const config = { schedule: '20 * * * *' };
