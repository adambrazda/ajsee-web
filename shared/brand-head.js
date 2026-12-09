// Stable first-party brand assets, shared by static pages and SSR shells.
export function applyBrandHead(doc) {
  if (!doc.head) return;
  for (const link of doc.head.querySelectorAll('link[rel]')) {
    if (link.rel.toLowerCase().split(/\s+/).some(rel => ['icon','apple-touch-icon','apple-touch-icon-precomposed','manifest'].includes(rel))) link.remove();
  }
  if (!doc.head.querySelector('meta[property="og:site_name"]')) {
    const meta=doc.createElement('meta');
    meta.setAttribute('property','og:site_name');
    meta.content='AJSEE';
    doc.head.appendChild(meta);
  }
  for (const attrs of [
    {rel:'icon',href:'/favicon.ico',type:'image/x-icon'},
    {rel:'icon',href:'/favicon-96x96.png',sizes:'96x96',type:'image/png'},
    {rel:'apple-touch-icon',href:'/apple-touch-icon.png',sizes:'180x180'},
    {rel:'manifest',href:'/manifest.webmanifest'}
  ]) {
    const link=doc.createElement('link');
    for (const [key,value] of Object.entries(attrs)) link.setAttribute(key,value);
    doc.head.appendChild(link);
  }

}
