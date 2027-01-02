// Shows whose official name the seller writes differently. Display only: the
// seller's wording stays in the feed, where it identifies published events.
const OFFICIAL = { 'mamma mia': 'Mamma Mia!' };
export const officialTitle = title => typeof title === 'string' && OFFICIAL[title.trim().replace(/!$/, '').toLowerCase()] || title;
export const officialTitles = title => title && typeof title === 'object'
  ? Object.fromEntries(Object.entries(title).map(([lang, value]) => [lang, officialTitle(value)])) : officialTitle(title);
