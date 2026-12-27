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
    const [setTimer, setTicker, now, opened] = [w.setTimeout.bind(w), w.setInterval.bind(w), w.Date.now.bind(w.Date), Date.now()];
    w.setTimeout = (run, ms = 0, ...rest) => setTimer(run, ms / speed, ...rest);
    w.setInterval = (run, ms = 0, ...rest) => setTicker(run, ms / speed, ...rest);
    w.Date.now = () => opened + Math.round((now() - opened) * speed);
  }
  const page = { w, d: w.document, requests: [], commands: [], shown: [], recorded: [], log: [] };
  w.chrome = {
    runtime: { id: 'test', getURL: (path) => `chrome-extension://test/${path}`, onMessage: { addListener() {} },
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
    page.requests.push({ url: String(address), method: init.method || 'GET', body: String(init.body || '') });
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
  // The steps of the attempts in the debug log (DebugLogs on), as [stage, where the file goes, text].
  page.steps = () => {
    w.NXTK.flushDebugLog();
    return page.log.filter((line) => line.stage).map(({ stage, dest, text }) => [stage, dest, text]);
  };
  page.close = () => w.close();
  return page;
}

export const FILE_LINK = 'https://cf-files.nexus-cdn.com/1704/12604/SkyUI_5_2_SE-12604-5-2SE.7z?md5=a&expires=1';
// What Nexus's download generator answers with a link in it, and nothing for any other address.
export const generatorAnswer = (url) => (url.includes('GenerateDownloadUrl') ? { body: JSON.stringify({ url: FILE_LINK }) } : { status: 404 });
