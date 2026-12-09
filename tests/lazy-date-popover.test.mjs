import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { installLazyDatePopover } from '../src/utils/lazy-date-popover.js';

const markup = '<div class="filter-group date-combo"><label for="date-combo-button">Termín</label><button id="date-combo-button" type="button" aria-expanded="false">Kdykoliv</button></div><button id="other">Other</button>';
function page(lang = 'cs') {
  return new JSDOM('<html lang="' + lang + '"><body>' + markup + '</body></html>', { url: 'https://ajsee.cz/events', pretendToBeVisual: true });
}
const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve, reject;
  const promise = new Promise((ok, fail) => {resolve = ok; reject = fail;});
  return { promise, resolve, reject };
}

test('calendar is not requested at startup; first click loads once and opens once, subsequent clicks are immediate', async () => {
  const dom = page(), doc = dom.window.document, wait = deferred();
  let requests = 0;
  const calls = [];
  const load = () => {requests++; return wait.promise;};
  const dispose = installLazyDatePopover(doc,load);
  assert.equal(installLazyDatePopover(doc,load),dispose);
  await tick();
  assert.equal(requests,0);
  const anchor = doc.getElementById('date-combo-button');
  anchor.click(); anchor.click();
  await tick();
  assert.equal(requests,1);
  assert.equal(anchor.getAttribute('aria-busy'),'true');
  assert.match(doc.querySelector('[role=status]').textContent,/Načítám/);
  wait.resolve({toggleDatePopover: a => calls.push(a)});
  await tick();
  assert.deepEqual(calls,[anchor]);
  assert.equal(anchor.hasAttribute('aria-busy'),false);
  anchor.click();
  assert.deepEqual(calls,[anchor,anchor]);
  assert.equal(requests,1);
  dispose(); dom.window.close();
});

test('Escape and moving focus away cancel a pending open, even when the import completes later', async () => {
  for (const cancel of ['escape','focus','outside']) {
    const dom=page(), doc=dom.window.document, wait=deferred();
    let opens=0;
    const dispose=installLazyDatePopover(doc,()=>wait.promise);
    const anchor=doc.getElementById('date-combo-button');
    anchor.focus(); anchor.click();
    if(cancel==='escape') anchor.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    else if(cancel==='focus') doc.getElementById('other').focus();
    else doc.getElementById('other').click();
    wait.resolve({toggleDatePopover:()=>opens++});
    await tick();
    assert.equal(opens,0,cancel);
    assert.equal(anchor.hasAttribute('aria-busy'),false,cancel);
    anchor.click();
    assert.equal(opens,1,cancel);
    dispose(); dom.window.close();
  }
});

test('replaced or inert filter controls do not unexpectedly open the calendar after loading', async () => {
  for(const mode of ['replace','inert']){
    const dom=page(), doc=dom.window.document, wait=deferred();
    let opens=0;
    const dispose=installLazyDatePopover(doc,()=>wait.promise);
    const anchor=doc.getElementById('date-combo-button');
    anchor.click();
    if(mode==='replace') anchor.replaceWith(anchor.cloneNode(true));
    else anchor.parentElement.setAttribute('inert','');
    wait.resolve({toggleDatePopover:()=>opens++});
    await tick();
    assert.equal(opens,0);
    if(mode==='inert') anchor.parentElement.removeAttribute('inert');
    doc.getElementById('date-combo-button').click();
    assert.equal(opens,1);
    dispose(); dom.window.close();
  }
});

test('failed import clears busy state, reports a localized error and allows a later attempt', async () => {
  for(const lang of ['cs','en','de','sk','pl','hu']){
    const dom=page(lang), doc=dom.window.document;
    let attempts=0,opens=0;
    const dispose=installLazyDatePopover(doc,async()=>{
      if(++attempts===1) throw Error('network');
      return {toggleDatePopover:()=>opens++};
    });
    const anchor=doc.getElementById('date-combo-button');
    anchor.click(); await tick();
    assert.equal(anchor.hasAttribute('aria-busy'),false);
    assert.ok(doc.querySelector('[role=status]').textContent.length>20);
    assert.equal(opens,0);
    anchor.click(); await tick();
    assert.equal(attempts,2);
    assert.equal(opens,1);
    assert.equal(doc.querySelector('[role=status]').textContent,'');
    dispose(); dom.window.close();
  }
});

test('a page without date controls never requests the engine, and a later inserted button works', async () => {
  const dom=new JSDOM('<html lang="en"><body></body></html>'), doc=dom.window.document;
  let loads=0,opens=0;
  const dispose=installLazyDatePopover(doc,async()=>{loads++;return {toggleDatePopover:()=>opens++};});
  await tick(); assert.equal(loads,0);
  doc.body.innerHTML=markup;
  doc.getElementById('date-combo-button').click();
  await tick(); assert.equal(loads,1); assert.equal(opens,1);
  dispose(); dom.window.close();
});

test('all current and legacy entry points use only the lightweight loader and the calendar icon exists',async()=>{
  for(const name of ['home-entry','events-entry','main']){
    const source=await fs.readFile(new URL('../src/'+name+'.js',import.meta.url),'utf8');
    assert.match(source,/import '\.\/utils\/lazy-date-popover\.js';/);
    assert.doesNotMatch(source,/import '\.\/utils\/ajsee-date-popover\.js';/);
  }
  const svg=await fs.readFile(new URL('../public/icons/calendar.svg',import.meta.url),'utf8');
  assert.match(svg,/viewBox="0 0 24 24"/);
});
