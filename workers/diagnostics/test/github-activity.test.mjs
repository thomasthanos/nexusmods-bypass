import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listGithubActivity, notifyGithubActivity, syncGithubActivity } from '../src/services/github-activity.ts';
import { saveNotificationSettings } from '../src/services/notification-settings.ts';
import { testDatabase } from './helpers/d1.mjs';
import { decryptPush, pushDevice } from './helpers/push.mjs';

const NOW = Date.UTC(2026, 11, 23, 12);
const MINUTE = 60_000;
const REPO = 'https://github.com/thomasthanos/nexusmods-bypass';
const iso = (at) => new Date(at).toISOString().replace('.000Z', 'Z');
const user = (login, type = 'User') => ({ login, type });
const issue = (number, at, extra = {}) => ({ id: 1000 + number, number, title: `Title ${number}`, body: `Body ${number}`, user: user('someone'), author_association: 'NONE',
  html_url: `${REPO}/issues/${number}`, created_at: iso(at), updated_at: iso(at), ...extra });
const comment = (id, number, at, extra = {}) => ({ id, body: `Reply ${id}`, user: user('someone'), author_association: 'NONE',
  html_url: `${REPO}/issues/${number}#issuecomment-${id}`, issue_url: `https://api.github.com/repos/thomasthanos/nexusmods-bypass/issues/${number}`, created_at: iso(at), updated_at: iso(at), ...extra });
const talk = (number, at, extra = {}) => ({ id: 3000 + number, number, title: `Talk ${number}`, body: 'Hello', user: user('someone'), author_association: 'NONE',
  html_url: `${REPO}/discussions/${number}`, created_at: iso(at), updated_at: iso(at), comments: 0, ...extra });
const answer = (id, number, at, extra = {}) => ({ id, body: `Answer ${id}`, user: user('someone'), author_association: 'NONE',
  html_url: `${REPO}/discussions/${number}#discussioncomment-${id}`, created_at: iso(at), updated_at: iso(at), ...extra });

function github(t, content = {}) {
  const state = { issues: [], comments: [], discussions: [], answers: {}, requests: [], status: 200, ...content };
  state.fetch = async (url, init) => {
    state.requests.push({ url, authorization: new Headers(init.headers).get('authorization') });
    if (state.status !== 200) return new Response('PRIVATE', { status: state.status });
    const path = new URL(url).pathname.replace('/repos/thomasthanos/nexusmods-bypass', '');
    if (path === '/issues') return Response.json(state.issues);
    if (path === '/issues/comments') return Response.json(state.comments);
    if (path === '/discussions') return Response.json(state.discussions);
    return Response.json(state.answers[/^\/discussions\/(\d+)\/comments$/.exec(path)[1]] ?? []);
  };
  return state;
}
async function started(t, content) {
  const db = testDatabase(t); const hub = github(t, content);
  assert.deepEqual(await syncGithubActivity(db, { fetch: hub.fetch, now: NOW }), { state: 'baseline', added: 0 });
  assert.equal(hub.requests.length, 0, 'the first look only marks where to start');
  return { db, hub, sync: (now, options = {}) => syncGithubActivity(db, { fetch: hub.fetch, now, ...options }) };
}
async function phone(t, db, status = () => 201) {
  const device = await pushDevice();
  db.sqlite.prepare('INSERT INTO push_subscriptions (endpoint,p256dh,auth,created_at,updated_at) VALUES (?,?,?,?,?)').run(device.target.endpoint, device.target.p256dh, device.target.auth, NOW, NOW);
  const shown = [];
  t.mock.method(globalThis, 'fetch', async (_url, init) => { const code = status(); if (code === 201) shown.push(await decryptPush(device, init.body)); return new Response(null, { status: code }); });
  return { shown, config: { dashboardOrigin: 'https://diagnostics.example.org', discordWebhookUrl: '', vapid: device.vapid } };
}

test('stores what other people wrote since the start: issues, pull requests, discussions and replies', async (t) => {
  const { db, hub, sync } = await started(t);
  const at = NOW + MINUTE;
  Object.assign(hub, {
    issues: [issue(65, at), issue(66, at, { pull_request: {}, html_url: `${REPO}/pull/66` }), issue(62, NOW - 50 * MINUTE, { updated_at: iso(at) }),
      issue(67, at, { author_association: 'OWNER', user: user('thomasthanos') }), issue(68, at, { user: user('dependabot[bot]', 'Bot') })],
    comments: [comment(1, 62, at), comment(2, 62, NOW - MINUTE), comment(3, 65, at + 1000, { user: user('helper[bot]') }),
      comment(4, 40, at, { html_url: 'https://evil.example/issues/40' })],
    discussions: [talk(63, NOW - 90 * MINUTE, { updated_at: iso(at), comments: 101 }), talk(64, NOW - 90 * MINUTE, { comments: 4 }), talk(69, at)],
    answers: { 63: [answer(8, 63, NOW - 80 * MINUTE), answer(9, 63, at)] }
  });
  assert.deepEqual(await sync(at + MINUTE), { state: 'synced', added: 5 });
  const { items, unread } = await listGithubActivity(db);
  assert.equal(unread, 5);
  assert.deepEqual(items.map(({ id, number, title }) => `${id} ${number} ${title}`).sort(), [
    'comment:1 62 Title 62', 'discussion:3069 69 Talk 69', 'discussion_comment:9 63 Talk 63', 'issue:1065 65 Title 65', 'pull:1066 66 Title 66'
  ], 'not the owner, not a bot, nothing from before the start, no other address');
  assert.ok(hub.requests.some(({ url }) => url.endsWith('/discussions/63/comments?per_page=100&page=2')), 'the newest replies are on the last page');
  assert.ok(!hub.requests.some(({ url }) => url.includes('/discussions/64/')), 'a quiet discussion is not read');
  assert.deepEqual(await sync(at + 2 * MINUTE), { state: 'synced', added: 0 }, 'and once each');
});

test('an answer by the owner means they have read that thread', async (t) => {
  const { db, hub, sync } = await started(t);
  hub.issues = [issue(65, NOW + MINUTE), issue(70, NOW + MINUTE)];
  await sync(NOW + 2 * MINUTE);
  hub.comments = [comment(5, 65, NOW + 3 * MINUTE, { author_association: 'OWNER' }), comment(6, 65, NOW + 4 * MINUTE)];
  await sync(NOW + 5 * MINUTE);
  const { items } = await listGithubActivity(db);
  assert.deepEqual(items.filter(({ is_new }) => is_new).map(({ id }) => id), ['comment:6', 'issue:1070']);
});

test('GitHub not answering loses nothing: the next look goes back to the last good one', async (t) => {
  const { db, hub, sync } = await started(t);
  hub.discussions = [talk(63, NOW - MINUTE, { updated_at: iso(NOW + MINUTE), comments: 1 })];
  hub.answers = { 63: [answer(9, 63, NOW + MINUTE)] };
  hub.status = 403;
  assert.deepEqual(await sync(NOW + 2 * MINUTE), { state: 'failed', added: 0 });
  hub.status = 200;
  assert.deepEqual(await sync(NOW + 17 * MINUTE), { state: 'synced', added: 1 });
  assert.equal((await listGithubActivity(db)).last_success_at, NOW + 17 * MINUTE);
  hub.issues = 'not a list';
  assert.equal((await sync(NOW + 32 * MINUTE)).state, 'failed');
});

test('two looks at once are one; a token is sent, and a refused one is dropped', async (t) => {
  const { hub, sync } = await started(t);
  const token = `github_pat_${'a'.repeat(30)}`;
  const states = await Promise.all([sync(NOW + MINUTE, { token }), sync(NOW + MINUTE, { token })]);
  assert.deepEqual(states.map(({ state }) => state).sort(), ['busy', 'synced']);
  assert.ok(hub.requests.every(({ authorization, url }) => authorization === `Bearer ${token}` && url.startsWith('https://api.github.com/repos/thomasthanos/nexusmods-bypass/')));
  const open = hub.fetch;
  hub.requests.length = 0;
  hub.fetch = undefined;
  const refusing = async (url, init) => new Headers(init.headers).has('authorization') ? new Response(null, { status: 401 }) : open(url, init);
  assert.equal((await sync(NOW + 20 * MINUTE, { token, fetch: refusing })).state, 'synced');
  assert.ok(hub.requests.every(({ authorization }) => authorization === null));
});

test('one notification per thread, in Greek, and none twice', async (t) => {
  const { db, hub, sync } = await started(t);
  const { shown, config } = await phone(t, db);
  const at = NOW + MINUTE;
  hub.issues = [issue(65, at), issue(62, NOW - MINUTE)];
  hub.comments = [comment(1, 62, at, { body: '> παλιό μήνυμα\n\n<!-- κρυφό -->Δουλεύει **τώρα** ![εικόνα](https://x.test/a.png) δες [εδώ](https://x.test/b)' }), comment(2, 65, at + 1000)];
  hub.discussions = [talk(63, NOW - MINUTE, { updated_at: iso(at + 1000), comments: 2 }), talk(71, at)];
  hub.answers = { 63: [answer(7, 63, at), answer(8, 63, at + 1000)] };
  await sync(at + MINUTE);
  await notifyGithubActivity(db, config, at + MINUTE);
  assert.deepEqual(shown.map(({ title, body }) => [title, body]).sort(), [
    ['2 απαντήσεις στο #63', 'someone: Answer 8'], ['Απάντηση στο #62', 'someone: Δουλεύει τώρα δες εδώ'],
    ['Νέα συζήτηση #71', 'someone: Talk 71'], ['Νέο issue #65', 'someone: Title 65']
  ]);
  const about62 = shown.find(({ tag }) => tag === 'github:62');
  assert.deepEqual(about62.data, { url: 'https://diagnostics.example.org/?github=62', issue_id: null, fingerprint: null, trigger: 'GITHUB_ACTIVITY', github_number: 62 });
  assert.equal(about62.badge_count, 6);
  assert.deepEqual(await notifyGithubActivity(db, config, at + 2 * MINUTE), []);
});

test('a phone that could not be reached is tried again; switched off, it is only in the app', async (t) => {
  const { db, hub, sync } = await started(t);
  let status = 503;
  const { shown, config } = await phone(t, db, () => status);
  hub.issues = [issue(65, NOW + MINUTE)];
  await sync(NOW + 2 * MINUTE);
  await notifyGithubActivity(db, config, NOW + 2 * MINUTE);
  assert.equal(shown.length, 0);
  status = 201;
  await notifyGithubActivity(db, config, NOW + 17 * MINUTE);
  assert.equal(shown.length, 1);
  await saveNotificationSettings(db, { github: false }, NOW);
  hub.issues.push(issue(66, NOW + 18 * MINUTE));
  await sync(NOW + 32 * MINUTE);
  await notifyGithubActivity(db, config, NOW + 32 * MINUTE);
  await saveNotificationSettings(db, { github: true }, NOW);
  await notifyGithubActivity(db, config, NOW + 47 * MINUTE);
  assert.equal(shown.length, 1, 'turning it on again does not send what was missed');
  assert.equal((await listGithubActivity(db)).unread, 2);
});
