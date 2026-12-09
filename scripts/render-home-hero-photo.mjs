import fs from 'node:fs/promises';
import { randomInt } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { HOME_HERO_PHOTOS } from '../src/home-hero-photos.js';
import { heroPhotoSrcset, updateHomeHeroLabels } from '../src/home-hero.js';

// Select once per build, never on a visitor's device. The same selection is
// used in all languages, including the static no-JS experience.
const photo = HOME_HERO_PHOTOS[randomInt(HOME_HERO_PHOTOS.length)];
for (const width of [640, 1200]) {
  const file = 'dist/images/home-hero/' + photo.id + '-' + width + '.webp';
  if (!(await fs.stat(file)).size) throw Error('Empty home hero asset: ' + file);
}
for (const lang of ['cs', 'en', 'de', 'sk', 'pl', 'hu']) {
  const file = lang === 'cs' ? 'dist/index.html' : 'dist/' + lang + '/index.html';
  const dom = new JSDOM(await fs.readFile(file, 'utf8'));
  try {
    const doc = dom.window.document;
    const figures = doc.querySelectorAll('[data-home-hero-photo]');
    if (figures.length !== 1 || doc.documentElement.lang !== lang) throw Error('Unexpected home hero: ' + file);
    const figure = figures[0];
    const source = figure.querySelector('picture > source');
    const image = figure.querySelector('picture > img');
    if (!source || source.media !== '(min-width: 761px)' || !image?.getAttribute('src')?.startsWith('data:image/gif;'))
      throw Error('Unexpected home hero picture: ' + file);
    figure.dataset.photoId = photo.id;
    source.srcset = heroPhotoSrcset(photo);
    updateHomeHeroLabels(figure, photo, lang);
    await fs.writeFile(file, dom.serialize());
  } finally { dom.window.close(); }
}
console.info('[home-hero-photo] selected ' + photo.id + ' for all six languages');
