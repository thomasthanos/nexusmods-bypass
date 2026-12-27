// Offline tests for src/debug-page/debug-view.js (filters, attempts, counts, problems, export).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

// The reader's time zone is not the export's: a page that wrote UTC where local time belongs shows here.
process.env.TZ = 'Europe/Athens';

// debug-view.js is a page script that also exports itself the CommonJS way, for these tests.
const V = createRequire(import.meta.url)('../../src/debug-page/debug-view.js');

const log = [
  { at: Date.UTC(2026, 9, 12, 16, 0, 0, 5), level: 'debug', page: 'mod', text: 'page check ok' },
  { at: Date.UTC(2026, 9, 12, 16, 0, 1), level: 'info', page: 'collection', text: 'queue started', run: 'A-7K2F', stage: 'run', dest: 'browser' },
  { at: Date.UTC(2026, 9, 12, 16, 0, 2), level: 'warn', page: 'mod-file', text: 'Slow API reply', run: 'A-9QQQ' },
  { at: Date.UTC(2026, 9, 12, 16, 0, 3), level: 'error', page: 'collection', text: 'file 42 failed: timeout', run: 'A-7K2F', stage: 'failed', ms: 1205, dest: 'browser' },
  { at: 'bad', level: 'nonsense', text: 42 }
];
const texts = (options) => V.filterEntries(log, options).map((e) => e.text);
assert.equal(texts().length, 5, 'all by default');
assert.deepEqual(texts({ levels: ['debug'] }), ['page check ok'], 'a level is that level, and not all above it');
assert.deepEqual(texts({ levels: ['warn', 'error'] }), ['Slow API reply', 'file 42 failed: timeout'], 'several at once');
assert.equal(texts({ levels: ['info'] }).length, 2, 'an unknown level is treated as info');
assert.deepEqual(texts({ query: 'SLOW' }), ['Slow API reply'], 'search is case-insensitive');
assert.deepEqual(texts({ query: 'collection' }), ['queue started', 'file 42 failed: timeout'], 'and looks at the page');
assert.deepEqual(texts({ query: '1205' }), ['file 42 failed: timeout'], 'and at the step a line shows');
assert.deepEqual(texts({ run: 'A-7K2F' }), ['queue started', 'file 42 failed: timeout'], 'one attempt on its own');
assert.deepEqual(texts({ run: 'A-7K2F', levels: ['error'], page: 'collection' }), ['file 42 failed: timeout'], 'filters add up');
assert.equal(V.filterEntries(null).length, 0);
assert.deepEqual(V.countByLevel(log), { debug: 1, info: 2, warn: 1, error: 1 });
assert.deepEqual(V.getComponents(log), ['collection', 'mod', 'mod-file']);
assert.deepEqual(V.getRuns(log).map(({ run, at, problems }) => [run, at, problems]), [['A-9QQQ', log[2].at, 1], ['A-7K2F', log[1].at, 1]],
  'the attempts, latest first, from when each began');
assert.equal(V.formatTime(log[0].at), '19:00:00.005', 'the reader sees their own time');
assert.equal(V.formatTime(NaN), '--:--:--');
assert.equal(V.stepText(log[3]), 'failed · 1205 ms · browser');
assert.equal(V.stepText(log[0]), '');

// A recorded error in words: what failed and why, then what to do.
const words = { queueFile: 'A file of a collection was not downloaded.', fault: 'Something went wrong.', faultFix: 'Send a bug report.' };
const known = { timeout: { message: 'Nexus took too long.', recovery: 'Retry.' }, NETWORK_FAILED: { message: 'It stopped early.', recovery: 'Retry it.' },
  requires_login: { message: 'You are not signed in.', recovery: 'Sign in.' }, aborted: { message: 'Canceled.', recovery: '' } };
const textOf = (code, status) => (code === 'page_request_failed' && status === 403 ? { message: 'Access denied.', recovery: 'Check the page.' } : known[code] || null);
const problem = (entry) => V.problemOf(entry, { textOf, words });
assert.deepEqual(problem({ code: 'queue_item_failed', causeCode: 'timeout' }), { text: 'A file of a collection was not downloaded. Nexus took too long.', fix: 'Retry.' });
assert.deepEqual(problem({ code: 'queue_item_failed', causeCode: 'page_request_failed', status: 403 }), { text: 'A file of a collection was not downloaded. Access denied.', fix: 'Check the page.' }, 'the status says which reason it was');
assert.deepEqual(problem({ code: 'queue_item_failed', causeCode: 'odd_code' }), { text: 'A file of a collection was not downloaded.', fix: 'Send a bug report.' });
assert.deepEqual(problem({ code: 'download_stopped', causeCode: 'NETWORK_FAILED' }), { text: 'It stopped early.', fix: 'Retry it.' });
assert.deepEqual(problem({ code: 'requires_login' }), { text: 'You are not signed in.', fix: 'Sign in.' });
assert.deepEqual(problem({ code: 'aborted' }), { text: 'Canceled.', fix: '' }, 'nothing to do is not a bug report');
assert.deepEqual(problem({ code: 'uncaught_exception' }), { text: 'Something went wrong.', fix: 'Send a bug report.' });
const entry = { at: log[3].at, code: 'queue_item_failed', causeCode: 'timeout', status: 504, run: 'A-7K2F', context: 'Downloading queued file 42', technicalMessage: 'page HTTP 504' };
assert.equal(V.problemLine(entry, 'E-180xtvn'), 'E-180xtvn | queue_item_failed/timeout | HTTP 504 | A-7K2F | Downloading queued file 42 | page HTTP 504');

const shown = V.filterEntries(log, { levels: ['warn', 'error'] });
const extra = { version: '2.10.2', browser: 'Chrome 148', problems: [{ at: entry.at, line: V.problemLine(entry, 'E-180xtvn') }] };
const txt = V.exportText(shown, { ...extra, lineText: (e) => `<${e.run}> ${e.text}` });
assert.match(txt, /^NexusMods Bypass 2\.10\.2 debug log — 2 entries\nChrome 148, times in UTC\n/, 'version and browser come first');
assert.match(txt, /\nRecent problems\n2026-10-12T16:00:03\.000Z E-180xtvn \| queue_item_failed\/timeout/);
assert.match(txt, /2026-10-12T16:00:03\.000Z ERROR \[collection\] <A-7K2F> file 42 failed: timeout/, 'in UTC, with the step in front');
const json = JSON.parse(V.exportJson(shown, extra));
assert.deepEqual([json.app, json.version, json.browser, json.problems.length, json.entries.length], ['nexusmods-bypass', '2.10.2', 'Chrome 148', 1, 2]);
assert.deepEqual(json.entries[1], { at: '2026-10-12T16:00:03.000Z', level: 'error', page: 'collection', text: 'file 42 failed: timeout', run: 'A-7K2F', stage: 'failed', dest: 'browser', ms: 1205 });
console.log('debug view behavior OK');
