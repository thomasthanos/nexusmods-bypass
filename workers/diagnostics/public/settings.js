import { queryString, yearRange } from './lib.js';
import { mountPushManager } from './push.js';
import { problemRow } from './problems.js';

/** Rows that open what each one is about. */
export function mountSettings(root, ctx) {
  const { ui, openSheet } = ctx;
  const row = (name, icon, title, sub) => ui.row({ key: name, icon, title, sub, action: () => openSheet(name) });
  root.append(ui.pageHeader('Ρυθμίσεις', 'NexusMods Bypass'),
    ui.card(ui.rows([row('notifications', 'bell', 'Ειδοποιήσεις', 'Πότε χτυπάει το κινητό'), row('devices', 'phone', 'Συσκευές', 'Πού έρχονται οι ειδοποιήσεις'),
      row('muted', 'quiet', 'Σε σίγαση', 'Προβλήματα που δεν χτυπάνε')])),
    ui.card(ui.rows([row('github', 'github', 'GitHub', 'Τι γράφουν οι χρήστες'), row('connection', 'shield', 'Σύνδεση', 'Ποιος μπαίνει και τι φαίνεται')])));
  return {};
}

const SWITCHES = [['problems', 'bug', 'Προβλήματα του extension', 'Νέα και όσα ξαναβγαίνουν'], ['reviews', 'star', 'Νέα κριτική', 'Από το Chrome Web Store'], ['github', 'github', 'GitHub', 'Νέο issue ή απάντηση']];

export function mountNotifications(root, ctx) {
  const { ui } = ctx;
  const { el, card, cardTitle } = ui;
  const device = el('div', 'stack'); const switches = el('div', 'stack');
  root.append(device, switches);
  const push = mountPushManager(device, { ui, request: ctx.request, signal: ctx.signal, notify: ctx.notify, view: 'device' });
  async function change(name, input) {
    const wanted = input.checked; input.disabled = true;
    try { await ctx.request('/notification-settings', { method: 'PATCH', body: { [name]: wanted } }); }
    catch (error) { if (!ctx.signal.aborted) { input.checked = !wanted; ctx.notify(ctx.errorText(error, true), 'error'); } }
    finally { input.disabled = false; }
  }
  const load = ctx.loader(switches, () => ctx.request('/notification-settings'), (data) => card(cardTitle('Τι να στέλνει'),
    ui.rows(SWITCHES.map(([key, icon, title, sub]) => ui.toggle({ key: `switch-${key}`, icon, title, sub, checked: data[key] === true, action: (input) => change(key, input) }))),
    el('p', 'hint', 'Ισχύει για όλες τις συσκευές. Για ίντερνετ, antivirus ή βλάβη του Nexus δεν έρχεται ειδοποίηση.')));
  void load();
  return { dispose: () => push.dispose() };
}

export function mountDevices(root, ctx) {
  const push = mountPushManager(root, { ui: ctx.ui, request: ctx.request, signal: ctx.signal, notify: ctx.notify, view: 'devices' });
  return { dispose: () => push.dispose() };
}

export function mountMuted(root, ctx) {
  const { ui } = ctx;
  const load = ctx.loader(root, () => ctx.request(`/issues${queryString({ ...yearRange(), muted: 'true', limit: 100 })}`), (data) => data.items?.length
    ? [ui.card(ui.rows(data.items.map((issue) => problemRow({ ...issue, muted: false }, ctx)))), ui.el('p', 'hint', 'Άνοιξε ένα για να τελειώσει η σίγαση.')]
    : ui.card(ui.empty('Κανένα σε σίγαση', 'Σε κάθε πρόβλημα υπάρχει κουμπί «Σίγαση».', 'bell')));
  void load();
  return { refresh: load };
}

export function mountConnection(root, ctx) {
  const { ui } = ctx;
  const { el, card, cardTitle, rows, row } = ui;
  const load = ctx.loader(root, () => ctx.request('/health'), () => [
    card(rows([row({ icon: 'connection', dot: 'green', title: 'Συνδεδεμένος', sub: 'Ο server απαντάει' }), row({ icon: 'shield', title: 'Cloudflare Access', sub: 'Μόνο εσύ μπαίνεις εδώ' }),
      row({ icon: 'phone', title: 'Τίποτα στο κινητό', sub: 'Τα στοιχεία σβήνονται όταν κλείνει' })])),
    card(cardTitle('Από πού έρχονται τα προβλήματα'), el('p', 'copy', 'Από όσους χρήστες έχουν ανοιχτό το «Send technical error reports automatically» στις ρυθμίσεις του extension. Στέλνονται χωρίς όνομα και χωρίς στοιχεία λογαριασμού.'))]);
  void load();
  return { refresh: load };
}
