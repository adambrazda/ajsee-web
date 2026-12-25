import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { trackPartnerOutboundLink } from '../src/partner-outbound.js';
import { CONSENT_KEY, GA4_MEASUREMENT_ID } from '../src/utils/analytics-config.js';

const { outputFiles: [enabledBundle] } = await build({
  stdin: {
    contents: `export * from './src/utils/consent.js';
      export { trackPartnerOutboundLink } from './src/partner-outbound.js';`,
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
  },
  bundle: true,
  format: 'esm',
  write: false,
  define: { 'import.meta.env': JSON.stringify({ VITE_GTM_ENABLED: 'true', VITE_META_CONSENT_REQUIRED: 'true' }) },
});
const enabledModuleUrl = `data:text/javascript;base64,${Buffer.from(enabledBundle.contents).toString('base64')}`;

async function environment(run, { gtmEnabled = false } = {}) {
  const dom = new JSDOM('<html><head><title>Test</title></head><body data-page="events"><a href="https://www.smsticket.cz/vstupenky/1">Tickets</a></body></html>', { url: 'https://ajsee.cz/events' });
  const names = ['window', 'document', 'location', 'localStorage', 'sessionStorage', 'CustomEvent'];
  const previous = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  for (const name of names) Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
  try {
    const moduleUrl = gtmEnabled ? enabledModuleUrl : '../src/utils/consent.js';
    const module = await import(`${moduleUrl}#test=${Math.random()}`);
    await run(module, dom.window);
  } finally {
    for (const name of names) {
      const descriptor = previous.get(name);
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    dom.window.close();
  }
}

test('rejecting or missing consent loads no Google scripts, including manual loaders', async () => {
  await environment(async (module, win) => {
    assert.equal(await module.applyConsent(null), false);
    assert.equal(await module.applyConsent(module.writeConsent({ analytics: false })), false);
    assert.equal(await module.loadGA4Direct(), false);
    assert.equal(await module.loadGTM(), false);
    assert.equal(win.document.scripts.length, 0);
    assert.equal(typeof win.gtag, 'function');
    assert.equal(win.document.documentElement.dataset.ajseeMarketingConsent, 'denied');
    const consentDefault = win.dataLayer.find(command => command[0] === 'consent' && command[1] === 'default');
    assert.deepEqual(consentDefault[2], {
      analytics_storage: 'denied', ad_storage: 'denied',
      ad_user_data: 'denied', ad_personalization: 'denied'
    });
  });
});

test('configuration precedes a fast click during script loading and repeated bootstrap does not duplicate page views', async () => {
  await environment(async (module, win) => {
    const pending = module.applyConsent(module.writeConsent({ analytics: true }));
    const configIndex = win.dataLayer.findIndex(command => command[0] === 'config' && command[1] === GA4_MEASUREMENT_ID);
    assert.ok(configIndex >= 0);
    trackPartnerOutboundLink(win.document.querySelector('a'));
    const clickIndex = win.dataLayer.findIndex(command => command[0] === 'event' && command[1] === 'ajsee_partner_click');
    assert.ok(clickIndex > configIndex);
    const scripts = [...win.document.scripts];
    assert.equal(scripts.length, 1);
    assert.match(scripts[0].src, /\/gtag\/js\?/);
    for (const script of scripts) script.onload();
    await pending;
    await module.applyConsent(module.readConsent());
    assert.equal(win.document.scripts.length, 1);
    assert.equal(win.__AJSEE_CONSENT_DEBUG__.gtmRequested, false);
    assert.equal(win.dataLayer.some(c => c?.event === 'gtm.js' || c?.event === 'ajsee_consent_updated'), false);
    assert.equal(win.dataLayer.filter(c => c[0] === 'event' && c[1] === 'page_view').length, 1);
    assert.equal(win.dataLayer.filter(c => c[0] === 'event' && c[1] === 'ajsee_partner_click').length, 1);
    assert.equal(win.dataLayer.filter(c => c?.event === 'ajsee_partner_click').length, 0);
    const ready = win.dataLayer.find(c => c[0] === 'event' && c[1] === 'ajsee_analytics_ready')[2];
    assert.equal(ready.analytics_init_source, 'consent_js_direct_ga4');
    assert.equal(Object.hasOwn(ready, 'source'), false, 'Diagnostic metadata must not override acquisition source.');
    assert.equal(Object.hasOwn(ready, 'debug_mode'), false, 'Ordinary visitors must not be flagged as debug traffic.');
  });
});

test('withdrawal disables GA4, stops clickouts and prevents pending loaders from granting consent again', async () => {
  await environment(async (module, win) => {
    const pending = module.applyConsent(module.writeConsent({ analytics: true }));
    win.sessionStorage.setItem('ajsee:lastPartnerClick', 'legacy');
    win.sessionStorage.setItem('ajsee:lastLondonMusicalsEvent', 'legacy');
    await module.applyConsent(module.writeConsent({ analytics: false }));
    assert.equal(win['ga-disable-' + GA4_MEASUREMENT_ID], true);
    const update = win.dataLayer.findLast(c => c[0] === 'consent' && c[1] === 'update');
    assert.equal(update[2].analytics_storage, 'denied');
    trackPartnerOutboundLink(win.document.querySelector('a'));
    for (const script of win.document.scripts) script.onload();
    await pending;
    assert.equal(win.dataLayer.filter(c => c[0] === 'event').length, 0);
    assert.equal(win.dataLayer.some(c => c?.event === 'ajsee_consent_updated'), false);
    assert.equal(win.sessionStorage.length, 0);
    assert.equal(JSON.parse(win.localStorage.getItem(CONSENT_KEY)).analytics, false);
  });
});

test('marketing consent is saved without requesting a disabled GTM container', async () => {
  await environment(async (module, win) => {
    const link = win.document.querySelector('a');
    const marketingOnly = module.applyConsent(module.writeConsent({ marketing: true }));
    assert.equal(win.document.scripts.length, 0);
    assert.equal(await marketingOnly, false);
    assert.equal(module.readConsent().marketing, true);
    assert.equal(await module.loadGTM(), false);
    assert.equal(win.dataLayer.some(c => c?.event), false);
    trackPartnerOutboundLink(link);
    assert.equal(win.dataLayer.some(c => c?.event === 'ajsee_partner_click_gtm'), false);

    const pending = module.applyConsent(module.writeConsent({ analytics: true, marketing: true }));
    assert.equal(win.document.scripts.length, 1);
    assert.match(win.document.scripts[0].src, /\/gtag\/js\?/);
    trackPartnerOutboundLink(link);
    win.document.scripts[0].onload();
    assert.equal(await pending, true);
    assert.equal(win.dataLayer.filter(c => c[0] === 'event' && c[1] === 'ajsee_partner_click').length, 1);
    assert.equal(win.dataLayer.some(c => c?.event), false);
  });
});

test('with GTM enabled, marketing-only consent loads only the GTM container', async () => {
  await environment(async (module, win) => {
    const pending = module.applyConsent(module.writeConsent({ analytics: false, marketing: true }));
    assert.equal(win.document.scripts.length, 1);
    assert.match(win.document.scripts[0].src, /gtm\.js/);
    const update = [...win.dataLayer].reverse().find(command => command[0] === 'consent' && command[1] === 'update');
    assert.equal(update[2].analytics_storage, 'denied');
    assert.equal(update[2].ad_storage, 'granted');
    assert.equal(update[2].ad_user_data, 'granted');
    assert.equal(update[2].ad_personalization, 'denied');
    assert.equal(win.document.documentElement.dataset.ajseeMarketingConsent, 'granted');
    const bootstrap = win.dataLayer.findIndex(c => c?.event === 'gtm.js');
    const notice = win.dataLayer.findIndex(c => c?.event === 'ajsee_consent_updated');
    assert.ok(bootstrap >= 0 && notice > bootstrap);
    assert.ok(bootstrap > win.dataLayer.indexOf(update));
    assert.equal(win.dataLayer[notice].marketing_consent, 'granted');
    module.trackPartnerOutboundLink(win.document.querySelector('a'));
    assert.ok(win.dataLayer.findIndex(c => c?.event === 'ajsee_partner_click_gtm') > notice);
    win.document.scripts[0].onload();
    assert.equal(await pending, true);
  }, { gtmEnabled: true });
});

test('marketing can be added and withdrawn while the existing GTM container is active', async () => {
  await environment(async (module, win) => {
    const readyNotifications = [];
    win.addEventListener('ajsee:analytics-ready', (event) => readyNotifications.push(event.detail));
    const initial = module.applyConsent(module.writeConsent({ analytics: true }));
    const repeat = module.applyConsent(module.readConsent());
    assert.equal(win.document.scripts.length, 1);
    assert.match(win.document.scripts[0].src, /\/gtag\/js\?/);
    assert.equal(win.dataLayer.some(c => c?.event === 'gtm.js'), false);
    assert.equal(win.__AJSEE_CONSENT_DEBUG__.gtmLoaded ?? false, false);
    for (const script of win.document.scripts) script.onload();
    await Promise.all([initial, repeat]);

    const added = module.applyConsent(module.writeConsent({ analytics: true, marketing: true }));
    const repeated = module.applyConsent(module.readConsent());
    assert.equal(win.document.scripts.length, 2);
    assert.equal(win.dataLayer.filter(c => c?.event === 'gtm.js').length, 1);
    assert.equal(win.document.documentElement.dataset.ajseeMarketingConsent, 'granted');
    module.trackPartnerOutboundLink(win.document.querySelector('a'));
    const update = win.dataLayer.findIndex(c => c[0] === 'consent' && c[1] === 'update' && c[2]?.ad_storage === 'granted');
    const notice = win.dataLayer.findIndex(c => c?.event === 'ajsee_consent_updated' && c.marketing_consent === 'granted');
    assert.ok(update >= 0 && notice > update);
    assert.ok(win.dataLayer.findIndex(c => c?.event === 'ajsee_partner_click_gtm') > notice);
    win.document.querySelector('script[src*="/gtm.js?"]').onload();
    await Promise.all([added, repeated]);

    await module.applyConsent(module.writeConsent({ analytics: true, marketing: false }));
    assert.equal(win.document.documentElement.dataset.ajseeMarketingConsent, 'denied');
    module.trackPartnerOutboundLink(win.document.querySelector('a'));
    assert.equal(win.document.scripts.length, 2);
    assert.equal(win.dataLayer.filter(c => c?.event === 'ajsee_partner_click_gtm').length, 1);
    assert.equal(win.dataLayer.filter(c => c[0] === 'event' && c[1] === 'ajsee_partner_click').length, 2);
    assert.equal(win.dataLayer.filter(c => c[0] === 'event' && c[1] === 'page_view').length, 1);
    assert.equal(win.dataLayer.filter(c => c[0] === 'event' && c[1] === 'ajsee_analytics_ready').length, 1);
    assert.deepEqual(readyNotifications, [
      { measurementId: GA4_MEASUREMENT_ID, eventName: 'ajsee_analytics_ready' },
    ]);
    assert.deepEqual(win.dataLayer.filter(c => c?.event === 'ajsee_consent_updated').map(c => c.marketing_consent), ['granted', 'denied']);
  }, { gtmEnabled: true });
});

test('the current marketing choice is denied when a pending GTM download processes old events', async () => {
  await environment(async (module, win) => {
    const pending = module.applyConsent(module.writeConsent({ marketing: true }));
    module.trackPartnerOutboundLink(win.document.querySelector('a'));
    assert.equal(win.dataLayer.filter(c => c?.event === 'ajsee_partner_click_gtm').length, 1);

    await module.applyConsent(module.writeConsent({ marketing: false }));
    assert.equal(win.document.documentElement.dataset.ajseeMarketingConsent, 'denied');
    win.document.scripts[0].onload();
    assert.equal(await pending, false);
  }, { gtmEnabled: true });
});

test('GTM can retry a failed download without queuing a second bootstrap or consent notice', async () => {
  await environment(async (module, win) => {
    const firstAttempt = module.applyConsent(module.writeConsent({ marketing: true }));
    const failedScript = win.document.scripts[0];
    failedScript.onerror();
    assert.equal(await firstAttempt, false);
    assert.equal(win.document.scripts.length, 0);

    const secondAttempt = module.applyConsent(module.readConsent());
    assert.equal(win.document.scripts.length, 1);
    assert.notEqual(win.document.scripts[0], failedScript);
    assert.equal(win.dataLayer.filter(c => c?.event === 'gtm.js').length, 1);
    assert.equal(win.dataLayer.filter(c => c?.event === 'ajsee_consent_updated').length, 1);
    win.document.scripts[0].onload();
    assert.equal(await secondAttempt, true);
  }, { gtmEnabled: true });
});

test('public source templates cannot independently load Google Analytics before consent', () => {
  for (const name of ['blog-detail.html', 'microguides/index.html', 'coming-soon/index.html', 'coming-soon/thanks.html']) {
    const source = fs.readFileSync(new URL('../' + name, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /googletagmanager\.com\/(?:gtag\/js|gtm\.js)/, name);
  }
});

const updates = win => win.dataLayer.filter(c => c[0] === 'consent' && c[1] === 'update');
const defaults = win => win.dataLayer.filter(c => c[0] === 'consent' && c[1] === 'default');

test('independent module instances share consent and tag state in one document', async () => {
  await environment(async (first, win) => {
    const second = await import('../src/utils/consent.js#separate-consent-copy');
    await first.applyConsent(first.writeConsent({analytics:false,marketing:false}));
    await second.applyConsent(second.readConsent());
    assert.equal(defaults(win).length,1);
    assert.equal(updates(win).length,0);
    const pending = first.applyConsent(first.writeConsent({analytics:true,marketing:false}));
    const repeat = second.applyConsent(second.readConsent());
    assert.equal(win.document.scripts.length,1);
    assert.equal(updates(win).length,1);
    assert.equal(win.dataLayer.filter(c=>c[0]==='config').length,1);
    win.document.scripts[0].onload();
    await Promise.all([pending,repeat]);
    assert.equal(win.dataLayer.filter(c=>c[0]==='event'&&c[1]==='page_view').length,1);
    assert.equal(win.dataLayer.filter(c=>c[0]==='event'&&c[1]==='ajsee_analytics_ready').length,1);
    await second.applyConsent(second.writeConsent({analytics:true,marketing:true}));
    await first.applyConsent(first.readConsent());
    await first.applyConsent(first.writeConsent({analytics:false,marketing:true}));
    await second.applyConsent(second.readConsent());
    assert.deepEqual(updates(win).map(c=>[c[2].analytics_storage,c[2].ad_storage,c[2].ad_user_data,c[2].ad_personalization]),[
      ['granted','denied','denied','denied'],
      ['granted','granted','granted','denied'],
      ['denied','granted','granted','denied']
    ]);
    assert.equal(win['ga-disable-'+GA4_MEASUREMENT_ID],true);
  });
});

test('returning visitors restore granted consent once per document, before config',async()=>{
  for (let visit=0;visit<2;visit++) await environment(async(module,win)=>{
    const choice=module.writeConsent({analytics:true,marketing:false});
    const pending=module.applyConsent(choice);
    const repeat=module.applyConsent(choice);
    assert.equal(defaults(win).length,1);
    assert.equal(updates(win).length,1);
    assert.ok(win.dataLayer.indexOf(updates(win)[0])<win.dataLayer.findIndex(c=>c[0]==='config'));
    win.document.scripts[0].onload();
    await Promise.all([pending,repeat]);
    assert.equal(win.dataLayer.filter(c=>c[0]==='event'&&c[1]==='page_view').length,1);
  });
});

test('withdrawal removes visible GA cookies on root and legacy paths without clearing other cookies',async()=>{
  await environment(async(module,win)=>{
    const pending=module.applyConsent(module.writeConsent({analytics:true,marketing:true}));
    for(const cookie of [
      '_ga=GA1.1.123.456; Path=/; Secure',
      '_ga_K0ZS0D9JLK=GS1.1.123; Domain=.ajsee.cz; Path=/; Secure',
      '_ga_LEGACY=old; Path=/events; Secure',
      '_ga_OTHER=old; Path=/; Secure',
      'aj_lang=cs; Path=/; Secure','aj_country=CZ; Path=/; Secure',
      '_gcl_aw=marketing; Path=/; Secure','_gauntlet=other; Path=/; Secure'
    ]) win.document.cookie=cookie;
    assert.match(win.document.cookie,/_ga_K0ZS0D9JLK=/);
    const withdrawn=module.applyConsent(module.writeConsent({analytics:false,marketing:true}));
    // Synchronous: the banner calls reload immediately after applyConsent.
    assert.doesNotMatch(win.document.cookie,/(?:^|;\s*)_ga(?:_[A-Za-z0-9]+)?=/);
    for(const name of ['aj_lang','aj_country','_gcl_aw','_gauntlet']) assert.ok(win.document.cookie.includes(name+'='));
    assert.equal(module.readConsent().marketing,true);
    assert.equal(win.document.documentElement.dataset.ajseeMarketingConsent,'granted');
    await withdrawn;
    win.document.scripts[0].onload();
    await pending;
    assert.equal(win.dataLayer.filter(c=>c[0]==='event'&&c[1]==='page_view').length,0);
    // A residual cookie left by an older deployment is cleaned on saved denial.
    win.document.cookie='_ga=legacy; Path=/';
    await module.applyConsent(module.readConsent());
    assert.doesNotMatch(win.document.cookie,/(?:^|;\s*)_ga=/);
  });
});

test('marketing-only withdrawal preserves GA cookies with analytics still granted',async()=>{
  await environment(async(module,win)=>{
    const pending=module.applyConsent(module.writeConsent({analytics:true,marketing:true}));
    win.document.scripts[0].onload();
    await pending;
    win.document.cookie='_ga=keep; Path=/';
    win.document.cookie='_ga_K0ZS0D9JLK=keep; Path=/';
    await module.applyConsent(module.writeConsent({analytics:true,marketing:false}));
    assert.match(win.document.cookie,/_ga=keep/);
    assert.match(win.document.cookie,/_ga_K0ZS0D9JLK=keep/);
    assert.equal(updates(win).length,2);
  });
});

test('marketing withdrawal deletes visible conversion cookies synchronously but preserves permitted analytics and other cookies',async()=>{
  await environment(async(module,win)=>{
    const pending=module.applyConsent(module.writeConsent({analytics:true,marketing:true}));
    for(const script of win.document.scripts) script.onload();
    await pending;
    const marketing=[
      '_gcl_aw=click; Path=/; Secure',
      '_gcl_au=conversion; Domain=.ajsee.cz; Path=/; Secure',
      '_gcl_dc=legacy; Path=/events; Secure',
      '_gcl_gb=legacy; Domain=ajsee.cz; Path=/events; Secure',
      '_gcl_test_variant=old; Path=/; Secure'
    ];
    const keep=['_ga=keep; Path=/','_ga_K0ZS0D9JLK=keep; Path=/',
      'aj_lang=cs; Path=/','aj_country=CZ; Path=/','_gcl=other; Path=/','_gclother=other; Path=/',
      'irclickid=affiliate; Path=/'];
    for(const cookie of [...marketing,...keep]) win.document.cookie=cookie;
    for(const cookie of marketing) assert.ok(win.document.cookie.includes(cookie.split('=')[0]+'='));
    const withdrawn=module.applyConsent(module.writeConsent({analytics:true,marketing:false}));
    assert.doesNotMatch(win.document.cookie,/(?:^|;\s*)_gcl_[A-Za-z0-9_]+=/);
    for(const cookie of keep) assert.ok(win.document.cookie.includes(cookie.split(';')[0]),cookie);
    assert.equal(win.document.documentElement.dataset.ajseeMarketingConsent,'denied');
    assert.equal(module.readConsent().analytics,true);
    await withdrawn;
    assert.equal(win['ga-disable-'+GA4_MEASUREMENT_ID],false);
  },{gtmEnabled:true});
});

test('saved rejection clears residual analytics and marketing cookies without loading Google scripts',async()=>{
  await environment(async(module,win)=>{
    const consent=module.writeConsent({analytics:false,marketing:false});
    win.document.cookie='_ga=legacy; Path=/';
    win.document.cookie='_gcl_aw=legacy; Path=/';
    win.document.cookie='_gcl_au=legacy; Domain=.ajsee.cz; Path=/events';
    win.document.cookie='aj_lang=cs; Path=/';
    const restored=module.applyConsent(consent);
    assert.doesNotMatch(win.document.cookie,/(?:^|;\s*)_(?:ga(?:_[A-Za-z0-9]+)?|gcl_[A-Za-z0-9_]+)=/);
    assert.match(win.document.cookie,/aj_lang=cs/);
    assert.equal(await restored,false);
    assert.equal(win.document.scripts.length,0);
    // Reapplying the stored rejection also clears newly encountered visible residues.
    win.document.cookie='_gcl_au=legacy; Path=/';
    await module.applyConsent(module.readConsent());
    assert.doesNotMatch(win.document.cookie,/(?:^|;\s*)_gcl_au=/);
  },{gtmEnabled:true});
});

test('analytics denial with marketing granted keeps conversion cookies and loads only enabled GTM',async()=>{
  await environment(async(module,win)=>{
    win.document.cookie='_ga=legacy; Path=/';
    win.document.cookie='_gcl_aw=keep; Path=/';
    win.document.cookie='_gcl_au=keep; Domain=.ajsee.cz; Path=/';
    const pending=module.applyConsent(module.writeConsent({analytics:false,marketing:true}));
    assert.doesNotMatch(win.document.cookie,/(?:^|;\s*)_ga=/);
    assert.match(win.document.cookie,/_gcl_aw=keep/);
    assert.match(win.document.cookie,/_gcl_au=keep/);
    assert.equal(win.document.scripts.length,1);
    assert.match(win.document.scripts[0].src,/\/gtm\.js\?/);
    win.document.scripts[0].onload();
    await pending;
  },{gtmEnabled:true});
});

test('marketing withdrawal revokes an already installed Meta pixel and clears only visible first-party marketing cookies',async()=>{
  await environment(async(module,win)=>{
    const loading=module.applyConsent(module.writeConsent({marketing:true}));
    win.document.scripts[0].onload();await loading;
    const calls=[];win.fbq=(...args)=>calls.push(args);
    win.document.cookie='_fbp=browser; Path=/; Secure';
    win.document.cookie='_fbc=click; Domain=.ajsee.cz; Path=/events; Secure';
    win.document.cookie='_fbp_other=keep; Path=/';
    const withdrawn=module.applyConsent(module.writeConsent({marketing:false}));
    assert.deepEqual(calls,[['consent','revoke']]);
    assert.doesNotMatch(win.document.cookie,/(?:^|;\s*)_(?:fbp|fbc)=/);
    assert.match(win.document.cookie,/_fbp_other=keep/);
    assert.equal(win.document.documentElement.dataset.ajseeMarketingConsent,'denied');
    module.trackPartnerOutboundLink(win.document.querySelector('a'));
    assert.equal(win.dataLayer.some(c=>c?.event==='ajsee_partner_click_gtm'),false);
    await withdrawn;
  },{gtmEnabled:true});
});
test('Vite production build resolves the GTM flag for explicit enabled and disabled settings',async()=>{
  const {build: viteBuild}=await import('vite');
  for(const [value,meta] of [['true','true'],['false','true'],['true','false'],['false','false']]){
    const result=await viteBuild({configFile:false,logLevel:'silent',define:{'import.meta.env.VITE_GTM_ENABLED':JSON.stringify(value),'import.meta.env.VITE_META_CONSENT_REQUIRED':JSON.stringify(meta)},build:{
      write:false,minify:true,lib:{entry:fileURLToPath(new URL('../src/utils/analytics-config.js',import.meta.url)),formats:['es'],fileName:'analytics-config'}
    }});
    const output=Array.isArray(result)?result[0].output:result.output;
    const code=output.find(x=>x.type==='chunk').code;
    const module=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
    assert.equal(module.GTM_ENABLED,value==='true'&&meta==='true');
  }
});

test('marketing consent version gate does not recognise legacy grants when Meta consent is required',async()=>{
  const {build: viteBuild}=await import('vite');
  const result=await viteBuild({configFile:false,logLevel:'silent',define:{'import.meta.env.VITE_META_CONSENT_REQUIRED':'"true"'},build:{
    write:false,minify:true,lib:{entry:fileURLToPath(new URL('../src/utils/analytics-config.js',import.meta.url)),formats:['es'],fileName:'analytics-config'}
  }});
  const output=Array.isArray(result)?result[0].output:result.output;
  const code=output.find(x=>x.type==='chunk').code;
  const config=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
  assert.equal(config.META_CONSENT_REQUIRED,true);
  for(const old of [null,{}, {marketing:false},{marketing:true},{marketing:true,marketingVersion:1}])assert.equal(config.marketingConsentGranted(old),false);
  assert.equal(config.marketingConsentGranted({marketing:true,marketingVersion:2}),true);
});

test('legacy marketing grant cannot activate the enabled GTM container or click transport until renewed',async()=>{
  await environment(async(module,win)=>{
    win.localStorage.setItem(CONSENT_KEY,JSON.stringify({analytics:true,marketing:true}));
    const saved=module.readConsent();
    assert.equal(saved.analytics,true);assert.equal(saved.marketing,false);assert.equal(saved.marketingRenewalRequired,true);
    const loading=module.applyConsent(saved);
    assert.equal(win.document.scripts.length,1);assert.match(win.document.scripts[0].src,/gtag\/js/);
    module.trackPartnerOutboundLink(win.document.querySelector('a'));
    assert.equal(win.dataLayer.some(c=>c?.event==='ajsee_partner_click_gtm'),false);
    win.document.scripts[0].onload();await loading;
    const renewed=module.applyConsent(module.writeConsent({analytics:true,marketing:true}));
    assert.equal(module.readConsent().marketingRenewalRequired,false);
    const gtm=[...win.document.scripts].find(s=>s.src.includes('gtm.js'));assert.ok(gtm);
    gtm.onload();await renewed;
    module.trackPartnerOutboundLink(win.document.querySelector('a'));
    assert.equal(win.dataLayer.filter(c=>c?.event==='ajsee_partner_click_gtm').length,1);
  },{gtmEnabled:true});
});

test('only ticket links become ticket clicks for the GTM container', async () => {
  await environment(async (module, win) => {
    const pending = module.applyConsent(module.writeConsent({ marketing: true }));
    const open = href => { const link = win.document.createElement('a'); link.href = href; module.trackPartnerOutboundLink(link); };
    open('https://www.trustedstays.co.uk/book-a-home');
    open('https://www.smsticket.cz/vstupenky/1');
    assert.deepEqual(win.dataLayer.filter(c => c?.event === 'ajsee_partner_click_gtm').map(c => c.partner), ['smsticket']);
    win.document.scripts[0].onload();
    await pending;
  }, { gtmEnabled: true });
});
