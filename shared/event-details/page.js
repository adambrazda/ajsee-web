import { cityBackLink,CITY_DETAIL_CSS,installCityBack } from './city-visuals.js';
import { appendEventContextualLinks } from './contextual.js';
import { skipLinkMarkup } from '../page-accessibility.js';
import COPY from '../../content/event-detail-copy.json' with { type: 'json' };
import { escapeHtml, renderEventDetail, buildEventSchema, dateText, localizeEvent, eventState } from '../../scripts/event-detail-pilot.mjs';
import { ORIGIN, detailPath, LANGUAGES, resolveEvent, localeCode } from './state.js';

export const HEAD_TOKEN = '<!--AJSEE_EVENT_HEAD-->';
export const BODY_TOKEN = '<!--AJSEE_EVENT_BODY-->';

// Provider-only tips are navigation aids, not editorial search landing pages.
// The same occurrence-state policy is applied at build and request time.
export function isEventDetailIndexable(event, now = new Date()) {
  return !event.featured && ['scheduled', 'rescheduled', 'cancelled', 'postponed'].includes(eventState(event, now));
}

export function renderEventPage(shell, seed, snapshot, { lang = 'cs', now = new Date(), contextualLinks = null, catalog = false, citySlug = null, cityPreview = false, displayTitle = null, catalogSeoLanguages = null } = {}) {
  if (!LANGUAGES.includes(lang) || !shell.includes(HEAD_TOKEN) || !shell.includes(BODY_TOKEN)) throw new Error('Incomplete event page shell');
  const event = resolveEvent(seed, snapshot, now), copy = localizeEvent(event, lang);
  const canonical = ORIGIN + detailPath(event.slug, lang);
  const localizedTitle=catalog&&displayTitle?.original===event.title&&displayTitle.title!==event.title?displayTitle:null;
  const headingTitle=localizedTitle?.title||event.title;
  const seo=catalogSeoLanguages!==null;
  if(seo&&(!catalog||event.partnerContent?.language!==lang||typeof event.partnerContent.description!=='string'||!event.partnerContent.description.trim()||!Array.isArray(catalogSeoLanguages)||!catalogSeoLanguages.includes(lang)||new Set(catalogSeoLanguages).size!==catalogSeoLanguages.length||catalogSeoLanguages.some(l=>!LANGUAGES.includes(l))))throw Error('Invalid localized catalogue SEO');
  // Optional curated localized SEO label; preserve the official name in H1 and Event schema.
  // Use the resolved occurrence's city and year rather than a hard-coded date.
  const shortLabel = !event.featured && typeof copy.seoTitle === 'string' ? copy.seoTitle.trim() : '';
  const title = shortLabel
    ? `${shortLabel} – ${event.venue.city} ${new Intl.DateTimeFormat(localeCode(lang), { timeZone: 'Europe/Prague', year: 'numeric' }).format(new Date(event.startDate))} | AJSEE`
    : `${headingTitle} – ${event.venue.city}, ${dateText(event.startDate, lang)} | AJSEE`;
  const e = escapeHtml;
  const json = value => JSON.stringify(value).replace(/</g, '\\u003c');
  const state = eventState(event, now);
  const schema = buildEventSchema(event, { lang, publicPage: true, now });
  if (catalog && !event.image.providerArtwork) delete schema.image; // The catalog uses illustrative artwork, not event photography.
  const excerpt=s=>s.length>160?s.slice(0,157).replace(/\s+\S*$/u,'')+'…':s;
  const description = seo?excerpt(event.partnerContent.description):(catalog && event.partnerContent ? (copy.introduction.length>160?copy.introduction.slice(0,157).replace(/\s+\S*$/,'')+'…':copy.introduction) : copy.introduction) || `${event.title} · ${event.venue.name} · ${dateText(event.startDate, lang)}`;
  schema.description = seo?event.partnerContent.description:catalog&&event.partnerContent?.description ? copy.introduction+' '+event.partnerContent.description : description;
  if(seo&&localizedTitle){schema.name=headingTitle;schema.alternateName=event.title;}
  const alternateLanguages=seo?(catalogSeoLanguages.length>1?LANGUAGES.filter(l=>catalogSeoLanguages.includes(l)):[]):catalog?[]:LANGUAGES;
  const alternateLinks=alternateLanguages.map(language => `<link rel="alternate" hreflang="${language}" href="${ORIGIN + detailPath(event.slug, language)}">`).join('')+(alternateLanguages.includes('cs')?`<link rel="alternate" hreflang="x-default" href="${ORIGIN + detailPath(event.slug)}">`:'');
  const cityBack=catalog&&citySlug?cityBackLink(citySlug,{preview:cityPreview}):'';
  const head = `<title>${e(title)}</title><meta name="description" content="${e(description)}"><link rel="canonical" href="${e(canonical)}">
    ${(catalog || isEventDetailIndexable(event, now)) ? '' : '<meta name="robots" content="noindex, follow">'}
    ${alternateLinks}
    <meta property="og:type" content="website"><meta property="og:title" content="${e(title)}"><meta property="og:description" content="${e(description)}"><meta property="og:url" content="${e(canonical)}"><meta property="og:image" content="${e(event.image.url)}">
    <meta property="og:locale" content="${({ cs: 'cs_CZ', en: 'en_GB', de: 'de_DE', sk: 'sk_SK', pl: 'pl_PL', hu: 'hu_HU' })[lang]}">
    <meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${e(title)}"><meta name="twitter:description" content="${e(description)}"><meta name="twitter:image" content="${e(event.image.url)}">
    <script type="application/ld+json">${json({ '@context': 'https://schema.org', '@graph': [...(state === 'past' ? [] : [schema]),
      { '@type': 'WebPage', '@id': canonical + '#webpage', url: canonical, name: title, description, inLanguage: lang, isPartOf: { '@id': ORIGIN + '/#website' } },
      { '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'AJSEE', item: ORIGIN + (lang === 'cs' ? '/' : '/' + lang + '/') },
        { '@type': 'ListItem', position: 2, name: COPY[lang].labels.events, item: ORIGIN + (lang === 'cs' ? '/events' : '/' + lang + '/events/') },
        { '@type': 'ListItem', position: 3, name: seo?headingTitle:event.title, item: canonical } ] } ] })}</script>${catalog?CITY_DETAIL_CSS:''}`;
  const names = { cs: 'Čeština', en: 'English', de: 'Deutsch', sk: 'Slovenčina', pl: 'Polski', hu: 'Magyar' };
  const languages = `<details class="detail-languages"><summary aria-label="${e(COPY[lang].labels.languages)}">${names[lang]}</summary><ul>${LANGUAGES.map(language => `<li><a href="${detailPath(event.slug, language)}" lang="${language}" hreflang="${language}"${lang === language ? ' aria-current="true"' : ''}>${names[language]}</a></li>`).join('')}</ul></details>`;
  const html = shell.replace(HEAD_TOKEN, () => head).replace('</header>', () => (catalog ? '' : languages) + '</header>').replace(BODY_TOKEN, () => renderEventDetail(event, { now, lang, includeSkipLink:false, catalog, cityBack, displayTitle:localizedTitle })+(cityBack?'<script>('+installCityBack.toString()+')(document);</script>':''))
    .replace(/<body\b[^>]*>/i, tag => tag + skipLinkMarkup(lang));
  return catalog ? html : appendEventContextualLinks(html, event, lang, contextualLinks);
}
