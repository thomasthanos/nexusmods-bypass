import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// 3.1.0 "friendlier" helpers: presets, error actions, Vortex-open memory, run summary, history view.
const store = {};
const chrome = {
  runtime: { lastError: null },
  storage: { local: {
    get: (key, cb) => cb({ [key]: store[key] }),
    set: (obj, cb) => { Object.assign(store, JSON.parse(JSON.stringify(obj))); cb?.(); }
  } }
};
const ctx = vm.createContext({ console, URL, URLSearchParams, Intl, setTimeout, clearTimeout, setInterval, clearInterval, chrome });
vm.runInContext(fs.readFileSync('src/lib/shared.js', 'utf8'), ctx, { filename: 'src/lib/shared.js' });
const S = ctx.NXTK;
const plain = (value) => JSON.parse(JSON.stringify(value));

(async () => {
  // Item 2: presets.
  assert.equal(S.matchingPreset(S.DEFAULTS), 'vortex', 'defaults are the Vortex preset');
  const browser = S.applyPreset({ ...S.DEFAULTS, DownloadFolder: 'Mods' }, 'browser');
  assert.equal(browser.NDC_downloadMethod, 1);
  assert.equal(browser.AutoCloseTab, false);
  assert.equal(browser.DownloadFolder, 'Mods', 'a preset keeps settings it does not name');
  assert.equal(S.matchingPreset(browser), 'browser');
  assert.equal(S.matchingPreset(S.applyPreset(S.DEFAULTS, 'minimal')), 'minimal');
  assert.equal(S.matchingPreset({ ...browser, AutoCloseTab: true }), null, 'a mix is "Custom"');
  assert.deepEqual(plain(S.applyPreset({ a: 1 }, 'nope')), { a: 1 }, 'an unknown preset changes nothing');
  for (const preset of Object.values(S.SETTING_PRESETS)) {
    for (const key of Object.keys(preset)) {
      assert.ok(key in S.DEFAULTS, `${key} is a real setting`);
      assert.ok(!/pause|speed|throttle|Delay|Timeout/i.test(key), `presets never touch pacing (${key})`);
    }
  }
  for (const key of S.ADVANCED_SETTING_KEYS) assert.ok(key in S.DEFAULTS, `${key} is a real setting`);

  // Item 3: error actions.
  assert.deepEqual([...S.errorActionsFor({ code: 'requires_login' }, { canRetry: true })], ['signIn']);
  assert.deepEqual([...S.errorActionsFor({ code: 'rate_limited', retryAfterSeconds: 90 }, { canRetry: true, method: 'vortex', canSwitchToBrowser: true })], ['retryIn'],
    'a rate limit waits and never offers a switch');
  assert.deepEqual([...S.errorActionsFor({ code: 'no_nmm_link' }, { canRetry: true, filePageUrl: 'https://www.nexusmods.com/x', method: 'vortex', canSwitchToBrowser: true })],
    ['retry', 'openFilePage', 'switchToBrowser']);
  assert.deepEqual([...S.errorActionsFor({ code: 'no_nmm_link' }, { method: 'browser', canSwitchToBrowser: true })], [], 'already on browser downloads');
  assert.equal(S.formatCountdown(65), '1:05');
  assert.equal(S.formatCountdown(0.2), '0:01');
  assert.equal(S.formatCountdown(-3), '0:00');

  // Items 6 and 7: the Vortex-open memory.
  let st = S.vortexOpenNext(null);
  assert.equal(S.shouldAskVortexOpened(st), true, 'asks until Vortex is confirmed');
  st = S.vortexOpenNext(st, 'answeredYes');
  assert.equal(S.shouldAskVortexOpened(st), false, 'a yes is remembered');
  st = S.vortexOpenNext(st, 'notDetected');
  assert.equal(S.shouldAskVortexOpened(st), true, 'asks again after a failure');
  assert.equal(S.shouldOfferBrowserSwitch(st), false);
  st = S.vortexOpenNext(st, 'answeredNo');
  assert.equal(S.shouldOfferBrowserSwitch(st), true, 'two failures in a row offer browser downloads');
  st = S.vortexOpenNext(st, 'opened');
  assert.deepEqual(plain(st), { confirmed: true, failStreak: 0 }, 'a success resets the streak');
  st = S.vortexOpenNext(S.vortexOpenNext(st, 'noPrompt'), 'notDetected');
  assert.deepEqual(plain(st), { confirmed: false, failStreak: 1, noPrompt: true }, 'a browser that opens links without asking is remembered, whatever Vortex does');
  assert.deepEqual(plain(S.vortexOpenNext(st, 'prompt')), { confirmed: false, failStreak: 1 }, 'until it asks again');
  assert.equal(S.shouldOfferBrowserSwitch(await S.recordVortexOpenEvent('notDetected')), false);
  assert.equal(S.shouldOfferBrowserSwitch(await S.recordVortexOpenEvent('notDetected')), true, 'the streak is stored per profile');
  assert.equal((await S.readVortexOpenState()).failStreak, 2);
  assert.equal(S.VORTEX_TEST_LINK, 'nxm://premium');
  assert.equal(S.vortexCollectionLink('skyrimspecialedition', '8kpnml', 7), 'nxm://skyrimspecialedition/collections/8kpnml/revisions/7');
  assert.equal(S.vortexCollectionLink('skyrimspecialedition', '8kpnml', null), 'nxm://skyrimspecialedition/collections/8kpnml/revisions/latest', 'no revision known: the latest');
  for (const [game, slug] of [['', 'abc'], ['skyrim', ''], ['sky/rim', 'abc'], ['skyrim', 'a/b'], ['skyrim', 'a?b=1'], [null, undefined]]) {
    assert.equal(S.vortexCollectionLink(game, slug, 1), '', `no link from ${game} ${slug}`);
  }
  assert.match(S.VORTEX_INSTALL_GUIDE_URL, /^https:\/\/www\.nexusmods\.com\//);

  // A Chrome prompt left open longer than 8 s and then cancelled is still "not opened".
  assert.equal(S.PROTOCOL_BLUR_OPENED_MS, 20000);
  {
    const listeners = {}; let focused = false;
    const win = { addEventListener: (t, f) => { listeners[t] = f; }, removeEventListener() {} };
    const doc = { visibilityState: 'visible', hasFocus: () => focused, addEventListener() {}, removeEventListener() {} };
    const watch = S.waitForProtocolHandoff({ win, doc, timeoutMs: 50, maxMs: 300, pollMs: 10 });
    setTimeout(() => { focused = true; }, 200); // "10 s" of an open dialog at this scale, still under maxMs
    assert.equal(await watch, false, 'long-open dialog then cancel is not opened');
  }

  // The browser's own question about a nxm link (createNxmPromptGate). What each run sees of the page and its window:
  // shown, focus (the page has it), front (its window has it).
  {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const target = (own = {}) => {
      const on = new Map();
      return Object.assign(own, {
        addEventListener: (type, fn) => on.set(type, [...(on.get(type) || []), fn]),
        removeEventListener: (type, fn) => on.set(type, (on.get(type) || []).filter((other) => other !== fn)),
        fire: (type, isTrusted = true) => (on.get(type) || []).forEach((fn) => fn({ type, isTrusted })),
        listening: () => [...on.values()].flat().length
      });
    };
    const open = async (seen, { noPrompt = false } = {}) => {
      const win = target();
      const doc = target({ get visibilityState() { return seen.shown === false ? 'hidden' : 'visible'; }, hasFocus: () => seen.focus === true });
      const asked = []; const events = [];
      const gate = S.createNxmPromptGate({ win, doc, windowFocused: async () => seen.front, readMemory: async () => ({ noPrompt }), record: async (event) => { events.push(event); }, promptMs: 40, lateMs: 80, pollMs: 5 });
      gate.sent();
      const run = { win, doc, asked, events, over: 0, done: null, stopped: false };
      run.settled = gate.settled({ isStopped: () => run.stopped, onWait: (why) => { asked.push(why); return () => { run.over += 1; }; } }).then((value) => { run.done = value; });
      return run;
    };
    const page = { focus: true, front: true };

    const quiet = await open({ ...page });
    await wait(60);
    assert.equal(quiet.done, null, 'a browser not known yet is watched until a slow computer would have asked too');
    await quiet.settled;
    assert.deepEqual([quiet.done, quiet.asked, quiet.events], [true, [], ['noPrompt']], 'no question: nothing waits, and that is remembered');
    const known = await open({ ...page }, { noPrompt: true });
    await wait(65);
    assert.deepEqual([known.done, known.events], [true, []], 'a known browser is only looked at for the usual time');

    const seen = { focus: false, front: true };
    const asks = await open(Object.assign(seen, page));
    seen.focus = false;
    await wait(60);
    assert.deepEqual([asks.done, asks.asked, asks.events], [null, ['asking'], []], 'the page loses the focus, its window keeps it: the browser asks');
    seen.front = false; await wait(30); seen.front = true; await wait(30);
    asks.win.fire('focus'); // the event alone, with the focus still on the question
    asks.win.fire('pointermove', false);
    assert.equal(asks.done, null, 'going to another program and back answers nothing, nor does an event a script made');
    seen.focus = true; asks.win.fire('focus'); seen.focus = false; // for a moment only: Vortex comes to the front
    await asks.settled;
    assert.deepEqual([asks.done, asks.over, asks.win.listening(), asks.doc.listening()], [true, 1, 0, 0], 'the focus is back, however briefly: answered');

    const again = { ...page };
    const cleared = await open(again, { noPrompt: true });
    again.focus = false;
    await wait(30);
    assert.deepEqual([cleared.asked, cleared.events], [['asking'], ['prompt']], 'a browser that asks again is no longer taken for one that does not');
    cleared.stopped = true;
    await cleared.settled;
    assert.deepEqual([cleared.done, cleared.over], [false, 1], 'Stop ends the wait');

    const vortex = { ...page };
    const front = await open(vortex);
    await wait(12);
    Object.assign(vortex, { focus: false, front: false });
    await front.settled;
    assert.deepEqual([front.asked, front.events], [[], ['noPrompt']], 'Vortex coming to the front is no question');
    const unclear = { ...page };
    const both = await open(unclear);
    unclear.focus = false;
    let looks = 0;
    Object.defineProperty(unclear, 'front', { get: () => (looks += 1) < 2 });
    await wait(40);
    assert.deepEqual([both.asked, both.events], [['unseen'], []], 'a question may have come up just before another program took the front: wait, and learn nothing');
    both.win.fire('pointermove');
    await both.settled;
    assert.equal(both.done, true, 'the mouse reaches the page, so no question is open');

    // A tab opened in the background (middle click): nobody saw whether the browser asks.
    for (const [question, learned] of [[false, ['noPrompt']], [true, []]]) {
      const tab = { shown: false, focus: false, front: true };
      const background = await open(tab);
      await wait(30);
      assert.deepEqual([background.done, background.asked], [null, ['unseen']]);
      tab.shown = true; background.doc.fire('visibilitychange');
      if (question) await wait(350);
      assert.equal(background.done, null);
      tab.focus = true; background.win.fire('focus');
      await background.settled;
      assert.deepEqual([background.done, background.events], [true, learned], question ? 'its question was answered first' : 'the page has the focus as soon as it is shown: the browser did not ask');
    }
    const hidden = await open({ shown: false, focus: false, front: true }, { noPrompt: true });
    await hidden.settled;
    assert.deepEqual([hidden.done, hidden.asked], [true, []], 'where the browser does not ask, a background tab waits for nobody');
    const noWindow = { ...page };
    const unknown = await open(noWindow);
    Object.assign(noWindow, { focus: false, front: null });
    await unknown.settled;
    assert.deepEqual([unknown.done, unknown.asked, unknown.events], [true, [], []], 'without word on the window it goes on, as before');

    // opened(): Vortex takes the front after the answer, and only the look from there on sees it.
    const answers = [];
    const vortexSeen = { ...page };
    const win = target(); const doc = target({ visibilityState: 'visible', hasFocus: () => vortexSeen.focus });
    const gate = S.createNxmPromptGate({ win, doc, windowFocused: async () => vortexSeen.front, readMemory: async () => null, record: async () => {}, promptMs: 20, lateMs: 40, pollMs: 4 });
    gate.sent();
    const opened = gate.opened(async () => { answers.push(vortexSeen.focus); return answers.length === 2; });
    assert.deepEqual(answers, [true], 'the first look starts at once: Vortex may cover the page right away');
    vortexSeen.focus = false;
    await wait(30);
    vortexSeen.focus = true; win.fire('focus');
    assert.equal(await opened, true);
    assert.equal(answers.length, 2, 'it looks again from the answer on');
  }

  // Item 4: summary text.
  const text = S.formatRunSummaryText({
    sent: [{ name: 'A' }],
    skipped: [{ name: 'B', reason: 'already downloaded' }],
    failed: [{ name: 'C', code: 'no_nmm_link', pageUrl: 'https://www.nexusmods.com/g/mods/1?tab=files' }],
    account: '42'
  });
  assert.match(text, /Sent \(1\)\n- A/);
  assert.match(text, /- B \(already downloaded\)/);
  assert.match(text, /- C \(no_nmm_link\) https:\/\/www\.nexusmods\.com/);
  assert.match(S.formatRunSummaryText({ failed: [{ name: 'C', code: 'timeout', reason: 'Nexus Mods took too long to answer.' }] }),
    /- C \(Nexus Mods took too long to answer\. \[timeout\]\)$/, 'in words, with the code for whoever is asked for help');
  assert.match(text, /Nexus account: #42$/);
  assert.equal(S.formatRunSummaryText({}), '');
  // A browser run downloaded its files: "Sent" is what a Vortex run did with them.
  assert.match(S.formatRunSummaryText({ method: 'browser', sent: [{ name: 'A' }] }), /^Downloaded \(1\)\n- A$/);
  assert.match(S.formatRunSummaryText({ method: 'vortex', sent: [{ name: 'A' }] }), /^Sent \(1\)\n- A$/);

  // A collection's files that are not on Nexus, as the API gave them on 2026-11-01 (Stardew Valley
  // collections 2d0gvh and igivdc): an off-site page to download from, and an asset bundled in the
  // collection itself. Neither is a Nexus file, so a run never downloads them.
  const offNexus = S.offNexusResources([
    { id: 392190, name: 'Mod Update Menu', resourceType: 'browse', resourceUrl: 'https://forums.stardewvalley.net/threads/unofficial-mod-updates.2096/page-160#post-123104' },
    { id: 760913, name: 'Stardew Valley VERY Expanded Translation Collection', resourceType: 'bundle', resourceUrl: null },
    { id: 1, name: 'Not a web page', resourceType: 'browse', resourceUrl: 'javascript:alert(1)' },
    { id: 2, name: '', resourceType: 'browse', resourceUrl: 'https://example.com/' },
    null
  ]);
  assert.deepEqual(offNexus.map((entry) => ({ ...entry })), [
    { name: 'Mod Update Menu', kind: 'offsite', url: 'https://forums.stardewvalley.net/threads/unofficial-mod-updates.2096/page-160#post-123104' },
    { name: 'Stardew Valley VERY Expanded Translation Collection', kind: 'bundled', url: '' },
    { name: 'Not a web page', kind: 'offsite', url: '' }
  ], 'named entries only, and a link only to a web page');
  assert.deepEqual([...S.offNexusResources(undefined)], []);
  const withOffNexus = S.formatRunSummaryText({ method: 'browser', sent: [{ name: 'A' }], offNexus });
  assert.match(withOffNexus, /Not on Nexus \(3\)\n- Mod Update Menu \(download it from its own site\) https:\/\/forums\.stardewvalley\.net\/\S+\n- Stardew Valley VERY Expanded Translation Collection \(inside the collection itself: Vortex adds it when it installs the collection\)\n- Not a web page \(download it from its own site\)$/);

  // Item 5: history view numbers.
  const stats = S.summarizeCollectionHistory({ all: [1, 2], vortexSent_all: [2, 3, 4] }, 'all', [1, 2, 3, 4, 5]);
  assert.equal(stats.downloaded, 2);
  assert.equal(stats.sent, 2, 'a downloaded file is not also counted as sent');
  assert.deepEqual([...stats.missing], [3, 4, 5]);
  assert.deepEqual([...stats.unsent], [5], 'sent files are left out of the skip-sent resend');
  assert.equal(S.summarizeCollectionHistory(null, 'all', [7]).missing.length, 1);
  {
    // A newer revision no longer contains every file from its previous download history. The
    // history view must describe this revision, without deleting the older revision's progress.
    const history = { all: ['old-A', 'old-C'], vortexSent_all: ['old-B'] };
    const saved = plain(history);
    assert.deepEqual(plain(S.summarizeCollectionHistory(history, 'all', ['current-D'])),
      { downloaded: 0, sent: 0, missing: ['current-D'], unsent: ['current-D'], total: 1 },
      'files from an older revision do not inflate current downloaded/sent counts');
    assert.deepEqual(history, saved, 'summarizing a revision preserves all stored history');
    assert.deepEqual(plain(S.summarizeCollectionHistory({
      all: ['1704:42', 'old-A'], vortexSent_all: ['1704:42', '1151:42', 'old-B']
    }, 'all', ['1151:42', '1704:43'])),
    { downloaded: 0, sent: 1, missing: ['1151:42', '1704:43'], unsent: ['1704:43'], total: 2 },
    'the same file number in another game is a different history identity');
    assert.deepEqual(plain(S.summarizeCollectionHistory({
      all: [1, '1704:42'], vortexSent_all: ['1']
    }, 'all', ['1', '1704:42'])),
    { downloaded: 1, sent: 1, missing: ['1'], unsent: [], total: 2 },
    'matching uses the same exact ID values as the download queue');
  }
  {
    const history = {
      all: [1, 1, 'old-downloaded'], mandatory: [1, 2], optional: ['1704:42', 8],
      vortexSent_all: [2, 3, 'old-sent'], vortexSent_mandatory: [3, 4], vortexSent_optional: ['1704:42', '1151:42', '7']
    };
    const saved = plain(history);
    const current = [1, 2, 3, 4, 5, '1704:42', '1151:42', 7];
    const includeSubsets = { includeSubsets: true };
    assert.deepEqual(plain(S.summarizeCollectionHistory(history, 'all', current, includeSubsets)), {
      downloaded: 3, sent: 3, missing: [3, 4, 5, '1151:42', 7], unsent: [5, 7], total: 8
    }, 'whole-collection history merges subset records and gives downloaded records precedence');
    assert.deepEqual(plain(S.summarizeCollectionHistory(history, 'all', current)), {
      downloaded: 1, sent: 2, missing: [2, 3, 4, 5, '1704:42', '1151:42', 7],
      unsent: [4, 5, '1704:42', '1151:42', 7], total: 8
    }, 'the existing all run still reads only its own history');
    assert.deepEqual(plain(S.summarizeCollectionHistory(history, 'mandatory', current, includeSubsets)),
      plain(S.summarizeCollectionHistory(history, 'mandatory', current)), 'subset runs keep their own history');
    assert.deepEqual(history, saved, 'whole-collection history leaves stored records intact');
  }

  {
    // After a run that got everything the lists are empty. Given which files each type has now, the view
    // counts that run; a revision with another number of files does not, and a run's start never asks for it.
    const last = { at: 1_790_000_000_000, type: 'all', method: 'browser', count: 3 };
    const idsByType = { all: [1, 2, 3], mandatory: [1, 2], optional: [3] };
    const view = (history, extra = {}) => plain(S.summarizeCollectionHistory(history, 'all', idsByType.all, { includeSubsets: true, idsByType, ...extra }));
    assert.deepEqual(view({ all: [], lastComplete: last }), { downloaded: 3, sent: 0, missing: [], unsent: [], total: 3, lastComplete: last });
    assert.deepEqual(view({ lastComplete: { ...last, method: 'vortex' } }),
      { downloaded: 0, sent: 3, missing: [1, 2, 3], unsent: [], total: 3, lastComplete: { ...last, method: 'vortex' } },
      'sent is still not downloaded');
    assert.deepEqual(view({ lastComplete: { ...last, type: 'mandatory', count: 2 } }).missing, [3], 'a run of the mandatory files covers those');
    assert.equal(view({ lastComplete: { ...last, count: 4 } }).downloaded, 0, 'another revision: nothing is claimed');
    assert.equal(view({ lastComplete: { ...last, count: 4 } }).lastComplete.count, 4, 'the run itself is still named');
    assert.equal(view({}).lastComplete, null);
    assert.equal(view({ lastComplete: { at: 'x', type: 'nope', count: -1 } }).lastComplete, null, 'a broken record is no record');
    assert.equal(S.summarizeCollectionHistory({ lastComplete: last }, 'all', idsByType.all).downloaded, 0, 'the next run asks for every file, as before');
  }

  // One reason for file after file pauses a run; another reason, or a file that went through, starts again.
  {
    let streak = null;
    for (const code of ['short_file (got 1 of 2)', 'short_file (got 3 of 4)', 'short_file']) streak = S.nextFailureStreak(streak, code);
    assert.deepEqual(plain(streak), { code: 'short_file', count: 3 }, 'the detail after the code does not make it another reason');
    assert.deepEqual(plain(S.nextFailureStreak(streak, 'generate_failed')), { code: 'generate_failed', count: 1 });
    assert.equal(S.pausedReasonText(''), '');
  }

  // Item 8: no jargon left in English user-facing strings.
  const en = JSON.parse(fs.readFileSync('src/_locales/en/messages.json', 'utf8'));
  for (const [key, entry] of Object.entries(en)) {
    assert.ok(!/\bhand-?off\b|\bNMM\b|\bfallback\b/i.test(entry.message), `${key} still says "${entry.message}"`);
  }

  // The debug log: hand-off lines go out at once, not in the 2 s batch a closing tab would drop.
  const src = fs.readFileSync('src/lib/shared.js', 'utf8');
  assert.match(src, /DEBUG_FLUSH_NOW_PATTERN = \/\^Vortex hand-off\//);
  assert.match(src, /addEventListener\?\.\('pagehide', flushDebugLog\)/);
  const nnw = fs.readFileSync('src/content/nnw.js', 'utf8');
  assert.match(nnw, /no sign Vortex opened[\s\S]{0,200}cancelScheduledTabClose\(\)/, 'a failed hand-off keeps the tab and its hint');

  // Stress: a 2000-item queue: ETA, ordering, summary text and history numbers stay fast.
  {
    const n = 2000;
    const sizes = Array.from({ length: n }, (_, i) => ((i * 7919) % 500000) + 1);
    let clock = 0;
    const t0 = Date.now();
    const eta = S.createQueueEta(sizes, { now: () => clock });
    for (let i = 0; i < n; i += 1) {
      eta.itemStarted(); clock += 1500; eta.itemCompleted(i); clock += 2000;
      if (i % 50 === 0 && typeof eta.remainingSeconds === 'function') eta.remainingSeconds(i + 1);
    }
    const queue = Array.from({ length: n }, (_, i) => ({ fileId: i, file: { size: sizes[i], name: `Mod ${i}` } }));
    if (typeof S.orderQueueBySize === 'function') assert.equal(S.orderQueueBySize(queue, (m) => m.file.size).length, n);
    const summary = {
      sent: queue.slice(0, 1000).map((m) => ({ name: m.file.name })),
      skipped: queue.slice(1000, 1500).map((m) => ({ name: m.file.name, reason: 'already downloaded' })),
      failed: queue.slice(1500).map((m) => ({ name: m.file.name, code: 'no_nmm_link', pageUrl: `https://www.nexusmods.com/g/mods/${m.fileId}?tab=files` })),
      account: '1'
    };
    const text = S.formatRunSummaryText(summary);
    assert.equal(text.split('\n').filter((l) => l.startsWith('- ')).length, n);
    const ids = queue.map((m) => m.fileId);
    const stats = S.summarizeCollectionHistory({ all: ids.slice(0, 1200), vortexSent_all: ids.slice(800) }, 'all', ids);
    assert.equal(stats.missing.length, 800);
    assert.equal(stats.sent, 800);
    const elapsed = Date.now() - t0;
    assert.ok(elapsed < 1500, `2000-item ETA/summary work took ${elapsed} ms`);
    assert.equal(S.formatEta(3600 * 30).length > 0, true, 'a 30-hour ETA still formats');
  }

  console.log('UX-friendly helpers OK');
})().catch((error) => { console.error(error); process.exit(1); });
