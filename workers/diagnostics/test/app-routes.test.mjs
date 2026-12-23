import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAccessFixture } from './helpers/access.mjs';
import { ORIGIN, workerFixture } from './helpers/worker.mjs';

// What the phone app reads for its pages, and what it sends back.
const NOW = Date.UTC(2026, 11, 23, 12);
const DAY = 86_400_000;
const WEBHOOK = 'https://discord.com/api/webhooks/123456789012345678/fixture-webhook-token-0123456789';
const uuid = (n) => `12345678-1234-4234-8234-${n.toString(16).padStart(12, '0')}`;

async function fixture(t) {
  const access = await createAccessFixture(t);
  let now = NOW;
  t.mock.method(Date, 'now', () => now);
  const discord = [];
  const accessFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith('https://discord.com/')) { discord.push({ method: init.method, ...JSON.parse(init.body).embeds[0] }); return Response.json({ id: String(discord.length) }); }
    return accessFetch(input, init);
  });
  const worker = workerFixture(t, { DISCORD_WEBHOOK_URL: WEBHOOK });
  let number = 0;
  async function fail(code, { at = now, ...overrides } = {}) {
    const before = now; now = at; number += 1;
    const response = await worker.post('/api/ingest', { schema_version: 1, consent: 'diagnostics-v1', report_id: uuid(number), install_id: ((number % 9) + 1).toString().repeat(64),
      occurred_at: new Date(at).toISOString(), version: '4.1.7', browser: 'firefox', browser_version: '162', os: 'windows', download_mode: 'manual', destination: 'browser', severity: 'error',
      error_category: code, error_code: code, failure_stage: code, error_message: 'fixture', ...overrides }, { 'cf-connecting-ip': `203.0.113.${number % 250}` });
    assert.equal(response.status, 202);
    await Promise.all(worker.pending);
    now = before;
  }
  async function admin(path, method = 'GET', body = undefined) {
    const headers = await access.headers(body === undefined ? {} : { origin: ORIGIN, 'content-type': 'application/json' });
    const response = await worker.request(`/api/admin${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    await Promise.all(worker.pending);
    return { status: response.status, value: response.headers.get('content-type')?.includes('json') ? await response.json() : null };
  }
  return { ...worker, fail, admin, discord, clock: (value) => { now = value; } };
}

test('the summary counts apart what a release can fix, and charts every failure on the phone\'s own days', async (t) => {
  const { fail, admin, db } = await fixture(t);
  assert.deepEqual((await admin('/summary')).value.problems, { own_open: 0, other_open: 0, closed: 0, own_listed: 0, muted: 0, own_new: 0, total: 0 });
  await fail('no_nmm_link', { occurrences: 4 });
  await fail('no_nmm_link', { at: NOW - 3 * DAY });
  await fail('timeout', { occurrences: 2 });
  // 23:30 UTC is the next day already in Athens.
  await fail('background_error', { at: Date.UTC(2026, 11, 20, 23, 30), severity: 'fatal' });
  await fail('PIPELINE_TEST', { at: NOW - 1000 });
  await fail('no_nmm_link', { at: NOW - 40 * DAY });
  db.sqlite.prepare("UPDATE issues SET status='fixed',fixed_in_version='4.1.8' WHERE error_code='PIPELINE_TEST'").run();
  const { value } = await admin('/summary?tz=120');
  assert.deepEqual(value.problems, { own_open: 2, other_open: 1, closed: 1, own_listed: 2, muted: 0, own_new: 2, total: 4 });
  assert.equal(value.last_own_at, NOW, 'a test report is not a problem of the extension');
  assert.equal(value.chart.length, 14);
  assert.deepEqual(value.chart.at(-1), { date: '2026-12-23', total: 7, own: 5 });
  assert.deepEqual(value.chart.filter(({ total }) => total).map(({ date, total, own }) => [date, total, own]),
    [['2026-12-20', 1, 1], ['2026-12-21', 1, 1], ['2026-12-23', 7, 5]]);
  assert.equal((await admin('/summary?tz=0')).value.chart.find(({ date }) => date === '2026-12-20').total, 2);
  assert.deepEqual(value.attention.map(({ error_code, failures_count, plain }) => [error_code, failures_count, plain.fault_label]),
    [['no_nmm_link', 6, 'Θέλει έλεγχο'], ['background_error', 1, 'Φταίει το extension']]);
  assert.deepEqual(value.versions, ['4.1.7']);
  assert.equal(value.store, null);
  for (const query of ['?tz=abc', '?tz=9999', '?tz=1&tz=2', '?other=1']) assert.equal((await admin(`/summary${query}`)).status, 400, query);
});

test('the list splits by side and is found by the words it shows; the detail says how many today', async (t) => {
  const { fail, admin } = await fixture(t);
  await fail('no_nmm_link', { at: NOW - DAY, occurrences: 9 });
  await fail('no_nmm_link', { occurrences: 3 });
  await fail('timeout');
  const codes = async (query) => (await admin(`/issues?${query}`)).value.items.map(({ error_code }) => error_code);
  assert.deepEqual(await codes('side=own'), ['no_nmm_link']);
  assert.deepEqual(await codes('side=other'), ['timeout']);
  assert.deepEqual(await codes(`q=${encodeURIComponent('εδωσε LINK')}`), ['no_nmm_link'], 'without accents or capitals');
  assert.deepEqual(await codes(`q=${encodeURIComponent('άργησε')}`), ['timeout']);
  assert.deepEqual(await codes(`q=${encodeURIComponent('#1')}`), ['no_nmm_link'], 'by its number');
  assert.deepEqual(await codes(`q=${encodeURIComponent('κάτι άλλο')}`), []);
  assert.deepEqual(await codes('browser=firefox&q=fixture&side=own'), ['no_nmm_link'], 'and still by the message');
  const { value } = await admin('/issues/1?tz=120');
  assert.equal(value.issue.failures_count, 12);
  assert.equal(value.report_summary.failures_today, 3);
  assert.equal(value.issue.plain.title, 'Το Nexus δεν έδωσε link για Vortex');
  assert.equal((await admin('/issues/1?tz=x')).status, 400);
});

test('the badge counts what has not been seen, and a problem that comes back counts again', async (t) => {
  const { fail, admin, db } = await fixture(t);
  await fail('no_nmm_link'); await fail('background_error'); await fail('timeout');
  const badge = async () => (await admin('/summary')).value.badge_count;
  assert.equal(await badge(), 2, 'a timeout needs nobody');
  assert.deepEqual((await admin('/issues/seen', 'POST', { ids: [1, 2, 2, 999] })).value, { ok: true, badge_count: 0 });
  await fail('no_nmm_link');
  assert.equal(await badge(), 0, 'seen, and it goes on');
  db.sqlite.prepare("UPDATE issues SET status='fixed',fixed_in_version='4.1.7' WHERE id=1").run();
  await fail('no_nmm_link', { version: '4.1.8' });
  assert.equal(await badge(), 1, 'back after a fix');
  assert.equal((await admin('/issues/seen', 'POST', { ids: [1] })).value.badge_count, 0);
  for (const body of [{}, { ids: [] }, { ids: ['1'] }, { ids: [1], more: 1 }, { ids: Array(101).fill(1) }]) {
    assert.equal((await admin('/issues/seen', 'POST', body)).status, 400, JSON.stringify(body).slice(0, 40));
  }
});

test('a row says which browser failed last and whether the owner has seen it', async (t) => {
  const { fail, admin } = await fixture(t);
  await fail('no_nmm_link', { at: NOW - DAY, browser: 'chrome' });
  await fail('no_nmm_link', { browser: 'firefox' });
  await fail('timeout', { browser: 'edge' });
  const shown = async () => (await admin('/issues')).value.items.map(({ error_code, last_browser, is_new }) => [error_code, last_browser, is_new]).sort();
  assert.deepEqual(await shown(), [['no_nmm_link', 'firefox', true], ['timeout', 'edge', false]], 'only a problem of the extension is news');
  const row = (await admin('/summary')).value.attention;
  assert.deepEqual(row.map(({ last_browser, is_new }) => [last_browser, is_new]), [['firefox', true]]);
  await admin('/issues/seen', 'POST', { ids: [row[0].id] });
  assert.deepEqual(await shown(), [['no_nmm_link', 'firefox', false], ['timeout', 'edge', false]]);
  const detail = (await admin(`/issues/${row[0].id}`)).value.issue;
  assert.deepEqual([detail.last_browser, detail.is_new], ['firefox', false]);
});

test('GitHub messages are listed and read; the switches are remembered', async (t) => {
  const { admin, db } = await fixture(t);
  assert.deepEqual((await admin('/github-activity')).value, { items: [], unread: 0, last_checked_at: null, last_success_at: null });
  const add = db.sqlite.prepare(`INSERT INTO github_activity (id,kind,number,title,author,excerpt,url,created_at,first_seen_at) VALUES (?,?,?,?,?,?,?,?,?)`);
  add.run('issue:5', 'issue', 65, 'Δεν κατεβαίνει', 'someone', 'Κείμενο', 'https://github.com/thomasthanos/nexusmods-bypass/issues/65', NOW - 2000, NOW);
  add.run('comment:9', 'comment', 65, 'Δεν κατεβαίνει', 'someone', 'Κι άλλο', 'https://github.com/thomasthanos/nexusmods-bypass/issues/65#issuecomment-9', NOW - 1000, NOW);
  const list = (await admin('/github-activity')).value;
  assert.equal(list.unread, 2);
  assert.deepEqual(list.items.map(({ id, is_new }) => [id, is_new]), [['comment:9', true], ['issue:5', true]]);
  assert.equal((await admin('/summary')).value.github.unread, 2);
  assert.deepEqual((await admin('/github-activity/read', 'POST', { ids: ['comment:9', 'issue:5'] })).value, { ok: true, badge_count: 0 });
  assert.equal((await admin('/github-activity')).value.unread, 0);
  assert.equal((await admin('/github-activity/read', 'POST', { ids: ["x' OR 1"] })).status, 400);

  assert.deepEqual((await admin('/notification-settings')).value, { problems: true, reviews: true, github: true });
  assert.deepEqual((await admin('/notification-settings', 'PATCH', { github: false })).value, { problems: true, reviews: true, github: false });
  assert.deepEqual((await admin('/notification-settings', 'PATCH', { problems: false })).value, { problems: false, reviews: true, github: false });
  assert.deepEqual((await admin('/notification-settings')).value, { problems: false, reviews: true, github: false });
  for (const body of [{}, { github: 'no' }, { other: true }]) assert.equal((await admin('/notification-settings', 'PATCH', body)).status, 400);
});

test('pressing solved in the app says so in the Discord message too', async (t) => {
  const { fail, admin, discord } = await fixture(t);
  await fail('no_nmm_link');
  assert.equal((await admin('/issues/1', 'PATCH', { status: 'fixed', fixed_in_version: '4.1.8' })).status, 200);
  assert.deepEqual(discord.map(({ method }) => method), ['POST', 'PATCH']);
  assert.match(discord[1].description, /Λύθηκε στην 4\.1\.8/);
});
