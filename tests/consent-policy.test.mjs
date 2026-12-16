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

const localeTags = { cs: 'cs-CZ', en: 'en-GB', de: 'de-DE', sk: 'sk-SK', pl: 'pl-PL', hu: 'hu-HU' };
function policyDate(language, kind) {
  const { localizedPages } = readJson('content/seo-updates.json');
  const policy = kind + '-policy';
  const route = language === 'cs' ? '/' + policy : '/' + language + '/' + policy + '/';
  const iso = localizedPages[route];
  assert.match(iso, /^\d{4}-\d{2}-\d{2}$/, route);
  const date = new Date(iso + 'T00:00:00Z');
  assert.equal(date.toISOString().slice(0, 10), iso, route);
  const display = new Intl.DateTimeFormat(localeTags[language], {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'
  }).format(date);
  return language === 'pl' ? display + ' r.' : display;
}

const fontDisclosure = {
  "cs": {
    "sentence": "Písma používaná na webu AJSEE načítáme z vlastní domény, bez požadavků na externí službu poskytující písma."
  },
  "en": {
    "sentence": "The fonts used on the AJSEE website are served from our own domain, without requests to an external font service."
  },
  "de": {
    "sentence": "Die auf der AJSEE-Website verwendeten Schriftarten werden über unsere eigene Domain geladen, ohne Anfragen an einen externen Schriftartendienst."
  },
  "sk": {
    "sentence": "Písma používané na webe AJSEE načítavame z vlastnej domény bez požiadaviek na externú službu poskytujúcu písma."
  },
  "pl": {
    "sentence": "Czcionki używane na stronie AJSEE są ładowane z naszej własnej domeny, bez wysyłania żądań do zewnętrznej usługi udostępniającej czcionki."
  },
  "hu": {
    "sentence": "Az AJSEE webhelyén használt betűtípusok a saját domainünkről töltődnek be, külső betűtípus-szolgáltatás felé küldött kérések nélkül."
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
      assert.equal(hero.updatedDate,policyDate(language, 'privacy'),language);
      for (const name of ['Netlify','OpenAI','Zoho Mail','Cloudflare Turnstile']) {
        assert.ok(features.processors.includes(name),language+': '+name);
      }
    }
    assert.equal(src.privacy.features.processors,pub.privacy.features.processors,language);
  }
  const html = fs.readFileSync(new URL('privacy-policy.html',root),'utf8');
  assert.doesNotMatch(html,/Google Fonts/i);
  assert.ok(html.includes(fontDisclosure.cs.sentence));
  assert.ok(html.includes(policyDate('cs', 'privacy')));
});

test('policy dates agree with sitemap registry, source and public dictionaries in all six languages', () => {
  for (const language of languages) {
    for (const kind of ['privacy', 'cookies']) {
      const policy = kind + '-policy';
      const route = language === 'cs' ? '/' + policy : '/' + language + '/' + policy + '/';
      const expected = policyDate(language, kind);
      for (const directory of ['src', 'public']) {
        const dictionary = readJson(directory + '/locales/' + language + '/' + policy + '.json');
        assert.equal(dictionary[kind].hero.updatedDate, expected, directory + ': ' + route);
      }
    }
  }
  for (const kind of ['privacy', 'cookies']) {
    const html = fs.readFileSync(new URL(kind + '-policy.html', root), 'utf8');
    const key = kind + '.hero.updatedDate';
    const marker = 'data-i18n-key="' + key + '">';
    assert.ok(html.includes(marker + policyDate('cs', kind) + '</strong>'), key);
  }
});

test('Meta disclosures are complete in all six source/public policy dictionaries and static HTML',()=>{
 for(const lang of languages){
   const cookiePath='locales/'+lang+'/cookies-policy.json',privacyPath='locales/'+lang+'/privacy-policy.json';
   const sourceCookie=readJson('src/'+cookiePath),sourcePrivacy=readJson('src/'+privacyPath);
   assert.deepEqual(readJson('public/'+cookiePath),sourceCookie,lang);
   assert.deepEqual(readJson('public/'+privacyPath),sourcePrivacy,lang);
   const {cookies}=sourceCookie,{privacy}=sourcePrivacy;
   const banner=readJson('src/locales/'+lang+'.json')['cookie-banner'];
   for(const value of [banner.desc,banner.marketingText,cookies.types.cards['5'].text,cookies.tools.items['8'].label,privacy.purposes.cards['8'].text,privacy.cookies.items['7']])assert.match(value,/Meta Pixel/,lang);
   for(const value of ['_fbp','_fbc','90','Meta Platforms Ireland Limited','https://www.facebook.com/privacy/policies/cookies/'])assert.ok(cookies.tools.items['8'].text.includes(value),lang+': '+value);
   for(const value of ['Meta Platforms Ireland Limited','https://www.facebook.com/legal/controller_addendum','https://www.facebook.com/privacy/policy/'])assert.ok(privacy.sharing.p3.includes(value),lang+': '+value);
 }
 const {cookies}=readJson('src/locales/cs/cookies-policy.json'),{privacy}=readJson('src/locales/cs/privacy-policy.json');
 const cookieHtml=fs.readFileSync(new URL('cookies-policy.html',root),'utf8'),privacyHtml=fs.readFileSync(new URL('privacy-policy.html',root),'utf8');
 for(const [html,key,tag,value] of [
   [cookieHtml,'cookies.tools.items.8.label','dt',cookies.tools.items['8'].label],
   [cookieHtml,'cookies.tools.items.8.text','dd',cookies.tools.items['8'].text],
   [cookieHtml,'cookies.types.cards.5.text','p',cookies.types.cards['5'].text],
   [privacyHtml,'privacy.purposes.cards.8.text','p',privacy.purposes.cards['8'].text],
   [privacyHtml,'privacy.cookies.items.7','li',privacy.cookies.items['7']],
   [privacyHtml,'privacy.sharing.p3','p',privacy.sharing.p3]
 ])assert.ok(html.includes('<'+tag+' data-i18n-key="'+key+'">'+value+'</'+tag+'>'),key);
});
