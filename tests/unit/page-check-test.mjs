import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// The page check reads only what it is handed, so a page is a few answers to querySelector.
const store = {};
const session = {};
const recorded = [];
const warned = [];
const context = vm.createContext({
  console, URL, URLSearchParams, JSON, Date, Math, Promise, setTimeout, clearTimeout,
  location: { origin: 'https://www.nexusmods.com', pathname: '/', search: '', href: 'https://www.nexusmods.com/' },
  sessionStorage: {
    getItem: (key) => (key in session ? session[key] : null),
    setItem: (key, value) => { session[key] = String(value); }
  },
  chrome: {
    runtime: { lastError: null },
    storage: {
      local: {
        get: (key, cb) => cb({ [key]: store[key] }),
        set: (items, cb) => { Object.assign(store, structuredClone(items)); cb && cb(); }
      }
    }
  },
  NXTK: { recordError: (error) => recorded.push(error) }
});
context.window = context;
context.globalThis = context;
context.window.NexusExt = { NNW: { Logger: { warn: (text) => warned.push(text), info: () => {} } } };
vm.runInContext(fs.readFileSync('src/lib/response-classifier.js', 'utf8'), context, { filename: 'src/lib/response-classifier.js' });
vm.runInContext(fs.readFileSync('src/content/page-check.js', 'utf8'), context, { filename: 'src/content/page-check.js' });
const PageCheck = context.window.NexusExt.PageCheck;

function fakeDoc({ present = [], ids = {}, title = '', scripts = [] } = {}) {
  const has = (selector) => selector.split(',').map((part) => part.trim()).some((part) => present.includes(part));
  return {
    title,
    querySelector: (selector) => (has(selector) ? {} : null),
    querySelectorAll: (selector) => (selector === 'script[src]' ? scripts.map((src) => ({ src })) : []),
    getElementById: (id) => (id in ids ? ids[id] : null)
  };
}
const at = (path, search = '') => ({
  origin: 'https://www.nexusmods.com', pathname: path, search, href: `https://www.nexusmods.com${path}${search}`
});
const signedIn = { isSignedIn: () => true, getDocumentLoginError: () => null };
const signedOut = { isSignedIn: () => false, getDocumentLoginError: () => ({ code: 'requires_login' }) };
const unreadable = { isSignedIn: () => false, getDocumentLoginError: () => null };
const nnwWith = (gameId, roots = null) => ({ getGameId: () => gameId, getSearchRoots: (doc) => roots || [doc] });
const isCollectionRoute = (path) => /\/collections\/[^/]+/.test(path);
const ids = (result) => Object.fromEntries(result.checks.map((entry) => [entry.id, entry.ok]));

async function scheduledShellTests() {
  function harness({ filePage = false, present = [] } = {}) {
    let now = 0;
    let timerId = 0;
    const timers = new Map();
    const errors = [];
    const shell = () => ({
      ...fakeDoc({ title: 'Nexus Mods', ids: filePage ? { section: {} } : {},
        present: ['quick-search', 'create-draft-mod-modal', 'upload-modal-button', ...(filePage ? ['h1'] : []), ...present] }),
      readyState: 'complete',
      body: { textContent: 'Nexus navigation and account controls. '.repeat(10),
        getElementsByTagName: () => ['QUICK-SEARCH', 'CREATE-DRAFT-MOD-MODAL', 'UPLOAD-MODAL-BUTTON'].map((tagName) => ({ tagName })) }
    });
    const isolated = vm.createContext({
      console, URL, URLSearchParams, Date, Math, Promise,
      location: at('/skyrimspecialedition/mods/987', filePage ? '?tab=files&file_id=99' : ''),
      document: shell(),
      setTimeout: (callback, delay) => { const id = ++timerId; timers.set(id, { callback, at: now + delay }); return id; },
      clearTimeout: (id) => timers.delete(id),
      sessionStorage: { getItem: () => '[]', setItem() {} },
      chrome: { runtime: {}, storage: { local: { get: (_key, callback) => callback({}), set: (_values, callback) => callback?.() } } },
      NXTK: { recordError: (error) => errors.push(error) },
      NexusExt: { Auth: unreadable, NNW: nnwWith('1704') }
    });
    isolated.window = isolated;
    vm.runInContext(fs.readFileSync('src/lib/response-classifier.js', 'utf8'), isolated);
    vm.runInContext(fs.readFileSync('src/content/page-check.js', 'utf8'), isolated);
    const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
    const advance = async (until) => {
      await flush();
      while (true) {
        const next = [...timers].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        now = next[1].at;
        timers.delete(next[0]);
        next[1].callback();
        await flush();
      }
      now = until;
    };
    return { isolated, errors, advance, checker: isolated.NexusExt.PageCheck };
  }

  // E-0wu48au: Firefox rendered Nexus's navigation/custom elements before the mod's own content.
  // A complete document and a quiet DOM do not prove hydration has finished.
  const late = harness();
  assert.equal(late.checker.pageShape(late.isolated.document),
    'shape: unknown app; main none; h1 none; footer none; components header only; e2e none; text some; mentions none; title nexus');
  late.checker.schedule();
  await late.advance(9000);
  assert.equal(late.errors.length, 0, 'a shell with no main or heading gets one bounded recovery check');
  late.isolated.document = fakeDoc({ ids: { section: {} }, title: 'A mod at Nexus Mods' });
  await late.advance(15000);
  assert.equal(late.errors.length, 0, 'late mod content is checked again before reporting a site change');
  assert.ok(late.checker.lastResult().checks.every((entry) => entry.ok));

  const persistent = harness();
  persistent.checker.schedule();
  await persistent.advance(15000);
  assert.equal(persistent.errors.length, 1, 'a permanently empty Nexus shell still reports the missing content');
  assert.match(persistent.errors[0].technicalMessage, /missing: page content region/);

  // Diagnostics #10 (Firefox, 4.1.7, 2026-12-19): a file's page with the header alone has neither the mod's
  // content nor a card. It gets the same extra wait, and what is still missing then is reported.
  const bareFile = (options) => {
    const h = harness({ filePage: true, ...options });
    h.isolated.document = harness().isolated.document;
    return h;
  };
  const lateFile = bareFile();
  lateFile.checker.schedule();
  await lateFile.advance(9000);
  assert.equal(lateFile.errors.length, 0, 'a file\'s page with only the header gets the extra check too');
  lateFile.isolated.document = fakeDoc({ ids: { section: {} }, title: 'A mod at Nexus Mods', present: ['mod-file-download[file-id="99"]'] });
  await lateFile.advance(15000);
  assert.equal(lateFile.errors.length, 0, 'and is not reported when the file is there by then');
  const emptyFile = bareFile();
  emptyFile.checker.schedule();
  await emptyFile.advance(15000);
  assert.equal(emptyFile.errors.length, 1);
  assert.match(emptyFile.errors[0].technicalMessage, /^missing: page content region; download control for this file \| shape: unknown app; .*components header only/);

  // Diagnostics #5 and #10 (Chrome, 4.1.7, 2026-12-20): a file's page with the mod but no card and no word
  // as to why. The mod's own list says when the file was removed, or is held by its virus scan.
  const listedFile = async (standing) => {
    const h = harness({ filePage: true });
    const asked = [];
    const notices = [];
    h.isolated.NexusExt.NNW = { ...nnwWith('1704'), fileStanding: async (file) => { asked.push(file.fileId); return standing; } };
    h.isolated.NexusExt.UI = { showNotice: (notice) => notices.push(notice) };
    h.isolated.NexusExt.Errors = { toLogMessage: ({ code }) => `why: ${code}` };
    h.checker.schedule();
    await h.advance(15000);
    return { ...h, asked, notices };
  };
  const removedFile = await listedFile({ code: 'file_not_found', listed: 'REMOVED, VERIFIED' });
  assert.deepEqual(removedFile.asked, ['99'], 'the list is asked once, for the file in the address');
  assert.equal(removedFile.errors.length, 0, 'a removed file is not a changed page');
  assert.deepEqual(removedFile.notices.map(({ id, title }) => [id, title]), [['nxtk-file-missing', 'This file is not available']],
    'the person is told the file is gone, not that Nexus changed the page');
  assert.match(removedFile.notices[0].detail, /it was removed or hidden/);
  assert.match(removedFile.checker.describe().join('\n'), /\nNexus lists this file as: REMOVED, VERIFIED\n/, 'a manual report has it too');
  const heldFile = await listedFile({ code: 'file_flagged', listed: 'MAIN, QUARANTINED' });
  assert.equal(heldFile.errors.length, 0, 'nor is a file its virus scan holds');
  assert.deepEqual(heldFile.notices.map(({ detail }) => detail), ['why: file_flagged'], 'and the notice says that');
  const offeredFile = await listedFile({ code: '', listed: 'MAIN, VERIFIED' });
  assert.equal(offeredFile.errors.length, 1, 'a file Nexus offers and shows no card for is still reported');
  assert.match(offeredFile.errors[0].technicalMessage, /^missing: download control for this file \| Nexus lists it as MAIN, VERIFIED \| shape: /);
  assert.equal(offeredFile.notices[0].title, 'Nexus Mods changed this page');
  const presentFile = harness({ filePage: true, present: ['mod-file-download[file-id="99"]'] });
  presentFile.isolated.NexusExt.NNW = { ...nnwWith('1704'), fileStanding: async () => assert.fail('a page that has its card asks nothing') };
  presentFile.checker.schedule();
  await presentFile.advance(15000);
  assert.equal(presentFile.errors.length, 0);

  const navigated = harness();
  navigated.checker.schedule();
  await navigated.advance(9000);
  navigated.isolated.location = at('/users/123');
  await navigated.advance(15000);
  assert.equal(navigated.errors.length, 0, 'an old route cannot report during its extra shell check');

  const changed = harness();
  changed.isolated.NexusExt.NNW = nnwWith('');
  changed.checker.schedule();
  await changed.advance(9000);
  assert.equal(changed.errors.length, 1, 'a page missing other required structure keeps the normal reporting deadline');

  // Diagnostics #8: a legacy file page had its section and heading, but only the navigation's
  // custom elements, with no download card yet. A late card must not become a site-change report.
  const lateCard = harness({ filePage: true });
  lateCard.checker.schedule();
  await lateCard.advance(9000);
  assert.equal(lateCard.errors.length, 0, 'an otherwise valid file page waits once for its download card');
  lateCard.isolated.document = fakeDoc({ ids: { section: {} }, title: 'A mod at Nexus Mods',
    present: ['mod-file-download[file-id="99"]'] });
  await lateCard.advance(15000);
  assert.equal(lateCard.errors.length, 0, 'a card rendered during the extra wait prevents a false site-change report');
  assert.ok(lateCard.checker.lastResult().checks.every((entry) => entry.ok));

  const absentCard = harness({ filePage: true });
  absentCard.checker.schedule();
  await absentCard.advance(15000);
  assert.equal(absentCard.errors.length, 1, 'a persistently missing file card still reports after one extra wait');
  assert.match(absentCard.errors[0].technicalMessage, /missing: download control for this file/);
  await absentCard.advance(21000);
  assert.equal(absentCard.errors.length, 1, 'the file-card recovery does not keep scheduling itself');

  const wrongCard = harness({ filePage: true, present: ['mod-file-download'] });
  wrongCard.checker.schedule();
  await wrongCard.advance(9000);
  assert.equal(wrongCard.errors.length, 1, 'a rendered card without the requested file keeps the normal deadline');

  const shadowCard = harness({ filePage: true });
  shadowCard.isolated.NexusExt.NNW = nnwWith('1704', [shadowCard.isolated.document,
    fakeDoc({ present: ['mod-file-download'] })]);
  shadowCard.checker.schedule();
  await shadowCard.advance(9000);
  assert.equal(shadowCard.errors.length, 1, 'a rendered card in a shadow root is not an unrendered card');

  const incompleteFile = harness({ filePage: true });
  incompleteFile.isolated.NexusExt.NNW = nnwWith('');
  incompleteFile.checker.schedule();
  await incompleteFile.advance(9000);
  assert.equal(incompleteFile.errors.length, 1, 'a file page missing other required structure gets no extra card wait');

  const modalFile = harness({ filePage: true, present: ['dialog[open]'] });
  modalFile.checker.schedule();
  await modalFile.advance(9000);
  assert.equal(modalFile.errors.length, 0, 'an existing modal variant still does not report a site change');
  assert.ok(modalFile.checker.lastResult(), 'a known variant is resolved at the normal deadline');

  const forbiddenFile = harness({ filePage: true });
  forbiddenFile.isolated.performance = { getEntriesByType: () => [{ name: forbiddenFile.isolated.location.href, responseStatus: 403 }] };
  forbiddenFile.checker.schedule();
  await forbiddenFile.advance(9000);
  assert.equal(forbiddenFile.errors.length, 0, 'a known failed response does not report a site change');
  assert.ok(forbiddenFile.checker.lastResult(), 'a failed response skips the extra wait');

  const navigatedFile = harness({ filePage: true });
  navigatedFile.checker.schedule();
  await navigatedFile.advance(9000);
  navigatedFile.isolated.location = at('/users/123');
  await navigatedFile.advance(15000);
  assert.equal(navigatedFile.errors.length, 0, 'navigation during the extra card wait cannot report the old page');
}

// Pages the extension does not act on are not checked at all.
assert.equal(PageCheck.runChecks({ doc: fakeDoc(), loc: at('/users/123'), auth: signedIn, nnw: nnwWith('1') }), null);

// A mod page with everything in place.
let result = PageCheck.runChecks({
  doc: fakeDoc({ ids: { section: {} } }), loc: at('/skyrimspecialedition/mods/266'), auth: signedIn, nnw: nnwWith('1704')
});
assert.equal(result.page, 'mod');
assert.deepEqual(ids(result), { 'sign-in': true, 'game-id': true, 'mod-section': true });

// The mod page loses the things the extension finds its way by.
result = PageCheck.runChecks({
  doc: fakeDoc(), loc: at('/skyrimspecialedition/mods/266'), auth: unreadable, nnw: nnwWith('')
});
assert.deepEqual(ids(result), { 'sign-in': true, 'game-id': false, 'mod-section': false },
  'missing content is a failure; missing account controls are inconclusive');
assert.match(result.checks[0].detail, /unknown/);

// A modern mod page can have usable content without the legacy wrapper or account controls.
result = PageCheck.runChecks({
  doc: fakeDoc({ present: ['mod-download-buttons'] }), loc: at('/skyrimspecialedition/mods/266'),
  auth: unreadable, nnw: nnwWith('1704')
});
assert.ok(result.checks.every((entry) => entry.ok), 'rendered mod components count as content');
const loading = PageCheck.runChecks({
  doc: { ...fakeDoc(), readyState: 'loading' }, loc: at('/skyrimspecialedition/mods/266'), auth: unreadable, nnw: nnwWith('')
});
assert.equal(loading.skipped, 'Nexus page still loading');
assert.equal(loading.checks.length, 0);

const jsonHost = { tagName: 'MOD-FILE-DOWNLOAD', fileId: '99' };
result = PageCheck.runChecks({
  doc: { ...fakeDoc({ ids: { section: {} } }), querySelectorAll: () => [jsonHost] },
  loc: at('/skyrimspecialedition/mods/266', '?tab=files&file_id=99'), auth: unreadable,
  nnw: { ...nnwWith('1704'), fileIdFromNode: (node) => node.fileId }
});
assert.ok(result.checks.every((entry) => entry.ok), 'JSON file data is a valid download control');

// A file page finds its download control, including one inside a shadow root.
const shadow = fakeDoc({ present: ['mod-file-download[file-id="99"]'] });
result = PageCheck.runChecks({
  doc: fakeDoc({ ids: { section: {} } }), loc: at('/skyrimspecialedition/mods/266', '?tab=files&file_id=99'),
  auth: signedIn, nnw: { getGameId: () => '1704', getSearchRoots: (doc) => [doc, shadow] }
});
assert.equal(result.page, 'mod-file');
assert.equal(ids(result)['download-control'], true, 'a control inside a shadow root counts');

result = PageCheck.runChecks({
  doc: fakeDoc({ ids: { section: {} } }), loc: at('/skyrimspecialedition/mods/266', '?tab=files&file_id=99'),
  auth: signedIn, nnw: nnwWith('1704')
});
const control = result.checks.find((entry) => entry.id === 'download-control');
assert.equal(control.ok, false, 'a file page without its control fails');
assert.match(control.detail, /mod-file-download\[file-id="99"\]/, 'and says what was looked for');

result = PageCheck.runChecks({
  doc: fakeDoc({ ids: { section: {} } }), loc: at('/skyrimspecialedition/mods/266', '?tab=files&file_id=99'),
  auth: signedOut, nnw: nnwWith('1704')
});
assert.equal(ids(result)['download-control'], undefined, 'nobody signed out gets a download control, so it is not checked');
assert.equal(ids(result)['sign-in'], true, 'a visible log-in control is a readable sign-in state');

// A removed mod shows a notice instead of the mod, which is not a broken page.
result = PageCheck.runChecks({
  doc: fakeDoc({ present: ['h3[id^="Notice"][id$="-title"]'] }), loc: at('/skyrimspecialedition/mods/266'),
  auth: signedIn, nnw: nnwWith('')
});
assert.equal(result.page, 'mod-notice');
assert.deepEqual(ids(result), { 'sign-in': true });

// The collection panel needs its spot on the page.
result = PageCheck.runChecks({
  doc: fakeDoc(), loc: at('/games/newvegas/collections/jscbqj/mods'), auth: signedIn,
  findCollectionHost: () => null, isCollectionRoute
});
assert.equal(result.page, 'collection');
assert.equal(ids(result)['deck-spot'], false, 'a collection page with nowhere to put the panel fails');
result = PageCheck.runChecks({
  doc: fakeDoc(), loc: at('/games/newvegas/collections/jscbqj'), auth: signedIn,
  findCollectionHost: () => ({ container: {}, legacy: null }), isCollectionRoute
});
assert.equal(ids(result)['deck-spot'], true);
result = PageCheck.runChecks({
  doc: fakeDoc(), loc: at('/games/newvegas/collections/jscbqj'), auth: signedIn,
  findCollectionHost: () => null, isCollectionRoute, collectionMountPending: () => true
});
assert.equal(result.skipped, 'Collection panel still loading', 'mount retries are not a site change');
result = PageCheck.runChecks({
  doc: fakeDoc(), loc: at('/games/newvegas/collections/jscbqj'), auth: signedIn,
  findCollectionHost: () => null, isCollectionRoute, collectionMountPending: () => false
});
assert.equal(ids(result)['deck-spot'], false, 'exhausted mount recovery still reports a genuine failure');
result = PageCheck.runChecks({
  doc: fakeDoc({ ids: { 'nxtk-control-deck': {} } }), loc: at('/games/newvegas/collections/jscbqj'), auth: signedIn,
  findCollectionHost: () => null, isCollectionRoute
});
assert.equal(ids(result)['deck-spot'], true, 'a mounted panel proves the mount worked');

// A Cloudflare check on screen is not the page at all.
result = PageCheck.runChecks({
  doc: fakeDoc({ title: 'Just a moment...' }), loc: at('/skyrimspecialedition/mods/266'), auth: unreadable, nnw: nnwWith('')
});
assert.equal(result.skipped, 'Cloudflare check on screen');
assert.equal(result.checks.length, 0);

// The Nexus build, from whichever form the page gives it in.
assert.equal(PageCheck.detectBuild(fakeDoc({ ids: { __NEXT_DATA__: { textContent: '{"buildId":"aB3_x9-k"}' } } })), 'aB3_x9-k');
assert.equal(PageCheck.detectBuild(fakeDoc({ scripts: ['https://www.nexusmods.com/_next/static/Zx81Q/_buildManifest.js'] })), 'Zx81Q');
const chunksA = PageCheck.detectBuild(fakeDoc({ scripts: ['/_next/static/chunks/main-1a2b.js', '/_next/static/chunks/app-9f.js'] }));
const chunksB = PageCheck.detectBuild(fakeDoc({ scripts: ['/_next/static/chunks/app-9f.js', '/_next/static/chunks/main-1a2b.js'] }));
assert.match(chunksA, /^chunks-[a-z0-9]+$/);
assert.equal(chunksA, chunksB, 'the chunk digest does not depend on script order');
assert.notEqual(chunksA, PageCheck.detectBuild(fakeDoc({ scripts: ['/_next/static/chunks/main-3c4d.js'] })),
  'and changes when Nexus deploys new chunks');
assert.equal(PageCheck.detectBuild(fakeDoc({ scripts: ['https://ads.example/x.js'] })), '', 'no build is invented');

(async () => {
  await scheduledShellTests();
  // A new build is remembered with the one before it, so a report can say when Nexus deployed.
  let record = await PageCheck.rememberBuild('build-1', 1000);
  assert.equal(record.id, 'build-1');
  assert.equal(record.previous, null);
  record = await PageCheck.rememberBuild('build-1', 2000);
  assert.equal(record.since, 1000, 'the same build keeps the day it was first seen');
  record = await PageCheck.rememberBuild('build-2', 3000);
  assert.equal(record.id, 'build-2');
  assert.equal(record.previous.id, 'build-1');
  assert.equal(record.previous.until, 3000);
  assert.equal((await PageCheck.rememberBuild('', 4000)).id, 'build-2', 'a page with no build forgets nothing');

  // A failing check goes to the console every time, but into the error log once per tab.
  const failing = PageCheck.runChecks({
    doc: fakeDoc({ ids: { section: {} } }), loc: at('/skyrimspecialedition/mods/266', '?tab=files&file_id=99'),
    auth: signedIn, nnw: nnwWith('1704')
  });
  PageCheck.reportFailures(failing, record);
  PageCheck.reportFailures(failing, record);
  assert.equal(warned.length, 2, 'the console names it each time');
  assert.equal(recorded.length, 1, 'the error log has it once');
  assert.equal(recorded[0].code, 'nexus_page_changed');
  assert.match(recorded[0].technicalMessage, /download control for this file/);
  assert.match(recorded[0].technicalMessage, /Nexus build: build-2/, 'with the build it happened on');
  const passing = PageCheck.runChecks({
    doc: fakeDoc({ ids: { section: {} } }), loc: at('/skyrimspecialedition/mods/266'), auth: signedIn, nnw: nnwWith('1704')
  });
  PageCheck.reportFailures(passing, record);
  assert.equal(recorded.length, 1, 'a page that passes logs nothing');

  // A modal open or the adult-content gate is a legitimate variant, not a site change.
  const before = recorded.length;
  const variantFailing = PageCheck.runChecks({
    doc: fakeDoc({ ids: { section: {} } }), loc: at('/skyrimspecialedition/mods/267', '?tab=files&file_id=98'),
    auth: signedIn, nnw: nnwWith('1704')
  });
  const withModal = { querySelector: (sel) => (sel.includes('download-modal') ? {} : null) };
  const withGate = { querySelector: (sel) => (sel === 'main' ? { innerText: 'This collection contains adult content. Show adult content?' } : null) };
  PageCheck.reportFailures(variantFailing, record, withModal);
  PageCheck.reportFailures(variantFailing, record, withGate);
  assert.equal(recorded.length, before, 'no nexus_page_changed with a modal open or behind the adult gate');
  assert.equal(PageCheck.pageVariant(withModal), 'modal open');
  assert.equal(PageCheck.pageVariant(withGate), 'adult content gate');
  assert.equal(PageCheck.pageVariant({ querySelector: () => null }), '');
  // A file page for a file that does not exist: a notice with the Files tab, not a site-change warning.
  const missingFile = { title: 'Object not found', location: { href: 'https://www.nexusmods.com/skyrimspecialedition/mods/267?tab=files&file_id=1' },
    querySelector: (sel) => (sel === 'main' ? { innerText: 'Object not found. The file you are looking for does not exist.' } : null) };
  assert.equal(PageCheck.pageVariant(missingFile), 'file not found');
  const notices = [];
  const savedUi = context.NexusExt.UI;
  context.NexusExt.UI = { ...(savedUi || {}), showNotice: (n) => notices.push(n) };
  PageCheck.reportFailures(variantFailing, record, missingFile);
  PageCheck.reportFailures(variantFailing, record, missingFile);
  context.NexusExt.UI = savedUi;
  assert.equal(recorded.length, before, 'a missing file is not a site change');
  assert.equal(notices.length, 1, 'the missing-file notice is shown once');
  assert.match(notices[0].actions[0].href, /\/mods\/267\?tab=files$/);

  // E-0wu48au: "missing: page content region" from Next.js-rendered mod pages (build chunks-…) said
  // nothing about what those pages had. The report now carries the page's structure, never its text.
  const element = (tagName, attrs = {}) => ({ tagName, getAttribute: (name) => attrs[name] ?? null });
  const nextPage = ({ text = 'Text on the page. '.repeat(20), title = 'Mod at Nexus Mods', nodes = [] } = {}) => {
    const body = { innerText: text, getElementsByTagName: () => nodes };
    return {
      title,
      body,
      getElementById: (id) => (id === '__next' ? {} : null),
      querySelector: (sel) => (sel === 'main' ? null : null),
      querySelectorAll: (sel) => {
        if (sel === 'script[src]') return [{ src: 'https://www.nexusmods.com/_next/static/chunks/app-1.js' }];
        if (sel === 'main') return [];
        if (sel === 'h1') return [element('H1')];
        if (sel === '[data-e2e-id]') return nodes.filter((node) => node.getAttribute('data-e2e-id'));
        return [];
      }
    };
  };
  const nodes = [element('DIV'), element('NEXUS-HEADER'), element('MOD-PAGE-HEADER'), element('NXTK-TOAST'),
    element('SECTION', { 'data-e2e-id': 'mod-tile' }), element('DIV', { 'data-e2e-id': 'Tab Files 2394' })];
  const shape = PageCheck.pageShape(nextPage({ nodes }));
  assert.equal(shape, 'shape: next app; main none; h1 one; footer none; components nexus-header, mod-page-header; e2e mod-tile; text some; title nexus');
  // The header's own elements, on every page, no longer take the places of the page's (diagnostics #10); the
  // download parts are named first, wherever they are.
  const crowded = nextPage({ nodes: ['QUICK-SEARCH', 'MOBILE-QUICK-SEARCH', 'FREE-TRIAL-BANNER', 'CREATE-DRAFT-MOD-MODAL', 'UPLOAD-MODAL-BUTTON',
    'MOD-TABS', 'MOD-STATS', 'NEW-DOWNLOAD-CARD', 'MOD-IMAGES', 'MOD-DOWNLOAD-MODAL', 'MOD-TAGS'].map((tag) => element(tag)) });
  assert.match(PageCheck.pageShape({ ...crowded, querySelector: (sel) => (sel === 'mod-download-modal' ? {} : null) }),
    /; components mod-download-modal, mod-tabs, mod-stats, new-download-card, mod-images; /);
  // A page with the header and nothing of the mod: which of a few fixed words it mentions, never its text.
  const bare = (text) => PageCheck.pageShape({ title: 'Nexus Mods', body: { innerText: text, getElementsByTagName: () => [element('QUICK-SEARCH')] },
    getElementById: () => null, querySelector: () => null, querySelectorAll: (sel) => (sel === 'footer' ? [element('FOOTER')] : []) });
  assert.equal(bare('Games Mods Hidden mod. The author of Secret Name has hidden this mod, or it was removed.'),
    'shape: unknown app; main none; h1 none; footer one; components header only; e2e none; text little; mentions hidden, removed; title nexus');
  assert.match(bare('Games Mods Collections Log in Register'), /; mentions none; /, 'the header\'s own Log in is not a message');
  assert.match(bare('You need to be logged in to view this mod.'), /; mentions sign in; /);
  const contentFailing = PageCheck.runChecks({ doc: fakeDoc(), loc: at('/skyrimspecialedition/mods/268'), auth: signedIn, nnw: nnwWith('1704') });
  const beforeShape = recorded.length;
  PageCheck.reportFailures(contentFailing, record, nextPage({ nodes }));
  assert.equal(recorded.length, beforeShape + 1);
  assert.match(recorded.at(-1).technicalMessage, /^missing: page content region \| shape: next app; main none; h1 one; footer none; components nexus-header, mod-page-header; e2e mod-tile; text some; title nexus \| Nexus build: build-2$/);
  assert.match(PageCheck.pageShape(nextPage({ text: '' })), /text none/);
  assert.match(PageCheck.pageShape(nextPage({ text: 'Application error: a client-side exception has occurred (see the browser console for more information).' })),
    /text little; next error text/, 'a crashed Next.js page says so, since an extension can cause that');
  assert.equal(PageCheck.pageVariant(nextPage({ text: '404 This page could not be found.', title: '404: This page could not be found.' })), 'page not found',
    'Next.js\'s own not-found page is not a site change');

  // E-0wu48au "unknown app; main none; h1 one; components none; title other": no Nexus app at all and a
  // title that is not Nexus's is Cloudflare's check or block page, or a bare 429/503 page, at a mod's
  // address. Reported as "Nexus page may have changed" from several builds; it is not a site change.
  const foreign = (title, text) => ({
    title,
    body: { innerText: text, getElementsByTagName: () => [element('H1')] },
    getElementById: () => null,
    querySelector: (sel) => (sel === 'main' ? null : null),
    querySelectorAll: (sel) => (sel === 'h1' ? [element('H1')] : [])
  });
  for (const [title, text] of [
    ['Just a moment...', 'www.nexusmods.com Verify you are human by completing the action below. www.nexusmods.com needs to review the security of your connection before proceeding.'],
    ['Attention Required! | Cloudflare', 'Sorry, you have been blocked. You are unable to access nexusmods.com.'],
    ['429 Too Many Requests', '429 Too Many Requests nginx']
  ]) {
    assert.equal(PageCheck.pageVariant(foreign(title, text)), 'not a Nexus page', `not a site change: ${title}`);
    const beforeForeign = recorded.length;
    PageCheck.reportFailures(contentFailing, record, foreign(title, text));
    assert.equal(recorded.length, beforeForeign, `and not reported: ${title}`);
  }
  assert.equal(PageCheck.pageVariant(foreign('', 'text')), '', 'a page with no title is not taken for somebody else\'s');
  assert.equal(PageCheck.pageVariant({ ...foreign('Some Mod at Skyrim Nexus - Mods and Community', 'text') }), '',
    'a Nexus title keeps a page with no app markers in the checks');
  assert.equal(PageCheck.pageVariant({ ...foreign('Just a moment...', 'text'), getElementById: (id) => (id === '__next' ? {} : null) }), '',
    'and so does the Nexus app, whatever the title');
  assert.equal(PageCheck.pageVariant({ ...foreign('Loading…', 'text'),
    querySelectorAll: (sel) => (sel === 'script[src]' ? [{ src: 'https://www.nexusmods.com/_next/static/chunks/app-1.js' }] : []) }), '',
  'a Nexus app known only by its scripts is still checked');
  assert.equal(PageCheck.pageVariant({ ...foreign('Just a moment...', 'text'), getElementById: (id) => (id === 'section' ? {} : null) }), '',
    'as is the legacy layout');

  // E-1opts0d: a file page where Nexus shows one of its notices (sign in, moderation, an archived or
  // unavailable file) instead of the download control. Nexus says why; nothing changed.
  const noticeFailing = PageCheck.runChecks({
    doc: fakeDoc({ ids: { section: {} } }), loc: at('/skyrimspecialedition/mods/269', '?tab=files&file_id=97'),
    auth: signedIn, nnw: nnwWith('1704')
  });
  assert.deepEqual([...noticeFailing.checks.filter((entry) => !entry.ok).map((entry) => entry.id)], ['download-control']);
  const withNotice = { title: 'Mod at Skyrim Nexus', getElementById: (id) => (id === 'section' ? {} : null),
    querySelector: (sel) => (sel === '[id^="Notice"][id$="-title"]' ? {} : null), querySelectorAll: () => [] };
  const beforeNotice = recorded.length;
  // A new tab, so the once-per-tab rule cannot hide whether the notice is what kept it quiet.
  for (const key of Object.keys(session)) delete session[key];
  PageCheck.reportFailures(noticeFailing, record, withNotice);
  assert.equal(recorded.length, beforeNotice, 'a Nexus notice in place of the download control is not a site change');
  for (const key of Object.keys(session)) delete session[key];
  context.document = withNotice;
  PageCheck.reportFailures(noticeFailing, record);
  delete context.document;
  assert.equal(recorded.length, beforeNotice, 'the scheduled live-page call also recognizes the Nexus notice without an explicit document');
  const withoutNotice = { ...withNotice, querySelector: () => null };
  for (const key of Object.keys(session)) delete session[key]; // a new tab: the same failure may be reported again
  PageCheck.reportFailures(noticeFailing, record, withoutNotice);
  assert.equal(recorded.length, beforeNotice + 1, 'without one, a missing download control is still reported');
  // The notice only explains a missing download control: a page that lost its content region too is
  // still a site change, notice or not.
  const bothFailing = PageCheck.runChecks({
    doc: fakeDoc(), loc: at('/skyrimspecialedition/mods/270', '?tab=files&file_id=96'), auth: signedIn, nnw: nnwWith('1704')
  });
  assert.ok(bothFailing.checks.filter((entry) => !entry.ok).length > 1, 'the fixture fails more than the download control');
  for (const key of Object.keys(session)) delete session[key];
  PageCheck.reportFailures(bothFailing, record, withNotice);
  assert.equal(recorded.length, beforeNotice + 2, 'a notice does not excuse the rest of the page going missing');
  const beforeNotFound = recorded.length;
  const bareFailing = PageCheck.runChecks({ doc: fakeDoc(), loc: at('/skyrimspecialedition/mods/269'), auth: signedIn, nnw: nnwWith('') });
  PageCheck.reportFailures(bareFailing, record, nextPage({ text: '404 This page could not be found.' }));
  assert.equal(recorded.length, beforeNotFound, 'and is not logged as one');
  assert.equal(PageCheck.pageShape(null), '');

  // Diagnostics #10: during the Nexus outage of 2026-11-11 (Cloudflare answering 525) a collection page was
  // Nexus's error page, "next app; main none; h1 one; components none; title none", reported as a changed
  // site. The browser's record of the page load says what Nexus answered.
  const collectionAt = at('/games/cyberpunk2077/collections/abcd12');
  const loaded = (status, name = collectionAt.href) => ({ getEntriesByType: (type) => (type === 'navigation' ? [{ name, responseStatus: status }] : []) });
  assert.equal(PageCheck.answeredStatus(collectionAt, loaded(525)), 525);
  assert.equal(PageCheck.answeredStatus(collectionAt, loaded(525, 'https://www.nexusmods.com/games/cyberpunk2077/collections/other')), 0,
    'a page navigated in place since it loaded is not what that load answered');
  assert.equal(PageCheck.answeredStatus(collectionAt, loaded(undefined)), 0, 'a browser that does not record it says nothing');
  assert.equal(PageCheck.answeredStatus(collectionAt, { getEntriesByType: () => [] }), 0);
  assert.equal(PageCheck.answeredStatus(collectionAt, undefined), 0);
  const deckMissing = { doc: fakeDoc(), loc: collectionAt, auth: signedIn, nnw: nnwWith('3333'), isCollectionRoute,
    findCollectionHost: () => null, collectionMountPending: () => false };
  const outagePage = nextPage({ title: '', nodes: [] });
  const outage = PageCheck.runChecks({ ...deckMissing, status: 525 });
  assert.equal(outage.skipped, 'Nexus answered HTTP 525', 'checked on Nexus\'s error page, nothing is missing');
  assert.deepEqual([...outage.checks], []);
  for (const key of Object.keys(session)) delete session[key];
  const beforeOutage = recorded.length;
  const outageNotices = [];
  const uiBeforeOutage = context.NexusExt.UI;
  context.NexusExt.UI = { ...(uiBeforeOutage || {}), showNotice: (n) => outageNotices.push(n) };
  const deckFailing = PageCheck.runChecks({ ...deckMissing, status: 0 });
  assert.deepEqual([...deckFailing.checks.filter((entry) => !entry.ok).map((entry) => entry.id)], ['deck-spot']);
  for (const status of [525, 503, 429, 403]) PageCheck.reportFailures(deckFailing, record, outagePage, { status });
  assert.equal(recorded.length, beforeOutage, 'an error answer is not reported as a changed site');
  assert.equal(outageNotices.length, 0, 'nor does it tell the person Nexus changed the page');
  PageCheck.reportFailures(deckFailing, record, outagePage, { status: 200 });
  context.NexusExt.UI = uiBeforeOutage;
  assert.equal(recorded.length, beforeOutage + 1, 'the same page answered with 200 is still reported');
  assert.equal(outageNotices.length, 1);

  // The report section.
  const lines = PageCheck.describe({ ...failing, at: 10000 }, record, 15000).join('\n');
  assert.match(lines, /Nexus page check/);
  assert.match(lines, /Page: {3}file download page · checked 5s ago/);
  assert.match(lines, /^FAIL download control for this file/m);
  assert.match(lines, /^ok {3}game id — 1704/m);
  assert.match(lines, /Nexus build: build-2 \(seen since 1970-01-01; before that build-1/);
  assert.deepEqual([...PageCheck.describe(null, null)], [], 'nothing known, nothing printed');

  console.log('Page check behavior OK');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
