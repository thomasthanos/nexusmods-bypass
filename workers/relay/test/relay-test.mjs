// Offline tests for relay/worker.js: validation, size limit, rate limit, Discord formatting.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker, { automaticMessage, dashboardReport, validateReport, discordMessage, fingerprintOf, incidentLogger } from '../worker.js';
import { LIMIT_PER_HOUR, GLOBAL_LIMIT_PER_HOUR, DEDUPE_WINDOW_MS, NETWORK_WINDOW_MS } from '../limits.js';
import { reports, schemaErrors } from '../../../tests/unit/helpers/report-contract.mjs';

// The shared contract reports (tests/fixtures/relay-reports.json): the relay accepts each one, and its
// dashboard copy of an automatic one is a report the diagnostics Worker's schema accepts.
for (const [name, report] of Object.entries(reports)) {
  assert.equal(validateReport(structuredClone(report)), '', `${name} is accepted`);
  if (report.kind === 'auto') {
    assert.deepEqual(schemaErrors('relayedReport', await dashboardReport(report)), [], `${name}: its dashboard copy fits`);
  }
}
const auto = reports.automatic;
const detailed = reports.automaticComplete;
assert.equal(validateReport({ ...detailed, occurrences: -1 }), 'bad occurrences');
assert.equal(validateReport({ ...detailed, reference: '@everyone' }), 'bad reference');
assert.equal(validateReport({ ...detailed, error: { ...detailed.error, frame: 'https://private.example/user' } }), 'bad error frame');
// A frame names its function when the stack does ("function@script:line:column"), so the dashboard can tell
// two faults in one script apart. Only a plain identifier is accepted before the @.
assert.equal(validateReport({ ...detailed, error: { ...detailed.error, frame: 'readRevisionMods@content/ndc.js:42:5' } }), '');
assert.equal(validateReport({ ...detailed, error: { ...detailed.error, frame: '$_init9@background.js:1:2' } }), '');
for (const frame of ['<script>@content/ndc.js:1:2', 'a b@content/ndc.js:1:2', '@content/ndc.js:1:2', 'x@https://private.example/a.js:1:2']) {
  assert.equal(validateReport({ ...detailed, error: { ...detailed.error, frame } }), 'bad error frame', `${frame} is refused`);
}
assert.equal((await dashboardReport({ ...detailed, error: { ...detailed.error, frame: 'readRevisionMods@content/ndc.js:42:5' } })).stack_trace,
  'readRevisionMods@ext://content/ndc.js:42:5', 'the dashboard copy is a stack line its parser reads');
assert.equal((await dashboardReport({ ...detailed, error: { ...detailed.error, frame: 'content/ndc.js:42:5' } })).stack_trace,
  'ext://content/ndc.js:42:5', 'a frame without a function keeps its old form');
assert.equal(validateReport({ ...detailed, error: { ...detailed.error, status: '503' } }), 'bad error status');
assert.equal(validateReport({ ...detailed, error: { ...detailed.error, causeCode: '<@123>' } }), 'bad cause code');
assert.equal(validateReport({ ...detailed, firstAt: 'yesterday' }), 'bad timestamp');
assert.equal(fingerprintOf(detailed), fingerprintOf({ ...detailed, error: { ...detailed.error, context: 'another file' } }), 'stable references dedupe across different files');
let seq = 0;
// Each call gets its own fingerprint so the dedupe window does not collapse them.
const fresh = () => ({ ...auto, error: { ...auto.error, context: `x${seq++}` } });
assert.equal(validateReport({ ...auto, schema: 2 }), 'unsupported schema');
assert.equal(validateReport({ ...auto, version: 'x' }), 'bad version');
assert.equal(validateReport({ ...auto, error: {} }), 'bad error');
assert.equal(validateReport({ schema: 1, kind: 'manual', version: '2.9.0', note: 'n'.repeat(2001) }), 'bad note');
assert.equal(validateReport({ schema: 1, kind: 'manual', version: '2.9.0', logs: 'nope' }), 'bad logs');
assert.equal(validateReport([]), 'not an object');

// An automatic report is said in the dashboard's own plain words: what failed, how often, who is at fault.
// No code, no report text, no file, no ping.
{
  const at = Date.parse('2026-10-14T12:00:00.000Z');
  const message = await automaticMessage({ ...auto, version: '4.1.7', browser: 'Firefox 162', occurrences: 12, lastAt: '2026-10-14T11:59:00.000Z',
    error: { code: 'no_nmm_link', context: '@everyone <@123>', message: 'Unique technical cause' } }, at);
  assert.deepEqual(message, { username: 'NexusMods Bypass', allowed_mentions: { parse: [] }, embeds: [{
    title: 'Το Nexus δεν έδωσε link για Vortex', color: 0xecd39b,
    description: `**Απέτυχε 12 φορές** · τελευταία <t:${Date.parse('2026-10-14T11:59:00.000Z') / 1000}:R>\nΘέλει έλεγχο · 4.1.7 · Firefox` }] });
  const later = await automaticMessage({ ...auto, lastAt: '2030-01-01T00:00:00.000Z' }, at);
  assert.match(later.embeds[0].description, new RegExp(`<t:${at / 1000}:R>`), 'a wrong clock does not put it in the future');
}
const ownerId = '706932839907852389';
{
  const manual = { schema: 1, kind: 'manual', version: '3.1.1', summary: 'A bug', mentionUserId: '123456789012345678', note: '@everyone <@123456789012345678>' };
  const alert = discordMessage(manual, 'owner', ownerId);
  assert.equal(alert.content, `<@${ownerId}>`, 'only the configured owner is mentioned');
  assert.deepEqual(alert.allowed_mentions, { parse: [], users: [ownerId] });
  assert.equal(alert.embeds[0].color, 0xed4245);
  assert.match(alert.embeds[0].title, /^Bug report · /);
  assert.ok(!JSON.stringify(alert).includes('@everyone'), 'user text cannot ping');
  assert.match(alert.embeds[0].footer.text, /^id owner$/);
  for (const invalidId of ['@everyone', '706932839907852389 <@123>', 42, '']) {
    const invalid = discordMessage(manual, 'invalid', invalidId);
    assert.equal(invalid.content, undefined, 'invalid configuration cannot create a mention');
    assert.deepEqual(invalid.allowed_mentions, { parse: [] });
  }
}

const sent = [];
globalThis.fetch = async (url, init) => {
  // An automatic report is a plain message; a user's own arrives with its file.
  sent.push(typeof init.body === 'string' ? { url, body: JSON.parse(init.body), attachment: null }
    : { url, body: JSON.parse(init.body.get('payload_json')), attachment: init.body.get('files[0]') });
  return new Response(null, { status: 204 });
};
// Incident lines go to this list instead of the console, so failures below can be asserted on.
const incidents = [];
const env = { DISCORD_WEBHOOK_URL: 'https://discord.invalid/webhook', REPORT_MENTION_USER_ID: ownerId, RELAY_EXTENSION_VERSION: '3.1.5', INCIDENT_LOG: (line) => incidents.push(JSON.parse(line)) };
const post = (body, ip = '1.1.1.1', extra = {}) => worker.fetch(new Request('https://relay.test/v1/report', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip, origin: 'chrome-extension://abc', ...extra },
  body: typeof body === 'string' ? body : JSON.stringify(body)
}), env, { waitUntil() {} });

let res = await post(auto);
assert.equal(res.status, 200);
const out = await res.json();
assert.ok(out.ok && out.id);
assert.equal(res.headers.get('access-control-allow-origin'), 'chrome-extension://abc');
assert.equal(sent.length, 1, 'forwarded to Discord once');
assert.equal(new URL(sent[0].url).searchParams.get('wait'), 'true', 'the relay waits for Discord to confirm saving the report');
assert.equal(sent[0].attachment, null, 'no file and no stack trace');
assert.equal(sent[0].body.embeds.length, 1);
assert.equal(sent[0].body.content, undefined, 'an automatic report pings nobody');
const manual = reports.manual;
assert.equal(validateReport({ ...manual, category: 'unknown' }), 'bad category');
assert.equal(validateReport({ ...manual, summary: 'x'.repeat(161) }), 'bad summary');
assert.equal(validateReport({ ...manual, steps: 'x'.repeat(1001) }), 'bad steps');
assert.equal(validateReport({ ...manual, expected: 'x'.repeat(1001) }), 'bad expected result');
await post(manual, '8.8.8.8');
assert.deepEqual(JSON.parse(await sent[1].attachment.text()), manual, 'steps, expected result and logs all reach Discord');
assert.match(sent[1].attachment.name, /^nexusmods-report-[a-z0-9-]+\.json$/);
assert.equal(sent[1].body.embeds[0].title, `Bug report · ${manual.summary}`);
assert.equal(sent[1].body.content, `<@${ownerId}>`, 'a user\'s own report pings the configured owner');

// Extra diagnostics are opt-in and bounded. The e-mail copy carries only the fields of the contract.
const extended = { ...fresh(), diagnostics: detailed.diagnostics, settings: { shouldNotLeave: 'PRIVATE' }, contact: 'private@example.com' };
assert.equal(validateReport(extended), '');
assert.equal(validateReport({ ...extended, diagnostics: { ...extended.diagnostics, consent: false } }), 'bad diagnostics consent');
assert.equal(validateReport({ ...extended, diagnostics: { ...extended.diagnostics, logs: Array(21).fill(extended.diagnostics.logs[0]) } }), 'bad diagnostics logs');
assert.equal(validateReport({ ...extended, diagnostics: { ...extended.diagnostics, file: { expectedId: 'key=SECRET' } } }), 'bad diagnostics file');
{
  const mails = [];
  const waits = [];
  const deliver = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith('https://api.resend.com/')) return deliver(url, init);
    mails.push(JSON.parse(JSON.parse(init.body).text));
    return new Response('{}');
  };
  await worker.fetch(new Request('https://relay.test/v1/report', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '8.8.8.7' }, body: JSON.stringify(extended) }),
    { ...env, RESEND_API_KEY: 're_test_key_123', REPORT_EMAIL_TO: 'owner@example.com', REPORT_EMAIL_FROM: 'relay@example.com' }, { waitUntil: (task) => waits.push(task) });
  await Promise.all(waits);
  globalThis.fetch = deliver;
  assert.equal(mails[0].diagnostics.file.receivedId, '819330');
  assert.equal(mails[0].diagnostics.logs.length, 1);
  assert.doesNotMatch(JSON.stringify(mails), /PRIVATE|private@example/);
  assert.doesNotMatch(JSON.stringify(sent.at(-1).body), /819330|PRIVATE|private@example/, 'nothing of it is in Discord');
}

assert.equal((await post('{bad', '2.2.2.2')).status, 400);
assert.equal((await post({ ...auto, schema: 9 }, '2.2.2.3')).status, 422);
assert.equal((await post('x'.repeat(70 * 1024), '2.2.2.4')).status, 413, 'oversized body refused');
assert.equal((await worker.fetch(new Request('https://relay.test/v1/report'), env)).status, 405);
assert.equal((await worker.fetch(new Request('https://relay.test/other'), env)).status, 404);

for (let i = 1; i < LIMIT_PER_HOUR; i += 1) await post(fresh(), '9.9.9.9');
assert.equal((await post(fresh(), '9.9.9.9')).status, 200, `request ${LIMIT_PER_HOUR} still allowed`);
res = await post(fresh(), '9.9.9.9');
assert.equal(res.status, 429, 'the next one is rate limited');

// KV-backed limiter.
const kv = new Map();
const kvEnv = { ...env, RATE_LIMIT: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, v); } } };
for (let i = 0; i < LIMIT_PER_HOUR; i += 1) {
  const r = await worker.fetch(new Request('https://relay.test/v1/report', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '7.7.7.7' }, body: JSON.stringify(fresh()) }), kvEnv, {});
  assert.equal(r.status, 200);
}
const limited = await worker.fetch(new Request('https://relay.test/v1/report', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '7.7.7.7' }, body: JSON.stringify(fresh()) }), kvEnv, {});
assert.equal(limited.status, 429, 'KV limiter enforces the same limit');

assert.equal((await worker.fetch(new Request('https://relay.test/v1/report', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '5.5.5.5' }, body: JSON.stringify(auto) }), {}, {})).status, 503, 'unconfigured relay says so');

// Preflight from both browsers' extension origins.
for (const origin of ['chrome-extension://abcdef', 'moz-extension://1234-5678']) {
  const pre = await worker.fetch(new Request('https://relay.test/v1/report', { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' } }), env);
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), origin, `${origin} preflight allowed`);
  assert.match(pre.headers.get('access-control-allow-headers'), /content-type/);
}
const evil = await worker.fetch(new Request('https://relay.test/v1/report', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }), env);
assert.equal(evil.headers.get('access-control-allow-origin'), null, 'web origins are not allowed');
// Health.
const health = await worker.fetch(new Request('https://relay.test/v1/health', { headers: { origin: 'moz-extension://x' } }), env);
assert.deepEqual({ ...(await health.json()), maxBytes: 0 }, { ok: true, configured: true, maxBytes: 0 });
assert.equal((await (await worker.fetch(new Request('https://relay.test/v1/health'), {})).json()).configured, false);
// Automatic traffic cannot consume the manual reporting allowance for a shared network.
for (let i = 0; i < LIMIT_PER_HOUR; i += 1) assert.equal((await post(fresh(), '4.4.4.4')).status, 200);
assert.equal((await post(fresh(), '4.4.4.4')).status, 429);
assert.equal((await post({ schema: 1, kind: 'manual', version: '3.1.1', note: 'Manual details' }, '4.4.4.4')).status, 200);
// Content type with a charset is fine; a wrong one is refused.
assert.equal((await post(fresh(), '3.3.3.1', { 'content-type': 'application/json; charset=utf-8' })).status, 200);
assert.equal((await post(fresh(), '3.3.3.2', { 'content-type': 'text/plain' })).status, 415);
// Discord unreachable: a 502 that still carries CORS headers.
const realFetch = globalThis.fetch;
globalThis.fetch = async () => { throw new TypeError('network'); };
res = await post(fresh(), '3.3.3.3');
assert.equal(res.status, 502);
assert.equal(res.headers.get('access-control-allow-origin'), 'chrome-extension://abc');
assert.deepEqual(incidents.at(-1) && { event: incidents.at(-1).event, status: incidents.at(-1).status, attempts: incidents.at(-1).attempts },
  { event: 'discord_delivery_failed', status: 0, attempts: 3 }, 'a lost report is logged, after bounded retries');
globalThis.fetch = realFetch;
// Worst-case embed stays under Discord's 6000-character limit.
const big = discordMessage({ ...auto, kind: 'manual', note: 'n'.repeat(2000), contact: 'c'.repeat(120), browser: 'b'.repeat(200), currentError: { code: 'x'.repeat(80) } }, 'id');
const e = big.embeds[0];
assert.ok(e.title.length + e.description.length + e.footer.text.length + e.fields.reduce((n, f) => n + f.name.length + f.value.length, 0) < 6000);

// Page field: validated as a path without query or fragment, shown in the embed.
assert.equal(validateReport({ ...auto, page: '/skyrimspecialedition/mods/1?tab=files' }), 'bad page');
assert.equal(validateReport({ ...auto, page: '/skyrimspecialedition/mods/1' }), '');
for (const [browser, expected] of [
  ['Mozilla/5.0 Chrome/140.0.0.0 Safari/537.36', 'Chrome 140'],
  ['Mozilla/5.0 Firefox/144.0', 'Firefox 144'],
  ['Mozilla/5.0 Version/18.5 Safari/605.1.15', 'Safari 18'],
  ['Mozilla/5.0 Chrome/140.0.0.0 OPR/125.0', 'Opera 125'],
  ['Mozilla/5.0 CriOS/140.0 Mobile Safari/604.1', 'Chrome 140'],
  ['Mozilla/5.0 FxiOS/144.0 Mobile Safari/605.1', 'Firefox 144'],
  ['Chrome 140', 'Chrome 140'],
  ['unrecognised browser data', 'Unknown browser']
]) {
  assert.equal(discordMessage({ ...manual, browser }, 'b').embeds[0].fields.find((field) => field.name === 'Browser').value, expected, `${expected} is compact and recognisable`);
}
// Every error the extension can send automatically has a plain title of its own; "unknown" is for codes the
// rules have not seen yet.
{
  const read = (file) => fs.readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8');
  const errors = read('src/content/errors.js');
  const definitions = errors.slice(errors.indexOf('const DEFINITIONS'), errors.indexOf('\n  };', errors.indexOf('const DEFINITIONS')));
  const localOnly = new Set(read('src/lib/auto-reports.js').match(/LOCAL_ONLY = new Set\(\[([\s\S]*?)\]\)/)[1].match(/'([^']+)'/g).map((code) => code.slice(1, -1)));
  const reportable = [...definitions.matchAll(/^\s{4}(\w+):\s*\{/gm)].map((match) => match[1])
    .concat(['queue_item_failed', 'background_error', 'uncaught_exception', 'unhandled_rejection', 'popup_error'])
    .filter((code) => !localOnly.has(code));
  for (const code of reportable) {
    const { title } = (await automaticMessage({ ...auto, error: { code, message: '' } })).embeds[0];
    assert.notEqual(title, 'Άγνωστο σφάλμα', `${code} has its own title`);
  }
}
// Dedupe: the same auto error within the window is forwarded once; manual reports never collapse.
assert.equal(fingerprintOf(manual), '');
const before = sent.length;
const dup = { ...auto, error: { code: 'dup_test', context: 'same' } };
assert.equal((await post(dup, '4.4.4.1')).status, 200);
const second = await post(dup, '4.4.4.2');
assert.equal(second.status, 200);
assert.equal((await second.json()).duplicate, true);
assert.equal(sent.length, before + 1, 'duplicate not forwarded');
await post(manual, '4.4.4.3'); await post(manual, '4.4.4.4');
assert.equal(sent.length, before + 3, 'manual reports are always forwarded');
// A failed delivery does not mark the fingerprint, so a retry goes through.
const dup2 = { ...auto, error: { code: 'dup_fail', context: 'z' } };
globalThis.fetch = async () => new Response(null, { status: 500 });
assert.equal((await post(dup2, '4.4.4.5')).status, 502);
globalThis.fetch = realFetch;
assert.equal((await (await post(dup2, '4.4.4.6')).json()).duplicate, undefined, 'retry after failure is not a duplicate');

// Where the relay posts, a fault that goes on is one message per window.
const actualNow = Date.now;
let now = actualNow();
Date.now = () => now;
try {
  const before = sent.length;
  const repeated = { ...auto, reference: 'E-repeat1', error: { code: 'no_nmm_link' } };
  assert.equal((await post(repeated, '6.1.0.1')).status, 200);
  now += 10 * 60 * 1000;
  assert.equal((await (await post(repeated, '6.1.0.2')).json()).duplicate, true, 'old ten-minute clients are suppressed');
  assert.equal(sent.length, before + 1);
  now += DEDUPE_WINDOW_MS;
  await post(repeated, '6.1.0.3');
  assert.equal(sent.length, before + 2, 'the next summary is forwarded');
  const network = { ...auto, reference: 'E-network', error: { code: 'network_error' } };
  await post(network, '6.2.0.1');
  now += DEDUPE_WINDOW_MS;
  assert.equal((await (await post(network, '6.2.0.2')).json()).duplicate, true);
  now += NETWORK_WINDOW_MS;
  assert.equal((await (await post(network, '6.2.0.3')).json()).duplicate, undefined, 'a connection problem has a longer window');
} finally {
  Date.now = actualNow;
}

// The window outlasts a restarted isolate where KV is bound. No real Cloudflare or Discord service is contacted.
const written = new Map();
const expiry = new Map();
let kvNow = actualNow();
const persistedEnv = { ...env, RATE_LIMIT: {
  get: async key => (expiry.get(key) || 0) > kvNow ? written.get(key) : null,
  put: async (key, value, options) => {
    written.set(key, value);
    expiry.set(key, kvNow + options.expirationTtl * 1000);
  }
} };
const persistentPost = (body) => worker.fetch(new Request('https://relay.test/v1/report', {
  method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '10.0.0.1' },
  body: JSON.stringify(body)
}), persistedEnv, {});
Date.now = () => kvNow;
try {
  const networkReport = { ...auto, reference: 'E-persist', error: { code: 'network_error' } };
  await persistentPost(networkReport);
  const networkFp = fingerprintOf(networkReport);
  assert.equal(expiry.get(`fp:${networkFp}`) - kvNow, NETWORK_WINDOW_MS);

  const errorReport = { ...auto, reference: 'E-persis2', error: { code: 'no_nmm_link' } };
  await persistentPost(errorReport);
  const fp = fingerprintOf(errorReport);
  assert.equal(expiry.get(`fp:${fp}`) - kvNow, DEDUPE_WINDOW_MS);
  assert.deepEqual([...written.keys()].filter((key) => !key.startsWith('rl:')), [`fp:${networkFp}`, `fp:${fp}`], 'nothing else is kept');
} finally { Date.now = actualNow; }

// ---- Resilience: Discord throttling, failing KV, unexpected throws, secret-free logs ----------
const report = (ip, body, targetEnv = env, ctx = {}) => worker.fetch(new Request('https://relay.test/v1/report', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip, origin: 'chrome-extension://abc' },
  body: JSON.stringify(body)
}), targetEnv, ctx);
{
  // A short Discord limit is waited out inside the request; the report arrives on the next try.
  let calls = 0;
  globalThis.fetch = async (url, init) => {
    calls += 1;
    if (calls === 1) {
      return new Response(JSON.stringify({ message: 'You are being rate limited.', retry_after: 0.05, global: false }), { status: 429 });
    }
    return realFetch(url, init);
  };
  const before = sent.length;
  assert.equal((await report('11.0.0.1', fresh())).status, 200, 'a short Discord limit is waited out');
  assert.equal(calls, 2);
  assert.equal(sent.length, before + 1);

  // A long one goes back to the client with Discord's own wait, and nothing is marked delivered.
  globalThis.fetch = async () => new Response(JSON.stringify({ retry_after: 42.5 }), { status: 429 });
  const throttledReport = { ...auto, reference: 'E-throttl', error: { code: 'throttle_test' } };
  const throttled = await report('11.0.0.2', throttledReport);
  assert.equal(throttled.status, 429);
  assert.equal(throttled.headers.get('retry-after'), '43', 'the client is told how long Discord asked for');
  assert.equal(throttled.headers.get('access-control-expose-headers'), 'retry-after',
    'the extension can read the upstream cooldown through its CORS response');
  assert.equal((await throttled.json()).error, 'upstream rate limited');
  assert.equal(throttled.headers.get('access-control-allow-origin'), 'chrome-extension://abc');
  globalThis.fetch = realFetch;
  assert.equal((await (await report('11.0.0.3', throttledReport)).json()).duplicate, undefined, 'a throttled report stays deliverable');
}
{
  // The relay's own rate limit points at the end of the current hour, not a fixed hour from now.
  let limited = null;
  for (let i = 0; i <= LIMIT_PER_HOUR; i += 1) limited = await report('11.1.0.1', fresh());
  const wait = Number(limited.headers.get('retry-after'));
  assert.equal(limited.status, 429);
  assert.ok(wait >= 1 && wait <= 3600, 'Retry-After ends with the counting hour');
  assert.equal(limited.headers.get('access-control-expose-headers'), 'retry-after',
    'the relay allowance cooldown is readable by the extension too');
}
{
  // KV failing on every call (daily write cap, one write per key per second): reports still go
  // through, the failure is logged, and this isolate's memory keeps the cooldowns.
  const kvDown = { ...env, RATE_LIMIT: {
    get: async () => { throw new Error('KV GET failed: 503 Service Unavailable'); },
    put: async () => { throw new Error('KV PUT failed: 429 Too Many Requests'); }
  } };
  const kvReport = { ...auto, reference: 'E-kvdown1', error: { code: 'kv_test' } };
  const first = incidents.length;
  assert.equal((await report('12.0.0.1', kvReport, kvDown)).status, 200, 'a KV outage does not refuse reports');
  const events = incidents.slice(first).map((entry) => entry.event);
  assert.ok(events.includes('kv_read_failed') && events.includes('kv_write_failed'), 'KV failures are logged');
  assert.ok(incidents.slice(first).every((entry) => !('key' in entry) && entry.scope), 'logs name the counter type, not the client IP');
  assert.equal((await (await report('12.0.0.2', kvReport, kvDown)).json()).duplicate, true, 'dedupe falls back to memory');
  let last = null;
  for (let i = 0; i <= LIMIT_PER_HOUR; i += 1) last = await report('12.0.0.9', fresh(), kvDown);
  assert.equal(last.status, 429, 'the rate limit falls back to memory too');
}
{
  // Anything else that throws still answers with CORS headers and a status the client understands.
  const poisoned = { ...env, RATE_LIMIT: { get: async () => ({ valueOf() { throw new Error('poisoned counter'); } }), put: async () => {} } };
  const crashed = await report('12.1.0.1', fresh(), poisoned);
  assert.equal(crashed.status, 500);
  assert.equal(crashed.headers.get('access-control-allow-origin'), 'chrome-extension://abc');
  assert.equal((await crashed.json()).error, 'internal error');
  assert.equal(incidents.at(-1).event, 'unhandled_error');
  assert.match(incidents.at(-1).cause, /poisoned counter/);
}
{
  // An oversized body without a Content-Length is cut off while streaming.
  const stream = new ReadableStream({
    start(controller) {
      for (let i = 0; i < 80; i += 1) controller.enqueue(new TextEncoder().encode('x'.repeat(1024)));
      controller.close();
    }
  });
  const res = await worker.fetch(new Request('https://relay.test/v1/report', {
    method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '13.0.0.1' }, body: stream, duplex: 'half'
  }), env, {});
  assert.equal(res.status, 413);
}
{
  // E-mail is the fallback copy when Discord refuses the message, and the refusal is logged.
  const emailed = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith('https://api.resend.com/')) {
      emailed.push(JSON.parse(init.body));
      return new Response('{"id":"mail"}', { status: 200 });
    }
    return new Response(JSON.stringify({ message: 'Invalid Form Body', code: 50035 }), { status: 400 });
  };
  const waits = [];
  const mailEnv = { ...env, RESEND_API_KEY: 're_test_key_123', REPORT_EMAIL_TO: 'owner@example.com', REPORT_EMAIL_FROM: 'relay@example.com' };
  const refused = await report('14.0.0.1', { schema: 1, kind: 'manual', version: '3.1.3', summary: 'Refused' }, mailEnv, { waitUntil: (task) => waits.push(task) });
  await Promise.all(waits);
  globalThis.fetch = realFetch;
  assert.equal(refused.status, 502);
  assert.equal(emailed.length, 1, 'the report still reaches the e-mail destination');
  const failure = incidents.findLast((entry) => entry.event === 'discord_delivery_failed');
  assert.equal(failure.status, 400);
  assert.equal(failure.attempts, 1, 'an invalid payload is not retried');
  assert.match(failure.detail, /50035: Invalid Form Body/);
}
{
  // Secrets never reach the log, even inside an error message that repeats them.
  const secretEnv = { DISCORD_WEBHOOK_URL: 'https://discord.invalid/api/webhooks/123/TOPSECRET', RESEND_API_KEY: 're_SECRETKEY123' };
  const lines = [];
  const log = incidentLogger({ ...secretEnv, INCIDENT_LOG: (line) => lines.push(line) });
  log('probe', { cause: new Error(`Invalid URL: ${secretEnv.DISCORD_WEBHOOK_URL} with ${secretEnv.RESEND_API_KEY}`), detail: 'see https://discord.com/api/webhooks/9/other-token' });
  assert.equal(lines.length, 1);
  assert.doesNotMatch(lines[0], /TOPSECRET|SECRETKEY|other-token/);
  // A malformed webhook secret fails closed, without echoing it.
  const badEnv = { ...env, DISCORD_WEBHOOK_URL: 'not a url TOPSECRET' };
  const bad = await report('15.0.0.1', fresh(), badEnv);
  assert.equal(bad.status, 502);
  assert.doesNotMatch(JSON.stringify(incidents), /TOPSECRET/);
}
{
  // Lone surrogates from a client become U+FFFD, so Discord cannot reject the message as invalid UTF-8.
  const embed = discordMessage({ schema: 1, kind: 'manual', version: '3.1.3', summary: 'half \ud83d', note: 'broken \udc00 note' }, 'u').embeds[0];
  for (const text of [embed.title, embed.description]) assert.equal(text, text.toWellFormed());
  // A report's own code fences cannot close the code block it is shown in.
  const fenced = discordMessage({ schema: 1, kind: 'manual', version: '3.1.3', report: 'a\n```\n@everyone' }, 'f').embeds[0];
  assert.equal(fenced.description.split('```').length - 1, 2, 'only the wrapping fences remain');
}

{
  // Many clients, each under its own IP limit, still reach the shared ceiling for the hour.
  let refused = null;
  for (let i = 0; i <= GLOBAL_LIMIT_PER_HOUR && !refused; i += 1) {
    const res = await post(fresh(), `20.0.${Math.floor(i / 200)}.${i % 200}`);
    if (res.status === 429) refused = res;
  }
  assert.ok(refused, 'the relay refuses once every client together reaches the hourly ceiling');
}
{
  // The e-mail copy's "older client" compares against this baseline, so a release the relay was not updated for is caught here.
  const toml = fs.readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(new URL('../../../src/manifest.json', import.meta.url), 'utf8'));
  assert.equal(toml.match(/^RELAY_EXTENSION_VERSION = "([^"]+)"/m)?.[1], manifest.version, 'relay baseline matches the released version');
}

console.log('relay worker behavior OK');
