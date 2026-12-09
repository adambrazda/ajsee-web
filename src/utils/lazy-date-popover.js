// Small, delegated activation layer. The calendar engine is not in the
// initial module graph. Native button click also covers Enter/Space activation.
const installed = new WeakMap();
const selector = 'button#date-combo-button, button[data-ajsee-date-combo], [data-ajsee-date-combo] button, .date-combo button.combo-button';
const messages = {
  cs: ['Načítám kalendář…', 'Kalendář se nepodařilo načíst. Zkuste znovu nebo obnovte stránku.'],
  en: ['Loading calendar…', 'The calendar could not load. Try again or refresh the page.'],
  de: ['Kalender wird geladen…', 'Der Kalender konnte nicht geladen werden. Erneut versuchen oder die Seite neu laden.'],
  sk: ['Načítavam kalendár…', 'Kalendár sa nepodarilo načítať. Skúste znova alebo obnovte stránku.'],
  pl: ['Wczytywanie kalendarza…', 'Nie udało się wczytać kalendarza. Spróbuj ponownie lub odśwież stronę.'],
  hu: ['Naptár betöltése…', 'A naptár nem tölthető be. Próbálja újra vagy frissítse az oldalt.']
};
export function installLazyDatePopover(doc = document, load = () => import('./ajsee-date-popover.js')) {
  if (installed.has(doc)) return installed.get(doc);
  let engine = null;
  let loading = null;
  let pending = null;

  function statusFor(anchor) {
    const group = anchor.closest('.filter-group') || anchor.parentElement;
    let status = group.querySelector('[data-date-load-status]');
    if (!status) {
      status = doc.createElement('span');
      status.className = 'date-load-status';
      status.setAttribute('data-date-load-status', '');
      status.setAttribute('role', 'status');
      status.setAttribute('aria-atomic', 'true');
      anchor.after(status);
    }
    return status;
  }

  function copy(index) {
    const lang = doc.documentElement.lang.toLowerCase().slice(0, 2);
    return (messages[lang] || messages.cs)[index];
  }

  function cancel() {
    if (!pending) return;
    pending.anchor.removeAttribute('aria-busy');
    pending.status.textContent = '';
    pending = null;
  }

  function getEngine() {
    if (!loading) {
      loading = Promise.resolve().then(load).then(module => {
        if (typeof module.toggleDatePopover !== 'function') throw Error('Calendar activation unavailable');
        engine = module.toggleDatePopover;
        return engine;
      }).catch(error => {
        loading = null;
        throw error;
      });
    }
    return loading;
  }

  async function activate(anchor) {
    if (pending?.anchor === anchor) return;
    cancel();
    const status = statusFor(anchor);
    if (engine) {
      status.textContent = '';
      engine(anchor);
      return;
    }
    const request = { anchor, status };
    pending = request;
    anchor.setAttribute('aria-busy', 'true');
    status.textContent = copy(0);
    try {
      const open = await getEngine();
      if (pending !== request) return;
      cancel();
      if (anchor.isConnected && !anchor.disabled && !anchor.closest('[inert]')) open(anchor);
    } catch {
      if (pending !== request) return;
      cancel();
      if (anchor.isConnected) status.textContent = copy(1);
    }
  }

  function onClick(event) {
    const anchor = event.target?.closest?.(selector);
    if (!anchor || anchor.disabled || anchor.getAttribute('aria-disabled') === 'true' || anchor.closest('[inert]')) {
      if (pending && !pending.anchor.contains(event.target)) cancel();
      return;
    }
    event.preventDefault();
    void activate(anchor);
  }

  function onOutside(event) {
    if (pending && !pending.anchor.contains(event.target)) cancel();
  }
  function onKey(event) {
    if (pending && event.key === 'Escape') {
      event.preventDefault();
      cancel();
    }
  }

  doc.addEventListener('click', onClick, true);
  doc.addEventListener('pointerdown', onOutside, true);
  doc.addEventListener('focusin', onOutside, true);
  doc.addEventListener('keydown', onKey, true);
  const dispose = () => {
    cancel();
    doc.removeEventListener('click', onClick, true);
    doc.removeEventListener('pointerdown', onOutside, true);
    doc.removeEventListener('focusin', onOutside, true);
    doc.removeEventListener('keydown', onKey, true);
    installed.delete(doc);
  };
  installed.set(doc, dispose);
  return dispose;
}

if (typeof document !== 'undefined') installLazyDatePopover();
