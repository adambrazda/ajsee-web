import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const root = new URL('../', import.meta.url);
const languages = ['cs', 'en', 'de', 'sk', 'pl', 'hu'];

const readJson = path => JSON.parse(fs.readFileSync(new URL(path, root), 'utf8'));

test('all six languages expose independent analytics and marketing consent copy', () => {
  for (const language of languages) {
    const locale = readJson(`src/locales/${language}.json`);
    const banner = locale['cookie-banner'];
    for (const key of ['analyticsTitle', 'allowAnalytics', 'marketingTitle', 'marketingText', 'allowMarketing']) {
      assert.equal(typeof banner[key], 'string', `${language}: ${key}`);
      assert.ok(banner[key].trim(), `${language}: ${key} must not be empty`);
    }
  }
});

test('cookie and privacy policies describe consent-gated Google Ads in every language', () => {
  for (const language of languages) {
    const cookies = readJson(`src/locales/${language}/cookies-policy.json`).cookies;
    const privacy = readJson(`src/locales/${language}/privacy-policy.json`).privacy;
    assert.match(cookies.types.cards['5'].text, /Google Ads/);
    assert.match(`${cookies.tools.items['6'].label} ${cookies.tools.items['6'].text}`, /Google Ads/);
    assert.match(privacy.purposes.cards['8'].text, /Google Ads/);
    assert.match(privacy.cookies.items['6'], /Google Ads/);
  }
});

test('source policy pages render the new localized policy keys', () => {
  const cookies = fs.readFileSync(new URL('cookies-policy.html', root), 'utf8');
  const privacy = fs.readFileSync(new URL('privacy-policy.html', root), 'utf8');
  assert.match(cookies, /data-i18n-key="cookies\.types\.cards\.5\.title"/);
  assert.match(cookies, /data-i18n-key="cookies\.tools\.items\.6\.label"/);
  assert.match(privacy, /data-i18n-key="privacy\.purposes\.cards\.8\.title"/);
  assert.match(privacy, /data-i18n-key="privacy\.cookies\.items\.6"/);
});

const fontDisclosure = {
  "cs": {
    "sentence": "Písma používaná na webu AJSEE načítáme z vlastní domény, bez požadavků na externí službu poskytující písma.",
    "date": "3. prosince 2026"
  },
  "en": {
    "sentence": "The fonts used on the AJSEE website are served from our own domain, without requests to an external font service.",
    "date": "3 December 2026"
  },
  "de": {
    "sentence": "Die auf der AJSEE-Website verwendeten Schriftarten werden über unsere eigene Domain geladen, ohne Anfragen an einen externen Schriftartendienst.",
    "date": "3. Dezember 2026"
  },
  "sk": {
    "sentence": "Písma používané na webe AJSEE načítavame z vlastnej domény bez požiadaviek na externú službu poskytujúcu písma.",
    "date": "3. decembra 2026"
  },
  "pl": {
    "sentence": "Czcionki używane na stronie AJSEE są ładowane z naszej własnej domeny, bez wysyłania żądań do zewnętrznej usługi udostępniającej czcionki.",
    "date": "3 grudnia 2026 r."
  },
  "hu": {
    "sentence": "Az AJSEE webhelyén használt betűtípusok a saját domainünkről töltődnek be, külső betűtípus-szolgáltatás felé küldött kérések nélkül.",
    "date": "2026. december 3."
  }
};

test('privacy policies use local font disclosure and retain other processor information', () => {
  for (const language of languages) {
    const src = readJson('src/locales/'+language+'/privacy-policy.json');
    const pub = readJson('public/locales/'+language+'/privacy-policy.json');
    const expected = fontDisclosure[language];
    for (const dictionary of [src,pub]) {
      const {features,hero} = dictionary.privacy;
      assert.doesNotMatch(JSON.stringify(dictionary),/Google Fonts/i,language);
      assert.ok(features.processors.includes(expected.sentence),language);
      assert.equal(hero.updatedDate,expected.date,language);
      for (const name of ['Netlify','OpenAI','Zoho Mail','Cloudflare Turnstile']) {
        assert.ok(features.processors.includes(name),language+': '+name);
      }
    }
    assert.equal(src.privacy.features.processors,pub.privacy.features.processors,language);
  }
  const html = fs.readFileSync(new URL('privacy-policy.html',root),'utf8');
  assert.doesNotMatch(html,/Google Fonts/i);
  assert.ok(html.includes(fontDisclosure.cs.sentence));
  assert.ok(html.includes(fontDisclosure.cs.date));
});

test('policy dates agree with sitemap registry, source and public dictionaries in all six languages', () => {
  const { localizedPages } = readJson('content/seo-updates.json');
  for (const language of languages) {
    for (const kind of ['privacy', 'cookies']) {
      const policy = kind + '-policy';
      const route = language === 'cs' ? '/' + policy : '/' + language + '/' + policy + '/';
      assert.equal(localizedPages[route], '2026-12-03', route);
      const expected = fontDisclosure[language].date;
      for (const directory of ['src', 'public']) {
        const dictionary = readJson(directory + '/locales/' + language + '/' + policy + '.json');
        assert.equal(dictionary[kind].hero.updatedDate, expected, directory + ': ' + route);
      }
    }
  }
  const html = fs.readFileSync(new URL('cookies-policy.html', root), 'utf8');
  assert.match(html, /data-i18n-key="cookies\.hero\.updatedDate">3\. prosince 2026<\/strong>/);
});
