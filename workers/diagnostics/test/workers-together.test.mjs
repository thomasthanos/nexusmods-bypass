import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createTestHarness } from 'wrangler';

// The relay and the dashboard in workerd, with their own wrangler.toml, joined as they are deployed: the other
// tests run each in Node, where a relay the runtime refuses to start still passes. Reports are made up, and what
// the Workers send outside ends in this process.
const root = new URL('../../..', import.meta.url);
const HOOK = 'https://discord.com/api/webhooks/123456789012345678/fixture-webhook-token-0123456789';
const PRIVATE = ['JaneDoe', 'jane.doe@example.com', 'sk_live_abcdef0123456789abcdef', '203.0.113.99', '0123456789abcdef0123456789abcdef'];
const DIRTY = `C:\\Users\\JaneDoe\\mods jane.doe@example.com api_key=${PRIVATE[2]} from 203.0.113.99 https://cf-files.nexus-cdn.com/1/a.7z?md5=${PRIVATE[4]}&expires=9`;

test('in workerd a report goes from the relay to the dashboard and to Discord, with nothing private in it', { timeout: 120_000 }, async (t) => {
  const sent = [];
  let discord = () => Response.json({ id: '1234567890' });
  const { fetch } = globalThis;
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).hostname === '127.0.0.1') return fetch(input, init);
    sent.push({ url: request.url, body: await request.text() });
    return request.url.startsWith('https://discord.com/') ? discord() : new Response(null, { status: 599 });
  });
  const keys = await webcrypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const server = createTestHarness({ root: fileURLToPath(root), workers: [
    { configPath: 'workers/relay/wrangler.toml', secrets: { DISCORD_WEBHOOK_URL: HOOK } },
    { configPath: 'workers/diagnostics/wrangler.toml', secrets: { DISCORD_WEBHOOK_URL: HOOK, CF_ACCESS_TEAM_DOMAIN: 'https://team.cloudflareaccess.com',
      CF_ACCESS_AUD: 'a'.repeat(64), RATE_LIMIT_HASH_SECRET: 'x'.repeat(48), VAPID_SUBJECT: 'mailto:test@example.com',
      VAPID_PUBLIC_KEY: Buffer.from(await webcrypto.subtle.exportKey('raw', keys.publicKey)).toString('base64url'),
      VAPID_PRIVATE_KEY: (await webcrypto.subtle.exportKey('jwk', keys.privateKey)).d } }
  ] });
  t.after(() => server.close());
  await server.listen();
  const relay = server.getWorker('nexusmods-bypass-relay');
  const dashboard = server.getWorker('nexusmods-diagnostics');
  const { DB } = await dashboard.getEnv();
  const schema = await readFile(new URL('workers/diagnostics/schema.sql', root), 'utf8');
  for (const statement of schema.replace(/^\s*--.*$/gm, '').match(/\s*CREATE TRIGGER[\s\S]*?\bEND;|[^;]+;/g)) await DB.prepare(statement.trim()).run();

  const { automaticComplete } = JSON.parse(await readFile(new URL('tests/fixtures/relay-reports.json', root), 'utf8'));
  const now = new Date().toISOString();
  const report = (n, error = {}, text = 'Reading') => ({ ...automaticComplete, reference: `E-${String(n).padStart(7, '0')}`, firstAt: now, lastAt: now, occurrences: 1,
    error: { ...automaticComplete.error, ...error }, diagnostics: { consent: 'extended-v1', logs: [{ at: now, level: 'error', page: 'mod', text }] } });
  const post = (body, ip = '203.0.113.7') => relay.fetch('https://relay.test/v1/report', { method: 'POST', body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', origin: `chrome-extension://${'a'.repeat(32)}`, 'cf-connecting-ip': ip } });

  // An older version of the extension cleans less than today's, so a report can still hold something private.
  assert.equal((await post(report(1, { message: DIRTY, context: 'saved to C:\\Users\\JaneDoe\\x' }, DIRTY))).status, 200);
  assert.equal(sent.length, 1, 'one message, from the dashboard, and none from the relay');
  const stored = JSON.stringify([(await DB.prepare('SELECT * FROM reports').all()).results, (await DB.prepare('SELECT * FROM issues').all()).results]);
  assert.match(stored, /request_failed|FILE_FAILED/);
  for (const secret of PRIVATE) assert.ok(!stored.includes(secret) && !sent[0].body.includes(secret), `${secret} is not kept or shown`);

  // Discord throttles: the extension is told how long to wait.
  discord = () => Response.json({ retry_after: 30 }, { status: 429 });
  const throttled = await post(report(2, { code: 'nexus_api_changed', causeCode: '' }));
  assert.deepEqual([throttled.status, throttled.headers.get('retry-after')], [429, '30']);
  discord = () => Response.json({ id: '1' });
  for (let n = 3; n <= 10; n += 1) assert.equal((await post(report(n))).status, 200);
  const limited = await post(report(11));
  assert.equal(limited.status, 429, 'the eleventh in an hour from one address waits');
  assert.ok(Number(limited.headers.get('retry-after')) > 0);

  // Without a sign-in the dashboard shows nothing, also when the keys to check one cannot be loaded.
  for (const path of ['/', '/api/admin/issues', '/sw.js']) assert.ok([401, 403, 503].includes((await dashboard.fetch(`https://dashboard.test${path}`)).status), path);
  assert.equal((await relay.fetch('https://relay.test/api/admin/issues')).status, 404, 'nor is it reached through the relay');
  assert.deepEqual(sent.filter(({ url }) => !url.startsWith('https://discord.com/') && !url.startsWith('https://team.cloudflareaccess.com/')), []);
});
