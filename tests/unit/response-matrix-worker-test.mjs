// What each answer of Nexus, and each end of a file's transfer, does to a collection the browser downloads:
// what is asked, how the run stands afterwards, and what the person reads. One table, so that a change to one
// answer is seen beside the others. The same answers on a page (single downloads, Vortex): response-matrix-test.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {
  context, NXTK, noop, storageSetLocal, readNdcJob, advanceNdcJob, handleNdcDownloadTerminal, NDC_JOBS_KEY
} from './helpers/background-harness.mjs';

const { chrome } = global;
context.window = { addEventListener: noop };
vm.runInContext(fs.readFileSync('src/content/errors.js', 'utf8'), context);
const { Errors } = context.window.NexusExt;

const SIGNED_IN = '<a href="/auth/sign_out">Log out</a>';
const CHALLENGE = '<html><head><title>Just a moment...</title></head><body><script>window._cf_chl_opt={cvId:"3"};</script></body></html>';
const LINK = 'https://cf-files.nexus-cdn.com/1704/1/File-1.7z?md5=a&expires=1';
const GOOD = { page: { body: SIGNED_IN }, link: { body: JSON.stringify({ url: LINK }) } };
const GONE = new TypeError('Failed to fetch');
const TIMED_OUT = Object.assign(new Error('The operation was aborted.'), { timedOut: true });
const items = [1, 2].map((fileId) => ({ fileId, historyId: String(fileId), gameId: '1704', name: `File ${fileId}.7z`,
  pageUrl: `https://www.nexusmods.com/skyrimspecialedition/mods/${fileId}`, sizeKb: 4000 }));

const saved = { fetch: context.fetch, setTimeout: context.setTimeout, tabs: { ...chrome.tabs }, alarms: chrome.alarms,
  downloads: chrome.downloads, retryDelayMs: NXTK.retryDelayMs, queueItemGapMs: NXTK.queueItemGapMs };
let run = 0;

// The first file gets the given answers and the second one good ones, so the table also says whether the run
// went on to it. ends: how the browser says each download of the first file ended.
async function play({ answers = {}, ends = [] }) {
  const id = `matrix-${run += 1}`;
  const asked = [];
  const told = [];
  const started = [];
  const records = new Map();
  NXTK.retryDelayMs = () => 0;
  NXTK.queueItemGapMs = () => 0;
  chrome.alarms = { create: noop, clear: noop };
  chrome.tabs.sendMessage = (_tab, message, callback) => { told.push(structuredClone(message)); callback?.(); };
  chrome.downloads = {
    download: (_options, callback) => {
      started.push((asked.at(-1) || '').split(' ')[1]);
      records.set(started.length, { id: started.length, state: 'in_progress', filename: `/d/File-${started.length}.7z` });
      callback(started.length);
    },
    search: ({ id: wanted }, callback) => callback(records.has(wanted) ? [structuredClone(records.get(wanted))] : []),
    cancel: (_id, callback) => callback?.(),
    removeFile: (wanted, callback) => { records.get(wanted).exists = false; callback?.(); },
    erase: ({ id: wanted }, callback) => { records.delete(wanted); callback?.([wanted]); }
  };
  context.fetch = async (url, { body = '', signal } = {}) => {
    const step = /GenerateDownloadUrl/.test(url) ? 'link' : 'page';
    const file = step === 'link' ? /fid=(\d+)/.exec(body)[1] : /mods\/(\d+)/.exec(url)[1];
    asked.push(`${step} ${file}`);
    const answer = (file === '1' && answers[step]) || GOOD[step];
    if (answer === TIMED_OUT) await new Promise((resolve) => signal.addEventListener('abort', resolve));
    if (answer instanceof Error) throw answer;
    const { status = 200, headers = {}, redirect = '' } = answer;
    return { ok: status < 300, status, url: redirect || url, text: async () => answer.body || '', headers: { get: (name) => headers[name] || '' } };
  };
  // The only waits left are the request timer's (30 s) and the ones between two looks at a download's record.
  context.setTimeout = (callback, ms, ...args) => saved.setTimeout(callback, Math.min(ms, 1), ...args);
  await storageSetLocal(NXTK.ERROR_LOG_KEY, []);
  await storageSetLocal('nxtk_ndc_rate_limit', null);
  await storageSetLocal(`nxtk_ndc_items:${id}`, items);
  await storageSetLocal(NDC_JOBS_KEY, { [id]: { id, tabId: 7, gameId: '1704', collectionId: 'matrix', type: 'all', itemCount: 2,
    index: 0, completed: 0, failed: [], skipped: [], status: 'running', activeDownloadId: null, createdAt: Date.now(), updatedAt: Date.now() } });
  await advanceNdcJob(id);
  for (const { state = 'interrupted', error = null, ...record } of ends) {
    const { activeDownloadId } = await readNdcJob(id);
    Object.assign(records.get(activeDownloadId), { state, error, ...record });
    await handleNdcDownloadTerminal(activeDownloadId, state, error);
    await advanceNdcJob(id);
  }
  const job = await readNdcJob(id);
  const last = (type, more = () => true) => told.filter((message) => message.type === type && more(message)).at(-1);
  const failed = last('NXT_NDC_PROGRESS', (message) => message.itemState === 'failed');
  const skipped = last('NXT_NDC_PROGRESS', (message) => message.itemState === 'skipped');
  const done = last('NXT_NDC_DONE');
  const waiting = job.waitingUntil > Date.now() ? last('NXT_NDC_WAITING') : null;
  const code = done?.error || done?.outcome || failed?.error || skipped?.error || (waiting?.reason === 'rate_limited' ? 'rate_limited' : waiting ? 'network_error' : '');
  return {
    asked: asked.filter((step) => step.endsWith(' 1')).map((step) => step.split(' ')[0]).join(' '),
    downloads: started.filter((file) => file === '1').length,
    ends: done ? `stopped: ${job.status}` : waiting ? `waits (${waiting.reason})` : failed ? 'failed, next file' : skipped ? 'skipped, next file' : `runs, file ${job.index + 1}`,
    waits: waiting ? Math.round((job.waitingUntil - Date.now()) / 1000) : 0,
    reads: code ? Errors.textOfCode(code, failed?.errorStatus)?.message : '',
    checkPage: done?.checkPageUrl || ''
  };
}

const THRICE = 'page link page link page link';
const NEXUS_ANSWERS = [
  // [the answer, where it comes, what is asked for the file, how the run stands, what the person reads]
  ['a link', {}, 'page link', 'runs, file 1', ''],
  ['401', { page: { status: 401 } }, 'page', 'stopped: requires_login', /not signed in/],
  ['401 for the link', { link: { status: 401 } }, 'page link', 'stopped: requires_login', /not signed in/],
  ['403', { page: { status: 403, body: 'Forbidden' } }, 'page page page', 'failed, next file', /denied access/],
  ['403 for the link', { link: { status: 403, body: 'Forbidden' } }, THRICE, 'failed, next file', /denied access/],
  ['404', { page: { status: 404 } }, 'page', 'skipped, next file', /hidden or removed/],
  ['404 for the link', { link: { status: 404 } }, 'page link', 'skipped, next file', /not found/],
  ['429', { page: { status: 429 } }, 'page', 'waits (rate_limited)', /limiting downloads/],
  ['429 with Retry-After', { link: { status: 429, headers: { 'Retry-After': '240' } } }, 'page link', 'waits (rate_limited)', /limiting downloads/],
  ['500', { page: { status: 500 } }, 'page page page', 'failed, next file', /having problems/],
  ['500 for the link', { link: { status: 500 } }, THRICE, 'failed, next file', /having problems/],
  ['503', { page: { status: 503 } }, 'page page page', 'waits (network)', /reach Nexus/],
  ['503 for the link', { link: { status: 503 } }, THRICE, 'waits (network)', /reach Nexus/],
  ['no answer in time', { page: TIMED_OUT }, 'page page page', 'waits (network)', /reach Nexus/],
  ['no connection', { page: GONE }, 'page page page', 'waits (network)', /reach Nexus/],
  ['a redirect to the sign-in page', { page: { redirect: 'https://users.nexusmods.com/auth/sign_in', body: '<form>Email</form>' } }, 'page',
    'stopped: requires_login', /not signed in/],
  ['a page instead of the link', { link: { body: `<html><body>${SIGNED_IN}<p>Welcome</p></body></html>` } }, THRICE, 'failed, next file', /did not give a download link/],
  ['an empty list', { link: { body: '[]' } }, THRICE, 'failed, next file', /did not give a download link/],
  ['an empty answer', { link: { body: '' } }, THRICE, 'failed, next file', /did not give a download link/],
  ['a browser check, answered 403', { page: { status: 403, body: CHALLENGE } }, 'page', 'stopped: error', /browser verification/],
  ['a browser check, answered 200', { link: { body: CHALLENGE } }, 'page link', 'stopped: error', /browser verification/],
  ['a browser check named by its header', { page: { status: 503, headers: { 'Cf-Mitigated': 'challenge' } } }, 'page', 'stopped: error', /browser verification/]
];

const interrupted = (error) => ({ error });
const saves = (bytes, mime = 'application/x-7z-compressed', declared = bytes) => ({ state: 'complete', bytesReceived: bytes, fileSize: bytes, totalBytes: declared, mime });
const WHOLE = 4000 * 1024;
const TRANSFER_ENDS = [
  // [what the browser says, for each try, downloads started for the file, how the run stands, what the person reads]
  ['the whole file', [saves(WHOLE)], 1, 'runs, file 2', ''],
  ['401 from the file server', [interrupted('SERVER_UNAUTHORIZED')], 2, 'runs, file 1', ''],
  ['403 from the file server, an expired link', [interrupted('SERVER_FORBIDDEN'), interrupted('SERVER_FORBIDDEN')], 2, 'failed, next file', /stopped before the whole file/],
  ['404 from the file server', [interrupted('SERVER_BAD_CONTENT'), interrupted('SERVER_BAD_CONTENT')], 2, 'failed, next file', /stopped before the whole file/],
  ['a dropped connection', [interrupted('NETWORK_DISCONNECTED'), interrupted('NETWORK_TIMEOUT'), interrupted('NETWORK_FAILED')], 3, 'failed, next file', /stopped before the whole file/],
  ['a dropped connection, then the whole file', [interrupted('NETWORK_FAILED'), saves(WHOLE)], 2, 'runs, file 2', ''],
  ['a page saved as the file', [saves(9000, 'text/html'), saves(9000, 'text/html')], 2, 'failed, next file', /a page instead of the file/],
  ['an empty file', [saves(0), saves(0)], 2, 'failed, next file', /an empty file/],
  ['half a file', [saves(WHOLE / 2, undefined, WHOLE), saves(WHOLE / 2, undefined, WHOLE)], 2, 'failed, next file', /stopped before the whole file/],
  ['a full disk', [interrupted('FILE_NO_SPACE')], 1, 'stopped: error', /disk may be full/],
  ['an antivirus', [interrupted('FILE_VIRUS_INFECTED')], 1, 'failed, next file', /antivirus blocked/],
  ['canceled in the browser', [interrupted('USER_CANCELED')], 1, 'skipped, next file', /canceled in the browser/]
];

const reads = (seen, expected, label) => (expected ? assert.match(seen.reads, expected, label) : assert.equal(seen.reads, '', label));
try {
  await new Promise((resolve) => setTimeout(resolve, 0)); // the worker looks for unfinished runs as it starts
  for (const [label, answers, asked, ends, words] of NEXUS_ANSWERS) {
    const seen = await play({ answers });
    assert.deepEqual([seen.asked, seen.ends], [asked, ends], label);
    reads(seen, words, label);
    assert.equal(seen.downloads, label === 'a link' ? 1 : 0, `${label}: nothing is downloaded without a link`);
    if (/browser check/.test(label)) assert.equal(seen.checkPage, items[0].pageUrl, `${label}: the page to complete it on`);
    if (/Retry-After/.test(label)) assert.ok(seen.waits >= 239 && seen.waits <= 300, `${label}: ${seen.waits} s`);
    else if (/^waits \(rate/.test(ends)) assert.ok(seen.waits >= 30, `${label}: ${seen.waits} s`);
  }
  for (const [label, ends, downloads, stands, words] of TRANSFER_ENDS) {
    const seen = await play({ ends });
    assert.deepEqual([seen.downloads, seen.ends], [downloads, stands], label);
    reads(seen, words, label);
  }
} finally {
  Object.assign(context, { fetch: saved.fetch, setTimeout: saved.setTimeout });
  Object.assign(chrome, { tabs: saved.tabs, alarms: saved.alarms, downloads: saved.downloads });
  Object.assign(NXTK, { retryDelayMs: saved.retryDelayMs, queueItemGapMs: saved.queueItemGapMs });
}
console.log(`answers in the browser queue OK (${NEXUS_ANSWERS.length} of Nexus, ${TRANSFER_ENDS.length} of the browser)`);
