// Same markup for the prerendered detail and the real Netlify response.
import { escapeHtml, localizeEvent } from '../../scripts/event-detail-pilot.mjs';

const style = '[data-contextual-links]{box-sizing:border-box;width:min(1160px,calc(100% - 40px));margin:40px auto;padding:24px 0;border-top:1px solid var(--aj-event-border,rgba(100,130,140,.28));color:inherit}[data-contextual-links] h2{font-size:clamp(1.1rem,2vw,1.35rem);margin:0 0 8px}[data-contextual-links] p{margin:0 0 12px;line-height:1.55}[data-contextual-links] ul{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:10px 24px}[data-contextual-links] li{min-width:0}[data-contextual-links] a{color:inherit;text-decoration:underline;text-underline-offset:3px;line-height:1.6;overflow-wrap:anywhere}[data-contextual-links] a:focus-visible{outline:2px solid currentColor;outline-offset:3px}';

const topics = {
  musical: ['seating-map', 'theatre-last-minute', 'fees-refund', 'when-to-buy'],
  concert: ['set-times-merch', 'stadium-entry', 'fees-refund', 'when-to-buy'],
  festival: ['set-times-merch', 'when-to-buy', 'fees-refund'],
  sport: ['stadium-entry', 'when-to-buy', 'fees-refund'],
  other: ['fees-refund', 'when-to-buy']
};
const buckets = { 'muzikál': 'musical', 'divadlo': 'musical', stage: 'musical', theatre: 'musical', musical: 'musical', 'koncert': 'concert', concert: 'concert', festival: 'festival', sport: 'sport' };
const normalize = value => String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const cityKey = value => normalize(value).replace(/\s+\d+$/, '');
const localRoute = (href, lang) => typeof href === 'string' &&
  (lang === 'cs' ? /^\/(?:microguides|akce)\/[a-z0-9-]+\/$/ : new RegExp('^/' + lang + '/microguides/[a-z0-9-]+/$')).test(href);

export { style as contextualStyle };

export function appendEventContextualLinks(html, event, lang, manifest) {
  const data = manifest?.[lang];
  // Missing ancillary data must never make the event or the purchase CTA unavailable.
  if (!data || !Array.isArray(data.landings) || !data.guides || !data.heading || !data.lead) return html;
  if (html.includes('data-contextual-links=')) return html;
  const bucket = buckets[String(event.category || '').toLowerCase()] || 'other';
  const existing = new Set((localizeEvent(event, lang).related || []).map(item => item.url));
  const landingCategory = bucket === 'musical' ? 'theatre' : bucket;
  const items = [
    ...(topics[bucket] || topics.other).map(slug => data.guides[slug]),
    ...data.landings.filter(item => item.category === landingCategory &&
      event.venue?.country === 'CZ' && cityKey(item.city) === cityKey(event.venue?.city))
  ].filter(Boolean).filter(item => localRoute(item.href, lang) && typeof item.label === 'string' && item.label.trim() && !existing.has(item.href));
  const unique = [...new Map(items.map(item => [item.href, item])).values()].slice(0, 8);
  if (!unique.length) return html;
  const e = escapeHtml;
  const section = '<section data-contextual-links="' + e(lang) + '" aria-labelledby="ajsee-contextual-title"><h2 id="ajsee-contextual-title">' + e(data.heading) + '</h2><p>' + e(data.lead) + '</p><ul>' + unique.map(item => '<li><a data-contextual-link href="' + e(item.href) + '">' + e(item.label) + '</a></li>').join('') + '</ul></section>';
  return html.replace('</head>', () => '<style id="ajsee-contextual-style">' + style + '</style></head>')
    .replace('</main>', () => section + '</main>');
}
