import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';

// Check the actual compiled stylesheet and server shells. JSDOM does not
// calculate layout; real browser scrollWidth checks remain a release gate.
test('event detail and landing share the mobile closed-drawer rule at the header breakpoint',()=>{
  const shell=fs.readFileSync('dist/event-detail-assets/cs.txt','utf8');
  const dom=new JSDOM(shell);
  try{
    const doc=dom.window.document;
    const css=[...doc.querySelectorAll('link[rel="stylesheet"][href^="/assets/"]')]
      .map(node=>fs.readFileSync('dist'+node.getAttribute('href'),'utf8')).join('\n');
    const scope=String.raw`body:is\(\[data-page=["']?event-detail["']?\],\s*\[data-page=["']?event-landing["']?\]\)`;
    const compact=css.replace(/\s+/g,'');
    assert.match(compact,new RegExp('@media\\(max-width:1100px\\)\\{'+scope+'\\.main-nav\\{[^}]*transform:none[^}]*transition:none[^}]*\\}'+scope+'\\.main-nav:not\\(\\.open\\)\\{display:none;?\\}'));
    assert.match(compact,/@media\(max-width:1100px\)\{[\s\S]*?\.main-nav\.open\{[^}]*visibility:visible/);
    assert.ok(!/html\{[^}]*overflow-x:(?:clip|hidden)/.test(compact),'do not mask document overflow');
    assert.ok(!/body:is\(\[data-page=["']?event-detail["']?\],\[data-page=["']?event-landing["']?\]\)\{[^}]*overflow-x:(?:clip|hidden)/.test(compact));
  }finally{dom.window.close();}
  for(const lang of ['cs','en','de','sk','pl','hu']){
    const d=new JSDOM(fs.readFileSync('dist/event-detail-assets/'+lang+'.txt','utf8'));
    try{
      const doc=d.window.document, nav=doc.querySelector('.main-nav'), button=doc.querySelector('.hamburger-btn');
      assert.ok(nav.id && button && doc.querySelector('.menu-close') && doc.querySelector('.menu-overlay-bg'),lang);
      assert.ok(!nav.classList.contains('open'),lang);
      assert.equal(button.getAttribute('aria-expanded'),'false',lang);
      assert.equal(button.getAttribute('aria-controls'),nav.id,lang);
      assert.ok(nav.querySelectorAll('a[href]').length>=5,lang);
    }finally{d.window.close();}
  }
});

test('shared drawer restores focus after Escape, close, overlay and navigation and unlocks body on resize',async()=>{
  const dom=new JSDOM('<html lang="cs"><body data-page="event-detail"><header class="site-header"><button class="hamburger-btn" style="display:flex">Open</button><nav class="main-nav" id="nav"><button class="menu-close">Close</button><ul><li><a href="/events">Events</a></li></ul></nav><div class="menu-overlay-bg"></div></header></body></html>',{url:'https://ajsee.cz/udalosti/test/',pretendToBeVisual:true});
  const w=dom.window,d=w.document;
  const globals={window:w,document:d,location:w.location,MutationObserver:w.MutationObserver,requestAnimationFrame:w.requestAnimationFrame.bind(w)};
  const original=Object.fromEntries(Object.keys(globals).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  for(const [key,value] of Object.entries(globals))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
  try{
    const {initNav}=await import('../src/nav-core.js');
    initNav({lang:'cs'});
    const button=d.querySelector('.hamburger-btn'), nav=d.querySelector('.main-nav'),close=d.querySelector('.menu-close'),overlay=d.querySelector('.menu-overlay-bg'),link=nav.querySelector('a');
    for (const element of [close,link]) element.getClientRects=()=>[{width:44,height:44}];
    link.addEventListener('click',event=>event.preventDefault());
    for(const action of [()=>d.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true})),()=>close.click(),()=>overlay.click(),()=>link.click()]){
      button.focus();button.click();
      await new Promise(resolve=>w.requestAnimationFrame(resolve));
      assert.ok(nav.classList.contains('open'));
      assert.equal(d.activeElement,close);
      assert.equal(button.getAttribute('aria-expanded'),'true');
      assert.equal(d.body.style.overflow,'hidden');
      const tab = new w.KeyboardEvent('keydown',{key:'Tab',shiftKey:true,bubbles:true,cancelable:true});
      close.dispatchEvent(tab);assert.ok(tab.defaultPrevented);assert.equal(d.activeElement,link);
      link.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}));
      assert.equal(d.activeElement,close);
      action();
      assert.ok(!nav.classList.contains('open'));
      assert.equal(button.getAttribute('aria-expanded'),'false');
      assert.equal(d.activeElement,button);
      assert.equal(d.body.style.overflow,'');
      assert.ok(!overlay.classList.contains('active'));
    }
    button.click();await new Promise(resolve=>w.requestAnimationFrame(resolve));
    button.style.display='none';w.dispatchEvent(new w.Event('resize'));
    assert.ok(!nav.classList.contains('open'));assert.equal(d.body.style.overflow,'');assert.equal(d.activeElement,link);
  }finally{
    dom.window.close();
    for(const [key,descriptor] of Object.entries(original))if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];
  }
});
