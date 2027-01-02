import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { eventPriceLabels, eventInventoryState, renderEventCommerce } from '../src/event-commerce.js';
import { mapTicketmasterEvent } from '../src/adapters/ticketmaster.js';
import { renderSharedEventCard } from '../src/event-card.js';
const clean = s => s.replace(/[\u00a0\u202f]/g,' ');
const now = Date.parse('2026-10-06T18:00:00Z');
const inv = (overrides = {}) => ({partner:'ticketmaster',ticketInventory:{source:'ticketmaster',scope:'seller',observedAt:'2026-10-06T17:59:00Z',status:'limited',remaining:37,...overrides}});

test('Ticketmaster preserves all price bounds without changing minimum-price filter metadata',()=>{
 const event = mapTicketmasterEvent({id:'price',name:'Price',dates:{status:{code:'onsale'}},priceRanges:[{min:490,max:1290,currency:'CZK'}]},'cs');
 assert.deepEqual(event.priceOptions,[{amount:490,currency:'CZK'}]);
 assert.equal(event.saleStatus,'onsale');
 assert.equal(clean(eventPriceLabels(event,'cs')[0]),'490 Kč – 1 290 Kč');
});
test('single minimum, free minimum, decimals and missing price stay distinct',()=>{
 assert.equal(clean(eventPriceLabels({priceFrom:'350 Kč'},'cs')[0]),'Od 350 Kč');
 assert.equal(clean(eventPriceLabels({priceFrom:0,currency:'EUR'},'en')[0]),'From €0');
 assert.equal(eventPriceLabels({priceFrom:null,currency:'EUR'}).length,0);
 assert.equal(eventPriceLabels({priceRanges:[null,{min:' ',currency:'EUR'}],priceOptions:[null]}).length,0);
 assert.equal(eventPriceLabels({priceFrom:'no price'}).length,0);
 assert.equal(eventPriceLabels({priceFrom:'-40 Kč'}).length,0);
 assert.match(eventPriceLabels({priceFrom:'28.50 GBP'},'en')[0],/28\.50/);
});
test('text ranges and narrow spaces are parsed safely, explanatory numbers are not concatenated',()=>{
 assert.equal(clean(eventPriceLabels({priceFrom:'490–1\u202f290 Kč'},'cs')[0]),'490 Kč – 1 290 Kč');
 assert.equal(clean(eventPriceLabels({priceFrom:'4\u202f990 Kč'},'cs')[0]),'Od 4 990 Kč');
 assert.equal(eventPriceLabels({priceFrom:'500 Kč (2 osoby)'}).length,0);
 assert.equal(eventPriceLabels({priceFrom:'900–500 Kč'}).length,0);
 assert.equal(eventPriceLabels({priceFrom:'<img src=x onerror=alert(1)>500 Kč'}).length,0);
});
test('range grouping preserves currencies and never invents an upper bound',()=>{
 const p=eventPriceLabels({priceRanges:[{min:10,max:20,currency:'GBP'},{min:5,max:30,currency:'GBP'},{min:100,max:200,currency:'CZK'}]},'en');
 assert.equal(p.length,2); assert.match(p[0],/5.*30/); assert.match(p[1],/100.*200/);
 assert.match(eventPriceLabels({priceRanges:[{min:10,max:20,currency:'EUR'},{min:5,currency:'EUR'}]},'en')[0],/^From/);
});
test('merged ticket options use minimum per currency without false currency conversions',()=>{
 const p=eventPriceLabels({ticketOptions:[{priceFrom:'500 CZK'},{priceFrom:'390 CZK'},{priceFrom:'20 EUR'}]},'en');
 assert.equal(p.length,2);assert.match(p[0],/390/);assert.match(p[1],/20/);
});
test('current providers remain neutral; provider sale flags do not masquerade as inventory',()=>{
 for(const event of [{partner:'smsticket',priceFrom:'500 Kč'},{partner:'ticketmaster',saleStatus:'onsale'},{partner:'ticketmaster',saleStatus:'offsale'},{}]){
  assert.equal(eventInventoryState(event,now).status,'unknown');
 }
 const offsaleHtml=renderEventCommerce({partner:'ticketmaster',saleStatus:'offsale'},'cs');
 assert.doesNotMatch(offsaleHtml,/Vyprodáno|Dostatek|Prodej není otevřen|class="event-sale-status"/);
});
test('verified inventory statuses produce distinct tones and seller-scoped sold-out badge',()=>{
 for(const [status,tone] of [['plentiful','green'],['limited','orange'],['last','red'],['sold_out','neutral'],['available','neutral'],['unavailable','neutral']]){
  assert.equal(eventInventoryState(inv({status,remaining:null}),now).tone,tone);
 }
 assert.match(renderEventCommerce(inv({status:'sold_out',remaining:0}),'cs',{now}),/>Vyprodáno</);
});
test('missing, stale, future, wrong-seller and contradictory inventory evidence never renders availability',()=>{
 for(const changes of [{observedAt:''},{observedAt:'2026-10-06T17:00:00Z'},{observedAt:'2026-10-06T19:00:00Z'},{source:'other'},{scope:'venue'},{status:'sold_out',remaining:5},{status:'last',remaining:0}]){
  assert.equal(eventInventoryState(inv(changes),now).status,'unknown');
  assert.doesNotMatch(renderEventCommerce(inv(changes),'cs',{detail:true,now}),/class="event-stock"|class="event-stock-help"|class="event-stock-count"/);
 }
 assert.equal(eventInventoryState({...inv(),saleStatus:'canceled'},now).status,'canceled');
 assert.equal(eventInventoryState({ticketInventory:{...inv().ticketInventory,source:undefined}},now).status,'unknown');
});
test('count under 100 is only shown in detail with evidence and last-updated time',()=>{
 assert.match(renderEventCommerce(inv(),'cs',{detail:true,now}),/přibližně 37 vstupenek/);
 assert.match(renderEventCommerce(inv(),'cs',{detail:true,now}),/Aktualizováno:/);
 assert.doesNotMatch(renderEventCommerce(inv(),'cs',{now}),/přibližně 37/);
 for(const remaining of [100,101,null,-1,1.5,'37']) assert.doesNotMatch(renderEventCommerce(inv({remaining}),'cs',{detail:true,now}),/přibližně/);
});
test('all six locales keep prices and price notes while omitting unavailable inventory',()=>{
 for(const locale of ['cs','sk','en','de','pl','hu']){
  const html=renderEventCommerce({priceFrom:'500 Kč'},locale,{detail:true});
  assert.match(html,/500/);assert.doesNotMatch(html,/undefined|NaN/);
  assert.doesNotMatch(html,/class="event-stock"/);
  if(locale!=='cs') assert.doesNotMatch(html,/Ověřit dostupnost|Cena u prodejce/);
 }
});
test('card exposes a touch/keyboard-native expandable explanation and a hover title',()=>{
 const dom=new JSDOM(renderSharedEventCard({event:{...inv({observedAt:new Date().toISOString()}),priceFrom:'390 Kč'},locale:'en'}));
 const details=dom.window.document.querySelector('.event-stock');
 const summary=details.querySelector('summary');
 assert.match(summary.title,/seller/);
 assert.equal(details.open,false);summary.click();assert.equal(details.open,true);summary.click();assert.equal(details.open,false);
 assert.match(dom.window.document.querySelector('.event-price').textContent,/From/);
 assert.equal(dom.window.document.querySelector('.event-stock-dot').getAttribute('aria-hidden'),'true');
 dom.window.close();
});

test('the footer adapts to wider seller names and prices without moving the seller badge',()=>{
 const source=readFileSync(new URL('../src/event-card.js',import.meta.url),'utf8');
 assert.match(source,/\.event-commerce-row\s*\{[^}]*flex-wrap:\s*wrap/);
 assert.doesNotMatch(source,/max-width:\s*104px/);
 for(const locale of ['cs','en','de','sk','pl','hu']){
  for(const [partner,priceFrom] of [['colosseumticket','680–760 Kč'],['smsticket','450 Kč'],['ticketmaster',null]]){
   const event={partner,priceFrom};
   const dom=new JSDOM(renderSharedEventCard({event,locale,ticketsHref:'https://example.test/event'}));
   try{
    const doc=dom.window.document;
    const row=doc.querySelector('.event-commerce-row');
    assert.equal(row.firstElementChild.className,'event-partner-badge');
    assert.equal(row.querySelectorAll('.event-partner-badge').length,1);
    const labels=eventPriceLabels(event,locale);
    assert.deepEqual([...row.querySelectorAll('.event-price')].map(node=>node.textContent.trim()),labels);
    assert.ok(doc.querySelector('.event-card-footer a.ticket[href]'));
   }finally{dom.window.close();}
  }
 }
});

test('one seller badge sits next to the price above the purchase link',()=>{
 const dom=new JSDOM(renderSharedEventCard({event:{...inv({observedAt:new Date().toISOString()}),priceFrom:'390 Kč'},locale:'cs'}));
 const doc=dom.window.document;
 const badges=[...doc.querySelectorAll('.event-partner-badge')];
 assert.equal(badges.length,1);
 assert.equal(doc.querySelector('.event-image-frame > .event-partner-badge'),null);
 assert.equal(doc.querySelector('.event-card-footer .event-commerce-row').firstElementChild,badges[0]);
 assert.equal(doc.querySelector('.event-commerce-row > .event-commerce') !== null,true);
 assert.equal(doc.querySelector('.event-stock-label').textContent,'Omezený počet míst');
 assert.match(doc.querySelector('.event-stock summary').title,/Omezený počet míst/);
 dom.window.close();
});

test('cards with no seller price show the seller and usable purchase link',()=>{
 const dom=new JSDOM(renderSharedEventCard({event:{partner:'ticketmaster'},locale:'cs',ticketsHref:'https://example.test/event'}));
 const doc=dom.window.document;
 assert.equal(doc.querySelector('.event-price'),null);
 assert.equal(doc.querySelector('.event-commerce-row').textContent.trim(),'Ticketmaster');
 assert.ok(doc.querySelector('.event-card-footer a.ticket[href]'));
 assert.match(renderEventCommerce({},'cs',{detail:true}),/Cena u prodejce/);
 dom.window.close();
});

test('compact card keeps two accessible detail triggers and one direct purchase link with the shared arrow',()=>{
 const dom=new JSDOM(renderSharedEventCard({event:{partner:'ticketmaster',priceFrom:'390 Kč'},modalId:'tm-premium',titleRaw:'Koncert',titleHtml:'Koncert',ticketsHref:'https://example.com/tickets',ticketLabelHtml:'Vstupenky'}));
 const doc=dom.window.document;
 const triggers=[...doc.querySelectorAll('.js-event-detail')];
 assert.equal(triggers.length,2);
 assert(triggers.every(e=>e.tagName==='BUTTON'&&e.dataset.eventId==='tm-premium'));
 assert.equal(doc.querySelector('.btn-event.detail'),null);
 const ticket=doc.querySelector('.btn-event.ticket');
 assert.equal(ticket.textContent.trim(),'Vstupenky');
 assert.equal(ticket.href,'https://example.com/tickets');
 assert(ticket.querySelector('svg.event-ticket-arrow[aria-hidden="true"]'));
 assert.equal(doc.querySelector('.event-stock'),null);
 dom.window.close();
});

test('cards and detail retain price without a placeholder semaphore before inventory integration',()=>{
 for(const detail of [false,true]){
  const dom=new JSDOM(renderEventCommerce({partner:'smsticket',priceFrom:'498 Kč'},'cs',{detail}));
  const doc=dom.window.document;
  assert.match(clean(doc.querySelector('.event-price').textContent),/498 Kč/);
  assert.equal(doc.querySelector('.event-stock, .event-stock-help, .event-stock-count'),null);
  assert(doc.querySelector('.event-commerce--price-only'));
  if(detail){
   const price=doc.querySelector('.event-price');
   assert.match(doc.getElementById(price.getAttribute('aria-describedby')).textContent,/Orientační cena/);
  }
  dom.window.close();
 }
 const dom=new JSDOM(renderEventCommerce({saleStatus:'canceled'},'cs'));
 assert.equal(dom.window.document.querySelector('.event-sale-status').textContent,'Akce zrušena');
 assert.equal(dom.window.document.querySelector('.event-stock'),null);
 dom.window.close();
});

test('verified seller sell-out removes only the purchase link while leaving event details accessible',()=>{
 const event=inv({status:'sold_out',remaining:0,observedAt:new Date().toISOString()});
 const dom=new JSDOM(renderSharedEventCard({event,ticketsHref:'https://example.com/tickets',ticketLabelHtml:'Vstupenky'}));
 const ticket=dom.window.document.querySelector('.btn-event.ticket');
 assert.equal(ticket,null);
 assert.match(dom.window.document.querySelector('.event-sold-badge').textContent,/Vyprodáno/);
 assert.equal(dom.window.document.querySelectorAll('.js-event-detail').length,2);
 dom.window.close();
});

test('nightly free seats of ColosseumTicket give the approved levels and expire after a missed night',()=>{
 const seen='2026-10-06T03:40:00Z', row=(seats,more={})=>({partner:'colosseumticket',seats,seatsObservedAt:seen,...more});
 for(const [seats,status] of [[0,'sold_out'],[1,'last'],[10,'last'],[11,'limited'],[50,'limited'],[51,'plentiful']]) assert.equal(eventInventoryState(row(seats),now).status,status);
 assert.equal(eventInventoryState(row(5),Date.parse(seen)+27*3600000).status,'unknown');
 for(const bad of [row(null),row(-1),row(5,{partner:'smsticket'}),row(0,{seatsObservedAt:undefined}),row(0,{ticketOptions:[{provider:'smsticket'},{provider:'colosseumticket'}]})]) assert.equal(eventInventoryState(bad,now).status,'unknown');
 // The exact number is out of date during the day and stays off the page.
 assert.doesNotMatch(renderEventCommerce(row(7),'cs',{detail:true,now}),/class="event-stock-count"/);
});
