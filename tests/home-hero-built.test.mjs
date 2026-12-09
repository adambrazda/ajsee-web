import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { HOME_HERO_PHOTOS, homeHeroPhotoText } from '../src/home-hero-photos.js';
import { heroPhotoSrcset } from '../src/home-hero.js';

test('all six built homepages contain the same real responsive desktop photograph and localized labels before JavaScript', async () => {
  let selected;
  for (const lang of ['cs','en','de','sk','pl','hu']) {
    const file = lang === 'cs' ? 'dist/index.html' : 'dist/' + lang + '/index.html';
    const dom = new JSDOM(await fs.readFile(file,'utf8'));
    try {
      const doc = dom.window.document;
      const figures = doc.querySelectorAll('[data-home-hero-photo]');
      assert.equal(figures.length,1,file);
      const figure = figures[0];
      const photo = HOME_HERO_PHOTOS.find(p => p.id === figure.dataset.photoId);
      assert.ok(photo,file);
      selected ??= photo.id;
      assert.equal(photo.id,selected,file);
      const picture = figure.querySelector('picture');
      assert.deepEqual([...picture.children].map(c=>c.localName),['source','img'],file);
      const [source,image] = picture.children;
      assert.equal(source.media,'(min-width: 761px)',file);
      assert.equal(source.sizes,'(max-width: 1100px) 38vw, (max-width: 1260px) 42vw, 486px',file);
      assert.equal(source.srcset,heroPhotoSrcset(photo),file);
      assert.match(image.getAttribute('src'),/^data:image\/gif;base64,/,file);
      assert.equal(image.getAttribute('fetchpriority'),'high',file);
      assert.equal(image.getAttribute('loading'),'eager',file);
      assert.equal(image.getAttribute('width'),'1200',file);
      assert.equal(image.getAttribute('height'),'1000',file);
      const text = homeHeroPhotoText(photo,lang);
      assert.equal(image.alt,text.alt,file);
      assert.equal(figure.querySelector('[data-home-hero-caption]').textContent,text.caption,file);
      const credit = figure.querySelector('[data-home-hero-credit] a');
      assert.equal(credit.textContent,text.credit,file);
      assert.equal(credit.getAttribute('href'),photo.source.startsWith('https://') || lang==='cs' ? photo.source : '/'+lang+photo.source,file);
      assert.equal(figure.querySelector('noscript'),null,file);
      for(const width of [640,1200]) assert.ok((await fs.stat('dist/images/home-hero/'+photo.id+'-'+width+'.webp')).size>1024,file);
    } finally {dom.window.close();}
  }
});
