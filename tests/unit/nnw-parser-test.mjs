import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {
  LegacyChromiumURL,
  MANUAL_URL,
  SECOND_MANUAL_URL,
  VORTEX_URL,
  runParserCases
} from './download-parser-cases.mjs';

const SOURCE_FILE = 'src/content/nnw.js';

function decodeHtml(value) {
  return String(value)
    .replace(/&quot;/gi, '"')
    .replace(/&#34;/gi, '"')
    .replace(/&#x22;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, '&');
}

function createTextarea() {
  let html = '';
  return {
    get innerHTML() {
      return html;
    },
    set innerHTML(value) {
      html = String(value);
      this.value = decodeHtml(html);
    },
    value: ''
  };
}

function response(text, overrides = {}) {
  return {
    ok: true,
    status: 200,
    text,
    finalUrl: 'https://www.nexusmods.com/Core/Libs/Common/Managers/Downloads?GenerateDownloadUrl',
    error: null,
    ...overrides
  };
}

function createHarness({
  href = 'https://www.nexusmods.com/newvegas/mods/100?tab=files&file_id=200',
  sectionGameId = '',
  dataGameIds = [],
  scripts = [],
  responses = [],
  // With pages, requests go through the real errors.js and response classifier and are answered from this list.
  pages = null,
  sessionStorage = undefined,
  // The tab's session history (history.length); none by default.
  history = undefined,
  // The URL class the page sees, for a browser whose parser differs from Node's.
  url = URL
} = {}) {
  const parsedLocation = new URL(href);
  const calls = [];
  const recorded = [];
  const listeners = {};
  const navigations = [];
  const state = {
    sectionGameId,
    dataGameIds: [...dataGameIds],
    scripts: [...scripts],
    responses: [...responses],
    pages: [...(pages || [])]
  };

  const document = {
    body: {},
    cookie: '',
    title: 'Example mod',
    hidden: false,
    documentElement: (() => {
      const attributes = new Map();
      return { getAttribute: (key) => attributes.get(key), setAttribute: (key, value) => attributes.set(key, value), removeAttribute: (key) => attributes.delete(key) };
    })(),
    querySelector: () => null,
    createElement: (name) => {
      assert.equal(name, 'textarea');
      return createTextarea();
    },
    getElementById: (id) => {
      if (id !== 'section' || !state.sectionGameId) return null;
      return { dataset: { gameId: state.sectionGameId } };
    },
    querySelectorAll: (selector) => {
      if (selector === '[data-game-id]') {
        return state.dataGameIds.map((gameId) => ({ dataset: { gameId } }));
      }
      if (selector === 'script') {
        return state.scripts.map((textContent) => ({ textContent }));
      }
      return [];
    }
  };

  const Errors = {
    DEFAULT_TIMEOUT_MS: 30000,
    create: (code, details = {}) => ({ code, retryable: false, ...details }),
    record: (error) => recorded.push(error),
    isBlocking: () => false,
    request: async (url, options = {}, metadata = {}) => {
      calls.push({ url, options, metadata });
      if (!state.responses.length) throw new Error(`Unexpected request: ${url}`);
      return state.responses.shift();
    }
  };

  const NexusExt = {
    ...(pages ? {} : { Errors }),
    Auth: {},
    Storage: { DEFAULTS: {} },
    UI: {}
  };
  const fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (!state.pages.length) throw new Error(`Unexpected request: ${url}`);
    const { status = 200, body = '', failure, finalUrl, beforeReply, delay = 0, headers = {} } = state.pages.shift();
    beforeReply?.();
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    if (failure) throw failure;
    return {
      ok: status >= 200 && status < 300,
      status,
      url: finalUrl || String(url),
      text: async () => body,
      headers: { get: (name) => Object.entries(headers).find(([key]) => key.toLowerCase() === String(name).toLowerCase())?.[1] || '' }
    };
  };
  const context = {
    AbortController,
    Array,
    Date,
    Error,
    JSON,
    Map,
    Math,
    MutationObserver: class {
      disconnect() {}
      observe() {}
    },
    NexusExt,
    Number,
    Object,
    Promise,
    RegExp,
    Set,
    String,
    URL: url,
    URLSearchParams,
    clearInterval,
    clearTimeout,
    console,
    document,
    sessionStorage,
    history,
    fetch,
    navigator: { onLine: true },
    location: {
      href: parsedLocation.href,
      origin: parsedLocation.origin,
      pathname: parsedLocation.pathname,
      search: parsedLocation.search,
      hostname: parsedLocation.hostname,
      assign: (url) => { navigations.push(url); }
    },
    setInterval,
    setTimeout,
    addEventListener: (type, listener) => { (listeners[type] ||= []).push(listener); },
    chrome: {
      runtime: { id: 'test-extension-id', sendMessage: (message) => {
        if (message.type === 'ERROR_LOG_APPEND') recorded.push(message.payload.entry);
        return Promise.resolve();
      } },
      storage: { onChanged: { addListener: () => {} } }
    }
  };
  context.window = context;

  // In the order the manifest loads them: the shared rules and the link parser come before nnw.js.
  const files = pages
    ? ['src/lib/shared.js', 'src/lib/selectors.js', 'src/lib/response-classifier.js', 'src/lib/download-url-parser.js', 'src/content/errors.js', SOURCE_FILE]
    : ['src/lib/shared.js', 'src/lib/selectors.js', 'src/lib/download-url-parser.js', SOURCE_FILE];
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    const tested = file === SOURCE_FILE ? source.replace('window.NexusExt.NNW = {',
      'window.__nnwTest = { autoStartDownload, runDownload, nativeVortexAttempt, shouldPassThroughToNative, invalidateDownloadAttempts, setConfig: value => { cfg = value; } }; window.NexusExt.NNW = {') : source;
    vm.runInNewContext(tested, context, { filename: file });
  }
  const fire = (type) => (listeners[type] || []).forEach((listener) => listener({ type }));
  return { api: context.NexusExt.NNW, errors: context.NexusExt.Errors, calls, state, recorded, fire,
    hooks: context.__nnwTest, context, navigations };
}

// Discord reports from 3.1.1: an unreadable /api/files redirect stopped the flow before the
// same-origin generator could answer. Exercise actual Errors.request, not a canned error object.
async function apiRouteRecoveryTests() {
  const href = 'https://www.nexusmods.com/api/files/200?game=130';
  for (const isNMM of [false, true]) {
    const link = isNMM ? VORTEX_URL : MANUAL_URL;
    const h = createHarness({ sectionGameId: '130', pages: [
      { failure: new TypeError('Failed to fetch') },
      { body: JSON.stringify({ url: link }) }
    ] });
    const result = await h.api.getDownloadUrl({ isNMM, href });
    assert.equal(result.url, link, `the ${isNMM ? 'file\'s Vortex page' : 'generator'} recovers an unreadable API route`);
    assert.equal(h.calls.length, 2, 'one route attempt and one more request');
    if (isNMM) {
      // Vortex links are on the file page only, so that page is read, for the file the API path names.
      assert.equal(h.calls[1].url, 'https://www.nexusmods.com/newvegas/mods/100?tab=files&file_id=200&nmm=1');
    } else {
      const body = new URLSearchParams(h.calls[1].options.body);
      assert.equal(body.get('fid'), '200', 'the clicked file is recovered from the API path');
      assert.equal(body.get('game_id'), '130');
      assert.equal(body.get('nmm'), null);
    }
    assert.equal(h.recorded.length, 0, 'a successful fallback creates no error report');
  }
  for (const status of [401, 403, 404, 429]) {
    const h = createHarness({ pages: [{ status }] });
    const result = await h.api.getDownloadUrl({ fileId: '200', isNMM: false, href });
    assert.ok(result.error, `HTTP ${status} remains an error`);
    assert.equal(h.calls.length, 1, 'authentication, access and rate limits are not worked around');
    assert.equal(h.recorded.length, 1, `one final failure is recorded (HTTP ${status}: ${result.error.code})`);
  }
  // 4.0.2 reports: "Failed to fetch after 1ms" while online. Nothing travels the network that fast: the
  // browser stopped it (an ad or tracker blocker, a privacy setting), and the person is told so.
  const blocked = createHarness({ sectionGameId: '130', pages: Array.from({ length: 4 }, () => ({ failure: new TypeError('Failed to fetch') })) });
  const blockedResult = await blocked.api.getDownloadUrl({ fileId: '200', isNMM: false, href });
  assert.equal(blockedResult.error.code, 'request_blocked', 'an instant failure never left the browser');
  assert.equal(blocked.calls.length, 4, 'and the other ways to the link are still tried');
  const offline = () => createHarness({ sectionGameId: '130', pages: Array.from({ length: 4 }, () => ({ failure: new TypeError('Failed to fetch'), delay: 30 })) });
  const failed = offline();
  const result = await failed.api.getDownloadUrl({ fileId: '200', isNMM: false, href });
  assert.equal(result.error.code, 'network_error');
  assert.equal(failed.recorded.length, 0, 'a connection failure is recorded a moment later, not at once');
  // Firefox cancels a page's requests as soon as a navigation starts, before pagehide, so a request that
  // had just begun failed "after 0ms" and was reported. Once the page is left it is not recorded.
  const left = offline();
  await left.api.getDownloadUrl({ fileId: '200', isNMM: false, href });
  left.fire('pagehide');
  // A page restored from the back/forward cache is open again, and its failures count again.
  const restored = offline();
  restored.fire('pagehide');
  restored.fire('pageshow');
  await restored.api.getDownloadUrl({ fileId: '200', isNMM: false, href });
  // A timeout is a connection failure too; anything else is recorded at once.
  const direct = createHarness({ pages: [] });
  direct.errors.create('timeout', { context: 'Loading Nexus download page' });
  direct.errors.create('offline', { context: 'Loading Nexus download page' });
  direct.errors.create('invalid_response', { context: 'Reading download link' });
  assert.deepEqual(direct.recorded.map((entry) => entry.code), ['invalid_response'], 'only the connection failures wait');
  await new Promise((resolve) => setTimeout(resolve, 1700));
  assert.equal(failed.recorded.length, 1, 'multiple failed attempts record just the final failure');
  assert.equal(left.recorded.length, 0, 'and a page that was being left records nothing');
  assert.equal(restored.recorded.length, 1, 'a page back from the back/forward cache records again');
  assert.deepEqual(direct.recorded.map((entry) => entry.code).sort(), ['invalid_response', 'offline', 'timeout']);
  assert.match(result.error.technicalMessage, /GET|POST/);
  assert.match(result.error.technicalMessage, /no readable HTTP response/);
  assert.doesNotMatch(result.error.technicalMessage, /api\/files\/200|\?game=|https:/);
  assert.equal(failed.calls[2].url, 'https://www.nexusmods.com/newvegas/mods/100?tab=files&file_id=200', 'the page fallback loads the file page, not the failed API route again');
}

// nnw.js reads responses through download-url-parser.js; every parser case has to hold through its wrappers.
function parserTests() {
  const { api } = createHarness();
  runParserCases({
    parse: api.parseDownloadURLFromResponse,
    parseNxmDownloadLink: api.parseNxmDownloadLink,
    label: 'page'
  });
}

// Diagnostics #5 (4.1.2, 4.1.7): the generator answers [] and the file's page has no card for the file, and
// says nothing. The mod's own list (official API) says when the file was removed or its virus scan holds it.
async function fileStandingTests() {
  const filePage = '<!doctype html><html><body><section id="section" data-game-id="130"><h1>Mod</h1></section></body></html>';
  const other = { fileId: 900, category: 'MAIN', scannedV2: 'VERIFIED', date: 1 };
  const file = (details) => [other, { fileId: 200, category: 'MAIN', scannedV2: 'VERIFIED', date: 1, ...details }];
  function page({ files, isNMM = false, api = true, responses } = {}) {
    const asked = [];
    const h = createHarness({ responses: responses || (isNMM ? [response(filePage)] : [response('[]'), response(filePage)]) });
    vm.runInNewContext(fs.readFileSync('src/content/nexus-api.js', 'utf8'), h.context);
    h.context.NexusExt.NexusApi = { ...h.context.NexusExt.NexusApi, shared: () => ({
      gameId: async (domain) => ({ newvegas: '130', skyrim: '110' })[domain] || '',
      modFiles: async ({ modId, gameId }) => { asked.push(`${gameId}/${modId}`); if (files instanceof Error) throw files; return files; }
    }) };
    if (!api) h.hooks.setConfig({ UseOfficialApi: false });
    return { ...h, asked };
  }
  for (const isNMM of [false, true]) {
    const none = isNMM ? 'no_nmm_link' : 'no_download_url';
    for (const [name, files, code, said] of [
      ['a removed file', file({ category: 'REMOVED' }), 'file_not_found', /^Nexus lists it as REMOVED, VERIFIED/],
      ['a file its virus scan holds', file({ scannedV2: 'QUARANTINED' }), 'file_flagged', /^Nexus lists it as MAIN, QUARANTINED/],
      ['a file uploaded a moment ago', file({ scannedV2: 'NOT_SCANNED', date: Date.now() / 1000 - 60 }), 'file_flagged', /NOT_SCANNED/],
      ['a file the mod does not have', [other], 'file_not_found', /^Nexus lists it as not in the list/],
      ['a file Nexus does offer', file(), none, /^Nexus lists it as MAIN, VERIFIED \| steps: /],
      ['a list that says nothing', [], none, /^steps: /],
      ['no answer from the API', null, none, /^steps: /],
      ['a fault in asking', new Error('boom'), none, /^steps: /]
    ]) {
      const h = page({ files, isNMM });
      const result = await h.api.getDownloadUrl({ fileId: '200', isNMM });
      assert.equal(result.error?.code, code, `${name}${isNMM ? ' (Vortex)' : ''}`);
      assert.match(result.error.technicalMessage, said, name);
      assert.deepEqual(h.asked, ['130/100'], `${name}: this mod's list, asked once`);
      assert.deepEqual(h.recorded.map((entry) => entry.code), [code], `${name}: recorded once, as what it is`);
    }
  }
  // A collection's file is another mod's, in its own game: its address says which.
  const queued = page({ files: file({ category: 'REMOVED' }), isNMM: true });
  const skipped = await queued.api.getDownloadUrl({ fileId: '200', isNMM: true, record: false,
    href: 'https://www.nexusmods.com/skyrim/mods/77?tab=files&file_id=200&nmm=1' });
  assert.equal(skipped.error.code, 'file_not_found');
  assert.deepEqual(queued.asked, ['110/77']);
  assert.equal(queued.recorded.length, 0, 'the run records how the file ends');
  // Nothing is asked of a download that worked, one that failed for another reason, or with the API off.
  const found = page({ files: file({ category: 'REMOVED' }), responses: [response(JSON.stringify({ url: MANUAL_URL }))] });
  assert.equal((await found.api.getDownloadUrl({ fileId: '200', isNMM: false, gameId: '130' })).url, MANUAL_URL);
  const denied = page({ files: file({ category: 'REMOVED' }), isNMM: true,
    responses: [response('', { ok: false, status: 403, error: { code: 'access_denied', retryable: false } })] });
  assert.equal((await denied.api.getDownloadUrl({ fileId: '200', isNMM: true })).error.code, 'access_denied');
  const off = page({ files: file({ category: 'REMOVED' }), isNMM: true, api: false });
  assert.equal((await off.api.getDownloadUrl({ fileId: '200', isNMM: true, gameId: '130' })).error.code, 'no_nmm_link');
  assert.deepEqual([found.asked, denied.asked, off.asked], [[], [], []]);
}

async function downloadFlowTests() {
  const bothUrls = JSON.stringify({ downloadUrl: MANUAL_URL, vortexDownloadUrl: VORTEX_URL });

  {
    const harness = createHarness({ sectionGameId: '130', responses: [response(bothUrls)] });
    const result = await harness.api.getDownloadUrl({ fileId: '200', isNMM: false });
    assert.equal(result.url, MANUAL_URL, 'manual flow must not return the Vortex URL');
    assert.equal(new URLSearchParams(harness.calls[0].options.body).get('game_id'), '130');
  }

  {
    const harness = createHarness({ sectionGameId: '130', responses: [response(bothUrls)] });
    const result = await harness.api.getDownloadUrl({ fileId: '200', isNMM: true });
    assert.equal(result.url, VORTEX_URL, 'Vortex flow must select the signed NXM URL');
    assert.match(harness.calls[0].url, /[?&]file_id=200&nmm=1$/, 'read from the file\'s Vortex page, not the generator');
  }

  // Diagnostics issue #4: a Vortex page with a notice of its own in place of the file's card. The error
  // carries what the notice says, for the person's dialog; its report text keeps only the notice's kind.
  {
    const page = '<!doctype html><html><body><div id="Notice9"><h3 id="Notice9-title">Error</h3>'
      + '<p id="Notice9-paragraph">This file can only be downloaded manually.</p></div></body></html>';
    const harness = createHarness({ sectionGameId: '130', responses: [response(page)] });
    const result = await harness.api.getDownloadUrl({ fileId: '200', isNMM: true });
    assert.equal(result.url, null);
    assert.equal(result.error.code, 'no_nmm_link');
    assert.deepEqual([...result.error.pageNotices], ['Error: This file can only be downloaded manually.']);
    assert.doesNotMatch(String(result.error.technicalMessage || ''), /manually/, 'never in the technical text');
  }

  {
    const harness = createHarness({
      scripts: ['window.bootstrap = { "game_id": 130 };'],
      responses: [response(JSON.stringify({ downloadUrl: MANUAL_URL }))]
    });
    await harness.api.getDownloadUrl({ fileId: '200', isNMM: false });
    assert.equal(
      new URLSearchParams(harness.calls[0].options.body).get('game_id'),
      '130',
      'script metadata must supply the numeric game ID when page markers are absent'
    );
  }

  // The generator takes the game's number only. Checked on 2026-11-01, it answers [] to a game named by
  // its domain (game_id=readyornot), the same as to a signed-out visitor, and another game's number gives
  // that game's file. With no number on the page, the file page is read for one before the generator is
  // asked; the domain is never sent.
  const generatorGames = (harness) => harness.calls
    .filter((call) => String(call.url).includes('GenerateDownloadUrl') && call.options?.body)
    .map((call) => new URLSearchParams(call.options.body).get('game_id'));
  const pageNaming = (gameId) => response(`<!doctype html><html><body><section id="section" data-game-id="${gameId}"></section></body></html>`);
  {
    const harness = createHarness({
      responses: [pageNaming('130'), response(JSON.stringify({ downloadUrl: MANUAL_URL }))]
    });
    const result = await harness.api.getDownloadUrl({ fileId: '200', isNMM: false });
    assert.equal(result.url, MANUAL_URL, 'a page with no game number still downloads');
    assert.match(String(harness.calls[0].url), /[?&]file_id=200$/, 'once the file page has given the number');
    assert.deepEqual(generatorGames(harness), ['130'], 'the generator is asked with the number, never the domain');
  }

  {
    const harness = createHarness({
      responses: [response('<!doctype html><html><body><h1>Example</h1></body></html>')]
    });
    const result = await harness.api.getDownloadUrl({ fileId: '200', isNMM: false });
    assert.deepEqual(generatorGames(harness), [], 'with no number anywhere the generator is not asked at all');
    assert.equal(result.error?.code, 'no_download_url');
    assert.match(result.error.technicalMessage, /generator not asked: no game number/, 'and the report says why');
  }

  {
    const harness = createHarness({
      scripts: [
        'window.first = { gameId: 130 };',
        'window.second = { gameId: 999 };'
      ],
      responses: [pageNaming('130'), response(JSON.stringify({ downloadUrl: MANUAL_URL }))]
    });
    await harness.api.getDownloadUrl({ fileId: '200', isNMM: false });
    assert.deepEqual(generatorGames(harness), ['130'], 'conflicting script IDs are ignored for the file page\'s own number');
  }

  {
    const harness = createHarness({
      responses: [pageNaming('130'), response(JSON.stringify({ downloadUrl: MANUAL_URL }))]
    });
    await harness.api.getDownloadUrl({
      fileId: '200',
      isNMM: false,
      href: 'https://www.nexusmods.com/Core/Libs/Common/Managers/Downloads?GenerateDownloadUrl'
    });
    assert.ok(generatorGames(harness).every((game) => /^\d+$/.test(game)),
      '/Core resolver URLs never send Core, or the domain, as the game ID');
  }

  {
    const harness = createHarness({
      scripts: ['window.bootstrap = { gameId: 130 };'],
      responses: [
        response(JSON.stringify({ downloadUrl: MANUAL_URL })),
        response(JSON.stringify({ downloadUrl: SECOND_MANUAL_URL }))
      ]
    });
    await harness.api.getDownloadUrl({ fileId: '200', isNMM: false });
    harness.state.scripts = ['window.bootstrap = { gameId: 999 };'];
    await harness.api.getDownloadUrl({ fileId: '201', isNMM: false });
    assert.equal(
      new URLSearchParams(harness.calls[1].options.body).get('game_id'),
      '130',
      'a game-domain cache hit must avoid rescanning conflicting script data'
    );
  }
}

// Bug report #7: residentevilrequiem/mods/972?file_id=2576 belonged to a mod its author had removed. Nexus
// answered the file page with a notice, the flow reported "no usable link", and every Retry asked the
// generator twice more. The page's answer now names the reason and ends the attempt.
async function removedModFlowTests() {
  const href = 'https://www.nexusmods.com/residentevilrequiem/mods/972?file_id=2576';
  const removedPage = '<html><body><form action="https://users.nexusmods.com/auth/sign_out"></form>'
    + '<div class="wrapper" id="mainContent"><div id="Notice3354" class="info warning clearfix site-notice " style="">'
    + ' <div class="info-content"> <h3 id="Notice3354-title">Removed by author</h3>'
    + ' <p id="Notice3354-paragraph"> The mod you were looking for was removed by its author </p> </div> </div>'
    + '</div></body></html>';
  const harness = createHarness({
    href,
    sectionGameId: '8172',
    // What the generator says without a link is not known for this case; any linkless answer will do.
    pages: [{ body: JSON.stringify({ url: '' }) }, { body: removedPage }]
  });

  const result = await harness.api.getDownloadUrl({ fileId: '2576', isNMM: false, href });
  assert.equal(result.url, null);
  assert.equal(result.error?.code, 'mod_unavailable', 'the removed mod is named as such');
  assert.equal(result.error?.retryable, false, 'so the dialog offers Done rather than Retry');
  assert.match(result.error?.technicalMessage || '', /"Removed by author" notice/, 'and the report says which notice');
  assert.deepEqual(harness.calls.map((call) => call.url), [
    'https://www.nexusmods.com/Core/Libs/Common/Managers/Downloads?GenerateDownloadUrl',
    href
  ], 'nothing is asked a second time');
}

// A removed mod's page can retain its requested Vortex URL in page chrome. That URL is not an
// offer to download: the definitive site notice must stop the collection before its generator
// request, which can otherwise be answered by Cloudflare after several such removed files.
async function removedCollectionNoticeTests() {
  const href = 'https://www.nexusmods.com/newvegas/mods/100?tab=files&file_id=200';
  const notice = '<html><head><link rel="canonical" href="' + href + '&amp;nmm=1"></head><body>'
    + '<a href="https://users.nexusmods.com/auth/sign_out">Sign out</a>'
    + '<div id="Notice1" class="site-notice"><h3 id="Notice1-title">Removed by author</h3>'
    + '<p>The mod you were looking for was removed by its author.</p></div></body></html>';
  const harness = createHarness({ href, pages: [
    { body: notice },
    { status: 403, body: '<html><title>Just a moment...</title><form id="challenge-form"></form></html>' }
  ] });
  vm.runInNewContext(fs.readFileSync('src/content/ndc.js', 'utf8'), harness.context, { filename: 'src/content/ndc.js' });
  const ndc = new harness.context.NexusExt.NDC('130', 'review-collection');
  const result = await ndc.fetchDownloadLink({
    fileId: 200,
    file: { fileId: 200, name: 'Removed archive.7z', url: href, mod: { modId: 100, game: { id: 130 } } }
  });
  assert.equal(result.downloadUrl, '');
  assert.equal(result.error?.code, 'mod_unavailable', 'the collection skips the removed mod rather than reporting a later Cloudflare response');
  assert.equal(harness.calls.length, 1, 'a definitive removal notice never reaches the download generator');
  assert.equal(harness.recorded.length, 0, 'an unavailable mod is a skip, not an extension fault');

  // A real challenge still wins even when the response also contains a removal notice. The
  // collection must never guess that a blocked page means its mod has been deleted.
  const challenged = createHarness({ href, pages: [
    { status: 403, body: notice.replace('</body>', '<form id="challenge-form"></form></body>') }
  ] });
  vm.runInNewContext(fs.readFileSync('src/content/ndc.js', 'utf8'), challenged.context, { filename: 'src/content/ndc.js' });
  const blocked = new challenged.context.NexusExt.NDC('130', 'review-collection');
  const blockedResult = await blocked.fetchDownloadLink({
    fileId: 200,
    file: { fileId: 200, name: 'Protected archive.7z', url: href, mod: { modId: 100, game: { id: 130 } } }
  });
  assert.equal(blockedResult.error?.code, 'cloudflare', 'a real challenge remains a verification requirement');
  assert.equal(challenged.calls.length, 1, 'the challenge does not trigger further requests');
}

// Bug report #9: on Chrome 119 the Vortex button of masseffectlegendaryedition/mods/23 ended in "Nexus Mods
// did not return a valid Vortex link" every time. Nexus had answered with a signed link; that browser gave
// nxm:// URLs no host, and the check refused it.
async function legacyChromiumVortexTests() {
  const href = 'https://www.nexusmods.com/masseffectlegendaryedition/mods/23?tab=files&file_id=12218&nmm=1';
  const link = 'nxm://masseffectlegendaryedition/mods/23/files/12218?key=signed&expires=2000000000&user_id=7';
  const harness = createHarness({
    href,
    url: LegacyChromiumURL,
    responses: [
      response(`<html><body><mod-file-download file-id="12218" user-is-logged-in="true" download-url="${link.replace(/&/g, '&amp;')}"></mod-file-download></body></html>`, { finalUrl: href })
    ]
  });

  const result = await harness.api.getDownloadUrl({ fileId: '12218', isNMM: true, href });
  assert.equal(result.error, undefined, 'no error is reported');
  assert.equal(result.url, link, 'the signed link on the file page is handed to Vortex');
  assert.equal(harness.calls.length, 1, 'read from the file page alone');
}

// Discord reports from 3.1.4 (Opera, Edge, Chrome): "no Vortex link" arrived with no context and no
// technical cause, and a failed generator POST said nothing about the steps around it. The final error
// now names what each step was answered, as a shape with no link, key, number or page text in it.
async function missingLinkTrailTests() {
  const href = 'https://www.nexusmods.com/skyrimspecialedition/mods/12604?tab=files&file_id=35407&nmm=1';
  const vortex = createHarness({
    href,
    responses: [
      response('<!doctype html><html><body><button id="slowDownloadButton">Slow download</button></body></html>', { finalUrl: href })
    ]
  });
  const result = await vortex.api.getDownloadUrl({ fileId: '35407', isNMM: true, href });
  assert.equal(result.error.code, 'no_nmm_link');
  assert.equal(result.error.context, 'Finding the Vortex link', 'the report says which action it was');
  assert.equal(result.error.technicalMessage,
    'steps: page HTTP 200: HTML page; slow-download button; no link in it',
    'and what the page answered');
  assert.equal(vortex.recorded.length, 1, 'recorded once');
  assert.equal(vortex.recorded[0].technicalMessage, result.error.technicalMessage, 'with the steps in the log');

  const refused = createHarness({
    href,
    responses: [
      response('<!doctype html><html><body><a href="nxm://skyrimspecialedition/mods/12604/files/35407?key=k&amp;expires=2000000000">Vortex</a></body></html>', { finalUrl: href })
    ]
  });
  const unsigned = await refused.api.getDownloadUrl({ fileId: '35407', isNMM: true, href });
  assert.match(unsigned.error.technicalMessage, /page HTTP 200: HTML page; unsigned nxm link \(no user_id\)/,
    'a link that came back without its signature says so');
  assert.doesNotMatch(unsigned.error.technicalMessage, /nxm:\/\/|key=|2000000000/, 'without the link itself');

  // With "Hide ads and Premium panels" off no ad-timer cookie is written and Nexus can hold the link back
  // until its own countdown has run, which looks just like no link: the generator's empty answers in
  // 3.1.8 reports could not be told apart. The report says when the cookie was off.
  const noTimer = createHarness({
    href,
    responses: [response('<!doctype html><html><body></body></html>', { finalUrl: href })]
  });
  noTimer.api.updateConfig({ HidePremiumUpsells: false });
  const held = await noTimer.api.getDownloadUrl({ fileId: '35407', isNMM: true, href });
  assert.match(held.error.technicalMessage, /^steps: page HTTP 200: HTML page; no link in it \| ad timer cookie off$/);
  const withTimer = createHarness({
    href,
    responses: [response('<!doctype html><html><body></body></html>', { finalUrl: href })]
  });
  withTimer.api.updateConfig({ HidePremiumUpsells: true });
  assert.doesNotMatch((await withTimer.api.getDownloadUrl({ fileId: '35407', isNMM: true, href })).error.technicalMessage, /ad timer/,
    'and says nothing when it was written');

  // A browser download whose generator POST fails while the page loads: the request, not the
  // connection, is what failed, and the time it took says how.
  const blocked = createHarness({
    sectionGameId: '130',
    pages: [
      { failure: new TypeError('Failed to fetch'), delay: 30 },
      { body: '<!doctype html><html><body><h1>Example</h1></body></html>' },
      { failure: new TypeError('Failed to fetch'), delay: 30 }
    ]
  });
  const network = await blocked.api.getDownloadUrl({ fileId: '200', isNMM: false });
  assert.equal(network.error.code, 'network_error');
  assert.match(network.error.technicalMessage, /fetch failed after \d+ms: POST Nexus download generator; no readable HTTP response/);
  assert.match(network.error.technicalMessage,
    /steps: generator network_error \| page HTTP 200: HTML page; no link in it \| generator network_error$/);
  await new Promise((resolve) => setTimeout(resolve, 1700)); // connection failures are recorded a moment later
  assert.equal(blocked.recorded.length, 1, 'one final failure is recorded');
}

// Live reports: "Mod manager download" rendered as a plain button skipped the requirement-screen skip,
// and the requirements modal's Close button was taken as a download, so the modal could not be closed.
function controlClassificationTests() {
  const api = createHarness({ href: 'https://www.nexusmods.com/skyrimspecialedition/mods/12604?tab=files' }).api;
  const node = (text, attrs = {}, extra = {}) => ({
    textContent: text,
    className: extra.className || '',
    getAttribute: (name) => (name in attrs ? attrs[name] : null),
    hasAttribute: (name) => name in attrs,
    matches: (selector) => (extra.id ? selector === `#${extra.id}` : false),
    closest: () => null
  });
  // Nexus's components carry the file as JSON (live SkyUI markup), not as file-id.
  const el = (tagName, attrs) => ({ nodeType: 1, tagName, id: '', dataset: {}, getAttribute: (n) => attrs[n] ?? null });
  assert.equal(api.fileIdFromNode(el('MOD-FILE-DOWNLOAD', { file: '{"id":35407,"name":"SkyUI"}' })), '35407');
  assert.equal(api.fileIdFromNode(el('MOD-DOWNLOAD-BUTTONS', { 'main-file': '{"id":35408}' })), '35408');
  assert.equal(api.fileIdFromNode(el('MOD-DOWNLOAD-MODAL', { file: '{"fileId":7}' })), '7');
  assert.equal(api.fileIdFromNode(el('DOWNLOAD-MODAL', { 'file-id': '9' })), '9');
  assert.equal(api.fileIdFromNode(el('MOD-FILE-DOWNLOAD', { file: 'not json' })), '');
  assert.equal(api.hrefWantsNmm('/x/mods/1?tab=files&file_id=2&nmm=1'), true);
  assert.equal(api.hrefWantsNmm('/x/mods/1?tab=files&file_id=2&nmm=0'), false, 'nmm=0 is not Vortex');
  assert.equal(api.hrefWantsNmm('/x/mods/1?file_id=2&nmmx=1'), false);

  assert.equal(api.classifyDownloadControl(node('Mod manager download')), 'nmm');
  assert.equal(api.classifyDownloadControl(node('Vortex')), 'nmm');
  assert.equal(api.classifyDownloadControl(node('', {}, { id: 'action-nmm' })), 'nmm', 'by id, whatever the text');
  assert.equal(api.classifyDownloadControl(node('Manual download')), 'manual');
  assert.equal(api.classifyDownloadControl(node('Endorse')), '', 'other buttons are left alone');

  for (const close of [node('Close'), node('×'), node('', { 'aria-label': 'Close' }), node('Cancel'),
    node('', { 'data-close': '' }), node('x', {}, { className: 'modal-close' }), node('Schließen')]) {
    assert.equal(api.isDismissControl(close), true, `"${close.textContent || close.className}" dismisses`);
    assert.equal(api.classifyDownloadControl(close), '', 'and is never a download');
  }
}

// Discord reports E-1r1m6gn (3.1.5 and 3.1.6, every browser, Vortex and Mod Organizer 2): "the nxm
// link names another file" on finalfantasy12/mods/375. Nexus's modal names the file by uid
// (game 2304 * 2^32 + file 2394) in /api/files/<uid>/download, and that uid was taken as the file id:
// the link search lost its scope and the right link was then refused as another file's.
async function fileUidTests() {
  const UID = '9895604652378';
  const href = `https://www.nexusmods.com/api/files/${UID}/download?nmm=1`;
  const nxm = (file) => `nxm://finalfantasy12/mods/375/files/${file}?key=k&expires=2000000000&user_id=7`;
  const page = 'https://www.nexusmods.com/finalfantasy12/mods/375?tab=files';

  const scoped = createHarness({ href: page, sectionGameId: '2304', pages: [
    { body: `<div>${nxm(2393)} ${nxm(2394)}</div>` }
  ] });
  const result = await scoped.api.getDownloadUrl({ fileId: UID, isNMM: true, href });
  assert.equal(result.url, nxm(2394), 'the link for the uid\'s own file, not the first one on the page');

  const recovered = createHarness({ href: page, sectionGameId: '2304', pages: [
    { failure: new TypeError('Failed to fetch') },
    { body: JSON.stringify({ url: nxm(2394) }) }
  ] });
  const viaPage = await recovered.api.getDownloadUrl({ fileId: UID, isNMM: true, href });
  assert.equal(viaPage.url, nxm(2394));
  assert.equal(recovered.calls[1].url, `${page}&file_id=2394&nmm=1`, 'the Vortex page of the uid\'s file is read');

  const fromPath = createHarness({ href: page, sectionGameId: '2304', pages: [
    { failure: new TypeError('Failed to fetch') },
    { body: JSON.stringify({ url: nxm(2394) }) }
  ] });
  await fromPath.api.getDownloadUrl({ isNMM: true, href });
  assert.equal(fromPath.calls[1].url, `${page}&file_id=2394&nmm=1`, 'also when the id comes from the route');

  // E-0jjutro: "page HTTP 200: plain text body". Asked with X-Requested-With, Nexus answers a mod page
  // with the tab fragment, which has no nxm link; the download page a click opens carries it in
  // <mod-file-download download-url>. The generator is no help here: the site never asks it for nmm=1.
  const filePage = `${page}&file_id=2394&nmm=1`;
  const loaded = createHarness({ href: filePage, sectionGameId: '2304', responses: [
    response(`<!doctype html><html><body><mod-file-download file-id="2394" is-nmm-download="true" download-url="${nxm(2394).replace(/&/g, '&amp;')}"></mod-file-download></body></html>`, { finalUrl: filePage })
  ] });
  const fromPage = await loaded.api.getDownloadUrl({ fileId: '2394', isNMM: true, href: filePage });
  assert.equal(fromPage.url, nxm(2394));
  assert.equal(loaded.calls[0].url, filePage);
  assert.equal(loaded.calls[0].options.headers?.['X-Requested-With'], undefined, 'the page is loaded the way a click loads it');

  const api = scoped.api;
  const el = (tagName, attrs) => ({ nodeType: 1, tagName, id: '', dataset: {}, getAttribute: (n) => attrs[n] ?? null });
  assert.equal(api.fileIdFromNode(el('MOD-DOWNLOAD-MODAL', { file: `{"name":"A","uid":${UID}}` })), '2394', 'a modal that names only its uid');
  assert.equal(api.fileIdFromNode(el('MOD-DOWNLOAD-MODAL', { file: `{"id":"Z2lkOi8vYXBpL01vZEZpbGUv","uid":"${UID}"}` })), '2394',
    'a GraphQL global id is passed over for the uid');
  const links = (uid) => JSON.stringify({ vortexDownloadUrl: `https://www.nexusmods.com/api/files/${uid}/download?nmm=1` });
  assert.equal(api.pickModalHref({ modalFileId: '2394', linksJson: links(UID), isNMM: true }), href,
    'the modal\'s own route is kept when it names the clicked file by uid');
  assert.equal(api.pickModalHref({ modalFileId: '2394', linksJson: links('9895604652377'), isNMM: true, base: page.replace('?tab=files', '') }),
    `${page}&file_id=2394&nmm=1`, 'and replaced when it names another file');
}

// E-0jjutro (3.3.2, Firefox 159, 2026-10-29): the generator answered an empty list, and the route the file
// page links to answered with an HTML page holding that route again. Whether the route sent the request on
// (to the file page, as a click on it does) is part of the report, by kind only.
async function routeSentBackToThePageTests() {
  const UID = String(4205 * 2 ** 32 + 31008);
  const route = `https://www.nexusmods.com/api/files/${UID}/download?nmm=1`;
  const filePage = 'https://www.nexusmods.com/readyornot/mods/4212?tab=files&file_id=31008&nmm=1';
  const pageWithRoute = `<!doctype html><html><body><mod-download-modal file='${JSON.stringify({ uid: Number(UID), vortexDownloadUrl: route })}'></mod-download-modal></body></html>`;
  const harness = createHarness({
    href: 'https://www.nexusmods.com/readyornot/mods/4212',
    sectionGameId: '4205',
    pages: [{ body: pageWithRoute }, { body: pageWithRoute, finalUrl: filePage }]
  });
  const result = await harness.api.getDownloadUrl({ fileId: '31008', isNMM: true, href: filePage, record: false });
  assert.equal(result.error?.code, 'no_nmm_link');
  assert.equal(result.error.technicalMessage, 'steps: page HTTP 200: HTML page; a usable link was in it (download route)'
    + ' | API route HTTP 200: HTML page; a usable link was in it (download route); sent on to file page');
  assert.doesNotMatch(result.error.technicalMessage, new RegExp(`${UID}|31008|4212|readyornot|api/files`), 'with no address in it');

  // A route that answers from its own address says nothing more.
  const stayed = createHarness({
    href: 'https://www.nexusmods.com/readyornot/mods/4212',
    sectionGameId: '4205',
    pages: [{ body: pageWithRoute }, { body: '<!doctype html><html><body></body></html>' }]
  });
  const quiet = await stayed.api.getDownloadUrl({ fileId: '31008', isNMM: true, href: filePage, record: false });
  assert.match(quiet.error.technicalMessage, / \| API route HTTP 200: HTML page; no link in it$/);
}

// E-0jjutro / E-1bwikgk (3.3.1–3.3.6, 91 reports): the file page answered, as Nexus served it on 2026-11-01.
// Signed out, the generator answers [] and the page's download card carries the account gate, beside a
// sign-out path in its scripts and the main file's ?nmm=1 route in its download dialog; both flows ended as
// "no link". A file the mod no longer has is an "Error: Object not found." notice; Vortex users who were
// signed in got a web link from the generator, then that notice. Each now ends as what it is.
async function answeredFilePageTests() {
  const modal = `<mod-download-modal file='${JSON.stringify({ uid: 18060337510688, vortexDownloadUrl: 'https://www.nexusmods.com/api/files/18060337510688/download?nmm=1' })}'></mod-download-modal>`;
  const page = (body) => `<!doctype html><html><head><script>var signOut = "https://users.nexusmods.com/auth/sign_out";</script></head>`
    + `<body><section id="section" data-game-id="4205">${modal}${body}</section></body></html>`;
  const signedOutCard = (nmm) => `<mod-file-download file-id="29928" user-is-premium="false" dl-gate-variant="a" is-nmm-download="${nmm}" download-url="${nmm ? '' : '#ERROR-download-location-not-found'}"></mod-file-download>`;
  const notice = (title, rest) => `<div id="Notice9003" class="info warning clearfix site-notice"><div class="info-content"><h3 id="Notice9003-title">${title}</h3> ${rest} </div></div>`;
  const filePage = 'https://www.nexusmods.com/readyornot/mods/4212?tab=files&file_id=29928';
  const run = (isNMM, pages) => createHarness({ href: 'https://www.nexusmods.com/readyornot/mods/4212', sectionGameId: '4205', pages })
    .api.getDownloadUrl({ fileId: '29928', isNMM, href: `${filePage}${isNMM ? '&nmm=1' : ''}`, record: false });

  // The Vortex flow reads the file page only; a browser download asks the generator ([] signed out) first.
  assert.equal((await run(true, [{ body: page(signedOutCard(true)) }])).error?.code, 'requires_login',
    'Vortex: a signed-out visitor is asked to sign in');
  assert.equal((await run(false, [{ body: '[]' }, { body: page(signedOutCard(false)) }])).error?.code, 'requires_login',
    'browser: a signed-out visitor is asked to sign in');
  // Diagnostics #4 (Firefox 160): "page HTTP 200: plain text body; no link in it". The answer's media type
  // reaches the trail a report carries.
  const plain = await run(true, [{ body: '0:["$","div",null,{}]', headers: { 'Content-Type': 'text/x-component; charset=utf-8' } }]);
  assert.equal(plain.error?.code, 'no_nmm_link');
  assert.match(plain.error.technicalMessage, /page HTTP 200: plain text body \(text\/x-component\); no link in it/);

  for (const [label, body, code] of [
    ['a file the mod no longer has', notice('Error', 'Object not found.'), 'file_not_found'],
    ['a file under moderation', notice('File under moderation', 'Being checked.'), 'moderation_hold'],
    // Diagnostics #4/#5: a virus-scan notice and a removed-file notice in place of the card.
    ['a file its virus scan flagged', notice('File quarantined', 'This file was flagged by our virus scan.'), 'file_flagged'],
    ['a file its author removed', notice('Error', 'This file has been removed by its author.'), 'file_not_found']
  ]) {
    const vortex = await run(true, [{ body: page(body) }]);
    assert.equal(vortex.error?.code, code, `Vortex: ${label}`);
    const browser = await run(false, [{ body: '[]' }, { body: page(body) }, { body: '[]' }, { body: page(body) }]);
    assert.equal(browser.error?.code, code, `browser: ${label}`);
    // The dialog shows the person what Nexus's notice says, as it did while these ended as "no link".
    for (const [flow, result] of [['Vortex', vortex], ['browser', browser]]) {
      assert.ok(Array.isArray(result.error?.pageNotices) && result.error.pageNotices.length === 1, `${flow}: ${label}: the notice is kept for the dialog`);
    }
  }
}

// The Vortex link is read from the file page only. Nexus's own Vortex button takes it from the page's card
// (<mod-file-download download-url>) and never asks the generator, which, checked on 2026-11-01, answers
// nmm=1 with [] for a signed-out visitor and with a browser download link for a signed-in one: never an
// nxm:// link. Asking it first cost a request per file and drew a browser link Nexus counts. (The
// generator had been asked first since a live SkyUI report, when it still answered nmm=1 with the link.)
async function vortexReadsThePageTests() {
  const filePage = 'https://www.nexusmods.com/readyornot/mods/4212?tab=files&file_id=29928&nmm=1';
  const nxm = 'nxm://readyornot/mods/4212/files/29928?key=abcDEF_123&amp;expires=4102444800&amp;user_id=42';
  const card = `<mod-file-download file-id="29928" user-is-logged-in="true" is-nmm-download="true" download-url="${nxm}"></mod-file-download>`;
  const page = `<!doctype html><html><body><section id="section" data-game-id="4205">${card}</section></body></html>`;
  const generatorAsked = (h) => h.calls.filter((call) => String(call.url).includes('GenerateDownloadUrl')).length;

  const clicked = createHarness({ href: 'https://www.nexusmods.com/readyornot/mods/4212', sectionGameId: '4205', pages: [{ body: page }] });
  const result = await clicked.api.getDownloadUrl({ fileId: '29928', isNMM: true, href: filePage, record: false });
  assert.match(result.url || '', /^nxm:\/\/readyornot\/mods\/4212\/files\/29928\?/, 'the link on the page\'s card');
  assert.equal(generatorAsked(clicked), 0, 'with no generator request');
  assert.equal(clicked.calls.length, 1, 'one request: the page');

  // With no address to start from, the file's Vortex page is read.
  const unnamed = createHarness({ href: 'https://www.nexusmods.com/readyornot/mods/4212', sectionGameId: '4205', pages: [{ body: page }] });
  assert.match((await unnamed.api.getDownloadUrl({ fileId: '29928', isNMM: true, record: false })).url || '', /^nxm:/);
  assert.equal(generatorAsked(unnamed), 0);
  assert.match(String(unnamed.calls[0]?.url), /[?&]file_id=29928&nmm=1$/, 'the Vortex page, nmm=1 included');
}

// Issue #30 (3.1.8, Helium on Chrome 155): "API route network_error | generator HTTP 200: JSON {url}; web
// link outside Nexus where Vortex needs nxm | page HTTP 200: HTML page; a usable link was in it | API route
// network_error". The route a Vortex click loads failed to fetch within milliseconds while Nexus answered
// everything else, and the page linked back to the same route; the click ended as a lost connection,
// which is never handed back to Nexus. A click on that route is sent on where a fetch cannot follow.
async function unreadableRouteTests() {
  const UID = String(9719 * 2 ** 32 + 3357);
  const route = `https://www.nexusmods.com/api/files/${UID}/download?nmm=1`;
  const page = 'https://www.nexusmods.com/thebloodofdawnwalker/mods/224';
  const unreadable = () => ({ failure: new TypeError('Failed to fetch'), delay: 30 });
  const webLink = () => ({ body: JSON.stringify({ url: 'https://cf-files.nexus-cdn.com/thebloodofdawnwalker/224/Mod.zip?md5=x&expires=2000000000' }) });
  const pageWithRoute = () => ({ body: `<!doctype html><html><body><mod-download-modal file='${JSON.stringify({ uid: Number(UID), vortexDownloadUrl: route })}'></mod-download-modal></body></html>` });
  const harness = (pages) => createHarness({ href: page, sectionGameId: '9719', pages });

  // A click: once the file page has answered (pointing back at the same route), the route is opened as the
  // click itself would have opened it, and is not fetched a second time.
  const click = harness([unreadable(), pageWithRoute()]);
  const opened = await click.api.getDownloadUrl({ fileId: UID, isNMM: true, href: route, canOpenRoute: true });
  assert.deepEqual({ ...opened }, { url: route, viaRoute: true });
  assert.equal(click.calls.length, 2, 'the route and the file page');
  // A click on a file page link finds the route on that page.
  const fromPage = harness([pageWithRoute(), unreadable()]);
  const filePage = `${page}?tab=files&file_id=3357&nmm=1`;
  assert.deepEqual({ ...await fromPage.api.getDownloadUrl({ fileId: '3357', isNMM: true, href: filePage, canOpenRoute: true }) },
    { url: route, viaRoute: true });

  // A page that answers with something else is enough to tell, too.
  const pageOnly = harness([unreadable(), webLink()]);
  assert.equal((await pageOnly.api.getDownloadUrl({ fileId: UID, isNMM: true, href: route, canOpenRoute: true, record: false })).viaRoute, true);
  // So is the page a collection run has already loaded and hands over.
  const prefetched = harness([unreadable(), unreadable()]);
  const deck = await prefetched.api.getDownloadUrl({ fileId: '3357', isNMM: true, href: filePage, record: false,
    prefetchedText: pageWithRoute().body, prefetchedStatus: 200, prefetchedFinalUrl: filePage });
  assert.equal(deck.error.code, 'no_nmm_link', 'a run fails the file instead of waiting for a connection that works');

  // Anything else (a collection run, an automatic start) cannot open it: "no Vortex link", which a run
  // fails the file on at once, instead of a lost connection it waits out for minutes. The page's link
  // to the same route is not fetched again.
  const run = harness([unreadable(), pageWithRoute()]);
  const notOpened = await run.api.getDownloadUrl({ fileId: UID, isNMM: true, href: route });
  assert.equal(notOpened.url, null);
  assert.equal(notOpened.viaRoute, undefined);
  assert.equal(notOpened.error.code, 'no_nmm_link');
  assert.equal(run.calls.length, 2, 'the route once and the page');
  assert.match(notOpened.error.technicalMessage, /^the download route could not be fetched while another Nexus request succeeded; no Vortex link resolved \| steps: API route (?:network_error|request_blocked) \| page HTTP 200: HTML page; [^|]*download route/);
  assert.doesNotMatch(notOpened.error.technicalMessage, new RegExp(`${UID}|nexus-cdn|api/files`), 'with no link in it');
  assert.equal(run.recorded.length, 1, 'recorded at once, as it is not a connection failure');

  // Nexus answered nothing: the connection is down, and nothing is opened even for a click.
  const offline = harness([unreadable(), unreadable()]);
  const down = await offline.api.getDownloadUrl({ fileId: UID, isNMM: true, href: route, canOpenRoute: true, record: false });
  assert.equal(down.url, null);
  assert.equal(down.error.code, 'network_error');
  // A route that answers is read as before, never opened.
  const answered = harness([{ body: '{"url":""}' }, pageWithRoute(), { body: '{"url":""}' }]);
  const read = await answered.api.getDownloadUrl({ fileId: UID, isNMM: true, href: route, canOpenRoute: true, record: false });
  assert.equal(read.viaRoute, undefined);
  assert.equal(read.error.code, 'no_nmm_link');
  assert.equal(answered.calls.length, 3, 'and the page\'s link to it is read again, as before');
  // A rate limit or a sign-in is never worked around.
  const limited = harness([unreadable(), { status: 429, body: 'Too Many Requests' }]);
  const blocked = await limited.api.getDownloadUrl({ fileId: UID, isNMM: true, href: route, canOpenRoute: true, record: false });
  assert.equal(blocked.viaRoute, undefined);
  assert.equal(blocked.error.code, 'rate_limited');
  const signedOut = harness([unreadable(), { status: 401, body: '' }]);
  assert.equal((await signedOut.api.getDownloadUrl({ fileId: UID, isNMM: true, href: route, record: false })).error.code, 'requires_login',
    'a run stops for the sign-in instead of failing the file');
  await new Promise((resolve) => setTimeout(resolve, 1700)); // connection failures are recorded a moment later
  assert.equal(click.recorded.length + fromPage.recorded.length, 0, 'an opened route records nothing');
}

async function unreadableRouteBoundaries() {
  const fileId = '3357';
  const uid = String(9719 * 2 ** 32 + Number(fileId));
  const page = 'https://www.nexusmods.com/thebloodofdawnwalker/mods/224';
  const route = `https://www.nexusmods.com/api/files/${uid}/download?nmm=1`;
  const unreadable = () => ({ failure: new TypeError('Failed to fetch'), delay: 30 });
  const pageWithRoute = { body: `<mod-download-modal file='${JSON.stringify({ uid: Number(uid), vortexDownloadUrl: route })}'></mod-download-modal>` };
  const harness = pages => createHarness({ href: page, sectionGameId: '9719', pages });
  const options = { fileId, isNMM: true, href: route, canOpenRoute: true, record: false };

  for (const [answer, code] of [
    [{ status: 401 }, 'requires_login'],
    [{ status: 403 }, 'access_denied'],
    [{ status: 404 }, 'file_not_found'],
    [{ status: 429, body: 'Too Many Requests' }, 'rate_limited'],
    [{ status: 200, body: '<!doctype html><form id="challenge-form">Checking your browser</form>' }, 'cloudflare']
  ]) {
    const h = harness([unreadable(), answer, pageWithRoute]);
    const result = await h.api.getDownloadUrl(options);
    assert.equal(result.url, null, `a file page answered ${code} must not turn into a native-route success`);
    assert.equal(result.error?.code, code, 'the actual terminal response is preserved');
    assert.equal(h.calls.length, 2, 'a terminal page answer stops there');

    const direct = harness([answer]);
    const stopped = await direct.api.getDownloadUrl(options);
    assert.equal(stopped.error?.code, code, 'the API route itself also preserves terminal answers');
    assert.equal(direct.calls.length, 1, 'a terminal route answer asks nothing more');
  }

  // A completed page fetch must not erase a later explicit denial on the route it contains.
  for (const status of [403, 404]) {
    const h = harness([pageWithRoute, { status }]);
    const result = await h.api.getDownloadUrl({ ...options, href: `${page}?tab=files&file_id=${fileId}&nmm=1` });
    assert.equal(result.url, null);
    assert.equal(result.error?.code, status === 403 ? 'access_denied' : 'file_not_found');
    assert.equal(h.calls.length, 2);

    const requirements = harness([{ body: `<a href="${route}">Download</a>` }, { status }]);
    const fromRequirements = await requirements.api.getDownloadUrl({ ...options,
      href: `https://www.nexusmods.com/Core/Libs/Common/Widgets/ModRequirementsPopUp?file_id=${fileId}` });
    assert.equal(fromRequirements.error?.code, status === 403 ? 'access_denied' : 'file_not_found');
    assert.equal(requirements.calls.length, 2, 'requirements do not load a denied route again as a page');
  }

  const controller = new AbortController();
  controller.abort();
  const canceled = harness([]);
  const result = await canceled.api.getDownloadUrl({ ...options, signal: controller.signal });
  assert.equal(result.error?.code, 'aborted');
  assert.equal(canceled.calls.length, 0, 'a canceled lookup performs no network request or route navigation');

  const manual = harness([unreadable(), { body: JSON.stringify({ url: MANUAL_URL }) }]);
  const browser = await manual.api.getDownloadUrl({ ...options, isNMM: false });
  assert.equal(browser.url, MANUAL_URL);
  assert.equal(browser.viaRoute, undefined, 'browser downloads keep using the validated file URL');
}

async function timedOutVortexRouteTests() {
  const fileId = '3357';
  const gameId = '9719';
  const uid = String(Number(gameId) * 2 ** 32 + Number(fileId));
  const page = 'https://www.nexusmods.com/thebloodofdawnwalker/mods/224';
  const route = `https://www.nexusmods.com/api/files/${uid}/download?nmm=1`;
  const options = { fileId, isNMM: true, href: route, record: false };
  const timeout = response('', { ok: false, status: 200, finalUrl: route, error: {
    code: 'timeout', status: 200, retryable: true, context: 'Resolving Nexus API download link',
    technicalMessage: 'reading response timed out after 30000ms'
  } });
  const harness = (body) => createHarness({ href: page, sectionGameId: gameId,
    responses: [timeout, response(body, { finalUrl: page })] });

  const withoutLink = harness('<html><body><h1>Download</h1></body></html>');
  const result = await withoutLink.api.getDownloadUrl(options);
  assert.equal(result.url, null);
  assert.equal(result.error.code, 'timeout', 'the route timeout remains the reported cause');
  assert.equal(result.error.retryable, true);
  assert.equal(result.error.status, 200, 'the headers arrived before the body timed out');
  assert.match(result.error.technicalMessage, /reading response timed out .* \| steps: API route timeout HTTP 200 \| page HTTP 200/);
  assert.equal(withoutLink.calls.length, 2, 'only the route and the fallback page are checked');

  const signed = 'nxm://thebloodofdawnwalker/mods/224/files/3357?key=signed&expires=2000000000&user_id=7';
  const withLink = harness(`<mod-file-download file-id="3357" download-url="${signed.replace(/&/g, '&amp;')}"></mod-file-download>`);
  assert.equal((await withLink.api.getDownloadUrl(options)).url, signed, 'a usable fallback link resolves the attempt');
}

// Firefox reports E-0jjutro: fetch reads the route as HTML, but the returned page still names only
// that route. A manual click may let the browser handle it; repeated automatic navigation must not.
async function readableVortexRouteTests() {
  const fileId = '31008';
  const gameId = 4205;
  const uid = String(gameId * 2 ** 32 + Number(fileId));
  const page = 'https://www.nexusmods.com/readyornot/mods/4212';
  const filePage = `${page}?tab=files&file_id=${fileId}&nmm=1`;
  const route = `https://www.nexusmods.com/api/files/${uid}/download?nmm=1`;
  const markup = (link = route, id = uid) => `<!doctype html><html><body><mod-download-modal file='${JSON.stringify({ uid: Number(id), vortexDownloadUrl: link })}'></mod-download-modal></body></html>`;
  const make = (pages, sectionGameId = String(gameId)) => createHarness({ href: page, sectionGameId, pages });
  const options = { fileId, isNMM: true, href: filePage, canOpenRoute: true, record: false };

  const clicked = make([{ body: markup() }, { body: markup(), finalUrl: filePage }]);
  const result = await clicked.api.getDownloadUrl(options);
  assert.deepEqual({ ...result }, { url: route, viaRoute: true }, 'a readable same-file route remains available to a manual click');
  assert.equal(clicked.calls.length, 2, 'the signed link is searched for before the native route is handed back');

  const direct = make([{ body: markup(), finalUrl: filePage }]);
  assert.deepEqual({ ...await direct.api.getDownloadUrl({ ...options, href: route }) }, { url: route, viaRoute: true },
    'a clicked API route can be handed to the browser after its readable HTML');
  assert.equal(direct.calls.length, 1, 'the same redirect is not fetched repeatedly');

  const automatic = make([{ body: markup() }, { body: markup() }]);
  const stopped = await automatic.api.getDownloadUrl({ ...options, canOpenRoute: false });
  assert.equal(stopped.url, null, 'automatic and collection starts cannot create a native-navigation loop');
  assert.equal(stopped.error?.code, 'no_nmm_link');

  for (const [link, id] of [
    [`https://www.nexusmods.com/api/files/${gameId * 2 ** 32 + Number(fileId) + 1}/download?nmm=1`, String(gameId * 2 ** 32 + Number(fileId) + 1)],
    [`https://www.nexusmods.com/api/files/${(gameId + 1) * 2 ** 32 + Number(fileId)}/download?nmm=1`, String((gameId + 1) * 2 ** 32 + Number(fileId))],
    [`https://untrusted.example/api/files/${uid}/download?nmm=1`, uid]
  ]) {
    const wrong = make([{ body: markup(link, id) }, { body: markup(link, id) }]);
    const rejected = await wrong.api.getDownloadUrl(options);
    assert.equal(rejected.url, null, 'a different file, game, or site cannot become a native route');
    assert.equal(rejected.viaRoute, undefined);
  }
  const unknownGame = make([{ body: markup() }, { body: markup() }], '');
  assert.equal((await unknownGame.api.getDownloadUrl(options)).viaRoute, undefined,
    'an encoded route is not navigated when its game cannot be verified');
  const signedWithoutPageGame = `nxm://readyornot/mods/4212/files/${fileId}?key=signed&expires=9999999999&user_id=1`;
  const unknownGameDirect = make([{ body: signedWithoutPageGame }], '');
  const signedResult = await unknownGameDirect.api.getDownloadUrl({ ...options, href: route });
  assert.equal(signedResult.url, signedWithoutPageGame,
    'an unknown page game does not prevent reading a same-file API route for a signed Vortex link');
  assert.equal(signedResult.viaRoute, undefined, 'reading the API route does not grant native route navigation');
  assert.equal(unknownGameDirect.calls.length, 1, 'the signed route response needs no generator fallback');
  const otherGameId = gameId + 1;
  const otherUid = String(otherGameId * 2 ** 32 + Number(fileId));
  const otherRoute = `https://www.nexusmods.com/api/files/${otherUid}/download?nmm=1`;
  const conflicting = make([{ body: `${markup(otherRoute, otherUid)}<div data-game-id="${otherGameId}"></div>` }]);
  assert.equal((await conflicting.api.getDownloadUrl(options)).url, null,
    'conflicting response metadata cannot authorize another game\'s route');

  for (const status of [401, 403, 404, 429]) {
    const denied = make([{ body: markup() }, { status }]);
    const blocked = await denied.api.getDownloadUrl(options);
    assert.equal(blocked.url, null, `HTTP ${status} on the route remains terminal`);
    assert.equal(blocked.viaRoute, undefined);
  }
}

async function oneShotNativeVortexTests() {
  const fileId = '31008';
  const uid = String(4205 * 2 ** 32 + Number(fileId));
  const page = `https://www.nexusmods.com/readyornot/mods/4212?tab=files&file_id=${fileId}&nmm=1`;
  const route = `https://www.nexusmods.com/api/files/${uid}/download?nmm=1`;
  const body = `<mod-download-modal file='${JSON.stringify({ uid: Number(uid), vortexDownloadUrl: route })}'></mod-download-modal>`;
  const data = new Map();
  const storage = { getItem: key => data.get(key) || null, setItem: (key, value) => data.set(key, value) };
  const replies = () => [{ body }, { body, finalUrl: page }];
  const make = (pages, sessionStorage = storage) => {
    const h = createHarness({ href: page, sectionGameId: '4205', pages, sessionStorage });
    h.hooks.setConfig({ AutoStartDownload: true, AutoCloseTab: false, ShowAlertsOnError: false });
    h.context.NXTK.waitForProtocolHandoff = async () => false;
    h.context.NXTK.bumpTotalDownloads = () => {};
    h.context.NXTK.recordVortexOpenEvent = () => {};
    return h;
  };
  const first = make(replies());
  await first.hooks.autoStartDownload();
  assert.deepEqual(first.navigations, [route], 'a single-file automatic start may hand its verified route to the browser once');
  assert.equal(first.recorded.length, 0, 'a native route handoff is not recorded as a missing link');
  assert.equal(first.hooks.nativeVortexAttempt(fileId).attempted, true);
  assert.equal(first.hooks.nativeVortexAttempt('31009').attempted, false, 'the marker is scoped to this game and file');
  assert.doesNotMatch([...data.values()].join(''), /https:|api\/files|nmm=|key=|expires=/, 'no URL or signed parameters enter the marker');

  const returned = make([]);
  await returned.hooks.autoStartDownload();
  assert.equal(returned.calls.length, 0, 'returning or reloading the same file cannot repeat the automatic requests');
  assert.equal(returned.navigations.length, 0, 'the returned route cannot cause a navigation loop');
  assert.equal(returned.hooks.shouldPassThroughToNative(fileId, true), true, 'the page\'s manual Vortex controls remain usable');

  const [markerKey, markerText] = [...data.entries()][0];
  const marker = JSON.parse(markerText);
  data.set(markerKey, JSON.stringify({ ...marker, at: Date.now() - 5 * 60 * 1000 - 1 }));
  const expired = make(replies());
  await expired.hooks.autoStartDownload();
  assert.deepEqual(expired.navigations, [route], 'the one-shot marker expires rather than disabling the file permanently');

  const noRead = make(replies(), { getItem: () => { throw new Error('storage denied'); } });
  await noRead.hooks.autoStartDownload();
  assert.equal(noRead.navigations.length, 0, 'unavailable session storage disables automatic route navigation');
  const noWrite = make(replies(), { getItem: () => null, setItem: () => { throw new Error('quota'); } });
  await noWrite.hooks.autoStartDownload();
  assert.equal(noWrite.navigations.length, 0, 'the marker must be durably saved before automatic route navigation');
  assert.equal(noWrite.hooks.shouldPassThroughToNative(fileId, true), true);
  const obsolete = make(replies(), { getItem: () => null, setItem: () => assert.fail('a stale attempt must not save a navigation marker') });
  obsolete.state.pages[1].beforeReply = () => obsolete.hooks.invalidateDownloadAttempts();
  await obsolete.hooks.autoStartDownload();
  assert.equal(obsolete.navigations.length, 0, 'navigation away while the route was being resolved cancels the old native handoff');
}

// Issue #45: "Close the extra Nexus tab" closed a collection's own tab once it had become a file's Vortex
// page. Only a tab opened afresh on this very file is an extra tab; any other tab stays open.
async function autoCloseOnlyExtraTabsTests() {
  const page = 'https://www.nexusmods.com/newvegas/mods/100?tab=files&file_id=200&nmm=1';
  const nxm = `nxm://newvegas/mods/100/files/200?key=abc&expires=${Math.floor(Date.now() / 1000) + 3600}&user_id=7`;
  const card = `<!doctype html><html><body><section id="section"><mod-file-download file-id="200" user-is-logged-in="true" download-url="${nxm.replaceAll('&', '&amp;')}"></mod-file-download></section></body></html>`;
  // browser: a stand-in for the browser's own question about the link (see the last cases).
  const run = async ({ historyLength, firstPage = null, check = true, opened = true, pages = [{ body: card }], fallback = true, browser = null }) => {
    const data = new Map(firstPage ? [['nxtk_tab_first_page', JSON.stringify(firstPage)]] : []);
    const storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)), removeItem: key => data.delete(key) };
    const h = createHarness({ href: page, sectionGameId: '130', pages, sessionStorage: storage, history: { length: historyLength } });
    const sent = [];
    const send = h.context.chrome.runtime.sendMessage;
    h.context.chrome.runtime.sendMessage = (message, ...rest) => {
      sent.push(message.type);
      if (message.type !== 'WINDOW_FOCUSED') return send(message, ...rest);
      return rest[0]?.({ ok: true, focused: browser?.windowFocused !== false });
    };
    h.hooks.setConfig({ AutoStartDownload: true, AutoCloseTab: true, CloseTabDelay: 0, ShowAlertsOnError: false, CheckVortexOpens: check, CloudflareFallback: fallback });
    let watched = 0;
    const { NXTK } = h.context;
    const { waitForProtocolHandoff, createNxmPromptGate } = NXTK;
    const memory = async () => ({ confirmed: false, failStreak: 0 });
    NXTK.createNxmPromptGate = (given) => createNxmPromptGate({ ...given, promptMs: 15, lateMs: 25, pollMs: 3, readMemory: memory, record: memory });
    NXTK.waitForProtocolHandoff = browser
      ? (given) => waitForProtocolHandoff({ ...given, timeoutMs: 25, maxMs: 40, pollMs: 5 })
      : async () => { watched += 1; return opened; };
    h.context.NXTK.bumpTotalDownloads = () => {};
    h.context.NXTK.recordVortexOpenEvent = () => {};
    if (browser) {
      h.context.document.hasFocus = () => !browser.asking && browser.windowFocused !== false;
      const assign = h.context.location.assign;
      h.context.location.assign = (url) => { browser.asking = true; assign(url); };
      await h.hooks.autoStartDownload();
      return { fire: h.fire, later: async (ms) => { await new Promise((resolve) => setTimeout(resolve, ms)); return sent.includes('CLOSE_TAB'); } };
    }
    await h.hooks.autoStartDownload();
    await new Promise((resolve) => setTimeout(resolve, 80));
    return { watched, closed: sent.includes('CLOSE_TAB'), handed: h.navigations.some((url) => String(url).startsWith('nxm:')), first: JSON.parse(data.get('nxtk_tab_first_page') || 'null') };
  };
  const fresh = await run({ historyLength: 1 });
  assert.equal(fresh.handed, true, 'the file is sent to Vortex');
  // Issue #2 (Edge, 2.4.3): "No download, page closing" while Nexus answered with its Cloudflare check. A tab
  // is closed only after its file went to Vortex, never after a download that did not start.
  const challenge = '<!doctype html><html><head><title>Just a moment...</title></head><body><form id="challenge-form">Checking your browser</form></body></html>';
  const challenged = await run({ historyLength: 1, fallback: false, pages: Array.from({ length: 6 }, () => ({ status: 403, body: challenge })) });
  assert.equal(challenged.handed, false, 'nothing reaches Vortex past a Cloudflare check');
  assert.equal(challenged.closed, false, 'and the tab stays open for the check');
  assert.equal(fresh.closed, true, 'a tab opened afresh on this file is closed, as before');
  assert.deepEqual({ ...fresh.first }, { page: '/newvegas/mods/100#200', fresh: true });
  const collection = await run({ historyLength: 2, firstPage: { page: '/games/witcher3/collections/osehn4#', fresh: true } });
  assert.equal(collection.handed, true, 'the collection tab that became the file page still sends the file');
  assert.equal(collection.closed, false, 'and the collection tab stays open');
  const used = await run({ historyLength: 3 });
  assert.equal(used.closed, false, 'a tab that showed another site first stays open');
  const otherFile = await run({ historyLength: 2, firstPage: { page: '/newvegas/mods/100#199', fresh: true } });
  assert.equal(otherFile.closed, false, 'a tab opened for another file of the mod stays open');
  // Discussion #44: another mod manager opens the link but does not look like Vortex to the page.
  const unseen = await run({ historyLength: 1, opened: false });
  assert.equal(unseen.closed, false, 'with the check on, a tab whose link showed no sign of Vortex stays open');
  const otherManager = await run({ historyLength: 1, opened: false, check: false });
  assert.equal(otherManager.watched, 0, 'with "Check that Vortex opens" off, nothing watches for Vortex');
  assert.equal(otherManager.handed, true);
  assert.equal(otherManager.closed, true, 'and the extra tab closes as usual');
  const otherManagerCollection = await run({ historyLength: 2, firstPage: { page: '/games/witcher3/collections/osehn4#', fresh: true }, check: false });
  assert.equal(otherManagerCollection.closed, false, 'a tab that was another page first still stays open');

  // Chrome 158 and Firefox 162, 2026-12-23: with the browser's own "open this link?" question left alone for 20 s the
  // tab closed itself, and the file never reached Vortex. The question belongs to the tab and goes with it.
  for (const check of [true, false]) {
    const browser = {};
    const tab = await run({ historyLength: 1, check, browser });
    assert.equal(await tab.later(200), false, 'a tab stays open while the browser asks about its link');
    browser.windowFocused = false;
    assert.equal(await tab.later(200), false, 'also when the person goes to another window without answering');
    browser.windowFocused = true;
    await tab.later(20);
    browser.asking = false; // answered: the page has the focus again
    if (check) {
      await tab.later(20);
      browser.windowFocused = false; // and Vortex comes to the front
      tab.fire('blur');
    }
    assert.equal(await tab.later(250), true, 'once it is answered the extra tab closes as usual');
  }
  {
    const browser = {};
    const tab = await run({ historyLength: 1, browser });
    await tab.later(60);
    browser.asking = false;
    assert.equal(await tab.later(250), false, 'answered, but no sign of Vortex: the tab stays with its hint');
  }
}

// E-0fk41cm: "Failed to fetch after 4580ms … page hidden". A tab that is closed or navigated drops its
// requests with the same TypeError a dead connection gives; that is the page going away, not a fault.
async function leavingPageTests() {
  const h = createHarness({ pages: [{ failure: new TypeError('Failed to fetch') }, { failure: new TypeError('Failed to fetch') }] });
  h.fire('pagehide');
  const result = await h.api.getDownloadUrl({ fileId: '200', isNMM: true });
  assert.equal(result.error.code, 'aborted', 'a request cut off by leaving the page is a cancel');
  assert.equal(h.recorded.length, 0, 'and is not logged as an error');

  const back = createHarness({ pages: [{ failure: new TypeError('Failed to fetch'), delay: 30 }] });
  back.fire('pagehide');
  back.fire('pageshow');
  assert.equal((await back.api.getDownloadUrl({ fileId: '200', isNMM: true })).error.code, 'network_error',
    'a page restored from the back-forward cache reports failures again');
}

// Direct signed links have the same navigation lifetime as native routes: an old file page's
// pending lookup must not start a download or open Vortex after the user changes page.
async function staleSignedDownloadTests() {
  for (const changeUrlBeforeNavigationEvent of [false, true]) {
    for (const isNMM of [true, false]) {
      const h = createHarness({ sectionGameId: '130', pages: [{ body: JSON.stringify({ url: isNMM ? VORTEX_URL : MANUAL_URL }) }] });
      h.hooks.setConfig({ AutoCloseTab: false, ShowAlertsOnError: false });
      const downloads = [];
      h.context.NexusExt.Storage.getSettings = async () => ({});
      h.context.NexusExt.Storage.sendDownloadCommand = async (...args) => { downloads.push(args); return { ok: true }; };
      h.context.NXTK.waitForProtocolHandoff = async () => true;
      h.context.NXTK.bumpTotalDownloads = () => {};
      h.context.NXTK.recordVortexOpenEvent = () => {};
      h.state.pages[0].beforeReply = () => {
        if (changeUrlBeforeNavigationEvent) h.context.location.pathname = '/newvegas/mods/101';
        else h.hooks.invalidateDownloadAttempts();
      };
      assert.equal(await h.hooks.runDownload({ fileId: '200', isNMM }), false, 'an obsolete lookup cannot start');
      assert.equal(h.navigations.length, 0, 'an obsolete signed link cannot open Vortex');
      assert.equal(downloads.length, 0, 'an obsolete signed link cannot start a managed download');
      assert.equal(h.recorded.length, 0, 'leaving the page is not a download error');
    }
  }

  const settingsPending = createHarness({ sectionGameId: '130', pages: [{ body: JSON.stringify({ url: MANUAL_URL }) }] });
  settingsPending.hooks.setConfig({ ShowAlertsOnError: false });
  let resolveSettings;
  let commands = 0;
  settingsPending.context.NexusExt.Storage.getSettings = () => new Promise((resolve) => { resolveSettings = resolve; });
  settingsPending.context.NexusExt.Storage.sendDownloadCommand = async () => { commands++; return { ok: true }; };
  const pending = settingsPending.hooks.runDownload({ fileId: '200', isNMM: false });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(typeof resolveSettings, 'function', 'the managed download is waiting for its settings');
  settingsPending.hooks.invalidateDownloadAttempts();
  resolveSettings({});
  assert.equal(await pending, false);
  assert.equal(commands, 0, 'navigation during the settings lookup cannot send the download command');
  assert.equal(settingsPending.recorded.length, 0);

  // A second deliberate click does not dispose the page or cancel the first file's signed link.
  const concurrent = createHarness({ sectionGameId: '130', pages: [
    { body: JSON.stringify({ url: VORTEX_URL }) },
    { body: JSON.stringify({ url: VORTEX_URL.replace('/files/200?', '/files/201?') }) }
  ] });
  concurrent.hooks.setConfig({ AutoCloseTab: false, ShowAlertsOnError: false });
  concurrent.context.NXTK.waitForProtocolHandoff = async () => true;
  concurrent.context.NXTK.bumpTotalDownloads = () => {};
  concurrent.context.NXTK.recordVortexOpenEvent = () => {};
  const starts = await Promise.all([
    concurrent.hooks.runDownload({ fileId: '200', isNMM: true }),
    concurrent.hooks.runDownload({ fileId: '201', isNMM: true })
  ]);
  assert.deepEqual(starts, [true, true], 'both requested files may start on the current page');
  assert.equal(concurrent.navigations.length, 2);
}

function modPageDetectionTests() {
  const cases = [
    ['https://www.nexusmods.com/newvegas/mods/100', true, 'a mod page is handled'],
    ['https://www.nexusmods.com/newvegas/mods/100/', true, 'a trailing slash must not switch the hooks off'],
    ['https://www.nexusmods.com/newvegas/mods/100?tab=files&file_id=200', true, 'a file page is handled'],
    ['https://www.nexusmods.com/newvegas/mods', false, 'a mod list page is left alone'],
    ['https://www.nexusmods.com/newvegas/collections/abc', false, 'collection pages are left alone']
  ];
  for (const [href, expected, message] of cases) {
    assert.equal(createHarness({ href }).api.isActionablePage(), expected, message);
  }
}

Promise.resolve()
  .then(parserTests)
  .then(modPageDetectionTests)
  .then(downloadFlowTests)
  .then(fileStandingTests)
  .then(apiRouteRecoveryTests)
  .then(removedModFlowTests)
  .then(removedCollectionNoticeTests)
  .then(legacyChromiumVortexTests)
  .then(controlClassificationTests)
  .then(missingLinkTrailTests)
  .then(fileUidTests)
  .then(unreadableRouteTests)
  .then(routeSentBackToThePageTests)
  .then(answeredFilePageTests)
  .then(vortexReadsThePageTests)
  .then(unreadableRouteBoundaries)
  .then(timedOutVortexRouteTests)
  .then(readableVortexRouteTests)
  .then(oneShotNativeVortexTests)
  .then(staleSignedDownloadTests)
  .then(leavingPageTests)
  .then(autoCloseOnlyExtraTabsTests)
  .then(() => console.log('nnw.js parser and fallback behavior OK'))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
