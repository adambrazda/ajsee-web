import test from 'node:test';
import { CLIENT_LIMITS } from '../shared/ticketmaster-quota.js';
import { config as learningConfig } from '../netlify/functions/ai-search-learning.js';
import assert from 'node:assert/strict';

import aiHandler, {
  config as aiConfig
} from '../netlify/functions/ai-event-search.js';

import ticketmasterEventsDefault, {
  legacyHandler as ticketmasterEventsHandler,
  config as ticketmasterEventsConfig
} from '../netlify/functions/ticketmasterEvents.js';

import ticketmasterCitySuggestDefault, {
  legacyHandler as ticketmasterCitySuggestHandler,
  config as ticketmasterCitySuggestConfig
} from '../netlify/functions/ticketmasterCitySuggest.js';

function assertRateLimit(
  config,
  {
    path,
    limit
  }
) {
  assert.equal(
    config?.path,
    path
  );

  assert.deepEqual(
    config?.rateLimit,
    {
      action:
        'rate_limit',

      windowLimit:
        limit,

      windowSize:
        60,

      aggregateBy: [
        'ip',
        'domain'
      ]
    }
  );
}

test(
  'AI Search has strict per-IP rate limiting',
  () => {
    assert.equal(
      typeof aiHandler,
      'function'
    );

    assertRateLimit(
      aiConfig,
      {
        path:
          '/api/ai-event-search',

        limit:
          6
      }
    );
  }
);

test(
  'Ticketmaster Events keeps legacy handler and exposes modern protected wrapper',
  () => {
    assert.equal(
      typeof ticketmasterEventsHandler,
      'function'
    );

    assert.equal(
      typeof ticketmasterEventsDefault,
      'function'
    );

    assert.equal(ticketmasterEventsConfig.path, '/.netlify/functions/ticketmasterEvents');
    assert.equal(ticketmasterEventsConfig.rateLimit, undefined);
    assert.equal(CLIENT_LIMITS.events, 60);
  }
);

test(
  'Ticketmaster City Suggest keeps legacy handler and exposes modern protected wrapper',
  () => {
    assert.equal(
      typeof ticketmasterCitySuggestHandler,
      'function'
    );

    assert.equal(
      typeof ticketmasterCitySuggestDefault,
      'function'
    );

    assert.equal(ticketmasterCitySuggestConfig.path, '/.netlify/functions/ticketmasterCitySuggest');
    assert.equal(ticketmasterCitySuggestConfig.rateLimit, undefined);
    assert.equal(CLIENT_LIMITS.cities, 30);
  }
);

test('AI keeps both platform rules within the Personal plan limit', () => {
  assert.equal(aiConfig.rateLimit.windowLimit, 6);
  assert.equal(learningConfig.rateLimit.windowLimit, 60);
  assert.equal([aiConfig, learningConfig, ticketmasterEventsConfig, ticketmasterCitySuggestConfig].filter(c=>c.rateLimit).length,2);
});
