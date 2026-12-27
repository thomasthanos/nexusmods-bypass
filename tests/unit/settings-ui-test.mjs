// Real settings modal + storage + shared helpers. Only browser APIs are supplied by the fixture.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { COLLECTION_SCRIPTS, browserPage } from './helpers/browser-page.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const en = JSON.parse(fs.readFileSync(path.join(root, 'src/_locales/en/messages.json'), 'utf8'));
const tick = () => new Promise((resolve) => setTimeout(resolve, 15));

function fixture(locale = 'en', { userAgent = '', html = '<!doctype html><body><button id="opener">Settings</button></body>' } = {}) {
  const dom = new JSDOM(html, {
    url: 'https://www.nexusmods.com/skyrimspecialedition/mods/1', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const w = dom.window;
  if (userAgent) Object.defineProperty(w.navigator, 'userAgent', { value: userAgent, configurable: true });
  const observers = [];
  const NativeObserver = w.MutationObserver;
  w.MutationObserver = class extends NativeObserver {
    constructor(callback) { super(callback); observers.push(this); }
  };
  const store = {};
  // Each catalogue names its own language, for the lang of what is written in it.
  const messages = { uiLang: { message: locale }, ...JSON.parse(fs.readFileSync(path.join(root, `src/_locales/${locale}/messages.json`), 'utf8')) };
  w.chrome = {
    runtime: {
      id: 'settings-test', lastError: null, getManifest: () => ({ version: '3.1.0' }),
      sendMessage: (message, callback) => {
        if (message.type === 'SETTINGS_PATCH' || message.type === 'SETTINGS_RESET') {
          const next = message.type === 'SETTINGS_RESET' ? { ...w.NXTK.DEFAULTS }
            : { ...w.NXTK.DEFAULTS, ...store.nxtk_settings, ...message.payload.patch };
          store.nxtk_settings = next;
          callback({ ok: true, value: next });
        } else callback({ ok: false, error: 'fixture does not load optional bundles' });
      }
    },
    storage: {
      local: {
        get: (key, callback) => callback({ [key]: store[key] }),
        set: (values, callback) => { Object.assign(store, values); callback?.(); }
      }, onChanged: { addListener() {} }
    },
    i18n: {
      getMessage: (key, args = []) => (messages[key]?.message || en[key]?.message || '').replace(/\$(\d+)/g, (_, n) => args[Number(n) - 1] || ''),
      getUILanguage: () => locale
    }
  };
  for (const file of ['src/lib/shared.js', 'src/content/storage.js', 'src/content/ui.js', 'src/content/ui-settings.js']) {
    w.eval(fs.readFileSync(path.join(root, file), 'utf8'));
  }
  const modal = () => w.document.querySelector('#nxtk-settings-modal .nxtk-modal');
  return { w, store, modal, close: () => { observers.forEach((o) => o.disconnect()); dom.window.close(); } };
}

async function popupRegressionTests() {
  const html = fs.readFileSync(path.join(root, 'src/popup/popup.html'), 'utf8');
  for (const failFirst of [true, false]) {
    const f = fixture('el', { html });
    try {
      const pending = [];
      const send = f.w.chrome.runtime.sendMessage;
      f.w.chrome.runtime.sendMessage = (message, callback) => {
        if (message.type === 'SETTINGS_PATCH') {
          pending.push((ok) => ok ? send(message, callback) : callback({ ok: false, error: 'write-rejected' }));
        } else send(message, callback);
      };
      f.w.eval(fs.readFileSync(path.join(root, 'src/popup/popup.js'), 'utf8'));
      await tick();
      const input = f.w.document.querySelector('[data-key="ForceEnglish"]');
      const change = (checked) => {
        input.checked = checked;
        input.dispatchEvent(new f.w.Event('change', { bubbles: true }));
      };
      change(true);
      change(false);
      await tick();
      assert.equal(pending.length, 1, 'popup writes wait for the previous reply');
      pending.shift()(!failFirst);
      await tick();
      assert.equal(input.checked, false, 'an older reply preserves the newer visible choice');
      assert.equal(pending.length, 1, 'the next choice is saved after the first settles');
      pending.shift()(failFirst);
      await tick();
      const expected = !failFirst;
      assert.equal(input.checked, expected, 'the final switch matches the last successfully saved value');
      assert.equal(f.store.nxtk_settings.ForceEnglish, expected);
      assert.equal(f.w.document.documentElement.lang, expected ? 'en' : 'el', 'language metadata follows the saved setting');
    } finally { f.close(); }
  }
  console.log('Popup settings regressions OK: ordered saves, rejected writes and language metadata');
}

// The popup's background-download list refreshes every 2 s. Its rows are updated where they are: a Stop
// being pressed or focused when the list was drawn again lost the click or the focus.
async function popupQueueRowTests() {
  const html = fs.readFileSync(path.join(root, 'src/popup/popup.html'), 'utf8');
  const f = fixture('en', { html });
  try {
    let jobs = [{ jobId: 'job-1', label: 'Big collection', index: 3, total: 40, status: 'running' }];
    const stopped = [];
    const send = f.w.chrome.runtime.sendMessage;
    f.w.chrome.runtime.sendMessage = (message, callback) => {
      if (message.type === 'NDC_QUEUE_LIST') return callback({ ok: true, value: jobs.map((job) => ({ ...job })) });
      if (message.type === 'NDC_QUEUE_STOP') {
        stopped.push(message.payload.jobId);
        jobs = [];
        return callback({ ok: true, value: true });
      }
      return send(message, callback);
    };
    f.w.eval(fs.readFileSync(path.join(root, 'src/popup/popup.js'), 'utf8'));
    await tick();
    const list = f.w.document.getElementById('popupQueueList');
    const row = list.querySelector('.popup-queue-row');
    assert.ok(row, 'a running collection is listed');
    assert.equal(f.w.document.getElementById('popupQueues').hidden, false);
    const stop = row.querySelector('button');
    const named = stop.getAttribute('aria-labelledby').split(' ').map((id) => f.w.document.getElementById(id).textContent).join(' ');
    assert.equal(named, 'Stop Big collection', 'the button says which collection it stops');
    stop.focus();
    jobs[0].index = 4;
    await new Promise((resolve) => setTimeout(resolve, 2150));
    assert.equal(list.querySelector('.popup-queue-row'), row, 'the same row is kept across refreshes');
    assert.match(row.querySelector('.popup-queue-progress').textContent, /4/, 'with the new progress');
    assert.equal(f.w.document.activeElement, stop, 'and Stop keeps the focus');
    // A run that paused itself says why here too, or it looks like a pause the person chose and forgot.
    Object.assign(jobs[0], { status: 'paused', pausedFor: 'rate_limited' });
    await new Promise((resolve) => setTimeout(resolve, 2150));
    assert.match(row.querySelector('.popup-queue-progress').textContent, /^4 of 40 mods · Paused: Nexus Mods keeps asking to slow down/);
    stop.click();
    await tick();
    assert.deepEqual(stopped, ['job-1'], 'Stop stops that collection');
    assert.equal(list.children.length, 0, 'and the list empties once it has stopped');
    assert.equal(f.w.document.getElementById('popupQueues').hidden, true);
  } finally { f.close(); }
  console.log('Popup queue rows OK: updated in place, focus and clicks kept');
}

async function onboardingRegressionTests() {
  const html = fs.readFileSync(path.join(root, 'src/onboarding/welcome.html'), 'utf8');
  const f = fixture('en', { html });
  try {
    const pending = [];
    f.w.chrome.storage.local.get = (key, callback) => pending.push(() => callback({ [key]: { ...f.w.NXTK.DEFAULTS, DownloadFolder: 'Old folder' } }));
    f.w.eval(fs.readFileSync(path.join(root, 'src/onboarding/welcome.js'), 'utf8'));
    const form = f.w.document.getElementById('setupForm');
    const browser = form.querySelector('[name="method"][value="browser"]');
    browser.checked = true;
    browser.dispatchEvent(new f.w.Event('change', { bubbles: true }));
    const folder = f.w.document.getElementById('setupFolder');
    folder.value = 'New folder';
    folder.dispatchEvent(new f.w.Event('input', { bubbles: true }));
    const closeTab = f.w.document.getElementById('setupCloseTab');
    closeTab.checked = false;
    closeTab.dispatchEvent(new f.w.Event('change', { bubbles: true }));
    pending.forEach((release) => release());
    assert.equal(browser.checked, true, 'late onboarding settings never reset a method the user chose');
    assert.equal(folder.value, 'New folder', 'late onboarding settings preserve a folder already being typed');
    assert.equal(closeTab.checked, false, 'late onboarding settings preserve the user\'s close-tab choice');
    form.dispatchEvent(new f.w.Event('submit', { bubbles: true, cancelable: true }));
    await tick();
    assert.equal(f.store.nxtk_settings.NDC_downloadMethod, 1);
    assert.equal(f.store.nxtk_settings.DownloadFolder, 'New folder', 'Save uses the user\'s choices rather than the late prefill');
    console.log('Onboarding late-prefill regression OK');
  } finally { f.close(); }
}

async function collectionUpdateFolderTests() {
  const f = fixture();
  try {
    for (const file of ['src/content/errors.js', 'src/content/ndc.js', 'src/content/ui-collection.js']) {
      f.w.eval(fs.readFileSync(path.join(root, file), 'utf8'));
    }
    const ndc = new f.w.NexusExt.NDC('skyrimspecialedition', 'collection', 3);
    ndc.collectionName = 'Page collection';
    ndc.loadedRevision = { number: 3 };
    ndc.fetchRevisions = async () => [3, 54].map(revisionNumber => ({ revisionNumber, totalSize: 1024, createdAt: '2026-01-01' }));
    ndc.fetchMods = async (_slug, revision) => ({ revisionNumber: revision, collection: { name: 'Updated collection' },
      modFiles: revision === 3 ? [] : [{ fileId: 46, file: { fileId: 46, name: 'Archive.7z', mod: { modId: 46, name: 'Mod' } } }] });
    let requested;
    ndc.downloadMods = async (mods, type, options) => { requested = { mods, type, options }; };
    const deck = f.w.NexusExt.UI.createControlDeck(ndc);
    f.w.document.body.appendChild(deck);
    deck.querySelector('#nxtk-update-collection').click();
    await tick();
    const select = (id, value) => {
      const input = f.w.document.getElementById(id);
      input.value = value;
      input.dispatchEvent(new f.w.Event('change', { bubbles: true }));
    };
    select('nxtk-rev-current', '3');
    select('nxtk-rev-new', '54');
    await tick();
    f.w.document.getElementById('nxtk-do-update').click();
    await tick();
    assert.equal(requested.mods.length, 1);
    assert.equal(requested.options.collection.name, 'Updated collection');
    assert.equal(requested.options.collection.revision, 54, 'updates use their target revision, not the page revision');
    assert.equal(ndc.loadedRevision.number, 3, 'the comparison cannot rename a subsequent page run');
  } finally { f.close(); }
  console.log('Collection update destination uses the compared target revision OK');
}

async function collectionSelectionRegressionTests() {
  const cases = [
    { label: 'ASCII', names: ['Alpha package', 'Beta package'], uris: ['alpha-package-1.7z', 'beta-package-2.7z'], imported: 'alpha-package-1.7z' },
    { label: 'Greek', names: ['Άλφα', 'Βήτα'], uris: ['Άλφα-1234.7z', 'Βήτα-1234.7z'], imported: 'Άλφα-1234.7z' },
    { label: 'Japanese/Korean', names: ['日本語', '한국어'], uris: ['日本語-1234.7z', '한국어-1234.7z'], imported: '日本語-1234.7z' },
    { label: 'canonical Unicode', names: ['Café', 'Other'], uris: ['Cafe\u0301-1234.7z', 'Other-5678.7z'], imported: 'Café-1234.7z' }
  ];
  for (const entry of cases) {
    const f = fixture();
    try {
      for (const file of ['src/content/errors.js', 'src/content/ndc.js', 'src/content/ui-collection.js']) {
        f.w.eval(fs.readFileSync(path.join(root, file), 'utf8'));
      }
      const ndc = new f.w.NexusExt.NDC('skyrimspecialedition', 'abc');
      ndc.mods.all = [
        { fileId: 101, file: { fileId: 101, name: entry.names[0], uri: entry.uris[0], size: 1024, mod: { modId: 1, name: 'Alpha' } } },
        { fileId: 102, file: { fileId: 102, name: entry.names[1], uri: entry.uris[1], size: 1024, mod: { modId: 2, name: 'Beta' } } }
      ];
      ndc.mods.mandatory = ndc.mods.all;
      const deck = f.w.NexusExt.UI.createControlDeck(ndc);
      f.w.document.body.appendChild(deck);
      deck.querySelector('#nxtk-select-mods').click();
      await tick();
      const picker = f.w.document.getElementById('nxtk-select-modal');
      picker.querySelector('#nxtk-sel-all').click();
      assert.equal(picker.querySelectorAll('.nxtk-mod-item.nxtk-selected').length, 2);
      let input;
      const click = f.w.HTMLInputElement.prototype.click;
      f.w.HTMLInputElement.prototype.click = function () { if (this.type === 'file') input = this; else click.call(this); };
      picker.querySelector('#nxtk-import-dl-mods').click();
      Object.defineProperty(input, 'files', { value: [{ name: entry.imported }] });
      input.dispatchEvent(new f.w.Event('change'));
      await tick();
      const selected = [...picker.querySelectorAll('.nxtk-mod-item.nxtk-selected')].map((row) => row.dataset.fileId);
      assert.deepEqual(selected, ['102'], `${entry.label}: importing an archive removes only that file, preserving different names with the same numeric suffix`);
      assert.match(f.w.document.querySelector('.nxtk-alert-modal').textContent, /Selected 1 mod/);
      let historyPatch;
      f.w.NexusExt.Storage.mergeCollectionHistory = async (payload) => { historyPatch = payload; };
      deck.querySelector('#nxtk-import-mods').click();
      Object.defineProperty(input, 'files', { value: [{ name: entry.imported }] });
      input.dispatchEvent(new f.w.Event('change'));
      await tick();
      assert.deepEqual([...historyPatch.lists.all], [101], `${entry.label}: only the archive actually imported is marked downloaded in history`);
    } finally { f.close(); }
  }
  console.log('Collection downloaded-file selection regressions OK: ASCII, Unicode identity and canonical normalization');
}

// QA on 2026-11-01: "Import downloaded mods" matched 44 of a collection's 53 files, all 53 on disk. A newer
// Nexus file's API uri is a content address (d6/87/9c/<uuid>), not its name, so it matched by its file name
// followed by digits only. 3.3.7 saved such a file as "<mod name>-<file id>", and a mod's name is often not
// its file's ("…Dual Wield Normal and Power Attacks" for the file "…Dual Wield Attacks"); Nexus's own
// name, "<file name>-<mod id>-<version>-<time>", has letters in many versions ("1-0a").
async function importRecognizesSavedNamesTests() {
  const f = fixture();
  try {
    for (const file of ['src/content/errors.js', 'src/content/ndc.js', 'src/content/ui-collection.js']) {
      f.w.eval(fs.readFileSync(path.join(root, file), 'utf8'));
    }
    const ndc = new f.w.NexusExt.NDC('skyrimspecialedition', 'verolevi');
    const mod = (fileId, name, uri, modId, modName) => ({ fileId, file: { fileId, name, uri, size: 1024, mod: { modId, name: modName } } });
    ndc.mods.all = [
      mod(798362, 'Vanargand Animations - Dual Wield Attacks', 'd6/87/9c/d6879c21-5ebd-4d6f-b8cc-7756784d7d65', 59737,
        'Vanargand Animations - Dual Wield Normal and Power Attacks'),
      mod(794557, 'Goetia Animations - Sneak Magic', '24/cf/bb/24cfbb67-3a72-43ca-9371-e1ed2be5e4f4', 68005, 'Goetia Animations'),
      mod(51507, 'Conditional Armor Type Animations', 'Conditional Armor Type Animations-51507-1-3c-1687702364.7z', 51507, 'CATA')
    ];
    ndc.mods.mandatory = ndc.mods.all;
    const deck = f.w.NexusExt.UI.createControlDeck(ndc);
    f.w.document.body.appendChild(deck);
    let input;
    const click = f.w.HTMLInputElement.prototype.click;
    f.w.HTMLInputElement.prototype.click = function () { if (this.type === 'file') input = this; else click.call(this); };
    let historyPatch;
    f.w.NexusExt.Storage.mergeCollectionHistory = async (payload) => { historyPatch = payload; };
    deck.querySelector('#nxtk-import-mods').click();
    Object.defineProperty(input, 'files', { value: [
      { name: 'Vanargand Animations - Dual Wield Normal and Power Attacks-798362.zip' },
      { name: 'Goetia Animations - Sneak Magic-68005-1-0a-1745000000.7z' },
      { name: 'Conditional Armor Type Animations-51507-1-3c-1687702364.7z' },
      { name: 'Goetia Animations - Sneak Magic-99999-1-0a-1745000000.7z' },
      { name: 'Some Other Mod-123.zip' }
    ].map((entry) => ({ ...entry })) });
    input.dispatchEvent(new f.w.Event('change'));
    await tick();
    assert.deepEqual([...historyPatch.lists.all], [798362, 794557, 51507], 'each collection file by the name it was saved under');
    const alert = f.w.document.querySelector('.nxtk-alert-modal').textContent;
    assert.match(alert, /Imported 3 of 3/);
    assert.match(alert, /2 selected files did not match/, 'another mod\'s file of the same name is not this one');
  } finally { f.close(); }
  console.log('Import: names 3.3.7 and Nexus give a file are recognized OK');
}

// Issue #42: Import took 187 of a collection's 350 files. 4.0.0 and 4.0.1 in Firefox saved the other 163, all
// newer files, under the uuid of their content address with no extension (all seven names the reporter
// listed are such a file's uri, checked on 2026-11-03), and the picker's list of archive types hid them.
// The alert also said "0 selected files did not match this collection."
async function importRecognizesFirefoxUuidNamesTests() {
  const f = fixture();
  try {
    for (const file of ['src/content/errors.js', 'src/content/ndc.js', 'src/content/ui-collection.js']) {
      f.w.eval(fs.readFileSync(path.join(root, file), 'utf8'));
    }
    const ndc = new f.w.NexusExt.NDC('cyberpunk2077', 'iszwwe');
    const mod = (fileId, name, uri, modId) => ({ fileId, file: { fileId, name, uri, size: 1024, mod: { modId, name } } });
    ndc.mods.all = [
      mod(154001, 'Immersive Rippers', '18/95/57/1895579d-e5d5-4f87-9ed6-75c5fdccd000', 7064),
      mod(154002, 'Cyber Enemies', '0b/7a/9a/0b7a9aff-7395-4cc8-af40-f1dce05808c2', 30585),
      mod(154003, 'Radio Hosts Fix', 'fe/78/5a/fe785a05-122b-4a0a-841f-1cd942027f03', 16643),
      mod(113323, 'Immersive Food Vendors - Dogtown', 'Immersive Food Vendors - Dogtown-10393-1-2-1-1752182391.zip', 10393),
      mod(154004, 'Time Dilation Overhaul', '72/d5/6a/72d56a15-b144-40ec-98c7-61efffa19958', 4931)
    ];
    ndc.mods.mandatory = ndc.mods.all;
    const deck = f.w.NexusExt.UI.createControlDeck(ndc);
    f.w.document.body.appendChild(deck);
    let input;
    const click = f.w.HTMLInputElement.prototype.click;
    f.w.HTMLInputElement.prototype.click = function () { if (this.type === 'file') input = this; else click.call(this); };
    let historyPatch;
    f.w.NexusExt.Storage.mergeCollectionHistory = async (payload) => { historyPatch = payload; };
    deck.querySelector('#nxtk-import-mods').click();
    assert.equal(input.accept, '', 'the picker lists files with no extension too');
    Object.defineProperty(input, 'files', { value: [
      { name: '1895579d-e5d5-4f87-9ed6-75c5fdccd000' },
      { name: '0b7a9aff-7395-4cc8-af40-f1dce05808c2(1)' },
      { name: 'fe785a05-122b-4a0a-841f-1cd942027f03.zip' },
      { name: 'Immersive Food Vendors - Dogtown-10393-1-2-1-1752182391.Zip' }
    ] });
    input.dispatchEvent(new f.w.Event('change'));
    await tick();
    assert.deepEqual([...historyPatch.lists.all], [154001, 154002, 154003, 113323],
      'a file saved under its uuid, a "(1)" copy, one given ".zip" by hand, and one under its name');
    const alert = f.w.document.querySelector('.nxtk-alert-modal').textContent;
    assert.match(alert, /Imported 4 of 5/);
    assert.doesNotMatch(alert, /did not match/, 'no line about files that did not match when every one did');
    assert.doesNotMatch(alert, /not mod archives/, 'a uuid name is not skipped as something else');

    f.w.document.querySelector('.nxtk-alert-modal')?.remove();
    deck.querySelector('#nxtk-import-mods').click();
    Object.defineProperty(input, 'files', { value: [
      { name: '72d56a15-b144-40ec-98c7-61efffa19958' },
      { name: '00000000-0000-4000-8000-000000000000' },
      { name: 'notes.txt' }
    ] });
    input.dispatchEvent(new f.w.Event('change'));
    await tick();
    assert.deepEqual([...historyPatch.lists.all], [154004], 'another uuid is no file of this collection');
    const second = f.w.document.querySelector('.nxtk-alert-modal').textContent;
    assert.match(second, /1 selected file did not match/);
    assert.match(second, /not mod archives were skipped/);
  } finally { f.close(); }
  console.log('Import: files Firefox saved under their uuid are recognized OK');
}

// QA on 2026-11-01: the deck's menu button had no accessible name, and a closed menu's items stayed in the
// accessibility tree (only made transparent), where screen readers and automation still found them.
async function deckMenuAccessibilityTests() {
  for (const locale of ['en', 'el']) {
    const messages = JSON.parse(fs.readFileSync(path.join(root, `src/_locales/${locale}/messages.json`), 'utf8'));
    const say = (key) => (messages[key] || en[key])?.message;
    const f = fixture(locale);
    try {
      for (const file of ['src/content/errors.js', 'src/content/ndc.js', 'src/content/ui-collection.js']) {
        f.w.eval(fs.readFileSync(path.join(root, file), 'utf8'));
      }
      const ndc = new f.w.NexusExt.NDC('skyrimspecialedition', 'menus');
      const deck = f.w.NexusExt.UI.createControlDeck(ndc);
      f.w.document.body.appendChild(deck);
      const toggle = deck.querySelector('#nxtk-menu-toggle');
      assert.ok(say('ariaMoreDownloadOptions'), 'the label is a message of its own');
      assert.equal(toggle.getAttribute('aria-label'), say('ariaMoreDownloadOptions'), `${locale}: the menu button is named`);
      const menu = () => f.w.document.getElementById('nxtk-dl-menu');
      assert.ok(menu().hasAttribute('inert'), `${locale}: a closed menu is out of reach`);
      toggle.click();
      await tick();
      assert.ok(menu().classList.contains('nxtk-open'));
      assert.ok(!menu().hasAttribute('inert'), 'an open one is not');
      toggle.click();
      await tick();
      assert.ok(menu().hasAttribute('inert'), 'and closed again, it is out of reach again');
      deck.querySelector('#nxtk-select-mods').click();
      await tick();
      const options = f.w.document.getElementById('nxtk-sel-opts-toggle');
      assert.equal(options.getAttribute('aria-label'), say('ariaSelectionOptions'), `${locale}: the picker's options button is named`);
      assert.ok(f.w.document.getElementById('nxtk-sel-opts-menu').hasAttribute('inert'), 'its closed menu is out of reach too');
    } finally { f.close(); }
  }
  console.log('Deck menus: named buttons, closed menus out of reach (en, el) OK');
}

// The end-of-run card. A browser run's files were downloaded, not sent; and the collection's files that are
// not on Nexus are listed, an off-site one linked to its page (never a non-web link), a bundled one with
// where it comes from. A Vortex run's card keeps "sent" and has no such list when there is none.
async function runSummaryTests() {
  for (const locale of ['en', 'el']) {
    const messages = JSON.parse(fs.readFileSync(path.join(root, `src/_locales/${locale}/messages.json`), 'utf8'));
    const say = (key, args = []) => (messages[key] || en[key]).message.replace(/\$(\d+)/g, (_, n) => args[Number(n) - 1]);
    const f = fixture(locale);
    try {
      for (const file of ['src/content/errors.js', 'src/content/ndc.js', 'src/content/ui-collection.js']) {
        f.w.eval(fs.readFileSync(path.join(root, file), 'utf8'));
      }
      const card = () => f.w.document.querySelector('.nxtk-run-summary-modal');
      f.w.NexusExt.UI.showRunSummary({
        method: 'browser',
        sent: [{ name: 'A.7z', pageUrl: '' }],
        skipped: [],
        failed: [],
        offNexus: [
          { name: 'Mod Update Menu', kind: 'offsite', url: 'https://forums.stardewvalley.net/threads/unofficial-mod-updates.2096/' },
          { name: 'Translation bundle', kind: 'bundled', url: '' },
          { name: 'Sneaky', kind: 'offsite', url: 'javascript:alert(1)' }
        ]
      });
      await tick();
      assert.equal(card().querySelector('.nxtk-modal-subtitle').textContent, say('summaryCountsDownloaded', ['1', '0', '0']), `${locale}: counted as downloaded`);
      assert.match(card().querySelector('.nxtk-summary-sent summary').textContent, new RegExp(say('summaryDownloaded')));
      const offNexus = card().querySelector('.nxtk-summary-offnexus');
      assert.ok(offNexus?.open, `${locale}: the files not on Nexus are listed, open`);
      assert.match(offNexus.querySelector('summary').textContent, new RegExp(`3\\s+${say('summaryOffNexus')}`));
      const [site, bundle, sneaky] = offNexus.querySelectorAll('li');
      const link = site.querySelector('a');
      assert.equal(link?.href, 'https://forums.stardewvalley.net/threads/unofficial-mod-updates.2096/');
      assert.equal(link.target, '_blank');
      assert.match(link.rel, /noopener/);
      assert.match(site.textContent, new RegExp(say('summaryOffsiteNote')));
      assert.equal(bundle.querySelector('a'), null);
      assert.match(bundle.textContent, new RegExp(say('summaryBundledNote').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      assert.equal(sneaky.querySelector('a'), null, `${locale}: a link that is not a web page is not a link`);
      card().querySelector('.nxtk-modal-close').click();
      await tick();

      f.w.NexusExt.UI.showRunSummary({ method: 'vortex', sent: [{ name: 'A.7z', pageUrl: '' }], skipped: [], failed: [] });
      await tick();
      assert.equal(card().querySelector('.nxtk-modal-subtitle').textContent, say('summaryCounts', ['1', '0', '0']), `${locale}: a Vortex run sent its files`);
      assert.equal(card().querySelector('.nxtk-summary-offnexus'), null);
      assert.equal(card().querySelector('[data-summary-collection]'), null, 'no collection to add: no button');
      card().querySelector('.nxtk-modal-close').click();
      await tick();

      // Diagnostics #27: a run whose downloads were canceled in the browser says what to do, in words.
      const note = f.w.NexusExt.Errors.toLogMessage({ code: 'canceled_in_browser' });
      assert.equal(note, `${say('errCanceledInBrowserMsg')} ${say('errCanceledInBrowserFix')}`);
      f.w.NexusExt.UI.showRunSummary({ method: 'browser', sent: [], failed: [], note, skipped: [{ name: 'A.7z', pageUrl: '', reason: say('logSkipReasonCanceled') }] });
      await tick();
      assert.equal(card().querySelector('.nxtk-summary-body').firstElementChild.textContent, note, `${locale}: ahead of the list of files`);
      assert.match(card().querySelector('.nxtk-summary-skipped li').textContent, new RegExp(`^A\\.7z ${say('logSkipReasonCanceled')}$`));
      card().querySelector('.nxtk-modal-close').click();
      await tick();

      let added = 0;
      f.w.NexusExt.UI.showRunSummary({ method: 'vortex', sent: [{ name: 'A.7z', pageUrl: '' }], skipped: [], failed: [] }, { onAddCollection: () => { added += 1; } });
      await tick();
      const add = card().querySelector('[data-summary-collection]');
      assert.equal(add.textContent, say('summaryAddCollection'), `${locale}: the collection can be added (discussion #64)`);
      assert.match(card().textContent, new RegExp(say('summaryAddCollectionHelp').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      add.click();
      assert.equal(added, 1);
      assert.ok(card(), 'the card stays open: the files may still be on their way');
    } finally { f.close(); }
  }
  console.log('Run summary: downloaded vs sent, and files not on Nexus (en, el) OK');
}

// Issue #62: Firefox's page that asks for the file-name permission shows once, and a person who closed it had
// no way back but the add-on's permissions. Downloads → Browser downloads now says where things stand and
// asks again; in a browser that names files itself the row stays hidden.
async function fileNamesRowTests() {
  for (const [status, expected] of [
    [{ needed: true, granted: false, askedAt: 1 }, 'missing'],
    [{ needed: true, granted: true, askedAt: 1 }, 'allowed'],
    [{ needed: false, granted: false, askedAt: 0 }, 'hidden']
  ]) {
    const f = fixture('en');
    const sent = [];
    const original = f.w.chrome.runtime.sendMessage;
    f.w.chrome.runtime.sendMessage = (message, callback) => {
      if (message.type === 'CDN_NAME_STATUS') return callback({ ok: true, value: status });
      if (message.type === 'OPEN_CDN_NAME_ACCESS') { sent.push(message.type); return callback({ ok: true, value: true }); }
      return original(message, callback);
    };
    try {
      await f.w.NexusExt.UIKit.settings.open();
      await tick();
      const row = f.modal().querySelector('[data-file-names]');
      assert.ok(row, 'the row is in Browser downloads');
      assert.ok(row.closest('[data-settings-details="browser"]'));
      const allow = row.querySelector('[data-file-names-allow]');
      if (expected === 'hidden') {
        assert.equal(row.hidden, true, 'Chromium names files itself: no row');
      } else if (expected === 'allowed') {
        assert.equal(row.hidden, false);
        assert.match(row.textContent, /Allowed: newer files keep the names Nexus gives them/);
        assert.equal(allow.hidden, true, 'nothing to allow');
      } else {
        assert.equal(row.hidden, false);
        assert.match(row.textContent, /Not allowed: newer files get a name built/);
        assert.equal(allow.hidden, false);
        allow.click();
        await tick();
        assert.deepEqual(sent, ['OPEN_CDN_NAME_ACCESS'], 'Allow opens the page that asks');
      }
    } finally {
      f.w.NexusExt.UIKit.closeModal('nxtk-settings-modal');
      await tick();
      f.close();
    }
  }
}

async function settingsNavigationTests() {
  const f = fixture('el');
  const { w, store, modal } = f;
  try {
    await w.NexusExt.UIKit.settings.open();
    const original = modal();
    const tabs = [...original.querySelectorAll('[role="tab"]')];
    assert.equal(tabs.length, 6, 'six categories replace the wall of settings');
    const select = original.querySelector('#nxtk-settings-category');
    const visible = () => [...modal().querySelectorAll('[role="tabpanel"]')].filter((p) => !p.hidden);
    const activate = (name) => original.querySelector(`[data-settings-tab="${name}"]`).click();
    assert.equal(visible().length, 1);
    assert.equal(visible()[0].dataset.settingsGroup, 'basics', 'Basics opens first');
    assert.equal(tabs.filter((tab) => tab.tabIndex === 0).length, 1);
    assert.equal(select.value, 'basics');
    const scroller = original.querySelector('.nxtk-modal-scroll');
    scroller.scrollTop = 147;
    activate('basics');
    assert.equal(scroller.scrollTop, 147, 'selecting the current category does not jump to the top');

    tabs[0].focus();
    tabs[0].dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    assert.equal(visible()[0].dataset.settingsGroup, 'downloads');
    assert.equal(w.document.activeElement, tabs[1]);
    assert.equal(select.value, 'downloads');
    assert.equal(original.querySelector('[data-settings-details="browser"]').open, false);
    assert.equal(original.querySelector('[data-settings-details="vortex"]').open, false);
    const browserDetails = original.querySelector('[data-settings-details="browser"]');
    browserDetails.open = true;
    const folder = original.querySelector('[data-setting="DownloadFolder"]');
    const speed = original.querySelector('[data-setting="NDC_downloadSpeed"]');
    const edit = (input, value) => {
      input.value = value;
      input.dispatchEvent(new w.Event('input', { bubbles: true }));
    };
    edit(folder, '  Category test  ');
    edit(speed, '7.5');
    activate('basics');
    assert.equal(scroller.scrollTop, 147, 'each category restores its scroll position');
    await tick();
    assert.equal(store.nxtk_settings.DownloadFolder, 'Category test', 'switching category commits pending text');
    assert.equal(store.nxtk_settings.NDC_downloadSpeed, 7.5, 'switching category commits pending numbers');
    const help = original.querySelector('[data-setting-help="AutoStartDownload"]');
    help.click();
    activate('downloads');
    assert.equal(browserDetails.open, true, 'subsections survive category changes');
    assert.equal(original.querySelector('[data-setting="DownloadFolder"]'), folder, 'inputs are never replaced');
    activate('basics');
    assert.equal(help.getAttribute('aria-expanded'), 'true', 'open help survives category changes');

    select.value = 'appearance';
    select.dispatchEvent(new w.Event('change', { bubbles: true }));
    assert.equal(visible()[0].dataset.settingsGroup, 'appearance', 'mobile selector uses the same category state');
    assert.equal(tabs[3].getAttribute('aria-selected'), 'true');
    assert.equal(visible().length, 1);
    const language = original.querySelector('[data-setting="ForceEnglish"]');
    language.checked = true;
    language.dispatchEvent(new w.Event('change', { bubbles: true }));
    await tick();
    assert.equal(visible()[0].dataset.settingsGroup, 'appearance', 'language refresh stays in the current category');
    assert.equal(modal().querySelector('#nxtk-settings-category').value, 'appearance');
    assert.match(visible()[0].textContent, /Always use English/);
  } finally { f.close(); }
  console.log('Settings categories OK: keyboard, mobile selection, pending saves, stable controls and language state');
}

async function settingsRegressionTests() {
  const failures = [];
  const cases = [
    ['collection folder toggle preserves the manual folder', async (f) => {
      assert.equal(f.w.NXTK.DEFAULTS.UseCollectionFolder, false, 'existing installs keep their folder behavior');
      f.store.nxtk_settings = { ...f.w.NXTK.DEFAULTS, DownloadFolder: 'My mods' };
      f.w.NexusExt.UIKit.closeModal('nxtk-settings-modal');
      await f.w.NexusExt.UIKit.settings.open();
      const toggle = f.modal().querySelector('[data-setting="UseCollectionFolder"]');
      assert.ok(toggle.closest('[data-settings-details="browser"]'), 'the option belongs to Browser downloads');
      assert.equal(toggle.checked, false);
      for (const checked of [true, false]) {
        toggle.checked = checked;
        toggle.dispatchEvent(new f.w.Event('change', { bubbles: true }));
        await tick();
        assert.equal(f.store.nxtk_settings.UseCollectionFolder, checked);
        assert.equal(f.store.nxtk_settings.DownloadFolder, 'My mods');
      }
    }],
    ['latest manual choice wins during a delayed preset', async (f) => {
      const send = f.w.chrome.runtime.sendMessage;
      let release;
      f.w.chrome.runtime.sendMessage = (message, callback) => {
        if (message.type === 'SETTINGS_PATCH' && 'NDC_downloadMethod' in message.payload.patch && !release) {
          release = () => send(message, callback);
        } else send(message, callback);
      };
      f.modal().querySelector('[data-preset="browser"]').click();
      await tick();
      assert.ok(release, 'the first preset write is held in flight');
      const input = f.modal().querySelector('[data-setting="AutoCloseTab"]');
      input.checked = true;
      input.dispatchEvent(new f.w.Event('change', { bubbles: true }));
      release();
      await tick();
      assert.equal(f.store.nxtk_settings.AutoCloseTab, true, 'later manual choice stays saved');
      assert.equal(input.checked, true, 'later manual choice stays visible');
      assert.match(f.modal().querySelector('#nxtk-preset-note').textContent, /Custom/);
    }],
    ['a preset is saved in one write', async (f) => {
      // Saved one setting at a time, the Browser preset could be read (and left, if the tab closed)
      // with the new download method and the old "close the tab" choice.
      const send = f.w.chrome.runtime.sendMessage;
      const patches = [];
      f.w.chrome.runtime.sendMessage = (message, callback) => {
        if (message.type === 'SETTINGS_PATCH') patches.push(message.payload.patch);
        send(message, callback);
      };
      f.modal().querySelector('[data-preset="browser"]').click();
      await tick();
      assert.equal(patches.length, 1, 'one write for the whole preset');
      assert.deepEqual({ ...patches[0] }, { NDC_downloadMethod: 1, AutoCloseTab: false }, 'with every setting it changes');
      assert.equal(f.store.nxtk_settings.NDC_downloadMethod, 1);
      assert.equal(f.store.nxtk_settings.AutoCloseTab, false);
    }],
    ['a rejected preset rolls every setting back', async (f) => {
      const send = f.w.chrome.runtime.sendMessage;
      f.w.chrome.runtime.sendMessage = (message, callback) => message.type === 'SETTINGS_PATCH'
        ? callback({ ok: false, error: 'write-rejected' }) : send(message, callback);
      f.modal().querySelector('[data-preset="browser"]').click();
      await tick();
      assert.equal(f.modal().querySelector('[data-setting="AutoCloseTab"]').checked, true, 'the switch shows the saved value again');
      assert.ok(f.modal().querySelector('[data-preset="vortex"]').classList.contains('nxtk-preset-active'), 'and the preset that is really saved');
      assert.ok(f.w.document.querySelector('[role="alertdialog"]'), 'the failure is visible');
    }],
    ['rejected save restores the saved value and shows an explanation', async (f) => {
      const send = f.w.chrome.runtime.sendMessage;
      f.w.chrome.runtime.sendMessage = (message, callback) => message.type === 'SETTINGS_PATCH'
        ? callback({ ok: false, error: 'write-rejected' }) : send(message, callback);
      const input = f.modal().querySelector('[data-setting="AutoStartDownload"]');
      input.checked = false;
      input.dispatchEvent(new f.w.Event('change', { bubbles: true }));
      await tick();
      assert.equal(input.checked, true, 'unsaved switch rolls back');
      assert.equal((f.store.nxtk_settings || f.w.NXTK.DEFAULTS).AutoStartDownload, true);
      const alert = f.w.document.querySelector('[role="alertdialog"]');
      assert.ok(alert, 'write failure is visible');
      assert.match(alert.textContent, /could not be saved/i);
    }],
    ['a write that fails badly does not stop the writes after it', async (f) => {
      const send = f.w.chrome.runtime.sendMessage;
      let refuse = true;
      f.w.chrome.runtime.sendMessage = (message, callback) => message.type === 'SETTINGS_PATCH' && refuse
        ? callback({ ok: false, error: 'write-rejected' }) : send(message, callback);
      // Something the rollback calls throws (here the page's own config update).
      let throwOnRollback = false;
      f.w.NexusExt.NNW = { updateConfig: () => { if (throwOnRollback) throw new Error('rollback failed'); } };
      const input = f.modal().querySelector('[data-setting="AutoStartDownload"]');
      input.checked = false;
      input.dispatchEvent(new f.w.Event('change', { bubbles: true }));
      throwOnRollback = true;
      await tick();
      throwOnRollback = false;
      refuse = false;
      const other = f.modal().querySelector('[data-setting="AutoCloseTab"]');
      other.checked = !other.checked;
      other.dispatchEvent(new f.w.Event('change', { bubbles: true }));
      await tick();
      assert.equal(f.store.nxtk_settings?.AutoCloseTab, other.checked, 'the next change is still saved');
      delete f.w.NexusExt.NNW;
    }],
    ['rejected reset leaves settings open and unchanged', async (f) => {
      const send = f.w.chrome.runtime.sendMessage;
      f.w.chrome.runtime.sendMessage = (message, callback) => message.type === 'SETTINGS_RESET'
        ? callback({ ok: false, error: 'reset-rejected' }) : send(message, callback);
      f.modal().querySelector('[data-reset]').click();
      await tick();
      f.w.document.querySelector('#nxtk-confirm-modal [data-close="confirm"]').click();
      await tick();
      assert.ok(f.modal(), 'failed reset must not close settings or reload');
      assert.equal(f.store.nxtk_settings.DownloadFolder, 'Custom-folder');
      assert.ok(f.w.document.querySelector('[role="alertdialog"]'), 'reset failure is visible');
    }],
    ['cancel and Escape restore focus to Restore defaults', async (f) => {
      const button = f.modal().querySelector('[data-reset]');
      for (const cancel of ['button', 'Escape']) {
        button.focus();
        button.click();
        await tick();
        const confirm = f.w.document.querySelector('#nxtk-confirm-modal');
        if (cancel === 'button') confirm.querySelector('[data-close="cancel"]').click();
        else f.w.document.activeElement.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await tick();
        assert.equal(f.w.document.activeElement, button, `${cancel} returns focus to the opener`);
      }
    }],
    ['turning the Cloudflare fallback off asks first and keeps it on unless confirmed', async (f) => {
      const input = f.modal().querySelector('[data-setting="CloudflareFallback"]');
      const dialog = () => f.w.document.querySelector('#nxtk-cloudflare-off-modal');
      const patches = [];
      const send = f.w.chrome.runtime.sendMessage;
      f.w.chrome.runtime.sendMessage = (message, callback) => {
        if (message.type === 'SETTINGS_PATCH') patches.push({ ...message.payload.patch });
        send(message, callback);
      };
      const untick = async () => {
        input.checked = false;
        input.dispatchEvent(new f.w.Event('change', { bubbles: true }));
        await tick();
      };
      assert.equal(input.checked, true, 'on by default');
      for (const answer of ['Escape', 'keep', 'close', 'backdrop', 'Enter']) {
        await untick();
        assert.ok(dialog(), `${answer}: the question is asked`);
        assert.match(dialog().textContent, /not a robot/, 'in plain words');
        assert.equal(input.checked, true, `${answer}: the switch stays on while it asks`);
        assert.equal(f.w.document.activeElement?.textContent, 'Keep it on', 'keeping it on has the focus');
        if (answer === 'Escape') f.w.document.activeElement.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        else if (answer === 'keep') dialog().querySelector('.nxtk-btn-primary').click();
        else if (answer === 'close') dialog().querySelector('.nxtk-modal-close').click();
        else if (answer === 'backdrop') dialog().click();
        else {
          f.w.document.activeElement.blur();
          f.w.document.body.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        }
        await tick();
        assert.equal(dialog(), null, `${answer}: the question closes`);
        assert.equal(input.checked, true, `${answer}: it stays on`);
        assert.deepEqual(patches, [], `${answer}: nothing is saved`);
      }
      await untick();
      dialog().querySelector('[data-close="off"]').click();
      await tick();
      assert.equal(input.checked, false, 'Turn it off turns it off');
      assert.deepEqual(patches, [{ CloudflareFallback: false }]);
      assert.equal(f.store.nxtk_settings.CloudflareFallback, false);
      input.checked = true;
      input.dispatchEvent(new f.w.Event('change', { bubbles: true }));
      await tick();
      assert.equal(dialog(), null, 'turning it back on asks nothing');
      assert.equal(f.store.nxtk_settings.CloudflareFallback, true);
    }]
  ];
  for (const [name, run] of cases) {
    const f = fixture();
    try {
      f.store.nxtk_settings = { ...f.w.NXTK.DEFAULTS, DownloadFolder: 'Custom-folder' };
      await f.w.NexusExt.UIKit.settings.open();
      await run(f);
      console.log(`Settings regression OK: ${name}`);
    } catch (error) {
      console.error(`Settings regression FAILED: ${name}: ${error.message}`);
      failures.push(name);
    } finally { f.close(); }
  }
  assert.equal(failures.length, 0, failures.join('; '));
}

// Opens a collection's deck with these files; choose() picks files for one of its Import buttons and returns
// what was marked as downloaded, or what the Select mods list still has to download.
async function importDeck(f, game, files) {
  for (const file of ['src/content/errors.js', 'src/content/ndc.js', 'src/content/ui-collection.js']) {
    f.w.eval(fs.readFileSync(path.join(root, file), 'utf8'));
  }
  const ndc = new f.w.NexusExt.NDC(game, 'abc');
  ndc.mods.all = files.map(([fileId, modId, modName, name, version, date, uri]) => (
    { fileId, file: { fileId, name, uri, version, date, size: 1024, mod: { modId, name: modName } } }));
  ndc.mods.mandatory = ndc.mods.all;
  const deck = f.w.NexusExt.UI.createControlDeck(ndc);
  f.w.document.body.appendChild(deck);
  let input;
  const click = f.w.HTMLInputElement.prototype.click;
  f.w.HTMLInputElement.prototype.click = function () { if (this.type === 'file') input = this; else click.call(this); };
  let imported;
  f.w.NexusExt.Storage.mergeCollectionHistory = async (payload) => { imported = [...payload.lists.all]; };
  const pick = async (button, picked) => {
    f.w.document.querySelectorAll('.nxtk-alert-modal').forEach((alert) => alert.remove());
    button.click();
    Object.defineProperty(input, 'files', { value: picked });
    input.dispatchEvent(new f.w.Event('change'));
    await tick();
    return f.w.document.querySelector('.nxtk-alert-modal').textContent;
  };
  return {
    async choose(picked) {
      const alert = await pick(deck.querySelector('#nxtk-import-mods'), picked);
      return { imported, alert };
    },
    async chooseInList(picked) {
      deck.querySelector('#nxtk-select-mods').click();
      await tick();
      const list = f.w.document.getElementById('nxtk-select-modal');
      const alert = await pick(list.querySelector('#nxtk-import-dl-mods'), picked);
      return { left: [...list.querySelectorAll('.nxtk-mod-item.nxtk-selected')].map((row) => Number(row.dataset.fileId)), alert };
    }
  };
}

const textFile = (name, content) => {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
  return { name, size: bytes.length, arrayBuffer: async () => bytes.slice().buffer };
};
const archives = (...names) => names.map((name) => ({ name }));

// Discussion #63: with every download of a game in one folder, another version of a file, or another mod's file
// of the same name, counted as the collection's own, and the queue skipped a file nobody had. On 23 December
// 2026, eight public collections and 160 of their mods' other versions gave 93 such files in 520. The file
// details and names below are theirs, from Nexus's API.
async function importTakesOnlyTheSameUploadTests() {
  const f = fixture();
  try {
    const deck = await importDeck(f, 'cyberpunk2077', [
      [155952, 27523, 'Audi RSQ - Archive XL', 'void_Audi_RSQ', '1.0.3', 1786539113, '80/8d/ed/808ded3c-02c2-4dd1-8e88-b12c0795c10c'],
      [169387, 35922, 'Curbside - Improved Vehicle Summoning for 2.5', 'Curbside 1.0', '1.0.1', 1793109698, 'f2/b0/dc/f2b0dc9b-8c1e-4ec1-9286-0042ab470097'],
      [10777, 336, 'Namira for Good Guys', 'Main File', '1.1', 1480108674, 'Main File-336-1-1.zip'],
      [127510, 25619, 'B03', 'NATURAL - B03 - CCXL', '1.0', 1763128928, 'NATURAL - B03 - CCXL-25619-1-0-1763128928.zip']
    ]);
    const cases = [
      ['Nexus\'s newer name', 'void_Audi_RSQ 27523 1.0.3 2026-08-12T12-51Z FKtYKraZp.zip', [155952]],
      ['a browser\'s second copy of it', 'void_Audi_RSQ 27523 1.0.3 2026-08-12T12-51Z FKtYKraZp (1).zip', [155952]],
      ['the name the extension builds in Firefox', 'void_Audi_RSQ-27523-1-0-3-1786539113.zip', [155952]],
      ['the same with Nexus\'s time, a second less', 'void_Audi_RSQ-27523-1-0-3-1786539112.zip', [155952]],
      ['Vortex\'s second copy', 'void_Audi_RSQ-27523-1-0-3-1786539113.1.zip', [155952]],
      ['Vortex\'s second copy with a time', 'void_Audi_RSQ-27523-1-0-3-1786539113.1789000000000.zip', [155952]],
      ['the file\'s name alone', 'void_Audi_RSQ.zip', [155952]],
      ['the version before it', 'void_Audi_RSQ-27523-1-0-2-1772026341.zip', []],
      ['the version before it, newer name', 'void_Audi_RSQ 27523 1.0.2 2026-02-25T13-32Z bWY8WhPCL.zip', []],
      ['a mod name that ends in ".5", as 3.3.7 saved it', 'Curbside - Improved Vehicle Summoning for 2.5-169387.zip', [169387]],
      ['a file name that ends in ".0"', 'Curbside 1.0 35922 1.0.1 2026-10-27T14-01Z ujWojTTDA.zip', [169387]],
      ['another file id that starts the same', 'Curbside - Improved Vehicle Summoning for 2.5-1693870.zip', []],
      ['another mod\'s "Main File"', 'Main File-329-1-0.zip', []],
      ['its own "Main File"', 'Main File-336-1-1.zip', [10777]],
      ['its second copy', 'Main File-336-1-1 (2).zip', [10777]],
      ['an older one with no time in its name', 'Main File-336-1-0.zip', []],
      ['one uploaded again 115 seconds later', 'NATURAL - B03 - CCXL-25619-1-0-1763129043.zip', []]
    ];
    for (const [label, name, expected] of cases) {
      assert.deepEqual((await deck.choose(archives(name))).imported, expected, `${label}: ${name}`);
    }
  } finally { f.close(); }
  console.log('Import: only the same upload of a file counts as downloaded OK');
}

async function importReadsATextListTests() {
  const files = [
    [155952, 27523, 'Audi RSQ - Archive XL', 'void_Audi_RSQ', '1.0.3', 1786539113, '80/8d/ed/808ded3c-02c2-4dd1-8e88-b12c0795c10c'],
    [10777, 336, 'Namira for Good Guys', 'Main File', '1.1', 1480108674, 'Main File-336-1-1.zip'],
    [101, 7, 'Άλφα', 'Άλφα', '1.0', 1700000000, 'Άλφα-7-1-0-1700000000.7z']
  ];
  const audi = 'void_Audi_RSQ 27523 1.0.3 2026-08-12T12-51Z FKtYKraZp.zip';
  const utf16 = (text) => new Uint8Array(new Uint16Array([0xFEFF, ...[...text].map((c) => c.charCodeAt(0))]).buffer);
  const f = fixture();
  try {
    const deck = await importDeck(f, 'cyberpunk2077', files);
    const lists = [
      ['one name per line', textFile('list.txt', `${audi}\nMain File-336-1-1.zip\n`), [155952, 10777]],
      ['Windows line ends, blank lines and spaces', textFile('list.txt', `\r\n  ${audi}  \r\n\r\nMain File-336-1-1.zip`), [155952, 10777]],
      ['whole paths', textFile('LIST.TXT', `D:\\Mods\\Cyberpunk\\${audi}\n/home/me/mods/Main File-336-1-1.zip\n`), [155952, 10777]],
      ['quoted names', textFile('list.csv', `"${audi}"\n'Main File-336-1-1.zip'\n`), [155952, 10777]],
      ['escaped spaces', textFile('list', `${audi.replace(/ /g, '\\ ')}\nMain\\ File-336-1-1.zip\n`), [155952, 10777]],
      ['PowerShell\'s UTF-16', textFile('list.txt', utf16(`${audi}\r\nΆλφα-7-1-0-1700000000.7z\r\n`)), [155952, 101]],
      ['UTF-8 with its mark', textFile('list.txt', `\uFEFF${audi}\n`), [155952]]
    ];
    for (const [label, file, expected] of lists) {
      const { imported, alert } = await deck.choose([file]);
      assert.deepEqual(imported, expected, label);
      assert.doesNotMatch(alert, /not mod archives/, `${label}: the list is not a file that was skipped`);
      assert.doesNotMatch(alert, /did not match/, `${label}: every line matched`);
    }

    const both = await deck.choose([{ name: 'Main File-336-1-1.zip' }, textFile('list.txt', `${audi}\nMain File-336-1-1.zip\nAnother Mod-5-1-0-1600000000.zip\n`)]);
    assert.deepEqual(both.imported, [155952, 10777], 'files and a list together');
    assert.match(both.alert, /1 selected file did not match/, 'a name in both counts once');

    const skipped = [
      ['a text file that names no archive', textFile('readme.txt', 'Install with Vortex.\nVersion 1.0.3\n')],
      ['a list that cannot be read', { name: 'list.txt', size: 10, arrayBuffer: async () => { throw new Error('NotReadableError'); } }],
      ['a list too large to be one', { name: 'list.txt', size: 17 * 1024 * 1024, arrayBuffer: async () => { throw new Error('read'); } }],
      ['an archive\'s .meta file', textFile(`${audi}.meta`, `name=${audi}\n`)]
    ];
    for (const [label, file] of skipped) {
      const { imported, alert } = await deck.choose([file]);
      assert.deepEqual(imported, [], label);
      assert.match(alert, /not mod archives were skipped/, label);
    }

    const inList = await deck.chooseInList([textFile('list.txt', `${audi}\nMain File-329-1-0.zip\n`)]);
    assert.deepEqual(inList.left, [10777, 101], 'Select mods leaves the files the list does not name');
    assert.match(inList.alert, /Selected 2 mods not yet downloaded/);

    f.w.NexusExt.Storage.mergeCollectionHistory = async () => { throw new Error('history-too-large'); };
    const { alert } = await deck.choose([textFile('list.txt', audi)]);
    assert.match(alert, /Import Downloaded Mods/, 'an import that cannot be saved says so');
    assert.doesNotMatch(alert, /Imported 1 of 3/);
  } finally { f.close(); }
  console.log('Import: a text list of file names stands in for the files OK');
}

// A page whose storage behaves like the browser's: the worker writes, and every open surface hears of it.
function livePage({ settings, ...options }) {
  const page = browserPage({
    ...options,
    store: { nxtk_settings: settings },
    answer: (message) => {
      if (message.type === 'SETTINGS_PATCH') page.writeElsewhere({ nxtk_settings: { ...page.store.nxtk_settings, ...message.payload.patch } });
      else if (message.type === 'SETTINGS_RESET') page.writeElsewhere({ nxtk_settings: { ...page.w.NXTK.DEFAULTS } });
      else return undefined;
      return { ok: true, value: page.store.nxtk_settings };
    }
  });
  return page;
}

// U5: the popup, the welcome page or another tab changes a setting while the settings are open here. They showed
// the old value, and the next change on this page put the old values back into what the page runs with.
async function outsideChangeTests() {
  const f = livePage({ settings: { AutoStartDownload: true, HidePremiumUpsells: true, DownloadFolder: 'Mods', RequestTimeout: 30000 } });
  try {
    f.load('src/lib/shared.js', 'src/content/storage.js', 'src/content/ui.js', 'src/content/ui-settings.js');
    f.store.nxtk_settings = { ...f.w.NXTK.DEFAULTS, ...f.store.nxtk_settings };
    const running = [];
    f.w.NexusExt.NNW = { updateConfig: (cfg) => running.push({ ...cfg }) };
    await f.w.NexusExt.UIKit.settings.open();
    const modal = f.d.querySelector('#nxtk-settings-modal .nxtk-modal');
    const input = (key) => modal.querySelector(`[data-setting="${key}"]`);
    const elsewhere = (patch) => f.writeElsewhere({ nxtk_settings: { ...f.store.nxtk_settings, ...patch } });
    const change = (key, value, type = 'change') => {
      if (input(key).type === 'checkbox') input(key).checked = value; else input(key).value = value;
      input(key).dispatchEvent(new f.w.Event(type, { bubbles: true }));
    };
    const heard = f.listeners.length;

    elsewhere({ AutoStartDownload: false, HidePremiumUpsells: false, RequestTimeout: 45000, DownloadFolder: 'D:\\mods', NDC_downloadMethod: 1, AutoCloseTab: false });
    assert.equal(input('AutoStartDownload').checked, false, 'an open switch follows a change made elsewhere');
    assert.equal(input('RequestTimeout').value, '45', 'a number too, in the unit it is shown in');
    assert.equal(input('DownloadFolder').value, 'D:\\mods');
    assert.equal(modal.querySelector('#nxtk-setting-DownloadFolder-warning').hidden, false, 'with what goes with the value');
    elsewhere({ AutoStartDownload: true, DownloadFolder: '' });
    assert.equal(modal.querySelector('[data-preset="browser"]').getAttribute('aria-pressed'), 'true', 'Quick setup says what is on now');
    change('ShowAlertsOnError', false);
    await tick();
    assert.equal(running.at(-1).HidePremiumUpsells, false, 'a change here does not bring an old value back to the page');
    assert.equal(running.at(-1).ShowAlertsOnError, false);

    // What is being typed stays, and is what gets saved.
    change('DownloadFolder', 'Half typ', 'input');
    elsewhere({ DownloadFolder: 'Other', AutoErrorReports: true, PrivateDiagnostics: true });
    assert.equal(input('DownloadFolder').value, 'Half typ', 'a field being typed in is left alone');
    assert.equal(input('PrivateDiagnostics').disabled, false, 'the rest follows');
    change('DownloadFolder', 'Half typed');
    await tick();
    assert.equal(f.store.nxtk_settings.DownloadFolder, 'Half typed');

    // Two quick clicks: hearing the first one saved must not undo the second.
    const send = f.w.chrome.runtime.sendMessage;
    const held = [];
    f.w.chrome.runtime.sendMessage = (message, callback) => held.push(() => send(message, callback));
    change('SkipRequirements', false);
    change('SkipRequirements', true);
    await tick();
    held.shift()();
    assert.equal(f.store.nxtk_settings.SkipRequirements, false);
    assert.equal(input('SkipRequirements').checked, true, 'the newest click stays on screen');
    await tick();
    held.shift()();
    await tick();
    f.w.chrome.runtime.sendMessage = send;
    assert.equal(f.store.nxtk_settings.SkipRequirements, true);
    assert.equal(input('SkipRequirements').checked, true);

    modal.querySelector('.nxtk-modal-footer [data-close]').click();
    assert.equal(f.listeners.length, heard - 1, 'a closed dialog stops listening');
  } finally { f.close(); }

  const popup = livePage({ html: fs.readFileSync(path.join(root, 'src/popup/popup.html'), 'utf8'), settings: { AutoStartDownload: true } });
  try {
    popup.load('src/lib/shared.js', 'src/popup/popup.js');
    await tick();
    const input = popup.d.querySelector('[data-key="AutoStartDownload"]');
    assert.equal(input.checked, true);
    popup.writeElsewhere({ nxtk_settings: { ...popup.store.nxtk_settings, AutoStartDownload: false } });
    assert.equal(input.checked, false, 'the popup follows too');
  } finally { popup.close(); }
  console.log('Settings follow a change made elsewhere OK');
}

// U5: the settings say which of them are not as they came, and restoring them does not end a run.
async function defaultsTests() {
  const f = livePage({ settings: { NDC_pauseBetweenDownload: 9 }, html: '<!doctype html><body><div id="here"></div></body>' });
  try {
    f.load(...COLLECTION_SCRIPTS, 'src/content/ui-settings.js');
    f.store.nxtk_settings = { ...f.w.NXTK.DEFAULTS, ...f.store.nxtk_settings };
    f.w.NexusExt.main = { hasLeft: () => false };
    const open = async () => {
      await f.w.NexusExt.UIKit.settings.open();
      return f.d.querySelector('#nxtk-settings-modal .nxtk-modal');
    };
    let modal = await open();
    const marked = () => [...modal.querySelectorAll('[data-setting-changed]')].filter((mark) => !mark.hidden).map((mark) => mark.closest('[data-key]').dataset.key);
    assert.deepEqual(marked(), ['NDC_pauseBetweenDownload']);
    assert.equal(modal.querySelector('[data-setting-changed]').getAttribute('aria-label'), 'Changed from the default');
    const start = modal.querySelector('[data-setting="AutoStartDownload"]');
    for (const [on, expected] of [[false, ['AutoStartDownload', 'NDC_pauseBetweenDownload']], [true, ['NDC_pauseBetweenDownload']]]) {
      start.checked = on;
      start.dispatchEvent(new f.w.Event('change', { bubbles: true }));
      assert.deepEqual(marked(), expected);
    }
    await tick();

    const { NDC } = f.w.NexusExt;
    const ndc = new NDC('skyrimspecialedition', 'abc', '3');
    const file = { mod: { name: 'Mod one', modId: 11 }, file: { name: 'one.7z', fileId: 1, size: 1024, uri: 'one-1.7z', mod: { modId: 11, game: { id: '1704' } } } };
    ndc.mods = { all: [file], mandatory: [file], optional: [] };
    const deck = f.w.NexusExt.UIKit.collection.createControlDeck(ndc);
    f.d.body.append(deck);
    ndc.running = true;
    assert.equal(f.w.NexusExt.UIKit.collection.deckRunIsActive(deck), true, 'the fixture has a run');
    const restore = async () => {
      modal.querySelector('[data-reset]').click();
      await tick();
      const confirm = f.d.getElementById('nxtk-confirm-modal');
      const said = confirm.querySelector('.nxtk-alert-body').textContent;
      confirm.querySelector('[data-close="confirm"]').click();
      await tick();
      return said;
    };
    const said = await restore();
    assert.deepEqual(f.left, [], 'the page of a run is not reloaded');
    assert.doesNotMatch(said, /refresh/, 'and the question does not say it will be');
    assert.equal(f.store.nxtk_settings.NDC_pauseBetweenDownload, f.w.NXTK.DEFAULTS.NDC_pauseBetweenDownload);
    assert.ok(modal.isConnected, 'the open settings show the defaults');
    assert.equal(modal.querySelector('[data-setting="NDC_pauseBetweenDownload"]').value, String(f.w.NXTK.DEFAULTS.NDC_pauseBetweenDownload));
    assert.deepEqual(marked(), []);

    deck.remove();
    assert.match(await restore(), /refresh/);
    assert.equal(f.left.length, 1, 'without a run it starts afresh, as before');
  } finally { f.close(); }
  console.log('Settings mark what was changed, and restoring them spares a run OK');
}

(async () => {
  const newRegressions = await Promise.allSettled([onboardingRegressionTests(), collectionSelectionRegressionTests()]);
  const failures = newRegressions.filter((result) => result.status === 'rejected').map((result) => result.reason);
  if (failures.length) throw new AggregateError(failures, 'Onboarding/collection selection regressions failed');
  await popupRegressionTests();
  await popupQueueRowTests();
  await runSummaryTests();
  await importRecognizesSavedNamesTests();
  await importRecognizesFirefoxUuidNamesTests();
  await importTakesOnlyTheSameUploadTests();
  await importReadsATextListTests();
  await deckMenuAccessibilityTests();
  await settingsNavigationTests();
  await settingsRegressionTests();
  await outsideChangeTests();
  await defaultsTests();
  await collectionUpdateFolderTests();
  const f = fixture();
  const { w, store, modal } = f;
  const find = (selector) => modal().querySelector(selector);
  const change = (key, value, type = 'change') => {
    const input = find(`[data-setting="${key}"]`);
    if (input.type === 'checkbox') input.checked = value;
    else input.value = value;
    input.dispatchEvent(new w.Event(type, { bubbles: true }));
  };
  try {
    await w.NexusExt.UIKit.settings.open();
    const groups = {
      basics: ['AutoStartDownload', 'SkipRequirements', 'HidePremiumUpsells', 'ShowAlertsOnError'],
      downloads: ['HandleArchivedFiles', 'JDownloaderEnabled', 'JDownloaderAutostart', 'DownloadFolder', 'UseCollectionFolder', 'BrowserQueuePauseSeconds', 'WriteMo2Meta', 'AutoCloseTab', 'CheckVortexOpens', 'CloseTabDelay', 'NDC_downloadSpeed', 'NDC_pauseBetweenDownload'],
      collections: ['WabbajackImport', 'HideDownloadPopup', 'NDC_smallestFirst', 'FollowUpdatePolicy', 'ShowModActions'],
      appearance: ['ExpandRequirements', 'ForceEnglish'],
      diagnostics: ['AutoErrorReports', 'PrivateDiagnostics'],
      advanced: ['RequestTimeout', 'UseOfficialApi', 'CloudflareFallback']
    };
    for (const [group, keys] of Object.entries(groups)) {
      const section = find(`[data-settings-group="${group}"]`);
      assert.ok(section, `${group} has its own readable group`);
      assert.deepEqual([...section.querySelectorAll('[data-setting]')].map((el) => el.dataset.setting), keys);
    }
    assert.equal(find('[data-settings-group="advanced"]').hidden, true);
    const shownKeys = [...modal().querySelectorAll('[data-setting]')].map((el) => el.dataset.setting);
    assert.deepEqual(shownKeys.sort(), Object.values(groups).flat().sort(), 'all settings appear exactly once');
    for (const input of modal().querySelectorAll('[data-setting]')) {
      assert.ok(input.labels?.length || input.getAttribute('aria-labelledby'), `${input.dataset.setting} has an accessible label`);
    }
    const browserQueuePause = find('[data-settings-details="browser"] [data-setting="BrowserQueuePauseSeconds"]');
    assert.equal(browserQueuePause.value, '0', 'browser queue pacing starts off');
    change('BrowserQueuePauseSeconds', '45');
    await tick();
    assert.equal(store.nxtk_settings.BrowserQueuePauseSeconds, 45, 'the browser queue pause saves in seconds');

    // Reporting belongs in Privacy & reports, leaving only reset and Done in the footer.
    const idea = find('[data-settings-group="diagnostics"] [data-suggest-idea]');
    assert.ok(idea, 'Suggest an idea sits in Privacy & reports');
    assert.equal(idea.closest('.nxtk-settings-github'), find('[data-report-issue]').closest('.nxtk-settings-github'),
      'beside Report a bug');
    assert.equal(idea.getAttribute('href'), 'https://github.com/thomasthanos/nexusmods-bypass/discussions/new?category=ideas');
    assert.equal(idea.getAttribute('target'), '_blank');
    assert.match(idea.getAttribute('rel'), /noopener/);
    assert.match(idea.textContent, /Suggest an idea/);
    assert.equal(find('.nxtk-modal-footer').children.length, 2, 'the footer has only reset and Done');

    // Help opens separately: tapping information must never change the neighbouring setting.
    const row = find('[data-key="AutoStartDownload"]');
    const help = row.querySelector('[data-setting-help]');
    const detail = w.document.getElementById(help.getAttribute('aria-controls'));
    const before = row.querySelector('input').checked;
    assert.equal(detail.hidden, true);
    help.click();
    assert.equal(detail.hidden, false);
    assert.equal(help.getAttribute('aria-expanded'), 'true');
    assert.match(detail.textContent, /Nexus file page/);
    assert.equal(row.querySelector('input').checked, before);
    help.click();
    assert.equal(detail.hidden, true);
    assert.equal(help.getAttribute('aria-expanded'), 'false');

    change('AutoStartDownload', false);
    await tick();
    assert.equal(store.nxtk_settings.AutoStartDownload, false);
    assert.match(find('#nxtk-preset-note').textContent, /Custom/);
    change('DownloadFolder', '  Mods & archives  ', 'input');
    find('.nxtk-modal-footer [data-close]').click();
    await tick();
    assert.equal(store.nxtk_settings.DownloadFolder, 'Mods & archives', 'closing flushes a pending folder edit');

    // Issue #34: "D:\mods" as the folder became Downloads\D mods. A full path is not saved, and the field says why.
    await w.NexusExt.UIKit.settings.open();
    const folderInput = find('[data-setting="DownloadFolder"]');
    const folderWarning = find('#nxtk-setting-DownloadFolder-warning');
    assert.equal(folderWarning.hidden, true, 'no warning for a folder name');
    assert.match(folderInput.getAttribute('aria-describedby'), /nxtk-setting-DownloadFolder-warning/);
    change('DownloadFolder', 'D:\\mods');
    await tick();
    assert.equal(folderWarning.hidden, false, 'a full path says why it is not used');
    assert.match(folderWarning.textContent, /D:\\mods is a full path/);
    assert.equal(folderInput.getAttribute('aria-invalid'), 'true');
    assert.equal(store.nxtk_settings.DownloadFolder, '',
      'a finished edit to a full path empties the folder: only the browser can save there, so it places the file');
    change('DownloadFolder', 'Mods');
    await tick();
    assert.equal(folderWarning.hidden, true);
    assert.equal(folderInput.hasAttribute('aria-invalid'), false);
    assert.equal(store.nxtk_settings.DownloadFolder, 'Mods');
    // While a full path is still being typed nothing is stored, so "D" on the way to "D:mods" never is.
    change('DownloadFolder', 'D:', 'input');
    await new Promise((resolve) => setTimeout(resolve, 450));
    assert.equal(store.nxtk_settings.DownloadFolder, 'Mods', 'a full path being typed is not stored');
    assert.equal(folderWarning.hidden, false);
    change('DownloadFolder', 'Mods');
    await tick();
    assert.equal(find('#nxtk-setting-DownloadFolder-note'), null, 'no Opera note outside Opera');
    find('.nxtk-modal-footer [data-close]').click();
    await tick();
    // One saved before this check still says so when the dialog opens.
    store.nxtk_settings = { ...store.nxtk_settings, DownloadFolder: 'D:\\mods' };
    await w.NexusExt.UIKit.settings.open();
    assert.equal(find('#nxtk-setting-DownloadFolder-warning').hidden, false);
    assert.equal(find('[data-setting="DownloadFolder"]').getAttribute('aria-invalid'), 'true');
    find('.nxtk-modal-footer [data-close]').click();
    await tick();
    store.nxtk_settings = { ...store.nxtk_settings, DownloadFolder: 'Mods & archives' };

    await w.NexusExt.UIKit.settings.open();
    const sameModal = modal();
    find('[data-settings-tab="downloads"]').click();
    find('[data-settings-details="vortex"]').open = true;
    find('[data-settings-tab="basics"]').click();
    const keptHelp = find('[data-key="AutoStartDownload"] [data-setting-help]');
    keptHelp.click();
    find('.nxtk-modal-scroll').scrollTop = 137;
    change('DownloadFolder', '  Pending preset folder  ', 'input');
    find('[data-preset="browser"]').focus();
    find('[data-preset="browser"]').click();
    await tick();
    assert.equal(modal(), sameModal, 'Quick setup updates the existing dialog instead of replacing it');
    assert.equal(find('.nxtk-modal-scroll').scrollTop, 137, 'preset preserves scroll');
    assert.equal(find('[data-settings-details="vortex"]').open, true, 'preset preserves expanded Vortex');
    assert.equal(keptHelp.getAttribute('aria-expanded'), 'true', 'preset preserves open explanations');
    assert.equal(w.document.activeElement, find('[data-preset="browser"]'), 'preset preserves keyboard focus');
    assert.equal(store.nxtk_settings.NDC_downloadMethod, 1);
    assert.equal(store.nxtk_settings.DownloadFolder, 'Pending preset folder', 'preset flushes a pending field without resetting it');
    assert.equal(find('[data-preset="browser"]').getAttribute('aria-pressed'), 'true');
    assert.equal(find('[data-setting="AutoCloseTab"]').checked, false, 'visible switches update in place');
    assert.equal(find('[data-settings-group="basics"]').hidden, false);
    change('RequestTimeout', '45', 'input');
    find('.nxtk-modal-footer [data-close]').click();
    await tick();
    assert.equal(store.nxtk_settings.RequestTimeout, 45000, 'seconds remain milliseconds in storage');

    await w.NexusExt.UIKit.settings.open();
    change('WabbajackImport', true);
    assert.equal(find('#nxtk-wj-import').hidden, false);
    find('[data-preset="minimal"]').click();
    await tick();
    assert.equal(find('[data-setting="WabbajackImport"]').checked, false);
    assert.equal(find('#nxtk-wj-import').hidden, true, 'Minimal updates the import action without reopening');
    find('[data-preset="vortex"]').click();
    find('[data-preset="minimal"]').click();
    find('[data-preset="browser"]').click();
    await tick();
    assert.equal(store.nxtk_settings.NDC_downloadMethod, 1, 'rapid preset clicks are serialized in click order');
    assert.equal(store.nxtk_settings.AutoStartDownload, true);
    assert.equal(store.nxtk_settings.AutoCloseTab, false);
    assert.equal(find('[data-preset="browser"]').getAttribute('aria-pressed'), 'true');
    change('WabbajackImport', false);
    assert.equal(find('#nxtk-wj-import').hidden, true);
    change('ForceEnglish', true);
    await tick();
    assert.equal(find('[data-setting="ForceEnglish"]').checked, true, 'language change reopens with the saved state');
    find('[data-reset]').click();
    await tick();
    const confirm = w.document.querySelector('#nxtk-confirm-modal');
    assert.ok(confirm, 'restore still requires confirmation');
    confirm.querySelector('[data-close="cancel"]').click();
    await tick();
    assert.equal(store.nxtk_settings.DownloadFolder, 'Pending preset folder', 'cancel leaves settings untouched');
    assert.ok(modal(), 'cancel returns to settings');
    for (const locale of fs.readdirSync(path.join(root, 'src/_locales'))) {
      const localized = fixture(locale);
      try {
        await localized.w.NexusExt.UIKit.settings.open();
        const localizedRow = localized.modal().querySelector('[data-key="ForceEnglish"]');
        const button = localizedRow.querySelector('[data-setting-help]');
        assert.ok(!button.getAttribute('aria-label').includes('$1'), `${locale} substitutes the setting name in the help label`);
        button.click();
        assert.equal(localizedRow.querySelector('.nxtk-setting-help').hidden, false);
        assert.equal(localizedRow.querySelector('input').checked, false, `${locale} help must not force English`);
      } finally {
        localized.w.NexusExt.UIKit.closeModal('nxtk-settings-modal');
        await tick();
        localized.close();
      }
    }
    // Issue #34: Opera puts a file the extension names in the system Downloads folder, not in the
    // location set in Opera, so a folder there sends files somewhere the user did not choose.
    const opera = fixture('en', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 OPR/126.0.0.0' });
    try {
      opera.store.nxtk_settings = { ...opera.w.NXTK.DEFAULTS, DownloadFolder: 'NexusMods' };
      await opera.w.NexusExt.UIKit.settings.open();
      const operaFind = (selector) => opera.modal().querySelector(selector);
      const note = operaFind('#nxtk-setting-DownloadFolder-note');
      assert.ok(note, 'Opera shows a note on the folder field');
      assert.equal(note.hidden, false, 'while a folder is set');
      assert.match(note.textContent, /Opera/);
      assert.match(operaFind('[data-setting="DownloadFolder"]').getAttribute('aria-describedby'), /nxtk-setting-DownloadFolder-note/);
      assert.equal(operaFind('[data-setting="DownloadFolder"]').hasAttribute('aria-invalid'), false, 'a note is no error');
      const input = operaFind('[data-setting="DownloadFolder"]');
      input.value = '';
      input.dispatchEvent(new opera.w.Event('change', { bubbles: true }));
      await tick();
      assert.equal(note.hidden, true, 'and goes once the field is empty');
      assert.equal(opera.store.nxtk_settings.DownloadFolder, '');
    } finally {
      opera.w.NexusExt.UIKit.closeModal('nxtk-settings-modal');
      await tick();
      opera.close();
    }
    await fileNamesRowTests();
    console.log('Compact settings: grouping, help, labels, autosave, presets, language, Advanced, import and reset-cancel OK');
  } finally {
    w.NexusExt.UIKit.closeModal('nxtk-settings-modal');
    await tick();
    f.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
