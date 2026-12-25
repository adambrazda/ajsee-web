// Which London shows answer a search on the Events page. Shared by the browser
// and the tests: no network, no DOM. The ranking is the one other events use.
import { convertPrice } from '../../src/event-price.js';
import { createEventRelevanceScorer, isSoftDiscovery } from '../../src/search/event-relevance.js';

// Sport, festivals and film are not part of this offer.
const GROUPS = { all: null, theatre: ['musical', 'play', 'opera'], concert: ['show'] };
const KINDS = { musical: 'musical', play: 'play theatre', opera: 'opera ballet dance balet ballett balett tanec tanz taniec', show: 'concert show koncert konzert', attraction: 'attraction' };
// Words that name a kind of show rather than its title or theme.
const KIND_WORDS = { musical: /^(?:musical|muzikal|muzikel)/, play: /^(?:plays?|cinohr\w*|theat(?:re|er)|divadl\w*|schauspiel)$/, opera: /^(?:oper\w*|bal(?:let|lett|et|ett)\w*|dance|tan(?:ec|z|iec))$/, show: /^(?:concerts?|kon[cz]ert\w*)$/ };
const fold = value => String(value || '').normalize('NFKD').replace(/\p{M}+/gu, '').trim().toLowerCase();
// Without a city the title itself must have been typed: a whole phrase, or the
// beginnings of at least two of its words.
const typedTitle = (score, keyword) => score >= 60 || score >= 45 && /\S\s+\S/.test(keyword);

export const isLondon = filters => /^(?:london|londyn)$/.test(fold(filters?.city));

// One compact file per language: only what a small card and the search need.
export function londonIndex(products, { lang, slugs, hooks = {}, aliases = {}, details = {} }) {
  return products.map(({ id, title, venue, group, family, price, poster }) => ({ slug: slugs.get(id), title, venue, group, family: Boolean(family), price: price || null, poster,
    closes: details[id]?.closes || '', text: hooks[id]?.[lang] || '', names: aliases[id] || '' }));
}

// Returns null when London has nothing to say to this search.
export function londonMatches(products, filters = {}, { rates = {}, limit = 6 } = {}) {
  const keyword = String(filters.keyword || '').trim(), here = isLondon(filters);
  if (filters.placeType === 'nearMe' || filters.city && !here) return null;
  if (!here && keyword.length < 3) return null;
  const category = filters.category || 'all';
  if (!Object.hasOwn(GROUPS, category)) return null;
  const max = Number(filters.priceMax ?? filters.maxPrice), limited = (filters.priceMax ?? filters.maxPrice ?? '') !== '' && Number.isFinite(max);
  const soft = here && isSoftDiscovery(filters);
  const words = soft ? keyword.split(/\s+/) : [], kindOf = word => Object.keys(KIND_WORDS).find(kind => KIND_WORDS[kind].test(fold(word)));
  const kinds = new Set(words.map(kindOf).filter(Boolean)), rest = soft ? words.filter(word => !kindOf(word)).join(' ') : keyword;
  const pool = products.filter(product => {
    if (kinds.size && !kinds.has(product.group)) return false;
    if (GROUPS[category] && !GROUPS[category].includes(product.group)) return false;
    if (filters.audience === 'family' && !product.family) return false;
    if (filters.dateFrom && product.closes && product.closes < filters.dateFrom) return false;
    if (!limited) return true;
    const price = product.price ? convertPrice(product.price, 'GBP', filters.priceCurrency || 'CZK', rates) : null;
    return price !== null && price <= max;
  });
  if (!keyword) return { items: pool.slice(0, limit), total: pool.length, here };
  // "A musical" means the offer of musicals in its usual order; opera and ballet
  // share one group, so there the word still decides what comes first.
  if (!rest && !kinds.has('opera')) return { items: pool.slice(0, limit), total: pool.length, here };
  const scorer = createEventRelevanceScorer({ keyword: rest || keyword, ...(soft ? { searchMode: 'discovery', keywordMatch: 'soft' } : {}) });
  const found = pool.map((product, order) => {
    const score = Math.max(...[product.title, ...product.names.split(', ')].filter(Boolean).map(title => scorer({ title })),
      here ? scorer({ venueName: product.venue, category: KINDS[product.group], description: product.text }) : 0);
    return { product, order, score };
  }).filter(({ score }) => here ? score > 0 : typedTitle(score, keyword)).sort((a, b) => b.score - a.score || a.order - b.order);
  // A wish such as "something for a rainy day" still deserves the usual offer.
  if (!found.length) return soft ? { items: pool.slice(0, limit), total: pool.length, here } : null;
  return { items: found.slice(0, limit).map(({ product }) => product), total: found.length, here };
}
