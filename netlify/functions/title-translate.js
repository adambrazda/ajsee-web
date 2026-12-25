import { readFile } from 'node:fs/promises';
import { getStore } from '@netlify/blobs';
import config_ from '../../content/title-auto-translation.json' with { type: 'json' };
import { createAzureF0Translator } from '../../shared/translations/azure-f0.js';
import { createAzureF0Verifier } from '../../shared/translations/azure-f0-verify.js';
import { createFreeQuotaReservation } from '../../shared/translations/free-quota.js';
import { createFreeQuotaStore } from '../../shared/translations/free-quota-store.js';
import { TITLE_TRANSLATION_JOBS, TITLE_TRANSLATION_STORE, translateNext } from '../../shared/translations/title-translations.js';

// Four runs a day after the nightly publication, one Azure request each. Only
// the verified free resource is used and the shared character ledger decides.
export function createTitleTranslation({ env = process.env, getStoreFn = getStore, fetchImpl = globalThis.fetch, settings = config_, log = console, clock = () => new Date(),
  loadJobs = async () => JSON.parse(await readFile(TITLE_TRANSLATION_JOBS, 'utf8')) } = {}) {
  return async (_request, context) => {
    if (!settings.enabled || context?.deploy?.context !== 'production' || context.deploy.published !== true) return;
    try {
      const { jobs } = await loadJobs(), subscriptionId = env.AZURE_SUBSCRIPTION_ID;
      const verifyFreeResource = createAzureF0Verifier({ subscriptionId, tenantId: env.AZURE_TENANT_ID, clientId: env.AZURE_CLIENT_ID, clientSecret: env.AZURE_CLIENT_SECRET, key: env.AZURE_TRANSLATOR_KEY, region: env.AZURE_TRANSLATOR_REGION, fetchImpl });
      const reserveFreeCharacters = createFreeQuotaReservation({ subscriptionId, store: createFreeQuotaStore({ getStoreFn }), clock });
      const engine = createAzureF0Translator({ verifyFreeResource, reserveFreeCharacters, fetchImpl, timeoutMs: 15000 });
      const result = await translateNext({ jobs, config: settings, store: getStoreFn({ name: TITLE_TRANSLATION_STORE, consistency: 'strong' }), translate: job => engine.translateTexts(job), now: clock() });
      log.info('[title translations]', JSON.stringify(result));
    } catch (error) { log.error('[title translations] skipped:', error.message); }
  };
}
export default createTitleTranslation();
export const config = { schedule: '10,20,30,40 4 * * *' };
