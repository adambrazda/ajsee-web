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
    const drawerRules = [...compact.matchAll(/@media\(max-width:1100px\)\{((?:[^{}]*\{[^{}]*\})+)\}/g)].map(match=>match[1]).join('');
    assert.match(drawerRules,new RegExp(scope+'\\.detail-languages\\{[^}]*right:80px[^}]*top:18px'));
    assert.match(drawerRules,new RegExp(scope+'\\.detail-language\\{display:none;?\\}'));
    assert.match(compact,/@media\(min-width:1101px\)and\(max-width:1120px\)/);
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
  const dom=new JSDOM('<html lang="cs"><body data-page="event-detail"><header class="site-header"><button class="hamburger-btn" style="display:flex">Open</button><nav class="main-nav" id="nav"><button class="menu-close">Close</button><ul><li><a href="/events">Events</a></li></ul></nav><div class="menu-overlay-bg"></div></header><main><button>Background</button></main><aside inert>Already isolated</aside></body></html>',{url:'https://ajsee.cz/udalosti/test/',pretendToBeVisual:true});
  const w=dom.window,d=w.document;
  const globals={window:w,document:d,location:w.location,MutationObserver:w.MutationObserver,requestAnimationFrame:w.requestAnimationFrame.bind(w)};
  const original=Object.fromEntries(Object.keys(globals).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  for(const [key,value] of Object.entries(globals))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
  try{
    const {initNav}=await import('../src/nav-core.js');
    initNav({lang:'cs'});
    const button=d.querySelector('.hamburger-btn'), nav=d.querySelector('.main-nav'),close=d.querySelector('.menu-close'),overlay=d.querySelector('.menu-overlay-bg'),link=nav.querySelector('a');
    const main=d.querySelector('main'), aside=d.querySelector('aside');
    assert.ok(nav.hasAttribute('inert'),'closed mobile drawer is inert');
    assert.ok(!main.hasAttribute('inert'));
    for (const element of [close,link]) element.getClientRects=()=>[{width:44,height:44}];
    link.addEventListener('click',event=>event.preventDefault());
    for(const action of [()=>d.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true})),()=>close.click(),()=>overlay.click(),()=>link.click()]){
      button.focus();button.click();
      await new Promise(resolve=>w.requestAnimationFrame(resolve));
      assert.ok(nav.classList.contains('open'));
      assert.equal(d.activeElement,close);
      assert.equal(button.getAttribute('aria-expanded'),'true');
      assert.equal(d.body.style.overflow,'hidden');
      assert.ok(main.hasAttribute('inert'));
      assert.ok(button.hasAttribute('inert'));
      assert.ok(!nav.hasAttribute('inert'));
      assert.ok(!overlay.hasAttribute('inert'));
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
      assert.ok(nav.hasAttribute('inert'));
      assert.ok(!main.hasAttribute('inert'));
      assert.ok(!button.hasAttribute('inert'));
      assert.ok(aside.hasAttribute('inert'),'pre-existing isolation survives');
    }
    // Preserve prior scroll state and isolate content inserted while open.
    d.body.style.overflow='scroll';
    button.click();button.click();
    const late=d.createElement('section');late.className='cookie-banner';d.body.appendChild(late);
    await new Promise(resolve=>w.requestAnimationFrame(resolve));
    assert.ok(late.hasAttribute('inert'));
    close.click();
    assert.equal(d.body.style.overflow,'scroll');
    assert.ok(!late.hasAttribute('inert'));
    d.body.style.overflow='';
    // Normal resize and the actual Chromium ordering (blur before resize).
    for (const browserBlur of [false,true]) {
      button.style.display='flex';
      button.focus();button.click();await new Promise(resolve=>w.requestAnimationFrame(resolve));
      assert.equal(d.activeElement,close);
      button.style.display='none';
      if(browserBlur){close.blur();assert.equal(d.activeElement,d.body);}
      w.dispatchEvent(new w.Event('resize'));
      assert.ok(!nav.classList.contains('open'));
      assert.equal(d.body.style.overflow,'');
      assert.equal(button.getAttribute('aria-expanded'),'false');
      assert.equal(d.activeElement,link);
      assert.ok(!nav.hasAttribute('inert'),'desktop links are interactive');
    }
    // Do not steal focus from an independently focused control.
    const other=d.createElement('button');d.body.appendChild(other);
    button.style.display='flex';button.click();
    await new Promise(resolve=>w.requestAnimationFrame(resolve));other.focus();
    button.style.display='none';w.dispatchEvent(new w.Event('resize'));
    assert.equal(d.activeElement,other);
    assert.equal(d.body.style.overflow,'');
  }finally{
    dom.window.close();
    for(const [key,descriptor] of Object.entries(original))if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];
  }
});

// Verify the actual shipped rule in page-specific CSS, including SSR shells.
test('mobile navigation hides the undecided cookie banner in compiled page styles',()=>{
  for(const file of ['index.html','events.html','londynske-muzikaly/index.html','accommodation.html','event-detail-assets/cs.txt']){
    const dom=new JSDOM(fs.readFileSync('dist/'+file,'utf8'));
    try{
      const doc=dom.window.document;
      const css=[...doc.querySelectorAll('link[rel="stylesheet"][href^="/assets/"]')]
        .map(node=>fs.readFileSync('dist'+node.getAttribute('href'),'utf8')).join('\n');
      assert.match(css,/body\.nav-open\s+\.cookie-banner\s*\{\s*display\s*:\s*none\s*;?\s*\}/,file);
    }finally{dom.window.close();}
  }
});
test('Netlify build pins the Python minor version required by the reviewed wheels',()=>{
  const toml=fs.readFileSync('netlify.toml','utf8');
  const env=toml.split('[build.environment]')[1]?.split(/\n\[/)[0]||'';
  assert.match(env,/^\s*PYTHON_VERSION\s*=\s*"3\.14"\s*$/m);
});
