// The extension's own scripts in a jsdom page, with the browser's side faked: storage a test can seed, read and
// change from "another tab", messages it can answer, the tabs that were asked for and the times the page was left.
import fs from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';

export const read = (file) => fs.readFileSync(file, 'utf8');
export const tick = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));

export function browserPage({
  html = '<!doctype html><body></body>',
  url = 'https://www.nexusmods.com/games/skyrimspecialedition/collections/abc',
  id = 'unpackedcopyaaaaaaaaaaaaaaaaaaaa',
  manifest = {},
  store = {},
  answer = () => undefined,
  locale = 'en'
} = {}) {
  const en = JSON.parse(read('src/_locales/en/messages.json'));
  // Each catalogue names its own language, for the lang of what is written in it.
  const messages = { uiLang: { message: locale }, ...JSON.parse(read(`src/_locales/${locale}/messages.json`)) };
  // jsdom cannot navigate: it reports each location change or reload instead.
  const left = [];
  const virtualConsole = new VirtualConsole().forwardTo(console, { jsdomErrors: 'none' });
  virtualConsole.on('jsdomError', (error) => {
    if (error.type === 'not-implemented' && /navigation/.test(error.message)) left.push(error.message);
    else console.error(error.cause?.stack || error.message);
  });
  const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole });
  const w = dom.window;
  const kept = structuredClone(store);
  const written = [];
  const sent = [];
  const tabs = [];
  const listeners = [];
  // As the browser does it: every page hears of a change, the one that wrote it too.
  const write = (values) => {
    const changes = Object.fromEntries(Object.entries(values).map(([key, newValue]) => [key, { oldValue: kept[key], newValue }]));
    Object.assign(kept, structuredClone(values));
    for (const listener of listeners) listener(changes, 'local');
  };
  w.open = (address) => { tabs.push(address); };
  w.chrome = {
    runtime: {
      id, lastError: null,
      getURL: (path) => `chrome-extension://${id}/${path}`,
      getManifest: () => ({ version: '4.1.8', ...manifest }),
      sendMessage: (message, callback) => {
        sent.push(message);
        const reply = answer(message) || { ok: false, error: 'fixture' };
        callback?.(reply);
      }
    },
    tabs: { create: ({ url: address }, callback) => { tabs.push(address); callback?.(); } },
    storage: {
      local: {
        get: (keys, callback) => callback(structuredClone(Object.fromEntries([].concat(keys).filter((key) => key in kept).map((key) => [key, kept[key]])))),
        set: (values, callback) => { written.push(...Object.keys(values)); write(values); callback?.(); }
      },
      onChanged: { addListener: (listener) => listeners.push(listener), removeListener: (listener) => listeners.splice(listeners.indexOf(listener) >>> 0, 1) }
    },
    i18n: {
      getMessage: (key, args = []) => (messages[key]?.message || en[key]?.message || '').replace(/\$(\d+)/g, (_, n) => [].concat(args)[Number(n) - 1] || ''),
      getUILanguage: () => locale
    }
  };
  return {
    w, d: w.document, store: kept, written, sent, tabs, listeners, left,
    load: (...files) => files.forEach((file) => w.eval(read(file))),
    // Another tab, or the worker, writes.
    writeElsewhere: write,
    close: () => dom.window.close()
  };
}

export const COLLECTION_SCRIPTS = ['src/lib/shared.js', 'src/content/storage.js', 'src/content/ui.js', 'src/content/errors.js', 'src/content/ndc.js', 'src/content/ui-collection.js'];
