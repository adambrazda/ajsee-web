// Narrow editorial recommendation policy, not a global catalogue taxonomy.
import { eventLocalStart } from '../event-date-time.js';
import { eventStartInstant } from '../event-calendar.js';
import { resolveEventLocation } from '../event-location.js';

const fold = value => String(value ?? '').normalize('NFKD').replace(/\p{M}/gu,'')
  .toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const rawTitleOf = event => typeof event.title === 'string' ? event.title :
  event.title?.cs || event.title?.en || Object.values(event.title || {}).find(v=>typeof v==='string') || event.name || '';
const titleOf = event => fold(rawTitleOf(event));
const values = value => Array.isArray(value) ? value.map(fold) : [];
const NON_SPECTATOR_TYPES = new Set(['gala','party','workshop','talk','meeting','conference','fair','retreat','tour']);
const SPORT_GENRES = new Set(['baseball','running','combat sports','motorsport','football','soccer','hockey','ice hockey','basketball','volleyball','tennis','handball','rugby','cycling','athletics','gymnastics','swimming','boxing','wrestling','martial arts','floorball','skiing','skating','equestrian','darts','cricket','golf','table tennis','badminton','futsal','motorcycle racing','esports']);
const NON_SPECTATOR_TITLE = /\b(?:ples(?:y|u|em|e)?|galavecer(?:y|a|u)?|gala vecer|vyhlaseni|predavani cen|awards|ballroom|workshop|kurz(?:y|u)?|lekce|skoleni|seminar|servis(?:u)? lyzi|joga|yoga|pilates|brunch|fitness class|training camp|tabor|soustredeni|afterparty|after party|fan meeting|autogramiada)\b/;
const COMPETITION_TITLE = /\b(?:utkani|zapas(?:y|u)?|turnaj(?:e|i)?|mistrovstvi|extraliga|liga|derby|play off|playoff|championship|tournament|match|race|grand prix|world cup|euroleague|fmx|motocross|motokros|box|boxing|mma|ufc|oktagon|kickbox|kickboxing|hokej|hockey|fotbal|football|basketbal|basketball|florbal|volejbal|tenis|tennis|hazena|rugby|biatlon|speedway|atletika|athletics|futsal|baseball|darts|sipky|krasobrusleni)\b/;
// These are real commercial variants in some feeds. Keep them searchable in
// the full catalogue but do not spend a second editorial recommendation on them.
const PACKAGE_TITLE = /\b(?:burger(?:em|u|y)?|hamburger(?:em)?|hospitality|vip (?:package|balicek|upgrade)|(?:package|balicek) (?:s |with )?(?:jidlem|obcerstvenim|food|meal|burger))\b/;

export function isSocialBall(event) {
  return /\b(?:ples(?:y|u|em|e)?)\b/.test(titleOf(event));
}

export function isSpectatorSport(event = {}) {
  const title = titleOf(event);
  const types = values(event.taxonomy?.eventTypes);
  const domains = values(event.taxonomy?.domains);
  const category = fold(event.category);
  if (!title || !(domains.includes('sport') || category === 'sport' || category === 'sports')) return false;
  if (NON_SPECTATOR_TITLE.test(title) || PACKAGE_TITLE.test(title) ||
      types.some(type=>NON_SPECTATOR_TYPES.has(type))) return false;
  return types.includes('competition') || types.includes('sport') ||
    COMPETITION_TITLE.test(title) ||
    values(event.taxonomy?.genres).some(genre=>SPORT_GENRES.has(genre));
}

// Do not fuzzy-match names, infer venues, or collapse unknown-time occurrences.
// Exact duplicates can be within one seller or across sellers.
export function distinctSpectatorOccurrences(events = []) {
  const seen = new Set();
  return events.filter(event=>{
    const {country, city, venueName}=resolveEventLocation(event);
    const title=titleOf(event), venue=fold(venueName), town=fold(city);
    const {time}=eventLocalStart(event);
    const instant=eventStartInstant(event);
    const key=title && venue && town && country && time && Number.isFinite(instant)
      ? JSON.stringify([country,town,venue,title,instant]) : '';
    if (!key) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Editorial diversity, not occurrence deduplication: only explicitly named
// rounds and full passes with a common title prefix and location are grouped.
// Preserve one pass and the earliest eligible round; ordinary performances
// with identical titles and different start times are not affected.
export function diversifySpectatorSeries(ordered = []) {
  const seen = new Set();
  return ordered.filter(event => {
    const match = rawTitleOf(event).match(/^(.+?)\s+[-–—]\s+(.+)$/u);
    if (!match) return true;
    const suffix = fold(match[2]);
    const kind = /^(?:full pass|festival pass|turnajova permanentka)$/.test(suffix)
      ? 'pass' : /^(?:round|kolo)\s+\d+$|^\d+\s+kolo$/.test(suffix) ? 'round' : '';
    if (!kind) return true;
    const {country, city, venueName}=resolveEventLocation(event);
    const base=fold(match[1]), town=fold(city), venue=fold(venueName);
    if (!base || !country || !town || !venue) return true;
    const key=JSON.stringify([country,town,venue,base,kind]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
