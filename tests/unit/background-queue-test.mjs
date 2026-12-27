// Collection jobs: job state and its write queue, start, stop and resume, outages, rate limits, Cloudflare
// streaks, full disks, history and restarts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {
  noop, finishCallback, messageListeners, tabRemovedListeners, context, NXTK, jobFailureCount, ndcScopeKey, sanitizeNdcJobItem,
  mutateNdcJob, readNdcJob, saveNdcJob, storageSetLocal, storageGetLocal, enqueueStorageTask, advanceNdcJob,
  processNdcJob, NDC_JOBS_KEY, writeQueues, NDC_QUEUE_HANDLERS, STORAGE_HISTORY_KEY,
  handleNdcDownloadTerminal, DOWNLOAD_HANDLERS
} from './helpers/background-harness.mjs';

// The worker waits after a file it did not download before asking about the next (NXTK.queueItemGapMs).
// These suites check what a run does, not how long it takes, so each wait is noted instead of slept.
const queueGaps = [];
NXTK.queueItemGapMs = (code) => { queueGaps.push(String(code || '')); return 0; };

// The Nexus API answers pages keep for their next visit (content/nexus-api.js) are swept on browser
// startup and on install: an expired collection answer stayed in storage until another pushed it out.
async function expiredApiAnswersAreSwept() {
  const now = 5_000_000;
  const stored = {
    'rev:fresh:1': { text: 'a', at: 1, expires: now + 60_000 },
    'rev:old:2': { text: 'b'.repeat(1000), at: 1, expires: now - 1 },
    'rev:legacy:3': { text: 'c', at: 1 },
    'mods:x': { text: 'd', at: 1 }
  };
  await storageSetLocal('nxtk_api_cache', stored);
  context.pruneExpiredApiCache(stored, now);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const kept = await storageGetLocal('nxtk_api_cache', null);
  assert.deepEqual(Object.keys(kept).sort(), ['mods:x', 'rev:fresh:1'], 'expired and legacy revision answers go, live ones stay');
  context.pruneExpiredApiCache({ 'rev:old:2': stored['rev:old:2'] }, now);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(await storageGetLocal('nxtk_api_cache', null), null, 'a cache with nothing left is removed');
  context.pruneExpiredApiCache(undefined, now);
  context.pruneExpiredApiCache(['not', 'an', 'object'], now);
}

async function jobStateBehaviour() {
  const jobId = 'testjob-000001';
  await storageSetLocal(NDC_JOBS_KEY, {
    [jobId]: {
      id: jobId, tabId: 7, gameId: '1', collectionId: 'c', type: 'all',
      itemCount: 10, index: 5, completed: 5, failed: [], status: 'running',
      activeDownloadId: 42, createdAt: Date.now(), updatedAt: Date.now()
    }
  });

  const stale = await readNdcJob(jobId);
  assert.equal(stale.index, 5);

  await mutateNdcJob(jobId, (current) => {
    current.index = 6;
    current.completed = 6;
    current.activeDownloadId = 99;
  });

  await mutateNdcJob(jobId, (current) => { current.tabId = 13; });

  const after = await readNdcJob(jobId);
  assert.equal(after.index, 6, 'a later targeted write must not roll index back');
  assert.equal(after.completed, 6, 'completed must not roll back either');
  assert.equal(after.activeDownloadId, 99, 'the in-flight download must not be orphaned');
  assert.equal(after.tabId, 13, 'the field that was actually mutated is applied');

  stale.tabId = 21;
  await saveNdcJob(stale);
  const clobbered = await readNdcJob(jobId);
  assert.equal(clobbered.index, 5, 'saveNdcJob still writes the whole snapshot, so it is not for read-modify-write');

  assert.equal(await mutateNdcJob('testjob-absent1', () => {}), null, 'mutating a missing job is a no-op');
}

async function writeQueueRelease() {
  const before = writeQueues.size;
  await enqueueStorageTask('nxtk_ndc_items:job-a', async () => 'a');
  await enqueueStorageTask('nxtk_ndc_items:job-b', async () => 'b');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(writeQueues.size, before, 'settled keys must be released');

  const order = [];
  const slow = enqueueStorageTask('k', async () => { await new Promise((r) => setTimeout(r, 5)); order.push(1); });
  const fast = enqueueStorageTask('k', async () => { order.push(2); });
  await Promise.all([slow, fast]);
  assert.deepEqual(order, [1, 2], 'tasks on one key stay serialised');
}

// A queue whose item list disappeared must fail loudly: reporting it as
// finished would clear the collection history for files never downloaded.
async function missingQueueItemsBehaviour() {
  const jobId = 'testjob-noitems';
  await storageSetLocal(STORAGE_HISTORY_KEY, { 1704: { 'a-collection': { all: ['42'] } } });
  await storageSetLocal(NDC_JOBS_KEY, {
    [jobId]: {
      id: jobId, tabId: 7, gameId: '1704', collectionId: 'a-collection', type: 'all',
      itemCount: 3, index: 0, completed: 0, failed: [], status: 'running',
      activeDownloadId: null, createdAt: Date.now(), updatedAt: Date.now()
    }
  });

  assert.equal(await advanceNdcJob(jobId), null, 'a job without items cannot advance');
  const job = await readNdcJob(jobId);
  assert.equal(job.status, 'error', 'a lost item list must not be reported as a finished run');
  assert.equal(job.lastError, 'queue-items-missing');

  const history = await storageGetLocal(STORAGE_HISTORY_KEY, null);
  assert.deepEqual(history['1704']['a-collection'].all, ['42'],
    'the collection history must survive a job that lost its items');
}

async function reconnectScopeBehaviour() {
  context.fetch = async (url) => ({
    ok: true,
    status: 200,
    url: String(url),
    text: async () => '<title>Just a moment...</title>',
    headers: { get: () => '' }
  });

  const item = {
    fileId: 42,
    historyId: '1704:42',
    gameId: 1704,
    name: 'A mod',
    pageUrl: 'https://www.nexusmods.com/skyrimspecialedition/mods/1',
    sizeKb: 10
  };
  const items = [item];
  const otherItems = [{ ...item, fileId: 43, historyId: '1704:43' }];
  const payload = {
    gameId: 'g1', collectionId: 'c1', type: 'all', items, folder: '', requestTimeout: 30000
  };

  // Paused so the handler does not kick off a background pass mid-assertion.
  const seed = async (jobId, scopeItems) => {
    await storageSetLocal(NDC_JOBS_KEY, {
      [jobId]: {
        id: jobId, tabId: 7, gameId: 'g1', collectionId: 'c1', type: 'all',
        scopeKey: ndcScopeKey('all', scopeItems.map(sanitizeNdcJobItem)),
        itemCount: scopeItems.length, index: 0, completed: 0, failed: [], status: 'paused',
        activeDownloadId: null, createdAt: Date.now(), updatedAt: Date.now()
      }
    });
    return jobId;
  };

  const sameScope = await seed('testjob-scope001', items);
  const adopted = await NDC_QUEUE_HANDLERS.NDC_QUEUE_START(payload, { tab: { id: 7 } });
  assert.equal(adopted.adopted, true, 'an identical queue must reconnect instead of restarting');
  assert.equal(adopted.jobId, sameScope);

  const staleScope = await seed('testjob-scope002', otherItems);
  const restarted = await NDC_QUEUE_HANDLERS.NDC_QUEUE_START(payload, { tab: { id: 7 } });
  assert.notEqual(restarted.jobId, staleScope,
    'a queue holding different files must never be adopted, whatever the history type');
  assert.equal(restarted.adopted, undefined, 'the reply must not claim a reconnect');
  assert.equal((await readNdcJob(staleScope)).status, 'stopped', 'the superseded job is stopped');
}

async function classifiedRateLimitWaitsInsteadOfFailing() {
  const previousFetch = context.fetch;
  const jobId = 'testjob-rate-classifier';
  const rateLimitKey = 'nxtk_ndc_rate_limit';
  const item = {
    fileId: 32, historyId: '32', gameId: '1704', name: 'Rate limited.7z',
    pageUrl: 'https://www.nexusmods.com/skyrimspecialedition/mods/32', sizeKb: 10
  };

  try {
    for (const limitedResponse of [1, 2]) {
      await storageSetLocal(rateLimitKey, { until: 0 });
      await storageSetLocal(`nxtk_ndc_items:${jobId}`, [item]);
      await storageSetLocal(NDC_JOBS_KEY, {
        [jobId]: {
          id: jobId, tabId: 7, gameId: '1704', collectionId: 'rate-classifier', type: 'all',
          itemCount: 1, index: 0, completed: 0, failed: [], status: 'running',
          activeDownloadId: null, createdAt: Date.now(), updatedAt: Date.now()
        }
      });
      let calls = 0;
      context.fetch = async (url) => {
        calls += 1;
        return {
          ok: true,
          status: 200,
          url: String(url),
          text: async () => calls === limitedResponse
            ? '<p>Too many requests from your account</p>'
            : '<a href="/auth/sign_out">Log out</a><a data-download-url="x">Download</a>',
          headers: { get: (name) => name === 'Retry-After' ? '120' : '' }
        };
      };

      const before = Date.now();
      await advanceNdcJob(jobId);
      const job = await readNdcJob(jobId);
      assert.equal(calls, limitedResponse, 'rate limiting on either response stops further requests');
      assert.equal(job.status, 'running', 'a rate limit waits instead of blocking the job as an account fault');
      assert.equal(job.index, 0, 'the current file is retained for the later retry');
      assert.equal(jobFailureCount(job), 0, 'a wait is not recorded as a failed file');
      assert.ok(job.waitingUntil >= before + 120000, 'the queue respects Retry-After on a classified rate limit');
      assert.ok(job.waitingUntil <= Date.now() + 120000, 'the explicit wait replaces the fallback backoff');
    }
  } finally {
    context.fetch = previousFetch;
    await storageSetLocal(rateLimitKey, { until: 0 });
  }
}

async function browserQueuePacingRespectsTheServerCooldown() {
  const savedFetch = context.fetch;
  const savedDownloads = global.chrome.downloads;
  const savedAlarms = global.chrome.alarms;
  const savedSendMessage = global.chrome.tabs.sendMessage;
  const rateLimitKey = 'nxtk_ndc_rate_limit';
  const asked = [];
  const alarms = [];
  const events = [];
  const items = [51, 52].map((fileId) => ({
    fileId, gameId: '1704', name: `File ${fileId}.zip`,
    pageUrl: `https://www.nexusmods.com/skyrimspecialedition/mods/${fileId}`
  }));

  try {
    assert.equal(NXTK.normalizeSetting('BrowserQueuePauseSeconds', 5), 30);
    assert.equal(NXTK.normalizeSetting('BrowserQueuePauseSeconds', 601), 600);
    await storageSetLocal(NDC_JOBS_KEY, {});
    await storageSetLocal(NXTK.SETTINGS_KEY, { BrowserQueuePauseSeconds: 30 });
    await storageSetLocal(rateLimitKey, { until: 0 });
    global.chrome.downloads = { ...savedDownloads, download: noop, search: (_query, cb) => cb([]) };
    global.chrome.alarms = { create: (name, alarm) => alarms.push([name, alarm.when]), clear: noop };
    global.chrome.tabs.sendMessage = (_tab, message, callback) => { events.push(message); callback?.(); };
    context.fetch = async (url) => {
      asked.push(String(url));
      return { ok: false, status: 404, url: String(url), text: async () => '', headers: { get: () => '' } };
    };
    const before = Date.now();
    const { jobId } = await NDC_QUEUE_HANDLERS.NDC_QUEUE_START({ gameId: '1704', collectionId: 'paced', items }, { tab: { id: 7 } });
    let job = await readNdcJob(jobId);
    assert.equal(job.browserQueuePauseSeconds, 30);
    assert.deepEqual(asked, [items[0].pageUrl]);
    assert.ok(job.pacingUntil >= before + 30000);
    assert.equal(events.at(-1).reason, 'pacing');
    assert.ok(alarms.some(([name, time]) => name === `nxtk-ndc-job:${jobId}` && time >= job.pacingUntil));

    await NDC_QUEUE_HANDLERS.NDC_QUEUE_PAUSE({ jobId });
    await storageSetLocal(NXTK.SETTINGS_KEY, { BrowserQueuePauseSeconds: 0 });
    await NDC_QUEUE_HANDLERS.NDC_QUEUE_RESUME({ jobId });
    assert.deepEqual(asked, [items[0].pageUrl], 'resuming preserves the running queue’s configured pause');

    const cooldown = Date.now() + 120000;
    await storageSetLocal(rateLimitKey, { until: cooldown });
    await mutateNdcJob(jobId, current => { current.pacingUntil = Date.now() - 1; current.waitingUntil = 0; });
    await processNdcJob(jobId);
    job = await readNdcJob(jobId);
    assert.equal(job.waitingUntil, cooldown, 'the longer Nexus cooldown takes precedence');
    assert.equal(events.at(-1).reason, 'rate_limited');
    assert.deepEqual(asked, [items[0].pageUrl]);

    await storageSetLocal(rateLimitKey, { until: 0 });
    await mutateNdcJob(jobId, current => { current.waitingUntil = Date.now() - 1; });
    await processNdcJob(jobId);
    job = await readNdcJob(jobId);
    assert.equal(job.status, 'partial');
    assert.equal(job.pacingUntil, 0, 'there is no wait after the last file');
    assert.deepEqual(asked, items.map(item => item.pageUrl));
  } finally {
    context.fetch = savedFetch;
    global.chrome.downloads = savedDownloads;
    global.chrome.alarms = savedAlarms;
    global.chrome.tabs.sendMessage = savedSendMessage;
    await storageSetLocal(rateLimitKey, { until: 0 });
    await storageSetLocal(NDC_JOBS_KEY, {});
    await storageSetLocal(NXTK.SETTINGS_KEY, { ...NXTK.DEFAULTS });
  }
}

// A challenge says nothing about this file's availability. Keep the very first protected item
// pending instead of skipping it and probing more pages behind the same verification.
async function firstCloudflareChallengeKeepsTheCurrentFile() {
  const jobId = 'testjob-cffirst';
  const items = [1, 2].map((fileId) => ({
    fileId, historyId: String(fileId), gameId: '1704', name: `Still available ${fileId}.7z`,
    pageUrl: `https://www.nexusmods.com/skyrimspecialedition/mods/${fileId}`, sizeKb: 10
  }));
  const history = { 1704: { 'cf-first': { all: ['99'] } } };
  await storageSetLocal(STORAGE_HISTORY_KEY, history);
  await storageSetLocal(`nxtk_ndc_items:${jobId}`, items);
  await storageSetLocal(NDC_JOBS_KEY, {
    [jobId]: { id: jobId, tabId: 7, gameId: '1704', collectionId: 'cf-first', type: 'all',
      itemCount: items.length, index: 0, completed: 0, failed: [], skipped: [], status: 'running',
      activeDownloadId: null, createdAt: Date.now(), updatedAt: Date.now() }
  });
  const savedFetch = context.fetch;
  const savedSend = global.chrome.tabs.sendMessage;
  const asked = [];
  const sent = [];
  context.fetch = async (url) => {
    asked.push(String(url));
    return { ok: false, status: 403, url: String(url), text: async () => '',
      headers: { get: (name) => name === 'Cf-Mitigated' ? 'challenge' : '' } };
  };
  global.chrome.tabs.sendMessage = (_tabId, message, callback) => { sent.push(message); callback?.(); };
  try {
    await advanceNdcJob(jobId);
    const job = await readNdcJob(jobId);
    assert.deepEqual(asked, [items[0].pageUrl], 'the first challenge stops all further Nexus requests');
    assert.equal(job.status, 'error');
    assert.equal(job.lastError, 'cloudflare');
    assert.equal(job.index, 0, 'the protected file remains the current item');
    assert.equal(job.skipped.length, 0, 'verification never becomes an unavailable-file skip');
    assert.deepEqual(await storageGetLocal(STORAGE_HISTORY_KEY, null), history, 'completed history is preserved');
    const done = sent.find((event) => event.type === 'NXT_NDC_DONE');
    assert.equal(done?.outcome, 'cloudflare');
    // CloudflareFallback: the deck opens the page for the check from the file the run stopped on.
    assert.equal(done.checkPageUrl, 'https://www.nexusmods.com/skyrimspecialedition/mods/1');
    const status = await NDC_QUEUE_HANDLERS.NDC_QUEUE_STATUS({ jobId });
    assert.equal(status.checkPageUrl, done.checkPageUrl, 'a deck that reattaches or polls gets it too');
  } finally {
    context.fetch = savedFetch;
    global.chrome.tabs.sendMessage = savedSend;
  }
}

// The page for Nexus's check opens beside the collection's tab, only as a Nexus page without a file id
// (Auto-start must not start the file beside the run), and not at all with the setting off.
async function checkPageOpensBesideTheCollection() {
  const savedCreate = global.chrome.tabs.create;
  const created = [];
  global.chrome.tabs.create = (properties, callback) => { created.push(properties); callback?.({ id: 99, ...properties }); };
  const sender = { id: global.chrome.runtime.id, tab: { id: 7, index: 3, windowId: 2, url: 'https://www.nexusmods.com/games/skyrimspecialedition/collections/abc' } };
  try {
    await storageSetLocal(NXTK.SETTINGS_KEY, { ...NXTK.DEFAULTS });
    const opened = await DOWNLOAD_HANDLERS.OPEN_CHECK_PAGE({ url: 'https://www.nexusmods.com/skyrimspecialedition/mods/266?tab=files&file_id=1000&nmm=1' }, sender);
    assert.deepEqual({ ...opened }, { opened: true, tabId: 99 });
    assert.deepEqual({ ...created[0] }, { url: 'https://www.nexusmods.com/skyrimspecialedition/mods/266', active: true, windowId: 2, index: 4, openerTabId: 7 });
    // A window that is gone by now: the page still opens, in a plain new tab.
    global.chrome.tabs.create = (properties, callback) => {
      created.push(properties);
      if (properties.windowId !== undefined) {
        global.chrome.runtime.lastError = { message: 'No window with id: 2.' };
        callback?.();
        global.chrome.runtime.lastError = null;
        return;
      }
      callback?.({ id: 100, ...properties });
    };
    const moved = await DOWNLOAD_HANDLERS.OPEN_CHECK_PAGE({ url: 'https://www.nexusmods.com/skyrimspecialedition/mods/266' }, sender);
    assert.deepEqual({ ...moved }, { opened: true, tabId: 100 });
    assert.deepEqual({ ...created.at(-1) }, { url: 'https://www.nexusmods.com/skyrimspecialedition/mods/266', active: true });
    created.length = 1;
    await assert.rejects(DOWNLOAD_HANDLERS.OPEN_CHECK_PAGE({ url: 'https://evil.example/skyrimspecialedition/mods/1' }, sender), /unsafe-check-page/);
    await assert.rejects(DOWNLOAD_HANDLERS.OPEN_CHECK_PAGE({ url: 'javascript:alert(1)' }, sender), /unsafe-check-page/);
    await storageSetLocal(NXTK.SETTINGS_KEY, { ...NXTK.DEFAULTS, CloudflareFallback: false });
    const off = await DOWNLOAD_HANDLERS.OPEN_CHECK_PAGE({ url: 'https://www.nexusmods.com/skyrimspecialedition/mods/266' }, sender);
    assert.deepEqual({ ...off }, { opened: false });
    assert.equal(created.length, 1, 'nothing opens with the setting off or for a page outside Nexus');
  } finally {
    global.chrome.tabs.create = savedCreate;
    await storageSetLocal(NXTK.SETTINGS_KEY, { ...NXTK.DEFAULTS });
  }
}

// Definite removed/404 responses are skipped, and the available file after them is still reached.
// Verification is covered separately: it is never evidence that a mod is unavailable.
async function skippedModsDoNotStopTheQueue() {
  const jobId = 'testjob-skipped01';
  const page = (id) => `https://www.nexusmods.com/skyrimspecialedition/mods/${id}`;
  const items = [
    { fileId: 11, historyId: '11', gameId: '1704', name: 'Removed.7z', pageUrl: page(11), sizeKb: 10 },
    { fileId: 12, historyId: '12', gameId: '1704', name: 'Gone.7z', pageUrl: page(12), sizeKb: 10 },
    { fileId: 14, historyId: '14', gameId: '1704', name: 'Fine.7z', pageUrl: page(14), sizeKb: 10 }
  ];
  queueGaps.length = 0;
  await storageSetLocal(NXTK.ERROR_LOG_KEY, []);
  await storageSetLocal(`nxtk_ndc_items:${jobId}`, items);
  await storageSetLocal(NDC_JOBS_KEY, {
    [jobId]: {
      id: jobId, tabId: 7, gameId: '1704', collectionId: 'skips', type: null,
      itemCount: items.length, index: 0, completed: 0, failed: [], skipped: [], status: 'running',
      activeDownloadId: null, createdAt: Date.now(), updatedAt: Date.now()
    }
  });

  const previousFetch = context.fetch;
  const previousDownloads = global.chrome.downloads;
  const previousSendMessage = global.chrome.tabs.sendMessage;
  const sent = [];
  const asked = [];
  const signedIn = '<a href="/auth/sign_out">Log out</a>';
  context.fetch = async (url) => {
    const target = String(url);
    asked.push(target);
    const reply = (status, text, headers = {}) => ({
      ok: status >= 200 && status < 300,
      status,
      url: target,
      text: async () => text,
      headers: { get: (name) => headers[name] || '' }
    });
    if (target === page(11)) {
      return reply(200, `${signedIn}<div id="Notice1" class="site-notice"><h3 id="Notice1-title">Removed by author</h3></div>`);
    }
    if (target === page(12)) return reply(404, '<html><body>Not found</body></html>');
    if (target === page(14)) return reply(200, signedIn);
    return reply(200, '{"url":"https://premium-files.nexus-cdn.com/1/14/fine.7z?key=k&expires=1&user_id=2"}');
  };
  // The one file that resolves is refused by the browser, so the run ends without a live download.
  global.chrome.downloads = {
    download: (_options, cb) => {
      global.chrome.runtime.lastError = { message: 'user cancelled' };
      cb(undefined);
      global.chrome.runtime.lastError = null;
    },
    search: (_query, cb) => cb([]),
    cancel: finishCallback
  };
  global.chrome.tabs.sendMessage = (tabId, message, callback) => {
    sent.push(message);
    if (callback) callback();
  };

  try {
    await advanceNdcJob(jobId);
    const job = await readNdcJob(jobId);
    assert.equal(job.status, 'partial', 'the run reaches the end instead of stopping');
    assert.equal(job.index, 3, 'every file was reached');
    assert.deepEqual(job.skipped.map(({ name, reason }) => [name, reason]), [
      ['Removed.7z', 'mod_unavailable'],
      ['Gone.7z', 'mod_unavailable']
    ], 'each skip names the file and why');
    assert.equal(job.skipped[0].pageUrl, page(11), 'and keeps its page for the summary link');
    assert.equal(jobFailureCount(job), 1, 'a skip is not counted as a failure');
    assert.equal(asked.filter((url) => url === page(11)).length, 1, 'a removed mod is asked for once, not retried');
    assert.equal(asked.filter((url) => url === page(12)).length, 1, 'so is a 404 page');
    // Removed mods, back to back, were where Cloudflare stepped in (store review, 2026-10-30).
    assert.deepEqual(queueGaps, ['mod_unavailable', 'mod_unavailable', 'download_not_started'],
      'every file that was not downloaded is followed by a wait');

    const skippedEvents = sent.filter((message) => message.type === 'NXT_NDC_PROGRESS' && message.itemState === 'skipped');
    assert.deepEqual(skippedEvents.map((message) => message.error), ['mod_unavailable', 'mod_unavailable']);
    const done = sent.find((message) => message.type === 'NXT_NDC_DONE');
    assert.equal(done?.outcome, 'partial');
    assert.equal(done.skippedCount, 2, 'the end of the run carries the count');
    assert.deepEqual(done.skipped.map(({ name }) => name), ['Removed.7z', 'Gone.7z'],
      'and the list the deck prints');

    const log = await storageGetLocal(NXTK.ERROR_LOG_KEY, []);
    const skipLines = log.filter((entry) => /Removed|Gone|file 1[123]\b/.test(JSON.stringify(entry)));
    assert.ok(skipLines.every((entry) => !/mod_unavailable/.test(JSON.stringify(entry))),
      'a mod that is gone is not written up as a fault');
    assert.ok(log.every((entry) => !/cloudflare/.test(JSON.stringify(entry))), 'removed mods do not become Cloudflare faults');
  } finally {
    context.fetch = previousFetch;
    global.chrome.downloads = previousDownloads;
    global.chrome.tabs.sendMessage = previousSendMessage;
    global.chrome.runtime.lastError = null;
  }
}

// A challenge's Retry-After applies across runs. It remains a verification verdict, but clicking
// Start again must wait for the same server deadline instead of beginning another burst of requests.
async function cloudflareCooldownSurvivesAReplacementRun() {
  const rateKey = 'nxtk_ndc_rate_limit';
  const jobId = 'testjob-cfcooldown';
  const item = { fileId: 60, historyId: '60', gameId: '1704', name: 'Protected.7z',
    pageUrl: 'https://www.nexusmods.com/skyrimspecialedition/mods/60', sizeKb: 10 };
  const savedFetch = context.fetch;
  const savedSend = global.chrome.tabs.sendMessage;
  const sent = [];
  const asked = [];
  global.chrome.tabs.sendMessage = (_tabId, message, callback) => { sent.push(message); callback?.(); };
  try {
    for (const responseStatus of [429, 403]) {
      sent.length = 0;
      asked.length = 0;
      await storageSetLocal(rateKey, { until: 0 });
      await storageSetLocal(`nxtk_ndc_items:${jobId}`, [item]);
      await storageSetLocal(NDC_JOBS_KEY, { [jobId]: {
        id: jobId, tabId: 7, gameId: '1704', collectionId: 'cf-cooldown', type: 'all', itemCount: 1,
        index: 0, completed: 0, failed: [], skipped: [], status: 'running', activeDownloadId: null,
        createdAt: Date.now(), updatedAt: Date.now()
      } });
      context.fetch = async (url) => {
        asked.push(String(url));
        return { ok: false, status: responseStatus, url: String(url), text: async () => '<form id="challenge-form"></form>',
          headers: { get: (name) => ({ 'Cf-Mitigated': 'challenge', 'Retry-After': '120' })[name] || '' } };
      };
      const before = Date.now();
      await advanceNdcJob(jobId);
      const blocked = await readNdcJob(jobId);
      assert.equal(blocked.lastError, 'cloudflare', 'a verified challenge does not become an ordinary rate-limit verdict');
      assert.equal(blocked.index, 0, 'the protected file remains pending');
      const until = (await storageGetLocal(rateKey, null)).until;
      assert.ok(until >= before + 120000, 'the server cooldown is published across queues');
      assert.equal(blocked.waitingUntil, until);
      const restarted = await NDC_QUEUE_HANDLERS.NDC_QUEUE_START({
        gameId: '1704', collectionId: 'cf-cooldown', type: 'all', items: [item], requestTimeout: 30000
      }, { tab: { id: 7 } });
      const waiting = await readNdcJob(restarted.jobId);
      assert.equal(waiting.status, 'running');
      assert.equal(waiting.index, 0);
      assert.equal(waiting.waitingUntil, until, 'a replacement run retains the original server deadline');
      assert.deepEqual(asked, [item.pageUrl], 'Start cannot make another request before that deadline');
      assert.ok(sent.some((event) => event.type === 'NXT_NDC_WAITING' && event.until === until));
    }
  } finally {
    context.fetch = savedFetch;
    global.chrome.tabs.sendMessage = savedSend;
    await storageSetLocal(rateKey, { until: 0 });
    await storageSetLocal(NDC_JOBS_KEY, {});
  }
}

// QA on 2026-11-01: Pause at 10/53, reload, Resume, Stop at 35/53: the summary said 25 downloaded. A page
// that attaches to a running job starts its summary from what the job did before, not from nothing. Stop there
// ended with "0 skipped" as well, for a run that had passed over files: every other ending named them.
async function attachingPageGetsTheOutcomesSoFar() {
  const jobId = 'testjob-attach-outcomes';
  const item = (fileId, name) => ({ fileId, historyId: `1704:${fileId}`, gameId: '1704', name,
    pageUrl: `https://www.nexusmods.com/skyrimspecialedition/mods/${fileId}?tab=files&file_id=${fileId}`, sizeKb: 1 });
  const items = [item(1, 'One.7z'), item(2, 'Two.7z'), item(3, 'Three.7z'), item(4, 'Four.7z'), item(5, 'Five.7z')];
  await storageSetLocal(`nxtk_ndc_items:${jobId}`, items);
  await storageSetLocal(NDC_JOBS_KEY, {
    [jobId]: {
      id: jobId, tabId: 7, gameId: '1704', collectionId: 'reloaded', type: 'all', itemCount: items.length,
      index: 4, completed: 2, failed: [{ fileId: 2, code: 'file_not_found' }],
      skipped: [{ fileId: 3, name: 'Three.7z', pageUrl: items[2].pageUrl, reason: 'mod_unavailable' }],
      status: 'paused', activeDownloadId: null, createdAt: Date.now(), updatedAt: Date.now()
    }
  });
  const savedSend = global.chrome.tabs.sendMessage;
  const told = [];
  try {
    const attached = await NDC_QUEUE_HANDLERS.NDC_QUEUE_ATTACH({ gameId: '1704', collectionId: 'reloaded' }, { tab: { id: 7 } });
    assert.deepEqual([...attached.sent].map((entry) => entry.name), ['One.7z', 'Four.7z'], 'the files it downloaded before the reload');
    assert.equal(attached.sent[0].pageUrl, items[0].pageUrl);
    assert.deepEqual([...attached.failed].map((entry) => [entry.name, entry.code]), [['Two.7z', 'file_not_found']]);
    assert.equal(attached.type, 'all');
    global.chrome.tabs.sendMessage = (_tabId, message, callback) => { told.push(message); callback?.(); };
    await NDC_QUEUE_HANDLERS.NDC_QUEUE_STOP({ jobId }, { tab: { id: 7 } });
    const done = told.find((message) => message.type === 'NXT_NDC_DONE');
    assert.equal(done?.outcome, 'stopped');
    assert.deepEqual((done.skipped || []).map((entry) => entry.name), ['Three.7z'], 'a stopped run names the files it passed over');
  } finally {
    global.chrome.tabs.sendMessage = savedSend;
    await storageSetLocal(NDC_JOBS_KEY, {});
    await storageSetLocal(`nxtk_ndc_items:${jobId}`, null);
  }
}

// Firefox numbers its tabs from 1 again each time it opens. A collection that went on after that still had the
// number of its old tab, by then another page's: its own page showed no progress, and closing the other page
// stopped the collection.
async function aRunDoesNotFollowItsOldTabNumber() {
  const saved = { session: global.chrome.storage.session, get: global.chrome.tabs.get, fetch: context.fetch };
  const jobId = 'testjob-old-tab';
  let session = {};
  global.chrome.storage.session = { get: (key, cb) => cb({ [key]: session[key] }), set: (items, cb) => { Object.assign(session, items); cb?.(); }, remove: (_key, cb) => cb?.() };
  global.chrome.tabs.get = (id, cb) => cb({ id });
  const open = (number) => { session = { nxtk_browser_session: number }; vm.runInContext('browserSessionTask = null', context); };
  const attach = async (id) => {
    await NDC_QUEUE_HANDLERS.NDC_QUEUE_ATTACH({ gameId: '1704', collectionId: 'old-tab' }, { tab: { id } });
    return (await readNdcJob(jobId)).tabId;
  };
  const close = async (id) => {
    for (const listen of tabRemovedListeners) listen(id);
    await new Promise((resolve) => setTimeout(resolve, 10));
    return (await readNdcJob(jobId)).status;
  };
  const seed = (extra) => storageSetLocal(NDC_JOBS_KEY, { [jobId]: {
    id: jobId, tabId: -1, gameId: '1704', collectionId: 'old-tab', type: 'all', itemCount: 2, index: 0, completed: 0,
    failed: [], skipped: [], status: 'paused', activeDownloadId: null, createdAt: Date.now(), updatedAt: Date.now(), ...extra
  } });
  try {
    await seed();
    open(1);
    assert.equal(await attach(3), 3, 'the page of the collection is its owner');
    assert.equal(await attach(4), 3, 'and stays it while it is open');
    open(2);
    assert.equal(await close(3), 'paused', 'another page has that number now, and closing it does not stop the collection');
    assert.equal(await attach(4), 4, 'the page of the collection takes it over, although a tab with the old number is open');
    open(3);
    assert.equal(await attach(4), 4);
    assert.equal(await close(4), 'stopped', 'also under the same number by chance: closing the collection\'s own page still stops it');

    await seed({ tabId: 3 });
    assert.equal(await attach(4), 3, 'a run saved by an older version goes by its number, as before');
    assert.equal(await close(3), 'stopped');

    context.fetch = async (url) => ({ ok: false, status: 404, url: String(url), headers: { get: () => '' }, text: async () => '' });
    const { jobId: started } = await NDC_QUEUE_HANDLERS.NDC_QUEUE_START({ gameId: '1704', collectionId: 'new-tab',
      items: [{ fileId: 1, historyId: '1704:1', gameId: '1704', name: 'One.7z', pageUrl: 'https://www.nexusmods.com/skyrimspecialedition/mods/1', sizeKb: 1 }] }, { tab: { id: 3 } });
    assert.equal((await readNdcJob(started)).tabSession, 3, 'a new run saves in which browser session its tab got its number');
  } finally {
    global.chrome.storage.session = saved.session;
    global.chrome.tabs.get = saved.get;
    context.fetch = saved.fetch;
    vm.runInContext('browserSessionTask = null', context);
    await storageSetLocal(NDC_JOBS_KEY, {});
  }
}

// Closing the browser closes its windows first. In Firefox that stopped the collection: it did not go on when the
// browser opened again, and the empty file it was on stayed behind.
async function aClosingBrowserDoesNotStopItsCollection() {
  const saved = { timeout: context.setTimeout, get: global.chrome.tabs.get };
  const jobId = 'testjob-window';
  const held = [];
  const status = async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    return (await readNdcJob(jobId)).status;
  };
  const close = async (isWindowClosing) => {
    await storageSetLocal(NDC_JOBS_KEY, { [jobId]: {
      id: jobId, tabId: 7, gameId: '1704', collectionId: 'window', type: 'all', itemCount: 2, index: 0, completed: 0,
      failed: [], skipped: [], status: 'paused', activeDownloadId: null, createdAt: Date.now(), updatedAt: Date.now()
    } });
    for (const listen of tabRemovedListeners) listen(7, { windowId: 1, isWindowClosing });
    return status();
  };
  context.setTimeout = (run, delay) => (delay >= 5000 ? held.push(run) : saved.timeout(run, delay));
  global.chrome.tabs.get = (id, cb) => cb(id === 7 ? undefined : { id });
  try {
    assert.equal(await close(false), 'stopped', 'a closed tab stops its collection at once');
    assert.equal(await close(true), 'paused', 'with a closed window, the browser may be closing');
    held.pop()();
    assert.equal(await status(), 'stopped', 'still running a moment later: only that window was closed');
    await close(true);
    await NDC_QUEUE_HANDLERS.NDC_QUEUE_ATTACH({ gameId: '1704', collectionId: 'window' }, { tab: { id: 8 } });
    held.pop()();
    assert.equal(await status(), 'paused', 'opened again in another window meanwhile, the collection goes on there');
  } finally {
    context.setTimeout = saved.timeout;
    global.chrome.tabs.get = saved.get;
    await storageSetLocal(NDC_JOBS_KEY, {});
  }
}

// A modlist deck cannot be reattached after a reload, so the popup lists every run the worker still
// holds. Finished runs are left out, and a run with no name falls back to its collection.
async function activeQueuesAreListed() {
  const job = (id, overrides) => ({
    id, tabId: 7, gameId: 'g', collectionId: 'a-collection', label: '', type: null,
    itemCount: 4, index: 1, completed: 1, failed: [], status: 'running',
    activeDownloadId: null, createdAt: Date.now(), updatedAt: Date.now(), ...overrides
  });
  await storageSetLocal(NDC_JOBS_KEY, {
    'testjob-list-first': job('testjob-list-first', {
      label: 'Some Modlist', collectionId: 'wj-Some-Modlist', createdAt: Date.now() - 50
    }),
    'testjob-list-done': job('testjob-list-done', { status: 'finished' }),
    'testjob-list-later': job('testjob-list-later', { status: 'paused', itemCount: 2, index: 0 })
  });
  try {
    const listed = [...await NDC_QUEUE_HANDLERS.NDC_QUEUE_LIST()];
    assert.deepStrictEqual(listed.map((entry) => entry.jobId), ['testjob-list-first', 'testjob-list-later'],
      'only runs still active are listed, oldest first');
    assert.equal(listed[0].label, 'Some Modlist', 'a modlist is named as it was imported');
    assert.equal(listed[1].label, 'a-collection', 'a run with no name falls back to its collection');
    assert.equal(listed[0].total, 4);
    assert.equal(listed[1].status, 'paused');
  } finally {
    await storageSetLocal(NDC_JOBS_KEY, {});
  }
}

// START writes the item payload before it publishes the job. A Stop in that window must cancel
// the start intent, rather than return job-not-found and let an invisible queue appear afterward.
async function stopCancelsAPendingStart() {
  const previousSet = global.chrome.storage.local.set;
  const previousDownloads = global.chrome.downloads;
  const gameId = 'pending-start-game';
  const collectionId = 'pending-start-collection';
  const startId = 'pending-start-intent-1';
  let releaseItems;
  let reachedItems;
  let startedDownloads = 0;
  const itemsReached = new Promise((resolve) => { reachedItems = resolve; });

  try {
    await storageSetLocal(NDC_JOBS_KEY, {});
    global.chrome.downloads = {
      search: (_query, cb) => cb([]),
      download: (_options, cb) => { startedDownloads += 1; cb(991); },
      cancel: finishCallback
    };
    let held = false;
    global.chrome.storage.local.set = (items, callback) => {
      const itemKey = Object.keys(items).find((key) => key.startsWith('nxtk_ndc_items:'));
      if (!held && itemKey) {
        held = true;
        reachedItems();
        new Promise((resolve) => { releaseItems = resolve; })
          .then(() => previousSet.call(global.chrome.storage.local, items, callback));
        return;
      }
      previousSet.call(global.chrome.storage.local, items, callback);
    };

    const payload = {
      gameId,
      collectionId,
      startId,
      type: 'all',
      folder: '',
      requestTimeout: 30000,
      items: [{
        fileId: 81, historyId: '81', gameId: '1704', name: 'Pending.7z',
        pageUrl: 'https://www.nexusmods.com/skyrimspecialedition/mods/81', sizeKb: 10
      }]
    };
    const starting = NDC_QUEUE_HANDLERS.NDC_QUEUE_START(payload, { tab: { id: 7 } });
    await itemsReached;
    const stopped = await NDC_QUEUE_HANDLERS.NDC_QUEUE_STOP(
      { gameId, collectionId, startId },
      { tab: { id: 7 } }
    );
    assert.equal(stopped.stopped, true,
      'Stop acknowledges an in-flight start even before it has a job id');
    assert.equal(stopped.pending, true);
    releaseItems();
    const result = await starting;
    assert.equal(result.stopped, true, 'the canceled START reports that it did not create a run');
    assert.equal(startedDownloads, 0, 'no browser download starts after the early Stop');
    const jobs = await storageGetLocal(NDC_JOBS_KEY, {});
    assert.equal(Object.values(jobs).some((job) => job.gameId === gameId && job.collectionId === collectionId), false,
      'no ghost background job is published');
  } finally {
    if (releaseItems) releaseItems();
    global.chrome.storage.local.set = previousSet;
    global.chrome.downloads = previousDownloads;
  }
}

// Restart used to launch the replacement while the old downloads.download callback was still
// pending. Whichever callback won the race got the plain filename and the other got "(1)".
async function restartWaitsForAnInFlightStart() {
  const previousDownloads = global.chrome.downloads;
  const previousFetch = context.fetch;
  const oldJobId = 'testjob-restart-flight';
  const gameId = 'restart-flight-game';
  const collectionId = 'restart-flight-collection';
  const oldItem = {
    fileId: 82, historyId: '82', gameId: '1704', name: 'Old.7z',
    pageUrl: 'https://www.nexusmods.com/skyrimspecialedition/mods/82', sizeKb: 10
  };
  let releaseOldDownload;
  let reachedOldDownload;
  const oldDownloadReached = new Promise((resolve) => { reachedOldDownload = resolve; });
  const events = [];
  let downloadCalls = 0;

  try {
    await storageSetLocal(`nxtk_ndc_items:${oldJobId}`, [oldItem]);
    await storageSetLocal(NDC_JOBS_KEY, {
      [oldJobId]: {
        id: oldJobId, tabId: 7, gameId, collectionId, type: 'all',
        scopeKey: ndcScopeKey('all', [oldItem]), itemCount: 1, index: 0, completed: 0,
        failed: [], status: 'running', activeDownloadId: null,
        createdAt: Date.now(), updatedAt: Date.now()
      }
    });
    context.fetch = async (url) => ({
      ok: true,
      status: 200,
      url: String(url),
      text: async () => String(url).includes('GenerateDownloadUrl')
        ? '{"url":"https://premium-files.nexus-cdn.com/1/2/file.7z?key=k&expires=1&user_id=2"}'
        : '<a href="/auth/sign_out">Log out</a>',
      headers: { get: (name) => name === 'Content-Type' ? 'text/html' : '' }
    });
    global.chrome.downloads = {
      download: (_options, callback) => {
        downloadCalls += 1;
        events.push(`start:${downloadCalls}`);
        if (downloadCalls === 1) {
          reachedOldDownload();
          releaseOldDownload = () => callback(1001);
        } else {
          callback(1002);
        }
      },
      cancel: (id, callback) => { events.push(`cancel:${id}`); callback(); },
      search: ({ id }, callback) => callback([{
        id, state: 'interrupted', paused: false, canResume: false,
        bytesReceived: 0, totalBytes: 100, filename: `C:\\dl\\${id}.7z`
      }]),
      removeFile: (_id, callback) => callback()
    };

    const oldProcessing = processNdcJob(oldJobId);
    await oldDownloadReached;
    const replacement = NDC_QUEUE_HANDLERS.NDC_QUEUE_START({
      gameId,
      collectionId,
      startId: 'restart-flight-intent-1',
      restart: true,
      type: 'all',
      folder: '',
      requestTimeout: 30000,
      items: [{ ...oldItem, fileId: 83, historyId: '83', name: 'New.7z' }]
    }, { tab: { id: 7 } });

    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(downloadCalls, 1, 'the replacement does not start before the old callback resolves');
    releaseOldDownload();
    await oldProcessing;
    const result = await replacement;
    assert.equal(downloadCalls, 2, 'the replacement starts after the old attempt is retired');
    assert.ok(events.indexOf('cancel:1001') < events.indexOf('start:2'),
      `the old id is canceled before the replacement (${events.join(', ')})`);
    assert.equal((await readNdcJob(result.jobId)).activeDownloadId, 1002,
      'the replacement owns only its own exact browser id');
  } finally {
    if (releaseOldDownload) releaseOldDownload();
    context.fetch = previousFetch;
    global.chrome.downloads = previousDownloads;
  }
}

// A terminal event can happen while a paused worker is asleep. Resume must inspect that exact id
// instead of returning early merely because activeDownloadId is non-null.
async function resumeConsumesAMissedTerminal() {
  const previousDownloads = global.chrome.downloads;
  const jobId = 'testjob-resume-terminal';
  const downloadId = 1003;
  const item = {
    fileId: 84, historyId: '84', gameId: '1704', name: 'Finished while paused.7z',
    pageUrl: 'https://www.nexusmods.com/skyrimspecialedition/mods/84', sizeKb: 1,
    optional: false
  };

  try {
    await storageSetLocal(`nxtk_ndc_items:${jobId}`, [item]);
    await storageSetLocal(NDC_JOBS_KEY, {
      [jobId]: {
        id: jobId, tabId: 7, gameId: 'resume-game', collectionId: 'resume-collection',
        type: null, itemCount: 1, index: 0, completed: 0, failed: [], status: 'paused',
        activeDownloadId: downloadId, createdAt: Date.now(), updatedAt: Date.now()
      }
    });
    global.chrome.downloads = {
      search: (_query, callback) => callback([{
        id: downloadId, state: 'complete', paused: false, canResume: false,
        bytesReceived: 1024, totalBytes: 1024, fileSize: 1024,
        mime: 'application/x-7z-compressed', filename: 'C:\\dl\\Finished while paused.7z'
      }]),
      cancel: finishCallback,
      removeFile: (_id, callback) => callback(),
      download: (_options, callback) => callback(1004)
    };

    const reply = await NDC_QUEUE_HANDLERS.NDC_QUEUE_RESUME({ jobId }, { tab: { id: 7 } });
    const job = await readNdcJob(jobId);
    assert.equal(reply.resumed, true);
    assert.equal(job.status, 'finished', 'Resume reconciles and finishes the already-complete id');
    assert.equal(job.completed, 1);
    assert.equal(job.index, 1);
  } finally {
    global.chrome.downloads = previousDownloads;
    await storageSetLocal(STORAGE_HISTORY_KEY, {});
  }
}

// Two tabs pressing Resume at once: one transition, one download.
async function concurrentResumesStartOneDownload() {
  const previousDownloads = global.chrome.downloads;
  const previousFetch = context.fetch;
  const jobId = 'testjob-double-resume';
  const items = [91, 92].map((fileId) => ({
    fileId, historyId: String(fileId), gameId: '1704', name: `Resume ${fileId}.7z`,
    pageUrl: `https://www.nexusmods.com/skyrimspecialedition/mods/${fileId}`, sizeKb: 10
  }));
  let started = 0;
  try {
    await storageSetLocal(`nxtk_ndc_items:${jobId}`, items);
    await storageSetLocal(NDC_JOBS_KEY, {
      [jobId]: {
        id: jobId, tabId: 7, gameId: 'resume-game', collectionId: 'resume-twice', type: 'all',
        itemCount: 2, index: 0, completed: 0, failed: [], status: 'paused', activeDownloadId: null,
        createdAt: Date.now(), updatedAt: Date.now()
      }
    });
    context.fetch = async (url) => ({
      ok: true, status: 200, url: String(url),
      text: async () => (String(url).includes('GenerateDownloadUrl')
        ? '{"url":"https://premium-files.nexus-cdn.com/1/91/resume.7z?key=k&expires=1&user_id=2"}'
        : '<a href="/auth/sign_out">Log out</a>'),
      headers: { get: () => '' }
    });
    global.chrome.downloads = {
      download: (_options, callback) => { started += 1; callback(1300 + started); },
      search: ({ id }, callback) => callback([{ id, state: 'in_progress', paused: false, bytesReceived: 1, totalBytes: 10240 }]),
      cancel: finishCallback
    };
    const replies = await Promise.all([
      NDC_QUEUE_HANDLERS.NDC_QUEUE_RESUME({ jobId }, { tab: { id: 7 } }),
      NDC_QUEUE_HANDLERS.NDC_QUEUE_RESUME({ jobId }, { tab: { id: 8 } })
    ]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const job = await readNdcJob(jobId);
    assert.ok(replies.every((reply) => reply.resumed === true), 'both presses see a running job');
    assert.equal(started, 1, 'one download for two presses');
    assert.deepEqual({ status: job.status, active: job.activeDownloadId }, { status: 'running', active: 1301 });
  } finally {
    context.fetch = previousFetch;
    global.chrome.downloads = previousDownloads;
    await storageSetLocal(NDC_JOBS_KEY, {});
  }
}

// Pause, Resume and Stop pressed together, in any order the storage queue applies them: Stop is final,
// the download in flight is cancelled, and nothing new starts.
async function controlStormEndsStopped() {
  const previousDownloads = global.chrome.downloads;
  const previousFetch = context.fetch;
  const jobId = 'testjob-control-storm';
  const downloadId = 1401;
  const cancelled = [];
  let started = 0;
  try {
    await storageSetLocal(`nxtk_ndc_items:${jobId}`, [91, 92, 93].map((fileId) => ({
      fileId, historyId: String(fileId), gameId: '1704', name: `Storm ${fileId}.7z`,
      pageUrl: `https://www.nexusmods.com/skyrimspecialedition/mods/${fileId}`, sizeKb: 10
    })));
    await storageSetLocal(NDC_JOBS_KEY, {
      [jobId]: {
        id: jobId, tabId: 7, gameId: 'storm-game', collectionId: 'storm', type: 'all',
        itemCount: 3, index: 0, completed: 0, failed: [], status: 'running', activeDownloadId: downloadId,
        createdAt: Date.now(), updatedAt: Date.now()
      }
    });
    context.fetch = async () => assert.fail('a stopped run asks Nexus for nothing');
    global.chrome.downloads = {
      download: () => { started += 1; },
      search: ({ id }, callback) => callback([{ id, state: 'in_progress', paused: false, bytesReceived: 1, totalBytes: 10240 }]),
      cancel: (id, callback) => { cancelled.push(id); callback?.(); },
      removeFile: (_id, callback) => callback?.()
    };
    const tab = { tab: { id: 7 } };
    await Promise.all([
      NDC_QUEUE_HANDLERS.NDC_QUEUE_PAUSE({ jobId }, tab),
      NDC_QUEUE_HANDLERS.NDC_QUEUE_RESUME({ jobId }, tab),
      NDC_QUEUE_HANDLERS.NDC_QUEUE_STOP({ jobId }, tab),
      NDC_QUEUE_HANDLERS.NDC_QUEUE_RESUME({ jobId }, tab).catch((cause) => cause.message),
      NDC_QUEUE_HANDLERS.NDC_QUEUE_PAUSE({ jobId }, tab).catch((cause) => cause.message)
    ]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const job = await readNdcJob(jobId);
    assert.equal(job?.status, 'stopped', 'Stop is final');
    assert.equal(job?.activeDownloadId ?? null, null, 'no download is left attached');
    assert.ok(cancelled.includes(downloadId), 'the download in flight is cancelled');
    assert.equal(started, 0, 'and nothing new starts');
  } finally {
    context.fetch = previousFetch;
    global.chrome.downloads = previousDownloads;
    await storageSetLocal(NDC_JOBS_KEY, {});
  }
}

// Discord report from 3.1.4 (Firefox): a queued file failed as no_download_url with nothing about what
// Nexus answered. The failure now carries the shape of both answers, which three resolve attempts
// produced before the file was given up on.
async function queueNoLinkFailureSaysWhy() {
  const previousFetch = context.fetch;
  const previousDelay = NXTK.retryDelayMs;
  const jobId = 'testjob-no-link-detail';
  const item = {
    fileId: 77, historyId: '77', gameId: '1704', name: 'Pinned.7z',
    pageUrl: 'https://www.nexusmods.com/skyrimspecialedition/mods/77', sizeKb: 10
  };
  let generatorAsked = 0;
  try {
    await storageSetLocal(NXTK.ERROR_LOG_KEY, []);
    await storageSetLocal(`nxtk_ndc_items:${jobId}`, [item]);
    await storageSetLocal(NDC_JOBS_KEY, {
      [jobId]: {
        id: jobId, tabId: 7, gameId: '1704', collectionId: 'no-link', type: 'all',
        itemCount: 1, index: 0, completed: 0, failed: [], skipped: [], status: 'running',
        activeDownloadId: null, createdAt: Date.now(), updatedAt: Date.now()
      }
    });
    NXTK.retryDelayMs = () => 0;
    context.fetch = async (url) => {
      const generator = String(url).includes('GenerateDownloadUrl');
      if (generator) generatorAsked += 1;
      return {
        ok: true, status: 200, url: String(url),
        text: async () => (generator ? '{"url":""}' : '<!doctype html><html><body><a href="/auth/sign_out">Log out</a></body></html>'),
        headers: { get: () => '' }
      };
    };
    await advanceNdcJob(jobId);
    const job = await readNdcJob(jobId);
    assert.equal(generatorAsked, 3, 'three resolve attempts before the file is given up on');
    assert.deepEqual([...job.failed].map((entry) => entry.code), ['no_download_url']);
    const log = await storageGetLocal(NXTK.ERROR_LOG_KEY, []);
    const entry = log.find((line) => line.code === 'queue_item_failed');
    assert.ok(entry, 'the failure is in the error log');
    assert.match(entry.technicalMessage,
      /^no_download_url \| generator HTTP 200: JSON \{url\}; url empty; no link in it \| page HTTP 200: HTML page; no link in it \| file 77/,
      'with what the generator and the page answered');
    assert.doesNotMatch(entry.technicalMessage, /ad timer/, 'with no saved setting (it is on by default) nothing is said');

    // With "Hide ads and Premium panels" off the deck writes no ad-timer cookie for the queue, and the
    // report says so: Nexus can hold a link back without it, which looks the same as no link.
    await storageSetLocal(NXTK.SETTINGS_KEY, { HidePremiumUpsells: false });
    const held = await context.resolveNdcBrowserUrl(item, 30000);
    assert.match(held.detail, / \| ad timer cookie off$/);
    await storageSetLocal(NXTK.SETTINGS_KEY, { HidePremiumUpsells: true });
    assert.doesNotMatch((await context.resolveNdcBrowserUrl(item, 30000)).detail, /ad timer/);
  } finally {
    context.fetch = previousFetch;
    NXTK.retryDelayMs = previousDelay;
    await storageSetLocal(NDC_JOBS_KEY, {});
    await storageSetLocal(NXTK.ERROR_LOG_KEY, []);
  }
}

// A dropped connection is waited out on the same file, on an alarm, with the deck told it is the
// connection; failing the file and moving on failed every file after it within seconds. Only when every
// wait has run out does the run stop, with one error. A link request that gets no answer while the page
// did answer is that request's own failure and stays one.
async function queueWaitsOutLostConnection() {
  const previousFetch = context.fetch;
  const previousDelay = NXTK.retryDelayMs;
  const savedAlarms = global.chrome.alarms;
  const savedSendMessage = global.chrome.tabs.sendMessage;
  const savedDownloads = global.chrome.downloads;
  const jobId = 'testjob-connection';
  const items = [77, 78].map((fileId) => ({
    fileId, historyId: String(fileId), gameId: '1704', name: `File ${fileId}.7z`,
    pageUrl: `https://www.nexusmods.com/skyrimspecialedition/mods/${fileId}`, sizeKb: 10
  }));
  const seed = (extra = {}) => Promise.all([
    storageSetLocal(`nxtk_ndc_items:${jobId}`, items),
    storageSetLocal(NDC_JOBS_KEY, {
      [jobId]: {
        id: jobId, tabId: 7, gameId: '1704', collectionId: 'connection', type: 'all',
        itemCount: items.length, index: 0, completed: 0, failed: [], skipped: [], status: 'running',
        activeDownloadId: null, createdAt: Date.now(), updatedAt: Date.now(), ...extra
      }
    })
  ]);
  const alarms = [];
  const events = [];
  const asked = [];
  let reachable = { page: false, generator: false };
  try {
    await storageSetLocal(NXTK.ERROR_LOG_KEY, []);
    NXTK.retryDelayMs = () => 0;
    global.chrome.alarms = { create: (name, info) => alarms.push([name, info.when]), clear: () => {} };
    global.chrome.tabs.sendMessage = (_tabId, message, callback) => {
      events.push(JSON.parse(JSON.stringify(message)));
      if (callback) callback();
    };
    global.chrome.downloads = { ...savedDownloads, download: (_options, cb) => setTimeout(() => cb(501), 1), search: (_query, cb) => cb([]) };
    context.fetch = async (url) => {
      const generator = String(url).includes('GenerateDownloadUrl');
      asked.push(generator ? 'generator' : String(url).replace(/.*\/mods\//, 'page '));
      if (!reachable[generator ? 'generator' : 'page']) throw new TypeError('Failed to fetch');
      return {
        ok: true, status: 200, url: String(url),
        text: async () => (generator
          ? '{"url":"https://cf-files.nexus-cdn.com/1704/77/File-77.7z?md5=a&expires=1&user_id=2"}'
          : '<!doctype html><html><body><a href="/auth/sign_out">Log out</a></body></html>'),
        headers: { get: () => '' }
      };
    };

    await seed();
    await advanceNdcJob(jobId);
    let job = await readNdcJob(jobId);
    assert.deepEqual(asked, ['page 77', 'page 77', 'page 77'], 'the quick retries run first, all on the first file');
    assert.equal(job.status, 'running', 'a lost connection does not end the run');
    assert.equal(job.index, 0, 'nor move it past the file');
    assert.deepEqual([...job.failed], [], 'and the file is not counted as failed');
    assert.equal(job.networkStrikes, 1);
    assert.ok(job.waitingUntil >= Date.now() + 29000, 'the first wait is at least 30 s');
    assert.deepEqual(alarms.at(-1), [`nxtk-ndc-job:${jobId}`, job.waitingUntil], 'and runs on an alarm, so the worker may sleep');
    const waiting = events.filter((event) => event.type === 'NXT_NDC_WAITING');
    assert.equal(waiting.length, 1);
    assert.equal(waiting[0].reason, 'network', 'the deck is told it is the connection, not a rate limit');
    assert.equal(waiting[0].until, job.waitingUntil);
    assert.equal((await storageGetLocal(NXTK.ERROR_LOG_KEY, [])).length, 0, 'waiting is not a fault');

    // The alarm fires with the connection back: the same file starts, and the count of waits resets.
    reachable = { page: true, generator: true };
    asked.length = 0;
    await mutateNdcJob(jobId, (current) => { current.waitingUntil = Date.now() - 1; });
    await advanceNdcJob(jobId);
    job = await readNdcJob(jobId);
    assert.deepEqual(asked, ['page 77', 'generator'], 'the waited-on file is asked for again');
    assert.equal(job.activeDownloadId, 501, 'and it starts');
    assert.equal(job.index, 0);
    assert.equal(job.networkStrikes, 0, 'an answer from Nexus resets the waits');
    assert.equal(job.waitingUntil, 0);

    // Still unreachable after the last wait: the run stops on that file, with one error that says so.
    reachable = { page: false, generator: false };
    asked.length = 0;
    events.length = 0;
    await seed({ networkStrikes: NXTK.NETWORK_WAIT_MAX_STRIKES });
    await advanceNdcJob(jobId);
    job = await readNdcJob(jobId);
    assert.deepEqual(asked, ['page 77', 'page 77', 'page 77'], 'the next file is never asked for');
    assert.equal(job.status, 'error');
    assert.equal(job.lastError, 'network_error');
    assert.equal(job.index, 0, 'starting again picks the same file up first');
    assert.deepEqual([...job.failed].map((entry) => entry.code), ['network_error']);
    const done = events.filter((event) => event.type === 'NXT_NDC_DONE');
    assert.equal(done.length, 1);
    assert.equal(done[0].outcome, 'error');
    assert.equal(done[0].error, 'network_error');
    const log = (await storageGetLocal(NXTK.ERROR_LOG_KEY, [])).filter((line) => line.code === 'queue_item_failed');
    assert.equal(log.length, 1, 'one error for the whole outage');
    assert.match(log[0].technicalMessage, /^network_error \| page: Failed to fetch after \d+ms \| file 77/);

    // The page answered but the link request did not: that request is the problem, and the file fails.
    reachable = { page: true, generator: false };
    asked.length = 0;
    await storageSetLocal(NXTK.ERROR_LOG_KEY, []);
    await seed();
    await advanceNdcJob(jobId);
    job = await readNdcJob(jobId);
    assert.equal(asked.filter((step) => step === 'generator').length, 6, 'three attempts at each file\'s link');
    assert.deepEqual([...job.failed].map((entry) => entry.code), ['generate_failed', 'generate_failed'],
      'each file fails on its own, without a connection wait');
    assert.equal(job.status, 'partial');
    assert.ok(!job.networkStrikes);
    const failure = (await storageGetLocal(NXTK.ERROR_LOG_KEY, [])).find((line) => line.code === 'queue_item_failed');
    assert.match(failure.technicalMessage, /^generate_failed \| generator: Failed to fetch after \d+ms \| file 77/);
  } finally {
    context.fetch = previousFetch;
    NXTK.retryDelayMs = previousDelay;
    global.chrome.alarms = savedAlarms;
    global.chrome.tabs.sendMessage = savedSendMessage;
    global.chrome.downloads = savedDownloads;
    await storageSetLocal(NDC_JOBS_KEY, {});
    await storageSetLocal(NXTK.ERROR_LOG_KEY, []);
  }
}

// A Nexus outage (502/503/504) failed each queued file after three quick tries, so a few minutes of
// downtime marched the run through the whole collection. It is now waited out like a lost connection.
// Diagnostics #22/#23 (2026-11-11): Cloudflare answered 525 (its SSL handshake with Nexus failed), which
// was missing from the list, so each file failed as page_request_failed throughout the outage.
async function queueWaitsOutAServerOutage() {
  for (const status of [503, 525, 526, 530]) await queueWaitsOutAServerOutageWith(status);
  await queueWaitsOutAServerOutageWith(503, 'generator');
  await queueWaitsOutAServerOutageWith(525, 'generator link');
  await queueWaitsOutAServerOutageWith(530, 'generator link without cookies');
  await queueWaitsOutAServerOutageWith(526, 'route');
}

async function queueWaitsOutAServerOutageWith(status, failedStep = 'page') {
  const previousFetch = context.fetch;
  const previousDelay = NXTK.retryDelayMs;
  const savedAlarms = global.chrome.alarms;
  const savedSendMessage = global.chrome.tabs.sendMessage;
  const jobId = 'testjob-outage';
  const items = [88, 89].map((fileId) => ({ fileId, historyId: String(fileId), gameId: '1704', name: `File ${fileId}.7z`,
    pageUrl: `https://www.nexusmods.com/skyrimspecialedition/mods/${fileId}`, sizeKb: 10 }));
  const events = [];
  const generatedLink = 'https://www.nexusmods.com/downloads/collection-file';
  const route = `https://www.nexusmods.com/api/files/${1704 * 2 ** 32 + 88}/download`;
  const asked = [];
  try {
    NXTK.retryDelayMs = () => 0;
    global.chrome.alarms = { create: noop, clear: noop };
    global.chrome.tabs.sendMessage = (_tabId, message, callback) => { events.push(JSON.parse(JSON.stringify(message))); if (callback) callback(); };
    context.fetch = async (url, options) => {
      const target = String(url);
      const step = target.endsWith('?GenerateDownloadUrl') ? 'generator'
        : target === generatedLink ? (options.credentials === 'omit' ? 'generator link without cookies' : 'generator link')
          : target === route ? 'route' : 'page';
      asked.push(target);
      if (failedStep === 'generator link without cookies' && step === 'generator link') throw new TypeError('Failed to fetch');
      const body = step === 'generator'
        ? JSON.stringify({ url: failedStep === 'route' ? route : generatedLink })
        : '<a href="/auth/sign_out">Log out</a>';
      return { ok: step !== failedStep, status: step === failedStep ? status : 200, url: target,
        text: async () => step === failedStep ? 'Service Unavailable' : body, headers: { get: () => '' } };
    };
    await Promise.all([
      storageSetLocal(NXTK.ERROR_LOG_KEY, []),
      storageSetLocal(`nxtk_ndc_items:${jobId}`, items),
      storageSetLocal(NDC_JOBS_KEY, { [jobId]: {
        id: jobId, tabId: 7, gameId: '1704', collectionId: 'outage', type: 'all', itemCount: 2, index: 0, completed: 0,
        failed: [], skipped: [], status: 'running', activeDownloadId: null, createdAt: Date.now(), updatedAt: Date.now()
      } })
    ]);
    await advanceNdcJob(jobId);
    const job = await readNdcJob(jobId);
    assert.equal(job.status, 'running', `an outage at ${failedStep} (HTTP ${status}) does not end the run`);
    assert.equal(job.index, 0, `nor move it past the file (HTTP ${status})`);
    assert.deepEqual([...job.failed], [], 'and the file is not counted as failed');
    assert.equal(job.networkStrikes, 1);
    assert.ok(job.waitingUntil > Date.now(), 'the run waits on an alarm');
    assert.equal(events.filter((event) => event.type === 'NXT_NDC_WAITING').at(-1)?.reason, 'network');

    // When the waits run out, the run stops with the outage as its reason.
    await saveNdcJob({ ...job, networkStrikes: NXTK.NETWORK_WAIT_MAX_STRIKES, waitingUntil: 0 });
    await advanceNdcJob(jobId);
    const stopped = await readNdcJob(jobId);
    assert.equal(stopped.status, 'error');
    assert.equal(stopped.lastError, 'server_error');
    assert.equal(events.filter((event) => event.type === 'NXT_NDC_DONE').at(-1)?.error, 'server_error');
    // The report says what Nexus answered as a status of its own, not only in its message.
    const failure = (await storageGetLocal(NXTK.ERROR_LOG_KEY, [])).filter((line) => line.code === 'queue_item_failed').at(-1);
    assert.equal(failure?.status, status, `the failure keeps HTTP ${status}`);
    assert.match(failure.technicalMessage, new RegExp(`^server_error \\| ${failedStep} HTTP ${status} \\| file 88`));
    assert.ok(!asked.includes(items[1].pageUrl), 'the next file is never requested during the outage');
  } finally {
    context.fetch = previousFetch;
    NXTK.retryDelayMs = previousDelay;
    global.chrome.alarms = savedAlarms;
    global.chrome.tabs.sendMessage = savedSendMessage;
    await storageSetLocal(NDC_JOBS_KEY, {});
  }
  assert.equal(context.connectionFailureCode({ status: 0, error: 'timed out' }), 'timeout', 'a request the timer cut off is a timeout');
  assert.equal(context.connectionFailureCode({ status: 0, error: 'Failed to fetch' }), 'network_error');
}

// Diagnostics #7: from 4.1.5 to 4.1.7 one file whose own link gave no answer was taken for a lost connection:
// the run waited on it for 17 minutes and then stopped. Nexus answers that file's page and the generator each
// time, so the file fails, with the connection failure as its reason, and the run goes on to the next.
async function oneSilentLinkDoesNotStopTheRun() {
  const previousFetch = context.fetch;
  const savedDelays = { retryDelayMs: NXTK.retryDelayMs, queueItemGapMs: NXTK.queueItemGapMs };
  const savedAlarms = global.chrome.alarms;
  const savedDownloads = global.chrome.downloads;
  const savedSendMessage = global.chrome.tabs.sendMessage;
  const jobId = 'testjob-silent-link';
  const items = [91, 92].map((fileId) => ({ fileId, historyId: String(fileId), gameId: '1704', name: `File ${fileId}.7z`,
    pageUrl: `https://www.nexusmods.com/skyrimspecialedition/mods/${fileId}`, sizeKb: 1 }));
  const link = (fileId) => `https://www.nexusmods.com/downloads/small-file-${fileId}`;
  const started = [];
  const run = async (answerLink) => {
    started.length = 0;
    context.fetch = async (url, options = {}) => {
      const target = String(url);
      if (/small-file-/.test(target)) return answerLink(target, options);
      const fileId = target.endsWith('?GenerateDownloadUrl') ? new URLSearchParams(options.body).get('fid') : '';
      return { ok: true, status: 200, url: target, headers: { get: () => '' },
        text: async () => (fileId ? JSON.stringify({ url: link(fileId) }) : '<a href="/auth/sign_out">Log out</a>') };
    };
    await Promise.all([
      storageSetLocal(NXTK.ERROR_LOG_KEY, []),
      storageSetLocal(`nxtk_ndc_items:${jobId}`, items),
      storageSetLocal(NDC_JOBS_KEY, { [jobId]: {
        id: jobId, tabId: 7, gameId: '1704', collectionId: 'silent', type: 'all', itemCount: 2, index: 0, completed: 0,
        failed: [], skipped: [], status: 'running', activeDownloadId: null, createdAt: Date.now(), updatedAt: Date.now()
      } })
    ]);
    await advanceNdcJob(jobId);
    return readNdcJob(jobId);
  };
  const refused = () => { throw new TypeError('Failed to fetch'); };
  const timedOut = () => { throw Object.assign(new Error('timed out'), { name: 'TimeoutError' }); };
  const savedRequest = context.fetchNdcResponse;
  try {
    Object.assign(NXTK, { retryDelayMs: () => 0, queueItemGapMs: () => 0 });
    global.chrome.alarms = { create: noop, clear: noop };
    global.chrome.tabs.sendMessage = (_tabId, _message, callback) => callback?.();
    global.chrome.downloads = { ...savedDownloads, search: (_query, callback) => callback([]),
      download: (request, callback) => { started.push(request.url); callback(9100 + started.length); } };

    // The link's server never answers, with cookies: no way to it is left.
    const served = { ok: true, status: 200, headers: { get: (name) => (/content-type/i.test(name) ? 'application/zip' : '') }, body: { cancel: async () => {} }, text: async () => '' };
    context.fetchNdcResponse = async (url, options, timeoutMs, extra) => (String(url) === link(91)
      ? { ok: false, status: 0, text: '', url: String(url), error: 'timed out', elapsedMs: 30000 }
      : savedRequest(url, options, timeoutMs, extra));
    const passed = await run((url) => ({ ...served, url }));
    assert.equal(passed.status, 'running', 'the run goes on');
    assert.deepEqual([passed.index, passed.failed.map(({ fileId, code }) => [fileId, code])], [1, [[91, 'timeout']]], 'past the one file, which keeps its reason');
    assert.deepEqual([Number(passed.networkStrikes || 0), Number(passed.waitingUntil || 0)], [0, 0], 'nothing is waited out');
    assert.deepEqual(started, [link(92)], 'and the next file is downloaded');
    const noted = (await storageGetLocal(NXTK.ERROR_LOG_KEY, [])).filter((line) => line.code === 'queue_item_failed');
    assert.equal(noted.length, 1);
    assert.match(noted[0].technicalMessage, /^timeout \| .*generator link: timed out after 30000ms/);
    context.fetchNdcResponse = savedRequest;

    // Refused at once with cookies, silent without: the browser's own download is given the link.
    const handed = await run((_url, options) => (options.credentials === 'include' ? refused() : timedOut()));
    assert.deepEqual([handed.index, handed.failed.length, Number.isInteger(handed.activeDownloadId)], [0, 0, true]);
    assert.deepEqual(started, [link(91)], 'the first file goes to the browser');
  } finally {
    context.fetchNdcResponse = savedRequest;
    context.fetch = previousFetch;
    Object.assign(NXTK, savedDelays);
    global.chrome.alarms = savedAlarms;
    global.chrome.downloads = savedDownloads;
    global.chrome.tabs.sendMessage = savedSendMessage;
    await storageSetLocal(NDC_JOBS_KEY, {});
    await storageSetLocal(NXTK.ERROR_LOG_KEY, []);
  }
}

// A full disk fails every file after the first one too, each after asking Nexus for a link, so the
// run stops on that file with one error that says what to do, and starting again picks it up.
async function fullDiskStopsTheRun() {
  const previousFetch = context.fetch;
  const savedDownloads = global.chrome.downloads;
  const savedSendMessage = global.chrome.tabs.sendMessage;
  const jobId = 'testjob-disk-full';
  const items = [61, 62, 63].map((fileId) => ({
    fileId, historyId: String(fileId), gameId: '1704', name: `File ${fileId}.7z`,
    pageUrl: `https://www.nexusmods.com/skyrimspecialedition/mods/${fileId}`, sizeKb: 10
  }));
  const records = new Map();
  const events = [];
  let generatorAsked = 0;
  try {
    await storageSetLocal(NXTK.ERROR_LOG_KEY, []);
    await storageSetLocal(`nxtk_ndc_items:${jobId}`, items);
    await storageSetLocal(NDC_JOBS_KEY, {
      [jobId]: {
        id: jobId, tabId: 7, gameId: '1704', collectionId: 'disk-full', type: 'all',
        itemCount: items.length, index: 0, completed: 0, failed: [], skipped: [], status: 'running',
        activeDownloadId: null, createdAt: Date.now(), updatedAt: Date.now()
      }
    });
    context.fetch = async (url) => {
      const generator = String(url).includes('GenerateDownloadUrl');
      if (generator) generatorAsked += 1;
      return {
        ok: true, status: 200, url: String(url),
        text: async () => (generator
          ? '{"url":"https://cf-files.nexus-cdn.com/1704/61/File-61.7z?md5=a&expires=1"}'
          : '<!doctype html><html><body><a href="/auth/sign_out">Log out</a></body></html>'),
        headers: { get: () => '' }
      };
    };
    global.chrome.downloads = {
      ...savedDownloads,
      download: (options, cb) => {
        const id = 9700 + records.size;
        records.set(id, { id, state: 'interrupted', error: 'FILE_NO_SPACE', canResume: false, url: options.url });
        setTimeout(() => cb(id), 1);
      },
      search: (query, cb) => cb(records.has(query.id) ? [structuredClone(records.get(query.id))] : []),
      cancel: (_id, cb) => { if (cb) cb(); },
      removeFile: (_id, cb) => { if (cb) cb(); },
      resume: (_id, cb) => { if (cb) cb(); }
    };
    global.chrome.tabs.sendMessage = (_tabId, message, callback) => {
      events.push(JSON.parse(JSON.stringify(message)));
      if (callback) callback();
    };

    await advanceNdcJob(jobId);
    let job = await readNdcJob(jobId);
    assert.equal(job.activeDownloadId, 9700);
    const next = await handleNdcDownloadTerminal(9700, 'interrupted', 'FILE_NO_SPACE');
    assert.equal(next, null, 'nothing more is started');
    job = await readNdcJob(jobId);
    assert.equal(job.status, 'error', 'the run stops');
    assert.equal(job.lastError, 'save_failed');
    assert.equal(job.index, 0, 'on the file that could not be saved, so starting again picks it up');
    assert.equal(generatorAsked, 1, 'no link is asked for the files after it');
    const done = events.filter((event) => event.type === 'NXT_NDC_DONE');
    assert.equal(done.length, 1);
    assert.equal(done[0].error, 'save_failed', 'the deck is told why, in words it has');
    const log = (await storageGetLocal(NXTK.ERROR_LOG_KEY, [])).filter((line) => line.code === 'queue_item_failed');
    assert.equal(log.length, 1, 'one error for the run');
    assert.equal(log[0].causeCode, 'save_failed');
    assert.match(log[0].technicalMessage, /^save_failed \| FILE_NO_SPACE \[disk\] \| file 61/);
  } finally {
    context.fetch = previousFetch;
    global.chrome.downloads = savedDownloads;
    global.chrome.tabs.sendMessage = savedSendMessage;
    await storageSetLocal(NDC_JOBS_KEY, {});
    await storageSetLocal(NXTK.ERROR_LOG_KEY, []);
  }
}

// One job whose reconcile throws used to end the loop before the 5-minute alarm was set again, so
// every other stuck job lost its recovery, and the failure was discarded unseen.
async function reconcileSurvivesAFailingJob() {
  const savedReconcile = context.reconcileNdcJob;
  const savedRecord = context.recordBackgroundError;
  const savedAlarms = global.chrome.alarms;
  const savedDownloads = global.chrome.downloads;
  const reconciled = [];
  const recorded = [];
  const alarms = [];
  try {
    global.chrome.downloads = { ...(savedDownloads || {}), download: noop, search: (_q, cb) => cb([]) };
    global.chrome.alarms = { create: (name, info) => alarms.push([name, info]), clear: noop };
    context.recordBackgroundError = (where, cause) => recorded.push([where, String(cause?.message || cause)]);
    context.reconcileNdcJob = async (id) => {
      reconciled.push(id);
      if (id === 'testjob-broken') throw new Error('storage read failed');
    };
    const base = { gameId: 'g', type: 'all', itemCount: 1, index: 0, completed: 0, failed: [], status: 'running',
      activeDownloadId: null, createdAt: Date.now(), updatedAt: Date.now() };
    await storageSetLocal(NDC_JOBS_KEY, {
      'testjob-broken': { ...base, id: 'testjob-broken', collectionId: 'c1' },
      'testjob-fine': { ...base, id: 'testjob-fine', collectionId: 'c2' }
    });
    await context.reconcileNdcJobs();
    assert.deepEqual(reconciled.sort(), ['testjob-broken', 'testjob-fine'], 'every running job is reconciled');
    assert.ok(alarms.some(([name]) => name === 'nxtk-reconcile'), 'the reconcile alarm is armed again');
    assert.ok(recorded.some(([, message]) => /storage read failed/.test(message)), 'and the failure is recorded');
  } finally {
    context.reconcileNdcJob = savedReconcile;
    context.recordBackgroundError = savedRecord;
    global.chrome.alarms = savedAlarms;
    global.chrome.downloads = savedDownloads;
    await storageSetLocal(NDC_JOBS_KEY, {});
  }
}

// The top-level job-list read can fail before any individual job is reached. That does not prove
// that all queues are finished, so the recovery alarm must survive and retry the durable list.
async function reconcileReadFailureKeepsRecovery() {
  const savedGet = global.chrome.storage.local.get;
  const savedDownloads = global.chrome.downloads;
  const savedAlarms = global.chrome.alarms;
  const savedReconcile = context.reconcileNdcJob;
  const savedRecord = context.recordBackgroundError;
  const jobId = 'testjob-unreadable';
  const jobs = { [jobId]: { id: jobId, gameId: '1704', collectionId: 'unreadable', type: 'all',
    itemCount: 1, index: 0, completed: 0, failed: [], status: 'running', activeDownloadId: null,
    waitingUntil: Date.now() + 300000, createdAt: Date.now(), updatedAt: Date.now() } };
  await storageSetLocal(NDC_JOBS_KEY, jobs);
  const armed = [];
  const cleared = [];
  const recovered = [];
  const errors = [];
  try {
    global.chrome.downloads = { download: noop, search: (_q, cb) => cb([]) };
    global.chrome.alarms = { create: (name) => armed.push(name), clear: (name) => cleared.push(name) };
    context.recordBackgroundError = (_where, error) => errors.push(String(error?.message || error));
    context.reconcileNdcJob = async (id) => recovered.push(id);
    global.chrome.storage.local.get = (keys, callback) => {
      if (keys !== NDC_JOBS_KEY) return savedGet(keys, callback);
      global.chrome.runtime.lastError = { message: 'download jobs temporarily unreadable' };
      callback({});
      global.chrome.runtime.lastError = null;
    };
    await context.reconcileNdcJobs();
    assert.ok(armed.includes('nxtk-reconcile'), 'unreadable job storage retains the recovery alarm');
    assert.equal(cleared.includes('nxtk-reconcile'), false, 'unknown jobs are not treated as an empty list');
    assert.deepEqual(recovered, [], 'no job is guessed from an unreadable list');
    assert.ok(errors.some((message) => message.includes('temporarily unreadable')), 'the read failure is recorded');
    global.chrome.storage.local.get = savedGet;
    assert.deepEqual(await storageGetLocal(NDC_JOBS_KEY, null), jobs, 'durable waiting jobs are not replaced');
    await context.reconcileNdcJobs();
    assert.deepEqual(recovered, [jobId], 'a later readable pass can recover the original job');
  } finally {
    global.chrome.storage.local.get = savedGet;
    global.chrome.downloads = savedDownloads;
    global.chrome.alarms = savedAlarms;
    context.reconcileNdcJob = savedReconcile;
    context.recordBackgroundError = savedRecord;
    global.chrome.runtime.lastError = null;
    await storageSetLocal(NDC_JOBS_KEY, {});
  }
}

// Importing files into the download history while that collection's queue is running: the page used
// to read the history, merge, then replace the lists, so an id the queue added in between was lost
// and that file downloaded again next run. The worker now merges inside its own write queue.
async function historyImportMergesWithRunningQueue() {
  const S = context.__STORAGE_HANDLERS;
  const branch = { gameId: 'g-merge', collectionId: 'c-merge' };
  await storageSetLocal(STORAGE_HISTORY_KEY, { 'g-merge': { 'c-merge': { all: ['1704:1'], mandatory: [], optional: [] } } });
  await Promise.all([
    S.NDC_HISTORY_ADD({ ...branch, type: 'all', fileId: '1704:2' }),
    S.NDC_HISTORY_MERGE({ ...branch, lists: { all: ['1704:3', 'bad id'], mandatory: ['1704:3'] } })
  ]);
  const stored = (await storageGetLocal(STORAGE_HISTORY_KEY, {}))['g-merge']['c-merge'];
  assert.deepEqual([...stored.all].sort(), ['1704:1', '1704:2', '1704:3'], 'the queue\'s entry and the imported one both survive');
  assert.deepEqual([...stored.mandatory], ['1704:3']);
  assert.deepEqual([...stored.optional], [], 'a type the import does not name is left as it was');
  await assert.rejects(
    () => S.NDC_HISTORY_MERGE({ ...branch, lists: { all: Array.from({ length: 10000 }, (_, i) => `1704:${i + 10}`) } }),
    /history-too-large/, 'the merged list keeps the history cap');
  await assert.rejects(() => S.NDC_HISTORY_MERGE({ ...branch, lists: null }), /invalid-lists/);
  const page = fs.readFileSync('src/content/ui-collection.js', 'utf8');
  const importer = page.slice(page.indexOf("$('#nxtk-import-mods')"), page.indexOf("$('#nxtk-import-info')"));
  assert.match(importer, /mergeCollectionHistory\(/, 'the import asks the worker to merge');
  assert.doesNotMatch(importer, /getHistory\(/, 'and no longer reads the history to replace it');
}

// A tab that hits a rate limit tells the worker's queue, which must keep the later of the two waits:
// the tab's own read-then-write could replace the queue's longer wait with a shorter one.
async function rateLimitFromATabKeepsTheLongerWait() {
  const S = context.__STORAGE_HANDLERS;
  const key = 'nxtk_ndc_rate_limit';
  const now = Date.now();
  await storageSetLocal(key, { until: now + 120000 });
  await S.NDC_RATE_LIMIT_PUBLISH({ until: now + 60000 });
  assert.equal((await storageGetLocal(key, null)).until, now + 120000, 'a shorter wait never replaces a longer one');
  await S.NDC_RATE_LIMIT_PUBLISH({ until: now + 300000 });
  assert.equal((await storageGetLocal(key, null)).until, now + 300000, 'a longer one does');
  await S.NDC_RATE_LIMIT_PUBLISH({ until: now + 10 * 3600 * 1000 });
  assert.ok((await storageGetLocal(key, null)).until <= Date.now() + 3600 * 1000, 'a page cannot hold the queue for more than an hour');
  await S.NDC_RATE_LIMIT_PUBLISH({ until: 'soon' });
  await storageSetLocal(key, { until: 0 });
  const storage = fs.readFileSync('src/content/storage.js', 'utf8');
  assert.match(storage.slice(storage.indexOf('async function saveRateLimit')), /NDC_RATE_LIMIT_PUBLISH/, 'tabs publish through the worker');
}

// A history at its cap is a limit the user reached, not a fault in the extension: it is answered,
// not reported as a critical background error.
async function historyLimitIsNotACrash() {
  await storageSetLocal(NXTK.ERROR_LOG_KEY, []);
  const reply = await new Promise((resolve) => messageListeners[0](
    { type: 'NDC_HISTORY_SET_COLLECTION', payload: { gameId: 'g1', collectionId: 'c1', lists: { all: Array.from({ length: 10001 }, (_, i) => String(i + 1)) } } },
    { id: 'test-extension-id', url: 'https://www.nexusmods.com/skyrimspecialedition/collections/abc', tab: { id: 7 } },
    resolve
  ));
  assert.equal(reply.ok, false);
  assert.equal(reply.error, 'history-too-large');
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(await storageGetLocal(NXTK.ERROR_LOG_KEY, []), [], 'nothing was logged');
}

// "Sent to Vortex" lists are written beside the downloaded ones; nothing else new is accepted.
async function vortexSentHistoryIsAccepted() {
  const send = (type, payload) => new Promise((resolve) => {
    messageListeners[0](
      { type, payload },
      { id: 'test-extension-id', url: 'https://www.nexusmods.com/skyrimspecialedition/collections/abc', tab: { id: 7 } },
      resolve
    );
  });
  const base = { gameId: 'gv', collectionId: 'cv' };
  const added = await send('NDC_HISTORY_ADD', { ...base, type: 'vortexSent_all', fileId: 123 });
  assert.equal(added.ok, true, 'a vortexSent_all entry is accepted');
  assert.deepEqual([...added.value.collection.vortexSent_all], [123]);
  assert.equal(added.value.collection.all, undefined, 'and is not recorded as downloaded');
  const bogus = await send('NDC_HISTORY_ADD', { ...base, type: 'vortexSent_bogus', fileId: 1 });
  assert.equal(bogus.error, 'invalid-history-type', 'only the known types get a sent list');
  const cleared = await send('NDC_HISTORY_CLEAR_TYPE', { ...base, type: 'vortexSent_all' });
  assert.equal(cleared.ok, true);
  assert.deepEqual([...cleared.value.collection.vortexSent_all], [], 'Redownload can clear the sent list');
}

// Nexus refusing the account answers every file the same way. Each one was tried, up to six requests a file,
// so a collection of 1,000 files made thousands of requests for nothing (Nexus's terms ask for the opposite).
async function oneReasonForEveryFilePausesTheRun() {
  const savedFetch = context.fetch;
  const savedDownloads = global.chrome.downloads;
  const savedAlarms = global.chrome.alarms;
  const savedSend = global.chrome.tabs.sendMessage;
  const savedDelay = NXTK.retryDelayMs;
  const events = [];
  let refuse = true;
  let asked = 0;
  const items = Array.from({ length: 30 }, (_, i) => ({
    fileId: 700 + i, historyId: String(700 + i), gameId: '1704', name: `File ${i + 1}.7z`,
    pageUrl: `https://www.nexusmods.com/skyrimspecialedition/mods/${700 + i}`, sizeKb: 10
  }));
  try {
    NXTK.retryDelayMs = () => 0;
    await storageSetLocal(NDC_JOBS_KEY, {});
    await storageSetLocal(NXTK.SETTINGS_KEY, { ...NXTK.DEFAULTS, BrowserQueuePauseSeconds: 0 });
    await storageSetLocal('nxtk_ndc_rate_limit', { until: 0 });
    global.chrome.downloads = { ...savedDownloads, download: noop, search: (_query, cb) => cb([]) };
    global.chrome.alarms = { create: noop, clear: noop };
    global.chrome.tabs.sendMessage = (_tab, message, callback) => { events.push(message); callback?.(); };
    context.fetch = async (url) => {
      asked += 1;
      const status = refuse ? 403 : 404;
      return { ok: false, status, url: String(url), text: async () => '<html><body>Forbidden</body></html>', headers: { get: () => '' } };
    };
    const { jobId } = await NDC_QUEUE_HANDLERS.NDC_QUEUE_START({ gameId: '1704', collectionId: 'refused', type: 'all', items }, { tab: { id: 7 } });
    let job = await readNdcJob(jobId);
    assert.equal(job.status, 'paused', 'the run stands still instead of asking for the other 22 files');
    assert.equal(jobFailureCount(job), NXTK.FAILURE_STREAK_LIMIT);
    assert.equal(job.index, NXTK.FAILURE_STREAK_LIMIT, 'it goes on from the file after the last one it tried');
    assert.equal(asked, NXTK.FAILURE_STREAK_LIMIT * 3, 'three tries for each of the eight files, and none after them');
    const state = events.at(-1);
    assert.equal(state.type, 'NXT_NDC_STATE');
    assert.deepEqual([state.status, state.pausedFor], ['paused', 'page_request_failed'], 'the deck is told why');
    const status = await NDC_QUEUE_HANDLERS.NDC_QUEUE_STATUS({ jobId });
    assert.equal(status.pausedFor, 'page_request_failed');
    const listed = (await NDC_QUEUE_HANDLERS.NDC_QUEUE_LIST()).find((entry) => entry.jobId === jobId);
    assert.equal(listed.pausedFor, 'page_request_failed', 'the popup can say it too');
    const attached = await NDC_QUEUE_HANDLERS.NDC_QUEUE_ATTACH({ gameId: '1704', collectionId: 'refused' }, { tab: { id: 7 } });
    assert.equal(attached.pausedFor, 'page_request_failed', 'and a page loaded again');
    assert.match(NXTK.pausedReasonText('page_request_failed'), /same reason/);

    // Resume gives it as many tries again, and no more.
    await NDC_QUEUE_HANDLERS.NDC_QUEUE_RESUME({ jobId });
    job = await readNdcJob(jobId);
    assert.deepEqual([job.status, job.index], ['paused', NXTK.FAILURE_STREAK_LIMIT * 2]);

    // Once Nexus answers for the files, the run goes to its end: a removed file ends the streak.
    refuse = false;
    await NDC_QUEUE_HANDLERS.NDC_QUEUE_RESUME({ jobId });
    job = await readNdcJob(jobId);
    assert.deepEqual([job.status, job.index], ['partial', items.length]);
    assert.equal((await NDC_QUEUE_HANDLERS.NDC_QUEUE_STATUS({ jobId })).pausedFor, '');

    // A pause the person chose carries no reason, and the last files of a run are not worth pausing for.
    refuse = true;
    const short = await NDC_QUEUE_HANDLERS.NDC_QUEUE_START({ gameId: '1704', collectionId: 'short', type: 'all',
      items: items.slice(0, NXTK.FAILURE_STREAK_LIMIT) }, { tab: { id: 7 } });
    assert.equal((await readNdcJob(short.jobId)).status, 'partial', 'nothing is left to pause for');
  } finally {
    context.fetch = savedFetch;
    global.chrome.downloads = savedDownloads;
    global.chrome.alarms = savedAlarms;
    global.chrome.tabs.sendMessage = savedSend;
    NXTK.retryDelayMs = savedDelay;
    await storageSetLocal(NDC_JOBS_KEY, {});
    await storageSetLocal(NXTK.SETTINGS_KEY, { ...NXTK.DEFAULTS });
  }
}

// "Slow down" as the only answer, hour after hour: the queue asked again after every wait and never said
// anything was wrong. It pauses after twelve waits in a row; one file in between starts the count again.
async function endlessRateLimitPausesTheRun() {
  const savedFetch = context.fetch;
  const savedAlarms = global.chrome.alarms;
  const savedSend = global.chrome.tabs.sendMessage;
  const rateKey = 'nxtk_ndc_rate_limit';
  const jobId = 'testjob-endless429';
  const events = [];
  const item = { fileId: 900, historyId: '900', gameId: '1704', name: 'Throttled.7z',
    pageUrl: 'https://www.nexusmods.com/skyrimspecialedition/mods/900', sizeKb: 10 };
  try {
    global.chrome.alarms = { create: noop, clear: noop };
    global.chrome.tabs.sendMessage = (_tab, message, callback) => { events.push(message); callback?.(); };
    context.fetch = async (url) => ({ ok: false, status: 429, url: String(url), text: async () => '', headers: { get: () => '' } });
    await storageSetLocal(`nxtk_ndc_items:${jobId}`, [item]);
    await storageSetLocal(NDC_JOBS_KEY, { [jobId]: { id: jobId, tabId: 7, gameId: '1704', collectionId: 'throttled', type: 'all',
      itemCount: 1, index: 0, completed: 0, failed: [], status: 'running', activeDownloadId: null, createdAt: Date.now(), updatedAt: Date.now() } });
    let waits = 0;
    for (; waits < 40; waits += 1) {
      await storageSetLocal(rateKey, { until: 0 });
      await advanceNdcJob(jobId);
      if ((await readNdcJob(jobId)).status === 'paused') break;
    }
    const job = await readNdcJob(jobId);
    assert.equal(waits, 12, 'twelve waits, and the thirteenth "slow down" pauses the run');
    assert.deepEqual([job.pausedFor, job.index, jobFailureCount(job)], ['rate_limited', 0, 0], 'the file keeps its place and has not failed');
    assert.ok((await storageGetLocal(rateKey, null)).until > Date.now(), 'the wait Nexus asked for still holds after Resume');
    assert.equal(events.at(-1).type, 'NXT_NDC_STATE');
    assert.match(NXTK.pausedReasonText('rate_limited'), /slow down/);
  } finally {
    context.fetch = savedFetch;
    global.chrome.alarms = savedAlarms;
    global.chrome.tabs.sendMessage = savedSend;
    await storageSetLocal(rateKey, { until: 0 });
    await storageSetLocal(NDC_JOBS_KEY, {});
  }
}

// A run that got every file empties its lists. The history view then said "0 downloaded, 40 missing" and
// offered to download all of them again. What the run did is kept beside the empty lists.
async function aCompleteRunIsRemembered() {
  const S = context.__STORAGE_HANDLERS;
  const base = { gameId: 'gdone', collectionId: 'cdone' };
  const stored = async () => (await storageGetLocal(STORAGE_HISTORY_KEY, {}))?.gdone?.cdone;
  const finish = async (id, extra) => {
    await storageSetLocal(NDC_JOBS_KEY, { [id]: { id, tabId: 7, ...base, type: 'all', itemCount: 2, index: 2, completed: 2,
      failed: [], skipped: [], status: 'running', activeDownloadId: null, createdAt: Date.now(), updatedAt: Date.now(), ...extra } });
    await context.finishNdcJob(await readNdcJob(id));
    assert.equal((await readNdcJob(id)).status, 'finished');
  };
  try {
    await storageSetLocal(STORAGE_HISTORY_KEY, { gdone: { cdone: { all: ['1', '2', '3'] } } });
    await finish('testjob-done1', { runTotal: 3 });
    let collection = await stored();
    assert.deepEqual([...collection.all], [], 'the next run asks for every file again, as before');
    assert.deepEqual({ ...collection.lastComplete, at: 0 }, { at: 0, type: 'all', method: 'browser', count: 3 });
    const files = ['1', '2', '3'];
    const view = NXTK.summarizeCollectionHistory(collection, 'all', files, { includeSubsets: true, idsByType: { all: files } });
    assert.deepEqual([view.downloaded, view.missing.length], [3, 0], 'the view says what the run did');

    // Retry failed and Resend missing are runs of some of the files: the list of the others stays.
    await storageSetLocal(STORAGE_HISTORY_KEY, { gdone: { cdone: { all: ['1', '2', '3'] } } });
    await finish('testjob-done2', { runTotal: 1, partial: true });
    collection = await stored();
    assert.deepEqual([[...collection.all], collection.lastComplete], [['1', '2', '3'], undefined]);

    // A run that began before the update has no total: its own list says how many files it got.
    await finish('testjob-done3', {});
    assert.equal((await stored()).lastComplete.count, 3);

    // Vortex: what was sent is kept as sent, and both lists are emptied.
    await storageSetLocal(STORAGE_HISTORY_KEY, { gdone: { cdone: { all: ['1'], vortexSent_all: ['2', '3'] } } });
    await S.NDC_HISTORY_COMPLETE({ ...base, type: 'all', method: 'vortex', count: 3 });
    collection = await stored();
    assert.deepEqual([[...collection.all], [...collection.vortexSent_all], collection.lastComplete.method], [[], [], 'vortex']);
    await assert.rejects(() => S.NDC_HISTORY_COMPLETE({ ...base, type: 'vortexSent_all', count: 1 }), /invalid-history-type/);

    // Clear history forgets all of it in one write, and the answer is enough to put it back.
    await S.NDC_HISTORY_ADD({ ...base, type: 'mandatory', fileId: '1704:9' });
    await S.NDC_HISTORY_ADD({ ...base, type: 'vortexSent_optional', fileId: 77 });
    const before = JSON.parse(JSON.stringify(await stored()));
    const answer = await S.NDC_HISTORY_CLEAR_COLLECTION(base);
    assert.deepEqual({ ...answer.collection }, {});
    assert.deepEqual({ ...await stored() }, {});
    await S.NDC_HISTORY_ADD({ ...base, type: 'mandatory', fileId: '1704:10' });
    await S.NDC_HISTORY_MERGE({ ...base, lists: JSON.parse(JSON.stringify(answer.cleared)) });
    const back = await stored();
    assert.deepEqual([...back.mandatory].sort(), ['1704:10', '1704:9'], 'a file added in between is kept');
    assert.deepEqual([...back.vortexSent_optional], [77]);
    assert.deepEqual({ ...back.lastComplete }, before.lastComplete);
  } finally {
    await storageSetLocal(NDC_JOBS_KEY, {});
    await storageSetLocal(STORAGE_HISTORY_KEY, {});
  }
}

// A closed tab's run is over. Its claim stood for up to 45 seconds more, so the collection could not be started
// again: "already downloading in another tab. Stop it there first, or close that tab."
async function aClosedTabGivesItsCollectionBack() {
  const claim = (id, collectionId = 'c-tab') => NDC_QUEUE_HANDLERS.NDC_RUN_CLAIM({ gameId: 'g', collectionId, method: 'vortex' }, { tab: { id } });
  assert.equal((await claim(71)).granted, true);
  assert.equal((await claim(72, 'c-other')).granted, true);
  assert.equal((await claim(73)).granted, false, 'one tab at a time runs a collection');
  for (const listen of tabRemovedListeners) listen(71);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal((await claim(73)).granted, true, 'the collection starts in a new tab as soon as the old one is closed');
  assert.equal((await claim(74, 'c-other')).granted, false, 'a tab that is still open keeps its own');
  await NDC_QUEUE_HANDLERS.NDC_RUN_RELEASE({ gameId: 'g', collectionId: 'c-tab' }, { tab: { id: 73 } });
  await NDC_QUEUE_HANDLERS.NDC_RUN_RELEASE({ gameId: 'g', collectionId: 'c-other' }, { tab: { id: 72 } });
}

// A hidden tab renews its claim once a minute (Chrome 88), while the claim ran out after 45 seconds: a second tab
// could start the collection that was still running in the first.
async function aHiddenTabKeepsItsCollection() {
  const claims = 'nxtk_ndc_run_claims';
  const claim = (id) => NDC_QUEUE_HANDLERS.NDC_RUN_CLAIM({ gameId: 'g', collectionId: 'c-hidden', method: 'vortex' }, { tab: { id } });
  const renewed = (ago) => storageSetLocal(claims, { 'g/c-hidden': { tabId: 91, at: Date.now() - ago, method: 'vortex' } });
  try {
    for (const ago of [60000, 120000]) {
      await renewed(ago);
      assert.equal((await claim(92)).granted, false, `renewed ${ago / 1000} s ago, the run still has its collection`);
    }
    await renewed(151000);
    assert.equal((await claim(92)).granted, true, 'a run that is gone gives it back in two and a half minutes');
  } finally {
    await storageSetLocal(claims, {});
  }
}

// A finished file whose history could not be written (the store full, the list at its limit) ended the whole run
// as an error, with the files after it never asked for.
async function aFailedHistoryWriteDoesNotEndTheRun() {
  const S = context.__STORAGE_HANDLERS;
  const saved = { add: S.NDC_HISTORY_ADD, complete: S.NDC_HISTORY_COMPLETE, count: S.TOTAL_DOWNLOADS_INCREMENT };
  const savedDownloads = global.chrome.downloads;
  const savedFetch = context.fetch;
  const savedSend = global.chrome.tabs.sendMessage;
  const events = [];
  const items = [801, 802].map((fileId) => ({ fileId, historyId: String(fileId), gameId: '1704', name: `File ${fileId}.7z`,
    pageUrl: `https://www.nexusmods.com/skyrimspecialedition/mods/${fileId}`, sizeKb: 1 }));
  const refuse = async () => { throw new Error('QUOTA_BYTES quota exceeded'); };
  try {
    await storageSetLocal(NXTK.ERROR_LOG_KEY, []);
    await storageSetLocal(NXTK.SETTINGS_KEY, { ...NXTK.DEFAULTS, BrowserQueuePauseSeconds: 0 });
    await storageSetLocal('nxtk_ndc_rate_limit', { until: 0 });
    Object.assign(S, { NDC_HISTORY_ADD: refuse, NDC_HISTORY_COMPLETE: refuse, TOTAL_DOWNLOADS_INCREMENT: refuse });
    let nextId = 8800;
    const records = new Map();
    global.chrome.downloads = { ...savedDownloads,
      download: (options, cb) => {
        nextId += 1;
        records.set(nextId, { id: nextId, state: 'complete', url: options.url, filename: `/d/${nextId}.7z`, bytesReceived: 1024, totalBytes: 1024, fileSize: 1024, exists: true });
        cb(nextId);
      },
      search: (query, cb) => cb(records.has(query.id) ? [records.get(query.id)] : []) };
    global.chrome.tabs.sendMessage = (_tab, message, callback) => { events.push(message); callback?.(); };
    context.fetch = async (url) => ({ ok: true, status: 200, url: String(url), headers: { get: () => '' },
      text: async () => String(url).includes('GenerateDownloadUrl')
        ? JSON.stringify({ url: 'https://cf-files.nexus-cdn.com/1704/1/Archive.7z?md5=a' }) : '<a href="/auth/sign_out">Log out</a>' });
    const { jobId } = await NDC_QUEUE_HANDLERS.NDC_QUEUE_START({ gameId: '1704', collectionId: 'nowrite', type: 'all', items, runTotal: 2 }, { tab: { id: 7 } });
    for (const id of [8801, 8802]) {
      const next = await handleNdcDownloadTerminal(id, 'complete', null);
      if (next) await context.processNdcJob(next);
    }
    const job = await readNdcJob(jobId);
    assert.deepEqual([job.status, job.completed, job.lastError], ['finished', 2, undefined], 'both files were fetched and the run ended well');
    assert.equal(events.filter((event) => event.itemState === 'complete').length, 2);
    await new Promise((resolve) => setTimeout(resolve, 10));
    const log = await storageGetLocal(NXTK.ERROR_LOG_KEY, []);
    assert.equal(log.some((entry) => entry.context === 'collection history' && /quota/.test(entry.technicalMessage)), true, 'what went wrong is still recorded');
  } finally {
    Object.assign(S, { NDC_HISTORY_ADD: saved.add, NDC_HISTORY_COMPLETE: saved.complete, TOTAL_DOWNLOADS_INCREMENT: saved.count });
    global.chrome.downloads = savedDownloads;
    global.chrome.tabs.sendMessage = savedSend;
    context.fetch = savedFetch;
    await storageSetLocal(NDC_JOBS_KEY, {});
    await storageSetLocal(NXTK.ERROR_LOG_KEY, []);
    await storageSetLocal(NXTK.SETTINGS_KEY, { ...NXTK.DEFAULTS });
  }
}

// The worker fetches a collection on its own, and left nothing in the debug log: a report about a failed file had
// only its last error. One line for a file that went through, every step of one that did not.
async function aRunLeavesItsStepsInTheDebugLog() {
  const savedDownloads = global.chrome.downloads;
  const savedFetch = context.fetch;
  const savedSession = global.chrome.storage.session;
  const items = [901, 902, 903].map((fileId) => ({ fileId, historyId: String(fileId), gameId: '1704', name: `A private name ${fileId}.7z`,
    pageUrl: `https://www.nexusmods.com/skyrimspecialedition/mods/${fileId}`, sizeKb: 1 }));
  const run = async (DebugLogs, collectionId) => {
    await storageSetLocal(NXTK.DEBUG_LOG_KEY, []);
    await storageSetLocal(NXTK.ERROR_LOG_KEY, []);
    await storageSetLocal(NDC_JOBS_KEY, {});
    await storageSetLocal(NXTK.SETTINGS_KEY, { ...NXTK.DEFAULTS, BrowserQueuePauseSeconds: 0, DebugLogs });
    const { jobId } = await NDC_QUEUE_HANDLERS.NDC_QUEUE_START({ gameId: '1704', collectionId, type: 'all', items, run: 'A-7K2F' }, { tab: { id: 7 } });
    for (let step = 0; step < 6; step += 1) {
      const job = await readNdcJob(jobId);
      if (job.status !== 'running' || job.activeDownloadId === null) break;
      const record = records.get(job.activeDownloadId);
      const next = await handleNdcDownloadTerminal(record.id, record.state, record.error || null);
      if (next) await context.processNdcJob(next);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
    return { job: await readNdcJob(jobId), log: await storageGetLocal(NXTK.DEBUG_LOG_KEY, []), errors: await storageGetLocal(NXTK.ERROR_LOG_KEY, []) };
  };
  const records = new Map();
  let nextId = 8900;
  try {
    await storageSetLocal('nxtk_ndc_rate_limit', { until: 0 });
    global.chrome.downloads = { ...savedDownloads,
      download: (options, cb) => {
        nextId += 1;
        const failing = options.url.includes('File-902');
        records.set(nextId, { id: nextId, url: options.url, filename: `/d/${nextId}.7z`, bytesReceived: 1024, totalBytes: 1024, fileSize: 1024,
          ...(failing ? { state: 'interrupted', error: 'SERVER_FORBIDDEN', exists: false } : { state: 'complete', exists: true }) });
        cb(nextId);
      },
      cancel: (_id, cb) => cb?.(), erase: (_query, cb) => cb?.([]), removeFile: (_id, cb) => cb?.(),
      search: (query, cb) => cb(records.has(query.id) ? [records.get(query.id)] : []) };
    let asked = '';
    context.fetch = async (url, options) => {
      const generator = String(url).includes('GenerateDownloadUrl');
      if (generator) asked = new URLSearchParams(options.body).get('fid');
      if (String(url).endsWith('/mods/903')) return { ok: false, status: 404, url: String(url), headers: { get: () => '' }, text: async () => '' };
      return { ok: true, status: 200, url: String(url), headers: { get: () => '' }, text: async () => (generator
        ? JSON.stringify({ url: `https://cf-files.nexus-cdn.com/1704/1/File-${asked}.7z?md5=secretvalue&expires=1` }) : '<a href="/auth/sign_out">Log out</a>') };
    };
    const { job, log, errors } = await run(true, 'logged');
    assert.deepEqual([job.status, job.completed], ['partial', 1]);
    assert.ok(log.every((line) => line.run === 'A-7K2F' && line.page === 'collection' && line.dest === 'browser'), 'every line belongs to the attempt its page started');
    const of = (id) => log.filter((line) => line.text.startsWith(`file ${id}`)).map((line) => line.stage);
    assert.deepEqual(of(901), ['done'], 'one line for a file that went through');
    assert.deepEqual(of(902), ['page', 'link', 'start', 'transfer', 'page', 'link', 'start', 'failed'], 'every step of one that did not');
    assert.deepEqual(of(903), ['skipped']);
    const text = (stage) => log.filter((line) => line.stage === stage).map((line) => line.text);
    assert.deepEqual(text('run'), ['run started: 3 files (all)', 'run ended: partial; 1 of 3 downloaded, 1 failed, 1 skipped']);
    assert.match(text('failed')[0], /^file 902 failed: SERVER_FORBIDDEN \[link\]/);
    assert.equal(text('skipped')[0], 'file 903 skipped (mod_unavailable), 3 of 3');
    assert.equal(log.find((line) => line.stage === 'failed').level, 'error');
    assert.doesNotMatch(JSON.stringify(log), /secretvalue|private name|nexus-cdn/, 'no link and no name');
    // The report about the file takes the steps with it, though the entry comes from the worker and not from a page.
    const entry = errors.find((item) => item.code === 'queue_item_failed');
    assert.equal(entry.run, 'A-7K2F');
    const reported = NXTK.autoReportDiagnostics(entry, log, Date.now()).logs.map((line) => line.text);
    assert.equal(reported.some((line) => /^\[A-7K2F failed \d+ms browser\] file 902 failed/.test(line)), true);

    const quiet = await run(false, 'quiet');
    assert.equal(quiet.job.completed, 1);
    assert.deepEqual(quiet.log, [], 'nothing is written while debug logs are off');
  } finally {
    global.chrome.downloads = savedDownloads;
    global.chrome.storage.session = savedSession;
    context.fetch = savedFetch;
    await storageSetLocal(NDC_JOBS_KEY, {});
    await storageSetLocal(NXTK.DEBUG_LOG_KEY, []);
    await storageSetLocal(NXTK.ERROR_LOG_KEY, []);
    await storageSetLocal(NXTK.SETTINGS_KEY, { ...NXTK.DEFAULTS });
  }
}

// Closing the browser ends the runs in its tabs too, and can leave their claims behind. Started again right
// after, the collection was "already downloading in another tab", with no such tab.
async function aClosedBrowserGivesItsCollectionsBack() {
  const savedSession = global.chrome.storage.session;
  let session = 0;
  const open = (number) => { session = number; vm.runInContext('browserSessionTask = null', context); };
  const claim = (id, collectionId = 'c-left') => NDC_QUEUE_HANDLERS.NDC_RUN_CLAIM({ gameId: 'g', collectionId, method: 'vortex' }, { tab: { id } });
  global.chrome.storage.session = { get: (key, cb) => cb({ [key]: session }), set: (_items, cb) => cb?.(), remove: (_key, cb) => cb?.() };
  try {
    open(100);
    assert.equal((await claim(81)).granted, true);
    assert.equal((await claim(82)).granted, false, 'a run of this browser session keeps its collection');
    assert.equal((await claim(83, 'c-other')).granted, true, 'another collection is saved beside it');
    open(200);
    assert.equal((await claim(82)).granted, true, 'a run of an earlier session does not keep it');
    assert.equal((await claim(84)).granted, false, 'and the new run keeps it in turn');
    await storageSetLocal('nxtk_ndc_run_claims', { 'g/c-left': { tabId: 81, at: Date.now(), method: 'vortex' } });
    assert.equal((await claim(82)).granted, false, 'a claim of an older version runs out by itself, as before');
  } finally {
    global.chrome.storage.session = savedSession;
    vm.runInContext('browserSessionTask = null', context);
    await storageSetLocal('nxtk_ndc_run_claims', {});
  }
}

// Stress: a 2000-mod collection's history fits the storage quota and stays quick to write.
async function largeHistoryFitsTheQuota() {
  const send = (type, payload) => new Promise((resolve) => {
    messageListeners[0]({ type, payload }, { id: 'test-extension-id', url: 'https://www.nexusmods.com/skyrimspecialedition/collections/big', tab: { id: 7 } }, resolve);
  });
  const base = { gameId: 'gbig', collectionId: 'cbig' };
  const ids = Array.from({ length: 2000 }, (_, i) => 1000000 + i);
  const startedAt = Date.now();
  const set = await send('NDC_HISTORY_SET_COLLECTION', { ...base, lists: { all: ids } });
  assert.equal(set.ok, true, '2000 downloaded entries are accepted at once');
  for (const id of ids.slice(0, 2000)) {
    const added = await send('NDC_HISTORY_ADD', { ...base, type: 'vortexSent_all', fileId: id });
    assert.equal(added.ok, true);
  }
  const elapsed = Date.now() - startedAt;
  assert.ok(elapsed < 20000, `2000 sequential history writes took ${elapsed} ms`);
  const history = await storageGetLocal(STORAGE_HISTORY_KEY, null);
  const collection = history.gbig.cbig;
  assert.equal(collection.all.length, 2000);
  assert.equal(collection.vortexSent_all.length, 2000);
  const bytes = Buffer.byteLength(JSON.stringify(history));
  // chrome.storage.local allows 10 MB without unlimitedStorage; one big collection must stay a tiny share.
  assert.ok(bytes < 200 * 1024, `history for 2x2000 ids is ${bytes} bytes`);
  const dup = await send('NDC_HISTORY_ADD', { ...base, type: 'vortexSent_all', fileId: ids[0] });
  assert.equal(dup.value.collection.vortexSent_all.length, 2000, 'a repeat id is not stored twice');
  await send('NDC_HISTORY_CLEAR_TYPE', { ...base, type: 'vortexSent_all' });
  await send('NDC_HISTORY_CLEAR_TYPE', { ...base, type: 'all' });
}

// A failed read must stop a write, never replace the stored value with the empty fallback.
async function failedReadNeverOverwrites() {
  const N = context.NXTK;
  await storageSetLocal(N.SETTINGS_KEY, { ...N.DEFAULTS, HideDownloadPopup: true });
  const realGet = global.chrome.storage.local.get;
  global.chrome.storage.local.get = (keys, cb) => {
    global.chrome.runtime.lastError = { message: 'read failed' };
    cb && cb({});
    global.chrome.runtime.lastError = null;
  };
  try {
    await assert.rejects(context.__STORAGE_HANDLERS.SETTINGS_PATCH({ patch: { HideDownloadPopup: false } }), /read failed/);
  } finally {
    global.chrome.storage.local.get = realGet;
  }
  assert.equal((await storageGetLocal(N.SETTINGS_KEY, null)).HideDownloadPopup, true, 'the saved setting survives');
}

// Issue #34: a full path saved by an older version reaches the collection queue as well. It must not
// become a folder "D mods" there, as it no longer does for a single download.
async function queueIgnoresFullPathFolders() {
  const savedFetch = context.fetch;
  context.fetch = async (url) => ({
    ok: true, status: 200, url: String(url), text: async () => '<title>Just a moment...</title>', headers: { get: () => '' }
  });
  const cases = [['D:\\mods', ''], ['\\\\server\\share', ''], ['~/mods', ''], ['/home/me/mods', ''], ['%USERPROFILE%\\mods', ''],
    ['Collection', 'Collection']];
  try {
    for (const [index, [typed, expected]] of cases.entries()) {
      const item = { fileId: 3400 + index, historyId: `1704:${3400 + index}`, gameId: 1704, name: 'A mod',
        pageUrl: 'https://www.nexusmods.com/skyrimspecialedition/mods/1', sizeKb: 10 };
      const started = await NDC_QUEUE_HANDLERS.NDC_QUEUE_START({
        gameId: 'g34', collectionId: `c34-${index}`, type: 'all', items: [item], folder: typed, requestTimeout: 30000
      }, { tab: { id: 34 } });
      const job = await readNdcJob(started.jobId);
      assert.equal(job.folder, expected, `${typed} is ${expected ? 'a folder' : 'no folder'} for a collection queue`);
    }
  } finally {
    context.fetch = savedFetch;
  }
}

async function collectionFoldersStayWithTheirJob() {
  const folder = context.collectionDownloadFolder;
  assert.equal(folder({ name: 'Collection Name', revision: 54 }, 'slug'), 'Collection Name (Rev 54)');
  assert.equal(folder({ name: '  Ελληνικά / 日本語: Mods?  ', revision: 3 }, 'slug'), 'Ελληνικά 日本語 Mods (Rev 3)');
  assert.equal(folder({ name: '../CON\u0000\u200b', revision: 2 }, 'slug'), '_CON (Rev 2)');
  assert.equal(folder({ name: '.../*?', revision: 0 }, 'abc123'), 'abc123');
  assert.equal(folder({ name: '', revision: null }, 'abc123'), 'abc123', 'an unknown revision is omitted');
  for (const revision of [-1, 1.5, 'latest', Infinity]) {
    assert.equal(folder({ name: 'Name', revision }, 'slug'), 'Name');
  }
  const long = folder({ name: 'a'.repeat(90) + '🎮'.repeat(30), revision: 54 }, 'slug');
  assert.ok(long.length <= 100);
  assert.ok(long.endsWith(' (Rev 54)'), 'truncation keeps the actual revision');
  assert.doesNotMatch(long, /\p{Cs}/u, 'truncation cannot leave an unpaired surrogate');
  const cjk = folder({ name: '日本語'.repeat(100), revision: 54 }, 'slug');
  assert.ok(Buffer.byteLength(cjk) <= 240, 'multibyte names fit a filesystem component too');
  assert.ok(cjk.endsWith(' (Rev 54)'));

  const savedFetch = context.fetch;
  // Hold the first file for a normal retry, without starting any external downloads.
  context.fetch = async (url) => ({ ok: false, status: 429, url: String(url), text: async () => '',
    headers: { get: (key) => key === 'Retry-After' ? '120' : '' } });
  const item = { fileId: 4600, gameId: 1704, name: 'Archive.7z',
    pageUrl: 'https://www.nexusmods.com/skyrimspecialedition/mods/46', sizeKb: 10 };
  const payload = { gameId: 'g46', collectionId: 'c46', type: 'all', items: [item], folder: 'Manual folder',
    collectionFolder: { name: 'Collection Name', revision: 54 } };
  try {
    await storageSetLocal('nxtk_ndc_rate_limit', { until: 0 });
    const started = await NDC_QUEUE_HANDLERS.NDC_QUEUE_START(payload, { tab: { id: 46 } });
    const job = await readNdcJob(started.jobId);
    assert.equal(job.folder, 'Collection Name (Rev 54)', 'the collection folder replaces the manual one');
    assert.ok(job.waitingUntil > Date.now(), 'a retry is pending');
    await NDC_QUEUE_HANDLERS.NDC_QUEUE_PAUSE({ jobId: job.id });
    await storageSetLocal(NXTK.SETTINGS_KEY, { ...NXTK.DEFAULTS, DownloadFolder: 'Changed', UseCollectionFolder: false });
    const adopted = await NDC_QUEUE_HANDLERS.NDC_QUEUE_START({ ...payload,
      collectionFolder: { name: 'Changed name', revision: 55 } }, { tab: { id: 47 } });
    assert.equal(adopted.adopted, true);
    await NDC_QUEUE_HANDLERS.NDC_QUEUE_RESUME({ jobId: job.id });
    const persisted = (await storageGetLocal(NDC_JOBS_KEY, {}))[job.id];
    assert.equal(persisted.folder, job.folder, 'retry, pause/resume and reattach preserve the saved folder');
    const plan = await context.ndcDownloadPlan(JSON.parse(JSON.stringify(persisted)),
      'https://cf-files.nexus-cdn.com/1704/46/Archive.7z');
    assert.equal(plan.request.filename, 'Collection Name (Rev 54)/Archive.7z',
      'a recovered job needs no page metadata or settings to place its next file');
    await NDC_QUEUE_HANDLERS.NDC_QUEUE_STOP({ jobId: job.id });
  } finally {
    context.fetch = savedFetch;
    await storageSetLocal('nxtk_ndc_rate_limit', { until: 0 });
    await storageSetLocal(NXTK.SETTINGS_KEY, { ...NXTK.DEFAULTS });
  }
}

// Chromium stops a worker that only waits for an answer after 30 seconds, and the request ends with it. With the
// wait for a link set above that, a file Nexus took longer to answer for was asked again every minute for ever.
async function aSlowAnswerKeepsTheWorkerAwake() {
  const saved = { fetch: context.fetch, setInterval: context.setInterval, clearInterval: context.clearInterval };
  const { runtime } = global.chrome;
  const running = new Map();
  let calls = 0;
  try {
    runtime.getPlatformInfo = (callback) => { calls += 1; callback({}); };
    context.setInterval = (callback, ms) => { running.set(running.size + 1, { callback, ms }); return running.size; };
    context.clearInterval = (id) => running.delete(id);
    for (const answer of [async () => ({ ok: true, status: 200, url: 'x', text: async () => '', headers: { get: () => '' } }), async () => { throw new TypeError('Failed to fetch'); }]) {
      let answered;
      context.fetch = async () => { await new Promise((resolve) => { answered = resolve; }); return answer(); };
      const response = context.fetchNdcResponse('https://www.nexusmods.com/x', {}, 120000);
      const [{ callback, ms }] = running.values();
      assert.ok(ms < 30000, 'often enough to stay awake');
      const before = calls;
      callback();
      assert.equal(calls, before + 1, "a call of the browser's own API");
      answered();
      await response;
      assert.equal(running.size, 0, 'and it may sleep again once the answer is here');
    }
  } finally {
    Object.assign(context, saved);
    delete runtime.getPlatformInfo;
  }
}

Promise.resolve()
  .then(reconcileReadFailureKeepsRecovery)
  .then(firstCloudflareChallengeKeepsTheCurrentFile)
  .then(jobStateBehaviour)
  .then(writeQueueRelease)
  .then(queueIgnoresFullPathFolders)
  .then(collectionFoldersStayWithTheirJob)
  .then(failedReadNeverOverwrites)
  .then(missingQueueItemsBehaviour)
  .then(reconnectScopeBehaviour)
  .then(classifiedRateLimitWaitsInsteadOfFailing)
  .then(browserQueuePacingRespectsTheServerCooldown)
  .then(skippedModsDoNotStopTheQueue)
  .then(cloudflareCooldownSurvivesAReplacementRun)
  .then(checkPageOpensBesideTheCollection)
  .then(stopCancelsAPendingStart)
  .then(restartWaitsForAnInFlightStart)
  .then(resumeConsumesAMissedTerminal)
  .then(activeQueuesAreListed)
  .then(attachingPageGetsTheOutcomesSoFar)
  .then(aRunDoesNotFollowItsOldTabNumber)
  .then(aClosingBrowserDoesNotStopItsCollection)
  .then(vortexSentHistoryIsAccepted)
  .then(oneReasonForEveryFilePausesTheRun)
  .then(endlessRateLimitPausesTheRun)
  .then(aCompleteRunIsRemembered)
  .then(aClosedTabGivesItsCollectionBack)
  .then(aClosedBrowserGivesItsCollectionsBack)
  .then(aHiddenTabKeepsItsCollection)
  .then(aFailedHistoryWriteDoesNotEndTheRun)
  .then(aRunLeavesItsStepsInTheDebugLog)
  .then(largeHistoryFitsTheQuota)
  .then(concurrentResumesStartOneDownload)
  .then(controlStormEndsStopped)
  .then(queueNoLinkFailureSaysWhy)
  .then(queueWaitsOutLostConnection)
  .then(fullDiskStopsTheRun)
  .then(historyImportMergesWithRunningQueue)
  .then(rateLimitFromATabKeepsTheLongerWait)
  .then(queueWaitsOutAServerOutage)
  .then(oneSilentLinkDoesNotStopTheRun)
  .then(aSlowAnswerKeepsTheWorkerAwake)
  .then(reconcileSurvivesAFailingJob)
  .then(historyLimitIsNotACrash)
  .then(expiredApiAnswersAreSwept)
  .then(() => console.log('background.js queue behavior OK'))
  .catch((error) => { console.error(error); process.exitCode = 1; });
