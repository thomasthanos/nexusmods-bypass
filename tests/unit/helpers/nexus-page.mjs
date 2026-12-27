// A Nexus page in jsdom with the extension's content scripts in it, in the order the manifest loads them. The
// scripts are read from the folder the suite runs in, so a suite can also be run against another checkout.
// Nexus and the worker are stand-ins: `answer` replies to every request, and what the page asked, what it told
// the worker and what it showed the person are kept for the suite to check.
import assert from 'node:assert/strict';
import fs from 'node:fs';

let JSDOM;
let VirtualConsole;
try {
  ({ JSDOM, VirtualConsole } = await import('jsdom'));
} catch (_) {
  if (process.env.NXTK_REQUIRE_DOM === '1') {
    console.error('jsdom is required (run npm ci).');
    process.exit(1);
  }
  console.log('Nexus page tests skipped: jsdom is not installed (run npm install).');
  process.exit(0);
}

const SCRIPTS = [
  'src/lib/shared.js',
  'src/lib/selectors.js',
  'src/lib/response-classifier.js',
  'src/lib/download-url-parser.js',
  'src/content/errors.js',
  'src/content/auth.js',
  'src/content/nnw.js',
  'src/content/page-check.js'
];

export const fixture = (name) => fs.readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), 'utf8');
export const MOD_PAGE = 'https://www.nexusmods.com/skyrimspecialedition/mods/12604';
export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function until(check, message, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    assert.ok(Date.now() < deadline, message);
    await wait(10);
  }
}

// speed: how many times faster than real the page's clock and timers run, for waits of seconds and minutes.
export function openPage({ html = fixture('file-page-signed-in.html'), url = `${MOD_PAGE}?tab=files`, settings = {},
  answer = () => new Promise(() => {}), scripts = [], speed = 1, online = true } = {}) {
  const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
  const w = dom.window;
  Object.defineProperty(w.document, 'readyState', { configurable: true, value: 'complete' });
  Object.defineProperty(w.navigator, 'onLine', { configurable: true, get: () => online });
  if (speed !== 1) {
    const [setTimer, setTicker, opened] = [w.setTimeout.bind(w), w.setInterval.bind(w), Date.now()];
    // Finer than a millisecond, which is seconds of the page's time.
    const now = () => performance.timeOrigin + performance.now();
    w.setTimeout = (run, ms = 0, ...rest) => setTimer(run, ms / speed, ...rest);
    w.setInterval = (run, ms = 0, ...rest) => setTicker(run, ms / speed, ...rest);
    w.Date.now = () => opened + Math.round((now() - opened) * speed);
  }
  const page = { w, d: w.document, requests: [], commands: [], shown: [], recorded: [], log: [], listeners: [] };
  w.chrome = {
    runtime: { id: 'test', getURL: (path) => `chrome-extension://test/${path}`, onMessage: { addListener: (listener) => page.listeners.push(listener), removeListener() {} },
      sendMessage: (message) => {
        if (message?.type === 'ERROR_LOG_APPEND') page.recorded.push(message.payload.entry);
        if (message?.type === 'DEBUG_LOG_APPEND') page.log.push(...message.payload.entries);
        return Promise.resolve();
      } },
    storage: { local: { get: (_key, done) => (done ? done({}) : Promise.resolve({})), set: (_value, done) => (done ? done() : Promise.resolve()) },
      onChanged: { addListener() {} } },
    i18n: { getMessage: () => '', getUILanguage: () => 'en' }
  };
  // jsdom does no layout, so "visible" means: not inside a display:none ancestor.
  w.Element.prototype.getClientRects = function () {
    for (let el = this; el; el = el.parentElement) if (w.getComputedStyle(el).display === 'none') return [];
    return [{}];
  };
  w.fetch = async (address, init = {}) => {
    page.requests.push({ url: String(address), method: init.method || 'GET', body: String(init.body || ''), at: w.Date.now() });
    const aborted = new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new w.DOMException('The operation was aborted.', 'AbortError')), { once: true });
    });
    aborted.catch(() => {});
    const reply = await Promise.race([Promise.resolve(answer(String(address), init, page.requests.length)), aborted]);
    if (reply instanceof Error || reply?.name === 'TypeError') throw reply;
    const { status = 200, body = '', headers = {}, finalUrl = String(address) } = reply;
    return { ok: status >= 200 && status < 300, status, url: finalUrl, text: async () => body,
      headers: { get: (name) => Object.entries(headers).find(([key]) => key.toLowerCase() === String(name).toLowerCase())?.[1] ?? null } };
  };
  for (const file of [...SCRIPTS, ...scripts]) w.eval(fs.readFileSync(file, 'utf8'));

  const NexusExt = w.NexusExt;
  // What the person would see: a dialog, a toast, a notice. Each keeps its text or its error's code.
  const say = (kind, text) => { page.shown.push({ kind, text }); return { update: (next) => page.shown.push({ kind, text: next }), dismiss() {} }; };
  NexusExt.UI = {
    showError: (error, options = {}) => { page.shown.push({ kind: 'dialog', text: error.code, error, options }); },
    showStatusToast: (text) => say('toast', text),
    showNotice: ({ title }) => say('notice', title),
    showCloseCountdown: () => () => {},
    nxtkAlert: async (text) => { say('alert', text); }
  };
  NexusExt.Storage = {
    DEFAULTS: w.NXTK.DEFAULTS,
    getSettings: async () => ({ ...w.NXTK.DEFAULTS, AutoStartDownload: false, UseOfficialApi: false, ...settings }),
    sendDownloadCommand: async (type, payload) => { page.commands.push({ type, payload }); return { ok: true, value: { granted: true } }; }
  };
  page.click = (target, init = {}) => {
    const event = new w.MouseEvent('click', { bubbles: true, composed: true, cancelable: true, button: 0, ...init });
    target.dispatchEvent(event);
    return event;
  };
  page.go = (address) => { w.history.pushState({}, '', address); return NexusExt.NNW.onNavigate(); };
  page.add = (markup, parent = w.document.body) => {
    const box = w.document.createElement('div');
    box.innerHTML = markup;
    const node = box.firstElementChild;
    parent.append(node);
    return node;
  };
  page.sent = (type) => page.commands.filter((command) => command.type === type);
  // A message from the worker.
  page.tell = (message) => page.listeners.forEach((listener) => listener(message, { id: 'test' }, () => {}));
  // The steps of the attempts in the debug log (DebugLogs on), as [stage, where the file goes, text].
  page.steps = () => {
    w.NXTK.flushDebugLog();
    return page.log.filter((line) => line.stage).map(({ stage, dest, text }) => [stage, dest, text]);
  };
  page.close = () => w.close();
  return page;
}

// A collection page with a run of its files to Vortex: the requests, the reading of links, the waits and the errors
// are the real ones, only the deck is a stand-in. What the deck would write is kept in page.logs, and how the run
// ended in page.outcome.
export function openCollection({ files = 2, ...options } = {}) {
  const page = openPage({ url: 'https://www.nexusmods.com/games/skyrimspecialedition/collections/abc123',
    html: '<!doctype html><title>Collection</title><div id="mainContent"><h1>Collection</h1></div>', scripts: ['src/content/ndc.js'], ...options });
  const { NexusExt, NXTK } = page.w;
  Object.assign(NexusExt.Storage, { getHistory: async () => ({}), addHistoryEntry: async () => ({}), completeHistoryType: async () => ({}),
    getRateLimit: async () => null, saveRateLimit() {} });
  NexusExt.UI.showRunSummary = (summary) => { page.summary = summary; };
  NXTK.createNxmPromptGate = null;
  const ndc = page.ndc = new NexusExt.NDC('skyrimspecialedition', 'abc123');
  Object.assign(ndc, { checkVortexOpens: false, pauseBetweenDownload: 0 });
  Object.assign(page, { logs: [], outcome: '' });
  const note = (text) => { page.logs.push(String(text)); return null; };
  ndc.ui = { progress: 0, modsCount: 0, log: note, logText: note, setDownloadStatus: (status) => { page.status = status; },
    startDownload: (total) => { ndc.ui.modsCount = total; }, incrementProgress: () => { ndc.ui.progress += 1; },
    endDownload: (outcome) => { page.outcome = outcome; } };
  page.mods = Array.from({ length: files }, (_, i) => ({ fileId: 101 + i, file: { fileId: 101 + i, name: `File ${101 + i}.7z`, size: 4000,
    url: `https://www.nexusmods.com/skyrimspecialedition/mods/${201 + i}?tab=files&file_id=${101 + i}`,
    mod: { name: `Mod ${201 + i}`, modId: 201 + i, game: { id: 1704, domainName: 'skyrimspecialedition' } } } }));
  page.run = () => ndc.downloadMods(page.mods, 'all');
  return page;
}

// The page of one file as a signed-in person gets it, with the link its Vortex button has.
export function vortexPage(fileId, modId = 12604) {
  const link = `nxm://skyrimspecialedition/mods/${modId}/files/${fileId}?key=k&expires=${Math.round(Date.now() / 1000) + 86400}&user_id=7`;
  return `<div id="section"><mod-file-download file-id="${fileId}" download-url="${link.replace(/&/g, '&amp;')}"></mod-file-download></div>`;
}

export const FILE_LINK = 'https://cf-files.nexus-cdn.com/1704/12604/SkyUI_5_2_SE-12604-5-2SE.7z?md5=a&expires=1';
// What Nexus's download generator answers with a link in it, and nothing for any other address.
export const generatorAnswer = (url) => (url.includes('GenerateDownloadUrl') ? { body: JSON.stringify({ url: FILE_LINK }) } : { status: 404 });
