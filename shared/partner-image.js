// Colosseum Ticket publishes originals up to several thousand pixels wide. Its
// image server returns smaller WebP copies and never enlarges a small original.
const SERVER = /^https:\/\/www\.datocms-assets\.com\/[^?#]+\.(?:jpe?g|png|webp)$/i;
export const partnerImage = (url, width) => SERVER.test(url || '') ? `${url}?fm=webp&fit=max&w=${width}` : url;
export const partnerSrcset = (url, widths) => SERVER.test(url || '') ? widths.map(width => `${partnerImage(url, width)} ${width}w`).join(', ') : '';
