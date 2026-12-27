import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { reports } from './helpers/report-contract.mjs';

const SETTINGS_KEY = 'nxtk_settings';
const ERROR_LOG_KEY = 'nxtk_error_log';
const TOTAL_KEY = 'nxtk_total_downloads';
const ISSUE_PREFIX = 'https://github.com/thomasthanos/nexusmods-bypass/issues/new';

function loadShared({
  settings = {},
  errors = [],
  total = 7,
  userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/138.0.0.0 Safari/537.36',
  manifestExtra = {},
  extensionId = 'test-extension-id',
  prompted = false,
  pageCheck = null
} = {}) {
  const store = {
    [SETTINGS_KEY]: { DownloadFolder: 'NexusMods', NDC_downloadMethod: 0, ...settings },
    [ERROR_LOG_KEY]: errors,
    [TOTAL_KEY]: total
  };
  if (prompted) store.nxtk_rating_prompted = true;
  const reads = [];
  const context = {
    console, URL, URLSearchParams, Date, Math, Number, String, Object, Array, Set, Map,
    Promise, RegExp, JSON, Intl, WeakMap, TextEncoder, setTimeout, clearTimeout, parseInt, isNaN,
    navigator: { userAgent, language: 'en-GB' },
    location: { href: 'https://www.nexusmods.com/skyrim/mods/1?tab=files&file_id=2', hostname: 'www.nexusmods.com' },
    document: { querySelector: () => null, querySelectorAll: () => [] },
    chrome: {
      runtime: {
        id: extensionId,
        lastError: null,
        getManifest: () => ({ name: 'NexusMods Bypass', version: '2.6.0', ...manifestExtra }),
        // Answers at once, as a worker does: each report waits up to 1.5 s for one that does not.
        sendMessage: (_message, callback) => callback?.()
      },
      i18n: { getMessage: () => '', getUILanguage: () => 'en-GB' },
      storage: {
        local: {
          get: (key, cb) => {
            reads.push(key);
            const keys = Array.isArray(key) ? key : [key];
            const out = {};
            for (const name of keys) if (name in store) out[name] = store[name];
            cb(out);
          },
          set: (items, cb) => {
            Object.assign(store, items);
            if (cb) cb();
          }
        },
        onChanged: { addListener: () => undefined }
      }
    }
  };
  context.window = context;
  context.globalThis = context;
  if (pageCheck) context.NexusExt = { PageCheck: pageCheck };
  // In the order the popup loads them: report.js builds on what shared.js defines.
  for (const file of ['src/lib/shared.js', 'src/lib/report.js']) {
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
  }
  return { NXTK: context.NXTK, reads, store, context };
}

function personalRedactionTests() {
  const { NXTK } = loadShared();
  const clean = (text) => NXTK.sanitizeDiagnosticText(text);
  assert.equal(clean('mail me at jane.doe@example.com'), 'mail me at [email]');
  assert.equal(clean('saved to C:\\Users\\Jane\\Downloads\\x.zip'), 'saved to [path].zip');
  assert.equal(clean('/home/jane/mods/a.7z and /Users/bob/x'), '[path].7z and [path]');
  assert.match(clean('https://www.nexusmods.com/users/janedoe?tab=x'), /\/users\/\[user\]$/);
  assert.equal(clean('Cookie: nexusmods_session=abc; other=1'), 'Cookie: [redacted]');
  assert.equal(clean('Authorization header Bearer abc.def-ghi'), 'Authorization header Bearer [redacted]');
  assert.equal(clean('t=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk'), 't=[jwt]');
  assert.equal(clean('key 0123456789abcdef0123456789abcdef'), 'key [token]');
  assert.equal(clean('file_id 734848 of mod 12604'), 'file_id 734848 of mod 12604', 'ordinary numbers stay');
}

// What the first rules missed, every value made up: [text, what must be gone, the whole result when it matters].
const PRIVATE_TEXTS = [
  // A Windows name with a space was hidden only up to the space.
  [String.raw`C:\Users\Maria Papadopoulou\Downloads\A Mod 1.2.zip is missing`, ['Maria', 'Papadopoulou', 'A Mod'], '[path].zip is missing'],
  [String.raw`C:\Users\Maria Papadopoulou`, ['Maria', 'Papadopoulou'], '[path]'],
  [String.raw`{"path":"C:\\Users\\Maria Papadopoulou\\Downloads\\x.7z","ok":false}`, ['Maria', 'Papadopoulou'], '{"path":"[path].7z","ok":false}'],
  [String.raw`C:\Documents and Settings\Maria P\x`, ['Maria', 'P\\']],
  [String.raw`D:\Mods of Maria\Skyrim\x.rar failed`, ['Maria', 'Skyrim'], '[path].rar failed'],
  [String.raw`\\NAS-MARIA\shared files\mods\x.zip`, ['MARIA', 'shared'], '[path].zip'],
  ['C:/Users/Maria Papadopoulou/x.zip failed', ['Maria', 'Papadopoulou'], '[path].zip failed'],
  ['/media/maria/USB DISK/b.zip, /run/media/maria/x, /mnt/maria/y and /Volumes/Maria HD/z.dmg', ['maria', 'Maria', 'USB'],
    '[path].zip, [path], [path] and [path].dmg'],
  ['~/Downloads/Maria/x.zip', ['Maria']],
  ['file:///C:/Users/John%20Doe/AppData/a.txt', ['John', 'AppData'], 'file://[path].txt'],
  ['Το έσωσα στο C:\\Users\\Μαρία\\Downloads αλλά δεν άνοιξε', ['Μαρία'], 'Το έσωσα στο [path] αλλά δεν άνοιξε'],
  // Session cookies, fingerprints and signatures under names the list did not have.
  ['nexusmods_session=CanaryA1 sid_develop=CanaryA2 jwt_fingerprint=CanaryA3 cf_clearance=CanaryA4', ['Canary']],
  ['client_secret=CanaryB1 secret=CanaryB2 csrf_token=CanaryB3 csrfToken: CanaryB4', ['Canary']],
  ['Key-Pair-Id=CanaryC1&Policy=CanaryC2~&Signature=CanaryC3', ['Canary']],
  [String.raw`{\"apikey\":\"CanaryD1\",\"user_id\":\"73519\"}`, ['CanaryD1', '73519'], String.raw`{\"apikey\":\"[redacted]\",\"user_id\":\"[redacted]\"}`],
  ['{"user_id":73519,"expires":1700000000}', ['73519', '1700000000'], '{"user_id":[redacted],"expires":[redacted]}'],
  ["{ token: 'CanaryE1', session: null }", ['CanaryE1'], "{ token: '[redacted]', session: null }"],
  ['{"apikey":"CanaryF1', ['CanaryF1']],
  ['[data-token="CanaryG1"] key="CanaryG2" --key=CanaryG3', ['Canary']],
  [`data: '{"apikey":"CanaryH1"}'`, ['CanaryH1']],
  // The signed address of a file, percent-encoded or without its host.
  ['%3Fkey%3DCanaryI1%26expires%3D1700000000%26user_id%3D73519', ['CanaryI1', '1700000000', '73519']],
  ['%253Fkey%253DCanaryI2', ['CanaryI2']],
  ['/1704/1/a.7z?md5=CanaryJ1&expires=1700000000&user_id=73519&rip=203.0.113.7', ['CanaryJ1', '1700000000', '73519', '203.0'], '/1704/1/a.7z'],
  ['files.nexus-cdn.com/1/a.7z?md5=CanaryJ2', ['CanaryJ2'], 'files.nexus-cdn.com/1/a.7z'],
  // A base64 key on its own: "+", "/" and "=" cut it into pieces shorter than the limit for a token.
  ['Q2xhdWRlUUFjYW5hcnlLZXk+Rm9yVGVzdHM=--b7c1e2d3a4f5--9d8c7b6a5f4e', ['Q2xhd', 'Rm9y', '9d8c'], '[token]'],
  // Who is asking.
  ['Your IP: 203.0.113.7 and 2a02:587:1234::1', ['203.0', '2a02'], 'Your IP: [ip] and [ip]'],
  ['https://www.nexusmods.com/profile/JaneDoe/mods?tab=x', ['JaneDoe'], 'https://www.nexusmods.com/profile/[user]/mods'],
  ['/profile/Jan%20Doe and /users/73519', ['Jan', 'Doe', '73519'], '/profile/[user] and /users/[user]'],
  ['https://jane:CanaryK1@www.nexusmods.com/x', ['jane', 'CanaryK1']]
];

// And what a log needs in order to be of any use.
const ORDINARY_TEXTS = [
  'HTTP 403 while waiting 3 s before attempt 2 of 3',
  '/skyrimspecialedition/mods/12604?file_id=5',
  'https://www.nexusmods.com/skyrimspecialedition/mods/12604?file_id=5',
  'https://api.nexusmods.com/v1/users/validate.json',
  'ext://content/nnw.js:120:7 and ext://background.js:10:5',
  '[A-7K2F resolve 1205ms browser] Download button found: #slowDownloadButton',
  '[data-tracking=mod-file-manual-download] a[href*="/mods/"]',
  'Chrome/143.0.0.0 Safari/537.36, version 1.6.1.0, SkyUI 5.2.1.0.zip, at 12:34:56',
  "{ code: 'no_download_url', status_code: 404, token: null }",
  'monkey=5 keyboard: on, hotkey=x, status_code=404',
  'nxm://newvegas/mods/100/files/200 (query removed)',
  'Did you open /skyrim/mods/1? and/or N/A'
];

function privateTextTests() {
  const { NXTK } = loadShared();
  const clean = (text) => NXTK.sanitizeDiagnosticText(text);
  for (const [text, gone, result] of PRIVATE_TEXTS) {
    const cleaned = clean(text);
    for (const secret of gone) assert.ok(!cleaned.includes(secret), `"${secret}" stays in: ${cleaned}`);
    if (result !== undefined) assert.equal(cleaned, result);
    // The debug page cleans what an older version stored, so a cleaned text must come out the same.
    assert.equal(clean(cleaned), cleaned, 'a second pass changes nothing');
  }
  for (const text of ORDINARY_TEXTS) assert.equal(clean(text), text, 'an ordinary line is not touched');
  // Long runs without a space, in the shapes these rules look for.
  for (const piece of ['a:"', 'C:\\a ', '%3Fa', '\\\\a', 'a=', '/home/a ', '1.', ':a', '\\"', 'a/']) {
    const started = Date.now();
    clean(piece.repeat(200000 / piece.length));
    assert.ok(Date.now() - started < 1000, `a long run of ${JSON.stringify(piece)} is cleaned quickly`);
  }
}

// Every channel a report is built from gets each secret a page, a log line or a user could put there,
// one secret at a time so one redaction rule cannot hide another. Whatever path a field takes, the
// payload, the GitHub link and the copied text must carry none of the canary values.
async function reportCanaryTests() {
  const apiKey = 'Q2xhdWRlUUFjYW5hcnlLZXk+Rm9yVGVzdHM=--b7c1e2d3a4f5--9d8c7b6a5f4e3d2c1b0a99887766';
  const secrets = [
    [`apikey: ${apiKey}`, ['Q2xhdWRlUUFjYW5hcnlLZXk', 'Rm9yVGVzdHM']],
    [`X-Api-Key: ${apiKey}`, ['Q2xhdWRlUUFjYW5hcnlLZXk', 'Rm9yVGVzdHM']],
    [`{"apikey":"${apiKey}"}`, ['Q2xhdWRlUUFjYW5hcnlLZXk', 'Rm9yVGVzdHM']],
    [`https://api.nexusmods.com/v1/users/validate.json?apikey=${apiKey}`, ['Q2xhdWRlUUFjYW5hcnlLZXk', 'Rm9yVGVzdHM']],
    ['Cookie: nexusmods_session=CanarySessionValue42; sid=CanarySid42', ['CanarySessionValue42', 'CanarySid42']],
    ['Set-Cookie: nexusmods_session=CanarySessionValue42; Path=/', ['CanarySessionValue42']],
    ['Authorization: Bearer CanaryBearerToken.Value-42', ['CanaryBearerToken']],
    ['eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJDYW5hcnlKV1QifQ.Q2FuYXJ5U2lnbmF0dXJlNDI', ['eyJzdWIiOiJDYW5hcnlKV1QifQ', 'Q2FuYXJ5U2lnbmF0dXJlNDI']],
    ['nxm://skyrimspecialedition/mods/1/files/2?key=CanaryNxmKey42&expires=1700000000&user_id=73519', ['CanaryNxmKey42', '73519']],
    ['https://premium-files.nexus-cdn.com/1704/1/a.7z?md5=x&expires=1&user_id=73519&key=CanaryCdnKey42', ['CanaryCdnKey42', '73519']],
    ['key=CanaryLooseKey42 token: CanaryToken42 password=CanaryPassword42 session_id=CanarySessionId42',
      ['CanaryLooseKey42', 'CanaryToken42', 'CanaryPassword42', 'CanarySessionId42']],
    ['C:\\Users\\CanaryWinUser\\Downloads\\a.7z', ['CanaryWinUser']],
    ['/home/canaryunixuser/.config/a.json and /Users/canarymacuser/Library/a.plist', ['canaryunixuser', 'canarymacuser']],
    ['canary.person@example.com', ['canary.person']],
    ['https://www.nexusmods.com/users/canaryprofile?tab=about', ['canaryprofile']]
  ];
  const leaks = [];
  for (const [secret, canaries] of secrets) {
    const tainted = loggedError({
      code: 'request_failed', context: secret, action: secret, userMessage: secret,
      technicalMessage: secret, stack: `Error: ${secret}\n    at x (${secret})`, url: secret
    });
    const { NXTK, store } = loadShared({
      settings: { DownloadFolder: secret, DebugLogs: true },
      errors: [tainted]
    });
    store[NXTK.DEBUG_LOG_KEY] = [{ at: Date.now(), level: secret, page: secret, text: secret }];
    const payload = await NXTK.buildReportPayload(tainted, {
      note: secret, summary: secret, steps: secret, expected: secret, contact: secret
    });
    // The reply address is the one personal datum a user hands over on purpose; it goes to the private
    // relay only (reportPayloadTests), so the scan leaves that one field out.
    const outputs = {
      payload: JSON.stringify({ ...payload, contact: undefined }),
      'issue link': decodeURIComponent(NXTK.buildPayloadIssueUrl(payload).url),
      'copied report': NXTK.buildBugReport(tainted)
    };
    for (const [where, text] of Object.entries(outputs)) {
      for (const canary of canaries) {
        if (String(text).toLowerCase().includes(canary.toLowerCase())) leaks.push(`${where} keeps "${canary}" from: ${secret.slice(0, 60)}`);
      }
    }
  }
  assert.deepEqual(leaks, [], `secrets reached a report:\n${leaks.join('\n')}`);
}

async function reportPayloadTests() {
  const { NXTK, store } = loadShared({
    settings: { DownloadFolder: 'C:\\Users\\Jane\\Mods', DebugLogs: true },
    errors: [loggedError({ technicalMessage: 'failed for jane@example.com at /home/jane/x' })]
  });
  store[NXTK.DEBUG_LOG_KEY] = [{ at: Date.now(), level: 'info', page: 'mod-file', text: 'opened /Users/jane/a with token=abc' }];
  const payload = await NXTK.buildReportPayload(null, { note: 'it broke, mail jane@example.com', contact: 'not-an-email' });
  const text = JSON.stringify(payload);
  assert.equal(payload.schema, 1);
  assert.equal(payload.kind, 'manual');
  assert.equal(payload.version, '2.6.0');
  assert.equal(payload.settings.DownloadFolder, 'custom', 'the folder path is not reported');
  assert.equal(payload.settings.DebugLogs, true);
  assert.equal(payload.contact, '', 'an invalid contact is dropped');
  assert.equal(payload.logs.length, 1);
  assert.doesNotMatch(text, /jane|Jane|token=abc/, 'no personal data reaches the payload');
  assert.ok(new TextEncoder().encode(text).length <= NXTK.MAX_REPORT_BYTES);
  const detailed = await NXTK.buildReportPayload(null, {
    summary: 'Cannot start Vortex', category: 'vortex', steps: 'Click Download with token=secret',
    expected: 'Vortex opens for jane@example.com', note: 'Nothing happened', contact: 'reply@example.com'
  });
  assert.equal(detailed.summary, 'Cannot start Vortex');
  assert.equal(detailed.category, 'vortex');
  assert.equal(detailed.currentError.code, payload.errors[0].code, 'the latest error is included without a page-specific error');
  assert.doesNotMatch(detailed.steps, /secret/);
  assert.doesNotMatch(detailed.expected, /jane@example/);
  // A complete report has exactly the fields of the shared contract's manual report
  // (tests/fixtures/relay-reports.json), so that report cannot fall behind the page.
  const fields = (value) => Object.keys(value).sort();
  assert.deepEqual(fields(detailed), fields(reports.manual), 'the contract manual report has the fields the page sends');
  assert.deepEqual(fields(detailed.currentError), fields(reports.manual.currentError), 'and so does its current error');
  assert.deepEqual(fields(detailed.logs[0]), fields(reports.manual.logs[0]), 'and its log lines');
  // Schema parity: what the report page builds is what the relay accepts (workers/relay/worker.js), not only a
  // hand-written payload in workers/relay/test/relay-test.mjs.
  const { validateReport } = await import('../../workers/relay/worker.js');
  assert.equal(validateReport(JSON.parse(JSON.stringify(payload))), '', 'the relay accepts the report page payload');
  assert.equal(validateReport(JSON.parse(JSON.stringify(detailed))), '', 'with every optional field filled in');
  // A step of an attempt: the attempt, its stage and how long it took go inside the line, as the log line of a
  // report has no other fields. An error of that attempt names it, and the relay takes both.
  store[NXTK.DEBUG_LOG_KEY] = [{ at: Date.now(), level: 'error', page: 'collection', text: 'file 42 failed: timeout', run: 'A-7K2F', stage: 'failed', ms: 90, dest: 'browser' }];
  const stepped = await NXTK.buildReportPayload(loggedError({ run: 'A-7K2F' }), {});
  assert.equal(stepped.logs[0].text, '[A-7K2F failed 90ms browser] file 42 failed: timeout');
  assert.deepEqual(fields(stepped.logs[0]), fields(reports.manual.logs[0]));
  assert.equal(stepped.currentError.run, 'A-7K2F');
  assert.equal(validateReport(JSON.parse(JSON.stringify(stepped))), '');
  const issue = new URL(NXTK.buildPayloadIssueUrl(detailed).url);
  assert.equal(issue.searchParams.get('title'), '[Bug] [vortex] Cannot start Vortex');
  assert.equal(issue.searchParams.get('labels'), 'bug,area: vortex', 'issue is labelled by area');
  assert.equal(new URL(NXTK.buildPayloadIssueUrl({ ...detailed, category: 'other' }).url).searchParams.get('labels'), 'bug');
  assert.equal(NXTK.reportPagePath('https://www.nexusmods.com/skyrimspecialedition/mods/266?tab=files&key=abc#x'), '/skyrimspecialedition/mods/266');
  assert.equal(NXTK.reportPagePath('https://evil.example/a'), '', 'only Nexus pages are reported');
  assert.equal(NXTK.reportPagePath('not a url'), '');
  assert.match(issue.searchParams.get('what-happened'), /Nothing happened/);
  assert.match(issue.searchParams.get('what-happened'), /Steps to reproduce/);
  assert.match(issue.searchParams.get('what-happened'), /Expected result/);
  assert.doesNotMatch(issue.href, /reply/);
  const hugeIssue = NXTK.buildPayloadIssueUrl({ ...detailed, note: '错'.repeat(2000), steps: '错'.repeat(1000), expected: '错'.repeat(1000), report: '错'.repeat(12000) });
  assert.ok(hugeIssue.url.length <= 7000, 'large multibyte reports still produce a usable GitHub URL');
  assert.equal(hugeIssue.complete, false);
  const noLogs = await NXTK.buildReportPayload(null, { includeDebug: false });
  assert.equal(noLogs.logs.length, 0, 'logs can be left out');

  store[NXTK.DEBUG_LOG_KEY] = Array.from({ length: 400 }, (_, i) => ({ at: i, level: 'info', page: 'x', text: 'y'.repeat(390) + i }));
  const big = await NXTK.buildReportPayload(null, {});
  assert.ok(new TextEncoder().encode(JSON.stringify(big)).length <= NXTK.MAX_REPORT_BYTES, 'large logs are trimmed to fit');

  NXTK.RELAY_CONFIGURED = false;
  assert.equal((await NXTK.sendReportPayload(payload, { fetchImpl: async () => { throw new Error('must not be called'); } })).reason, 'not_configured');
  assert.equal((await NXTK.checkRelayHealth()).reason, 'not_configured');
  NXTK.RELAY_CONFIGURED = true;
  const reply = (status, body, headers = {}) => async () => ({ ok: status < 300, status, json: async () => body, headers: { get: (k) => headers[k] ?? null } });
  assert.equal((await NXTK.sendReportPayload(payload, { fetchImpl: async () => { throw new TypeError('Failed to fetch'); } })).reason, 'unreachable');
  const limited = await NXTK.sendReportPayload(payload, { fetchImpl: reply(429, { error: 'rate limited' }, { 'retry-after': '3600' }) });
  assert.equal(limited.reason, 'rate_limited');
  assert.equal(limited.retryAfterSeconds, 3600);
  assert.equal((await NXTK.sendReportPayload(payload, { fetchImpl: reply(503, { error: 'relay not configured' }) })).reason, 'not_configured');
  assert.equal((await NXTK.sendReportPayload(payload, { fetchImpl: reply(413, {}) })).reason, 'too_large');
  assert.equal((await NXTK.sendReportPayload(payload, { fetchImpl: reply(502, {}) })).reason, 'server_error');
  assert.equal((await NXTK.checkRelayHealth({ fetchImpl: reply(200, { ok: true, configured: false }) })).reason, 'not_configured');
  assert.equal((await NXTK.checkRelayHealth({ fetchImpl: reply(200, { ok: true, configured: true }) })).ok, true);
  assert.equal((await NXTK.checkRelayHealth({ fetchImpl: async () => { throw new TypeError('x'); } })).reason, 'unreachable');
  const calls = [];
  const result = await NXTK.sendReportPayload(payload, {
    fetchImpl: async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200, json: async () => ({ ok: true, id: 'abc123' }) }; }
  });
  assert.equal(calls[0].url, NXTK.RELAY_REPORT_URL);
  assert.equal(calls[0].init.credentials, 'omit', 'no cookies go to the relay');
  assert.deepEqual({ ...result }, { ok: true, status: 200, id: 'abc123', error: '', reason: '', retryAfterSeconds: 0 });
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
  for (const file of walk('src').filter((f) => /\.(js|json|html)$/.test(f))) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /discord(app)?\.com\/api\/webhooks/i, `${file} carries no webhook`);
  }
}

async function runPromptTests() {
  const { NXTK, store } = loadShared({ total: 3 });
  assert.equal(await NXTK.prepareRatingPrompt({ includeRuns: true }), null, 'nothing before five runs');
  for (let i = 0; i < 5; i += 1) await NXTK.recordFinishedRun();
  assert.equal(store.nxtk_runs_finished, 5);
  const prompt = await NXTK.prepareRatingPrompt({ includeRuns: true });
  assert.equal(prompt.kind, 'runs');
  assert.match(prompt.copy, /5 collections/);
  assert.equal(prompt.laterText, 'Later');
  assert.equal(await NXTK.prepareRatingPrompt(), null, 'the popup (no runs) is not asked by run count');
  NXTK.snoozeRatingPrompt();
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(store.nxtk_rating_state.snoozeUntil > Date.now() + 13 * 86400000, 'Later snoozes two weeks');
  assert.equal(await NXTK.prepareRatingPrompt({ includeRuns: true }), null, 'not asked while snoozed');
  store.nxtk_rating_state.snoozeUntil = Date.now() - 1;
  assert.ok(await NXTK.prepareRatingPrompt({ includeRuns: true }), 'asked again after the snooze');
  NXTK.markRunPromptAnswered();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(await NXTK.prepareRatingPrompt({ includeRuns: true }), null, 'closing it ends the run-based ask');
}

function loggedError(overrides = {}) {
  return {
    at: Date.now() - 60000,
    code: 'no_download_url',
    status: null,
    context: 'Reading manual download page',
    action: 'collection run (queued by the download deck) · Vortex handoff (nxm:)',
    userMessage: 'Nexus Mods did not return a usable download link.',
    technicalMessage: 'resp HTTP 200, 4096B, no nxm-link',
    stack: 'Error: boom\n    at getDownloadUrl (chrome-extension://abcdefghij/content/nnw.js:812:19)',
    url: 'https://www.nexusmods.com/skyrim/mods/1?file_id=2',
    ...overrides
  };
}

async function reportContentTests() {
  const { NXTK } = loadShared({
    errors: [
      loggedError({ code: 'rate_limited', status: 429, count: 12, lastAt: Date.now() - 5000 }),
      loggedError(),
      loggedError({ code: 'cloudflare' })
    ]
  });

  const report = await NXTK.buildBugReport({
    code: 'no_nmm_link',
    userMessage: 'Nexus Mods did not return a valid Vortex link.',
    recovery: 'Check the file page and retry.',
    context: 'Generating Vortex download link',
    technicalMessage: 'resp HTTP 200, 512B, no nxm-link',
    stack: 'Error: nope\n    at runDownload (chrome-extension://abcdefghij/content/nnw.js:1024:7)'
  });

  assert.match(report, /NEXUSMODS BYPASS — BUG REPORT/);
  assert.match(report, /Extension: NexusMods Bypass v2\.6\.0/);
  assert.match(report, /Report ID: E-[0-9a-z]{7} \(same fault, same ID\)/, 'a fingerprint is included');
  assert.match(report, /──────── What went wrong ────────/, 'the digest is included');
  assert.match(report, /12 × rate_limited/, 'repeat counts are totalled in the digest');
  assert.match(report, /×12/, 'the entry itself shows its repeat count');
  assert.match(report, /action:\s+collection run/, 'the stored action survives into the report');
  assert.match(report, /last \d+[smhd] ago/, 'the digest says how recent each code is');
  assert.doesNotMatch(report, /abcdefghij/, 'the extension ID is not needed to read a stack');

  // The same fault must fingerprint identically regardless of install or run.
  const other = loadShared();
  const shapeA = await other.NXTK.buildReportIssueUrl({
    code: 'no_nmm_link', userMessage: 'x', context: 'Generating Vortex download link',
    stack: 'at runDownload (chrome-extension://zzzzzzzzzz/content/nnw.js:1024:7)'
  });
  const shapeB = await other.NXTK.buildReportIssueUrl({
    code: 'no_nmm_link', userMessage: 'x', context: 'Generating Vortex download link',
    stack: 'at runDownload (chrome-extension://abcdefghij/content/nnw.js:1024:7)'
  });
  const idOf = (url) => /Report\+ID%3A\+(E-[0-9a-z]{7})/.exec(decodeURI(url).replace(/ /g, '+'))?.[1]
    || /Report ID: (E-[0-9a-z]{7})/.exec(decodeURIComponent(url))?.[1];
  assert.ok(idOf(shapeA.url), 'the report ID reaches the URL');
  assert.equal(idOf(shapeA.url), idOf(shapeB.url), 'the same fault gets the same ID on any install');
}

async function issueUrlTests() {
  const { NXTK } = loadShared({ errors: [loggedError()] });
  const result = await NXTK.buildReportIssueUrl({ code: 'no_nmm_link', userMessage: 'No Vortex link.' });

  assert.ok(result.url.startsWith(ISSUE_PREFIX), 'the worker only opens issue-new URLs');
  const params = new URL(result.url).searchParams;
  assert.equal(params.get('template'), 'nexus_bug_report.yml');
  assert.match(params.get('title'), /^\[Bug] no_nmm_link — /);
  assert.match(params.get('report'), /NEXUSMODS BYPASS/, 'the report field is filled');
  assert.match(params.get('browser'), /Chrome 138/, 'the browser field is filled too');
  assert.equal(result.complete, true, 'a short report fits');
  assert.match(result.report, /NEXUSMODS BYPASS/, 'the caller gets the report back to copy');
}

async function truncationTests() {
  const noisy = Array.from({ length: 50 }, (_, index) => loggedError({
    code: `code_${index % 7}`,
    at: Date.now() - (index + 1) * 1000,
    technicalMessage: `x`.repeat(500),
    stack: Array.from({ length: 12 }, (_, frame) => (
      `    at step${frame} (chrome-extension://abcdefghij/content/nnw.js:${frame}:1)`
    )).join('\n')
  }));
  const { NXTK } = loadShared({ errors: noisy });

  const full = await NXTK.buildBugReport();
  assert.ok(full.length > 20000, `an oversized log should not fit (${full.length} chars)`);

  const result = await NXTK.buildReportIssueUrl();
  assert.equal(result.complete, false, 'the URL had to be reduced');
  assert.ok(result.url.length <= 7000, `the URL stays inside the limit (${result.url.length})`);

  const sent = new URL(result.url).searchParams.get('report');
  assert.match(sent, /What went wrong/, 'the digest survives truncation');
  assert.match(sent, /code_0/, 'the codes survive truncation');
  assert.doesNotMatch(sent, /at step11/, 'historical stacks are dropped before entries are');

  assert.match(result.report, /at step11/, 'the clipboard copy keeps the stacks');
  assert.ok(result.report.length > sent.length * 2,
    `the clipboard copy is the untruncated report (${result.report.length} vs ${sent.length})`);
}

// Issues #41 and #42: "Cloudflare fallback: not active" read as if the setting were off, when it was on
// and only had not been needed. The line says the setting first.
async function fallbackLineTests() {
  const on = await loadShared({}).NXTK.buildBugReport();
  assert.match(on, /^Cloudflare fallback: on · not needed on this page$/m, 'on by default, said so');
  assert.doesNotMatch(on, /not active/);
  const off = await loadShared({ settings: { CloudflareFallback: false, RequestTimeout: 5000 } }).NXTK.buildBugReport();
  assert.match(off, /^Cloudflare fallback: off$/m);
  // Diagnostics issue #2: a saved 5 s link wait is used as 15 s, and the report says which.
  assert.match(off, /^RequestTimeout: 5000 \(used as 15000\)$/m);
  assert.match(on, /^RequestTimeout: 30000$/m, 'a value in bounds is printed as it is');
  const used = loadShared({});
  used.context.sessionStorage = {
    getItem: (key) => key === 'nxtk_cloudflare_native_fallback'
      ? JSON.stringify({ isNMM: true, fileId: '42', autoStartPending: true, expiresAt: Date.now() + 60000 }) : null
  };
  assert.match(await used.NXTK.buildBugReport(), /^Cloudflare fallback: on · used on this page \(Vortex · file 42 · still waiting to hand over · \d+s left\)$/m);
}

// Issue #62: a Firefox report on 4.1.6 still showed a built name, and nothing in it told a declined
// file-name permission from a fault. The Session section now says which, in Firefox only.
async function fileNameLineTests() {
  const answering = (value) => {
    const loaded = loadShared({});
    loaded.context.chrome.runtime.sendMessage = (message, callback) => {
      if (message?.type === 'CDN_NAME_STATUS') callback({ ok: true, value });
    };
    return loaded.NXTK.buildBugReport();
  };
  assert.match(await answering({ needed: true, granted: true, askedAt: Date.UTC(2026, 11, 15) }),
    /^File names: {8}Nexus names \(permission allowed\)$/m);
  assert.match(await answering({ needed: true, granted: false, askedAt: Date.UTC(2026, 11, 15) }),
    /^File names: {8}built names \(permission not allowed, asked 2026-12-15\)$/m);
  assert.match(await answering({ needed: true, granted: false, askedAt: 0 }), /permission not allowed, not asked yet/);
  assert.doesNotMatch(await answering({ needed: false, granted: false, askedAt: 0 }), /^File names:/m,
    'Chromium names files itself and says nothing');
  const silent = loadShared({});
  silent.context.chrome.runtime.sendMessage = () => undefined;
  assert.match(await silent.NXTK.buildBugReport(), /Bug Report|Version/i, 'a worker that does not answer does not hold the report back');
}

async function emptyLogTests() {
  await fallbackLineTests();
  await fileNameLineTests();
  const { NXTK } = loadShared({ errors: [], total: 0 });
  const report = await NXTK.buildBugReport();
  assert.match(report, /\(no errors recorded\)/);
  assert.doesNotMatch(report, /What went wrong/, 'no digest without errors');
  assert.doesNotMatch(report, /Report ID/, 'no fingerprint without an error');

  const result = await NXTK.buildReportIssueUrl();
  assert.equal(result.complete, true);
  assert.equal(new URL(result.url).searchParams.get('title'), '[Bug] ');
}

async function redactionTests() {
  const { NXTK } = loadShared({
    settings: { DownloadFolder: 'C:/Users/Real Name/Mods' },
    errors: [loggedError({
      technicalMessage: 'final=https://premium-files.nexus-cdn.com/1/2/f.zip?key=SECRET&expires=99&user_id=42',
      url: 'https://www.nexusmods.com/skyrim/mods/1?file_id=2&key=SECRET'
    })]
  });
  const report = await NXTK.buildBugReport();
  assert.doesNotMatch(report, /SECRET/, 'signed URL secrets never reach the report');
  assert.doesNotMatch(report, /Real Name/, 'the download folder is described, not quoted');
  // Issue #34: a full path is no folder in the download location, and the report says it is not used.
  assert.match(report, /DownloadFolder: \(a full path, not used — the browser places each file\)/);

  const named = await loadShared({ settings: { DownloadFolder: 'Real Name Mods' } }).NXTK.buildBugReport();
  assert.doesNotMatch(named, /Real Name/);
  assert.match(named, /DownloadFolder: \(set, 14 characters\)/);
  const empty = await loadShared({ settings: { DownloadFolder: '' } }).NXTK.buildBugReport();
  assert.match(empty, /DownloadFolder: \(empty — the browser places each file\)/);
}

async function storeReviewTests() {
  const CHROME_ID = 'chfghiknjhpcncpcjopglefnckckdlpj';
  const EDGE_ID = 'hcjpcnajmkanhodhpkoinodjbkeolgaa';
  const EDGE_UA = 'Mozilla/5.0 (Windows NT 10.0) Chrome/138.0.0.0 Safari/537.36 Edg/138.0.0.0';
  const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/138.0.0.0 Safari/537.36';
  const FIREFOX_UA = 'Mozilla/5.0 (Windows NT 10.0; rv:140.0) Gecko/20100101 Firefox/140.0';

  // The store that issued the id owns the rating, whatever browser it is running in.
  const cases = [
    [{ extensionId: CHROME_ID, userAgent: CHROME_UA }, /chromewebstore\.google\.com/,
      'a Chrome Web Store copy'],
    [{ extensionId: CHROME_ID, userAgent: EDGE_UA }, /chromewebstore\.google\.com/,
      'a Chrome Web Store copy running in Edge'],
    [{ extensionId: EDGE_ID, userAgent: EDGE_UA }, /microsoftedge\.microsoft\.com/,
      'an Edge Add-ons copy'],
    [{ extensionId: EDGE_ID, userAgent: CHROME_UA }, /microsoftedge\.microsoft\.com/,
      'an Edge Add-ons copy running in Chrome'],
    [{ manifestExtra: { browser_specific_settings: { gecko: { id: 'x' } } }, userAgent: CHROME_UA },
      /addons\.mozilla\.org/, 'the Firefox build, whatever the user agent claims'],
    [{ extensionId: 'unpackedcopyaaaaaaaaaaaaaaaaaaaa', userAgent: EDGE_UA },
      /chromewebstore\.google\.com/, 'an unpacked copy falls back to the primary listing'],
    [{ extensionId: '', userAgent: FIREFOX_UA }, /chromewebstore\.google\.com/,
      'a missing id matches no listing by accident']
  ];

  for (const [options, expected, label] of cases) {
    const { NXTK } = loadShared(options);
    const url = NXTK.getStoreReviewUrl();
    assert.match(url, expected, `${label} must be sent to the listing it belongs to`);
    assert.ok(url.startsWith('https://'), 'review links are https');
    assert.ok(NXTK.getStoreListing().name, `${label} has a store name for the link text`);
  }

  // The id used to match has to be the id in that listing's own url, or the match is
  // decorative and would silently send people to a listing they never installed from.
  for (const [options, fragment] of [
    [{ extensionId: CHROME_ID }, CHROME_ID],
    [{ extensionId: EDGE_ID }, EDGE_ID]
  ]) {
    const { NXTK } = loadShared(options);
    assert.ok(NXTK.getStoreReviewUrl().includes(fragment),
      'the listing url carries the same id that selected it');
  }

  const { NXTK } = loadShared();
  const docsUrl = new URL(NXTK.TROUBLESHOOTING_URL);
  assert.equal(docsUrl.origin, 'https://github.com');
  assert.equal(docsUrl.pathname, '/thomasthanos/nexusmods-bypass');
  // The README's raw HTML anchors/details are rendered by GitHub. Follow the actual
  // exported link, not a hardcoded fragment that can outlive the documentation.
  const dom = new JSDOM(fs.readFileSync('README.md', 'utf8'));
  try {
    for (const hash of [docsUrl.hash, '#-troubleshooting']) {
      const name = decodeURIComponent(hash.slice(1));
      const target = dom.window.document.getElementById(name)
        || [...dom.window.document.querySelectorAll('a[name]')].find((el) => el.name === name);
      assert.ok(target, `${hash} resolves to a README anchor, including links in older installs`);
      let section = target.nextElementSibling;
      while (section?.tagName === 'A') section = section.nextElementSibling;
      assert.equal(section?.tagName, 'DETAILS', 'the link lands at the quick-fix section');
      assert.ok(section.open, 'quick-fix topics are visible without first expanding the section');
      assert.match(section.querySelector('summary').textContent, /Quick fixes/);
    }
  } finally {
    dom.window.close();
  }
}

// The ask is periodic now, which is the kind of thing that turns into a nag if the rules
// are loose. Every gate is pinned down: the milestone, the gap between asks, what a
// dismissal clears, what following a link ends, and that a fault can never produce an ask.
async function ratingFlagTests() {
  const { NXTK } = loadShared();
  const due = NXTK.ratingMilestoneDue;
  const MILESTONES = NXTK.RATING_MILESTONES;
  const fresh = { done: false, cleared: 0, askedAt: 0 };
  const DAY = 24 * 60 * 60 * 1000;

  assert.deepStrictEqual([...MILESTONES], [25, 120, 500, 1500], 'the milestones are as documented');
  for (let index = 1; index < MILESTONES.length; index += 1) {
    assert.ok(MILESTONES[index] > MILESTONES[index - 1] * 2,
      'each milestone is far enough past the last that asks grow further apart, not closer');
  }

  assert.equal(due(0, fresh), 0, 'a new install is not asked');
  assert.equal(due(24, fresh), 0, 'nor one file short of the first milestone');
  assert.equal(due(25, fresh), 25, 'the first milestone comes due on the count');
  assert.equal(due(119, fresh), 25, 'and stays due until the next is reached');
  assert.equal(due(1000000, fresh), 1500,
    'someone arriving long past every milestone is asked once, for the highest');

  const dismissedFirst = { done: false, cleared: 25, askedAt: 0 };
  assert.equal(due(30, dismissedFirst), 0, 'a dismissed milestone does not come back');
  assert.equal(due(119, dismissedFirst), 0, 'nor at any count below the next one');
  assert.equal(due(120, dismissedFirst), 120, 'but the next milestone still comes round');

  assert.equal(due(1000000, { done: true, cleared: 25, askedAt: 0 }), 0,
    'following a link settles it at any count, for good');

  const justAsked = { done: false, cleared: 25, askedAt: Date.now() };
  assert.equal(due(1500, justAsked), 0, 'two asks cannot land in the same three weeks');
  assert.equal(due(1500, { done: false, cleared: 25, askedAt: Date.now() - 20 * DAY }), 0,
    'twenty days is not yet three weeks');
  assert.equal(due(1500, { done: false, cleared: 25, askedAt: Date.now() - 22 * DAY }), 1500,
    'and it comes due once the gap has passed');

  assert.equal(due(1500, null), 0, 'unreadable state is treated as nothing to ask');
  assert.equal(due(1500, undefined), 0);

  const brandNew = loadShared({ total: 1500 });
  assert.equal(await brandNew.NXTK.dueRatingMilestone(1500), 1500, 'a heavy new install is asked');
  brandNew.NXTK.markRatingAsked(1500);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(brandNew.store.nxtk_rating_state?.cleared, 1500, 'showing it records the milestone');
  assert.ok(brandNew.store.nxtk_rating_state?.askedAt > 0, 'and when it was shown');
  assert.equal(brandNew.store.nxtk_rating_state?.done, false, 'showing is not answering');

  const followed = loadShared({ total: 1500 });
  followed.NXTK.markRatingSettled();
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(followed.store.nxtk_rating_state?.done, true, 'following a link is recorded as done');

  // An install already asked under the old once-ever rule keeps that promise for the first
  // milestone, with its gap starting now, so upgrading never produces an ask on the spot.
  const upgraded = loadShared({ prompted: true, total: 1500 });
  assert.equal(await upgraded.NXTK.dueRatingMilestone(1500), 0,
    'an upgraded install is not asked straight away');

  const asked = await loadShared({ total: 1500 }).NXTK.prepareRatingPrompt();
  assert.equal(asked.milestone, 1500, 'the prompt is prepared for the milestone that came due');
  assert.match(asked.copy, /1500 files downloaded/, 'and its copy names the count');
  assert.match(asked.listing.reviewUrl, /^https:\/\//, 'with the listing it links to');
  assert.equal(await loadShared({ total: 3 }).NXTK.prepareRatingPrompt(), null,
    'and there is nothing to prepare below the first milestone');
}

// Every writer stores settings through the same bounds, so a value typed into a field can never
// reach storage out of range, and every rate-limit wait is computed the same way.
function settingLimitTests() {
  const { NXTK } = loadShared();
  const normalize = NXTK.normalizeSetting;
  assert.equal(normalize('NDC_pauseBetweenDownload', -5), 0, 'a negative pause is stored as none');
  assert.equal(normalize('NDC_pauseBetweenDownload', 99999), 600, 'and a huge one is capped');
  assert.equal(normalize('RequestTimeout', 1000), 15000, 'a timeout too short to reach Nexus is raised');
  assert.equal(normalize('RequestTimeout', 5000), 15000, 'and 5 s too: Nexus often takes longer (diagnostics issue #2)');
  assert.equal(normalize('CloseTabDelay', 1500.6), 1501, 'millisecond settings are whole numbers');
  assert.equal(normalize('NDC_downloadSpeed', 2.5), 2.5, 'the speed keeps its decimals');
  assert.equal(normalize('NDC_downloadMethod', 7), 1, 'the method is one of the two that exist');
  assert.equal(normalize('DownloadFolder', 'x'.repeat(300)).length, 100, 'the folder name is capped');
  assert.equal(normalize('AutoStartDownload', 'yes'), undefined, 'a value of the wrong type is refused');
  assert.equal(normalize('RequestTimeout', Number.NaN), undefined, 'and so is a number that is not one');
  assert.equal(normalize('NotASetting', 1), undefined, 'and a key that does not exist');

  assert.equal(NXTK.parseRetryAfterSeconds('120'), 120, 'Retry-After in seconds');
  assert.equal(NXTK.parseRetryAfterSeconds(''), null, 'no header, no answer');
  assert.equal(NXTK.parseRetryAfterSeconds('soon'), null, 'an unreadable header is ignored');
  assert.ok(NXTK.parseRetryAfterSeconds(new Date(Date.now() + 60000).toUTCString()) >= 58,
    'an HTTP date counts down to itself');
  assert.deepStrictEqual([1, 2, 3, 20].map((strike) => NXTK.rateLimitBackoffSeconds(strike)), [30, 60, 120, 600],
    'the backoff doubles up to its cap');
}

function ratingSurfaceTests() {
  // The deck's ask lives in the collection bundle.
  const ui = ['src/content/ui.js', 'src/content/ui-collection.js'].map((file) => fs.readFileSync(file, 'utf8')).join('\n');
  const popup = fs.readFileSync('src/popup/popup.js', 'utf8');

  for (const [label, source] of [['deck', ui], ['popup', popup]]) {
    assert.match(source, /prepareRatingPrompt/, `${label}: the shared helper decides whether to ask`);
    assert.match(source, /markRatingAsked/, `${label}: showing it records the milestone`);
    assert.match(source, /markRatingSettled/, `${label}: following a link settles it`);
    assert.match(source, /prompt\.starText/, `${label}: GitHub is offered beside the review`);
    assert.match(source, /prompt\.copy/, `${label}: the copy names the count`);
    assert.doesNotMatch(source, /wasRatingPrompted|markRatingPrompted/,
      `${label}: nothing is left on the once-ever helpers`);
  }

  assert.doesNotMatch(ui, /DECK_ASK_MIN_MODS/, 'the five-file collection floor is gone');
  assert.match(ui, /if \(finishedCount < 1 \|\|/, 'only that the run downloaded something');

  const shared = fs.readFileSync('src/lib/shared.js', 'utf8');
  const promptStart = shared.indexOf('async function prepareRatingPrompt(');
  const prompt = shared.slice(promptStart, shared.indexOf('\n  }\n', promptStart));
  assert.match(prompt, /dueRatingMilestone/, 'the milestone decides whether to ask');
  assert.match(prompt, /ratingStarCta/, 'GitHub is offered beside the review');
  assert.match(prompt, /ratingPromptCount/, 'the copy names the count');
  assert.doesNotMatch(shared, /function wasRatingPrompted|function markRatingPrompted/,
    'the old helpers are removed, not left to rot');
  assert.match(shared, /RATING_PROMPT_KEY/, 'but the old key is still read, for the migration');

  for (const locale of fs.readdirSync('src/_locales')) {
    const messages = JSON.parse(fs.readFileSync(`src/_locales/${locale}/messages.json`, 'utf8'));
    assert.match(messages.ratingPromptCount?.message || '', /\$1/, `${locale}: keeps the count`);
    assert.ok(messages.ratingStarCta?.message, `${locale}: has the GitHub action`);
    assert.equal(messages.ratingPrompt, undefined, `${locale}: the replaced string is gone`);
  }
}

async function activityTrailTests() {
  const { NXTK } = loadShared({ errors: [loggedError()] });

  let report = await NXTK.buildBugReport();
  assert.doesNotMatch(report, /Leading up to it/, 'no trail section when nothing was logged');

  NXTK.noteActivity('info', ['Auto manual: starting download']);
  NXTK.noteActivity('warn', ['Cloudflare blocked the extension request; using the native control.']);
  NXTK.noteActivity('error', [{ code: 'no_nmm_link', message: 'Nexus returned no Vortex link' }]);
  NXTK.noteActivity('info', ['']);

  report = await NXTK.buildBugReport();
  assert.match(report, /──────── Leading up to it ────────/, 'the trail is in the report');
  assert.match(report, /info\s+Auto manual: starting download/);
  assert.match(report, /warn\s+Cloudflare blocked/);
  assert.match(report, /error\s+no_nmm_link/, 'an error object is reduced to its code');
  assert.equal((report.match(/^\d\d:\d\d:\d\d /gm) || []).length, 3, 'blank lines are not recorded');

  // Secrets must not ride along in a breadcrumb.
  NXTK.noteActivity('warn', ['resolved https://premium-files.nexus-cdn.com/1/2/f.zip?key=SECRET&expires=9']);
  report = await NXTK.buildBugReport();
  assert.doesNotMatch(report, /SECRET/, 'a signed URL in a log line is stripped');

  for (let index = 0; index < 20; index += 1) NXTK.noteActivity('info', [`step ${index}`]);
  report = await NXTK.buildBugReport();
  const trailLines = (report.match(/^\d\d:\d\d:\d\d /gm) || []).length;
  assert.ok(trailLines <= 8, `the trail stays short (${trailLines} lines)`);
  assert.match(report, /step 19/, 'and keeps the most recent activity');
  assert.doesNotMatch(report, /step 0\b/, 'dropping the oldest');

  const result = await NXTK.buildReportIssueUrl({ code: 'no_nmm_link', userMessage: 'No link.' });
  assert.equal(result.complete, true, 'an ordinary report with a trail still fits the URL');
  assert.ok(result.url.length <= 7000, `url ${result.url.length} chars`);
}

// What the page check found is in the report, between the page context and the errors, and the
// report still fits the issue URL with it. A page check that throws costs the report nothing.
async function pageCheckSectionTests() {
  const section = [
    '──────── Nexus page check ────────',
    'Page:   file download page · checked 4s ago',
    'ok   sign-in state — signed in',
    'FAIL download control for this file — none of mod-file-download[file-id="2"], #slowDownloadButton, [data-download-url]',
    'Nexus build: build-2 (seen since 2026-10-02; before that build-1 from 2026-09-20)'
  ];
  let { NXTK } = loadShared({ errors: [loggedError()], pageCheck: { describe: () => section } });
  const report = await NXTK.buildBugReport();
  assert.match(report, /──────── Nexus page check ────────\nPage: {3}file download page/);
  assert.ok(report.indexOf('Nexus page check') < report.indexOf('Recent errors'), 'it comes before the error list');
  const result = await NXTK.buildReportIssueUrl({ code: 'no_download_url', userMessage: 'No link.' });
  assert.match(new URL(result.url).searchParams.get('report') || result.url, /FAIL download control/,
    'the issue form gets it too');
  assert.ok(result.url.length <= 7000, `url ${result.url.length} chars`);

  ({ NXTK } = loadShared({ pageCheck: { describe: () => { throw new Error('boom'); } } }));
  assert.doesNotMatch(await NXTK.buildBugReport(), /Nexus page check/, 'a failing page check is left out');
  ({ NXTK } = loadShared());
  assert.doesNotMatch(await NXTK.buildBugReport(), /Nexus page check/, 'and so is a missing one');
}

// The error pipeline: a bounded sanitizer, sanitized user messages, a throttle against storms and
// relay answers mapped to what a retry can and cannot fix.
async function errorPipelineTests() {
  const { NXTK } = loadShared();
  // Quadratic backtracking is bounded: 200 KB without whitespace used to take tens of seconds.
  for (const blob of ['a'.repeat(200000), `a@${'a.'.repeat(100000)}`, 'abc+'.repeat(50000)]) {
    const started = Date.now();
    NXTK.sanitizeDiagnosticText(blob, 300);
    assert.ok(Date.now() - started < 1000, 'large diagnostics are sanitized quickly');
  }
  // A secret the scan boundary cuts through is dropped, not kept half redacted. The long URL shrinks
  // once its query is removed, which would pull a half e-mail address into the visible text.
  const url = `https://www.nexusmods.com/p?x=${'z'.repeat(1070)}`;
  const cutEmail = NXTK.sanitizeDiagnosticText(`${url} jane.doe@example.com and more`, 300);
  assert.equal(cutEmail, 'https://www.nexusmods.com/p …');
  assert.doesNotMatch(cutEmail, /jane/);
  assert.equal(NXTK.sanitizeDiagnosticText(`${'word '.repeat(300)}x`, 400), 'word '.repeat(80), 'ordinary long text is only shortened');
  assert.equal(NXTK.sanitizeDiagnosticText('short token=abc', 300), 'short token=[redacted]', 'short text is unchanged in behaviour');
  // Every free-text field of a log entry is redacted and bounded, the user message included.
  const entry = NXTK.buildErrorEntry({ code: 'x', userMessage: `Failed for jane@example.com ${'m'.repeat(1000)}` });
  assert.doesNotMatch(entry.userMessage, /jane@example\.com/);
  assert.ok(entry.userMessage.length <= 300);

  // The throttle: one fault at most once per two seconds, and at most 20 entries a minute.
  let now = 0;
  const admit = NXTK.createErrorThrottle({ now: () => now });
  assert.equal(admit({ code: 'a', context: 'x' }), true);
  assert.equal(admit({ code: 'a', context: 'x' }), false, 'an immediate repeat is held back');
  assert.equal(admit({ code: 'a', context: 'y' }), true, 'a different fault is not');
  now += 2000;
  assert.equal(admit({ code: 'a', context: 'x' }), true, 'the same fault is admitted again later');
  let admitted = 3;
  for (let i = 0; i < 50; i += 1) if (admit({ code: 'storm', context: `c${i}` })) admitted += 1;
  assert.equal(admitted, 20, 'a burst is capped per minute');
  now += 60000;
  assert.equal(admit({ code: 'storm', context: 'late' }), true, 'and the cap resets');
  // Every unhandled rejection shares one code and context; where it was thrown tells two bugs apart.
  const rejection = (frame) => ({ code: 'unhandled_rejection', context: 'Unhandled extension promise', stack: `TypeError: x\n    at ext://content/${frame}` });
  assert.equal(admit(rejection('nnw.js:120:7')), true);
  assert.equal(admit(rejection('ndc.js:790:3')), true, 'a second, different rejection moments later is admitted');
  assert.equal(admit(rejection('nnw.js:120:7')), false, 'while the same one repeated is still held back');
  assert.equal(NXTK.stackFrameOf({ stack: 'Error\n    at chrome-extension://abcdef/content/ui.js:4:2' }), 'content/ui.js:4:2');
  assert.equal(NXTK.stackFrameOf({}), '');
  // recordError itself: a throwing loop sends a bounded number of messages.
  const page = loadShared();
  const messages = [];
  page.context.chrome.runtime.sendMessage = (message, callback) => { messages.push(message); callback?.(); };
  for (let i = 0; i < 500; i += 1) page.NXTK.recordError({ code: 'uncaught_exception', context: 'Uncaught at content/ui.js:1:1' });
  assert.equal(messages.length, 1, 'a fault thrown in a loop reaches the worker once');
  assert.equal(messages[0].type, 'ERROR_LOG_APPEND');

  // Relay answers.
  assert.equal(NXTK.relayFailure(503, ''), 'server_error', 'an unexplained 503 is worth a retry');
  assert.equal(NXTK.relayFailure(503, 'relay not configured'), 'not_configured');
  assert.equal(NXTK.relayFailure(429, 'upstream rate limited'), 'server_error', 'Discord being busy is not the user\'s quota');
  assert.equal(NXTK.relayFailure(429, 'rate limited'), 'rate_limited');
  assert.equal(NXTK.relayFailure(500, 'internal error'), 'server_error');
  const at = new Date(Date.now() + 120000).toUTCString();
  const dated = await NXTK.sendReportPayload({}, { fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({ error: 'rate limited' }), headers: { get: () => at } }) });
  assert.ok(dated.retryAfterSeconds >= 118 && dated.retryAfterSeconds <= 120, 'an HTTP-date Retry-After is understood');
}

// The popup, report, debug-log and setup pages had no handler for an uncaught error or an unhandled
// promise, so a fault there reached neither the error log nor an automatic report. Every one of them loads
// shared.js first, which now records them the way content/main.js does on a Nexus page.
async function extensionPageErrorTests() {
  const page = (url) => {
    const dom = new JSDOM('<!doctype html><body></body>', { url, runScripts: 'outside-only' });
    const w = dom.window;
    const sent = [];
    w.chrome = {
      runtime: {
        id: 'test-extension-id', lastError: null,
        getURL: (path = '') => `chrome-extension://test-extension-id/${path}`,
        getManifest: () => ({ version: '3.3.2' }),
        sendMessage: (message, callback) => { sent.push(message); callback?.(); }
      },
      i18n: { getMessage: () => '', getUILanguage: () => 'en' },
      storage: { local: { get: (_key, callback) => callback({}), set: (_values, callback) => callback?.() }, onChanged: { addListener() {} } }
    };
    w.eval(fs.readFileSync('src/lib/shared.js', 'utf8'));
    const logged = () => sent.filter((message) => message.type === 'ERROR_LOG_APPEND').map((message) => message.payload.entry);
    return { w, logged, close: () => dom.window.close() };
  };

  const popup = page('chrome-extension://test-extension-id/popup/popup.html');
  try {
    popup.w.dispatchEvent(new popup.w.ErrorEvent('error', {
      message: 'Uncaught TypeError: boom', filename: 'chrome-extension://test-extension-id/popup/popup.js', lineno: 5, colno: 7
    }));
    const rejection = new popup.w.Event('unhandledrejection');
    rejection.reason = new popup.w.Error('settings read failed');
    popup.w.dispatchEvent(rejection);
    const entries = popup.logged();
    assert.deepEqual(entries.map((entry) => entry.code), ['uncaught_exception', 'unhandled_rejection'], 'both are recorded');
    assert.match(entries[0].context, /popup\.html/, 'the page is named');
    assert.match(entries[0].stack, /ext:\/\/popup\/popup\.js:5:7/, 'an error with no stack keeps where it was thrown');
    assert.doesNotMatch(JSON.stringify(entries), /test-extension-id/, 'the installation id stays out');
  } finally {
    popup.close();
  }

  // On a Nexus page content/main.js has its own handlers; shared.js must not record the page's errors twice.
  const nexus = page('https://www.nexusmods.com/skyrimspecialedition/mods/1');
  try {
    nexus.w.dispatchEvent(new nexus.w.ErrorEvent('error', { message: 'x', filename: 'https://www.nexusmods.com/app.js', lineno: 1, colno: 1 }));
    assert.deepEqual(nexus.logged(), [], 'nothing is recorded from a Nexus page here');
  } finally {
    nexus.close();
  }

  // content/main.js: an error with no stack (a thrown string, a cross-script error) keeps its position.
  const main = fs.readFileSync('src/content/main.js', 'utf8');
  const handler = main.slice(main.indexOf("window.addEventListener('error'"), main.indexOf("window.addEventListener('unhandledrejection'"));
  assert.match(handler, /event\.error\?\.stack[^\n]*\|\|[^\n]*event\.filename[^\n]*event\.lineno[^\n]*event\.colno/,
    'the position stands in for a missing stack');
}

Promise.resolve()
  .then(reportContentTests)
  .then(pageCheckSectionTests)
  .then(issueUrlTests)
  .then(truncationTests)
  .then(emptyLogTests)
  .then(redactionTests)
  .then(storeReviewTests)
  .then(ratingFlagTests)
  .then(ratingSurfaceTests)
  .then(activityTrailTests)
  .then(settingLimitTests)
  .then(personalRedactionTests)
  .then(privateTextTests)
  .then(reportPayloadTests)
  .then(reportCanaryTests)
  .then(runPromptTests)
  .then(errorPipelineTests)
  .then(extensionPageErrorTests)
  .then(() => console.log('bug report builder behavior OK'))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
