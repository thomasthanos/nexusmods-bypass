import assert from 'node:assert/strict';
import { test } from 'node:test';
import { denied, issue, NOW, openApp, plain, report, settle, summary } from './helpers/app.mjs';

test('the first page says how things are, and every number in it is the server\'s', async (t) => {
  const app = openApp(t); await settle();
  assert.equal(app.text('h1'), '1 ανοιχτό πρόβλημα');
  assert.equal(app.text('.page-header p'), 'Τελευταία φορά πριν 2 ώρες');
  assert.equal(app.one('.light').dataset.tone, 'amber');
  assert.deepEqual(app.all('.chart-value').map((node) => node.textContent), ['13σήμερα', '1σήμερα']);
  assert.match(app.text('[data-key="issue-1"]'), /Το Nexus δεν έδωσε link για Vortex.*Firefox · 4\.1\.7 · πριν 2 ώρες.*14φορές/);
  assert.match(app.text('[data-key="problems"]'), /1Προβλήματα2 άλλα/); assert.match(app.text('[data-key="users"]'), /4\.321Χρήστες/);
  assert.match(app.text('[data-key="version"]'), /Έκδοση 4\.1\.7 στο storeΊδια με το GitHub/);
  assert.match(app.text('[data-key="reviews"]'), /4,5 ★ από 12/); assert.match(app.text('[data-key="github"]'), /Τίποτα νέο/);
  assert.match(app.calls[0].path, /^\/summary\?tz=-?\d+$/);
  assert.doesNotMatch(app.text('main'), /[A-Z][a-z]+ (?:the|is|to|of) /, 'no English sentences');
});

test('with nothing open the first page is calm, even before the first report or store reading', async (t) => {
  const none = { own_open: 0, other_open: 0, closed: 0, own_listed: 0, muted: 0, own_new: 0, total: 0 };
  const app = openApp(t, (path) => path.startsWith('/summary') ? summary({ problems: none, attention: [], last_own_at: NOW - 3 * 86_400_000, store: null, github: { unread: 3 } }) : undefined); await settle();
  assert.equal(app.text('h1'), 'Όλα καλά'); assert.equal(app.text('.page-header p'), 'Κανένα πρόβλημα εδώ και 3 μέρες'); assert.equal(app.one('.light').dataset.tone, 'green');
  assert.match(app.text('[data-key="users"]'), /—/); assert.match(app.text('[data-key="github"]'), /3 νέα/);
  assert.doesNotMatch(app.text('main'), /NaN|undefined|null/);
});

test('the chart is also a table, and a finger or the arrows read any day', async (t) => {
  const app = openApp(t); await settle();
  assert.equal(app.all('.chart tbody tr').length, 14);
  const plot = app.one('.chart-plot');
  plot.getBoundingClientRect = () => ({ left: 0, width: 130 });
  const move = (type, clientX) => plot.dispatchEvent(Object.assign(new app.window.Event(type), { clientX, pointerType: 'touch' }));
  move('pointerdown', 40); assert.deepEqual(app.all('.chart-value').map((node) => node.textContent), ['414 Δεκ', '114 Δεκ']);
  move('pointerup', 40); assert.match(app.text('.chart-value'), /13σήμερα/);
  plot.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'ArrowLeft' })); assert.match(app.text('.chart-value'), /1222 Δεκ/);
});

test('problems: three groups, each with its own request and count, and what is new is marked and then seen once', async (t) => {
  let fresh = true;
  const app = openApp(t, (path) => path.startsWith('/issues?') && path.includes('side=own') ? { items: [issue(1, { is_new: fresh }), issue(2, { status: 'regressed', fixed_in_version: '4.1.5', muted: true })], total: 2 }
    : path === '/issues/seen' ? (fresh = false, { ok: true, badge_count: 4 }) : undefined);
  await app.open('problems');
  assert.deepEqual(app.all('.chip').map((node) => node.textContent), ['Του extension1', 'Άλλα2', 'Λυμένα3']);
  assert.match(app.paths().at(-1), /^\/issues\?from=2025-12-23&to=2026-12-23&side=own&state=open&limit=20$/);
  assert.ok(app.keyed('issue-1').querySelector('.tile-dot'), 'new'); assert.equal(app.keyed('issue-2').querySelector('.tile-dot'), null);
  assert.match(app.keyed('issue-2').textContent, /Ξαναβγήκε, είχε λυθεί στην 4\.1\.5 · Σε σίγαση/);
  assert.deepEqual(app.calls.filter(({ path }) => path === '/issues/seen').map(({ body }) => body), [{ ids: [1] }]); assert.equal(app.badges.at(-1), 4);
  await app.refresh();
  assert.ok(app.keyed('issue-1').querySelector('.tile-dot'), 'still marked while the page is open');
  assert.equal(app.paths('POST').length, 1, 'said once');
  await app.click('side-other'); assert.match(app.paths().at(-1), /side=other&state=open/); assert.equal(app.keyed('side-other').getAttribute('aria-pressed'), 'true');
  await app.click('side-closed'); assert.match(app.paths().at(-1), /to=2026-12-23&state=closed&limit=20$/);
});

test('search waits for the typing to stop; version and browser wait behind one button', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = openApp(t, null, { prepare: (window) => { window.setTimeout = setTimeout; window.clearTimeout = clearTimeout; } });
  await app.open('problems');
  const asked = () => app.paths().filter((path) => path.startsWith('/issues?'));
  const search = app.one('[name="q"]');
  for (const value of ['V', 'Vort', 'Vortex ']) { search.value = value; search.dispatchEvent(new app.window.Event('input')); }
  assert.equal(asked().length, 1); t.mock.timers.tick(300); await settle();
  assert.equal(asked().length, 2); assert.match(asked()[1], /&q=Vortex&limit=20$/);
  assert.equal(app.one('.filters').hidden, true); await app.click(app.one('.search .icon-button')); assert.equal(app.one('.filters').hidden, false);
  assert.deepEqual([...app.one('[name="version"]').options].map(({ value }) => value), ['', '4.1.10', '4.1.7', '4.1.6'], 'newest first');
  const choose = async (name, value) => { const field = app.one(`[name="${name}"]`); field.value = value; field.dispatchEvent(new app.window.Event('change')); await settle(); };
  await choose('version', '4.1.6'); await choose('browser', 'chrome');
  assert.match(asked().at(-1), /&q=Vortex&version=4\.1\.6&browser=chrome&limit=20$/); assert.equal(app.one('.search .icon-button').dataset.active, 'true');
  await app.open('home'); await app.open('problems'); assert.match(asked().at(-1), /version=4\.1\.6/, 'kept while the app is open');
  await app.click('filter-clear'); assert.match(asked().at(-1), /&q=Vortex&limit=20$/);
});

test('long lists grow on demand up to a hundred, then point to the search; empty ones say so', async (t) => {
  let total = 250;
  const app = openApp(t, (path) => { if (path.startsWith('/issues?')) { const limit = Number(new URLSearchParams(path.split('?')[1]).get('limit')); return { items: Array.from({ length: Math.min(limit, total) }, (_, index) => issue(index + 1)), total }; } });
  await app.open('problems');
  for (const rows of [20, 40, 60, 80]) { assert.equal(app.all('#view .row').length, rows); await app.click('more'); }
  assert.equal(app.all('#view .row').length, 100); assert.equal(app.keyed('more'), null); assert.match(app.text('#view'), /100 πιο πρόσφατα από 250/);
  total = 0; await app.click('side-closed'); assert.match(app.text('#view'), /Κανένα ακόμα/);
});

test('a refresh changes the row in place, and one that fails leaves what is shown', async (t) => {
  let count = 14; let down = false;
  const app = openApp(t, (path) => { if (down) throw denied(503); if (path.startsWith('/issues?')) return { items: [issue(1, { failures_count: count })], total: 1 }; });
  await app.open('problems'); app.keyed('issue-1').focus();
  count = 15; await app.refresh();
  assert.equal(app.all('#view .row').length, 1); assert.match(app.keyed('issue-1').textContent, /15φορές/);
  assert.equal(app.document.activeElement, app.keyed('issue-1'), 'the reader\'s place is kept');
  down = true; await app.refresh();
  assert.match(app.keyed('issue-1').textContent, /15φορές/); assert.match(app.text('#connection-status'), /Δεν ανανεώθηκε/);
  down = false; await app.refresh(); assert.equal(app.one('#connection-status').hidden, true);
});

test('a problem opens with plain words first; the evidence is folded and stays text', async (t) => {
  const app = openApp(t); await app.open('problems'); await app.click('issue-1');
  assert.equal(new URL(app.window.location.href).searchParams.get('issue'), '1'); assert.equal(app.one('#sheet').open, true);
  assert.equal(app.text('.sheet-heading h3'), 'Το Nexus δεν έδωσε link για Vortex'); assert.equal(app.text('.pill'), 'Θέλει έλεγχο');
  assert.deepEqual(app.all('.figures > div').map((node) => node.textContent), ['Απέτυχε14 φορές', 'Σήμερα3 φορές', 'Χρήστες5']);
  assert.match(app.text('#sheet-body'), /BrowserFirefox, Chrome.*Εκδόσεις4\.1\.6, 4\.1\.7/);
  const technical = app.keyed('technical');
  assert.equal(technical.open, false); assert.match(technical.textContent, /<img src=x onerror=alert\(1\)>/); assert.equal(app.all('#sheet img, #sheet script').length, 0);
  assert.deepEqual(app.all('.timeline-bar').map(({ style }) => [style.marginLeft, style.width]), [['0%', '50%'], ['50%', '50%']]);
  assert.match(technical.textContent, /HTTP 429/);
});

test('reports through the relay carry no person or system, so neither is claimed', async (t) => {
  const app = openApp(t, (path) => /^\/issues\/1\?/.test(path) ? { issue: issue(1, { relayed_report_count: 3, affected_installs_count: 2 }), latest_report: report(1, { source: 'relay', os: null }), report_summary: {} } : undefined, { url: 'https://diagnostics.test/?issue=1' });
  await settle();
  assert.match(app.text('.figures'), /Χρήστες2\+/); assert.doesNotMatch(app.text('.technical'), /Σύστημα/);
});

test('solved asks for the version, suggests one, and sends what the owner was looking at', async (t) => {
  const app = openApp(t); await app.open('problems'); await app.click('issue-1'); await app.click('fixed');
  const input = app.one('#sheet [name="version"]'); assert.equal(input.value, '4.1.8'); assert.equal(app.document.activeElement, input);
  const submit = async () => { app.one('form.actions').dispatchEvent(new app.window.Event('submit', { cancelable: true })); await settle(); };
  input.value = '4.2'; await submit(); assert.equal(app.one('.field-error').hidden, false); assert.equal(app.paths('PATCH').length, 0);
  await app.refresh(); assert.equal(app.one('#sheet [name="version"]'), input, 'a refresh does not take the form away');
  input.value = '4.2.0'; await submit();
  assert.deepEqual(app.calls.find(({ method }) => method === 'PATCH').body, { status: 'fixed', fixed_in_version: '4.2.0', expected: { status: 'new', fixed_in_version: null, github_issue_url: null, muted: false, updated_at: NOW } });
  assert.match(app.text('.pills'), /Λύθηκε στην 4\.2\.0/); assert.equal(app.text('#toast'), 'Λύθηκε στην 4.2.0.'); assert.ok(app.one('#sheet').contains(app.one('#toast')), 'inside the sheet that covers the page');
  assert.match(app.paths().at(-1), /^\/(?:issues|summary)\?/, 'the list behind follows');
  await app.click('reopen'); const { expected: _expected, ...body } = app.calls.filter(({ method }) => method === 'PATCH').at(-1).body; assert.deepEqual(body, { status: 'new', fixed_in_version: null });
});

test('silence is a switch, ignoring is a button, and a change made elsewhere is shown before it is overwritten', async (t) => {
  let answer = null;
  const app = openApp(t, (path, { method }) => { if (method === 'PATCH' && answer) throw answer; }); await app.open('problems'); await app.click('issue-1');
  await app.click('mute'); assert.equal(app.calls.find(({ method }) => method === 'PATCH').body.muted, true); assert.match(app.text('.pills'), /Σε σίγαση/); assert.equal(app.keyed('mute').checked, true);
  answer = denied(409); const reads = app.paths().filter((path) => path.startsWith('/issues/1?')).length;
  await app.click('ignore'); assert.match(app.text('#toast'), /Άλλαξε στο μεταξύ/); assert.equal(app.paths().filter((path) => path.startsWith('/issues/1?')).length, reads + 1);
  answer = denied(503); await app.click('mute'); assert.equal(app.keyed('mute').checked, false, 'not saved, so not shown as saved'); assert.doesNotMatch(app.text(), /PRIVATE/);
  answer = null; await app.click('ignore'); assert.match(app.text('.pills'), /Αγνοείται/); assert.equal(app.keyed('mute'), null);
});

test('the text for Claude is copied, or offered for copying by hand', async (t) => {
  const copied = []; let allowed = true;
  const app = openApp(t, null, { url: 'https://diagnostics.test/?issue=1', prepare: (window) => Object.defineProperty(window.navigator, 'clipboard', { value: { async writeText(text) { if (!allowed) throw new Error('denied'); copied.push(text); } } }) });
  await settle(); await app.click('copy');
  assert.match(copied[0], /failures_count": 14/); assert.match(copied[0], /TypeError/); assert.match(app.text('#toast'), /Αντιγράφηκε/);
  allowed = false; await app.click('copy'); await app.click('copy');
  assert.equal(app.all('[data-manual-copy]').length, 1); assert.equal(app.one('[data-manual-copy] textarea').value, copied[0]);
});

test('an older report can be picked, and stays picked when a new one arrives', async (t) => {
  let latest = report(1);
  const app = openApp(t, (path) => /^\/issues\/1\?/.test(path) ? { issue: issue(1, { failures_count: latest.created_at }), latest_report: latest, report_summary: { retained_report_count: 12 } } : undefined, { url: 'https://diagnostics.test/?issue=1' });
  await settle(); app.keyed('technical').open = true; app.keyed('reports').open = true; await settle();
  assert.match(app.text('.fold .fold summary'), /Όλες οι αναφορές \(12\)/); assert.equal(app.all('.history .row').length, 2);
  await app.click('report-report-2');
  assert.match(app.text('.evidence'), /older failure/); assert.equal(app.keyed('technical').open, true); assert.equal(app.keyed('report-report-2').getAttribute('aria-pressed'), 'true');
  latest = report(0, { id: 'report-0', error_message: 'newest failure' }); await app.refresh();
  assert.match(app.text('.evidence'), /older failure/);
  await app.click('Πιο παλιές'); assert.match(app.paths().at(-1), /^\/issues\/1\/reports\?page=2&limit=10$/);
});

test('back closes the sheet, a link opens one, and a thread or list has its own address', async (t) => {
  const app = openApp(t); await settle(); const { window } = app;
  app.app.openSheet('muted'); await settle(); assert.equal(window.location.search, '?open=muted'); assert.equal(app.text('#sheet-title'), 'Σε σίγαση');
  await app.click(app.one('#sheet [data-key="issue-1"]')); assert.equal(window.location.search, '?issue=1');
  const back = async () => { const moved = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true })); app.one('#close-sheet').click(); await moved; await settle(); };
  await back(); assert.equal(app.text('#sheet-title'), 'Σε σίγαση', 'closing the problem returns to the list it came from');
  await back(); assert.equal(window.location.search, ''); assert.equal(app.one('#sheet').open, false); assert.equal(app.text('#sheet-body'), '');
  const linked = openApp(t, null, { url: 'https://diagnostics.test/?github=62' }); await settle();
  assert.equal(linked.text('#sheet-title'), 'GitHub'); linked.one('#close-sheet').click(); await settle(); assert.equal(linked.window.location.search, ''); assert.equal(linked.one('#sheet').open, false);
  for (const query of ['?issue=0', '?issue=1e3', '?issue=99999999999999999999', '?open=issue', '?open=constructor', '?github=-1']) { const other = openApp(t, null, { url: `https://diagnostics.test/${query}` }); assert.equal(other.one('#sheet').open, false, query); }
});

test('leaving a page stops its requests, and an answer that comes late is never shown', async (t) => {
  const waiting = [];
  const app = openApp(t, (path) => path.startsWith('/issues?') ? new Promise((resolve) => waiting.push(resolve)) : undefined);
  await app.open('problems'); const { signal } = app.calls.findLast(({ path }) => path.startsWith('/issues?'));
  await app.open('settings'); assert.equal(signal.aborted, true);
  waiting[0]({ items: [issue(77, { plain: plain({ title: 'late' }) })], total: 1 }); await settle();
  assert.equal(app.text('h1'), 'Ρυθμίσεις'); assert.doesNotMatch(app.text(), /late/);
});

test('an expired session clears everything private and shows only fixed words', async (t) => {
  let expired = false;
  const app = openApp(t, (path) => { if (expired) throw denied(401, { authInfo: { source: 'http_401', reason: 'expired_or_not_yet_valid', status: 401, endpoint: '/api/admin/summary', requestId: '12345678-1234-4234-8234-123456789012', extra: 'PRIVATE' } }); if (path === '/health') return { ok: true }; }, { url: 'https://diagnostics.test/?issue=1' });
  await settle(); assert.match(app.text('#sheet-body'), /Vortex/);
  expired = true; await app.refresh();
  assert.equal(app.text('#view'), ''); assert.equal(app.text('#sheet-body'), ''); assert.equal(app.one('#sheet').open, false);
  assert.match(app.text('#app-message'), /Συνδέσου ξανά.*Η σύνδεση έληξε\.HTTP 401 · \/api\/admin\/summary · 12345678/); assert.doesNotMatch(app.text(), /PRIVATE/);
  assert.ok(app.all('[data-view]').every(({ disabled }) => disabled)); assert.equal(app.one('#app-message a').getAttribute('href'), '/?issue=1');
  const before = app.calls.length; await app.refresh(); assert.equal(app.calls.length, before, 'nothing is asked while locked');
  await app.click('check-session'); assert.equal(app.one('#app-message').hidden, false, 'still refused');
  expired = false; await app.click('check-session');
  assert.equal(app.one('#app-message').hidden, true); assert.match(app.text('#view'), /ανοιχτό πρόβλημα/); assert.match(app.text('#sheet-body'), /Vortex/, 'and the problem that was open is back');
});

test('a blocked request is not a lost session, and can be tried again', async (t) => {
  let status = 403;
  const app = openApp(t, (path) => { if (status && path.startsWith('/summary')) throw denied(status, { retryAfter: 90 }); }); await settle();
  assert.match(app.text('.failure'), /Cloudflare/); assert.equal(app.one('#app-message').hidden, true);
  status = 429; await app.click('retry'); assert.match(app.text('.failure'), /σε 90 δευτερόλεπτα/);
  status = 0; await app.click('retry'); assert.match(app.text('h1'), /ανοιχτό/);
});

test('without internet the last answer stays, and it refreshes by itself when it is back', async (t) => {
  let online = true;
  const app = openApp(t, null, { prepare: (window) => Object.defineProperty(window.navigator, 'onLine', { get: () => online }) }); await settle();
  online = false; app.window.dispatchEvent(new app.window.Event('offline')); assert.match(app.text('#connection-status'), /Χωρίς ίντερνετ/);
  const before = app.calls.length; await app.refresh(); assert.equal(app.calls.length, before); assert.match(app.text('h1'), /ανοιχτό/);
  online = true; app.window.dispatchEvent(new app.window.Event('online')); await settle(); assert.equal(app.calls.length, before + 1); assert.equal(app.one('#connection-status').hidden, true);
});

test('the bar counts what is new on the pages that are not open, and the icon follows', async (t) => {
  const app = openApp(t, (path) => path.startsWith('/summary') ? summary({ problems: { ...summary().problems, own_new: 2 }, store: { ...summary().store, new_review_count: 1 }, badge_count: 5 }) : undefined); await settle();
  assert.deepEqual(app.all('.nav-count').map(({ hidden, textContent }) => [hidden, textContent]), [[false, '2'], [false, '1']]); assert.equal(app.badges.at(-1), 5);
  await app.open('store'); assert.equal(app.one('[data-view="store"] .nav-count').hidden, true); assert.equal(app.one('[data-view="store"]').getAttribute('aria-current'), 'page');
});

test('GitHub: messages are read by being shown, the thread asked for is first, and no other address opens', async (t) => {
  const item = (id, number, extra = {}) => ({ id, kind: 'comment', number, title: `Θέμα ${number}`, author: 'a-user', excerpt: '<b>κείμενο</b>', url: `https://github.com/thomasthanos/nexusmods-bypass/issues/${number}#issuecomment-1`, created_at: NOW - 3_600_000, is_new: true, ...extra });
  const app = openApp(t, (path) => path === '/github-activity' ? { items: [item('comment:3', 70), item('comment:1', 62), item('issue:9', 71, { url: 'https://evil.example/', is_new: true })], unread: 3, last_success_at: NOW }
    : path === '/github-issues' ? { items: [{ number: 34, title: 'Παλιό', updated_at: '2026-12-01T00:00:00Z', comments: 2 }, { number: 'x', title: 'bad' }], truncated: true } : undefined, { url: 'https://diagnostics.test/?github=62' });
  await settle();
  const links = app.all('#sheet a.row'); assert.deepEqual(links.map(({ href }) => href.split('bypass')[1]), ['/issues/62#issuecomment-1', '/issues/70#issuecomment-1', '/issues/34']);
  assert.ok(links.every(({ rel, target }) => rel === 'noopener noreferrer' && target === '_blank')); assert.match(links[0].textContent, /#62 Θέμα 62Απάντηση · a-user · πριν 1 ώρα<b>κείμενο<\/b>/);
  assert.deepEqual(app.calls.find(({ method }) => method === 'POST').body, { ids: ['comment:3', 'comment:1', 'issue:9'] }); assert.match(app.text('#sheet'), /Ανοιχτά issues1\+/);
});

test('settings: a switch is saved at once and goes back if it could not be', async (t) => {
  let fail = false;
  const app = openApp(t, (path, { method }) => { if (method === 'PATCH') { if (fail) throw denied(503); return {}; } }); await app.open('settings');
  assert.deepEqual(app.all('#view .words-title').map(({ textContent }) => textContent), ['Ειδοποιήσεις', 'Συσκευές', 'Σε σίγαση', 'GitHub', 'Σύνδεση']);
  await app.click('notifications'); const input = app.keyed('switch-github'); assert.equal(input.checked, true);
  await app.click(input); assert.deepEqual(app.calls.at(-1).body, { github: false }); assert.equal(input.checked, false);
  fail = true; await app.click(input); assert.equal(input.checked, false); assert.match(app.text('#toast'), /Δεν αποθηκεύτηκε/);
});

test('the list of silenced problems and the connection page', async (t) => {
  const app = openApp(t, (path) => path.includes('muted=true') ? { items: [], total: 0 } : undefined, { url: 'https://diagnostics.test/?open=muted' }); await settle(); assert.match(app.text('#sheet-body'), /Κανένα σε σίγαση/);
  app.app.openSheet('connection'); await settle(); assert.match(app.text('#sheet-body'), /Συνδεδεμένος/);
});

test('a page that was left cannot lock the app with its late refusal; one that is open can', async (t) => {
  const waiting = [];
  const app = openApp(t, (path) => path.startsWith('/issues?') ? new Promise((_resolve, reject) => waiting.push(reject)) : undefined);
  await app.open('problems'); await app.open('store');
  waiting[0](denied(401)); await settle(); assert.equal(app.one('#app-message').hidden, true); assert.equal(app.text('h1'), 'Store');
  await app.open('problems'); waiting[1](denied(401)); await settle(); assert.equal(app.one('#app-message').hidden, false); assert.equal(app.text('#view'), '');
});

test('GitHub\'s own lists can fail without hiding the messages, and are tried again apart', async (t) => {
  let down = true;
  const app = openApp(t, (path) => { if (path === '/github-issues' && down) throw denied(503); if (path === '/github-discussions') return { items: [{ number: 63, title: 'Εισαγωγή', updated_at: '2026-12-20T00:00:00Z', comments: 1 }] }; }, { url: 'https://diagnostics.test/?open=github' });
  await settle(); assert.match(app.text('#sheet-body'), /Τίποτα νέο/); assert.match(app.text('#sheet-body'), /#63 · πριν 3 μέρες · 1 απάντηση/);
  assert.equal(app.all('#sheet .failure').length, 1); assert.doesNotMatch(app.text(), /PRIVATE/);
  down = false; await app.click(app.one('#sheet [data-key="retry"]')); assert.match(app.text('#sheet-body'), /Κανένα ανοιχτό issue/);
});

test('in the background nothing is asked, and nothing counts as seen', async (t) => {
  let hidden = true;
  const app = openApp(t, (path) => path.startsWith('/issues?') ? { items: [issue(1, { is_new: true })], total: 1 } : undefined, { prepare: (window) => Object.defineProperty(window.document, 'visibilityState', { configurable: true, get: () => hidden ? 'hidden' : 'visible' }) });
  await app.open('problems'); assert.equal(app.paths('POST').length, 0);
  const before = app.calls.length; await app.refresh(); assert.equal(app.calls.length, before);
  hidden = false; await app.refresh(); assert.deepEqual(app.paths('POST'), ['/issues/seen']);
});

test('a year of problems follows the calendar while the app stays open', async (t) => {
  const app = openApp(t); await app.open('problems'); assert.match(app.paths().findLast((path) => path.startsWith('/issues?')), /to=2026-12-23/);
  Date.now.mock.mockImplementation(() => NOW + 86_400_000); await app.refresh();
  assert.match(app.paths().findLast((path) => path.startsWith('/issues?')), /from=2025-12-24&to=2026-12-24/);
});
