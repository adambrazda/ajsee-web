import test from 'node:test';
import assert from 'node:assert/strict';

const moduleUrl = new URL(
  '../netlify/functions/tmOutbound.js',
  import.meta.url
);

const target =
  'https://www.ticketmaster.cz/event/test-event/123456';

const event = {
  httpMethod: 'GET',
  queryStringParameters: {
    to: target,
    cc: 'CZ',
    source: 'events_page',
    placement: 'event_card',
    eid: '123456'
  }
};

function redirectResponse(
  location,
  setCookies = []
) {
  return {
    status: 302,
    headers: {
      get(name) {
        const key =
          String(name || '').toLowerCase();

        if (key === 'location') {
          return location;
        }

        if (
          key === 'set-cookie' &&
          setCookies.length
        ) {
          return setCookies.join(', ');
        }

        return null;
      },

      getSetCookie() {
        return setCookies;
      }
    }
  };
}

test(
  'Ticketmaster CZ resolves the Impact sync chain on Netlify and sends the browser directly to an attributed Ticketmaster URL',
  async () => {
    const previousMode =
      process.env.TM_IMPACT_TRACKING_MODE;

    const previousLegacy =
      process.env.TM_IMPACT_TRACKING_ENABLED;

    const previousFetch =
      globalThis.fetch;

    const calls = [];

    try {
      process.env.TM_IMPACT_TRACKING_MODE = 'server';
      delete process.env.TM_IMPACT_TRACKING_ENABLED;

      globalThis.fetch =
        async (rawUrl) => {
          const url =
            new URL(String(rawUrl));

          calls.push(url.toString());

          if (
            url.hostname ===
              'ticketmaster.evyy.net' &&
            !url.searchParams.has('level')
          ) {
            const returnUrl =
              new URL(url.toString());

            returnUrl.searchParams.set(
              'level',
              '1'
            );

            const syncUrl =
              new URL(
                'https://www.ojrq.net/p/'
              );

            syncUrl.searchParams.set(
              'return',
              returnUrl.toString()
            );

            syncUrl.searchParams.set(
              'cid',
              '23901'
            );

            syncUrl.searchParams.set(
              'tpsync',
              'yes'
            );

            syncUrl.searchParams.set(
              'auth',
              'test-auth'
            );

            return redirectResponse(
              syncUrl.toString(),
              ['impact_session=abc; Path=/; Secure']
            );
          }

          if (
            url.hostname ===
            'www.ojrq.net'
          ) {
            return redirectResponse(
              url.searchParams.get('return'),
              ['sync_session=xyz; Path=/; Secure']
            );
          }

          if (
            url.hostname ===
              'ticketmaster.evyy.net' &&
            url.searchParams.get('level') ===
              '1'
          ) {
            const finalUrl =
              new URL(target);

            finalUrl.searchParams.set(
              'clickId',
              'test-click'
            );

            finalUrl.searchParams.set(
              'utm_campaign',
              '7218577'
            );

            finalUrl.searchParams.set(
              'utm_medium',
              'affiliate'
            );

            finalUrl.searchParams.set(
              'utm_source',
              '7218577-AJSEE LTD'
            );

            finalUrl.searchParams.set(
              'camefrom',
              'CFC_BUYAT_7218577'
            );

            finalUrl.searchParams.set(
              'ircid',
              '23901'
            );

            finalUrl.searchParams.set(
              'irgwc',
              '1'
            );

            finalUrl.searchParams.set(
              'afsrc',
              '1'
            );

            return redirectResponse(
              finalUrl.toString()
            );
          }

          throw new Error(
            `Unexpected fetch URL: ${url}`
          );
        };

      const serverModule =
        await import(
          `${moduleUrl.href}?mode=server-current-asset`
        );

      const response =
        await serverModule.handler({
          ...event,
          headers: {
            'user-agent':
              'AJSEE Test Browser',
            'accept-language':
              'cs-CZ,cs;q=0.9'
          }
        });

      assert.equal(
        response.statusCode,
        302
      );

      const finalUrl =
        new URL(
          response.headers.Location
        );

      assert.equal(
        finalUrl.hostname,
        'www.ticketmaster.cz'
      );

      assert.equal(
        finalUrl.searchParams.get('clickId'),
        'test-click'
      );

      assert.equal(
        finalUrl.searchParams.get('irgwc'),
        '1'
      );

      assert.equal(
        finalUrl.searchParams.get('utm_campaign'),
        '7218577'
      );

      assert.equal(
        finalUrl.searchParams.get('ircid'),
        '23901'
      );

      assert.equal(
        calls.length,
        3
      );

      assert.match(
        calls[0],
        /ticketmaster\.evyy\.net\/c\/7218577\/1958979\/23901/
      );

      assert.match(
        calls[1],
        /www\.ojrq\.net/
      );

      assert.match(
        calls[2],
        /ticketmaster\.evyy\.net/
      );

      assert.doesNotMatch(
        response.headers.Location,
        /evyy\.net|ojrq\.net/
      );
    } finally {
      globalThis.fetch =
        previousFetch;

      if (previousMode === undefined) {
        delete process.env.TM_IMPACT_TRACKING_MODE;
      } else {
        process.env.TM_IMPACT_TRACKING_MODE =
          previousMode;
      }

      if (previousLegacy === undefined) {
        delete process.env.TM_IMPACT_TRACKING_ENABLED;
      } else {
        process.env.TM_IMPACT_TRACKING_ENABLED =
          previousLegacy;
      }
    }
  }
);

test(
  'server-side Impact resolution failure never exposes the Impact sync chain to the browser',
  async () => {
    const previousMode =
      process.env.TM_IMPACT_TRACKING_MODE;

    const previousLegacy =
      process.env.TM_IMPACT_TRACKING_ENABLED;

    const previousFetch =
      globalThis.fetch;

    try {
      process.env.TM_IMPACT_TRACKING_MODE = 'server';
      delete process.env.TM_IMPACT_TRACKING_ENABLED;

      globalThis.fetch =
        async () => {
          throw new Error(
            'simulated upstream failure'
          );
        };

      const serverModule =
        await import(
          `${moduleUrl.href}?mode=server-fallback`
        );

      const response =
        await serverModule.handler(event);

      assert.equal(
        response.statusCode,
        302
      );

      assert.equal(
        response.headers.Location,
        target
      );

      assert.doesNotMatch(
        response.headers.Location,
        /evyy\.net|ojrq\.net/
      );
    } finally {
      globalThis.fetch =
        previousFetch;

      if (previousMode === undefined) {
        delete process.env.TM_IMPACT_TRACKING_MODE;
      } else {
        process.env.TM_IMPACT_TRACKING_MODE =
          previousMode;
      }

      if (previousLegacy === undefined) {
        delete process.env.TM_IMPACT_TRACKING_ENABLED;
      } else {
        process.env.TM_IMPACT_TRACKING_ENABLED =
          previousLegacy;
      }
    }
  }
);

test(
  'Ticketmaster outbound can be forced direct or affiliate for emergency operations',
  async () => {
    const previousMode =
      process.env.TM_IMPACT_TRACKING_MODE;

    try {
      process.env.TM_IMPACT_TRACKING_MODE =
        'direct';

      const directModule =
        await import(
          `${moduleUrl.href}?mode=direct-explicit`
        );

      const directResponse =
        await directModule.handler(event);

      assert.equal(
        directResponse.statusCode,
        302
      );

      assert.equal(
        directResponse.headers.Location,
        target
      );

      process.env.TM_IMPACT_TRACKING_MODE =
        'affiliate';

      const affiliateModule =
        await import(
          `${moduleUrl.href}?mode=affiliate-explicit`
        );

      const affiliateResponse =
        await affiliateModule.handler(event);

      const affiliateUrl =
        new URL(
          affiliateResponse.headers.Location
        );

      assert.equal(
        affiliateResponse.statusCode,
        302
      );

      assert.equal(
        affiliateUrl.hostname,
        'ticketmaster.evyy.net'
      );

      assert.equal(
        affiliateUrl.pathname,
        '/c/7218577/1958979/23901'
      );

      assert.equal(
        affiliateUrl.searchParams.get('u'),
        target
      );

      assert.equal(
        affiliateUrl.searchParams.get('subId1'),
        'events_page'
      );

      assert.equal(
        affiliateUrl.searchParams.get('subId2'),
        'event_card'
      );

      assert.equal(
        affiliateUrl.searchParams.get('subId3'),
        '123456'
      );
    } finally {
      if (previousMode === undefined) {
        delete process.env.TM_IMPACT_TRACKING_MODE;
      } else {
        process.env.TM_IMPACT_TRACKING_MODE =
          previousMode;
      }
    }
  }
);


test('standard browser mode preserves valid original feed links, maps deep links and never fetches Impact from Netlify', async () => {
  const previousMode = process.env.TM_IMPACT_TRACKING_MODE;
  const previousFetch = globalThis.fetch;
  let fetchCalls = 0;
  try {
    process.env.TM_IMPACT_TRACKING_MODE = 'standard';
    globalThis.fetch = async () => {
      fetchCalls++;
      throw new Error('Standard browser mode must never fetch an affiliate URL');
    };
    const { handler } = await import(`${moduleUrl.href}?mode=standard-browser-candidate`);
    const request = async (to, cc, extra = {}) => {
      const response = await handler({ httpMethod: 'GET', queryStringParameters: { to, cc, ...extra } });
      assert.equal(response.statusCode, 302);
      assert.equal(response.headers['Cache-Control'], 'no-store');
      return response.headers.Location;
    };
    const markets = [
      ['CZ', 'ticketmaster.cz', '1958979', '23901'],
      ['GB', 'ticketmaster.co.uk', '2038758', '24023'],
      ['GB', 'ticketweb.uk', '2038758', '24023'],
      ['AT', 'ticketmaster.at', '2038762', '23895'],
      ['DE', 'ticketmaster.de', '2038753', '23890'],
      ['PL', 'ticketmaster.pl', '2038764', '23896'],
      ['IE', 'ticketmaster.ie', '2038752', '23889'],
      ['FR', 'ticketmaster.fr', '2038754', '23891'],
      ['NL', 'ticketmaster.nl', '2038751', '23888'],
      ['BE', 'ticketmaster.be', '2038757', '23894'],
      ['IT', 'ticketmaster.it', '2038766', '23899'],
      ['ES', 'ticketmaster.es', '2038750', '23886'],
      ['DK', 'ticketmaster.dk', '2038756', '23893'],
      ['CH', 'ticketmaster.ch', '2038765', '23898'],
      ['NO', 'ticketmaster.no', '2038767', '23900'],
      ['SE', 'ticketmaster.se', '2038747', '23885'],
      ['FI', 'ticketmaster.fi', '2038755', '23892']
    ];
    for (const [country, host, asset, program] of markets) {
      const destination = `https://www.${host}/event/example/123?offer=two%20seats&price=100%25`;
      const base = `https://ticketmaster.evyy.net/c/7218577/${asset}/${program}`;
      const original = `${base}?u=${encodeURIComponent(destination)}&utm_medium=affiliate`;
      assert.equal(await request(original, country), original);
      const built = new URL(await request(destination, country));
      assert.equal(built.origin, 'https://ticketmaster.evyy.net');
      assert.equal(built.pathname, `/c/7218577/${asset}/${program}`);
      assert.deepEqual([...built.searchParams.keys()], ['u']);
      const decoded = new URL(built.searchParams.get('u'));
      assert.equal(decoded.searchParams.get('offer'), 'two seats');
      assert.equal(decoded.searchParams.get('price'), '100%');
      assert.equal(new URL(original).searchParams.get('u'), destination);
    }
    const at = 'https://www.ticketmaster.at/event/example/123';
    const atBase = 'https://ticketmaster.evyy.net/c/7218577/2038762/23895';
    const validAT = `${atBase}?u=${encodeURIComponent(at)}`;
    assert.equal(await request(validAT, 'AT', { source: 'homepage', impacttest: '1' }), validAT);
    assert.equal(await request(validAT + '&impacttest=1', 'AT'), at);
    assert.equal(await request(validAT + '&level=1', 'AT'), at);
    assert.equal(await request(validAT + '&u=' + encodeURIComponent('https://example.com/'), 'AT'), at);
    assert.equal(await request(validAT + '&unknown_brand_metadata=keep', 'AT'), at);
    assert.equal(await request(validAT.replace('/7218577/', '/123456/'), 'AT'), at);
    assert.equal(await request(validAT, 'CZ'), 'https://www.ticketmaster.cz/');
    assert.equal(await request('https://www.ticketmaster.at:444/event/test', 'AT'), 'https://www.ticketmaster.at/');
    assert.equal(await request('https://user@www.ticketmaster.at/event/test', 'AT'), 'https://www.ticketmaster.at/');
    assert.equal(await request('https://example.com/event/test', 'AT'), 'https://www.ticketmaster.at/');
    assert.equal(await request('https://www.ticketmaster.at.evil.example/event/test', 'AT'), 'https://www.ticketmaster.at/');
    const cz = 'https://www.ticketmaster.cz/event/example/123';
    const old = 'https://ticketmaster.evyy.net/c/7218577/2038768/23901?u=' + encodeURIComponent(cz) + '&utm_medium=affiliate';
    assert.equal(await request(old, 'CZ'), old.replace('/2038768/', '/1958979/'));
    assert.equal(await request('https://www.universe.com/events/example', 'GB'), 'https://www.universe.com/events/example');
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousMode === undefined) delete process.env.TM_IMPACT_TRACKING_MODE;
    else process.env.TM_IMPACT_TRACKING_MODE = previousMode;
  }
});


test('default and legacy enabled modes use standard browser routing; legacy disabled is direct', async () => {
  const priorMode = process.env.TM_IMPACT_TRACKING_MODE;
  const priorLegacy = process.env.TM_IMPACT_TRACKING_ENABLED;
  const priorFetch = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async () => { calls++; throw new Error('No server tracking permitted'); };
    const original = 'https://ticketmaster.evyy.net/c/7218577/2038758/24023?u=' +
      encodeURIComponent('https://theatre.ticketmaster.co.uk/book/example/?offer=two%20seats#date=2026-12-08&perf=example') +
      '&utm_medium=affiliate';
    const request = { httpMethod: 'GET', queryStringParameters: { to: original, cc: 'GB' } };
    for (const [mode, legacy, label] of [
      [undefined, undefined, 'default'],
      [undefined, 'true', 'legacy-enabled'],
      ['adaptive', undefined, 'legacy-adaptive'],
      ['standard', 'false', 'explicit-standard']
    ]) {
      if (mode === undefined) delete process.env.TM_IMPACT_TRACKING_MODE;
      else process.env.TM_IMPACT_TRACKING_MODE = mode;
      if (legacy === undefined) delete process.env.TM_IMPACT_TRACKING_ENABLED;
      else process.env.TM_IMPACT_TRACKING_ENABLED = legacy;
      const { handler } = await import(`${moduleUrl.href}?release=${label}`);
      const result = await handler(request);
      assert.equal(result.statusCode, 302);
      assert.equal(result.headers.Location, original, label);
      assert.equal(result.headers['Cache-Control'], 'no-store');
    }
    delete process.env.TM_IMPACT_TRACKING_MODE;
    process.env.TM_IMPACT_TRACKING_ENABLED = 'false';
    const { handler } = await import(`${moduleUrl.href}?release=legacy-disabled`);
    const result = await handler(request);
    const direct = new URL(result.headers.Location);
    const expected = new URL(new URL(original).searchParams.get('u'));
    assert.equal(direct.origin, expected.origin);
    assert.equal(direct.pathname, expected.pathname);
    assert.equal(direct.searchParams.toString(), expected.searchParams.toString());
    assert.equal(direct.hash, expected.hash);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = priorFetch;
    if (priorMode === undefined) delete process.env.TM_IMPACT_TRACKING_MODE;
    else process.env.TM_IMPACT_TRACKING_MODE = priorMode;
    if (priorLegacy === undefined) delete process.env.TM_IMPACT_TRACKING_ENABLED;
    else process.env.TM_IMPACT_TRACKING_ENABLED = priorLegacy;
  }
});

// Expected snapshot of the 20 active legacy routes on 2026-12-13.
// Do not replace these assertions with a loop over the implementation's own data.
const legacyRoutes = [
  ["eros-ramazzotti","https://www.ticketmaster.cz/event/eros-ramazzotti-una-storia-importante-tickets/1671836439","Z698xZu0Z16v_sOU8y","CZ","ig_story","story_link"],
  ["night-of-the-jumps-freestyle-mx-world-championship","https://www.ticketmaster.de/event/night-of-the-jumps-freestyle-mx-world-championship-tickets/1130441386","1130441386","DE","ig_story","story_link"],
  ["event-Z698xZu0Z1kfbOyZv","https://www.ticketmaster.cz/event/eric-johnson-texaphonic-europe-tour-2026-vstupenky/518839001","Z698xZu0Z1kfbOyZv","CZ","ig_story","story_link"],
  ["event-518839001","https://www.ticketmaster.cz/event/eric-johnson-texaphonic-europe-tour-2026-vstupenky/518839001","518839001","CZ","ig_story","story_link"],
  ["cirque-du-soleil-alize","https://www.ticketmaster.de/event/cirque-du-soleil-alize-tickets/1649065315","1649065315","DE","ig_story","story_link"],
  ["event-1734180958","https://www.ticketmaster.cz/event/zz-top-vstupenky/1734180958","1734180958","CZ","ig_story","story_link"],
  ["1gy5a-mamma-mia-the-party","https://theatre.ticketmaster.co.uk/book/1GY5A-mamma-mia-the-party/","1GY5A-mamma-mia-the-party","GB","ig_story","story_link"],
  ["event-1439307617","https://www.ticketmaster.cz/event/judas-priest-vstupenky/1439307617","1439307617","CZ","ig_story","story_link"],
  ["event-57481343","https://www.ticketmaster.cz/event/prague-lions-vs-nordic-storm--americky-fotbal-a-fanzona-v-praze-vstupenky/57481343","57481343","CZ","ig_story","story_link"],
  ["event-1773640902","https://www.ticketmaster.cz/event/tattoo-convention-prague-2026-nedele-2452026--vstupenky/1773640902","1773640902","CZ","ig_story","story_link"],
  ["event-1143445342","https://www.ticketmaster.cz/event/ne-yo--akon-nights-like-this-tour-2026-vstupenky/1143445342","1143445342","CZ","ig_story","story_link"],
  ["event-929622841","https://www.ticketmaster.cz/event/diana-ross-in-motion-tour-vstupenky/929622841","929622841","CZ","ig_story","story_link"],
  ["event-970934490","https://www.ticketmaster.cz/event/andre-rieu-in-prague-2026-vstupenky/970934490","970934490","CZ","ig_story","story_link"],
  ["event-1773906550","https://www.ticketmaster.cz/event/metalfest-open-air-2026-celofestivalova-vstupenka-5-762026-vstupenky/1773906550","1773906550","CZ","ig_story","story_link"],
  ["event-1298739589","https://www.ticketmaster.cz/event/bryan-adams-bare-bones-vstupenky/1298739589","1298739589","CZ","ig_story","story_link"],
  ["event-856557635","https://www.ticketmaster.cz/event/1000mods-vstupenky/856557635","856557635","CZ","ig_story","story_link"],
  ["event-741921284","https://www.ticketmaster.cz/event/new-model-army-vstupenky/741921284","741921284","CZ","ig_story","story_link"],
  ["event-1900670727","https://www.ticketmaster.cz/event/emeli-sande-live-in-prague-vstupenky/1900670727","1900670727","CZ","ig_story","story_link"],
  ["haevn-terra-nova-tour","https://www.ticketmaster.at/event/haevn-terra-nova-tour-tickets/1156236490","1156236490","AT","ig_story","story_link"],
  ["cirque-du-soleil-alize-2","https://www.ticketmaster.de/event/cirque-du-soleil-alize-tickets/458185163","458185163","DE","ig_story","story_link"],
];

test('all 20 legacy shortlinks retain their destinations and use standard browser routing without any upstream fetch', async () => {
  const priorMode = process.env.TM_IMPACT_TRACKING_MODE;
  const priorLegacy = process.env.TM_IMPACT_TRACKING_ENABLED;
  const priorFetch = globalThis.fetch;
  let calls = 0;
  try {
    delete process.env.TM_IMPACT_TRACKING_MODE;
    delete process.env.TM_IMPACT_TRACKING_ENABLED;
    globalThis.fetch = async () => {
      calls++;
      throw new Error('Legacy shortlinks and standard outbound must not fetch upstream');
    };
    const go = await import('../netlify/functions/go.js');
    const { handler } = await import(`${moduleUrl.href}?release=static-shortlinks`);
    const markets = {
      CZ: '1958979/23901', DE: '2038753/23890',
      GB: '2038758/24023', AT: '2038762/23895'
    };
    assert.equal(legacyRoutes.length, 20);
    for (const [slug, to, eid, cc, source, placement] of legacyRoutes) {
      const first = await go.handler({
        httpMethod: 'GET', path: '/go/' + slug,
        queryStringParameters: { slug, to: 'https://example.com/', cc: 'US' }
      });
      assert.equal(first.statusCode, 302, slug);
      assert.equal(first.headers['Cache-Control'], 'no-store');
      const outbound = new URL(first.headers.Location, 'https://preview.example');
      assert.equal(outbound.origin, 'https://preview.example');
      assert.equal(outbound.pathname, '/.netlify/functions/tmOutbound');
      assert.deepEqual(Object.fromEntries(outbound.searchParams), { to, eid, cc, source, placement }, slug);
      const second = await handler({
        httpMethod: 'GET', queryStringParameters: Object.fromEntries(outbound.searchParams)
      });
      assert.equal(second.statusCode, 302, slug);
      const affiliate = new URL(second.headers.Location);
      assert.equal(affiliate.origin, 'https://ticketmaster.evyy.net', slug);
      assert.equal(affiliate.pathname, '/c/7218577/' + markets[cc], slug);
      assert.equal(affiliate.searchParams.get('u'), to, slug);
    }
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = priorFetch;
    if (priorMode === undefined) delete process.env.TM_IMPACT_TRACKING_MODE;
    else process.env.TM_IMPACT_TRACKING_MODE = priorMode;
    if (priorLegacy === undefined) delete process.env.TM_IMPACT_TRACKING_ENABLED;
    else process.env.TM_IMPACT_TRACKING_ENABLED = priorLegacy;
  }
});

test('legacy shortlink normalization, unknown slugs and unsupported methods retain safe behavior', async () => {
  const { handler } = await import('../netlify/functions/go.js');
  const priorFetch = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async () => { calls++; throw new Error('No network'); };
    const first = await handler({ httpMethod: 'GET', path: '/go/EROS-RAMAZZOTTI' });
    assert.equal(first.statusCode, 302);
    assert.equal(new URL(first.headers.Location, 'https://preview.example').searchParams.get('eid'), 'Z698xZu0Z16v_sOU8y');
    for (const slug of ['missing-slug', '__proto__', 'constructor', '']) {
      const response = await handler({ httpMethod: 'GET', path: '/go/' + slug, queryStringParameters: { slug, to: 'https://example.com/' } });
      assert.equal(response.statusCode, 302);
      assert.equal(response.headers.Location, 'https://ajsee.cz/events');
      assert.equal(response.headers['Cache-Control'], 'no-store');
    }
    const post = await handler({ httpMethod: 'POST', path: '/go/eros-ramazzotti' });
    assert.equal(post.statusCode, 405);
    assert.equal(JSON.parse(post.body).error, 'Method not allowed');
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = priorFetch;
  }
});

test('robots reach the same event without an affiliate link and people keep it', async () => {
  const { isAutomatedVisitor } = await import('../shared/automated-visitor.js');
  const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
  const safari = version => `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${version} Mobile/15E148 Safari/604.1`;
  const click = { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate' };
  for (const [headers, robot] of [
    [{ 'user-agent': chrome, ...click }, false], [{ 'User-Agent': chrome, 'Sec-Fetch-Site': 'none' }, false],
    [{ 'user-agent': chrome }, true], [{ 'user-agent': chrome, ...click, 'sec-purpose': 'prefetch' }, true],
    [{ 'user-agent': safari('15.6') }, false], [{ 'user-agent': safari('27.2') }, true], [{ 'user-agent': safari('27.2'), ...click }, false],
    [{ 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS]' }, false],
    [{ 'user-agent': 'Mozilla/5.0 (Linux; Android 13; CUBOT X70) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36', ...click }, false],
    [{ 'user-agent': chrome + ' (compatible; meta-externalagent/1.1)', ...click }, true], [{ 'user-agent': 'Mozilla/5.0 (compatible; ExaSearchBot/1.0)' }, true],
    [{ 'user-agent': '' }, true], [undefined, false]
  ]) assert.equal(isAutomatedVisitor(headers), robot, JSON.stringify(headers));
  const { handler } = await import(moduleUrl.href + '?visitors');
  const log = console.info; console.info = () => {};
  try {
    const location = async headers => (await handler({ ...event, headers })).headers.Location;
    assert.equal(new URL(await location({ 'user-agent': chrome, ...click })).hostname, 'ticketmaster.evyy.net');
    assert.equal(await location({ 'user-agent': chrome }), target);
  } finally { console.info = log; }
});

test('UK sport sold on Ticketmaster club platforms opens the event, not the home page', async () => {
  const { handler } = await import(moduleUrl.href + '?sport'), log = console.warn; console.warn = () => {};
  try {
    const location = async to => (await handler({ httpMethod: 'GET', queryStringParameters: { to, cc: 'GB' } })).headers.Location;
    const club = 'https://www.eticketing.co.uk/saracens/EDP/Event/Index/561';
    assert.equal(await location('https://ticketmaster.evyy.net/c/7218577/2038758/24023?u=' + encodeURIComponent(club + '?utm_source=Ticketmaster') + '&utm_medium=affiliate'), club);
    assert.equal(await location('https://eurohockey27.tmtickets.co.uk/EDP/Event/Index/10'), 'https://eurohockey27.tmtickets.co.uk/EDP/Event/Index/10');
    for (const bad of ['https://eticketing.co.uk.example.com/', 'https://noteticketing.co.uk/']) assert.equal(await location(bad), 'https://www.ticketmaster.co.uk/');
  } finally { console.warn = log; }
});
