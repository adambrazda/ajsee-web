import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import sharp from 'sharp';
import { JSDOM } from 'jsdom';
import { HOME_HERO_PHOTOS, homeHeroPhotoText } from '../src/home-hero-photos.js';
import { initHomeHeroPhoto, heroPhotoSrcset, updateHomeHeroLabels } from '../src/home-hero.js';

const home = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const createPage = () => new JSDOM(home, { url: 'https://ajsee.cz/' });

test('all ten photographs have valid responsive assets, distinct IDs, credits and six-language descriptions', async () => {
  assert.equal(HOME_HERO_PHOTOS.length, 10);
  assert.equal(new Set(HOME_HERO_PHOTOS.map(photo => photo.id)).size, 10);
  assert.deepEqual(HOME_HERO_PHOTOS.reduce((counts, photo) => ({ ...counts, [photo.category]: (counts[photo.category] || 0) + 1 }), {}), { theatre: 3, concert: 3, festival: 2, sport: 2 });
  const placeholder = home.match(/src="data:image\/gif;base64,([^"]+)"/)[1];
  const pixel = await sharp(Buffer.from(placeholder, 'base64')).metadata();
  assert.equal(pixel.width, 1);
  assert.equal(pixel.height, 1);
  await sharp(Buffer.from(placeholder, 'base64')).raw().toBuffer();
  for (const photo of HOME_HERO_PHOTOS) {
    assert.ok(photo.author && photo.source);
    for (const width of [640, 1200]) {
      const file = new URL(`../public/images/home-hero/${photo.id}-${width}.webp`, import.meta.url);
      assert.ok(fs.statSync(file).size > 1024);
      const meta = await sharp(fs.readFileSync(file)).metadata();
      assert.equal(meta.width, width);
      assert.equal(meta.height, Math.round(width / 1.2));
      await sharp(fs.readFileSync(file)).raw().toBuffer();
    }
    for (const lang of ['cs', 'en', 'de', 'sk', 'pl', 'hu']) {
      const text = homeHeroPhotoText(photo, lang);
      assert.ok(text.alt && text.caption && text.credit.includes(photo.author));
      assert.ok(photo.alt[lang]);
    }
  }
});

test('source HTML provides a real desktop image and matching credit without JavaScript', () => {
  const page = createPage();
  const figure = page.window.document.querySelector('[data-home-hero-photo]');
  const photo = HOME_HERO_PHOTOS[0];
  assert.equal(figure.dataset.photoId, photo.id);
  assert.equal(figure.querySelector('source').srcset, heroPhotoSrcset(photo));
  assert.equal(figure.querySelector('source').media, '(min-width: 761px)');
  assert.equal(figure.querySelector('img').alt, photo.alt.cs);
  assert.equal(figure.querySelector('[data-home-hero-credit]').textContent, 'Foto: Oya Canli');
  assert.equal(figure.querySelector('noscript'), null);
  page.window.close();
});

test('each approved photo can render localized metadata, without changing its responsive candidates', () => {
  const page = createPage();
  const figure = page.window.document.querySelector('[data-home-hero-photo]');
  for (const photo of HOME_HERO_PHOTOS) {
    const source = figure.querySelector('source');
    source.srcset = heroPhotoSrcset(photo);
    for (const lang of ['cs','en','de','sk','pl','hu']) {
      updateHomeHeroLabels(figure, photo, lang);
      const text = homeHeroPhotoText(photo, lang);
      assert.equal(figure.querySelector('img').alt, text.alt);
      assert.equal(figure.querySelector('[data-home-hero-caption]').textContent, text.caption);
      assert.equal(figure.querySelector('[data-home-hero-credit]').textContent, text.credit);
      const link = figure.querySelector('[data-home-hero-credit] a');
      assert.equal(link.getAttribute('href'), photo.source.startsWith('https://') || lang === 'cs' ? photo.source : '/' + lang + photo.source);
      assert.equal(link.getAttribute('target'), photo.source.startsWith('https://') ? '_blank' : null);
      assert.equal(source.srcset, heroPhotoSrcset(photo));
    }
  }
  page.window.close();
});

test('runtime never rotates or touches storage, even after repeated initialization or reload', () => {
  for (let i=0; i<2; i++) {
    const page = createPage();
    const doc = page.window.document;
    const figure = doc.querySelector('[data-home-hero-photo]');
    const before = figure.querySelector('source').srcset;
    Object.defineProperty(page.window, 'sessionStorage', { get() { throw Error('storage must not be used'); } });
    initHomeHeroPhoto(doc);
    initHomeHeroPhoto(doc);
    assert.equal(figure.dataset.photoId, HOME_HERO_PHOTOS[0].id);
    assert.equal(figure.querySelector('source').srcset, before);
    page.window.close();
  }
});

test('language changes update the existing photo labels and localized credit link', async () => {
  const page = createPage();
  const doc = page.window.document;
  const figure = doc.querySelector('[data-home-hero-photo]');
  initHomeHeroPhoto(doc);
  const before = figure.querySelector('source').srcset;
  doc.documentElement.lang = 'hu';
  await Promise.resolve();
  assert.equal(figure.querySelector('source').srcset, before);
  assert.equal(figure.querySelector('img').alt, HOME_HERO_PHOTOS[0].alt.hu);
  assert.equal(figure.querySelector('[data-home-hero-credit] a').getAttribute('href'), '/hu' + HOME_HERO_PHOTOS[0].source);
  page.window.close();
});

test('a failed selected image restores the original approved photo and matching credit only once', () => {
  const page = createPage();
  const doc = page.window.document;
  const figure = doc.querySelector('[data-home-hero-photo]');
  const selected = HOME_HERO_PHOTOS[1];
  figure.dataset.photoId = selected.id;
  figure.querySelector('source').srcset = heroPhotoSrcset(selected);
  updateHomeHeroLabels(figure, selected, 'cs');
  initHomeHeroPhoto(doc);
  figure.querySelector('img').dispatchEvent(new page.window.Event('error'));
  assert.equal(figure.dataset.photoId, HOME_HERO_PHOTOS[0].id);
  assert.match(figure.querySelector('source').srcset, /standing-ovation-oya-canli.jpg$/);
  assert.equal(figure.querySelector('[data-home-hero-credit]').textContent, 'Foto: Oya Canli');
  const before = figure.querySelector('source').srcset;
  figure.querySelector('img').dispatchEvent(new page.window.Event('error'));
  assert.equal(figure.querySelector('source').srcset, before);
  page.window.close();
});

test('hero photo caption and credit meet normal-text contrast in both themes and identify links without color alone', () => {
  const scss = fs.readFileSync(new URL('../src/styles/partials/_home-premium.scss', import.meta.url), 'utf8');
  const luminance = hex => {
    const channels = hex.match(/[a-f0-9]{2}/gi).map(value => parseInt(value, 16) / 255)
      .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
    return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
  };
  const caption = scss.match(/\.home-hero-photo figcaption\s*\{([^}]+)\}/)[1];
  const foreground = caption.match(/color:\s*var\(--home-([a-z-]+)\)/)[1];
  for (const theme of ['light', 'dark']) {
    const palette = scss.match(new RegExp('@mixin home-' + theme + '\\s*\\{([^}]+)\\}'))[1];
    const color = key => luminance(palette.match(new RegExp('--home-' + key + ': #([a-f0-9]{6})\\b', 'i'))[1]);
    const [low, high] = [color(foreground), color('bg')].sort((a, b) => a - b);
    assert.ok((high + .05) / (low + .05) >= 4.5, theme + ': caption contrast');
  }
  const link = scss.match(/\.home-hero-photo figcaption a\s*\{([^}]+)\}/)[1];
  assert.match(link, /color:\s*inherit/);
  assert.match(link, /text-decoration:\s*underline/);
});
