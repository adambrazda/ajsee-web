import { escapeHtml as e } from '../../scripts/event-detail-pilot.mjs';
import { partnerTicketLinkRel } from '../../src/partner-outbound.js';
import { TITLE_COPY, TITLE_LANGS } from '../title-pages-copy.js';
import { renderDocument, titleSlug } from '../title-pages.js';
import MUSICALS from '../london-musicals-routes.json' with { type: 'json' };
import { LONDON_COPY } from './copy.js';
import { currentLive } from './live.js';

// The partner's own search; it takes no destination in the address.
export const STAY_URL = 'https://www.trustedstays.co.uk/book-a-home?utm_source=ajsee&utm_medium=referral&utm_campaign=ajsee_accommodation_launch#search';
const stayLink = (placement, title = '') => `href="${e(STAY_URL)}" target="_blank" rel="sponsored noopener noreferrer" data-placement="${placement}" data-partner="trustedstays" data-event-city="London"${title ? ` data-event-title="${e(title)}"` : ''}`;
const CURRENCY = { cs: 'CZK', en: '', de: 'EUR', sk: 'EUR', pl: 'PLN', hu: 'HUF' };
export const londonRoute = (route, lang) => (lang === 'cs' ? '' : '/' + lang) + route;
// One stable address per show; equal names are told apart by their number.
export function showSlugs(products) {
  const base = product => titleSlug(product.url.split('/').pop().replace(/^\d+-/, '')) || String(product.id), uses = new Map();
  for (const product of products) uses.set(base(product), (uses.get(base(product)) || 0) + 1);
  return new Map(products.map(product => [product.id, uses.get(base(product)) > 1 ? base(product) + '-' + product.id : base(product)]));
}
const ticketLink = (url, lang) => url + '?' + new URLSearchParams({ utm_source: 'ajsee', utm_medium: 'referral', utm_campaign: 'london', utm_content: lang });
const picture = (url, width, height) => `${url}?w=${width}${height ? `&h=${height}&fit=fill` : ''}&fm=webp&q=75`;
const sized = (url, widths, ratio) => `src="${e(picture(url, widths[0], ratio && Math.round(widths[0] * ratio)))}" srcset="${widths.map(w => e(picture(url, w, ratio && Math.round(w * ratio))) + ` ${w}w`).join(', ')}"`;
const STYLE = `<style data-london>
.ldn{margin-top:40px}.ldn section{margin:0 0 56px}.ldn h2{font-size:clamp(1.5rem,3vw,2rem);margin:0 0 20px}.ldn img{display:block;width:100%;height:auto;object-fit:cover;background:#0d2530}
.ldn a{text-decoration:none;color:inherit}.ldn a:focus-visible,.ldn button:focus-visible,.ldn select:focus-visible{outline:3px solid var(--aj-focus,#07c);outline-offset:3px}
.ldn-sale{display:block;border-radius:24px;overflow:hidden}.ldn-sale img{aspect-ratio:3/1}
.ldn-picks{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:20px}.ldn-pick{position:relative;display:block;border-radius:22px;overflow:hidden;background:#0d2530}.ldn-pick img{aspect-ratio:1/1;transition:transform .4s}.ldn-pick:hover img{transform:scale(1.04)}
.ldn-pick span{display:block;padding:16px 18px 20px;color:#fff}.ldn-pick strong{display:block;font-size:1.15rem;line-height:1.3;margin-bottom:6px}.ldn-pick em{font-style:normal;font-size:.93rem;line-height:1.5;opacity:.9}
.ldn-row{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(168px,19%);gap:20px;overflow-x:auto;scroll-snap-type:x proximity;padding:4px 0 14px;margin:0;list-style:none}.ldn-row>li{scroll-snap-align:start}
.ldn-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:28px 20px;list-style:none;margin:24px 0;padding:0}.ldn [hidden]{display:none}
.ldn-card{position:relative;display:flex;flex-direction:column;height:100%}.ldn-poster{position:relative;border-radius:16px;overflow:hidden}.ldn-poster img{aspect-ratio:2/3;transition:transform .4s}.ldn-card:hover .ldn-poster img{transform:scale(1.03)}
.ldn-save{position:absolute;left:10px;top:10px;padding:5px 11px;border-radius:999px;background:#b3261e;color:#fff;font-size:.8rem;font-weight:700}
.ldn-card h3{font-size:1.02rem;line-height:1.35;margin:12px 0 4px}.ldn-card h3 a::after{content:"";position:absolute;inset:0}.ldn-card p{margin:0 0 4px;font-size:.9rem;line-height:1.45;color:var(--aj-text-secondary,#5b7187)}.ldn-card .ldn-price{margin-top:auto;padding-top:6px;font-size:.98rem;font-weight:700;color:var(--aj-text-strong,#10283f)}.ldn-price small{font-weight:400;font-size:.85rem;color:var(--aj-text-secondary,#5b7187)}
.ldn-tools{display:flex;flex-wrap:wrap;align-items:center;gap:14px 24px;margin:18px 0 0}.ldn-tools label{display:inline-flex;align-items:center;gap:9px;min-height:44px;cursor:pointer}.ldn-tools input{width:20px;height:20px;accent-color:var(--detail-button,#173b47)}.ldn-tools select{min-height:44px;padding:0 14px;border:1px solid var(--aj-border-strong,#b9cbd8);border-radius:999px;background:var(--detail-surface,#fff);color:inherit;font:inherit}
.ldn-more{display:block;margin:0 auto;min-height:52px;padding:0 32px;border:0;border-radius:999px;background:var(--detail-button,#173b47);color:var(--detail-button-text,#fff);font:inherit;font-weight:600;cursor:pointer}.ldn-reset{border:0;background:none;color:var(--aj-accent-text,#005fa3);font:inherit;text-decoration:underline;min-height:44px;cursor:pointer}
.ldn-card .ldn-buy{position:relative;z-index:1;display:inline-flex;align-items:center;justify-content:center;min-height:44px;margin-top:10px;border:1px solid var(--detail-button,#173b47);border-radius:999px;color:var(--detail-button,#173b47);font-size:.92rem;font-weight:600}.ldn-card .ldn-buy:hover{background:var(--detail-button,#173b47);color:var(--detail-button-text,#fff)}
.ldn-live{grid-auto-columns:minmax(240px,28%)}.ldn-live .ldn-poster img{aspect-ratio:16/9}.ldn-live .ldn-buy{padding:0 18px}
.ldn-show .detail-fact{display:block}.title-page.ldn-show .detail-artwork .detail-image-wrap{aspect-ratio:3/2}.title-page.ldn-show .detail-artwork .detail-image{object-fit:cover}.title-page.ldn-show .detail-artwork .is-poster .detail-image{object-fit:contain}
.ldn .ldn-stay{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:24px 48px;padding:36px 40px;border-radius:24px;background:#0d2530;color:#fff}.ldn-stay h2{margin:0 0 10px;color:#fff}.ldn-stay p{margin:0;max-width:62ch;line-height:1.6;color:#d6e3ea}.ldn-stay>div:last-child{display:flex;flex-direction:column;align-items:center;gap:20px}.ldn .ldn-stay img{width:170px;background:none}.ldn .ldn-stay a{display:inline-flex;align-items:center;min-height:52px;padding:0 30px;border-radius:999px;background:#fff;color:#0d2530;font-weight:600}.ldn .ldn-stay a:hover{background:#d6eef4}
.ldn .detail-text-link{color:var(--aj-accent-text,#005fa3)}
@media(max-width:1000px){.ldn-picks{grid-template-columns:repeat(2,minmax(0,1fr))}.ldn-grid{grid-template-columns:repeat(3,minmax(0,1fr))}.ldn-row{grid-auto-columns:minmax(160px,30%)}.ldn-live{grid-auto-columns:minmax(240px,42%)}}
@media(max-width:760px){.ldn .ldn-stay{grid-template-columns:1fr;padding:28px 24px}.ldn-stay>div:last-child{align-items:flex-start}}
@media(max-width:600px){.ldn section{margin-bottom:44px}.ldn-sale img{aspect-ratio:1/1}.ldn-picks{gap:12px}.ldn-pick span{padding:12px 12px 16px}.ldn-pick em{display:none}.ldn-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:24px 14px}.ldn-row{grid-auto-columns:46%;gap:14px}.ldn-live{grid-auto-columns:74%}}
@media(prefers-reduced-motion:reduce){.ldn img{transition:none}}</style>`.replace(/\n/g, '');

// Serialised into the page. Without JavaScript the complete offer stays visible.
export function installRates(document, currency, locale, approx, before) {
  const win = document.defaultView;
  if (currency && win.fetch) win.fetch('/api/fx-rates').then(response => response.json()).then(({ ok, base, rates }) => {
    const rate = ok && base === 'EUR' && rates[currency === 'EUR' ? 'GBP' : currency] > 0 && rates.GBP > 0 ? (currency === 'EUR' ? 1 : rates[currency]) / rates.GBP : 0;
    if (!rate) return;
    const round = currency === 'CZK' ? 10 : currency === 'HUF' ? 100 : 1;
    const format = new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: 0 });
    for (const slot of document.querySelectorAll('[data-gbp]')) slot.textContent = before + approx.replace('%', format.format(Math.round(slot.dataset.gbp * rate / round) * round));
  }).catch(() => {});
}
export function installLondon(document) {
  for (const row of document.querySelectorAll('[data-ldn-expires]')) row.hidden = Number(row.dataset.ldnExpires) < Date.now();
  const root = document.querySelector('[data-ldn-list]'), form = document.querySelector('[data-ldn-form]'), more = document.querySelector('[data-ldn-more]');
  if (!root || !form || !more) return;
  const fold = text => text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const rows = [...root.children].map((row, order) => ({ row, order, text: fold(row.textContent + ' ' + (row.dataset.names || '')), name: row.querySelector('h3').textContent, price: Number(row.dataset.price) || Infinity, save: Number(row.dataset.save) || 0 }));
  const STEP = 25;
  let limit = STEP;
  const value = name => form.elements[name].value, on = name => form.elements[name].checked;
  const sorts = { best: (a, b) => a.order - b.order, price: (a, b) => a.price - b.price || a.order - b.order, save: (a, b) => b.save - a.save || a.order - b.order, name: (a, b) => a.name.localeCompare(b.name, 'en') };
  const refresh = () => {
    const words = fold(value('q')).split(/\s+/).filter(Boolean), kind = value('kind');
    const found = rows.filter(({ row, text }) => words.every(word => text.includes(word)) && (!kind || row.dataset.kind === kind) && (!on('family') || row.dataset.family) && (!on('sale') || row.dataset.save));
    found.sort(sorts[value('sort')] || sorts.best);
    for (const { row } of rows) row.hidden = true;
    found.forEach(({ row }, index) => { root.append(row); row.hidden = index >= limit; });
    more.hidden = found.length <= limit;
    document.querySelector('[data-ldn-none]').hidden = found.length > 0;
    document.querySelector('[data-ldn-count]').textContent = found.length;
  };
  form.hidden = false;
  const changed = () => { limit = STEP; refresh(); };
  form.addEventListener('input', changed);
  form.addEventListener('submit', event => event.preventDefault());
  form.addEventListener('reset', () => setTimeout(changed));
  more.addEventListener('click', () => {
    const next = limit;
    limit += STEP;
    refresh();
    [...root.children].filter(row => !row.hidden)[next]?.querySelector('a').focus({ preventScroll: true });
  });
  document.defaultView.addEventListener('pageshow', refresh);
  refresh();
}

const attributes = (product, placement, lang) => { const href = ticketLink(product.url, lang); return `href="${e(href)}" target="_blank" rel="${partnerTicketLinkRel(href, 'todaytix')}" data-placement="${placement}" data-partner="todaytix" data-event-id="todaytix-${product.id}" data-event-title="${e(product.title)}" data-event-city="London"`; };

export function renderLondon(shell, catalogue, { lang = 'cs', config, hooks = {}, aliases = {}, live = null, now = new Date() }) {
  const c = LONDON_COPY[lang], t = TITLE_COPY[lang], path = code => londonRoute(config.route, code);
  const byId = new Map(catalogue.products.map(product => [product.id, product]));
  const slugs = showSlugs(catalogue.products), open = product => path(lang) + slugs.get(product.id) + '/';
  const card = (product, placement, tag = '') => `<li${tag}><article class="ldn-card"><div class="ldn-poster"><img ${sized(product.poster, [300, 480], 1.5)} sizes="(max-width:600px) 46vw,(max-width:1000px) 30vw,220px" width="300" height="450" alt="" loading="lazy" decoding="async">${product.save ? `<span class="ldn-save">${e(c.save(product.save))}</span>` : ''}</div>
    <h3><a href="${open(product)}">${e(product.title)}</a></h3><p>${e(product.venue)}</p>${tag && hooks[product.id]?.[lang] ? `<p>${e(hooks[product.id][lang])}</p>` : ''}${product.price ? `<p class="ldn-price">${e(c.from('£' + product.price))}<small data-gbp="${product.price}"></small></p>` : ''}<a class="ldn-buy" ${attributes(product, placement, lang)} aria-label="${e(c.tickets)} · ${e(product.title)}"${product.price ? '' : ' style="margin-top:auto"'}>${e(c.tickets)}</a></article></li>`;
  const picks = config.highlights.map(id => byId.get(id)).filter(Boolean);
  const list = key => { const items = (catalogue.lists[key] || []).map(id => byId.get(id)).filter(Boolean).slice(0, 12); return items.length < 3 ? '' : `<section aria-labelledby="ldn-${key}"><h2 id="ldn-${key}">${e(c.lists[key])}</h2><ul class="ldn-row">${items.map(product => card(product, 'london_' + key)).join('')}</ul></section>`; };
  const events = currentLive(live, now), day = item => new Intl.DateTimeFormat(t.locale, { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(item.date + 'T12:00:00Z'));
  const liveList = kind => { const items = events.filter(item => item.kind === kind); return items.length < 3 ? '' : `<section aria-labelledby="ldn-${kind}"><h2 id="ldn-${kind}">${e(c.live[kind])}</h2><ul class="ldn-row ldn-live">${items.map(item => `<li data-ldn-expires="${item.expiresAt}"><article class="ldn-card"><div class="ldn-poster"><img src="${e(item.image)}" width="640" height="360" alt="" loading="lazy" decoding="async"></div><h3>${e(item.title)}</h3><p><time datetime="${e(item.date)}">${e(day(item))}</time>${item.time ? ' · ' + e(item.time) : ''}</p><p>${e(item.venue)}</p><a class="ldn-buy" style="margin-top:auto" href="${e(item.href)}" target="_blank" rel="${partnerTicketLinkRel(item.href, 'ticketmaster')}" data-placement="london_${kind}" data-partner="ticketmaster" data-event-id="${e(item.id)}" data-event-title="${e(item.title)}" data-event-city="London" aria-label="${e(c.tickets)} · ${e(item.title)} · ${e(day(item))}">${e(c.tickets)}</a></article></li>`).join('')}</ul></section>`; };
  const liveSections = liveList('concert') + liveList('sport');
  const kinds = ['musical', 'play', 'opera', 'show', 'attraction'].filter(key => catalogue.products.some(product => product.group === key));
  const banner = catalogue.banner, saleHref = banner && ticketLink(banner.link, lang);
  const body = `${STYLE}<nav class="detail-breadcrumbs" aria-label="${e(t.breadcrumb)}"><a href="${lang === 'cs' ? '/' : '/' + lang + '/'}">AJSEE</a><span aria-hidden="true">›</span><span aria-current="page">${e(c.name)}</span></nav>
    <header class="detail-heading"><p class="detail-eyebrow">${e(c.eyebrow)}</p><h1 class="detail-title">${e(c.name)}</h1><p class="detail-lead">${e(c.lead)}</p></header><div class="ldn">
    ${picks.length ? `<section aria-labelledby="ldn-picks"><h2 id="ldn-picks">${e(c.pick)}</h2><div class="ldn-picks">${picks.map(product => { const name = config.names[product.id] || product.title; return `<a class="ldn-pick" href="${open(product)}"><img ${sized(product.square, [320, 640], 1)} sizes="(max-width:1000px) 48vw,290px" width="320" height="320" alt="" decoding="async"><span><strong>${e(name)}</strong><em>${e(hooks[product.id]?.[lang] || product.venue)}</em></span></a>`; }).join('')}</div></section>` : ''}
    ${banner ? `<section><a class="ldn-sale" href="${e(saleHref)}" target="_blank" rel="${partnerTicketLinkRel(saleHref, 'todaytix')}" data-placement="london_banner" data-partner="todaytix" data-event-city="London"><picture><source media="(max-width:600px)" srcset="${e(picture(banner.square, 720))}"><img src="${e(picture(banner.wide, 1200))}" width="1200" height="400" alt="${e(c.banner)}" loading="lazy" decoding="async"></picture></a></section>` : ''}
    ${['featured', 'musical', 'play', 'family'].map(list).join('')}
    ${liveSections ? liveSections + `<p><a class="detail-text-link" href="${lang === 'cs' ? '/events' : '/' + lang + '/events/'}?city=London&amp;cityCc=GB">${e(c.live.all)}</a></p>` : ''}
    <section class="ldn-stay" aria-labelledby="ldn-stay"><div><h2 id="ldn-stay">${e(c.stay.title)}</h2><p>${e(c.stay.text)}</p></div><div><img src="/images/partners/trustedstays/TrustedStays_Reversed_RGB_R.svg" width="170" height="52" alt="TrustedStays" loading="lazy" decoding="async"><a ${stayLink('london_stay')}>${e(c.stay.link)}</a></div></section>
    <section aria-labelledby="ldn-all"><h2 id="ldn-all">${e(c.all)}</h2>
    <form class="title-find" data-ldn-form hidden role="search"><label for="ldn-q">${e(c.find)}</label><input id="ldn-q" name="q" type="search" autocomplete="off" placeholder="${e(c.example)}">
      <fieldset><legend>${e(c.kind)}</legend>${['', ...kinds].map(key => `<label><input type="radio" name="kind" value="${key}"${key ? '' : ' checked'}><span>${e(c.kinds[key || 'all'])}</span></label>`).join('')}</fieldset>
      <div class="ldn-tools"><label><input type="checkbox" name="family">${e(c.family)}</label><label><input type="checkbox" name="sale">${e(c.sale)}</label><label>${e(c.sort)} <select name="sort">${Object.entries(c.sorts).map(([key, label]) => `<option value="${key}">${e(label)}</option>`).join('')}</select></label><span role="status">${e(c.count)}: <span data-ldn-count>${catalogue.products.length}</span></span><button class="ldn-reset" type="reset">${e(c.reset)}</button></div></form>
    <p data-ldn-none role="status" hidden>${e(c.none)}</p>
    <ul class="ldn-grid" data-ldn-list>${catalogue.products.map(product => card(product, 'london_catalogue', `${aliases[product.id] ? ` data-names="${e(aliases[product.id])}"` : ''} data-kind="${product.group}"${product.family ? ' data-family="1"' : ''}${product.price ? ` data-price="${product.price}"` : ''}${product.save ? ` data-save="${product.save}"` : ''}`)).join('')}</ul>
    <button class="ldn-more" type="button" data-ldn-more hidden>${e(c.more)}</button></section>
    <p>${e(c.note)}${liveSections ? ' ' + e(c.live.note) : ''} ${e(c.affiliate)}</p><p><a class="detail-text-link" href="${MUSICALS[lang]}">${e(c.musicals)}</a></p></div>
    <script>(${installLondon.toString()})(document);(${installRates.toString()})(document,${JSON.stringify(CURRENCY[lang])},${JSON.stringify(t.locale)},${JSON.stringify(c.approx('%'))},' · ');</script>`;
  const schema = [{ '@type': 'ItemList', name: c.title, numberOfItems: catalogue.products.length, itemListElement: catalogue.products.map((product, i) => ({ '@type': 'ListItem', position: i + 1, name: product.title, url: 'https://ajsee.cz' + open(product) })) }];
  return renderDocument(shell, { lang, path, title: c.title, summary: c.description, body, schema: config.published ? schema : [], image: picks[0] ? picture(picks[0].square, 1200, 1200) : '', indexed: TITLE_LANGS, ...(config.published ? {} : { robots: 'noindex, follow' }) });
}

// Everything known about one show. English carries the seller's own text, other
// languages our translation of it (or the original until one is written); they
// are indexed only where AJSEE has written an introduction in them.
export const showLanguages = (product, detail, hooks) => hooks[product.id] ? TITLE_LANGS : detail?.about.join(' ').length >= 200 ? ['en'] : [];
export function renderShow(shell, catalogue, product, { lang = 'cs', config, hooks = {}, descriptions = {}, detail = null, slugs = showSlugs(catalogue.products) }) {
  const c = LONDON_COPY[lang], t = TITLE_COPY[lang], home = londonRoute(config.route, lang), path = code => londonRoute(config.route, code) + slugs.get(product.id) + '/';
  const hook = hooks[product.id]?.[lang] || '', kind = c.one[product.group], place = detail?.address || 'London';
  const lead = hook || (lang === 'en' && product.message ? product.message : [kind, product.venue].filter(Boolean).join(' · '));
  // Trips such as Windsor or a tour stop in Leeds must not claim to be in London.
  const away = Boolean(detail?.address) && !/\bLondon\b/i.test(detail.address);
  const translated = lang === 'en' ? null : descriptions[product.id]?.[lang];
  const about = translated || (detail?.about.length ? detail.about : product.message ? [product.message] : []), notes = detail?.note || [];
  const original = lang === 'en' ? '' : ' lang="en"', picture3 = detail?.image;
  const duration = minutes => [Math.floor(minutes / 60) && Math.floor(minutes / 60) + ' h', minutes % 60 && minutes % 60 + ' min'].filter(Boolean).join(' ');
  const date = value => new Intl.DateTimeFormat(t.locale, { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(value + 'T12:00:00Z'));
  const fact = (label, value, more = '') => value ? `<div class="detail-fact"><dt>${e(label)}</dt><dd>${e(value)}${more ? `<span>${e(more)}</span>` : ''}</dd></div>` : '';
  const same = catalogue.products.filter(other => other.group === product.group), at = same.indexOf(product);
  const related = same.length < 2 ? [] : Array.from({ length: Math.min(4, same.length - 1) }, (_, i) => same[(at + 1 + i) % same.length]);
  const body = `${STYLE}<nav class="detail-breadcrumbs" aria-label="${e(t.breadcrumb)}"><a href="${lang === 'cs' ? '/' : '/' + lang + '/'}">AJSEE</a><span aria-hidden="true">›</span><a href="${home}">${e(c.name)}</a><span aria-hidden="true">›</span><span aria-current="page">${e(product.title)}</span></nav>
    <header class="detail-heading"><p class="detail-eyebrow">${e(kind)}<span aria-hidden="true">·</span>${e(c.name)}</p><h1 class="detail-title">${e(product.title)}</h1><p class="detail-lead">${e(lead)}</p></header>
    <div class="detail-layout title-page ldn-show">
      <figure class="detail-artwork"><div class="detail-image-wrap${picture3 ? '' : ' is-poster'}">${picture3 ? '' : `<img class="title-fill" src="${e(picture(product.poster, 300))}" alt="" aria-hidden="true" decoding="async">`}<img class="detail-image" ${picture3 ? sized(picture3, [720, 1200], 2 / 3) : `src="${e(picture(product.poster, 480))}"`} sizes="(max-width:900px) 94vw,720px" alt="${e(t.visual(product.title))}" fetchpriority="high" decoding="async"></div></figure>
      <aside class="detail-panel" aria-labelledby="show-tickets"><h2 id="show-tickets">${e(c.tickets)}</h2>
        ${product.price ? `<p class="detail-price">${e(c.from('£' + product.price))}</p><p class="detail-purchase-note"><span data-gbp="${product.price}"></span>${product.save ? ` ${e(c.save(product.save))}` : ''}</p>` : ''}
        <a class="detail-cta" ${attributes(product, 'london_show', lang)}>${e(c.buy)}</a><p class="detail-purchase-note">${e(c.note)}</p>
        <dl class="detail-facts">${fact(c.where, product.venue, [detail && place, detail?.station && c.station(detail.station)].filter(Boolean).join(' · '))}${fact(c.length, detail?.minutes ? duration(detail.minutes) : '')}${fact(c.age, detail?.age ? c.years(detail.age) : '')}${fact(c.closes, detail?.closes ? date(detail.closes) : '')}</dl>
        ${away ? '' : `<div class="detail-stay"><h3>${e(c.stay.title)}</h3><p>${e(c.stay.text)}</p><a class="detail-text-link" ${stayLink('london_show_stay', product.title)}>${e(c.stay.link)}</a></div>`}
        <p class="detail-affiliate-note">${e(c.affiliate)}</p></aside>
      ${about.length ? `<section class="detail-editorial" aria-labelledby="about-title"><h2 id="about-title">${e(c.about)}</h2>${about.map(text => `<p${translated ? '' : original}>${e(text)}</p>`).join('')}${translated && notes.length ? `<p><small>${e(c.notice)}</small></p>` : ''}${notes.map(text => `<p${original}><small>${e(text)}</small></p>`).join('')}${translated ? '' : `<p><small>${e(c.original)}</small></p>`}</section>` : ''}
    </div>
    ${related.length ? `<section class="detail-related" aria-labelledby="related-title"><div class="detail-related-heading"><h2 id="related-title">${e(c.related)}</h2><a class="detail-text-link" href="${home}">${e(c.back)}</a></div><div class="detail-related-grid">${related.map(item => `<article class="detail-related-card"><h3>${e(item.title)}</h3><p>${e(item.venue)}</p><a class="detail-text-link" href="${home + slugs.get(item.id)}/" aria-label="${e(c.detail)} · ${e(item.title)}">${e(c.detail)}</a></article>`).join('')}</div></section>` : ''}
    <script>(${installRates.toString()})(document,${JSON.stringify(CURRENCY[lang])},${JSON.stringify(t.locale)},${JSON.stringify(c.approx('%'))},'');</script>`;
  const summary = (hook ? `${product.title}: ${hook}` : product.message && lang === 'en' ? product.message : `${product.title} · ${kind} · ${[product.venue, 'London'].filter(Boolean).join(', ')}`).slice(0, 300);
  const url = 'https://ajsee.cz' + path(lang);
  // No performance dates are published here, so nothing claims to be an Event.
  const schema = [{ '@type': 'WebPage', '@id': url + '#page', url, name: product.title, description: summary, inLanguage: lang, primaryImageOfPage: picture(picture3 || product.square, 1200),
    about: { '@type': ['musical', 'play', 'opera'].includes(product.group) ? 'CreativeWork' : 'Thing', name: product.title }, ...(product.venue && detail?.address ? { contentLocation: { '@type': 'Place', name: product.venue, address: detail.address } } : {}) },
  { '@type': 'BreadcrumbList', itemListElement: [['AJSEE', '/' + (lang === 'cs' ? '' : lang + '/')], [c.name, home], [product.title, path(lang)]].map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item: 'https://ajsee.cz' + item })) }];
  const indexed = config.published ? showLanguages(product, detail, hooks) : [];
  return renderDocument(shell, { lang, path, title: away ? c.showTitle(product.title).replace(`${product.title} ${c.name}`, () => product.title) : c.showTitle(product.title), summary: summary.length > 160 ? summary.slice(0, 157).replace(/\s+\S*$/u, '') + '…' : summary, body, schema: indexed.includes(lang) ? schema : [], image: picture(picture3 || product.square, 1200), indexed });
}
