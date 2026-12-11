// /src/ticketmaster-test.js

import { fetchTicketmasterGuarded } from '../shared/ticketmaster-quota.js';

const API_KEY = process.env.TM_API_KEY || process.env.TICKETMASTER_API_KEY;
const BASE_URL = 'https://app.ticketmaster.com/discovery/v2/events.json';

async function loadEvents() {
  if (!API_KEY) throw new Error('Ticketmaster API key is not configured');
  const url = new URL(BASE_URL);
  url.search = new URLSearchParams({ countryCode: 'CZ', locale: 'cs', apikey: API_KEY });
  try {
    const res = await fetchTicketmasterGuarded(url);
    if (!res.ok) {
      throw new Error('Ticketmaster request failed');
    }
    const data = await res.json();

    // Výpis do konzole
    if (data._embedded && data._embedded.events) {
      data._embedded.events.forEach(event => {
        console.log(event.name); // zde je název akce
      });
    } else {
      console.log('Žádné akce nenalezeny.');
    }
  } catch (e) {
    console.error('Ticketmaster diagnostic request failed');
  }
}

loadEvents().catch(() => { console.error('Ticketmaster diagnostic configuration missing'); process.exitCode = 1; });
