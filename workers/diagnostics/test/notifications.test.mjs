import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTestDatabase, testDatabase } from './helpers/d1.mjs';
import { decryptPush, pushDevice } from './helpers/push.mjs';
import { errorReportSchema } from '../src/schemas/ingest.ts';
import {
  reservePushNotification, completePushNotification, releasePushNotification,
  failureStep, sendIssueNotifications, sendTestNotification
} from '../src/services/notifications.ts';
import { saveNotificationSettings } from '../src/services/notification-settings.ts';
import { ENVIRONMENT_CATEGORIES } from '../src/services/ruleEngine.ts';

const NOW = Date.UTC(2026, 9, 21, 12);
const fingerprint = 'a'.repeat(64);
const rule = { category: 'NEXUS_NO_LINK', fault_origin: 'unknown', suggested_action: 'Look at the steps.', upstream_breaking_change: false, structural_category: null };
const uuid = (n) => `12345678-1234-4234-8234-${n.toString(16).padStart(12, '0')}`;

function database(t) {
  t.mock.method(Date, 'now', () => NOW);
  return testDatabase(t);
}

function issue(db, overrides = {}) {
  const values = {
    fingerprint, error_category: 'no_download_url', error_code: 'no_download_url', failure_stage: 'no_download_url', normalized_top_frame: 'fetchFile@content/main.js', destination: 'browser',
    category: rule.category, fault_origin: rule.fault_origin, suggested_action: rule.suggested_action,
    first_seen_at: NOW, last_seen_at: NOW, first_seen_version: '3.2.0', last_seen_version: '3.2.0', created_at: NOW, updated_at: NOW,
    ...overrides
  };
  const keys = Object.keys(values);
  return Number(db.sqlite.prepare(`INSERT INTO issues (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...Object.values(values)).lastInsertRowid);
}

function report(db, issueId, n = 1, overrides = {}, createdAt = NOW) {
  const value = errorReportSchema.parse({
    schema_version: 1, consent: 'diagnostics-v1', report_id: uuid(n), install_id: String((n % 3) + 1).repeat(64), occurred_at: new Date(NOW).toISOString(),
    version: '3.2.0', browser: 'chrome', browser_version: '144.0', os: 'windows', download_mode: 'auto', destination: 'browser', severity: 'error',
    error_category: 'no_download_url', error_code: 'no_download_url', failure_stage: 'no_download_url', error_name: 'ExtensionError', error_message: 'steps: page HTTP 200: HTML page; no link in it', ...overrides
  });
  db.sqlite.prepare(`INSERT INTO reports (id,issue_id,install_id,version,browser,browser_version,os,download_mode,destination,severity,error_category,error_code,failure_stage,error_name,error_message,category,fault_origin,suggested_action,occurred_at,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    value.report_id, issueId, value.install_id, value.version, value.browser, value.browser_version, value.os, value.download_mode, value.destination, value.severity,
    value.error_category, value.error_code, value.failure_stage, value.error_name, value.error_message, rule.category, rule.fault_origin, rule.suggested_action, NOW, createdAt
  );
  return value;
}

const claimInput = (issueId, overrides = {}) => ({ issueId, trigger: 'NEW_CRITICAL', dedupeKey: 'initial', now: NOW, cooldownMs: 1_800_000, leaseMs: 30_000, ...overrides });

test('atomic claims admit one concurrent event and block competing normal triggers', async (t) => {
  const db = database(t);
  const id = issue(db);
  const claims = await Promise.all(Array.from({ length: 8 }, () => reservePushNotification(db, claimInput(id))));
  assert.equal(claims.filter(Boolean).length, 1);
  assert.equal(await reservePushNotification(db, claimInput(id, { trigger: 'SPIKE_DETECTED', dedupeKey: 'spike' })), null);
});

test('ignored and muted issues cannot reserve push delivery', async (t) => {
  const db = database(t);
  const id = issue(db, { muted: 1 });
  assert.equal(await reservePushNotification(db, claimInput(id)), null);
  db.sqlite.prepare("UPDATE issues SET muted=0,status='ignored' WHERE id=?").run(id);
  assert.equal(await reservePushNotification(db, claimInput(id)), null);
});

test('successful delivery records cooldown and delivered event identity only once', async (t) => {
  const db = database(t);
  const id = issue(db);
  const claim = await reservePushNotification(db, claimInput(id));
  assert.equal(await completePushNotification(db, claim, NOW + 1), true);
  assert.equal(db.sqlite.prepare('SELECT last_pushed_at FROM issues WHERE id=?').get(id).last_pushed_at, NOW + 1);
  assert.equal(await completePushNotification(db, claim, NOW + 2), false);
  assert.equal(await reservePushNotification(db, claimInput(id, { now: NOW + 2000, trigger: 'SPIKE_DETECTED', dedupeKey: 'later' })), null);
  assert.equal(await reservePushNotification(db, claimInput(id, { now: NOW + 1_800_002, trigger: 'NEW_CRITICAL' })), null);
});

test('failed delivery releases the lease without starting cooldown', async (t) => {
  const db = database(t);
  const id = issue(db);
  const claim = await reservePushNotification(db, claimInput(id));
  assert.equal(await releasePushNotification(db, claim), true);
  assert.equal(db.sqlite.prepare('SELECT last_pushed_at FROM issues WHERE id=?').get(id).last_pushed_at, null);
  assert.ok(await reservePushNotification(db, claimInput(id, { now: NOW + 1 })));
});

test('expired lease owners cannot complete or release a new owner reservation', async (t) => {
  const db = database(t);
  const id = issue(db);
  const old = await reservePushNotification(db, claimInput(id));
  const current = await reservePushNotification(db, claimInput(id, { now: NOW + 30_001 }));
  assert.notEqual(old.lease_token, current.lease_token);
  assert.equal(await completePushNotification(db, old, NOW + 30_002), false);
  assert.equal(await releasePushNotification(db, old), false);
  assert.equal(await completePushNotification(db, current, NOW + 30_003), true);
});

test('regression transitions bypass cooldown once but require a regressed issue', async (t) => {
  const db = database(t);
  const id = issue(db, { last_pushed_at: NOW, status: 'fixed', fixed_in_version: '3.2.0' });
  const input = claimInput(id, { trigger: 'REGRESSION', dedupeKey: uuid(9), now: NOW + 1 });
  assert.equal(await reservePushNotification(db, input), null);
  db.sqlite.prepare("UPDATE issues SET status='regressed' WHERE id=?").run(id);
  const claim = await reservePushNotification(db, input);
  assert.ok(claim);
  await completePushNotification(db, claim, NOW + 2);
  assert.equal(await reservePushNotification(db, { ...input, now: NOW + 3 }), null);
});

async function configuration(db) {
  const vapidPair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const vapidPublic = await crypto.subtle.exportKey('raw', vapidPair.publicKey);
  const vapidPrivate = await crypto.subtle.exportKey('jwk', vapidPair.privateKey);
  const clientPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const clientPublic = await crypto.subtle.exportKey('raw', clientPair.publicKey);
  db.sqlite.prepare('INSERT INTO push_subscriptions (endpoint,p256dh,auth,created_at,updated_at) VALUES (?,?,?,?,?)').run(
    'https://web.push.apple.com/test-subscription', Buffer.from(clientPublic).toString('base64url'), Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url'), NOW, NOW
  );
  return { dashboardOrigin: 'https://diagnostics.example.org', discordWebhookUrl: 'https://discord.com/api/webhooks/123456789012345678/test-token-abcdefghijklmnopqrstuvwxyz', vapid: { publicKey: Buffer.from(vapidPublic).toString('base64url'), privateKey: vapidPrivate.d, subject: 'mailto:owner@example.org' } };
}

test('a new problem sends an encrypted push after persistence, and nothing to Discord', async (t) => {
  const db = database(t);
  const id = issue(db);
  const value = report(db, id);
  const config = await configuration(db);
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => { requests.push(new Request(url, init)); return new Response(null, { status: 201 }); });
  const result = await sendIssueNotifications(db, { issueId: id, report: value, rule, isNewIssue: true, now: NOW }, config);
  assert.equal(result.state, 'delivered');
  assert.equal(result.trigger, 'NEW_CRITICAL');
  assert.equal(result.delivered, 1);
  assert.deepEqual(requests.map((request) => new URL(request.url).hostname), ['web.push.apple.com']);
  assert.equal(db.sqlite.prepare('SELECT last_pushed_at FROM issues WHERE id=?').get(id).last_pushed_at, NOW);
});

test('out-of-order receipt timestamps cannot hide the third-install upstream alert', async (t) => {
  const db = database(t);
  const id = issue(db);
  const structural = { ...rule, category: 'DOM_SELECTOR_MISSING', structural_category: 'DOM_SELECTOR_MISSING' };
  const fields = { severity: 'warning', error_category: 'DOM_SELECTOR_MISSING', error_code: 'SELECTOR_NOT_FOUND', error_message: 'Missing collection host' };
  const config = await configuration(db);
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 201 }));
  report(db, id, 1, fields, NOW);
  const newer = report(db, id, 3, fields, NOW + 2);
  const initial = await sendIssueNotifications(db, { issueId: id, report: newer, rule: structural, isNewIssue: false, now: NOW + 2 }, config);
  assert.equal(initial.state, 'suppressed');
  const delayed = report(db, id, 2, fields, NOW + 1);
  const result = await sendIssueNotifications(db, { issueId: id, report: delayed, rule: structural, isNewIssue: false, now: NOW + 1 }, config);
  assert.equal(result.trigger, 'UPSTREAM_CHANGE');
  assert.equal(result.state, 'delivered');
  assert.equal(db.sqlite.prepare('SELECT last_pushed_at FROM issues WHERE id=?').get(id).last_pushed_at, NOW + 2);
});

test('spikes require ten recent server receipts across three distinct installations', async (t) => {
  const db = database(t);
  const id = issue(db);
  let value;
  for (let i = 1; i <= 10; i++) value = report(db, id, i);
  const config = await configuration(db);
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 201 }));
  const result = await sendIssueNotifications(db, { issueId: id, report: value, rule, isNewIssue: false, now: NOW }, config);
  assert.equal(result.trigger, 'SPIKE_DETECTED');
  assert.equal(result.state, 'delivered');
});

test('old receipts and repeated installations cannot manufacture a spike', async (t) => {
  const db = database(t);
  const id = issue(db);
  let value;
  for (let i = 1; i <= 12; i++) value = report(db, id, i, { install_id: '1'.repeat(64) }, i <= 5 ? NOW - 900_001 : NOW);
  const config = await configuration(db);
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 201 }));
  const result = await sendIssueNotifications(db, { issueId: id, report: value, rule, isNewIssue: false, now: NOW }, config);
  assert.equal(result.trigger, 'STILL_FAILING', 'one person failing often is not many people');
});

test('regression sends high priority only for a newer release and an explicit transition identity', async (t) => {
  const db = database(t);
  const id = issue(db, { status: 'regressed', fixed_in_version: '3.2.0', last_pushed_at: NOW });
  const value = report(db, id, 1, { version: '3.2.1' });
  const config = await configuration(db);
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => { requests.push(new Request(url, init)); return new Response(null, { status: 201 }); });
  const result = await sendIssueNotifications(db, { issueId: id, report: value, rule, isNewIssue: false, regressionEventId: value.report_id, now: NOW + 1 }, config);
  assert.equal(result.trigger, 'REGRESSION');
  assert.equal(requests.find((request) => new URL(request.url).hostname === 'web.push.apple.com').headers.get('urgency'), 'high');
});

test('provider expiry deletes only the rejected subscription and leaves push cooldown untouched', async (t) => {
  const db = database(t);
  const id = issue(db);
  const value = report(db, id);
  const config = await configuration(db);
  t.mock.method(globalThis, 'fetch', async (url) => new Response(null, { status: new URL(url).hostname === 'web.push.apple.com' ? 410 : 201 }));
  const result = await sendIssueNotifications(db, { issueId: id, report: value, rule, isNewIssue: true, now: NOW }, config);
  assert.equal(result.expired, 1);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n, 0);
  assert.equal(db.sqlite.prepare('SELECT last_pushed_at FROM issues WHERE id=?').get(id).last_pushed_at, null);
});

test('test notifications reach subscriptions without creating issues, claims, or Discord messages', async (t) => {
  const db = database(t);
  const config = await configuration(db);
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url) => { urls.push(String(url)); return new Response(null, { status: 201 }); });
  const result = await sendTestNotification(db, config, NOW);
  assert.equal(result.delivered, 1);
  assert.equal(urls.length, 1);
  assert.match(urls[0], /^https:\/\/web\.push\.apple\.com\//);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM issues').get().n, 0);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM notification_claims').get().n, 0);
});

test('all failed push requests release the event', async (t) => {
  const db = database(t);
  const id = issue(db);
  const value = report(db, id);
  const config = await configuration(db);
  t.mock.method(globalThis, 'fetch', async (url) => new Response(null, { status: new URL(url).hostname === 'web.push.apple.com' ? 503 : 201, headers: { 'Retry-After': '10' } }));
  const result = await sendIssueNotifications(db, { issueId: id, report: value, rule, isNewIssue: true, now: NOW }, config);
  assert.equal(result.state, 'failed');
  assert.equal(result.retryable, true);
  assert.equal(db.sqlite.prepare('SELECT last_pushed_at FROM issues WHERE id=?').get(id).last_pushed_at, null);
  assert.equal(db.sqlite.prepare('SELECT lease_token FROM notification_claims WHERE issue_id=?').get(id).lease_token, null);
});

test('structural canaries require three current installations and obey issue muting', async (t) => {
  const db = database(t);
  const id = issue(db);
  let value;
  for (let i = 1; i <= 3; i++) value = report(db, id, i);
  const config = await configuration(db);
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 201 }));
  const structural = { ...rule, category: 'UPSTREAM_BREAKING_CHANGE', fault_origin: 'upstream_site', structural_category: 'DOM_SELECTOR_MISSING', upstream_breaking_change: true };
  const result = await sendIssueNotifications(db, { issueId: id, report: value, rule: structural, isNewIssue: false, now: NOW }, config);
  assert.equal(result.trigger, 'UPSTREAM_CHANGE');
  assert.equal(result.delivered, 1);
  db.sqlite.prepare('UPDATE issues SET muted=1 WHERE id=?').run(id);
  const muted = await sendIssueNotifications(db, { issueId: id, report: value, rule: structural, isNewIssue: false, now: NOW }, config);
  assert.equal(muted.state, 'suppressed');
});

test('nine reports or only two distinct installations remain below the spike threshold', async (t) => {
  for (const [count, distinct] of [[9, 3], [10, 2]]) {
    const db = createTestDatabase();
    try {
      const id = issue(db);
      let value;
      for (let i = 1; i <= count; i++) value = report(db, id, i, { install_id: String((i % distinct) + 1).repeat(64) });
      const config = await configuration(db);
      t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 201 }));
      const result = await sendIssueNotifications(db, { issueId: id, report: value, rule, isNewIssue: false, now: NOW }, config);
      assert.equal(result.trigger, 'STILL_FAILING');
    } finally { db.close(); }
  }
});

test('subscription cleanup errors cannot orphan in-flight sends or discard partial-delivery cooldown', async (t) => {
  const db = database(t);
  const id = issue(db);
  const value = report(db, id);
  const config = await configuration(db);
  db.sqlite.exec("INSERT INTO push_subscriptions (endpoint,p256dh,auth,created_at,updated_at) SELECT endpoint || '-other',p256dh,auth,created_at,updated_at FROM push_subscriptions");
  const originalPrepare = db.prepare.bind(db);
  t.mock.method(db, 'prepare', (sql) => {
    if (sql.startsWith('DELETE FROM push_subscriptions')) throw new Error('Cleanup temporarily unavailable');
    return originalPrepare(sql);
  });
  let accepted = false;
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (new URL(url).hostname === 'discord.com') return new Response(null, { status: 201 });
    if (String(url).endsWith('-other')) {
      await new Promise((resolve) => setImmediate(resolve));
      accepted = true;
      return new Response(null, { status: 201 });
    }
    return new Response(null, { status: 410 });
  });
  const result = await sendIssueNotifications(db, { issueId: id, report: value, rule, isNewIssue: true, now: NOW }, config);
  assert.equal(accepted, true);
  assert.equal(result.state, 'partial');
  assert.equal(result.delivered, 1);
  assert.equal(result.expired, 1);
  assert.equal(db.sqlite.prepare('SELECT last_pushed_at FROM issues WHERE id=?').get(id).last_pushed_at, NOW);
  assert.equal(db.sqlite.prepare('SELECT delivered_at FROM notification_claims WHERE issue_id=?').get(id).delivered_at, NOW);
});

test('accepted pushes keep their lease when completion fails instead of allowing immediate duplicate delivery', async (t) => {
  const db = database(t);
  const id = issue(db);
  const value = report(db, id);
  const config = await configuration(db);
  t.mock.method(db, 'batch', async () => { throw new Error('Completion temporarily unavailable'); });
  let pushes = 0;
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (new URL(url).hostname === 'web.push.apple.com') pushes++;
    return new Response(null, { status: 201 });
  });
  await assert.rejects(sendIssueNotifications(db, { issueId: id, report: value, rule, isNewIssue: true, now: NOW }, config), /Completion temporarily unavailable/);
  assert.equal(pushes, 1);
  const claim = db.sqlite.prepare('SELECT lease_token,lease_expires_at,delivered_at FROM notification_claims WHERE issue_id=?').get(id);
  assert.ok(claim.lease_token, 'an accepted notification keeps its lease until completion can be retried safely');
  assert.equal(claim.lease_expires_at, NOW + 30_000);
  assert.equal(claim.delivered_at, null);
  const second = await sendIssueNotifications(db, { issueId: id, report: value, rule, isNewIssue: true, now: NOW + 1 }, config);
  assert.equal(second.state, 'already_claimed');
  assert.equal(pushes, 1);
  assert.ok(await reservePushNotification(db, claimInput(id, { now: NOW + 30_001 })), 'expired reservations remain recoverable');
});

// What the phone shows, for each kind of notification.
async function phone(t, db) {
  const device = await pushDevice();
  db.sqlite.prepare('INSERT INTO push_subscriptions (endpoint,p256dh,auth,created_at,updated_at) VALUES (?,?,?,?,?)')
    .run(device.target.endpoint, device.target.p256dh, device.target.auth, NOW, NOW);
  const shown = [];
  t.mock.method(globalThis, 'fetch', async (_url, init) => { shown.push({ ...await decryptPush(device, init.body), topic: new Headers(init.headers).get('topic') }); return new Response(null, { status: 201 }); });
  const config = { dashboardOrigin: 'https://diagnostics.example.org', discordWebhookUrl: '', vapid: device.vapid, cooldownMs: 1000 };
  let at = NOW;
  const send = (input) => sendIssueNotifications(db, { rule, isNewIssue: false, now: at += 60_000, ...input }, config);
  return { shown, send, config };
}

test('each notification says in plain Greek what happened', async (t) => {
  const db = database(t);
  const { shown, send } = await phone(t, db);
  const id = issue(db);
  await send({ issueId: id, report: report(db, id, 1, { version: '4.1.7', browser: 'firefox' }), isNewIssue: true });
  assert.deepEqual([shown[0].title, shown[0].body], ['Νέο πρόβλημα στο extension', 'Το Nexus δεν έδωσε link για κατέβασμα (4.1.7, Firefox)']);
  assert.equal(shown[0].data.url, `https://diagnostics.example.org/?issue=${id}`);

  // The same problem going on: the same notification, with how many times it has failed.
  for (let n = 2; n <= 4; n++) await send({ issueId: id, report: report(db, id, n) });
  assert.equal(shown.length, 1, 'quiet until the fifth');
  await send({ issueId: id, report: report(db, id, 5) });
  assert.deepEqual([shown[1].title, shown[1].body], ['Απέτυχε 5 φορές', 'Το Nexus δεν έδωσε link για κατέβασμα · 3 χρήστες']);
  assert.equal(shown[1].tag, shown[0].tag, 'it takes the place of the first');
  assert.equal(shown[1].topic, shown[0].topic, 'also where the first has not been delivered yet');
  await send({ issueId: id, report: report(db, id, 6) });
  assert.equal(shown.length, 2, 'one per step');
  // A report that stands for many failures passes several steps at once, and says the real number.
  const many = report(db, id, 7);
  db.sqlite.prepare('INSERT INTO report_repeats (report_id,issue_id,extra,created_at) VALUES (?,?,?,?)').run(many.report_id, id, 60, NOW);
  await send({ issueId: id, report: many });
  assert.equal(shown[2].title, 'Απέτυχε 67 φορές');
  await send({ issueId: id, report: report(db, id, 8) });
  assert.equal(shown.length, 3, 'the steps it jumped over are not sent afterwards');

  const back = issue(db, { fingerprint: 'b'.repeat(64), status: 'regressed', fixed_in_version: '4.1.6' });
  const returned = report(db, back, 20, { version: '4.1.7' });
  await send({ issueId: back, report: returned, regressionEventId: returned.report_id });
  assert.deepEqual([shown[3].title, shown[3].body], ['Ξαναβγήκε πρόβλημα που είχε φτιαχτεί', 'Το Nexus δεν έδωσε link για κατέβασμα · είχε λυθεί στην 4.1.6']);

  const changed = issue(db, { fingerprint: 'c'.repeat(64) });
  const structural = { ...rule, category: 'UPSTREAM_BREAKING_CHANGE', fault_origin: 'upstream_site', structural_category: 'DOM_SELECTOR_MISSING' };
  let last; for (let n = 30; n < 33; n++) last = report(db, changed, n, {}, NOW + 6 * 60_000);
  await send({ issueId: changed, report: last, rule: structural });
  assert.deepEqual([shown[4].title, shown[4].body], ['Μάλλον άλλαξε η σελίδα του Nexus', '3 χρήστες σε 15 λεπτά']);

  const spike = issue(db, { fingerprint: 'd'.repeat(64) });
  for (let n = 40; n < 52; n++) last = report(db, spike, n, {}, NOW + 6 * 60_000);
  await send({ issueId: spike, report: last });
  assert.deepEqual([shown[5].title, shown[5].body], ['Χτυπάει πολλούς χρήστες', 'Το Nexus δεν έδωσε link για κατέβασμα · 3 χρήστες σε 15 λεπτά']);
  assert.ok(shown.every(({ title, body }) => !/[a-z]+_[a-z]|HTTP|undefined|null/.test(title + body)), 'no codes');
});

test('what no release can fix, a test report, or a switched-off kind never rings', async (t) => {
  const db = database(t);
  const { shown, send } = await phone(t, db);
  const id = issue(db);
  for (const category of ENVIRONMENT_CATEGORIES) {
    assert.equal((await send({ issueId: id, report: report(db, id, 100 + ENVIRONMENT_CATEGORIES.indexOf(category)), rule: { ...rule, category }, isNewIssue: true })).state, 'suppressed', category);
  }
  await send({ issueId: id, report: report(db, id, 200, { error_code: 'PIPELINE_TEST' }), isNewIssue: true });
  await saveNotificationSettings(db, { problems: false }, NOW);
  await send({ issueId: id, report: report(db, id, 201), isNewIssue: true });
  assert.equal(shown.length, 0);
  await saveNotificationSettings(db, { problems: true }, NOW);
  await send({ issueId: id, report: report(db, id, 202), isNewIssue: true });
  assert.equal(shown.length, 1, 'and it does once it is back on');
});

test('a problem that goes on says so at 5, 10, 25, 50, 100, 250… failures', () => {
  assert.deepEqual([1, 4, 5, 9, 10, 24, 25, 49, 50, 99, 100, 249, 250, 999, 1000, 26_000].map(failureStep),
    [null, null, 5, 5, 10, 10, 25, 25, 50, 50, 100, 100, 250, 500, 1000, 25_000]);
});
