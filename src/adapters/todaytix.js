// Curated white-label discovery products; not verified performance inventory.
const products = [
  {
    "id": "308",
    "title": "Phantom of the Opera",
    "venue": "His Majesty's Theatre",
    "url": "https://ajsee.tixculture.com/london/shows/308-the-phantom-of-the-opera"
  },
  {
    "id": "20561",
    "title": "Hamilton",
    "venue": "Victoria Palace Theatre",
    "url": "https://ajsee.tixculture.com/london/shows/20561-hamilton"
  },
  {
    "id": "300",
    "title": "Les Misérables",
    "venue": "Sondheim Theatre",
    "url": "https://ajsee.tixculture.com/london/shows/300-les-miserables"
  },
  {
    "id": "40713",
    "title": "Oliver!",
    "venue": "Gielgud Theatre",
    "url": "https://ajsee.tixculture.com/london/shows/40713-oliver"
  },
  {
    "id": "302",
    "title": "The Lion King",
    "venue": "Lyceum Theatre",
    "url": "https://ajsee.tixculture.com/london/shows/302-the-lion-king"
  },
  {
    "id": "47105",
    "title": "Harry Potter and the Cursed Child",
    "venue": "Palace Theatre",
    "url": "https://ajsee.tixculture.com/london/shows/47105-harry-potter-and-the-cursed-child-one-part"
  },
  {
    "id": "304",
    "title": "Mamma Mia!",
    "venue": "Novello Theatre",
    "url": "https://ajsee.tixculture.com/london/shows/304-mamma-mia"
  },
  {
    "id": "44232",
    "title": "Paddington The Musical",
    "venue": "Savoy Theatre",
    "url": "https://ajsee.tixculture.com/london/shows/44232-paddington-the-musical"
  },
  {
    "id": "12201",
    "title": "SIX the Musical",
    "venue": "Vaudeville Theatre",
    "url": "https://ajsee.tixculture.com/london/shows/12201-six"
  },
  {
    "id": "313",
    "title": "Wicked",
    "venue": "Apollo Victoria Theatre",
    "url": "https://ajsee.tixculture.com/london/shows/313-wicked"
  },
  {
    "id": "305",
    "title": "Matilda The Musical",
    "venue": "Cambridge Theatre",
    "url": "https://ajsee.tixculture.com/london/shows/305-matilda-the-musical"
  },
  {
    "id": "333",
    "title": "The Mousetrap",
    "venue": "St. Martin's Theatre",
    "url": "https://ajsee.tixculture.com/london/shows/333-mousetrap"
  },
  {
    "id": "345",
    "title": "The Play That Goes Wrong",
    "venue": "Duchess Theatre",
    "url": "https://ajsee.tixculture.com/london/shows/345-play-that-goes-wrong"
  },
  {
    "id": "25334",
    "title": "Witness for the Prosecution",
    "venue": "London County Hall",
    "url": "https://ajsee.tixculture.com/london/shows/25334-witness-for-the-prosecution"
  }
];
export function fetchEvents({locale='en',filters={}}={}) {
  const city=String(filters.city||'').trim().toLowerCase();
  const country=String(filters.countryCode||'').toUpperCase();
  if ((city && city!=='london') || (country && country!=='GB')) return [];
  if (!city && country!=='GB' && !filters.keyword) return [];
  if (filters.dateFrom || filters.dateTo) return [];
  return products.map(p=>({id:'todaytix-'+p.id,title:{[locale]:p.title,en:p.title},description:{},category:'theatre',datetime:null,dateAvailability:{dateTBA:true},location:{city:'London',actualCity:'London',country:'GB'},venue:{city:'London',name:p.venue},partner:'todaytix',sourceName:'TodayTix',url:p.url,tickets:p.url,priceFrom:null,currency:'GBP',priceOptions:[],saleStatus:'',availabilityVerified:false,productType:'production'}));
}
