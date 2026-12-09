const labels = Object.freeze({
  cs:'Přeskočit na hlavní obsah', en:'Skip to main content',
  de:'Zum Hauptinhalt springen', sk:'Preskočiť na hlavný obsah',
  pl:'Przejdź do treści głównej', hu:'Ugrás a fő tartalomra'
});
export const skipLabel = lang => labels[lang] || labels.cs;
export function skipLinkMarkup(lang) {
  return '<a class="ajsee-skip-link" href="#main">' + skipLabel(lang) + '</a>';
}
export function applyAccessibilityHead(doc) {
  if (doc.head.querySelector('link[data-ajsee-accessibility]')) return;
  const link=doc.createElement('link');
  link.rel='stylesheet';link.href='/accessibility.css';
  link.setAttribute('data-ajsee-accessibility','');
  doc.head.appendChild(link);
}
export function applyPageAccessibility(doc,lang) {
  const main=doc.querySelector('main');
  if (!main || !doc.body || !doc.querySelector('.site-header')) return false;
  applyAccessibilityHead(doc);
  // Preserve existing IDs used by runtime filters and deep links.
  if (!main.id) {
    let id='main', n=0;
    while(doc.getElementById(id)) id='ajsee-main-'+(++n);
    main.id=id;
  }
  if (doc.getElementById(main.id)!==main) throw Error('Ambiguous main landmark ID');
  main.setAttribute('tabindex','-1');
  main.setAttribute('data-ajsee-main','');
  for(const old of doc.querySelectorAll('a.skip-link, a.ajsee-skip-link')) old.remove();
  const link=doc.createElement('a');
  link.className='ajsee-skip-link';
  link.setAttribute('href','#'+encodeURIComponent(main.id));
  link.textContent=skipLabel(lang);
  doc.body.prepend(link);
  return true;
}
