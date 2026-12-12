import policy from '../content/home/featured.json' with { type: 'json' };
import config from '../content/home/hooks.json' with { type: 'json' };
import { featuredEventKey, homeFeaturedBucket } from './home-featured-selection.js';

const COPY = {
  "metal": {
    "cs": "Naživo má metal úplně jinou sílu.",
    "en": "Metal hits differently live.",
    "de": "Live entfaltet Metal eine ganz andere Kraft.",
    "sk": "Naživo má metal úplne inú silu.",
    "pl": "Metal na żywo ma zupełnie inną moc.",
    "hu": "A metal élőben egészen más erővel hat."
  },
  "rock": {
    "cs": "Rock patří na pódium, nejen do sluchátek.",
    "en": "Rock belongs on stage, not just in headphones.",
    "de": "Rock gehört auf die Bühne, nicht nur in die Kopfhörer.",
    "sk": "Rock patrí na pódium, nielen do slúchadiel.",
    "pl": "Rock należy do sceny, nie tylko do słuchawek.",
    "hu": "A rock a színpadra való, nem csak a fejhallgatóba."
  },
  "concert": {
    "cs": "Vyměňte playlist za živou hudbu.",
    "en": "Swap your playlist for live music.",
    "de": "Tausch die Playlist gegen Livemusik.",
    "sk": "Vymeňte playlist za živú hudbu.",
    "pl": "Zamień playlistę na muzykę na żywo.",
    "hu": "Cseréld a lejátszási listát élő zenére."
  },
  "stage": {
    "cs": "Příběh, který nejlépe zažijete v hledišti.",
    "en": "A story best experienced from the audience.",
    "de": "Eine Geschichte, die man am besten im Zuschauerraum erlebt.",
    "sk": "Príbeh, ktorý najlepšie zažijete v hľadisku.",
    "pl": "Historia, którą najlepiej przeżyć na widowni.",
    "hu": "Egy történet, amelyet a nézőtérről érdemes átélni."
  },
  "sport": {
    "cs": "Sportovní atmosféra, kterou zažijete přímo na místě.",
    "en": "Experience the sporting atmosphere in person.",
    "de": "Sportatmosphäre, die man vor Ort erleben kann.",
    "sk": "Športová atmosféra, ktorú zažijete priamo na mieste.",
    "pl": "Sportowa atmosfera, której doświadczysz na miejscu.",
    "hu": "Sporthangulat, amelyet a helyszínen élhetsz át."
  },
  "festival": {
    "cs": "Festival je víc než jen další položka v kalendáři.",
    "en": "A festival is more than another date in the diary.",
    "de": "Ein Festival ist mehr als ein Termin im Kalender.",
    "sk": "Festival je viac než len ďalšia položka v kalendári.",
    "pl": "Festiwal to więcej niż kolejna data w kalendarzu.",
    "hu": "Egy fesztivál több mint egy újabb dátum a naptárban."
  },
  "other": {
    "cs": "Objevte další zážitek naživo.",
    "en": "Discover another live experience.",
    "de": "Entdecke ein weiteres Live-Erlebnis.",
    "sk": "Objavte ďalší zážitok naživo.",
    "pl": "Odkryj kolejne wydarzenie na żywo.",
    "hu": "Fedezz fel egy újabb élő élményt."
  }
};

export function homeTipCopy(event, locale = 'cs') {
  const lang = String(locale).toLowerCase().split(/[-_]/)[0];
  const pick = value => value?.[lang] || value?.en || '';
  const key = event.providerEventId ? event.partner + '-' + event.providerEventId : event.id;
  const approved = pick(policy.editorialReasons?.[key]);
  if (approved) return { text: approved, kind: config.personalReasonKeys.includes(key) ? 'personal' : 'hook' };
  const title = featuredEventKey(event);
  const editorial = config.hooks.find(item => event.partner === item.provider &&
    (title === item.titlePrefix || title.startsWith(item.titlePrefix + ' ')) &&
    (!item.requiredTitleToken || title.split(' ').includes(item.requiredTitleToken)));
  if (editorial) return { text: pick(editorial.copy), kind: 'hook' };
  const bucket = homeFeaturedBucket(event);
  const genres = event.taxonomy?.genres || [];
  const fallback = bucket === 'concert' && genres.includes('metal') ? 'metal'
    : bucket === 'concert' && genres.includes('rock') ? 'rock' : bucket;
  return { text: pick(COPY[fallback] || COPY.other), kind: 'hook' };
}
