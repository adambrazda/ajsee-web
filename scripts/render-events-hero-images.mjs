import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { JSDOM } from 'jsdom';
import sharp from 'sharp';

// Generate delivery variants from the approved original, not from a new drawing.
// Run after Vite and before language cloning. Source HTML/dev retains the JPEG.
const originalPath = '/images/ajsee-events-eye.jpg';
const original = await fs.readFile('dist' + originalPath);
const metadata = await sharp(original).metadata();
if (metadata.width !== 1254 || metadata.height !== 1254) throw Error('Unexpected Events eye dimensions');
const widths = [256, 352, 512, 704, 1056];
const output = '/images/events-hero';
await fs.mkdir('dist' + output, { recursive: true });
const variants = [];
for (const width of widths) {
  const { data, info } = await sharp(original)
    .resize({ width, withoutEnlargement: true })
    .webp({ quality: 88, effort: 5 })
    .toBuffer({ resolveWithObject: true });
  if (info.width !== width || info.height !== width || data.length >= original.length)
    throw Error('Invalid or oversized Events eye variant: ' + width);
  const hash = createHash('sha256').update(data).digest('hex').slice(0, 16);
  const src = output + '/eye-' + width + '-' + hash + '.webp';
  await fs.writeFile('dist' + src, data);
  variants.push({ src, width, bytes: data.length });
  console.info('[events-hero-images] ' + width + 'w: ' + data.length + ' bytes; original: ' + original.length + ' bytes');
}
const file = 'dist/events.html';
const dom = new JSDOM(await fs.readFile(file, 'utf8'));
try {
  const doc = dom.window.document;
  const images = doc.querySelectorAll('.events-hero-eye');
  const img = images[0];
  const picture = img?.parentElement;
  const mobile = picture?.querySelector('source');
  if (images.length !== 1 || picture?.localName !== 'picture' || img.getAttribute('src') !== originalPath ||
      picture.querySelectorAll('source').length !== 1 ||
      mobile?.getAttribute('media') !== '(max-width: 720px)' ||
      !mobile.getAttribute('srcset')?.startsWith('data:image/gif;') ||
      mobile.nextElementSibling !== img) throw Error('Unexpected Events hero picture structure');
  const responsive = doc.createElement('source');
  responsive.setAttribute('type', 'image/webp');
  responsive.setAttribute('media', '(min-width: 721px)');
  responsive.setAttribute('sizes', '(min-width: 1100px) 352px, 256px');
  responsive.setAttribute('srcset', variants.map(v => v.src + ' ' + v.width + 'w').join(', '));
  img.before(responsive);
  await fs.writeFile(file, dom.serialize());
} finally {
  dom.window.close();
}
