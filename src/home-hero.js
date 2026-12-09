import { HOME_HERO_PHOTOS, homeHeroPhotoText } from './home-hero-photos.js';
import { buildLocalizedPath } from './utils/localized-path.js';

export function heroPhotoSrcset(photo) {
  return `/images/home-hero/${photo.id}-640.webp 640w, /images/home-hero/${photo.id}-1200.webp 1200w`;
}

export function updateHomeHeroLabels(figure, photo, language) {
  const doc = figure.ownerDocument;
  const text = homeHeroPhotoText(photo, language);
  figure.querySelector('img').alt = text.alt;
  figure.querySelector('[data-home-hero-caption]').textContent = text.caption;
  const credit = figure.querySelector('[data-home-hero-credit]');
  const link = doc.createElement('a');
  const external = photo.source.startsWith('https://');
  const lang = String(language || 'cs').toLowerCase().split(/[-_]/)[0];
  link.href = external ? photo.source : buildLocalizedPath(photo.source, lang);
  link.textContent = text.credit;
  if (external) {
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }
  credit.replaceChildren(link);
}

export function initHomeHeroPhoto(doc = document) {
  const figure = doc.querySelector('[data-home-hero-photo]');
  if (!figure || figure.dataset.photoInitialized === 'true') return;
  const image = figure.querySelector('img');
  const source = figure.querySelector('source');
  let activePhoto = HOME_HERO_PHOTOS.find(photo => photo.id === figure.dataset.photoId);
  if (!activePhoto || !image || !source) return;
  figure.dataset.photoInitialized = 'true';
  let usedOriginalFallback = false;
  const updateLabels = () => updateHomeHeroLabels(figure, activePhoto, doc.documentElement.lang);
  const recover = () => {
    if (usedOriginalFallback) return;
    usedOriginalFallback = true;
    activePhoto = HOME_HERO_PHOTOS[0];
    figure.dataset.photoId = activePhoto.id;
    updateLabels();
    source.srcset = '/uploads/reviews/jesus-christ-superstar-london-2026/jesus-christ-superstar-standing-ovation-oya-canli.jpg';
  };
  image.addEventListener('error', recover);
  // Handle an error that occurred before the module was evaluated.
  if (image.complete && image.naturalWidth === 0 && image.currentSrc && !image.currentSrc.startsWith('data:')) recover();
  new doc.defaultView.MutationObserver(updateLabels).observe(doc.documentElement, { attributes: true, attributeFilter: ['lang'] });
  // No image assignment, storage access, random selection or visibility gate on a normal load.
  // Labels are already in the HTML; update only if the locale has changed.
  if (image.alt !== homeHeroPhotoText(activePhoto, doc.documentElement.lang).alt) updateLabels();
}

if (typeof document !== 'undefined') initHomeHeroPhoto();
