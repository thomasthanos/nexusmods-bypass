import { ago, counted, number } from './text.js';

/** Notifications of this device, or the list of all of them. Subscription credentials stay in the browser and the protected API. */
export function mountPushManager(container, { ui, request, signal, notify = () => {}, view = 'device' }) {
  const doc = container.ownerDocument; const win = doc.defaultView; const nav = win.navigator;
  const { el, card, cardTitle, button } = ui;
  let disposed = false; let busy = false; let initialized = false; let registration = null;
  let local = null; let publicKey = null; let serverId = null; let devices = []; let cooldownUntil = 0;
  let attempt = 0; let message = ''; let messageKind = ''; let confirming = null;
  const isiOS = /iPad|iPhone|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  const standalone = nav.standalone === true || win.matchMedia?.('(display-mode: standalone)').matches === true;
  const supported = win.isSecureContext && 'serviceWorker' in nav && 'PushManager' in win && 'Notification' in win && (!isiOS || standalone);

  function deviceName(userAgent) {
    const ua = typeof userAgent === 'string' ? userAgent : '';
    const system = /iPad/i.test(ua) ? 'iPad' : /iPhone|iPod/i.test(ua) ? 'iPhone' : /Android/i.test(ua) ? 'Android' : /Windows/i.test(ua) ? 'Windows' : /CrOS/i.test(ua) ? 'ChromeOS' : /Macintosh|Mac OS X/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : '';
    const browser = /Edg(?:e|A|iOS)?\//i.test(ua) ? 'Edge' : /OPR\/|Opera/i.test(ua) ? 'Opera' : /Firefox\/|FxiOS\//i.test(ua) ? 'Firefox' : /Chrome\/|CriOS\//i.test(ua) ? 'Chrome' : /Safari\//i.test(ua) ? 'Safari' : '';
    return [system, browser].filter(Boolean).join(' · ') || 'Άγνωστη συσκευή';
  }
  const permission = () => win.Notification?.permission ?? 'unsupported';
  function keyBytes(value) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{87}$/.test(value)) throw Error('Invalid push configuration');
    const raw = win.atob(value.replace(/-/g, '+').replace(/_/g, '/') + '=');
    const bytes = Uint8Array.from(raw, (character) => character.charCodeAt(0));
    if (bytes.length !== 65 || bytes[0] !== 4) throw Error('Invalid push configuration');
    return bytes;
  }
  function keyChanged() {
    const old = local?.options?.applicationServerKey;
    if (!old || !publicKey) return false;
    const actual = ArrayBuffer.isView(old) ? new Uint8Array(old.buffer, old.byteOffset, old.byteLength) : new Uint8Array(old);
    return actual.length !== publicKey.length || actual.some((byte, index) => byte !== publicKey[index]);
  }
  const expired = () => local?.expirationTime !== null && local?.expirationTime !== undefined && local.expirationTime <= Date.now();
  const outdated = () => keyChanged() || expired();
  function say(text, kind = '') { if (disposed) return; message = text; messageKind = kind; render(); }
  function errorText(error) {
    if (error?.status === 403) return 'Το Cloudflare σταμάτησε το αίτημα. Δοκίμασε ξανά σε λίγο.';
    if (error?.status === 429) return `Περίμενε ${number(Math.max(1, Math.ceil(Number(error.retryAfter) || 60)))} δευτερόλεπτα και δοκίμασε ξανά.`;
    if (nav.onLine === false) return 'Δεν υπάρχει ίντερνετ. Δοκίμασε ξανά όταν γυρίσει.';
    if (error?.name === 'NotAllowedError') return 'Δεν δόθηκε άδεια. Άνοιξέ την από τις ρυθμίσεις του κινητού για αυτή την εφαρμογή.';
    return 'Δεν τα κατάφερε. Έλεγξε τη σύνδεση και δοκίμασε ξανά.';
  }

  function guidance() {
    if (isiOS && !standalone) return 'Άνοιξέ την από το Safari → Κοινή χρήση → Προσθήκη στην οθόνη Αφετηρίας, και μετά μπες από το εικονίδιο. Θέλει iOS 16.4 ή νεότερο.';
    if (!supported) return 'Αυτός ο browser δεν υποστηρίζει ειδοποιήσεις.';
    if (permission() === 'denied') return 'Είναι κλειστές από τις ρυθμίσεις της συσκευής. Άνοιξέ τες από εκεί για αυτή την εφαρμογή και ξαναμπές.';
    if (local && outdated()) return 'Η εγγραφή αυτής της συσκευής πάλιωσε. Πάτησε «Ανανέωση» για να ξαναδουλέψει.';
    return '';
  }
  const device = card(); const list = el('div', 'stack');
  container.replaceChildren(...(view === 'device' ? [device] : [list]));

  function render() {
    if (disposed) return;
    if (view === 'device') renderDevice(); else renderList();
  }
  function control(key, label, action, options = {}) {
    const node = button(label, action, { key, ...options }); node.disabled = busy || !initialized; return node;
  }
  function renderDevice() {
    const on = Boolean(local && serverId && !outdated());
    const state = !initialized ? busy ? 'Ελέγχω…' : 'Δεν ελέγχθηκε' : on ? 'Ανοιχτές' : local ? 'Θέλουν ανανέωση' : 'Κλειστές';
    const help = guidance();
    const status = el('p', 'hint', message); status.setAttribute('role', 'status'); status.hidden = !message; if (messageKind) status.dataset.tone = messageKind;
    const seconds = Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000));
    const buttons = [];
    if (!initialized && !busy) buttons.push(button('Ξανά', () => { void initialize(); }, { icon: 'sync', key: 'retry' }));
    else if (!local) { const enable = control('enable', 'Άνοιξέ τες', enableHere, { icon: 'bell', kind: 'primary' }); enable.disabled ||= !supported || permission() === 'denied'; buttons.push(enable); }
    else if (outdated() || !serverId) { const renew = control('renew', 'Ανανέωση', () => perform(renewHere), { icon: 'sync', kind: 'primary' }); renew.disabled ||= permission() !== 'granted'; buttons.push(renew); }
    if (on) { const test = control('test', seconds ? `Δοκιμή σε ${seconds}″` : 'Δοκιμή', () => perform(sendTest), { icon: 'bell', kind: 'primary' }); test.disabled ||= seconds > 0; buttons.push(test); }
    if (local) buttons.push(control('disable', 'Κλείσε τες', () => perform(async () => { await removeLocal(); say('Έκλεισαν σε αυτή τη συσκευή.'); }), { icon: 'quiet', kind: 'danger' }));
    ui.swap(device, ui.row({ icon: 'bell', tone: on ? 'active' : '', title: 'Σε αυτή τη συσκευή', note: state, noteTone: on ? 'green' : '' }),
      help ? el('p', 'hint', help) : null, status, el('div', 'buttons', buttons));
  }
  function renderList() {
    if (!initialized) { ui.swap(list, card(busy ? ui.loading() : ui.failure(message || errorText(), () => { void initialize(); }))); return; }
    const status = message ? el('p', 'hint', message) : null; status?.setAttribute('role', 'status');
    ui.swap(list, card(cardTitle('Παίρνουν ειδοποιήσεις', number(devices.length)), devices.length ? ui.rows(devices.map((item) => {
      const name = deviceName(item.user_agent); const mine = item.id === serverId; const asked = confirming === item.id;
      const remove = button(asked ? 'Σίγουρα;' : 'Αφαίρεση', () => {
        // Its notifications stop, so it takes a second tap.
        if (!asked) { confirming = item.id; render(); return; }
        confirming = null; void perform(() => removeDevice(item));
      }, { kind: asked ? 'danger' : 'small', key: `remove-${item.id}` });
      remove.disabled = busy; remove.setAttribute('aria-label', `${asked ? 'Σίγουρα αφαίρεση' : 'Αφαίρεση'}: ${name}`);
      return ui.row({ icon: /iPhone|iPad|Android/.test(name) ? 'phone' : 'computer', dot: mine ? 'green' : '', title: name, sub: mine ? 'Αυτή η συσκευή' : `Γράφτηκε ${ago(item.updated_at ?? item.created_at)}`, end: remove });
    })) : ui.empty('Καμία συσκευή', 'Άνοιξε τις Ειδοποιήσεις από το κινητό σου.', 'phone'), status),
    el('p', 'hint', 'Όποια αφαιρέσεις ξαναγράφεται μόνο αν ανοίξεις τις ειδοποιήσεις από εκείνη.'));
  }

  const gone = () => disposed || signal?.aborted;
  async function refreshDevices() {
    const result = await request('/push/subscriptions');
    if (!Array.isArray(result?.items)) throw Error('Invalid subscription list');
    devices = result.items.filter((item) => Number.isSafeInteger(item?.id) && item.id > 0).slice(0, 100);
  }
  /** Tells the server about this device's subscription; the same one twice is still one. */
  async function sync() {
    const value = local.toJSON();
    const result = await request('/push/subscriptions', { method: 'POST', body: { endpoint: local.endpoint, expirationTime: local.expirationTime ?? null, keys: value.keys } });
    if (gone()) return;
    if (!Number.isSafeInteger(result?.subscription?.id) || result.subscription.id < 1) throw Error('Invalid registration response');
    serverId = result.subscription.id;
    devices = [result.subscription, ...devices.filter((item) => item.id !== serverId)].slice(0, 100);
  }
  async function forget(id) {
    try { await request(`/push/subscriptions/${id}`, { method: 'DELETE' }); }
    catch (error) { if (error?.status !== 404) throw error; }
    devices = devices.filter((item) => item.id !== id);
  }
  async function removeLocal() {
    if (!serverId && !expired()) await sync();
    if (gone()) return;
    // The server first: if it cannot be told, this device stays registered and can try again.
    if (serverId) { await forget(serverId); serverId = null; }
    if (gone()) return;
    if (!await local.unsubscribe()) throw Error('Browser subscription remains active');
    local = null;
  }
  async function removeDevice(item) {
    if (item.id === serverId && local) await removeLocal(); else await forget(item.id);
    if (!gone()) say('Αφαιρέθηκε.');
  }
  async function subscribe() {
    local = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
    if (!gone()) await sync();
  }
  async function renewHere() {
    if (outdated()) { await removeLocal(); if (gone()) return; await subscribe(); } else await sync();
    say('Οι ειδοποιήσεις δουλεύουν ξανά.', 'green');
  }
  function enableHere() {
    if (gone() || busy || !initialized || !supported || permission() === 'denied') return;
    // Safari asks only inside the tap itself, so this comes before anything that waits.
    let granted;
    try { granted = permission() === 'granted' ? Promise.resolve('granted') : win.Notification.requestPermission(); }
    catch (error) { say(errorText(error), 'red'); return; }
    void perform(async () => {
      if (await granted !== 'granted') { say('Δεν δόθηκε άδεια, οπότε έμειναν κλειστές.'); return; }
      if (gone()) return;
      await subscribe(); say('Άνοιξαν. Πάτησε «Δοκιμή» για να δεις μία.', 'green');
    });
  }
  async function sendTest() {
    try {
      const result = await request('/push/test', { method: 'POST', body: {} });
      if (gone()) return;
      cooldownUntil = Date.now() + 60_000;
      const count = (value) => Number.isSafeInteger(value) && value >= 0 ? value : 0;
      const [sent, failed] = [count(result?.delivered), count(result?.failed)];
      if (result?.state === 'no_subscriptions') say('Δεν υπάρχει συσκευή με ανοιχτές ειδοποιήσεις.', 'amber');
      else if (!sent) say('Δεν στάλθηκε σε καμία συσκευή. Κλείσε τες και άνοιξέ τες ξανά.', 'red');
      else if (failed) say(`Στάλθηκε σε ${number(sent)} από ${counted(sent + failed, 'συσκευή', 'συσκευές')}.`, 'amber');
      else say(`Στάλθηκε σε ${counted(sent, 'συσκευή', 'συσκευές')}. Θα εμφανιστεί σε λίγο.`, 'green');
    } catch (error) {
      if (error?.status === 429 && !gone()) cooldownUntil = Date.now() + Math.min(86_400, Math.max(1, Number(error.retryAfter) || 60)) * 1000;
      throw error;
    }
  }
  async function perform(task) {
    if (gone() || busy) return; busy = true; message = ''; messageKind = ''; render();
    try { await task(); }
    catch (error) { if (!gone() && error?.name !== 'AbortError') { say(errorText(error), 'red'); notify(message, 'error'); } }
    finally { busy = false; render(); }
  }
  async function activeRegistration(candidate) {
    if (candidate.active) return candidate;
    let timer; let cancel;
    try {
      return await Promise.race([nav.serviceWorker.ready, new Promise((_, reject) => {
        timer = win.setTimeout(() => reject(Error('Service worker activation timed out')), 20_000);
        cancel = () => reject(new DOMException('Aborted', 'AbortError')); signal?.addEventListener('abort', cancel, { once: true });
      })]);
    } finally { win.clearTimeout(timer); signal?.removeEventListener('abort', cancel); }
  }
  async function initialize() {
    if (gone() || busy) return;
    busy = true; initialized = false; message = ''; messageKind = ''; const current = ++attempt; render();
    try {
      const [config] = await Promise.all([request('/push/config'), refreshDevices(), supported ? (async () => {
        const candidate = await activeRegistration(await nav.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }));
        const subscription = await candidate.pushManager.getSubscription();
        if (!gone() && current === attempt) { registration = candidate; local = subscription; serverId = null; }
      })() : null]);
      if (gone() || current !== attempt) return;
      publicKey = keyBytes(config?.public_key); initialized = true;
      // Notifications are on here: make sure the server still knows, with no button to press for it.
      if (local && permission() === 'granted' && !outdated()) await sync();
    } catch (error) { if (!gone() && error?.name !== 'AbortError') { message = errorText(error); messageKind = 'red'; } }
    finally { if (!gone() && current === attempt) { busy = false; render(); } }
  }
  const interval = win.setInterval(() => {
    if (!cooldownUntil || view !== 'device' || busy) return;
    if (cooldownUntil <= Date.now()) cooldownUntil = 0;
    renderDevice();
  }, 1000);
  void initialize();
  return { dispose() { disposed = true; attempt++; win.clearInterval(interval); } };
}
