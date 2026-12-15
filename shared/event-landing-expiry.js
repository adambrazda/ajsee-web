// Self-contained because the landing builder serializes this function into the
// static HTML immediately after the list. No provider fetch, no dependencies.
export function installLandingExpiry(document, {
  now = () => Date.now(),
  schedule = (fn, delay) => document.defaultView.setTimeout(fn, delay),
  cancel = id => document.defaultView.clearTimeout(id)
} = {}) {
  const section = document.querySelector('[data-landing-upcoming]');
  if (!section) return () => {};
  const view = document.defaultView;
  let timer = null;
  let disposed = false;
  function refresh() {
    if (disposed) return;
    if (timer !== null) cancel(timer);
    timer = null;
    const grid = section.querySelector('[data-landing-grid]');
    if (!grid) return;
    const current = now();
    if (!Number.isFinite(current)) return;
    let next = Infinity;
    for (const card of grid.querySelectorAll('[data-landing-expires]')) {
      const raw = card.getAttribute('data-landing-expires');
      const expiry = /^\d+$/.test(raw || '') ? Number(raw) : NaN;
      if (!Number.isSafeInteger(expiry) || expiry <= current) {
        if (card.contains(document.activeElement)) section.querySelector('[data-landing-catalogue]')?.focus();
        card.remove();
      } else next = Math.min(next, expiry);
    }
    if (!grid.querySelector('[data-landing-expires]')) {
      const empty = document.createElement('p');
      empty.className = 'detail-status';
      empty.setAttribute('data-landing-empty', '');
      empty.setAttribute('role', 'status');
      empty.textContent = section.dataset.landingEmptyMessage || 'V tomto výběru už nejsou žádné nadcházející termíny. Aktuální nabídku najdete v katalogu.';
      grid.replaceWith(empty);
      section.querySelector('[data-landing-note]')?.remove();
      return;
    }
    timer = schedule(refresh, Math.max(1, Math.min(next - current, 60000)));
  }
  view.addEventListener('pageshow', refresh);
  document.addEventListener('visibilitychange', refresh);
  refresh();
  return () => {
    disposed = true;
    if (timer !== null) cancel(timer);
    view.removeEventListener('pageshow', refresh);
    document.removeEventListener('visibilitychange', refresh);
  };
}
