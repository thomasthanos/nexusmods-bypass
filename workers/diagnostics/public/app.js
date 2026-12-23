import { createApiClient } from './lib.js';
import { createUi } from './ui.js';
import { number } from './text.js';
import { mountHome } from './home.js';
import { mountProblems } from './problems.js';
import { mountProblemSheet } from './problem-sheet.js';
import { mountStore } from './store.js';
import { mountGithub } from './github.js';
import { mountConnection, mountDevices, mountMuted, mountNotifications, mountSettings } from './settings.js';

const VIEWS = { home: mountHome, problems: mountProblems, store: mountStore, settings: mountSettings };
// What opens over a page. The address keeps which one, so back closes it and a notification opens it.
const SHEETS = { issue: ['Πρόβλημα', mountProblemSheet], github: ['GitHub', mountGithub], notifications: ['Ειδοποιήσεις', mountNotifications],
  devices: ['Συσκευές', mountDevices], muted: ['Σε σίγαση', mountMuted], connection: ['Σύνδεση', mountConnection] };
const REFRESH_MS = 60_000;
const REVIEW = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const identifier = (value) => /^[1-9][0-9]{0,15}$/.test(value ?? '') && Number.isSafeInteger(Number(value)) ? Number(value) : null;
const cancelled = () => new DOMException('Request cancelled', 'AbortError');

/** The frame around the pages: moving between them, the session, and one refresh for all. Data stays in memory. */
export function createDashboard({ document: doc = globalThis.document, window: win = globalThis.window, request: suppliedRequest } = {}) {
  const elements = Object.fromEntries(['connection-status', 'app-message', 'view', 'sheet', 'sheet-title', 'sheet-body', 'close-sheet', 'toast']
    .map((id) => [id, doc.getElementById(id)]));
  if (Object.values(elements).some((value) => !value)) throw new Error('The dashboard shell is incomplete.');
  const ui = createUi(doc);
  const { el, button } = ui;
  const listeners = [];
  const memory = {};
  const api = suppliedRequest ?? createApiClient({ onUnauthorized: invalidateSession });
  let destroyed = false;
  let locked = false;
  let view = null;
  let sheet = null;
  let summary = null;
  let stale = false;
  let recovery = null;
  let toastTimer;
  let wasHidden = false;
  let lastResume = 0;
  let opener;

  function listen(target, event, action) { target.addEventListener(event, action); listeners.push(() => target.removeEventListener(event, action)); }
  const visible = () => doc.visibilityState !== 'hidden' && win.navigator.onLine !== false;

  function errorText(error, saving = false) {
    if (win.navigator.onLine === false) return 'Δεν υπάρχει ίντερνετ. Θα φορτώσει μόνο του όταν γυρίσει.';
    if (error?.status === 429) return `Πάρα πολλά αιτήματα. Δοκίμασε ξανά ${Number.isFinite(error.retryAfter) ? `σε ${number(Math.ceil(error.retryAfter))} δευτερόλεπτα` : 'σε λίγο'}.`;
    if (error?.status === 404) return 'Δεν υπάρχει πια.';
    if (error?.status === 409) return 'Άλλαξε στο μεταξύ. Δες το ξανά και πάτησε πάλι.';
    if (error?.status === 403) return 'Το Cloudflare σταμάτησε το αίτημα. Δοκίμασε ξανά σε λίγο.';
    if (error?.status === 400) return 'Κάτι δεν γράφτηκε σωστά. Έλεγξέ το και δοκίμασε ξανά.';
    return `${saving ? 'Δεν αποθηκεύτηκε' : 'Δεν φόρτωσε'}. Έλεγξε τη σύνδεση και δοκίμασε ξανά.`;
  }
  function notify(message, kind = 'info') {
    if (destroyed || locked) return;
    win.clearTimeout(toastTimer);
    const { toast } = elements;
    // A modal sheet covers the page, so its messages are shown inside it.
    (elements.sheet.open ? elements.sheet : doc.body).append(toast);
    toast.textContent = message; toast.dataset.kind = kind; toast.hidden = false;
    toastTimer = win.setTimeout(() => { toast.hidden = true; toast.textContent = ''; }, 5000);
  }
  function showConnection() {
    const status = elements['connection-status'];
    const text = locked ? '' : win.navigator.onLine === false ? 'Χωρίς ίντερνετ · βλέπεις τα τελευταία' : stale ? 'Δεν ανανεώθηκε · δοκιμάζω ξανά σε λίγο' : '';
    status.hidden = !text; status.textContent = text;
  }
  function setBadge(count) {
    if (!Number.isSafeInteger(count) || count < 0) return;
    const { navigator } = win;
    try { void (count ? navigator.setAppBadge?.(count) : navigator.clearAppBadge?.())?.catch?.(() => {}); } catch { /* Not on this device. */ }
  }
  function markNavigation() {
    const news = { problems: summary?.problems?.own_new, store: summary?.store?.new_review_count };
    for (const control of doc.querySelectorAll('[data-view]')) {
      const active = control.dataset.view === view?.name;
      control.setAttribute('aria-current', active ? 'page' : 'false');
      control.disabled = locked;
      const count = control.querySelector('.nav-count');
      const value = active ? 0 : news[control.dataset.view] ?? 0;
      if (count) { count.hidden = !value; count.textContent = value ? number(value) : ''; }
    }
  }

  /** One page or sheet: its requests stop with it, and an answer that comes after that is never shown. */
  function mount(factory, root, params = {}) {
    const life = new AbortController();
    const running = new Map();
    async function request(path, options = {}) {
      const slot = `${options.method ?? 'GET'} ${path.split('?')[0]}`;
      running.get(slot)?.abort();
      if (life.signal.aborted) throw cancelled();
      const controller = new AbortController(); running.set(slot, controller);
      try {
        const result = await api(path, { ...options, signal: controller.signal });
        if (controller.signal.aborted) throw cancelled();
        return result;
      } catch (error) {
        if (controller.signal.aborted) throw cancelled();
        if (error?.status === 401) { invalidateSession(error.authInfo); throw cancelled(); }
        throw error;
      } finally { if (running.get(slot) === controller) running.delete(slot); }
    }
    /** Shows what `read` gives, and again on every refresh. A failed refresh leaves the last answer in place. */
    function loader(target, read, render, { onlyChanges = false } = {}) {
      let shown; let latest = 0;
      async function run() {
        const turn = ++latest;
        if (shown === undefined) target.replaceChildren(ui.loading());
        try {
          const data = await read();
          if (life.signal.aborted || turn !== latest) return;
          stale = false; showConnection();
          const text = JSON.stringify(data) ?? '';
          if (onlyChanges && text === shown) return;
          shown = text; ui.swap(target, render(data));
        } catch (error) {
          if (life.signal.aborted || turn !== latest || error?.name === 'AbortError') return;
          if (shown === undefined) ui.swap(target, ui.failure(errorText(error), () => { void run(); }));
          else { stale = true; showConnection(); }
        }
      }
      run.reset = () => { shown = undefined; };
      return run;
    }
    async function loadSummary() {
      summary = await request(`/summary?tz=${-new Date().getTimezoneOffset()}`);
      markNavigation(); setBadge(summary?.badge_count);
      return summary;
    }
    const page = factory(root, { doc, win, ui, params, memory, signal: life.signal, request, loader, loadSummary, errorText, notify, navigate, openSheet, closeSheet, setBadge, visible,
      summary: () => summary,
      /** Something changed that the page underneath shows too. */
      changed() { if (view) void view.refresh(); }, connection: () => [win.navigator.onLine !== false, locked] });
    return { refresh: () => page.refresh?.(), dispose() {
      if (life.signal.aborted) return;
      life.abort(); for (const controller of running.values()) controller.abort();
      page.dispose?.(); root.replaceChildren();
    } };
  }

  function navigate(name, params) {
    if (!Object.hasOwn(VIEWS, name) || locked || destroyed) return;
    view?.dispose();
    view = { name, ...mount(VIEWS[name], elements.view, params) };
    markNavigation(); win.scrollTo(0, 0);
  }

  function sheetInAddress() {
    const query = new URL(win.location.href).searchParams;
    const issue = identifier(query.get('issue'));
    if (issue !== null) return { name: 'issue', id: issue };
    const thread = identifier(query.get('github'));
    if (thread !== null) return { name: 'github', id: thread };
    const name = query.get('open');
    return name !== 'issue' && Object.hasOwn(SHEETS, name ?? '') ? { name, id: null } : null;
  }
  function address(target) {
    const url = new URL(win.location.href);
    for (const key of ['issue', 'github', 'open', 'review']) url.searchParams.delete(key);
    if (target) url.searchParams.set(target.id === null ? 'open' : target.name, String(target.id ?? target.name));
    return url;
  }
  function showSheet() {
    const target = locked || destroyed ? null : sheetInAddress();
    if (sheet && target && sheet.name === target.name && sheet.id === target.id) return;
    sheet?.dispose(); sheet = null;
    const dialog = elements.sheet;
    if (!target) {
      if (dialog.open) dialog.close();
      // The row it was opened from may have been drawn again meanwhile, so the browser cannot return to it.
      if (opener && !elements.view.contains(doc.activeElement)) [...elements.view.querySelectorAll('[data-key]')].find((item) => item.dataset.key === opener)?.focus({ preventScroll: true });
      return;
    }
    const [title, factory] = SHEETS[target.name];
    elements['sheet-title'].textContent = title;
    if (!dialog.open) { opener = doc.activeElement?.dataset.key; dialog.showModal(); }
    dialog.scrollTop = 0;
    sheet = { ...target, ...mount(factory, elements['sheet-body'], { id: target.id }) };
  }
  function openSheet(name, id = null) {
    if (locked || destroyed) return;
    const url = address({ name, id });
    if (url.href !== win.location.href) win.history.pushState({ depth: (win.history.state?.depth ?? 0) + 1 }, '', url);
    showSheet();
  }
  function closeSheet() {
    if (!sheet) return;
    if (win.history.state?.depth > 0) { win.history.back(); return; }
    win.history.replaceState(null, '', address(null)); showSheet();
  }

  async function refresh() {
    if (locked || destroyed || !visible()) return;
    await Promise.all([view?.refresh(), sheet?.refresh()]);
  }
  function invalidateSession(info) {
    if (locked || destroyed) return;
    locked = true; stale = false;
    view?.dispose(); sheet?.dispose(); sheet = null; summary = null;
    for (const key of Object.keys(memory)) delete memory[key];
    if (elements.sheet.open) elements.sheet.close();
    win.clearTimeout(toastTimer); elements.toast.hidden = true; elements.toast.textContent = '';
    const link = el('a', 'button button-primary', el('span', '', 'Σύνδεση')); link.href = `${win.location.pathname}${win.location.search}`;
    const message = elements['app-message']; message.hidden = false;
    // Only fixed reasons and request metadata are shown: never provider pages, tokens, answers or search text.
    const reasons = { missing_assertion: 'Το Cloudflare δεν έστειλε στοιχεία σύνδεσης.', malformed_assertion: 'Τα στοιχεία σύνδεσης ήταν χαλασμένα.',
      issuer_mismatch: 'Η σύνδεση είναι από άλλη ομάδα του Cloudflare.', audience_mismatch: 'Η σύνδεση είναι για άλλη εφαρμογή.',
      invalid_claims: 'Τα στοιχεία σύνδεσης δεν ισχύουν.', expired_or_not_yet_valid: 'Η σύνδεση έληξε.',
      invalid_signature: 'Η υπογραφή της σύνδεσης δεν επιβεβαιώθηκε.', verifier_unavailable: 'Ο έλεγχος σύνδεσης δεν απαντάει τώρα.',
      configuration_invalid: 'Η ρύθμιση του Cloudflare Access θέλει έλεγχο.' };
    const sources = { redirect: 'Το Cloudflare ζήτησε σύνδεση.', html: 'Το Cloudflare έδειξε σελίδα σύνδεσης.', http_401: 'Ο server δεν αναγνώρισε τη σύνδεση.' };
    const reason = Object.hasOwn(reasons, info?.reason ?? '') ? reasons[info.reason] : Object.hasOwn(sources, info?.source ?? '') ? sources[info.source] : null;
    const details = [Number.isInteger(info?.status) && info.status >= 0 && info.status <= 599 ? `HTTP ${info.status}` : null,
      /^\/api\/admin\/[a-z0-9/_-]{1,128}$/i.test(info?.endpoint ?? '') ? info.endpoint : null, REQUEST_ID.test(info?.requestId ?? '') ? info.requestId : null].filter(Boolean);
    message.replaceChildren(ui.card(ui.tile('shield'), el('h1', '', 'Συνδέσου ξανά'), el('p', '', 'Τα στοιχεία είναι κλειδωμένα. Πάτησε Σύνδεση, ή Έλεγχο αν έχεις ήδη συνδεθεί.'),
      el('div', 'buttons', link, button('Έλεγχος', () => { void resume(); }, { key: 'check-session' })),
      reason ? el('p', 'small', reason, details.length ? el('span', 'code', details.join(' · ')) : null) : null));
    markNavigation(); showConnection(); win.scrollTo(0, 0);
  }
  /** The app was opened again, or the connection came back. Only a fresh protected answer unlocks the pages. */
  async function resume() {
    if (destroyed || recovery || win.navigator.onLine === false) return;
    if (!locked) { void refresh(); return; }
    const controller = new AbortController(); recovery = controller;
    const message = elements['app-message'];
    const check = message.querySelector('[data-key="check-session"]');
    if (check) check.disabled = true;
    try {
      const result = await api('/health', { signal: controller.signal });
      if (destroyed || controller.signal.aborted || result?.ok !== true) return;
      locked = false; message.replaceChildren(); message.hidden = true;
      navigate(view?.name ?? 'home'); showSheet(); showConnection();
    } catch (error) {
      if (!destroyed && !controller.signal.aborted && error?.status !== 401) {
        let feedback = message.querySelector('[data-session-feedback]');
        if (!feedback) { feedback = el('p', 'small'); feedback.dataset.sessionFeedback = ''; feedback.setAttribute('role', 'status'); message.querySelector('.card')?.append(feedback); }
        feedback.textContent = errorText(error);
      }
    } finally { recovery = null; if (check?.isConnected) check.disabled = false; }
  }
  function resumeOnce() {
    if (doc.visibilityState === 'hidden' || Date.now() - lastResume < 1000) return;
    lastResume = Date.now(); void resume();
  }

  for (const control of doc.querySelectorAll('[data-view]')) listen(control, 'click', () => navigate(control.dataset.view));
  listen(elements['close-sheet'], 'click', closeSheet);
  listen(elements.sheet, 'cancel', (event) => { event.preventDefault(); closeSheet(); });
  listen(elements.sheet, 'click', (event) => { if (event.target === elements.sheet) closeSheet(); });
  listen(win, 'popstate', showSheet);
  listen(win, 'online', () => { showConnection(); resumeOnce(); });
  listen(win, 'offline', showConnection);
  listen(doc, 'visibilitychange', () => {
    if (doc.visibilityState === 'hidden') { wasHidden = true; return; }
    if (wasHidden) { wasHidden = false; resumeOnce(); }
  });
  listen(win, 'pageshow', (event) => { if (event.persisted) resumeOnce(); });
  const timer = win.setInterval(() => { void refresh(); }, REFRESH_MS);
  const review = new URL(win.location.href).searchParams.get('review');
  navigate(REVIEW.test(review ?? '') ? 'store' : 'home', { review });
  showSheet(); showConnection();
  return { navigate, openSheet, closeSheet, refresh, invalidateSession, destroy() {
    if (destroyed) return;
    destroyed = true; recovery?.abort(); view?.dispose(); sheet?.dispose(); win.clearInterval(timer); win.clearTimeout(toastTimer);
    for (const remove of listeners) remove();
  } };
}

if (typeof document !== 'undefined' && typeof window !== 'undefined' && document.getElementById('main-content')) createDashboard();
