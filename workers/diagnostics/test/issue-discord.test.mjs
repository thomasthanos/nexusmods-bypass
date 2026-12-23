import assert from 'node:assert/strict';
import { test } from 'node:test';
import { errorReportSchema } from '../src/schemas/ingest.ts';
import { acceptErrorReport } from '../src/services/ingestion.ts';
import { EDIT_INTERVAL_MS, syncIssueDiscord, syncStaleDiscord } from '../src/services/issue-discord.ts';
import { testDatabase } from './helpers/d1.mjs';

// The channel shows one message per problem, edited as the problem goes on.
const NOW = Date.UTC(2026, 11, 23, 12);
const WEBHOOK = 'https://discord.com/api/webhooks/123456789012345678/fixture-webhook-token-0123456789';
const CONFIG = { webhookUrl: WEBHOOK, dashboardOrigin: 'https://diagnostics.example.org' };
const uuid = (n) => `12345678-1234-4234-8234-${n.toString(16).padStart(12, '0')}`;

// Discord as the webhook sees it: the messages in the channel, and what was asked of it.
function channel(t) {
  const messages = new Map(); const asked = [];
  const state = { messages, asked, status: null, delay: null };
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(String(input)); const body = JSON.parse(init.body);
    asked.push(init.method);
    if (state.delay) await state.delay;
    if (state.status) return new Response(null, { status: state.status });
    if (init.method === 'POST') {
      const id = String(1000 + messages.size + 1);
      messages.set(id, body.embeds[0]);
      return Response.json({ id });
    }
    const id = /\/messages\/(\d+)$/.exec(url.pathname)[1];
    if (!messages.has(id)) return Response.json({ code: 10008 }, { status: 404 });
    messages.set(id, body.embeds[0]);
    return Response.json({ id });
  });
  return state;
}
let number = 0;
async function fail(db, overrides = {}, now = NOW) {
  number += 1;
  return acceptErrorReport(db, errorReportSchema.parse({
    schema_version: 1, consent: 'diagnostics-v1', report_id: uuid(number), install_id: ((number % 5) + 1).toString(16).repeat(64), occurred_at: new Date(now).toISOString(),
    version: '4.1.7', browser: 'firefox', browser_version: '162', os: 'windows', download_mode: 'manual', destination: 'vortex', severity: 'error',
    error_category: 'no_nmm_link', error_code: 'no_nmm_link', failure_stage: 'no_nmm_link', error_message: 'steps: page HTTP 200', ...overrides }), now);
}
const only = (state) => { assert.equal(state.messages.size, 1); return [...state.messages.values()][0]; };

test('the first report posts, and every later one edits the same message with the new count', async (t) => {
  const db = testDatabase(t); const discord = channel(t);
  const { issueId } = await fail(db);
  assert.equal(await syncIssueDiscord(db, issueId, CONFIG, { now: NOW }), 'posted');
  assert.deepEqual(only(discord), { title: 'Το Nexus δεν έδωσε link για Vortex', url: `https://diagnostics.example.org/?issue=${issueId}`, color: 0xecd39b,
    description: `**Απέτυχε 1 φορά** · 1 χρήστης · τελευταία <t:${NOW / 1000}:R>\nΘέλει έλεγχο · 4.1.7 · Firefox\n[Άνοιγμα στην εφαρμογή](https://diagnostics.example.org/?issue=${issueId})` });
  let at = NOW;
  for (const [version, browser, occurrences] of [['4.1.6', 'chrome', 10], ['4.1.7', 'firefox', 1], ['4.1.10', 'edge', 2]]) {
    at += EDIT_INTERVAL_MS + 1000;
    await fail(db, { version, browser, occurrences }, at);
    assert.equal(await syncIssueDiscord(db, issueId, CONFIG, { now: at }), 'edited');
  }
  const shown = only(discord).description;
  assert.match(shown, /^\*\*Απέτυχε 14 φορές\*\* · 4 χρήστες · τελευταία <t:\d+:R>\n/);
  assert.match(shown, /\nΘέλει έλεγχο · 4\.1\.10, 4\.1\.7, 4\.1\.6 · Chrome, Edge, Firefox\n/, 'newest version first');
  assert.deepEqual(discord.asked, ['POST', 'PATCH', 'PATCH', 'PATCH']);
  assert.equal(await syncIssueDiscord(db, issueId, CONFIG, { now: at + EDIT_INTERVAL_MS * 2 }), 'current', 'nothing new, nothing sent');
  assert.equal(discord.asked.length, 4);
});

test('two reports at the same moment post one message', async (t) => {
  const db = testDatabase(t); const discord = channel(t);
  const { issueId } = await fail(db); await fail(db);
  const results = await Promise.all([1, 2, 3].map(() => syncIssueDiscord(db, issueId, CONFIG, { now: NOW })));
  assert.deepEqual(results.sort(), ['later', 'later', 'posted']);
  assert.match(only(discord).description, /Απέτυχε 2 φορές/);
});

test('a burst is edited at most once a minute, and the next pass shows the rest', async (t) => {
  const db = testDatabase(t); const discord = channel(t);
  const { issueId } = await fail(db);
  await syncIssueDiscord(db, issueId, CONFIG, { now: NOW });
  for (let n = 1; n <= 5; n++) {
    await fail(db, {}, NOW + n * 1000);
    assert.equal(await syncIssueDiscord(db, issueId, CONFIG, { now: NOW + n * 1000 }), 'later');
  }
  assert.match(only(discord).description, /Απέτυχε 1 φορά/);
  assert.deepEqual(await syncStaleDiscord(db, CONFIG, NOW + 10_000), { sent: 1, failed: 0 });
  assert.match(only(discord).description, /Απέτυχε 6 φορές/);
  assert.deepEqual(await syncStaleDiscord(db, CONFIG, NOW + 20_000), { sent: 0, failed: 0 });
});

test('solved is said in the same message; back after that is a new one', async (t) => {
  const db = testDatabase(t); const discord = channel(t);
  const { issueId } = await fail(db);
  await syncIssueDiscord(db, issueId, CONFIG, { now: NOW });
  const status = (value, version) => db.sqlite.prepare('UPDATE issues SET status=?,fixed_in_version=? WHERE id=?').run(value, version, issueId);
  status('fixed', '4.1.8');
  assert.equal(await syncIssueDiscord(db, issueId, CONFIG, { now: NOW + 1000 }), 'edited', 'at once, however recent the last edit');
  assert.match(only(discord).description, /^✅ \*\*Λύθηκε στην 4\.1\.8\*\*\n/);
  // Someone who has not updated yet still fails: the same solved message.
  await fail(db, {}, NOW + 2000);
  await syncStaleDiscord(db, CONFIG, NOW + 3000);
  assert.match(only(discord).description, /^✅ \*\*Λύθηκε στην 4\.1\.8\*\*\n\*\*Απέτυχε 2 φορές/);

  const back = await fail(db, { version: '4.1.9' }, NOW + 4000);
  assert.ok(back.regressionEventId);
  assert.equal(await syncIssueDiscord(db, issueId, CONFIG, { now: NOW + 5000 }), 'posted');
  assert.equal(discord.messages.size, 2);
  const [solved, again] = [...discord.messages.values()];
  assert.match(solved.description, /^✅/, 'the solved one stays as it was');
  assert.match(again.description, /^\*\*Ξαναβγήκε, είχε λυθεί στην 4\.1\.8\*\*\n\*\*Απέτυχε 3 φορές/);
  await fail(db, { version: '4.1.9' }, NOW + 6000);
  await syncStaleDiscord(db, CONFIG, NOW + 7000);
  assert.equal(discord.messages.size, 2, 'and is edited from then on');
});

test('a message deleted in Discord is posted again; a problem never posted is not announced as solved', async (t) => {
  const db = testDatabase(t); const discord = channel(t);
  const { issueId } = await fail(db);
  await syncIssueDiscord(db, issueId, CONFIG, { now: NOW });
  discord.messages.clear();
  await fail(db, {}, NOW + 70_000);
  assert.equal(await syncIssueDiscord(db, issueId, CONFIG, { now: NOW + 70_000 }), 'posted');
  assert.match(only(discord).description, /Απέτυχε 2 φορές/);

  const quiet = await fail(db, { error_category: 'timeout', error_code: 'timeout', failure_stage: 'timeout', error_message: 'late' });
  db.sqlite.prepare("UPDATE issues SET status='fixed',fixed_in_version='4.1.8' WHERE id=?").run(quiet.issueId);
  assert.equal(await syncIssueDiscord(db, quiet.issueId, CONFIG, { now: NOW, force: true }), 'skipped');
  assert.equal(discord.messages.size, 1);
});

test('when Discord does not answer the next pass posts, unless the relay already did', async (t) => {
  const db = testDatabase(t); const discord = channel(t);
  const { issueId } = await fail(db);
  discord.status = 503;
  assert.equal(await syncIssueDiscord(db, issueId, CONFIG, { now: NOW }), 'failed');
  discord.status = null;
  assert.deepEqual(await syncStaleDiscord(db, CONFIG, NOW + 1000), { sent: 1, failed: 0 });
  assert.equal(discord.messages.size, 1);

  const relayed = await fail(db, { error_category: 'timeout', error_code: 'timeout', failure_stage: 'timeout', error_message: 'late' });
  discord.status = 429;
  assert.equal(await syncIssueDiscord(db, relayed.issueId, CONFIG, { now: NOW, fallback: true }), 'failed');
  discord.status = null;
  assert.deepEqual(await syncStaleDiscord(db, CONFIG, NOW + 1000), { sent: 0, failed: 0 });
  assert.equal(discord.messages.size, 1);
});

test('one pass sends a few messages and stops at the first refusal', async (t) => {
  const db = testDatabase(t); const discord = channel(t);
  for (let n = 0; n < 8; n++) {
    const { issueId } = await fail(db, { error_code: `request_${'abcdefgh'[n]}` });
    await syncIssueDiscord(db, issueId, CONFIG, { now: NOW });
    await fail(db, { error_code: `request_${'abcdefgh'[n]}` }, NOW + 1000);
  }
  discord.asked.length = 0;
  assert.deepEqual(await syncStaleDiscord(db, CONFIG, NOW + 2000), { sent: 5, failed: 0 });
  discord.status = 429;
  assert.deepEqual(await syncStaleDiscord(db, CONFIG, NOW + 3000), { sent: 0, failed: 1 });
  assert.equal(discord.asked.length, 6);
  discord.status = null;
  assert.deepEqual(await syncStaleDiscord(db, CONFIG, NOW + 4000), { sent: 3, failed: 0 });
});

test('an ignored problem says so once and is left alone; nothing a report contains is posted', async (t) => {
  const db = testDatabase(t); const discord = channel(t);
  const { issueId } = await fail(db, { error_message: '@everyone Bearer secret-token person@example.com', stack_trace: 'at x (ext://content/main.js:1:2)' });
  await syncIssueDiscord(db, issueId, CONFIG, { now: NOW });
  assert.doesNotMatch(JSON.stringify([...discord.messages.values()]), /everyone|secret|example\.com|main\.js/);
  db.sqlite.prepare("UPDATE issues SET status='ignored' WHERE id=?").run(issueId);
  await syncIssueDiscord(db, issueId, CONFIG, { now: NOW, force: true });
  assert.match(only(discord).description, /αγνοείται/);
  await fail(db, {}, NOW + 1000);
  assert.deepEqual(await syncStaleDiscord(db, CONFIG, NOW + 2000), { sent: 0, failed: 0 });
});
