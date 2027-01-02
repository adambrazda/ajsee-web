import { JSDOM } from 'jsdom';
import { fingerprint } from './build-indexnow.mjs';

// Keep the IndexNow fingerprint unchanged. Ignore only the generated event
// price-verification note, not the actual amount, offer or event status.
export function historyFingerprint(html, url) {
  if (!/\/(?:udalosti)\//.test(new URL(url).pathname)) return fingerprint(html, url);
  const dom = new JSDOM(html, { url });
  try {
    dom.window.document.querySelectorAll('main .detail-price-note,main [data-stock-note]').forEach(node => node.remove());
    return fingerprint(dom.serialize(), url);
  } finally { dom.window.close(); }
}

// Preserve the same URL set, order and all non-lastmod XML fields.
export function renderCandidateXml(xml, pages) {
  const dom=new JSDOM(xml,{contentType:'application/xml'});
  try {
    const doc=dom.window.document;
    const seen=new Set();
    for(const node of doc.querySelectorAll('url')) {
      const loc=node.querySelector('loc'), url=loc?.textContent.trim();
      if(!url || seen.has(url) || !Object.hasOwn(pages,url)) throw Error('Candidate XML URL mismatch');
      seen.add(url);
      node.querySelectorAll('lastmod').forEach(child=>child.remove());
      const date=pages[url].date;
      if(date!==null){
        const child=doc.createElementNS(node.namespaceURI,'lastmod');
        child.textContent=date;
        node.insertBefore(child,loc.nextSibling);
      }
    }
    if(seen.size!==Object.keys(pages).length) throw Error('Candidate XML coverage mismatch');
    return '<?xml version="1.0" encoding="UTF-8"?>\n'+dom.serialize().replace(/^<\?xml[^?]*\?>\s*/,'')+'\n';
  } finally {dom.window.close();}
}

