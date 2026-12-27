// What each answer of Nexus does on a page: what is asked for the file, how it ends, and what the person reads.
// For one file sent to the browser and to Vortex (nnw.js), and for a collection sent to Vortex (ndc.js), where the
// second file always gets a good answer, so the table also says whether the run went on to it. One table, so that a
// change to one answer is seen beside the others. The browser's queue: response-matrix-worker-test.mjs.
import assert from 'node:assert/strict';
import { openCollection, openPage, vortexPage, generatorAnswer, until, wait, MOD_PAGE } from './helpers/nexus-page.mjs';

const CHALLENGE = '<html><head><title>Just a moment...</title></head><body><script>window._cf_chl_opt={cvId:"3"};</script></body></html>';
const SOME_PAGE = '<html><body><a href="/auth/sign_out">Log out</a><p>Welcome</p></body></html>';
const TOLD = 'told';
const PAGE = 'opens the file\'s page';
const never = () => new Promise(() => {});
const refused = () => new TypeError('Failed to fetch');
// Told from a refusal by the time it takes, which has to pass here: a timer could come after the page's own limit.
const dropped = () => {
  for (const end = performance.now() + 1; performance.now() < end;);
  return refused();
};

// "page page link" as asked, a long row as its length.
const askedFor = (page, isOurs = () => true) => {
  const kinds = page.requests.filter(({ url }) => isOurs(url))
    .map(({ url }) => (/GenerateDownloadUrl/.test(url) ? 'link' : /\/api\/files\//.test(url) ? 'route' : 'page'));
  return kinds.length > 4 && new Set(kinds).size === 1 ? `${kinds[0]} x${kinds.length}` : kinds.join(' ');
};

async function single(answer, { toVortex, ...options }) {
  const page = openPage({ speed: 100, ...options, settings: { DebugLogs: true, ...options.settings }, answer });
  page.w.NXTK.waitForProtocolHandoff = async () => true;
  await page.w.NexusExt.NNW.init();
  const button = page.add(`<a href="${MOD_PAGE}?tab=files&amp;file_id=101${toVortex ? '&amp;nmm=1' : ''}">Download</a>`);
  page.click(button);
  const dialog = () => page.shown.find(({ kind }) => kind === 'dialog');
  const ends = () => (dialog() ? 'told' : page.sent('DOWNLOAD_START').length ? 'starts'
    : page.shown.some(({ text }) => text === 'Sent to Vortex') ? 'sent' : /^Opening file page/.test(button.textContent) ? 'opens the file\'s page' : '');
  await until(ends, 'the click ends', 8000);
  await wait(20);
  const seen = { asked: askedFor(page), ends: ends(), reads: dialog() ? page.w.NexusExt.Errors.displayText(dialog().error).message : '' };
  // The debug log says how the attempt ended, whichever way it did.
  const last = seen.ends === PAGE ? /^(?:challenge|page)$/ : { [TOLD]: /^failed$/, starts: /^start$/, sent: /^hand-off$/ }[seen.ends];
  assert.match(page.steps().at(-1)[0], last, `the last line of the attempt: ${page.steps().at(-1).join(' ')}`);
  page.close();
  return seen;
}

async function collection(answer, options) {
  const page = openCollection({ speed: 5000, ...options, answer: (url, init, count) => {
    const [, modId, fileId] = /mods\/(\d+)\?.*file_id=(\d+)/.exec(url) || [];
    return fileId === '102' ? { body: vortexPage(fileId, modId) } : answer(url, init, count);
  } });
  const run = page.run();
  await until(() => page.outcome || page.status === 'paused', 'the run ends or pauses', 12000);
  const paused = !page.outcome;
  if (paused) page.ndc.stopDownload();
  await run;
  const [first, second] = [page.requests.filter(({ url }) => /file_id=101/.test(url)), page.requests.filter(({ url }) => /file_id=102/.test(url))];
  const { sent = [], skipped = [], failed = [] } = page.summary || {};
  const was = [[sent, 'sent'], [skipped, 'skipped'], [failed, 'failed']].find(([list]) => list.some(({ name }) => name === 'File 101.7z'))?.[1];
  const seen = {
    asked: askedFor(page, (url) => /file_id=101|\/api\/files\//.test(url)),
    ends: paused ? 'paused' : second.length ? `${was}, next file` : `stopped: ${page.outcome}`,
    reads: page.logs.join('\n'),
    waits: first.slice(1).map(({ at }, i) => Math.round((at - first[i].at) / 1000)),
    checkPage: page.sent('OPEN_CHECK_PAGE')[0]?.payload.url || ''
  };
  page.close();
  return seen;
}

const ANSWERS = [
  // [the answer, for a browser download, for Vortex, for a collection to Vortex, what the person reads]
  ['401', () => ({ status: 401 }), ['link', TOLD], ['page', TOLD], ['page', 'stopped: requires_login'], /not signed in/],
  ['403', () => ({ status: 403, body: 'Forbidden' }), ['link page link', TOLD], ['page', TOLD], ['page page', 'failed, next file'], /denied access/],
  ['403 with a word of moderation in its footer', () => ({ status: 403, body: '<html><body><h1>Forbidden</h1><a href="/moderation">Moderation policy</a></body></html>' }),
    ['link page link', TOLD], ['page', TOLD], ['page page', 'failed, next file'], /denied access/],
  ['404', () => ({ status: 404 }), ['link page', TOLD], ['page', TOLD], ['page', 'skipped, next file'], /not found/],
  ['410', () => ({ status: 410 }), ['link page', TOLD], ['page', TOLD], ['page', 'skipped, next file'], /not found/],
  ['429', () => ({ status: 429 }), ['link', TOLD], ['page', TOLD], ['page x13', 'paused'], /limiting downloads/, /keeps asking to slow down/],
  ['429 with Retry-After', () => ({ status: 429, headers: { 'Retry-After': '240' } }), ['link', TOLD], ['page', TOLD], ['page x13', 'paused'], /limiting downloads/, /keeps asking to slow down/],
  ['500', () => ({ status: 500 }), ['link page link', TOLD], ['page', TOLD], ['page page', 'failed, next file'], /having problems/],
  ['503', () => ({ status: 503 }), ['link page link', TOLD], ['page', TOLD], ['page x14', 'stopped: error'], /having problems/],
  ['no answer in time', never, ['link page link', TOLD], ['page', TOLD], ['page x14', 'stopped: error'], /took too long/],
  ['offline', refused, ['link page link', TOLD], ['page', TOLD], ['page x14', 'stopped: error'], /appear to be offline/, null, { online: false }],
  ['a dropped connection', dropped, ['link page link', TOLD], ['page', TOLD], ['page x14', 'stopped: error'], /Could not reach Nexus/],
  ['a request the browser refuses', refused, ['link page link', TOLD], ['page', TOLD], ['page page', 'failed, next file'], /browser stopped the request/, null, { speed: 1 }],
  ['a redirect to the sign-in page', () => ({ body: '<form>Email</form>', finalUrl: 'https://users.nexusmods.com/auth/sign_in' }),
    ['link', TOLD], ['page', TOLD], ['page', 'stopped: requires_login'], /not signed in/],
  ['a page instead of the link', () => ({ body: SOME_PAGE }), ['link page link', PAGE], ['page', TOLD], ['page page', 'failed, next file'], /did not give a Vortex link/],
  ['an empty answer', () => ({ body: '' }), ['link page link', PAGE], ['page', TOLD], ['page page', 'failed, next file'], /did not give a Vortex link/],
  ['a browser check, answered 403', () => ({ status: 403, body: CHALLENGE }), ['link', PAGE], ['page', PAGE], ['page', 'stopped: blocked'], /browser verification/],
  ['a browser check, answered 200', () => ({ body: CHALLENGE }), ['link', PAGE], ['page', PAGE], ['page', 'stopped: blocked'], /browser verification/],
  ['a browser check named by its header', () => ({ status: 503, headers: { 'Cf-Mitigated': 'challenge' } }), ['link', PAGE], ['page', PAGE], ['page', 'stopped: blocked'], /browser verification/]
];

for (const [label, answer, browser, vortex, run, words, runWords = null, options = {}] of ANSWERS) {
  for (const [toVortex, expected] of [[false, browser], [true, vortex]]) {
    const where = `${label}, one file to ${toVortex ? 'Vortex' : 'the browser'}`;
    const seen = await single(answer, { toVortex, ...options });
    assert.deepEqual([seen.asked, seen.ends], expected, where);
    if (seen.ends === TOLD) assert.match(seen.reads, words, where);
  }
  const where = `${label}, a collection to Vortex`;
  const seen = await collection(answer, options);
  assert.deepEqual([seen.asked, seen.ends], run, where);
  assert.match(seen.reads, runWords || words, where);
  // The clock runs 5000 times faster, so only roughly: 240 s each time, or from 30 s up to 600 s.
  if (/Retry-After/.test(label)) assert.ok(seen.waits.every((seconds) => seconds > 200), `${where}: never before its time (${seen.waits})`);
  else if (label === '429') assert.ok(seen.waits.at(-1) > 500, `${where}: each wait longer (${seen.waits})`);
  assert.equal(seen.checkPage, /browser check/.test(label) ? 'https://www.nexusmods.com/skyrimspecialedition/mods/201' : '', `${where}: the page to complete it on`);
}

// The answers that do bring a file.
assert.deepEqual(await single(generatorAnswer, {}), { asked: 'link', ends: 'starts', reads: '' });
assert.deepEqual(await single(() => ({ body: vortexPage(101) }), { toVortex: true }), { asked: 'page', ends: 'sent', reads: '' });
const once = await collection((_url, _init, count) => (count === 1 ? { status: 429 } : { body: vortexPage(101, 201) }), {});
assert.deepEqual([once.asked, once.ends], ['page page', 'sent, next file'], 'a limit that passes costs one wait and no file');
// Signed out half-way: at the page after the generator, and at the download route a file's page points to.
const uid = 1704 * 2 ** 32 + 101;
const route = `<mod-download-modal file='${JSON.stringify({ uid, vortexDownloadUrl: `https://www.nexusmods.com/api/files/${uid}/download?nmm=1` })}'></mod-download-modal>`;
const atPage = await single((url) => ({ status: /GenerateDownloadUrl/.test(url) ? 500 : 401 }), {});
const atRoute = (url) => (/\/api\/files\//.test(url) ? { status: 401 } : { body: route });
for (const [seen, expected] of [
  [atPage, ['link page', TOLD]],
  [await single(atRoute, { toVortex: true }), ['page route', TOLD]],
  [await collection(atRoute, {}), ['page route', 'stopped: requires_login']]
]) {
  assert.deepEqual([seen.asked, seen.ends], expected, 'a 401 at a later step');
  assert.match(seen.reads, /not signed in/);
}
// With "open the page for a browser check" off, the person is told instead.
for (const toVortex of [false, true]) {
  const seen = await single(() => ({ status: 403, body: CHALLENGE }), { toVortex, settings: { CloudflareFallback: false } });
  assert.deepEqual([seen.asked, seen.ends], [toVortex ? 'page' : 'link', TOLD]);
  assert.match(seen.reads, /browser verification/);
}

console.log(`answers on a page OK (${ANSWERS.length} of Nexus, each three ways)`);
process.exit(0);
