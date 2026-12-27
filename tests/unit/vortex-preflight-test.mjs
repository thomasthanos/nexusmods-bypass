import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// The queue policy is the real one from shared.js; shared.js needs no browser to load.
const shared = vm.createContext({ console, URL, URLSearchParams, Intl, setTimeout, clearTimeout, setInterval, clearInterval });
vm.runInContext(fs.readFileSync('src/lib/shared.js', 'utf8'), shared, { filename: 'src/lib/shared.js' });

// The page counts its waits down once a second. Here a second takes a tenth of one.
const everySecond = globalThis.setInterval;
globalThis.setInterval = (run, ms, ...rest) => everySecond(run, ms >= 1000 ? ms / 10 : ms, ...rest);

global.window = globalThis;
global.document = {};
global.NXTK = {
  escapeHtml: (value) => String(value ?? ''),
  t: (_key, _substitutions, fallback) => fallback,
  tPlural: (_key, _count, fallback) => fallback,
  setActivity: () => {},
  bumpTotalDownloads: () => {},
  validateDownloadTarget: () => ({ ok: true }),
  orderQueueBySize: shared.NXTK.orderQueueBySize,
  queueSkipReason: shared.NXTK.queueSkipReason,
  isSafeNexusPageUrl: shared.NXTK.isSafeNexusPageUrl,
  checkPageUrl: shared.NXTK.checkPageUrl,
  summarizeCollectionHistory: shared.NXTK.summarizeCollectionHistory,
  vortexSentType: shared.NXTK.vortexSentType,
  nextFailureStreak: shared.NXTK.nextFailureStreak,
  FAILURE_STREAK_LIMIT: shared.NXTK.FAILURE_STREAK_LIMIT,
  pausedReasonText: shared.NXTK.pausedReasonText,
  vortexCollectionLink: shared.NXTK.vortexCollectionLink,
  nxmLinkInfo: shared.NXTK.nxmLinkInfo,
  isNxmLinkExpired: shared.NXTK.isNxmLinkExpired,
  isNexusUserMismatch: shared.NXTK.isNexusUserMismatch,
  isConnectionFailure: shared.NXTK.isConnectionFailure,
  NEXUS_OUTAGE_STATUSES: shared.NXTK.NEXUS_OUTAGE_STATUSES,
  RATE_LIMIT_MAX_STRIKES: shared.NXTK.RATE_LIMIT_MAX_STRIKES,
  RATE_LIMIT_MAX_SECONDS: shared.NXTK.RATE_LIMIT_MAX_SECONDS,
  rateLimitBackoffSeconds: shared.NXTK.rateLimitBackoffSeconds,
  // Connection waits end at the first tick, and two of them run out, so the tests stay quick.
  networkWaitMs: () => 0,
  NETWORK_WAIT_MAX_STRIKES: 2,
  // Vortex "opens" instantly unless a test says otherwise.
  waitForProtocolHandoff: async () => true
};
const BLOCKING_CODES = new Set(['cloudflare', 'requires_login', 'account_suspended', 'rate_limited']);
global.NexusExt = {
  Errors: {
    DEFAULT_TIMEOUT_MS: 30000,
    normalize: (error) => ({ ...error, blocking: BLOCKING_CODES.has(error?.code), retryable: false }),
    isBlocking: (error) => BLOCKING_CODES.has(error?.code),
    toLogMessage: (error) => `${error?.code || ''} — full advice`,
    displayText: (error) => ({ message: String(error?.code || ''), recovery: 'advice' }),
    textOfCode: (value, status) => ({ message: `about ${String(value).split(' ')[0]}${status ? ` (${status})` : ''}`, recovery: 'advice' }),
    create: (code, extra = {}) => ({ code, ...extra }),
    fromException: (cause) => { console.error('RUN THREW', cause); return { code: 'unknown' }; },
    classifyContent: () => null
  },
  Auth: {
    getDocumentLoginError: () => null
  },
  Storage: {},
  UI: {}
};

vm.runInThisContext(fs.readFileSync('src/content/ndc.js', 'utf8'), {
  filename: 'src/content/ndc.js'
});

// The page UI is split into what every page loads and the collection bundle; both are checked.
const uiSource = ['src/content/ui.js', 'src/content/ui-collection.js'].map((file) => fs.readFileSync(file, 'utf8')).join('\n');
const boundModalList = uiSource.match(/const NDC_BOUND_MODAL_IDS = \[[\s\S]*?\];/)?.[0] || '';
assert.match(
  boundModalList,
  /'nxtk-vortex-check-modal'/,
  'collection teardown must settle and remove an open Vortex preflight'
);
assert.match(boundModalList, /'nxtk-vortex-opened-modal'/,
  'collection teardown must settle and remove an open "Did Vortex open?" question');

function createHarness(choice) {
  const calls = {
    browserQueue: 0,
    history: 0,
    patch: 0,
    progress: 0,
    ended: 0,
    handoffModal: 0,
    selectedMethod: null
  };

  NexusExt.UI.showVortexHandoffModal = async () => {
    calls.handoffModal += 1;
    return choice;
  };
  NexusExt.Storage.getSettings = async () => ({
    NDC_pauseBetweenDownload: 5,
    NDC_downloadSpeed: 3.2,
    NDC_downloadMethod: 0,
    RequestTimeout: 30000,
    ShowAlertsOnError: true,
    DownloadFolder: 'NexusMods',
    WabbajackImport: true
  });
  NexusExt.Storage.getHistory = async () => {
    calls.history += 1;
    return {};
  };
  NexusExt.Storage.patchSetting = async (key, value) => {
    calls.patch += 1;
    calls.patched = { key, value };
  };

  const ndc = new NexusExt.NDC('game', 'collection');
  ndc.ui = {
    progress: 0,
    modsCount: 0,
    log: () => {},
    logText: () => {},
    setDownloadMethod: (method) => {
      calls.selectedMethod = method;
    },
    startDownload: () => {
      calls.progress += 1;
    },
    endDownload: () => {
      calls.ended += 1;
    }
  };
  ndc.downloadBrowserQueue = async () => {
    calls.browserQueue += 1;
  };

  return { ndc, calls };
}

(async () => {
  // Discussion #46: only Nexus collection browser queues carry automatic folder metadata. Read it
  // from the same loaded response as the files, including when a URL without a revision loaded 54.
  for (const useCollectionFolder of [false, true]) {
    const { ndc } = createHarness('browser');
    delete ndc.downloadBrowserQueue;
    const settings = { ...shared.NXTK.DEFAULTS, DownloadFolder: 'Manual folder', UseCollectionFolder: useCollectionFolder };
    NexusExt.Storage.getSettings = async () => settings;
    ndc.watchSettings = () => {};
    ndc.fetchMods = async () => ({ revisionNumber: 54, collection: { name: 'Actual collection' }, modFiles: [] });
    assert.equal(await ndc.init(), true);
    const commands = [];
    NexusExt.Storage.sendDownloadCommand = async (type, payload) => { commands.push({ type, payload }); return { ok: true }; };
    ndc.watchBackgroundJob = async ({ start }) => {
      // A settings edit before the asynchronous worker handshake cannot change this run's choice.
      ndc.loadRunSettings({ ...settings, DownloadFolder: 'Changed', UseCollectionFolder: false });
      await start();
    };
    const mods = [{ fileId: 46, file: { fileId: 46, name: 'Mod.7z', mod: { name: 'Mod', modId: 1, game: { id: 1704 } } } }];
    await ndc.downloadBrowserQueue(mods, 'all', {});
    assert.equal(commands[0].payload.folder, 'Manual folder');
    assert.deepEqual(commands[0].payload.collectionFolder,
      useCollectionFolder ? { name: 'Actual collection', revision: 54 } : null);
    ndc.loadRunSettings(settings);
    commands.length = 0;
    await ndc.downloadBrowserQueue(mods, null, {}, { collection: { name: 'Updated collection', revision: 55 } });
    assert.deepEqual(commands[0].payload.collectionFolder,
      useCollectionFolder ? { name: 'Updated collection', revision: 55 } : null, 'an update targets its own revision');
    // A Wabbajack list is also a browser queue, but must always keep its own destination.
    await ndc.initFromMods(mods);
    commands.length = 0;
    await ndc.downloadBrowserQueue(mods, 'all', {});
    assert.equal(commands[0].payload.collectionFolder, null);
    assert.equal(commands[0].payload.folder, 'Manual folder');
  }

  const canceled = createHarness('cancel');
  await canceled.ndc.runCollection([], 'all');
  assert.equal(canceled.calls.history, 0, 'cancel must not read or mutate history');
  assert.equal(canceled.calls.progress, 0, 'cancel must not start progress');
  assert.equal(canceled.calls.patch, 0, 'cancel must not change the saved method');

  const browser = createHarness('browser');
  await browser.ndc.runCollection([], 'all');
  assert.equal(browser.ndc.downloadMethod, 1);
  assert.equal(browser.calls.selectedMethod, 1);
  assert.equal(browser.calls.patch, 1);
  assert.deepEqual(browser.calls.patched, { key: 'NDC_downloadMethod', value: 1 });
  assert.equal(browser.calls.browserQueue, 1, 'browser fallback must start the browser queue');
  assert.equal(browser.calls.progress, 0, 'Vortex progress must not start before browser fallback');

  const vortex = createHarness('vortex');
  await vortex.ndc.runCollection([], null);
  assert.equal(vortex.ndc.downloadMethod, 0);
  assert.equal(vortex.calls.selectedMethod, null);
  assert.equal(vortex.calls.patch, 0);
  assert.equal(vortex.calls.browserQueue, 0);
  assert.equal(vortex.calls.progress, 1, 'confirmed Vortex flow must start exactly once');
  assert.equal(vortex.calls.ended, 1, 'confirmed Vortex flow must finish exactly once');

  // An imported modlist has to reach the disk, and the saved collection method
  // must survive the import untouched.
  const modlist = createHarness('vortex');
  const mods = [{ fileId: 1, historyId: '1704:1', file: { fileId: 1, name: 'A.7z', size: 10, mod: { name: 'A', modId: 5, game: { domainName: 'skyrimspecialedition', id: 1704 } } } }];
  await modlist.ndc.initFromMods(mods);
  assert.equal(modlist.ndc.external, true, 'the deck knows it is not a collection');
  assert.equal(modlist.ndc.downloadMethod, 1, 'an imported modlist downloads through the browser');
  assert.equal(modlist.calls.patch, 0, 'importing must not rewrite the saved method');

  await modlist.ndc.runCollection(mods, 'all');
  assert.equal(modlist.calls.handoffModal, 0, 'no Vortex preflight for a modlist');
  assert.equal(modlist.calls.browserQueue, 1, 'the browser queue runs');
  assert.equal(modlist.calls.progress, 0, 'the Vortex loop never starts');
  assert.equal(modlist.calls.patch, 0, 'the saved method is still untouched');
  assert.deepEqual(modlist.ndc.mods.mandatory, modlist.ndc.mods.all, 'mandatory mirrors the full list');
  assert.notEqual(modlist.ndc.mods.mandatory, modlist.ndc.mods.all, 'but is not the same array');

  const uiSourceForDeck = uiSource;
  assert.match(
    uiSourceForDeck,
    /const vortexMethodRow = ndc\.external \? ''/,
    'the deck must drop the Vortex option for an imported modlist'
  );
  assert.match(
    uiSourceForDeck,
    /if \(!ndc\.external\) NexusExt\.Storage\.patchSetting\('NDC_downloadMethod'/,
    'the deck must not save a method chosen inside a modlist run'
  );
  assert.match(
    uiSourceForDeck,
    /if \(ndc\.external && normalized === DOWNLOAD_METHOD_VORTEX\) return;/,
    'setDownloadMethod must refuse to put a modlist back into Vortex mode'
  );

  // A Vortex run has no worker job, so pausing or stopping it must stay local.
  // Sending anyway answered "job-not-found" and logged one error per press.
  const local = createHarness('vortex');
  const commands = [];
  NexusExt.Storage.sendDownloadCommand = async (type) => {
    commands.push(type);
    return { ok: false, error: 'job-not-found' };
  };
  local.ndc.downloadMethod = 0;
  local.ndc.setPaused(true);
  local.ndc.setPaused(false);
  local.ndc.stopBackgroundQueue();
  assert.deepEqual(commands, [], 'a Vortex run must not talk to the background queue');

  local.ndc.downloadMethod = 1;
  local.ndc.setPaused(true);
  local.ndc.stopBackgroundQueue();
  assert.deepEqual(commands, ['NDC_QUEUE_PAUSE', 'NDC_QUEUE_STOP'],
    'a browser run still controls its queue');

  // The saved method may change while a browser job keeps running. Reconnecting must restore the
  // job's method, or Stop and Pause take the local Vortex path and leave the worker downloading.
  {
    const resumed = createHarness('vortex');
    const attachedCommands = [];
    let settle;
    resumed.ndc.ui.setProgress = () => {};
    resumed.ndc.ui.setDownloadStatus = () => {};
    resumed.ndc.watchBackgroundJob = () => new Promise((resolve) => { settle = resolve; });
    NexusExt.Storage.sendDownloadCommand = async (type, payload) => {
      attachedCommands.push({ type, payload });
      return type === 'NDC_QUEUE_ATTACH'
        ? { ok: true, value: { jobId: 'running-browser-job', status: 'paused', index: 2, total: 5 } }
        : { ok: true, value: {} };
    };
    const attaching = resumed.ndc.resumeBackgroundRun();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(resumed.ndc.downloadMethod, 1, 'the worker job restores browser mode');
    assert.equal(resumed.calls.selectedMethod, 1, 'the deck reflects the attached job');
    resumed.ndc.setPaused(false);
    resumed.ndc.stopDownload();
    assert.deepEqual(attachedCommands.map(({ type }) => type), ['NDC_QUEUE_ATTACH', 'NDC_QUEUE_RESUME', 'NDC_QUEUE_STOP']);
    assert.equal(attachedCommands[2].payload.jobId, 'running-browser-job', 'Stop targets the reconnected job');
    assert.equal(resumed.calls.patch, 0, 'reattaching does not overwrite the saved method preference');
    settle();
    assert.equal(await attaching, true);
  }

  // Closing/replacing a deck while asynchronous startup work is pending ends its lifetime.
  // The eventual settings, API, claim or modal response must never start that disposed deck again.
  {
    for (const method of ['init', 'initFromMods']) {
      const { ndc } = createHarness('browser');
      let release;
      let watched = 0;
      NexusExt.Storage.getSettings = () => new Promise((resolve) => { release = resolve; });
      ndc.watchSettings = () => { watched++; };
      ndc.fetchMods = async () => ({ modFiles: [] });
      const starting = ndc[method]([]);
      ndc.dispose();
      release({});
      assert.equal(await starting, false, `${method}: disposal during settings load cancels initialization`);
      assert.equal(watched, 0, `${method}: no settings listener is installed after disposal`);
      assert.equal(ndc.initialized, false);
    }
    const lateApi = createHarness('browser').ndc;
    let resolveApi;
    lateApi.watchSettings = () => {};
    lateApi.fetchMods = () => new Promise((resolve) => { resolveApi = resolve; });
    const initializing = lateApi.init();
    await new Promise((resolve) => setImmediate(resolve));
    lateApi.dispose();
    resolveApi({ modFiles: [] });
    assert.equal(await initializing, false, 'a late collection response cannot initialize a disposed deck');

    const claimed = createHarness('browser');
    let resolveClaim;
    NexusExt.Storage.sendDownloadCommand = (type) => type === 'NDC_RUN_CLAIM'
      ? new Promise((resolve) => { resolveClaim = resolve; })
      : Promise.resolve({ ok: true });
    const claiming = claimed.ndc.downloadMods([{ fileId: 1 }]);
    claimed.ndc.dispose();
    resolveClaim({ ok: true, value: { granted: true } });
    await claiming;
    assert.equal(claimed.calls.browserQueue, 0, 'a late run claim cannot start downloads after disposal');
    assert.equal(claimed.ndc.claimTimer, null, 'the late claim has no renewal timer left');

    const stoppedClaim = createHarness('browser');
    let grantStopped;
    NexusExt.Storage.sendDownloadCommand = (type) => type === 'NDC_RUN_CLAIM'
      ? new Promise((resolve) => { grantStopped = resolve; }) : Promise.resolve({ ok: true });
    const stopping = stoppedClaim.ndc.downloadMods([{ fileId: 1 }]);
    stoppedClaim.ndc.stopDownload();
    grantStopped({ ok: true, value: { granted: true } });
    await stopping;
    assert.equal(stoppedClaim.calls.browserQueue, 0, 'Stop during a pending claim prevents the later grant from starting a queue');
    assert.equal(stoppedClaim.ndc.claimTimer, null);

    for (const oldFirst of [true, false]) {
      const restarted = createHarness('browser');
      const grants = [];
      let releases = 0;
      let runStarts = 0;
      let finishRun;
      NexusExt.Storage.sendDownloadCommand = (type) => {
        if (type === 'NDC_RUN_CLAIM') return new Promise((resolve) => grants.push(resolve));
        if (type === 'NDC_RUN_RELEASE') releases++;
        return Promise.resolve({ ok: true });
      };
      restarted.ndc.runCollection = () => {
        runStarts++;
        return new Promise((resolve) => { finishRun = resolve; });
      };
      const oldRun = restarted.ndc.downloadMods([{ fileId: 1 }]);
      restarted.ndc.stopDownload();
      const newRun = restarted.ndc.downloadMods([{ fileId: 2 }]);
      if (!oldFirst) {
        grants[1]({ ok: true, value: { granted: true } });
        await new Promise((resolve) => setImmediate(resolve));
      }
      const timer = restarted.ndc.claimTimer;
      grants[0]({ ok: true, value: { granted: true } });
      await oldRun;
      assert.equal(restarted.ndc.running, true, 'the stopped run cannot clear the replacement run\'s running state');
      assert.equal(restarted.ndc.claimTimer, timer, 'a stale grant cannot replace or clear the new run\'s renewal timer');
      assert.equal(releases, 0, 'the stopped run cannot release the replacement run\'s shared claim');
      if (oldFirst) grants[1]({ ok: true, value: { granted: true } });
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(runStarts, 1, 'only the replacement run starts, whichever claim answers first');
      finishRun();
      await newRun;
      assert.equal(releases, 1, 'the replacement run releases its own claim');
      assert.equal(restarted.ndc.claimTimer, null);
    }

    const modal = createHarness('browser');
    let resolveModal;
    NexusExt.UI.showVortexHandoffModal = () => new Promise((resolve) => { resolveModal = resolve; });
    const choosing = modal.ndc.runCollection([{ fileId: 1 }], null);
    await new Promise((resolve) => setImmediate(resolve));
    modal.ndc.dispose();
    resolveModal('browser');
    await choosing;
    assert.equal(modal.calls.patch, 0, 'a late modal choice cannot change saved settings after disposal');
    assert.equal(modal.calls.browserQueue, 0, 'a late modal choice cannot start downloads after disposal');
  }

  // A Vortex run in size order: the smallest file goes first, a file with no size goes last, and a
  // removed mod is skipped without stopping the rest (#10 follow-up).
  const runVortexQueue = async (mods, answerFor) => {
    const harness = createHarness('vortex');
    const { ndc } = harness;
    const asked = [];
    const handed = [];
    const logs = [];
    let outcome = null;
    ndc.pauseBetweenDownload = 0;
    ndc.showAlertsOnError = false;
    ndc.smallestFirst = true;
    ndc.ui.incrementProgress = () => {};
    ndc.ui.logText = (text) => { logs.push(text); };
    ndc.ui.log = (html) => { logs.push(html); };
    ndc.ui.endDownload = (value) => { outcome = value; };
    NexusExt.Storage.getRateLimit = async () => null;
    ndc.fetchDownloadLinkWithRetry = async (mod) => {
      asked.push(mod.file.name);
      const answer = answerFor(mod, ndc);
      const error = typeof answer === 'string' ? { code: answer } : answer;
      return answer ? { downloadUrl: '', error } : { downloadUrl: `nxm://game/mods/1/files/${mod.fileId}` };
    };
    ndc.handOffDownload = (mod) => { handed.push(mod.file.name); return true; };
    await ndc.runCollection(mods, null);
    return { asked, handed, logs, outcome };
  };
  const vortexMod = (fileId, name, size) => ({
    fileId,
    file: { fileId, name, size, url: `https://www.nexusmods.com/skyrimspecialedition/mods/${fileId}?tab=files&file_id=${fileId}`, mod: { name, game: { id: 1704 } } }
  });

  const sized = await runVortexQueue([
    vortexMod(1, 'Big.7z', 900000),
    vortexMod(2, 'Removed.7z', 40),
    vortexMod(3, 'No size.7z', 0),
    vortexMod(4, 'Tiny.7z', 12)
  ], (mod) => (mod.file.name === 'Removed.7z' ? 'mod_unavailable' : ''));
  assert.deepEqual(sized.asked, ['Tiny.7z', 'Removed.7z', 'Big.7z', 'No size.7z'],
    'the queue runs smallest first, and a file with no size runs last');
  assert.deepEqual(sized.handed, ['Tiny.7z', 'Big.7z', 'No size.7z'],
    'a removed mod does not stop the files after it');
  assert.equal(sized.outcome, 'partial', 'a run that skipped a file does not read as a clean finish');
  assert.ok(sized.logs.some((line) => /Skipped 1 mods that could not be downloaded/.test(line)),
    'the skipped file is summed up at the end');
  assert.ok(sized.logs.every((line) => !/full advice/.test(line) || !/Skipped/.test(line)),
    'a skip names the reason, not the advice that goes with an error');
  assert.ok(sized.logs.some((line) => /^mod_unavailable · <a href="https:\/\/www\.nexusmods\.com\/[^"]+file_id=2" [^>]*>Removed\.7z<\/a>$/.test(line)),
    'and named, with the reason and a link to its file page (not a Vortex hand-off)');

  // History belongs to all revisions of the collection. Only entries that still occur in this
  // run may trigger the "already downloaded" question or contribute to its count.
  {
    const savedDecision = NexusExt.UI.showHistoryDecisionModal;
    const savedClear = NexusExt.Storage.clearHistoryType;
    try {
      for (const { downloaded, expectedCount } of [
        { downloaded: [999], expectedCount: 0 },
        { downloaded: [999, 10, 888], expectedCount: 1 }
      ]) {
        const { ndc, calls } = createHarness('browser');
        const history = { game: { collection: { all: [...downloaded] } } };
        const original = structuredClone(history);
        const prompts = [];
        const cleared = [];
        NexusExt.Storage.getHistory = async () => structuredClone(history);
        NexusExt.Storage.clearHistoryType = async (payload) => { cleared.push(payload); return history; };
        NexusExt.UI.showHistoryDecisionModal = async (options) => { prompts.push(options); return 'cancel'; };
        await ndc.runCollection([vortexMod(10, 'Current A.7z', 1), vortexMod(20, 'Current B.7z', 2)], 'all');
        assert.deepEqual(prompts, expectedCount ? [{ downloadedCount: expectedCount, totalCount: 2 }] : [],
          'only downloaded IDs in the current run may be counted or prompt for a history decision');
        assert.equal(calls.browserQueue, expectedCount ? 0 : 1, 'old-revision-only history does not delay the new collection run');
        assert.deepEqual(cleared, [], 'filtering displayed history never clears the stored history of other revisions');
        assert.deepEqual(history, original);
      }
    } finally {
      NexusExt.UI.showHistoryDecisionModal = savedDecision;
      NexusExt.Storage.clearHistoryType = savedClear;
    }
  }

  // The locally computed backoff is bounded, but a longer Retry-After belongs to the server.
  // Shortening its one-hour wait to the ten-minute fallback limit just hits Nexus again too soon.
  {
    const { ndc } = createHarness('vortex');
    const now = Date.now();
    const realNow = Date.now;
    const savedSave = NexusExt.Storage.saveRateLimit;
    let stored;
    Date.now = () => now;
    NexusExt.Storage.saveRateLimit = (value) => { stored = value; };
    try {
      assert.equal(ndc.noteRateLimited(3600), 3600, 'the explicit one-hour wait is never shortened to the local backoff ceiling');
      assert.equal(ndc.rateLimitedUntil, now + 3600000);
      assert.equal(stored.until, now + 3600000, 'other tabs receive the full server cooldown');
      assert.equal(ndc.noteRateLimited(30), 3600, 'a later shorter wait cannot erase the longer cooldown');
      const fallback = createHarness('vortex').ndc;
      assert.equal(fallback.noteRateLimited(null), NXTK.rateLimitBackoffSeconds(1), 'without a server delay, the existing bounded backoff remains');
    } finally {
      Date.now = realNow;
      NexusExt.Storage.saveRateLimit = savedSave;
    }
  }

  // A challenge does not prove that a file is unavailable. A repeat collection can mix files
  // already downloaded, a removed Nexus mod, and a locally removed file Vortex needs again.
  // Keep the challenged file out of both the skipped list and downloaded/sent history, and let a
  // later user-started run resolve that same file after completing the check.
  {
    const { ndc } = createHarness('vortex');
    const history = { game: { collection: { all: [99], vortexSent_all: [2] } } };
    const asked = [];
    const handed = [];
    const writes = [];
    const outcomes = [];
    const mods = [
      vortexMod(99, 'Already downloaded.7z', 1),
      vortexMod(1, 'Removed on Nexus.7z', 1),
      vortexMod(2, 'Removed locally.7z', 2),
      vortexMod(3, 'Next available.7z', 3)
    ];
    let challengeCleared = false;
    ndc.pauseBetweenDownload = 0;
    ndc.showAlertsOnError = false;
    ndc.smallestFirst = false;
    ndc.ui.startDownload = (total) => { ndc.ui.progress = 0; ndc.ui.modsCount = total; };
    ndc.ui.incrementProgress = () => { ndc.ui.progress += 1; };
    ndc.ui.endDownload = (outcome) => { outcomes.push(outcome); ndc.runStatus = 3; };
    NexusExt.Storage.getHistory = async () => structuredClone(history);
    NexusExt.Storage.getRateLimit = async () => null;
    NexusExt.UI.showHistoryDecisionModal = async () => 'skip';
    const savedAdd = NexusExt.Storage.addHistoryEntry;
    NexusExt.Storage.addHistoryEntry = async ({ type, fileId }) => {
      writes.push([type, fileId]);
      const collection = history.game.collection;
      collection[type] = [...new Set([...(collection[type] || []), fileId])];
      return structuredClone(history);
    };
    ndc.fetchDownloadLinkWithRetry = async (mod) => {
      asked.push(mod.fileId);
      if (mod.fileId === 1) return { downloadUrl: '', error: { code: 'mod_unavailable' } };
      if (mod.fileId === 2 && !challengeCleared) return { downloadUrl: '', error: { code: 'cloudflare' } };
      return { downloadUrl: `nxm://game/mods/1/files/${mod.fileId}` };
    };
    ndc.handOffDownload = (mod) => { handed.push(mod.fileId); return true; };
    try {
      await ndc.runCollection(mods, 'all');
      assert.deepEqual(asked, [1, 2], 'the first real challenge stops requests before another valid file is queried');
      assert.deepEqual(handed, [], 'the challenged file and files after it are not handed off');
      assert.equal(ndc.ui.progress, 2, 'only the known downloaded file and proven unavailable mod advance progress');
      assert.equal(outcomes[0], 'blocked');
      assert.deepEqual(writes, [], 'a challenge never becomes a sent or downloaded history entry');
      assert.deepEqual(ndc.lastRunSummary.skipped.map((entry) => entry.name), ['Removed on Nexus.7z'],
        'the summary does not label the challenged file unavailable');

      challengeCleared = true;
      await ndc.runCollection(mods, 'all');
      assert.deepEqual(asked, [1, 2, 1, 2, 3], 'a later run asks for the challenged file again before continuing');
      assert.deepEqual(handed, [2, 3], 'Vortex gets the locally removed file again and then the remaining valid file');
      assert.deepEqual(writes, [['vortexSent_all', 2], ['vortexSent_all', 3]], 'recovered handoffs remain sent, never downloaded');
      assert.deepEqual(history.game.collection.all, [99], 'downloaded history is preserved across the blocked run');
      assert.equal(outcomes[1], 'partial', 'the proven unavailable mod remains explicitly skipped');
    } finally {
      NexusExt.Storage.addHistoryEntry = savedAdd;
    }
  }

  // The first challenge pauses the run; querying other files cannot complete a human check.
  const walled = await runVortexQueue(
    Array.from({ length: 5 }, (_, index) => vortexMod(index + 1, `Mod ${index + 1}.7z`, index + 1)),
    () => 'cloudflare'
  );
  assert.equal(walled.asked.length, 1, 'the first Cloudflare answer stops the run before another file is queried');
  assert.deepEqual(walled.handed, []);
  assert.equal(walled.outcome, 'blocked', 'and asks for the check to be completed');

  // CloudflareFallback, on by default: the stopped run opens the page for the check, the file's mod page
  // without its file id, so Auto-start does not start that file beside the run.
  {
    const opened = [];
    const savedSend = NexusExt.Storage.sendDownloadCommand;
    NexusExt.Storage.sendDownloadCommand = async (command, payload) => {
      if (command === 'OPEN_CHECK_PAGE') opened.push(payload.url);
      return { ok: true, value: { opened: true, tabId: 3 } };
    };
    try {
      const stopped = await runVortexQueue([vortexMod(7, 'Mod 7.7z', 7)], () => 'cloudflare');
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(stopped.outcome, 'blocked');
      assert.deepEqual(opened, ['https://www.nexusmods.com/skyrimspecialedition/mods/7']);
      assert.ok(stopped.logs.some((text) => /new tab/.test(text)), 'the log says where the check is');
    } finally {
      NexusExt.Storage.sendDownloadCommand = savedSend;
    }
  }

  const broken = await runVortexQueue(
    Array.from({ length: 5 }, (_, index) => vortexMod(index + 1, `Mod ${index + 1}.7z`, index + 1)),
    (mod) => (mod.fileId === 1 ? '' : 'cloudflare')
  );
  assert.equal(broken.asked.length, 2, 'earlier successful handoffs do not permit skipping a later challenge');
  assert.deepEqual(broken.handed, ['Mod 1.7z']);
  assert.equal(broken.outcome, 'blocked');
  // The run is over, and the next one sends that first file again (typedRun below): it used to say "paused", and
  // that finished files stay in the history.
  assert.ok(broken.logs.includes('The run stopped here. When you start it again, files that were already sent go to Vortex once more, and Vortex skips the ones it has.'),
    'the log says what the next run does');
  assert.ok(!broken.logs.some((line) => /paused|in history/i.test(line)));

  // A file that is not handed off is followed by a wait (NXTK.queueItemGapMs): removed mods asked about
  // back to back drew Cloudflare's check. A hand-off keeps its own pause, and the last file waits for nothing.
  const gaps = [];
  NXTK.queueItemGapMs = (code) => { gaps.push(code); return 1; };
  try {
    const spaced = await runVortexQueue(
      Array.from({ length: 5 }, (_, index) => vortexMod(index + 1, `Mod ${index + 1}.7z`, index + 1)),
      (mod) => ({ 1: 'mod_unavailable', 2: 'file_not_found', 4: 'no_nmm_link', 5: 'mod_unavailable' })[mod.fileId] || ''
    );
    assert.deepEqual(spaced.handed, ['Mod 3.7z']);
    assert.deepEqual(gaps, ['mod_unavailable', 'file_not_found', ''], 'a proven unavailable file and a per-file failure are followed by a gap');
  } finally {
    delete NXTK.queueItemGapMs;
  }

  // A dropped connection is waited out on the same file. Failing it and moving on failed every file
  // after it within seconds, each with its own error dialog.
  const threeMods = () => [vortexMod(1, 'One.7z', 1), vortexMod(2, 'Two.7z', 2), vortexMod(3, 'Three.7z', 3)];
  let dropsLeft = 2;
  // Each attempt was recorded (and reported) on its own, mostly from tabs in the background, even when
  // the file then went through; only how a file ends is recorded now.
  const recordedErrors = [];
  NexusExt.Errors.record = (error) => recordedErrors.push(error.code);
  const recovered = await runVortexQueue(threeMods(), (mod) => {
    if (mod.fileId !== 2 || !dropsLeft) return '';
    dropsLeft -= 1;
    return 'network_error';
  });
  assert.deepEqual(recovered.asked, ['One.7z', 'Two.7z', 'Two.7z', 'Two.7z', 'Three.7z'],
    'the same file is asked for again after each wait');
  assert.deepEqual(recovered.handed, ['One.7z', 'Two.7z', 'Three.7z'], 'and nothing is lost to the drop');
  assert.equal(recovered.outcome, 'finished');
  assert.ok(recovered.logs.some((line) => /^Cannot reach Nexus Mods\. Trying again in /.test(line)),
    'the wait names the connection, not a rate limit');
  assert.deepEqual(recordedErrors, [], 'a file that went through after the waits records nothing');

  const down = await runVortexQueue(threeMods(), (mod) => (mod.fileId === 1 ? '' : 'offline'));
  assert.deepEqual(down.asked, ['One.7z', ...Array(NXTK.NETWORK_WAIT_MAX_STRIKES + 1).fill('Two.7z')],
    'once every wait has run out the run stops, and the files after it are never asked for');
  assert.deepEqual(down.handed, ['One.7z']);
  assert.equal(down.outcome, 'error');
  assert.ok(down.logs.some((line) => /The run stopped here/.test(line)), 'and says what the next run does');
  assert.deepEqual(recordedErrors, ['offline'], 'a run that stopped on the connection records it once');

  // A gateway outage is site-wide just like a lost connection. Moving on after one such answer
  // would ask every remaining file during the outage and mark them all failed. 525 is what Cloudflare
  // answered through the 2026-11-11 outage (diagnostics #22).
  recordedErrors.length = 0;
  for (const status of [502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 530]) {
    let unavailable = true;
    const gateway = await runVortexQueue(threeMods(), (mod) => {
      if (mod.fileId !== 2 || !unavailable) return '';
      unavailable = false;
      return { code: 'server_error', status };
    });
    assert.deepEqual(gateway.asked, ['One.7z', 'Two.7z', 'Two.7z', 'Three.7z'],
      `HTTP ${status}: retry the same file after the outage wait before asking the next one`);
    assert.deepEqual(gateway.handed, ['One.7z', 'Two.7z', 'Three.7z']);
    assert.equal(gateway.outcome, 'finished');
    assert.deepEqual(recordedErrors, [], `HTTP ${status}: a recovered outage is not recorded as a failed file`);
  }
  const gatewayDown = await runVortexQueue(threeMods(), (mod) => mod.fileId === 1 ? '' : { code: 'server_error', status: 503 });
  assert.deepEqual(gatewayDown.asked, ['One.7z', ...Array(NXTK.NETWORK_WAIT_MAX_STRIKES + 1).fill('Two.7z')],
    'an exhausted gateway outage stops on the current file without requesting later files');
  assert.deepEqual(gatewayDown.handed, ['One.7z']);
  assert.equal(gatewayDown.outcome, 'error');
  assert.deepEqual(recordedErrors, ['server_error'], 'an exhausted outage records one final failure');
  recordedErrors.length = 0;
  const oneBadFile = await runVortexQueue(threeMods(), (mod) => mod.fileId === 2 ? { code: 'server_error', status: 500 } : '');
  assert.deepEqual(oneBadFile.asked, ['One.7z', 'Two.7z', 'Three.7z'], 'a generic HTTP 500 remains a per-file failure');
  assert.equal(oneBadFile.outcome, 'partial');
  assert.deepEqual(recordedErrors, ['server_error']);
  recordedErrors.length = 0;
  const gatewayChallenge = await runVortexQueue(threeMods(), (mod) => mod.fileId === 2 ? { code: 'cloudflare', status: 503 } : '');
  assert.deepEqual(gatewayChallenge.asked, ['One.7z', 'Two.7z'], 'a challenge at HTTP 503 requires verification rather than automatic outage retries');
  assert.equal(gatewayChallenge.outcome, 'blocked');
  assert.deepEqual(recordedErrors, ['cloudflare']);
  recordedErrors.length = 0;
  let resumedOutage = false;
  let pausedOutageOnce = false;
  const pausedOutage = await runVortexQueue(threeMods(), (mod, ndc) => {
    if (mod.fileId !== 2) return '';
    if (!pausedOutageOnce) {
      pausedOutageOnce = true;
      ndc.runStatus = 1;
      setTimeout(() => { ndc.runStatus = 0; resumedOutage = true; }, 1100);
      return { code: 'server_error', status: 504 };
    }
    assert.equal(resumedOutage, true, 'the gateway retry waits until the paused run resumes');
    return '';
  });
  assert.deepEqual(pausedOutage.asked, ['One.7z', 'Two.7z', 'Two.7z', 'Three.7z']);
  assert.equal(pausedOutage.outcome, 'finished');
  assert.deepEqual(recordedErrors, []);
  const stoppedOutage = await runVortexQueue(threeMods(), (mod, ndc) => {
    if (mod.fileId !== 2) return '';
    setTimeout(() => ndc.stopDownload(), 10);
    return { code: 'server_error', status: 502 };
  });
  assert.deepEqual(stoppedOutage.asked, ['One.7z', 'Two.7z'], 'Stop during an outage wait does not retry or move to the next file');
  assert.equal(stoppedOutage.outcome, 'stopped');
  assert.deepEqual(recordedErrors, [], 'a user stop during the outage is not recorded as a failure');

  const broke = await runVortexQueue(threeMods(), (mod) => (mod.fileId === 2 ? 'request_failed' : ''));
  assert.deepEqual(broke.asked, ['One.7z', 'Two.7z', 'Three.7z'], 'a fault that is not the connection fails just that file');
  assert.equal(broke.outcome, 'partial');
  assert.deepEqual(recordedErrors, ['request_failed'], 'and a file that failed for good, once');

  // A definite removal is skipped without a fault report. A challenge stops at that file, is
  // recorded once, and never requests the available file after it.
  recordedErrors.length = 0;
  await runVortexQueue(threeMods(), (mod) => (mod.fileId === 1 ? 'mod_unavailable' : mod.fileId === 2 ? 'cloudflare' : ''));
  assert.deepEqual(recordedErrors, ['cloudflare']);

  // A Stop while the link was being looked up is a cancel, not a failure.
  recordedErrors.length = 0;
  await runVortexQueue([vortexMod(9, 'Nine.7z', 9)], (mod, ndc) => { ndc.stopDownload(); return 'aborted'; });
  assert.deepEqual(recordedErrors, [], 'a cancelled lookup records nothing');
  delete NexusExt.Errors.record;

  // The attempts themselves are not recorded: the page request and the link lookup it falls back on
  // are both asked not to record, so a retried or waited-out attempt never becomes a report.
  const asking = createHarness('vortex');
  const requests = [];
  const lookups = [];
  const savedRequest = NexusExt.Errors.request;
  const savedNnw = NexusExt.NNW;
  NexusExt.Errors.request = async (url, options, metadata) => {
    requests.push(metadata);
    return { ok: true, status: 200, text: '<!doctype html><html><body></body></html>', finalUrl: url };
  };
  NexusExt.NNW = {
    parseDownloadURLFromResponse: () => null,
    parseNxmDownloadLink: () => null,
    getDownloadUrl: async (options) => { lookups.push(options); return { url: null, error: { code: 'network_error' } }; }
  };
  try {
    const attempt = await asking.ndc.fetchDownloadLink(vortexMod(8, 'Asked.7z', 8));
    assert.equal(attempt.error.code, 'network_error');
    assert.equal(requests.length, 1);
    assert.equal(requests[0].record, false, 'the page request does not record');
    assert.equal(lookups[0].record, false, 'nor does the link lookup');
    NexusExt.NNW.getDownloadUrl = async () => ({ url: null, error: null });
    const empty = await asking.ndc.fetchDownloadLink(vortexMod(8, 'Asked.7z', 8));
    assert.equal(empty.error.code, 'no_nmm_link');
    assert.equal(empty.error.record, false, 'and a page with no link is not recorded until the file is given up');
  } finally {
    NexusExt.Errors.request = savedRequest;
    NexusExt.NNW = savedNnw;
  }

  // A computer whose clock runs ahead of Nexus's took every link for an expired one, so a run sent nothing.
  // Vortex hands the link to Nexus, which judges it by its own clock.
  {
    const realRequest = NexusExt.Errors.request;
    const realNnw = NexusExt.NNW;
    const realDocument = global.document;
    const HOUR = 60 * 60 * 1000;
    const run = async ({ nexusNow, madeAt, linkFor = (fileId) => fileId, link = null }) => {
      const { ndc } = createHarness('vortex');
      const cacheModes = [];
      const recorded = [];
      let summary = null;
      let fileId = 0;
      Object.assign(ndc, { pauseBetweenDownload: 0, showAlertsOnError: false, smallestFirst: false, checkVortexOpens: false });
      Object.assign(ndc.ui, { incrementProgress() {}, log() {}, logText() {}, endDownload() {} });
      ndc.showRunSummary = (value) => { summary = value; };
      ndc.delayWithPause = async () => {};
      NexusExt.Errors.record = (error) => { recorded.push(error.code); };
      NexusExt.Storage.getRateLimit = async () => null;
      NexusExt.Errors.request = async (url, options) => {
        fileId = Number(/file_id=(\d+)/.exec(url)[1]);
        cacheModes.push(options.cache || 'default');
        return { ok: true, status: 200, finalUrl: url, serverTime: nexusNow,
          text: link || `nxm://skyrimspecialedition/mods/1/files/${linkFor(fileId)}?key=k&expires=${Math.floor((madeAt + HOUR) / 1000)}&user_id=42` };
      };
      NexusExt.NNW = { parseDownloadURLFromResponse: () => null, parseNxmDownloadLink: (text) => text };
      global.document = { location: {}, querySelector: () => null };
      await ndc.runCollection([vortexMod(1, 'A.7z', 1), vortexMod(2, 'B.7z', 1)], null);
      return { cacheModes, recorded, sent: summary.sentMods.map((mod) => mod.file.name), failed: summary.failedDownload.map(({ error }) => error.code), location: global.document.location.href };
    };
    const savedParser = globalThis.NXTKDownloadParser;
    const savedValidate = NXTK.validateDownloadTarget;
    NXTK.validateDownloadTarget = shared.NXTK.validateDownloadTarget;
    vm.runInThisContext(fs.readFileSync('src/lib/download-url-parser.js', 'utf8'), { filename: 'src/lib/download-url-parser.js' });
    try {
      const now = Date.now();
      const ahead = await run({ nexusNow: now - 48 * HOUR, madeAt: now - 48 * HOUR });
      assert.deepEqual(ahead.sent, ['A.7z', 'B.7z'], 'a clock two days ahead does not stop the run');
      assert.deepEqual(ahead.cacheModes, ['default', 'no-store', 'default'], 'only the first link is asked for twice, past the cache');
      assert.match(ahead.location, /files\/2\?key=k/);

      const dead = await run({ nexusNow: now, madeAt: now - 3 * HOUR });
      assert.deepEqual(dead.sent, [], 'a link expired by Nexus\'s own clock is still not sent');
      assert.deepEqual(dead.failed, ['no_nmm_link', 'no_nmm_link'], 'and is not called an unsafe link');
      const other = await run({ nexusNow: now, madeAt: now, linkFor: () => 99 });
      assert.deepEqual(other.failed, ['no_nmm_link', 'no_nmm_link'], 'nor is a link for another file');
      const unsafe = await run({ nexusNow: now, madeAt: now, link: 'https://evil.example/file.zip' });
      assert.deepEqual(unsafe.failed, ['unsafe_download_url', 'unsafe_download_url'], 'only a link to somewhere else is');
      assert.deepEqual((await run({ nexusNow: now, madeAt: now })).cacheModes, ['default', 'default'], 'a good link is asked for once');
    } finally {
      NexusExt.Errors.request = realRequest;
      NexusExt.NNW = realNnw;
      global.document = realDocument;
      globalThis.NXTKDownloadParser = savedParser;
      NXTK.validateDownloadTarget = savedValidate;
      delete NexusExt.Errors.record;
    }
  }

  // Browsers ask before they open a nxm link, for every link until "Always allow" is ticked. As real ones did it
  // on 2026-12-23: Firefox 162 drops a link that comes while it asks (3 of 6 files reached Vortex when each answer
  // took 6 s, 1 of 6 when nobody answered, and the run said "6 sent"); Chrome 158 puts its questions in a row. The page
  // has no focus while it asks, and has it again with the answer, until Vortex comes to the front.
  {
    const real = { document: global.document, wait: NXTK.waitForProtocolHandoff, gaps: [NXTK.MIN_HANDOFF_GAP_SECONDS, NXTK.VORTEX_STARTUP_GAP_SECONDS] };
    // allowed: "Always allow" was ticked before; tickAt: it is ticked in the nth question; drops: Firefox, not Chrome;
    // front: what Vortex does with a link: '' (stays where it is), 'front' (takes the focus) or 'covers' (hides the page
    // too); backAfterMs: how long the person looks at Vortex before coming back; away: another program is in front.
    const run = async ({ allowed = false, tickAt = 0, answerMs = 50, askDelayMs = 0, drops = true, front = '', backAfterMs = 80, away = false, memory = { confirmed: true, failStreak: 0 }, stopAt = 0, check = true, count = 4 }) => {
      const { ndc } = createHarness('vortex');
      const browser = { asking: 0, waiting: [], questions: 0, delivered: [], lost: [], order: [], notices: 0, open: 0, dialogs: 0 };
      const listeners = new Set();
      const target = {
        addEventListener: (type, fn) => { listeners.add(`${type}`).add(fn); (fn.types ||= new Set()).add(type); },
        removeEventListener: (type, fn) => { fn.types?.delete(type); }
      };
      const fire = (type) => { for (const fn of [...listeners]) if (fn.types?.has(type)) fn({ type, isTrusted: true }); };
      let covered = false;
      const later = (ms, fn) => new Promise((resolve) => setTimeout(() => { fn(); resolve(); }, ms));
      const jobs = [];
      const page = () => !away && !browser.asking;
      const leave = (hide) => {
        if (!away) { away = true; fire('blur'); if (backAfterMs) jobs.push(later(backAfterMs, comeBack)); }
        if (hide && !covered) { covered = true; fire('visibilitychange'); }
      };
      const comeBack = () => {
        away = false;
        if (covered) { covered = false; fire('visibilitychange'); }
        if (page()) fire('focus');
      };
      if (away && backAfterMs) jobs.push(later(backAfterMs, comeBack));
      const deliver = (id) => {
        browser.delivered.push(id);
        if (front) jobs.push(later(6, () => leave(front === 'covers')));
      };
      const ask = (id) => {
        browser.asking = id;
        browser.questions += 1;
        const nth = browser.questions;
        if (!away) fire('blur');
        if (stopAt === nth) { setTimeout(() => { ndc.runStatus = 3; }, 40); return; }
        const answer = () => {
          if (away) { jobs.push(later(10, answer)); return; } // nobody at the page to answer
          browser.order.push(`answer ${id}`);
          if (tickAt === nth) allowed = true;
          browser.asking = 0;
          fire('focus');
          deliver(id);
          if (browser.waiting.length) ask(browser.waiting.shift());
        };
        jobs.push(later(answerMs, answer));
      };
      const open = (link) => {
        const id = Number(/files\/(\d+)/.exec(link)[1]);
        browser.order.push(`link ${id}`);
        const take = () => {
          if (allowed) deliver(id);
          else if (!browser.asking) ask(id);
          else (drops ? browser.lost : browser.waiting).push(id);
        };
        if (askDelayMs) jobs.push(later(askDelayMs, take)); else take();
      };
      global.document = { ...target, location: { set href(link) { open(link); } }, querySelector: () => null, get visibilityState() { return covered ? 'hidden' : 'visible'; }, hasFocus: page };
      NXTK.waitForProtocolHandoff = (given) => shared.NXTK.waitForProtocolHandoff({ ...given, win: target, doc: global.document, timeoutMs: 30, maxMs: 60, pollMs: 5 });
      NXTK.readVortexOpenState = async () => memory;
      NXTK.recordVortexOpenEvent = async (event) => { memory = shared.NXTK.vortexOpenNext(memory, event); return memory; };
      NXTK.shouldAskVortexOpened = shared.NXTK.shouldAskVortexOpened;
      NXTK.createNxmPromptGate = (given) => shared.NXTK.createNxmPromptGate({ ...given, win: target, doc: global.document, windowFocused: async () => !away, readMemory: NXTK.readVortexOpenState, record: NXTK.recordVortexOpenEvent, promptMs: 20, lateMs: 70, pollMs: 4 });
      NexusExt.UI.showNotice = () => { browser.notices += 1; browser.open += 1; return { dismiss() { browser.open -= 1; } }; };
      NexusExt.UI.showVortexOpenedModal = async () => { browser.dialogs += 1; return 'yes'; };
      Object.assign(ndc, { pauseBetweenDownload: 0, showAlertsOnError: false, smallestFirst: false, checkVortexOpens: check });
      let summary = null; let outcome = '';
      Object.assign(ndc.ui, { incrementProgress() {}, log() {}, logText() {}, endDownload(value) { outcome = value; } });
      ndc.showRunSummary = (value) => { summary = value; };
      NexusExt.Storage.getRateLimit = async () => null;
      ndc.fetchDownloadLinkWithRetry = async (mod) => ({ downloadUrl: `nxm://skyrimspecialedition/mods/1/files/${mod.fileId}?key=k&expires=${Math.floor(Date.now() / 1000) + 3600}&user_id=42` });
      const mods = Array.from({ length: count }, (_, i) => vortexMod(i + 1, `${i + 1}.7z`, 1));
      await ndc.runCollection(mods, null);
      for (let n = -1; n !== jobs.length;) { n = jobs.length; await Promise.all(jobs); }
      return { ...browser, sent: summary?.sentMods.length, outcome, noPrompt: memory.noPrompt === true };
    };
    const openedModal = NexusExt.UI.showVortexOpenedModal;
    Object.assign(NXTK, { MIN_HANDOFF_GAP_SECONDS: 0.02, VORTEX_STARTUP_GAP_SECONDS: 0 });
    try {
      const all = [1, 2, 3, 4];
      const fresh = { confirmed: false, failStreak: 0 };
      const slowly = { answerMs: 250 }; // longer than the pause between two files (100 ms at least)
      const ticked = await run({ tickAt: 1 });
      assert.deepEqual([ticked.delivered, ticked.lost], [all, []], 'every file reaches Vortex when the first question is answered with the tick');
      assert.deepEqual(ticked.order, ['link 1', 'answer 1', 'link 2', 'link 3', 'link 4'], 'no link goes out while the browser asks, and the run goes on by itself after the answer');
      assert.deepEqual([ticked.notices, ticked.open, ticked.noPrompt], [1, 0, true], 'one note while it waits, gone afterwards; this browser is remembered as one that no longer asks');
      const never = await run(slowly);
      assert.deepEqual([never.delivered, never.lost, never.questions, never.noPrompt], [all, [], 4, false], 'without the tick it asks each time, and no file is lost');
      const chrome = await run({ ...slowly, drops: false });
      assert.equal(chrome.waiting.length, 0);
      assert.deepEqual(chrome.order, never.order, 'and in Chrome the questions do not pile up');
      const always = await run({ allowed: true });
      assert.deepEqual([always.delivered, always.notices, always.noPrompt], [all, 0, true], 'a browser that does not ask changes nothing');
      const stopped = await run({ stopAt: 1, memory: fresh });
      assert.deepEqual([stopped.order, stopped.sent, stopped.outcome, stopped.open, stopped.dialogs], [['link 1'], 1, 'stopped', 0, 0], 'Stop ends the wait, and nothing is asked after it');
      const slow = await run({ askDelayMs: 45, tickAt: 1 });
      assert.deepEqual([slow.delivered, slow.lost], [all, []], 'a question that comes late (a slow computer) is seen before the next link');
      const unseen = await run({ away: true, tickAt: 1 });
      assert.deepEqual([unseen.delivered, unseen.lost], [all, []], 'a question nobody saw come up is waited for as well');
      const awayAllowed = await run({ away: true, backAfterMs: 0, allowed: true, memory: { confirmed: true, failStreak: 0, noPrompt: true } });
      assert.deepEqual([awayAllowed.delivered, awayAllowed.notices], [all, 0], 'a browser that no longer asks sends on with nobody at the page');
      const otherManager = await run({ ...slowly, check: false });
      assert.deepEqual([otherManager.delivered, otherManager.lost], [all, []], 'the question is the browser\'s: also with "Check that Vortex opens" off');

      // Vortex comes to the front with every link (its default). Nobody sees then whether the browser asks again, so
      // the run waits for the person until it has seen one link go without a question.
      for (const front of ['front', 'covers']) {
        const known = await run({ front, allowed: true, backAfterMs: 0, memory: fresh });
        assert.deepEqual([known.delivered, known.notices, known.dialogs, known.noPrompt], [all, 0, 0, true], `${front}: a browser that does not ask sends every file without waiting for anybody`);
        const tickedFirst = await run({ front, tickAt: 1, memory: fresh });
        assert.deepEqual([tickedFirst.delivered, tickedFirst.lost, tickedFirst.dialogs, tickedFirst.noPrompt], [all, [], 0, true], `${front}: "Did Vortex open?" is not asked when Vortex opened after the answer`);
        const eachTime = await run({ ...slowly, front, memory: fresh });
        assert.deepEqual([eachTime.delivered, eachTime.lost, eachTime.questions, eachTime.noPrompt], [all, [], 4, false], `${front}: no file is lost when it asks each time`);
      }
    } finally {
      [NXTK.MIN_HANDOFF_GAP_SECONDS, NXTK.VORTEX_STARTUP_GAP_SECONDS] = real.gaps;
      NXTK.waitForProtocolHandoff = real.wait;
      global.document = real.document;
      if (openedModal) NexusExt.UI.showVortexOpenedModal = openedModal; else delete NexusExt.UI.showVortexOpenedModal;
      delete NXTK.readVortexOpenState; delete NXTK.recordVortexOpenEvent; delete NXTK.createNxmPromptGate; delete NexusExt.UI.showNotice;
    }
  }

  // Pause holds the run after a skipped file too; the next file used to be sent while "Paused" showed.
  const STATUS_PAUSED = 1;
  const askedWhilePaused = [];
  const pausing = await runVortexQueue(threeMods(), (mod, ndc) => {
    if (ndc.runStatus === STATUS_PAUSED) askedWhilePaused.push(mod.file.name);
    if (mod.fileId !== 1) return '';
    ndc.runStatus = STATUS_PAUSED; // Pause pressed while the first file was being looked up
    setTimeout(() => { ndc.runStatus = 0; }, 300);
    return 'mod_unavailable';
  });
  assert.deepEqual(askedWhilePaused, [], 'nothing past the skipped file is asked for while paused');
  assert.deepEqual(pausing.handed, ['Two.7z', 'Three.7z'], 'and the run carries on after Resume');

  // One reason failing file after file is not about the files: a collection Nexus answers 403 was asked for to its
  // last file. The run pauses itself, says why, and goes on from the next file with Resume.
  {
    const LIMIT = shared.NXTK.FAILURE_STREAK_LIMIT;
    const many = (count) => Array.from({ length: count }, (_, i) => vortexMod(i + 1, `Mod ${i + 1}.7z`, i + 1));
    const pausedRun = async (count, answerFor, { pauses }) => {
      const askedAt = [];
      let ndc = null;
      let asked = 0;
      let quiet = 0;
      // Resume, then Stop after the last pause this case expects.
      const watcher = setInterval(() => {
        if (!ndc || ndc.runStatus !== STATUS_PAUSED) return;
        if (askedAt[askedAt.length - 1] !== asked) { askedAt.push(asked); return; } // look twice: nothing goes on while paused
        if ((quiet += 1) < 15) return;
        quiet = 0;
        if (askedAt.length > pauses) ndc.stopDownload(); else ndc.runStatus = 0;
      }, 10);
      const run = await runVortexQueue(many(count), (mod, given) => { ndc = given; asked += 1; return answerFor(mod); });
      clearInterval(watcher);
      return { ...run, askedAt, reasons: run.logs.filter((line) => /^Paused:/.test(line)), pausedFor: ndc.pausedFor };
    };
    const denied = await pausedRun(LIMIT * 3, () => 'access_denied', { pauses: 1 });
    assert.deepEqual(denied.askedAt, [LIMIT, LIMIT * 2], 'it stops asking after so many in a row, and after Resume gives it as many again');
    assert.equal(denied.asked.length, LIMIT * 2, 'each file once');
    assert.deepEqual(denied.reasons, Array(2).fill(shared.NXTK.pausedReasonText('access_denied')), 'and says why each time');
    assert.equal(denied.outcome, 'stopped', 'Stop ends a run that paused itself');

    const mixed = await pausedRun(LIMIT * 3, (mod) => (mod.fileId % LIMIT === 0 ? (mod.fileId === LIMIT ? '' : 'mod_unavailable') : 'access_denied'), { pauses: 0 });
    assert.deepEqual([mixed.askedAt, mixed.reasons], [[], []], 'a file that was sent, or one that is gone from Nexus, ends the streak');
    const two = await pausedRun(LIMIT * 2, (mod) => (mod.fileId % 2 ? 'access_denied' : 'no_nmm_link'), { pauses: 0 });
    assert.deepEqual(two.askedAt, [], 'as does another reason');
    const last = await pausedRun(LIMIT, () => 'access_denied', { pauses: 0 });
    assert.deepEqual([last.askedAt, last.outcome], [[], 'partial'], 'with no file left there is nothing to pause');
    const resumed = await pausedRun(LIMIT + 1, (mod) => (mod.fileId > LIMIT ? '' : 'access_denied'), { pauses: 1 });
    assert.deepEqual([resumed.handed, resumed.pausedFor], [[`Mod ${LIMIT + 1}.7z`], ''], 'the reason is gone once the run goes on');
  }

  // "Retry failed" on the summary of a run that ended on a sign-in (or stopped, or blocked) retries:
  // the run left the status at Stopped, which used to skip every retry without a word.
  let card = null;
  let runNdc = null;
  const savedSummary = NexusExt.UI.showRunSummary;
  NexusExt.UI.showRunSummary = (summary, options) => { card = { summary, options }; };
  const signIn = await runVortexQueue([vortexMod(1, 'A.7z', 1), vortexMod(2, 'B.7z', 2)], (mod, ndc) => {
    runNdc = ndc;
    return mod.fileId === 1 ? 'server_error' : 'requires_login';
  });
  NexusExt.UI.showRunSummary = savedSummary;
  assert.equal(signIn.outcome, 'requires_login');
  assert.deepEqual(card?.summary.failed.map((entry) => entry.name), ['A.7z']);
  runNdc.runStatus = 3; // what the deck's endDownload leaves after a run that ended this way
  const retried = [];
  runNdc.fetchDownloadLinkWithRetry = async (mod) => { retried.push(mod.file.name); return { downloadUrl: 'nxm://game/mods/1/files/1' }; };
  NexusExt.Storage.sendDownloadCommand = async () => ({ ok: true, value: { granted: true } });
  await card.options.onRetryFailed();
  assert.deepEqual(retried, ['A.7z'], 'the failed file is retried');

  // A run ends when its page is left. Its card would be drawn over the page that came after it.
  {
    const drawn = [];
    NexusExt.UI.showRunSummary = (summary) => { drawn.push(summary.method); };
    const left = await runVortexQueue([1, 2, 3].map((id) => vortexMod(id, `${id}.7z`, id)), (mod, ndc) => {
      if (mod.fileId === 2) ndc.dispose();
      return '';
    });
    assert.deepEqual([left.handed, left.outcome], [['1.7z'], 'stopped']);
    const { ndc } = createHarness('browser');
    const done = { sent: [{ name: 'A.7z', pageUrl: '' }], failed: [], alreadyHad: [] };
    ndc.showBrowserRunSummary(done);
    ndc.dispose();
    ndc.showBrowserRunSummary(done);
    NexusExt.UI.showRunSummary = savedSummary;
    assert.deepEqual(drawn, ['browser'], 'a card only while the deck is there');
  }

  // "Retry failed", and Retry in the dialog of one failed file, sent their files beside or after the run: with no
  // claim, no gap between two links, no wait for Nexus's limits, and on through a browser check.
  {
    const saved = { ui: { ...NexusExt.UI }, normalize: NexusExt.Errors.normalize, storage: { ...NexusExt.Storage }, gap: NXTK.MIN_HANDOFF_GAP_SECONDS };
    const GAP_MS = 300;
    NXTK.MIN_HANDOFF_GAP_SECONDS = GAP_MS / 1000;
    NexusExt.Errors.normalize = (error) => ({ ...error, blocking: BLOCKING_CODES.has(error?.code), retryable: error?.code === 'request_failed' });
    const collectionRun = (answerFor, { history = {} } = {}) => {
      const { ndc, calls } = createHarness('vortex');
      const run = { ndc, calls, steps: [], sentAt: [], logs: [], claims: 0, asksHistory: 0, cleared: 0, completed: 0, outcomes: [], progress: [], cards: [], dialogs: [] };
      Object.assign(ndc, { pauseBetweenDownload: 0, smallestFirst: false, checkVortexOpens: false });
      const show = () => run.progress.push(`${ndc.ui.progress}/${ndc.ui.modsCount}`);
      Object.assign(ndc.ui, {
        startDownload: (total) => { ndc.ui.progress = 0; ndc.ui.modsCount = total; },
        incrementProgress: () => { ndc.ui.progress += 1; show(); },
        setProgress: (done, total) => { ndc.ui.progress = done; ndc.ui.modsCount = total; show(); },
        endDownload: (outcome) => { run.outcomes.push(outcome); if (outcome !== 'finished') ndc.runStatus = 3; },
        logText: (text) => { run.logs.push(text); },
        log: (html) => { run.logs.push(html); }
      });
      Object.assign(NexusExt.Storage, {
        getRateLimit: async () => null,
        getHistory: async () => JSON.parse(JSON.stringify(history)),
        clearHistoryType: async () => { run.cleared += 1; return {}; },
        completeHistoryType: async () => { run.completed += 1; return {}; },
        addHistoryEntry: async () => ({}),
        sendDownloadCommand: async (command) => { if (command === 'NDC_RUN_CLAIM') run.claims += 1; return { ok: true, value: { granted: true } }; }
      });
      Object.assign(NexusExt.UI, {
        showHistoryDecisionModal: async () => { run.asksHistory += 1; return 'skip'; },
        showRunSummary: (summary, options) => run.cards.push({ summary, ...options }),
        showError: (error, options) => run.dialogs.push({ error, ...options })
      });
      const waitOutRateLimit = ndc.waitOutRateLimit.bind(ndc);
      ndc.waitOutRateLimit = async () => { run.steps.push('limit'); return waitOutRateLimit(); };
      ndc.fetchDownloadLinkWithRetry = async (mod) => {
        run.steps.push(mod.fileId);
        const code = await answerFor(mod, run);
        return code ? { downloadUrl: '', error: { code } } : { downloadUrl: `nxm://game/mods/1/files/${mod.fileId}` };
      };
      ndc.handOffDownload = (mod) => { run.steps.push(`sent ${mod.fileId}`); run.sentAt.push(Date.now()); return true; };
      run.names = (list) => list.map((entry) => entry.name);
      // Timers keep to the millisecond only roughly.
      run.crowded = () => run.sentAt.some((at, i) => i > 0 && at - run.sentAt[i - 1] < GAP_MS - 20);
      return run;
    };
    const files = (count) => Array.from({ length: count }, (_, i) => vortexMod(i + 1, `${i + 1}.7z`, 1));
    try {
      const broken = new Set([1, 3, 4]);
      const after = collectionRun((mod) => (broken.has(mod.fileId) ? 'request_failed' : ''));
      const revision = { slug: 'collection', revision: 54 };
      await after.ndc.downloadMods(files(4), 'all', { collection: revision });
      assert.deepEqual(after.names(after.cards[0].summary.failed), ['1.7z', '3.7z', '4.7z']);
      broken.clear();
      Object.assign(after, { steps: [], sentAt: [] });
      await after.cards[0].onRetryFailed();
      assert.deepEqual(after.steps, ['limit', 1, 'sent 1', 'limit', 3, 'sent 3', 'limit', 4, 'sent 4'], 'each file waits for Nexus\'s limits and is asked for once');
      assert.equal(after.crowded(), false, 'with the gap between two links that Vortex and the browser need');
      assert.equal(after.claims, 2, 'the retry is a run, so no other tab sends beside it');
      assert.equal(after.calls.handoffModal, 1, '"Send to Vortex?" was answered for these files');
      assert.deepEqual([after.asksHistory, after.cleared, after.completed], [0, 0, 0], 'the list of what is already here is neither asked about nor touched');
      assert.deepEqual([after.names(after.cards[1].summary.sent), after.cards[1].summary.failed], [['1.7z', '3.7z', '4.7z'], []], 'and it ends with a card of its own');

      const wall = collectionRun((mod, run) => (run.cards.length ? 'cloudflare' : mod.fileId < 4 ? 'request_failed' : ''));
      await wall.ndc.downloadMods(files(4), 'all');
      wall.steps = [];
      await wall.cards[0].onRetryFailed();
      assert.deepEqual(wall.steps, ['limit', 1], 'a browser check ends the retry on the file it came for');
      assert.equal(wall.outcomes[1], 'blocked');
      wall.ndc.running = true;
      wall.steps = [];
      await wall.cards[0].onRetryFailed();
      assert.deepEqual(wall.steps, [], 'while another run goes on nothing is sent beside it');
      assert.ok(wall.logs.some((line) => /already running/.test(line)), 'and the log says so');

      const partly = collectionRun(() => '', { history: { game: { collection: { all: [1] } } } });
      await partly.ndc.downloadMods(files(2), 'all', { partial: true });
      assert.equal(partly.asksHistory, 0, 'some of the files: "start over" would clear a list that has to stay');
      assert.deepEqual(partly.steps, ['limit', 2, 'sent 2']);

      // A browser puts a tab left in the background to sleep (Edge after an hour or two), and the claim runs out
      // meanwhile. When another tab has started the collection since, the run that wakes up stops: both would
      // send every file to Vortex.
      const asleep = collectionRun(() => '');
      NexusExt.Storage.sendDownloadCommand = async (command) => ({ ok: true, value: command === 'NDC_RUN_CLAIM' && asleep.sentAt.length ? { granted: false, reason: 'lease' } : { granted: true } });
      await asleep.ndc.downloadMods(files(20), 'all');
      assert.ok(asleep.sentAt.length > 0 && asleep.sentAt.length < 12, `it does not send the rest (sent ${asleep.sentAt.length} of 20)`);
      assert.deepEqual(asleep.outcomes, ['stopped']);
      assert.ok(asleep.logs.some((line) => /already downloading in another tab/.test(line)), 'and the log says why');

      // The dialog of one failed file, answered while the run is on the next one.
      const pressed = collectionRun((mod, run) => {
        const tries = run.steps.filter((step) => step === mod.fileId).length;
        if (mod.fileId === 2) { run.dialogs[0].onRetry(); run.dialogs[0].onRetry(); }
        return mod.fileId === 1 && tries === 1 ? 'request_failed' : '';
      });
      await pressed.ndc.downloadMods(files(3), 'all');
      assert.deepEqual(pressed.steps, ['limit', 1, 'limit', 2, 'sent 2', 'limit', 1, 'sent 1', 'limit', 3, 'sent 3'], 'the file is next in line, once');
      assert.equal(pressed.crowded(), false, 'after the usual gap, not beside the file the run is on');
      assert.deepEqual([pressed.names(pressed.cards[0].summary.sent), pressed.cards[0].summary.failed], [['2.7z', '1.7z', '3.7z'], []], 'and the card says what became of it');
      assert.deepEqual(pressed.progress, ['1/3', '0/3', '1/3', '2/3', '3/3'], 'the deck counts it once');
      assert.deepEqual([pressed.outcomes, pressed.completed, pressed.claims], [['finished'], 1, 1]);
      assert.ok(pressed.logs.includes('Next to be tried again: 1.7z'), 'the log says when it is tried again');

      const twice = collectionRun((mod, run) => {
        if (mod.fileId === 2) run.dialogs[0].onRetry();
        return mod.fileId === 1 ? 'request_failed' : '';
      });
      await twice.ndc.downloadMods(files(2), 'all');
      assert.deepEqual(twice.names(twice.cards[0].summary.failed), ['1.7z'], 'a file that fails again is listed once');
      assert.equal(twice.dialogs.length, 2, 'and the person who asked for the retry is told');

      // The dialog outlives the run.
      twice.steps = [];
      await twice.dialogs[1].onRetry();
      assert.deepEqual(twice.steps, ['limit', 1], 'Retry after the run is a run of that file');
      assert.deepEqual([twice.claims, twice.calls.handoffModal, twice.asksHistory], [2, 1, 0]);
    } finally {
      NexusExt.Errors.normalize = saved.normalize;
      for (const [target, before] of [[NexusExt.UI, saved.ui], [NexusExt.Storage, saved.storage]]) {
        for (const key of Object.keys(target)) if (!(key in before)) delete target[key];
        Object.assign(target, before);
      }
      if (saved.gap === undefined) delete NXTK.MIN_HANDOFF_GAP_SECONDS; else NXTK.MIN_HANDOFF_GAP_SECONDS = saved.gap;
    }
  }

  // Nexus re-renders the page mid-run and the deck is mounted again: a Vortex run has no worker job to
  // attach to, so the new deck is set up from the run's own count, with its Stop and Pause.
  const remounted = [];
  await runVortexQueue(threeMods(), (mod, ndc) => {
    if (mod.fileId !== 2) return '';
    const fresh = {
      ...ndc.ui,
      startDownload: (total, options) => remounted.push(['start', total, options?.resumed === true]),
      setProgress: (done, total) => remounted.push(['progress', done, total]),
      setDownloadStatus: (status) => remounted.push(['status', status])
    };
    ndc.ui = fresh;
    ndc.running = true;
    ndc.resumeBackgroundRun().then((attached) => remounted.push(['attached', attached]));
    return '';
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(remounted, [['start', 3, true], ['progress', 1, 3], ['attached', true]],
    'the new deck shows the run, one file in, without asking the worker');

  // A paused run stays paused: setting up the new deck marked it as running, and it went on by itself.
  {
    const { ndc } = createHarness('vortex');
    const shown = [];
    Object.assign(ndc, { running: true, runStatus: STATUS_PAUSED, vortexRunProgress: { done: 8, total: 20 }, pausedFor: 'access_denied' });
    Object.assign(ndc.ui, {
      startDownload: () => { ndc.runStatus = 0; }, // as the deck does
      setProgress: () => {},
      setDownloadStatus: (status) => { shown.push(status); ndc.runStatus = status === 'paused' ? STATUS_PAUSED : 0; },
      logText: (text) => { shown.push(text); }
    });
    assert.equal(await ndc.resumeBackgroundRun(), true);
    assert.equal(ndc.runStatus, STATUS_PAUSED, 'the run is still paused');
    assert.deepEqual(shown, ['paused', shared.NXTK.pausedReasonText('access_denied')], 'and the new deck says so, and why');
  }

  // The second file waits for a Vortex the first link may have started (a link that arrives while
  // Vortex is still loading is dropped); the files after it do not.
  NXTK.VORTEX_STARTUP_GAP_SECONDS = 1;
  const askedAt = [];
  await runVortexQueue(threeMods(), () => { askedAt.push(Date.now()); return ''; });
  delete NXTK.VORTEX_STARTUP_GAP_SECONDS;
  assert.ok(askedAt[1] - askedAt[0] >= 900, `the second file waits for Vortex to start (${askedAt[1] - askedAt[0]} ms)`);
  assert.ok(askedAt[2] - askedAt[1] < 900, `the third does not wait again (${askedAt[2] - askedAt[1]} ms)`);

  const off = new NexusExt.NDC('game', 'collection');
  off.loadRunSettings({ NDC_smallestFirst: false });
  assert.equal(off.smallestFirst, false, 'the order can be turned off');
  off.loadRunSettings({});
  assert.equal(off.smallestFirst, true, 'and is on for anyone who never touched it');

  // Nexus renaming a GraphQL field shows as a validation error, and is named as an API change.
  document.location = { href: 'https://www.nexusmods.com/games/game/collections/collection' };
  const api = new NexusExt.NDC('game', 'collection');
  const answer = (body) => { NexusExt.Errors.request = async () => ({ ok: true, text: JSON.stringify(body) }); };
  answer({ errors: [{ message: 'Cannot query field "modFiles" on type "CollectionRevision".' }], data: { collectionRevision: null } });
  assert.equal(await api.fetchMods(), null);
  assert.equal(api.lastError.code, 'nexus_api_changed', 'a schema error reads as Nexus changing its API');
  assert.match(api.lastError.technicalMessage, /GraphQL: Cannot query field "modFiles"/, 'and carries what GraphQL said');
  // E-0p8soab: a collection under review came in as "Unexpected response from Nexus · Refresh the page".
  for (const message of ['This collection 7Mbc1t currently being moderated', 'Collection not found', 'This collection has been hidden']) {
    answer({ errors: [{ message }], data: { collectionRevision: null } });
    await api.fetchMods();
    assert.equal(api.lastError.code, 'collection_unavailable', `"${message}" is the collection being unavailable`);
    assert.match(api.lastError.technicalMessage, /GraphQL: /, 'and carries what GraphQL said');
  }
  answer({ errors: [{ message: 'Internal server error' }], data: { collectionRevision: null } });
  await api.fetchMods();
  assert.equal(api.lastError.code, 'invalid_response', 'any other GraphQL error is not called an API change');
  assert.match(api.lastError.technicalMessage, /Internal server error/);
  answer({ data: { collection: null } });
  assert.equal(await api.fetchRevisions(), null);
  assert.equal(api.lastError.code, 'invalid_response');
  assert.match(api.lastError.technicalMessage, /no collection\.revisions/, 'a missing field is named');
  answer({ errors: [{ message: 'Unknown argument "slug" on field "Query.collection".' }] });
  await api.fetchRevisions();
  assert.equal(api.lastError.code, 'nexus_api_changed');

  // Asked with X-Requested-With, Nexus answers a mod page with the tab fragment, which has no nxm link,
  // and the deck handed that answer on to the page resolver as already loaded. The deck asks for the
  // page the way a click does (as nnw.js has since 3.1.7).
  {
    const asked = [];
    const nxm = 'nxm://game/mods/1/files/2?key=k&expires=2000000000&user_id=7';
    NexusExt.Errors.request = async (url, options) => {
      asked.push({ url, options });
      return { ok: true, status: 200, text: `<mod-file-download download-url="${nxm.replace(/&/g, '&amp;')}"></mod-file-download>`, finalUrl: url };
    };
    const savedNnw = NexusExt.NNW;
    NexusExt.NNW = {
      parseDownloadURLFromResponse: () => null,
      parseNxmDownloadLink: (text) => (String(text || '').includes('nxm://') ? nxm : null)
    };
    const deck = new NexusExt.NDC('game', 'collection');
    const mod = { fileId: 2, file: { fileId: 2, url: 'https://www.nexusmods.com/game/mods/1?tab=files&file_id=2', mod: { game: { id: 9 } } } };
    const found = await deck.fetchDownloadLink(mod);
    NexusExt.NNW = savedNnw;
    assert.equal(found.downloadUrl, nxm);
    assert.equal(asked.length, 1);
    assert.equal(asked[0].url, 'https://www.nexusmods.com/game/mods/1?tab=files&file_id=2&nmm=1');
    assert.equal(asked[0].options.headers?.['X-Requested-With'], undefined, 'the file page is loaded the way a click loads it');
  }

  // ---- Vortex hand-off improvements (feat/vortex-handoff).
  {
    const S = shared.NXTK;
    const future = Math.floor(Date.now() / 1000) + 3600;
    const past = Math.floor(Date.now() / 1000) - 10;
    const link = (exp, uid = '42') => `nxm://skyrimspecialedition/mods/1/files/2?key=k&expires=${exp}&user_id=${uid}`;
    assert.equal(S.vortexSentType('all'), 'vortexSent_all');
    assert.deepEqual({ ...S.nxmLinkInfo(link(future)) }, { expiresAt: future * 1000, userId: '42' });
    assert.deepEqual({ ...S.nxmLinkInfo('https://x/?expires=1') }, { expiresAt: null, userId: null }, 'only nxm links are read');
    assert.equal(S.isNxmLinkExpired(link(future)), false);
    assert.equal(S.isNxmLinkExpired(link(past)), true);
    assert.equal(S.isNxmLinkExpired(link(Math.floor(Date.now() / 1000) + 10)), true, 'a link about to expire counts as expired');
    assert.equal(S.isNxmLinkExpired('nxm://g/mods/1/files/2?key=k'), false, 'no expires is not expired');
    assert.equal(S.isNexusUserMismatch('1', '2'), true);
    assert.equal(S.isNexusUserMismatch('1', '1'), false);
    assert.equal(S.isNexusUserMismatch('1', null), false, 'unknown page user is not a mismatch');

    const target = () => {
      const listeners = {};
      return { listeners, visibilityState: 'visible',
        addEventListener: (type, fn) => { listeners[type] = fn; },
        removeEventListener: (type) => { delete listeners[type]; } };
    };
    const win = target(); const doc = target();
    const blurred = S.waitForProtocolHandoff({ win, doc, timeoutMs: 1000, maxMs: 30 });
    win.listeners.blur();
    assert.equal(await blurred, true, 'a blur that lasts (Vortex holds the focus) means the link was handed on');
    assert.equal(win.listeners.blur, undefined, 'listeners are removed');
    const winC = target(); const docC = target();
    const canceled = S.waitForProtocolHandoff({ win: winC, doc: docC, timeoutMs: 1000, maxMs: 1000 });
    winC.listeners.blur();
    winC.listeners.focus();
    assert.equal(await canceled, false, 'blur then focus back (the browser prompt was cancelled or answered) is not proof');
    const winF = target(); const docF = target();
    const focusOnly = S.waitForProtocolHandoff({ win: winF, doc: docF, timeoutMs: 30 });
    winF.listeners.focus();
    assert.equal(await focusOnly, false, 'a focus without a blur first means nothing');
    const win2 = target(); const doc2 = target();
    const hidden = S.waitForProtocolHandoff({ win: win2, doc: doc2, timeoutMs: 1000 });
    doc2.visibilityState = 'hidden'; doc2.listeners.visibilitychange();
    assert.equal(await hidden, true, 'a hidden page counts too');
    assert.equal(await S.waitForProtocolHandoff({ win: target(), doc: target(), timeoutMs: 20 }), false, 'nothing happening times out');

    // Chrome's own "Open Vortex?" dialog: the window blurs, and on Cancel no 'focus' event fires,
    // but document.hasFocus() is true again. That must read as "not opened", well before maxMs.
    const winN = target(); const docN = target(); let focused = true; const reasons = [];
    docN.hasFocus = () => focused;
    const nativeCancel = S.waitForProtocolHandoff({ win: winN, doc: docN, timeoutMs: 1000, maxMs: 5000, pollMs: 10, onResult: (r) => reasons.push(r) });
    focused = false; winN.listeners.blur();
    setTimeout(() => { focused = true; }, 40);
    const startedAt = Date.now();
    assert.equal(await nativeCancel, false, 'focus back without a focus event (cancelled native dialog) is not opened');
    assert.ok(Date.now() - startedAt < 1000, 'decided by polling, not by maxMs');
    assert.deepEqual([...reasons], ['focus-returned']);
    // The dialog already holds focus when the watch starts.
    const winP = target(); const docP = target(); let focusP = false;
    docP.hasFocus = () => focusP;
    const preBlurred = S.waitForProtocolHandoff({ win: winP, doc: docP, timeoutMs: 1000, maxMs: 5000, pollMs: 10 });
    setTimeout(() => { focusP = true; }, 30);
    assert.equal(await preBlurred, false, 'a watch that starts while the dialog is open still sees the cancel');
    const winV = target(); const docV = target(); const reasonsV = [];
    docV.hasFocus = () => false;
    assert.equal(await S.waitForProtocolHandoff({ win: winV, doc: docV, timeoutMs: 1000, maxMs: 40, pollMs: 10, onResult: (r) => reasonsV.push(r) }), true, 'focus kept away for maxMs means Vortex opened');
    assert.deepEqual([...reasonsV], ['blur-persisted']);
    // A page already in the background when the link went out: no focus to lose and hidden already,
    // which used to read as "opened" at once, closing the tab and remembering Vortex as working.
    const winH = target(); const docH = target(); const reasonsH = [];
    docH.visibilityState = 'hidden';
    docH.hasFocus = () => false;
    assert.equal(await S.waitForProtocolHandoff({ win: winH, doc: docH, timeoutMs: 1000, maxMs: 40, pollMs: 10, onResult: (r) => reasonsH.push(r) }), false,
      'a hand-off from a hidden page is unknown, not opened');
    assert.deepEqual([...reasonsH], ['started-hidden']);
    assert.deepEqual(Object.keys(winH.listeners), [], 'and leaves no listeners behind');

    // A typed run: hand-offs land in the sent list, a sent file is sent again, a downloaded one is skipped.
    const typedRun = async ({ history = {}, opened = true, modalAnswer = 'yes', links = null, mods, check = true, options }) => {
      const harness = createHarness('vortex');
      const { ndc } = harness;
      ndc.checkVortexOpens = check;
      const handed = []; const logs = []; const recorded = []; const completed = []; let outcome = null; let modalShown = 0;
      ndc.pauseBetweenDownload = 0; ndc.showAlertsOnError = false; ndc.smallestFirst = false;
      ndc.ui.startDownload = (total) => { ndc.ui.progress = 0; ndc.ui.modsCount = total; };
      ndc.ui.incrementProgress = () => { ndc.ui.progress += 1; };
      ndc.ui.logText = (text) => { logs.push(text); };
      ndc.ui.log = (html) => { logs.push(html); };
      ndc.ui.endDownload = (value) => { outcome = value; };
      NexusExt.Storage.getRateLimit = async () => null;
      NexusExt.Storage.completeHistoryType = async (payload) => { completed.push(payload); return history; };
      NexusExt.Storage.getHistory = async () => JSON.parse(JSON.stringify(history));
      NexusExt.UI.showHistoryDecisionModal = async () => 'skip';
      NexusExt.Storage.clearHistoryType = async () => history;
      NexusExt.UI.showVortexOpenedModal = async () => { modalShown += 1; return modalAnswer; };
      let watched = 0;
      NXTK.waitForProtocolHandoff = async () => { watched += 1; return opened; };
      ndc.recordHistoryEntry = async (type, id) => { recorded.push([type, id]); return history; };
      const queue = links ? [...links] : null;
      ndc.fetchDownloadLinkWithRetry = async (mod) => ({ downloadUrl: queue ? queue.shift() : link(future) + mod.fileId });
      ndc.handOffDownload = (mod, url) => { handed.push([mod.file.name, url]); return true; };
      await ndc.runCollection(mods, 'all', options);
      NXTK.waitForProtocolHandoff = async () => true;
      return { handed, logs, recorded, completed, outcome, modalShown, watched };
    };
    const three = [vortexMod(1, 'A.7z', 1), vortexMod(2, 'B.7z', 2), vortexMod(3, 'C.7z', 3)];

    const typed = await typedRun({
      history: { game: { collection: { all: [1], vortexSent_all: [2] } } },
      mods: three
    });
    assert.deepEqual(typed.handed.map(([name]) => name), ['B.7z', 'C.7z'], 'downloaded is skipped, sent is sent again');
    assert.deepEqual(typed.recorded, [['vortexSent_all', 2], ['vortexSent_all', 3]], 'hand-offs are recorded as sent, not downloaded');
    assert.ok(typed.logs.some((l) => /Sent to Vortex before; sending again/.test(l)), 'the re-send is explained');
    assert.ok(typed.logs.some((l) => /turn off "Install Mods when downloaded"/.test(l)), 'a whole collection is told how to avoid an installer per mod (discussion #64)');
    assert.ok(typed.logs.some((l) => /kept as "sent", not "downloaded"/.test(l)), 'the summary explains how to resend');
    assert.equal(typed.modalShown, 0, 'no question when Vortex visibly opened');
    assert.deepEqual(typed.completed, [{ gameId: 'game', collectionId: 'collection', type: 'all', method: 'vortex', count: 3 }],
      'a run that sent every file is remembered as one, with all its files');
    assert.deepEqual((await typedRun({ mods: three, options: { partial: true } })).completed, [],
      'a run of only some of the files (Retry failed, Resend missing) is not a complete one');

    const refused = await typedRun({ opened: false, modalAnswer: 'no', mods: three });
    assert.equal(refused.handed.length, 1, 'only the first file is sent when Vortex did not open');
    assert.equal(refused.modalShown, 1, 'the user is asked once');
    assert.equal(refused.outcome, 'stopped');
    assert.ok(refused.logs.some((l) => /Vortex did not open/.test(l)));

    // Discussion #44: with "Check that Vortex opens" off, another mod manager's silence asks nothing.
    const otherManager = await typedRun({ opened: false, modalAnswer: 'no', mods: three, check: false });
    assert.equal(otherManager.watched, 0, 'nothing watches for Vortex');
    assert.equal(otherManager.modalShown, 0, 'nothing asks whether Vortex opened');
    assert.equal(otherManager.handed.length, 3, 'and every file is sent');

    const confirmed = await typedRun({ opened: false, modalAnswer: 'yes', mods: three });
    assert.equal(confirmed.handed.length, 3, 'a "yes" sends the rest');
    assert.equal(confirmed.modalShown, 1, 'and is asked only once per run');

    // Item 7: a remembered "yes" skips the question; a remembered failure asks again.
    let memory = { confirmed: true, failStreak: 0 }; const events = []; let summaries = 0; let offered = 0;
    NXTK.readVortexOpenState = async () => memory;
    NXTK.recordVortexOpenEvent = async (event) => { events.push(event); memory = shared.NXTK.vortexOpenNext(memory, event); return memory; };
    NXTK.shouldAskVortexOpened = shared.NXTK.shouldAskVortexOpened;
    NXTK.shouldOfferBrowserSwitch = shared.NXTK.shouldOfferBrowserSwitch;
    NexusExt.UI.showRunSummary = () => { summaries += 1; };
    NexusExt.UI.offerBrowserSwitch = () => { offered += 1; };
    const remembered = await typedRun({ opened: false, modalAnswer: 'no', mods: three });
    assert.equal(remembered.modalShown, 0, 'a remembered yes is not asked again');
    assert.equal(remembered.handed.length, 3);
    assert.ok(remembered.logs.some((l) => /confirmed before/.test(l)));
    assert.equal(summaries, 1, 'item 4: the run ends with a summary card');
    memory = { confirmed: false, failStreak: 1 };
    const again = await typedRun({ opened: false, modalAnswer: 'no', mods: three });
    assert.equal(again.modalShown, 1, 'after a failure the question comes back');
    assert.equal(memory.failStreak, 2);
    assert.equal(offered, 1, 'item 6: the second failure in a row offers browser downloads');
    delete NXTK.readVortexOpenState; delete NXTK.recordVortexOpenEvent;

    // Browser runs end with the same summary card, built from the worker's per-file events.
    {
      const harness = createHarness('browser');
      const { ndc } = harness;
      delete ndc.downloadBrowserQueue;
      NXTK.createQueueEta = shared.NXTK.createQueueEta; NXTK.formatBytes = shared.NXTK.formatBytes; NXTK.MAX_TRACKED_SKIPS = shared.NXTK.MAX_TRACKED_SKIPS;
      ndc.ui.setProgress = () => {}; ndc.ui.setTimeLeft = () => {}; ndc.ui.setDownloadStatus = () => {};
      let listener = null;
      const savedChrome = global.chrome; const savedDoc = global.document;
      global.document = { addEventListener: () => {}, removeEventListener: () => {}, visibilityState: 'visible' };
      global.chrome = { runtime: { onMessage: { addListener: (fn) => { listener = fn; }, removeListener: () => {} } } };
      let asked = null;
      NexusExt.Storage.sendDownloadCommand = async (command, payload) => {
        if (command !== 'NDC_QUEUE_START') return { ok: true, value: { status: 'running', index: 0 } };
        asked = payload;
        return { ok: true, value: { jobId: 'job-b' } };
      };
      NXTK.attemptId = () => 'A-7KQ2';
      const logged = [];
      ndc.ui.logText = (text) => logged.push(text);
      let card = null; let retried = null;
      NexusExt.UI.showRunSummary = (summary, options) => { card = { summary, options }; };
      ndc.ui.endDownload = () => {};
      const mods = [vortexMod(1, 'A.7z', 1), vortexMod(2, 'B.7z', 2), vortexMod(3, 'C.7z', 3), vortexMod(4, 'D.7z', 4)];
      const run = ndc.downloadBrowserQueue(mods, 'all', {});
      for (let i = 0; i < 50 && !(listener && ndc.backgroundJobId); i += 1) await new Promise((r) => setTimeout(r, 10));
      assert.ok(listener, 'the run listens for worker events');
      const emit = (message) => listener({ jobId: 'job-b', ...message });
      emit({ type: 'NXT_NDC_PROGRESS', itemState: 'complete', itemName: 'A.7z', index: 1, total: 3 });
      emit({ type: 'NXT_NDC_PROGRESS', itemState: 'failed', itemName: 'B.7z', error: 'download_not_started', index: 2, total: 3 });
      emit({ type: 'NXT_NDC_PROGRESS', itemState: 'failed', itemName: 'D.7z', error: 'page_request_failed', errorStatus: 502, index: 4, total: 4 });
      emit({ type: 'NXT_NDC_DONE', outcome: 'partial', skipped: [{ name: 'C.7z', pageUrl: '', reason: 'mod_unavailable' }] });
      await run;
      global.chrome = savedChrome; global.document = savedDoc;
      assert.equal(asked.run, 'A-7KQ2', 'the worker writes its steps under the id of the attempt this page began');
      assert.ok(card, 'a browser run shows the summary card');
      assert.deepEqual(card.summary.sent.map((e) => e.name), ['A.7z']);
      // The worker's own word for a request Nexus refused stood here and in the log as it came.
      assert.deepEqual(card.summary.failed.map((e) => [e.name, e.code, e.reason]), [
        ['B.7z', 'download_not_started', 'about download_not_started'],
        ['D.7z', 'page_request_failed', 'about page_request_failed (502)']], 'each in words (Errors.textOfCode)');
      assert.ok(logged.some((line) => /D\.7z/.test(line) && /about page_request_failed \(502\) advice/.test(line)), 'and in the log, with what to do');
      assert.deepEqual(card.summary.skipped.map((e) => e.name), ['C.7z']);
      ndc.downloadMods = async (list, type) => { retried = [list.map((m) => m.file.name), type]; };
      await card.options.onRetryFailed();
      assert.deepEqual(retried, [['B.7z', 'D.7z'], 'all'], 'Retry failed queues only the failed files');
    }

    // Diagnostics #27: a download manager's extension takes every file of a collection from the browser. The
    // files are listed as skipped, each with that reason, none as failed, and what to do about it is said
    // once: not again for each of a collection's hundreds of files.
    {
      const harness = createHarness('browser');
      const { ndc } = harness;
      delete ndc.downloadBrowserQueue;
      NXTK.createQueueEta = shared.NXTK.createQueueEta; NXTK.formatBytes = shared.NXTK.formatBytes; NXTK.MAX_TRACKED_SKIPS = shared.NXTK.MAX_TRACKED_SKIPS;
      ndc.ui.setProgress = () => {}; ndc.ui.setTimeLeft = () => {}; ndc.ui.setDownloadStatus = () => {}; ndc.ui.endDownload = () => {};
      const logged = [];
      ndc.ui.logText = (text) => logged.push(text);
      let listener = null; let card = null;
      const savedChrome = global.chrome; const savedDoc = global.document; const savedSummary = NexusExt.UI.showRunSummary;
      global.document = { addEventListener: () => {}, removeEventListener: () => {}, visibilityState: 'visible' };
      global.chrome = { runtime: { onMessage: { addListener: (fn) => { listener = fn; }, removeListener: () => {} } } };
      NexusExt.Storage.sendDownloadCommand = async (command) => (command === 'NDC_QUEUE_START'
        ? { ok: true, value: { jobId: 'job-taken' } }
        : { ok: true, value: { status: 'running', index: 0 } });
      NexusExt.UI.showRunSummary = (summary) => { card = summary; };
      const names = ['A.7z', 'B.7z', 'C.7z'];
      const run = ndc.downloadBrowserQueue(names.map((name, i) => vortexMod(i + 1, name, i + 1)), 'all', {});
      for (let i = 0; i < 50 && !(listener && ndc.backgroundJobId); i += 1) await new Promise((r) => setTimeout(r, 10));
      const reason = 'canceled_in_browser';
      names.forEach((itemName, i) => listener({ jobId: 'job-taken', type: 'NXT_NDC_PROGRESS', itemState: 'skipped', itemName, error: reason, index: i + 1, total: 3 }));
      assert.equal(logged.filter((text) => /^Skipped: .\.7z \(Canceled in the browser\)$/.test(text)).length, 3, 'each file is named with a short reason');
      assert.equal(logged.filter((text) => text === `${reason} — full advice`).length, 1, 'what to do about it is said once');
      listener({ jobId: 'job-taken', type: 'NXT_NDC_DONE', outcome: 'partial', skipped: names.map((name) => ({ name, pageUrl: '', reason })) });
      await run;
      global.chrome = savedChrome; global.document = savedDoc; NexusExt.UI.showRunSummary = savedSummary;
      assert.deepEqual([card.sent.length, card.skipped.map(({ name, reason: why }) => [name, why]), card.failed.length],
        [0, names.map((name) => [name, 'Canceled in the browser']), 0], 'the card counts none of them as failed or downloaded');
      assert.equal(card.note, `${reason} — full advice`, 'and says what to do, which the log behind it said too');
      ndc.showBrowserRunSummary({ sent: [], failed: [], alreadyHad: [] }, [{ name: 'D.7z', pageUrl: '', reason: 'mod_unavailable' }], 'all');
      assert.equal(ndc.lastRunSummary.note, '', 'a mod that is gone needs no such note');
    }

    // Discussion #64: Vortex installs files sent one by one with an installer each. The card of a Vortex run
    // offers the collection itself, which installs them with the choices saved in it: the revision that was
    // sent, never for a Wabbajack list, and not when nothing was sent.
    {
      const harness = createHarness('vortex');
      const { ndc } = harness;
      ndc.gameId = 'cyberpunk2077'; ndc.collectionId = 'iszwwe'; ndc.loadedRevision = { number: 12, latest: true };
      const savedDoc = global.document; const savedSummary = NexusExt.UI.showRunSummary;
      global.document = { location: {} };
      let options = null;
      NexusExt.UI.showRunSummary = (_, given) => { options = given; };
      const opened = (run) => {
        options = null; document.location.href = '';
        ndc.showRunSummary(run);
        options.onAddCollection?.();
        return document.location.href;
      };
      const sentMods = [vortexMod(1, 'A.7z', 1)];
      assert.equal(opened({ sentMods, type: 'all' }), 'nxm://cyberpunk2077/collections/iszwwe/revisions/12');
      assert.equal(opened({ sentMods, collection: { name: 'C', revision: 13 } }), 'nxm://cyberpunk2077/collections/iszwwe/revisions/13', 'an update adds its target revision');
      assert.equal(opened({ sentMods: [], skipped: [{ name: 'A.7z', reason: 'x' }], type: 'all' }), '', 'nothing sent: nothing to install');
      ndc.external = true;
      assert.equal(opened({ sentMods, type: 'all' }), '', 'a Wabbajack list is no collection of Nexus');
      global.document = savedDoc; NexusExt.UI.showRunSummary = savedSummary;
    }

    // CloudflareFallback, on by default: a browser run Nexus stopped for its check links the page for it in
    // the dialog and opens it by itself, a mod page without its file id; with the setting off it only says so.
    for (const fallback of [true, false]) {
      const harness = createHarness('browser');
      const { ndc } = harness;
      delete ndc.downloadBrowserQueue;
      NXTK.createQueueEta = shared.NXTK.createQueueEta; NXTK.formatBytes = shared.NXTK.formatBytes; NXTK.MAX_TRACKED_SKIPS = shared.NXTK.MAX_TRACKED_SKIPS;
      ndc.ui.setProgress = () => {}; ndc.ui.setTimeLeft = () => {}; ndc.ui.setDownloadStatus = () => {}; ndc.ui.endDownload = () => {};
      const logged = [];
      ndc.ui.logText = (text) => logged.push(text);
      ndc.cloudflareFallback = fallback;
      let listener = null;
      const savedChrome = global.chrome; const savedDoc = global.document;
      const savedShowError = NexusExt.UI.showError; const savedSummary = NexusExt.UI.showRunSummary;
      global.document = { addEventListener: () => {}, removeEventListener: () => {}, visibilityState: 'visible' };
      global.chrome = { runtime: { onMessage: { addListener: (fn) => { listener = fn; }, removeListener: () => {} } } };
      const commands = [];
      NexusExt.Storage.sendDownloadCommand = async (command, payload) => {
        commands.push([command, payload]);
        if (command === 'NDC_QUEUE_START') return { ok: true, value: { jobId: 'job-cf' } };
        if (command === 'OPEN_CHECK_PAGE') return { ok: true, value: { opened: true, tabId: 5 } };
        return { ok: true, value: { status: 'running', index: 0 } };
      };
      const dialogs = [];
      NexusExt.UI.showError = (error, options) => dialogs.push([error.code, options]);
      NexusExt.UI.showRunSummary = () => {};
      const run = ndc.downloadBrowserQueue([vortexMod(1, 'A.7z', 1)], 'all', {});
      for (let i = 0; i < 50 && !(listener && ndc.backgroundJobId); i += 1) await new Promise((r) => setTimeout(r, 10));
      listener({ jobId: 'job-cf', type: 'NXT_NDC_DONE', outcome: 'cloudflare', skipped: [],
        checkPageUrl: 'https://www.nexusmods.com/skyrimspecialedition/mods/266' });
      await run;
      await new Promise((r) => setTimeout(r, 10));
      global.chrome = savedChrome; global.document = savedDoc;
      NexusExt.UI.showError = savedShowError; NexusExt.UI.showRunSummary = savedSummary;
      assert.equal(dialogs.length, 1, 'the stop is explained once');
      assert.equal(dialogs[0][0], 'cloudflare');
      assert.equal(dialogs[0][1].filePageUrl, 'https://www.nexusmods.com/skyrimspecialedition/mods/266', 'with the page to open for the check');
      const opened = commands.filter(([command]) => command === 'OPEN_CHECK_PAGE');
      if (fallback) {
        assert.deepEqual(opened.map(([, payload]) => payload.url), ['https://www.nexusmods.com/skyrimspecialedition/mods/266'], 'the page opens by itself');
        assert.ok(logged.some((text) => /new tab/.test(text)), 'and the log says where to go');
      } else {
        assert.deepEqual(opened, [], 'nothing opens with the setting off');
      }
    }

    // QA on 2026-11-01: Pause at 10/53, reload, Resume, Stop at 35/53: the card said 25 downloaded. A deck
    // that reattaches to the worker's job after a reload starts the card from what the job had done.
    {
      const { ndc } = createHarness('browser');
      delete ndc.downloadBrowserQueue;
      NXTK.createQueueEta = shared.NXTK.createQueueEta;
      NXTK.formatBytes = shared.NXTK.formatBytes;
      ndc.ui.setProgress = () => {}; ndc.ui.setTimeLeft = () => {}; ndc.ui.setDownloadStatus = () => {}; ndc.ui.endDownload = () => {};
      let listener = null;
      let card = null;
      const savedChrome = global.chrome; const savedDoc = global.document; const savedSummary = NexusExt.UI.showRunSummary;
      global.document = { addEventListener: () => {}, removeEventListener: () => {}, visibilityState: 'visible' };
      global.chrome = { runtime: { onMessage: { addListener: (fn) => { listener = fn; }, removeListener: () => {} } } };
      NexusExt.UI.showRunSummary = (summary) => { card = summary; };
      NexusExt.Storage.sendDownloadCommand = async (command) => (command === 'NDC_QUEUE_ATTACH'
        ? { ok: true, value: { jobId: 'job-reloaded', status: 'paused', index: 3, total: 5, type: 'all',
          sent: [{ name: 'One.7z', pageUrl: 'https://www.nexusmods.com/g/mods/1?tab=files&file_id=1' }, { name: 'Three.7z', pageUrl: '' }],
          failed: [{ name: 'Two.7z', pageUrl: '', code: 'file_not_found' }] } }
        : { ok: true, value: { status: 'running', index: 3 } });
      try {
        const attaching = ndc.resumeBackgroundRun();
        for (let i = 0; i < 50 && !listener; i += 1) await new Promise((r) => setTimeout(r, 10));
        assert.ok(listener, 'the reattached deck listens for the job');
        listener({ type: 'NXT_NDC_PROGRESS', jobId: 'job-reloaded', itemState: 'complete', itemName: 'Four.7z', index: 4, total: 5 });
        listener({ type: 'NXT_NDC_DONE', jobId: 'job-reloaded', outcome: 'stopped' });
        await attaching;
      } finally {
        global.chrome = savedChrome; global.document = savedDoc; NexusExt.UI.showRunSummary = savedSummary;
      }
      assert.deepEqual(card?.sent.map((entry) => entry.name), ['One.7z', 'Three.7z', 'Four.7z'], 'before and after the reload');
      assert.deepEqual(card.failed.map((entry) => [entry.name, entry.code]), [['Two.7z', 'file_not_found']]);
    }

    // A browser run's card says its files were downloaded, a Vortex run's that they were sent. A run of
    // the collection lists the collection's files that are not on Nexus, which no run downloads; a
    // picked selection (no run type) does not. The API's answer for collection 2d0gvh, 2026-11-01.
    {
      const { ndc } = createHarness('browser');
      NXTK.offNexusResources = shared.NXTK.offNexusResources;
      ndc.fetchMods = async () => ({
        revisionNumber: 6,
        modFiles: [],
        externalResources: [
          { id: 392191, name: 'Even Better Artisan Good Icons', resourceType: 'browse', resourceUrl: 'https://github.com/chsiao58/EvenBetterArtisanGoodIcons/releases' },
          { id: 760913, name: 'Translation bundle', resourceType: 'bundle', resourceUrl: null }
        ]
      });
      assert.equal(await ndc.init(), true);
      const cards = [];
      const savedSummary = NexusExt.UI.showRunSummary;
      NexusExt.UI.showRunSummary = (summary) => { cards.push(summary); };
      try {
        const runLog = () => ({ sent: [{ name: 'A.7z', pageUrl: '' }], failed: [], alreadyHad: [] });
        ndc.showBrowserRunSummary(runLog(), [], 'all');
        ndc.showBrowserRunSummary(runLog(), [], null);
        ndc.showRunSummary({ sentMods: [vortexMod(1, 'B.7z', 1)], type: 'mandatory' });
      } finally { NexusExt.UI.showRunSummary = savedSummary; }
      assert.deepEqual(cards.map((card) => [card.method, (card.offNexus || []).map((entry) => `${entry.kind} ${entry.name} ${entry.url}`)]), [
        ['browser', ['offsite Even Better Artisan Good Icons https://github.com/chsiao58/EvenBetterArtisanGoodIcons/releases', 'bundled Translation bundle ']],
        ['browser', []],
        ['vortex', ['offsite Even Better Artisan Good Icons https://github.com/chsiao58/EvenBetterArtisanGoodIcons/releases', 'bundled Translation bundle ']]
      ]);
    }

    // Archive names are labels, not file identities. A skipped history entry is absent from the
    // worker's numbering, and an adopted worker job may number its items in a different order.
    for (const { historyFirst, adopted } of [
      { historyFirst: false, adopted: false },
      { historyFirst: true, adopted: false },
      { historyFirst: false, adopted: true }
    ]) {
      const { ndc } = createHarness('browser');
      delete ndc.downloadBrowserQueue;
      NXTK.createQueueEta = shared.NXTK.createQueueEta;
      NXTK.formatBytes = shared.NXTK.formatBytes;
      const entries = [vortexMod(101, 'Shared.7z', 1), vortexMod(102, 'Shared.7z', 2)];
      if (historyFirst) entries.unshift(vortexMod(100, 'Already.7z', 3));
      const history = historyFirst ? { game: { collection: { all: [100] } } } : {};
      let listener;
      let card;
      let retried;
      const savedChrome = global.chrome;
      const savedDoc = global.document;
      global.document = { addEventListener: () => {}, removeEventListener: () => {}, hidden: false };
      global.chrome = { runtime: { onMessage: { addListener: (fn) => { listener = fn; }, removeListener: () => {} } } };
      ndc.ui.setProgress = () => {};
      ndc.ui.setTimeLeft = () => {};
      ndc.ui.setDownloadStatus = () => {};
      ndc.ui.incrementProgress = () => {};
      NexusExt.Storage.sendDownloadCommand = async () => ({ ok: true, value: { jobId: 'duplicate-name-job', adopted, index: 0, total: 2, status: 'running' } });
      NexusExt.UI.showRunSummary = (summary, options) => { card = { summary, options }; };
      try {
        const run = ndc.downloadBrowserQueue(entries, 'all', history);
        for (let i = 0; i < 50 && !ndc.backgroundJobId; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
        assert.ok(listener && ndc.backgroundJobId);
        listener({ type: 'NXT_NDC_PROGRESS', jobId: ndc.backgroundJobId, itemState: 'complete', itemName: 'Shared.7z', index: 1 });
        listener({ type: 'NXT_NDC_PROGRESS', jobId: ndc.backgroundJobId, itemState: 'failed', itemName: 'Shared.7z', error: 'download_not_started', index: 2 });
        listener({ type: 'NXT_NDC_DONE', jobId: ndc.backgroundJobId, outcome: 'partial' });
        await run;
        const first = entries.find((mod) => mod.fileId === 101);
        const second = entries.find((mod) => mod.fileId === 102);
        if (adopted) {
          assert.equal(card.summary.sent[0].pageUrl, '', 'an adopted queue with ambiguous labels cannot fabricate the completed file page');
          assert.equal(card.summary.failed[0].mod, null, 'an adopted queue with ambiguous labels cannot fabricate a retry target');
          assert.equal(card.options.onRetryFailed, null, 'the wrong file is never offered as a retry');
        } else {
          assert.equal(card.summary.sent[0].pageUrl, first.file.url);
          assert.equal(card.summary.failed[0].pageUrl, second.file.url, 'the second identically named archive retains its own file page');
          assert.equal(card.summary.failed[0].mod.fileId, 102, 'the failed archive is identified by queue position, with history skips excluded');
          ndc.downloadMods = async (mods) => { retried = mods.map((mod) => mod.fileId); };
          await card.options.onRetryFailed();
          assert.deepEqual(retried, [102], 'Retry failed starts only the actual failed file');
        }
      } finally {
        global.chrome = savedChrome;
        global.document = savedDoc;
      }
    }

    const stale = await typedRun({ links: [link(past), link(future)], mods: [vortexMod(1, 'A.7z', 1)] });
    assert.deepEqual(stale.handed, [['A.7z', link(future)]], 'an expired link is fetched again, never sent');
    assert.ok(stale.logs.some((l) => /Link expired, fetching a new one/.test(l)));

    // The real hand-off: refuses an expired link, and names the account once per run.
    const real = createHarness('vortex').ndc;
    const realLogs = [];
    real.ui.log = (html, level) => realLogs.push([html, level]);
    real.ui.logText = (text, level) => realLogs.push([text, level]);
    const mod = vortexMod(9, 'Real.7z', 5);
    const savedDocument = global.document;
    global.document = { location: {}, querySelector: (sel) => (/data-user-id/.test(sel) ? { getAttribute: (n) => (n === 'data-user-id' ? '42' : null) } : null) };
    assert.equal(real.handOffDownload(mod, link(past), '[1]'), false, 'an expired link is not sent');
    assert.ok(realLogs.some(([l]) => /Link expired before it could be sent/.test(l)));
    assert.equal(real.handOffDownload(mod, link(future), '[1]'), true);
    assert.ok(realLogs.some(([l, level]) => /Vortex must be signed into the same account/.test(l) && level === 'info'));
    assert.equal(document.location.href, link(future));
    real.vortexAccountNoted = null;
    assert.equal(real.handOffDownload(mod, link(future, '7'), '[2]'), true);
    assert.ok(realLogs.some(([l, level]) => /signed for Nexus account #7, but this page is signed in as #42/.test(l) && level === 'error'),
      'a link for another account warns');
    const before = realLogs.length;
    real.handOffDownload(mod, link(future, '7'), '[3]');
    assert.equal(realLogs.filter(([l]) => /account #/.test(l)).length, realLogs.slice(0, before).filter(([l]) => /account #/.test(l)).length,
      'the account is named once per run');
    assert.equal(NexusExt.NDC_HELPERS.pageNexusUserId({ querySelector: (sel) => (/users/.test(sel) ? { getAttribute: () => '/users/123' } : null) }), '123');
    assert.equal(NexusExt.NDC_HELPERS.pageNexusUserId({ querySelector: () => null }), null);
    global.document = savedDocument;
  }

  console.log('Vortex preflight behavior OK');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
