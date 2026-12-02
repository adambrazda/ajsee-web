import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const dist = path.resolve('dist');
const fonts = path.join(dist, 'fonts');
const families = {
  'inter': 'Inter',
  'plus-jakarta-sans': 'Plus Jakarta Sans',
  'playfair-display': 'Playfair Display',
  'poppins': 'Poppins'
};

function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* files(file);
    else if (entry.isFile()) yield file;
  }
}

const languages = ['cs','en','de','sk','pl','hu'];
const isEventShell = file => path.dirname(file) === path.join(dist, 'event-detail-assets') && /^[a-z]{2}\.txt$/i.test(path.basename(file));

test('published assets and server-rendered event shells do not contact Google Fonts', () => {
  assert.ok(existsSync(dist), 'build dist before testing');
  const remote = /fonts\.(?:googleapis|gstatic)\.com/i;
  for (const lang of languages) {
    const shell = path.join(dist,'event-detail-assets',lang+'.txt');
    assert.ok(existsSync(shell), 'missing server shell: '+lang);
    assert.match(readFileSync(shell,'utf8'), /<html\b/i, shell);
  }
  const offenders = [...files(dist)]
    .filter(file => /\.(?:html|css|js|mjs)$/i.test(file) || isEventShell(file))
    .filter(file => remote.test(readFileSync(file, 'utf8')));
  assert.deepEqual(offenders, [], 'external font references in built output');
});

test('local CSS, unicode subsets and valid WOFF2 assets are published', () => {
  for (const [slug, family] of Object.entries(families)) {
    const css = readFileSync(path.join(fonts, slug + '.css'), 'utf8');
    assert.ok(css.includes("font-family: '" + family + "'"));
    assert.ok(css.includes('font-display: swap'));
    assert.ok(css.includes('unicode-range:'));
    const references = [...css.matchAll(/url\(\.\/([^)]*\.woff2)\)/g)].map(match => match[1]);
    assert.ok(references.some(file => file.includes('-latin-')));
    assert.ok(references.some(file => file.includes('-latin-ext-')));
    for (const name of references) {
      const file = readFileSync(path.join(fonts, name));
      assert.equal(file.subarray(0, 4).toString('ascii'), 'wOF2', name);
    }
    assert.ok(readFileSync(path.join(fonts, slug + '-LICENSE.txt'), 'utf8').includes('SIL OPEN FONT LICENSE'));
  }
});

test('representative pages inline local font definitions and preload before rendering', () => {
  const cases = {
    'index.html': ['inter', 'plus-jakarta-sans'],
    'events.html': ['inter', 'plus-jakarta-sans'],
    'privacy-policy.html': ['inter', 'plus-jakarta-sans'],
    'londynske-muzikaly/index.html': ['inter', 'plus-jakarta-sans', 'playfair-display'],
    'en/london-musicals/index.html': ['inter', 'plus-jakarta-sans', 'playfair-display']
  };
  for (const [file, slugs] of Object.entries(cases)) {
    const html = readFileSync(path.join(dist, file), 'utf8');
    assert.ok(html.includes('data-ajsee-font-preload'), file + ': missing early font preload');
    assert.ok(html.indexOf('data-ajsee-font-preload') < html.indexOf('</head>'), file + ': preload must be in head');
    for (const slug of slugs) {
      assert.ok(html.includes('data-ajsee-local-fonts="' + slug + '"'), file + ': missing inline ' + slug);
      assert.ok(html.includes('/fonts/' + slug + '-latin-wght-normal.woff2'), file + ': missing Latin ' + slug);
      assert.ok(!html.includes('/fonts/' + slug + '.css'), file + ': blocking font stylesheet remains');
    }
  }
});

test('font preloads reference existing files and use anonymous CORS', () => {
  for (const file of [...files(dist)].filter(file => /\.html$/i.test(file) ||
    isEventShell(file))) {
    const html = readFileSync(file, 'utf8');
    const links = [...html.matchAll(/<link\b[^>]*\bdata-ajsee-font-preload[^>]*>/gi)].map(match => match[0]);
    const hrefs = links.map(link => {
      assert.match(link, /\bcrossorigin=["']anonymous["']/i, file);
      const href = link.match(/\bhref=["']\/fonts\/([^"']+)["']/i)?.[1];
      assert.ok(href && existsSync(path.join(fonts, href)), file + ': missing preloaded file ' + href);
      return href;
    });
    assert.equal(new Set(hrefs).size, hrefs.length, file + ': duplicate font preload');
  }
});

test('built privacy policies and runtime dictionaries match current local-font disclosure in all six languages', () => {
  for (const lang of languages) {
    const locale = JSON.parse(readFileSync(path.resolve('src/locales',lang,'privacy-policy.json'),'utf8'));
    const runtime = JSON.parse(readFileSync(path.join(dist,'locales',lang,'privacy-policy.json'),'utf8'));
    assert.deepEqual(runtime.privacy.features,locale.privacy.features,lang);
    assert.equal(runtime.privacy.hero.updatedDate,locale.privacy.hero.updatedDate,lang);
    const routes = lang === 'cs' ? ['privacy-policy.html','privacy-policy/index.html'] : [lang+'/privacy-policy/index.html'];
    for (const route of routes) {
      const html = readFileSync(path.join(dist,route),'utf8');
      assert.doesNotMatch(html,/Google Fonts/i,route);
      const paragraph = html.match(/<p\b[^>]*data-i18n-key="privacy\.features\.processors"[^>]*>([\s\S]*?)<\/p>/i)?.[1];
      assert.equal(paragraph?.trim(),locale.privacy.features.processors,route);
      const date = html.match(/<strong\b[^>]*data-i18n-key="privacy\.hero\.updatedDate"[^>]*>([\s\S]*?)<\/strong>/i)?.[1];
      assert.equal(date?.trim(),locale.privacy.hero.updatedDate,route);
    }
  }
});

test('review storage disclosure is rendered in both policies for every language',()=>{
  const value=(object,key)=>key.split('.').reduce((result,k)=>result[k],object);
  for(const lang of languages){
    for(const [kind,keys] of [['privacy',['privacy.features.reactionsTitle','privacy.features.reactions']],['cookies',['cookies.tools.items.7.label','cookies.tools.items.7.text','cookies.hero.updatedDate']]]){
      const policy=kind+'-policy';
      const locale=JSON.parse(readFileSync(path.resolve('src/locales',lang,policy+'.json'),'utf8'));
      const runtime=JSON.parse(readFileSync(path.join(dist,'locales',lang,policy+'.json'),'utf8'));
      const routes=lang==='cs'?[policy+'.html',policy+'/index.html']:[lang+'/'+policy+'/index.html'];
      for(const key of keys){
        const expected=value(locale,key);
        assert.equal(value(runtime,key),expected,lang+': '+key);
        for(const route of routes){
          const html=readFileSync(path.join(dist,route),'utf8');
          const start=html.indexOf('data-i18n-key="'+key+'"');
          assert.ok(start>=0,route+': '+key);
          const text=html.slice(html.indexOf('>',start)+1).split('<')[0].trim();
          assert.equal(text,expected,route+': '+key);
        }
      }
    }
  }
});
