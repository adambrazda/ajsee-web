// London shows inside the Events search, AI search included. They are sold on
// our TodayTix site and live on their own pages, so they form a separate row.
import { getRatesForPriceFilter } from './event-price-rates.js';
import { isLondon, londonMatches } from '../shared/london/search.js';

const COPY = {
  cs: { here: 'Muzikály, divadlo a zážitky v Londýně', also: 'Hrají také v Londýně', all: 'Celá londýnská nabídka', from: p => `Od ${p}`, dates: 'Volné termíny uvidíte u vstupenek.' },
  en: { here: 'Musicals, theatre and experiences in London', also: 'Also on in London', all: 'The full London offer', from: p => `From ${p}`, dates: 'You will see the available dates with the tickets.' },
  de: { here: 'Musicals, Theater und Erlebnisse in London', also: 'Auch in London zu sehen', all: 'Das gesamte London-Angebot', from: p => `Ab ${p}`, dates: 'Freie Termine sehen Sie bei den Tickets.' },
  sk: { here: 'Muzikály, divadlo a zážitky v Londýne', also: 'Hrajú aj v Londýne', all: 'Celá londýnska ponuka', from: p => `Od ${p}`, dates: 'Voľné termíny uvidíte pri vstupenkách.' },
  pl: { here: 'Musicale, teatr i atrakcje w Londynie', also: 'Grają także w Londynie', all: 'Cała oferta londyńska', from: p => `Od ${p}`, dates: 'Wolne terminy zobaczysz przy biletach.' },
  hu: { here: 'Musicalek, színház és élmények Londonban', also: 'Londonban is játsszák', all: 'A teljes londoni kínálat', from: p => `${p}-tól`, dates: 'A szabad időpontokat a jegyeknél látod.' }
};
const ID = 'eventsLondon', loaded = new Map();
let latest = 0;

const load = lang => {
  if (!loaded.has(lang)) loaded.set(lang, fetch(`/data/london-search-${lang}.json`).then(response => response.ok ? response.json() : Promise.reject(Error('HTTP ' + response.status))).then(data => Array.isArray(data) ? data : [])
    .catch(() => { loaded.delete(lang); return []; }));
  return loaded.get(lang);
};
const make = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

export function londonSection({ items, here }, lang, { dates = false } = {}) {
  const copy = COPY[lang], home = (lang === 'cs' ? '' : '/' + lang) + '/destinace/londyn/';
  const section = make('section', 'events-london');
  section.id = ID;
  section.setAttribute('aria-labelledby', ID + 'Title');
  const heading = make('h3', '', here ? copy.here : copy.also);
  heading.id = ID + 'Title';
  section.append(heading);
  if (items.length) {
    const list = make('ul');
    for (const item of items) {
      const row = make('li'), link = make('a'), image = make('img');
      link.href = home + item.slug + '/';
      link.dataset.placement = 'events_london';
      Object.assign(image, { src: `${item.poster}?w=300&h=450&fit=fill&fm=webp&q=75`, alt: '', width: 300, height: 450, loading: 'lazy', decoding: 'async' });
      link.append(image, make('strong', '', item.title), make('span', '', item.venue));
      if (item.price) link.append(make('span', 'events-london-price', copy.from('£' + item.price)));
      row.append(link);
      list.append(row);
    }
    section.append(list);
  }
  const more = make('p'), all = make('a', '', copy.all);
  all.href = home;
  if (dates && items.length) more.append(copy.dates + ' ');
  more.append(all);
  section.append(more);
  return section;
}

// Resolves to the number of London shows that answer this search.
export async function syncLondonResults(list, locale, filters) {
  const run = ++latest, lang = COPY[locale] ? locale : 'cs', here = isLondon(filters), old = document.getElementById(ID);
  const searched = here || !filters?.city && filters?.placeType !== 'nearMe' && String(filters?.keyword || '').trim().length > 2;
  if (!searched) { old?.remove(); return 0; }
  const [products, rates] = await Promise.all([load(lang), getRatesForPriceFilter(filters).catch(() => null)]);
  const found = londonMatches(products, filters, { rates: rates || {} });
  if (run !== latest) return found?.total || 0;
  document.getElementById(ID)?.remove();
  if (!found?.total && !here) return 0;
  const section = londonSection(found || { items: [], here }, lang, { dates: Boolean(filters.dateFrom || filters.dateTo) });
  // A chosen city comes first; a title found without a city only adds an option.
  if (here) list.before(section); else list.after(section);
  return found?.total || 0;
}
