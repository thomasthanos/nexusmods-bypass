import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
const tick = () => new Promise((resolve) => setTimeout(resolve, 20));
const script = (w, path) => w.eval(fs.readFileSync(path, 'utf8'));
const english = JSON.parse(fs.readFileSync('src/_locales/en/messages.json', 'utf8'));
const greek = JSON.parse(fs.readFileSync('src/_locales/el/messages.json', 'utf8'));

function fixture(html = '<!doctype html><body></body>', url = 'https://www.nexusmods.com/games/skyrim', locale = 'en') {
  const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  w.TextEncoder = TextEncoder;
  const observers = [];
  const Observer = w.MutationObserver;
  w.MutationObserver = class extends Observer {
    constructor(callback) { super(callback); observers.push(this); }
  };
  w.CSS = { escape: (value) => value };
  const store = {};
  const sent = [];
  const changes = [];
  let claims = 0;
  let failSave = false;
  const callbackOrPromise = (callback, value) => callback ? callback(value) : Promise.resolve(value);
  w.chrome = {
    runtime: { id: 'test', lastError: null, getURL: (path) => `chrome-extension://test/${path}`, getManifest: () => ({ version: '3.1.1' }),
      sendMessage: (message, callback) => {
        sent.push(message);
        let reply = { ok: true };
        if (message.type === 'AUTO_REPORT_PROMPT_CLAIM') reply.value = claims++ === 0;
        if (message.type === 'SETTINGS_PATCH') {
          reply.ok = !failSave;
          if (!failSave) {
            Object.assign(store, { nxtk_settings: { ...store.nxtk_settings, ...message.payload.patch } });
            reply.value = store.nxtk_settings;
          } else reply.error = 'write-rejected';
        }
        return callbackOrPromise(callback, reply);
      }
    },
    storage: { local: {
      get: (key, callback) => callbackOrPromise(callback, { [key]: store[key] }),
      set: (data, callback) => { Object.assign(store, data); return callbackOrPromise(callback); }
    }, onChanged: { addListener: (fn) => changes.push(fn), removeListener: (fn) => { const i = changes.indexOf(fn); if (i >= 0) changes.splice(i, 1); } } },
    tabs: { getCurrent: (callback) => callback({ id: 1 }), remove: () => {} },
    i18n: { getMessage: (key) => (locale === 'el' ? greek[key] : english[key])?.message || '', getUILanguage: () => locale }
  };
  script(w, 'src/lib/shared.js');
  return { w, store, sent, changes, failSave: (value) => { failSave = value; }, close: () => { observers.forEach((o) => o.disconnect()); dom.window.close(); } };
}

async function run() {
  {
    const f = fixture();
    script(f.w, 'src/content/ui.js');
    const show = f.w.NexusExt.UI.showAutoReportInvitation;
    Object.defineProperty(f.w.document, 'hidden', { configurable: true, value: true });
    await show();
    assert.equal(f.sent.length, 0, 'hidden tabs cannot consume the one-time invitation');
    Object.defineProperty(f.w.document, 'hidden', { configurable: true, value: false });
    await Promise.all([show(), show()]);
    assert.equal(f.w.document.querySelectorAll('.nxtk-report-invitation').length, 1);
    assert.match(f.w.document.querySelector('.nxtk-report-invitation').textContent, /stay off unless/);
    assert.equal(f.store.nxtk_settings?.AutoErrorReports, undefined, 'displaying invitation never enables reports');
    f.w.document.querySelector('.nxtk-report-invitation button:not(.nxtk-notice-action)').click();
    await show();
    assert.equal(f.sent.filter((m) => m.type === 'OPEN_AUTO_REPORT_CONSENT').length, 0, 'declining never requests access');
    f.close();
  }
  {
    const f = fixture(undefined, undefined, 'el'); script(f.w, 'src/content/ui.js');
    await f.w.NexusExt.UI.showAutoReportInvitation();
    const root = f.w.document.querySelector('.nxtk-report-invitation');
    // Where a report goes: the developer's dashboard, and a short message on Discord.
    assert.match(root.textContent, /ιδιωτικό πίνακα του δημιουργού.*κανάλι Discord/);
    assert.equal(root.getAttribute('role'), 'region');
    assert.ok(f.w.document.getElementById(root.getAttribute('aria-labelledby')));
    assert.ok(f.w.document.getElementById(root.getAttribute('aria-describedby')));
    const enable = root.querySelector('.nxtk-notice-action');
    f.failSave(true); enable.click(); await tick();
    assert.notEqual(f.store.nxtk_settings?.AutoErrorReports, true, 'a failed write leaves reporting off');
    assert.ok(!root.classList.contains('is-leaving'), 'a failed save keeps the invitation available');
    assert.match(root.querySelector('[role="alert"]').textContent, /Δοκιμάστε ξανά/);
    f.failSave(false); enable.click(); await tick();
    assert.equal(f.store.nxtk_settings.AutoErrorReports, true, 'one in-page click enables reports without another permission');
    assert.equal(f.sent.filter(m => m.type === 'SETTINGS_PATCH').length, 2);
    assert.equal(f.sent.some(m => m.type === 'OPEN_AUTO_REPORT_CONSENT'), false, 'no extra page opens');
    assert.match(f.w.document.querySelector('.nxtk-status-toast').textContent, /ενεργοποιήθηκαν/);
    f.close();
  }
  {
    const f = fixture(); script(f.w, 'src/content/ui.js');
    await f.w.NexusExt.UI.showAutoReportInvitation();
    const enable = f.w.document.querySelector('.nxtk-notice-action');
    enable.focus(); enable.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.ok(f.w.document.querySelector('.nxtk-report-invitation').classList.contains('is-leaving'));
    assert.equal(f.sent.some(m => m.type === 'SETTINGS_PATCH'), false, 'Escape dismisses without consenting');
    f.close();
  }
  {
    const f = fixture(); script(f.w, 'src/content/errors.js'); script(f.w, 'src/content/ui.js');
    const error = f.w.NexusExt.Errors.create('nexus_api_changed', { context: 'Reading collection response', record: false });
    f.w.NexusExt.UI.showError(error);
    const button = f.w.document.querySelector('[data-send-report]');
    assert.equal(button.textContent, 'Add details');
    button.click();
    assert.equal(f.sent.at(-1).type, 'OPEN_REPORT_PAGE');
    assert.equal(f.sent.at(-1).error.code, 'nexus_api_changed');
    assert.match(f.w.document.querySelector('.nxtk-error-code').textContent, /E-[a-z0-9]{7}/);
    f.close();
  }
  for (const failure of ['rejected', 'missing', 'runtime-error', 'throws']) {
    const f = fixture(); script(f.w, 'src/content/errors.js'); script(f.w, 'src/content/ui.js');
    const error = f.w.NexusExt.Errors.create('request_failed', { context: 'The selected incident', record: false });
    f.w.NexusExt.UI.showError(error);
    const button = f.w.document.querySelector('[data-send-report]');
    const send = f.w.chrome.runtime.sendMessage;
    let opening;
    f.w.chrome.runtime.sendMessage = (message, callback) => {
      if (message.type !== 'OPEN_REPORT_PAGE') return send(message, callback);
      f.sent.push(message);
      if (failure === 'throws') throw new Error('private diagnostic detail');
      opening = () => {
        f.w.chrome.runtime.lastError = failure === 'runtime-error' ? { message: 'private diagnostic detail' } : null;
        callback(failure === 'missing' ? undefined : { ok: failure === 'runtime-error', error: 'private diagnostic detail' });
        f.w.chrome.runtime.lastError = null;
      };
    };
    button.click();
    if (opening) {
      assert.equal(button.disabled, true, 'the same report cannot open twice while its first request is pending');
      assert.equal(button.getAttribute('aria-busy'), 'true');
      button.click();
      assert.equal(f.sent.filter((message) => message.type === 'OPEN_REPORT_PAGE').length, 1);
      opening();
    }
    const feedback = f.w.document.querySelector('[data-report-feedback]');
    assert.ok(feedback && !feedback.hidden, `${failure}: Add details must explain that the report page did not open`);
    assert.equal(feedback.getAttribute('role'), 'alert');
    assert.match(feedback.textContent, /Could not open the report page/);
    assert.doesNotMatch(feedback.textContent, /private diagnostic detail/);
    assert.equal(button.disabled, false, 'a failed open remains retryable');
    assert.equal(button.hasAttribute('aria-busy'), false);
    assert.ok(f.w.document.querySelector('[data-report]'), 'the GitHub report action remains available');
    const selected = f.sent.find((message) => message.type === 'OPEN_REPORT_PAGE').error;
    // A newer log entry must not change which incident this dialog opens on Retry.
    f.w.NXTK.recordError({ code: 'network_error', context: 'A later incident' });
    f.w.chrome.runtime.sendMessage = send;
    button.click();
    assert.equal(f.sent.at(-1).type, 'OPEN_REPORT_PAGE');
    assert.deepEqual(f.sent.at(-1).error, selected, 'retry opens the same incident snapshot');
    assert.equal(feedback.hidden, true, 'success clears the previous failure');
    assert.equal(button.disabled, false);
    assert.equal(f.store.nxtk_settings?.AutoErrorReports, undefined, 'opening details never changes reporting consent');
    f.close();
  }
  // Diagnostics issue #4: what Nexus shows in place of the file's link is quoted in the person's own dialog,
  // and never reaches the report page, the error log or a report.
  {
    const f = fixture(); script(f.w, 'src/content/errors.js'); script(f.w, 'src/content/ui.js');
    const notice = 'Error: This file can only be downloaded manually.';
    const error = f.w.NexusExt.Errors.create('no_nmm_link', { record: false, pageNotices: [notice] });
    f.w.NexusExt.UI.showError(f.w.NexusExt.Errors.normalize(error), { method: 'vortex' });
    const shown = f.w.document.querySelector('.nxtk-error-notice');
    assert.ok(shown, 'the dialog quotes the notice');
    assert.match(shown.textContent, /Nexus shows this on the file’s page:/);
    assert.match(shown.textContent, /“Error: This file can only be downloaded manually\.”/);
    f.w.document.querySelector('[data-send-report]').click();
    const opened = f.sent.at(-1);
    assert.equal(opened.type, 'OPEN_REPORT_PAGE');
    assert.equal(f.w.NXTK.buildErrorEntry(opened.error).pageNotices, undefined, 'the report page and the log never take it');
    assert.doesNotMatch(JSON.stringify(f.w.NXTK.buildErrorEntry(opened.error)), /manually/);
    f.close();
  }
  {
    const f = fixture(); script(f.w, 'src/content/errors.js'); script(f.w, 'src/content/ui.js');
    f.w.NexusExt.UI.showError(f.w.NexusExt.Errors.create('no_nmm_link', { record: false }), { method: 'vortex' });
    assert.equal(f.w.document.querySelector('.nxtk-error-notice'), null, 'no notice, no line');
    f.close();
  }
  for (const failure of ['rejected', 'throws']) {
    const f = fixture();
    for (const file of ['src/content/errors.js', 'src/content/storage.js', 'src/content/ui.js']) script(f.w, file);
    const patchSetting = f.w.NexusExt.Storage.patchSetting;
    let switches = 0;
    if (failure === 'throws') f.w.NexusExt.Storage.patchSetting = async () => { throw new Error('storage unavailable'); };
    else f.failSave(true);
    const error = f.w.NexusExt.Errors.create('no_nmm_link', { record: false });
    f.w.NexusExt.UI.showError(error, { method: 'vortex', onSwitchToBrowser: () => { switches++; } });
    const button = f.w.document.querySelector('[data-switch-browser]');
    button.click();
    assert.equal(button.disabled, true, 'switch stays busy while saving the download method');
    await tick();
    assert.ok(f.w.document.querySelector('#nxtk-error-modal'), `${failure} save keeps the error dialog available`);
    assert.equal(button.disabled, false, 'a failed switch can be retried');
    assert.equal(button.hasAttribute('aria-busy'), false);
    assert.match(f.w.document.querySelector('.nxtk-error-recovery[role="alert"]').textContent, /could not be saved/);
    assert.equal(f.w.document.querySelector('.nxtk-notice-toast'), null, 'a failed write never announces a switch');
    assert.equal(switches, 0, 'a failed write never retries in the unchanged download mode');
    f.failSave(false);
    f.w.NexusExt.Storage.patchSetting = patchSetting;
    button.click(); await tick();
    assert.equal(f.store.nxtk_settings.NDC_downloadMethod, 1);
    assert.equal(switches, 1, 'download retries only after the new mode is saved');
    assert.equal(f.w.document.querySelector('#nxtk-error-modal'), null);
    assert.match(f.w.document.querySelector('.nxtk-notice-toast').textContent, /Switched to browser downloads/);
    f.close();
  }
  {
    const error = { code: 'nexus_api_changed', context: 'Earlier collection failure', url: 'https://www.nexusmods.com/games/skyrim/collections/abc' };
    const f = fixture(fs.readFileSync('src/report-page/report.html', 'utf8'), `https://extension.test/report-page/report.html#${encodeURIComponent(JSON.stringify(error))}`);
    f.w.NXTK.buildReportPayload = async (selected) => ({ version: '3.1.1', browser: 'Chrome 155', errors: [], logs: [], currentError: selected,
      reference: f.w.NXTK.errorReference(selected), summary: '', note: '' });
    script(f.w, 'src/report-page/report.js'); await tick();
    const preview = JSON.parse(f.w.document.getElementById('rpPreview').textContent);
    assert.equal(preview.currentError.context, error.context, 'the chosen error survives a newer error in the local log');
    assert.equal(f.w.location.hash, '', 'diagnostics are removed from the address bar');
    assert.match(f.w.document.getElementById('rpErrorCode').textContent, /E-[a-z0-9]{7}/);
    const auto = f.w.document.getElementById('rpAuto');
    const details = f.w.document.getElementById('rpAutoDetails');
    const privateReports = f.w.document.getElementById('rpPrivateDiagnostics');
    assert.equal(privateReports.checked, false, 'private dashboard needs its own explicit consent');
    assert.equal(privateReports.disabled, true);
    assert.ok(details, 'extended diagnostics have a separate explicit choice');
    assert.equal(details.checked, false);
    assert.equal(details.disabled, true, 'extended reporting cannot be enabled without basic consent');
    auto.click(); await tick();
    assert.equal(details.disabled, false);
    assert.equal(details.checked, false, 'enabling basic reports does not consent to extra data');
    assert.equal(privateReports.checked, false, 'enabling basic reports never enables a dashboard installation identity');
    assert.equal(privateReports.disabled, false);
    privateReports.click(); await tick();
    assert.equal(f.store.nxtk_settings.PrivateDiagnostics, true);
    details.click(); await tick();
    assert.equal(f.store.nxtk_settings.AutoReportDiagnostics, true);
    auto.click(); await tick();
    assert.equal(f.store.nxtk_settings.AutoErrorReports, false);
    assert.equal(f.store.nxtk_settings.AutoReportDiagnostics, false);
    assert.equal(details.checked, false);
    assert.equal(details.disabled, true);
    assert.equal(f.store.nxtk_settings.PrivateDiagnostics, false);
    assert.equal(privateReports.checked, false);
    assert.equal(privateReports.disabled, true);
    f.close();
  }
  {
    const f = fixture(fs.readFileSync('src/report-page/report.html', 'utf8'), 'https://extension.test/report-page/report.html');
    const makePayload = (options) => ({ version: '3.1.1', browser: 'Chrome 155', errors: [], logs: [], currentError: null,
      reference: '', summary: options.summary, note: options.note });
    f.w.NXTK.buildReportPayload = async (_selected, options) => makePayload(options);
    script(f.w, 'src/report-page/report.js'); await tick();
    const preview = f.w.document.getElementById('rpPreview');
    const note = f.w.document.getElementById('rpNote');
    let release;
    let copied;
    f.w.NXTK.buildReportPayload = (_selected, options) => new Promise((resolve) => {
      release = () => resolve(makePayload(options));
    });
    f.w.NXTK.copyText = async (text) => { copied = JSON.parse(text); return true; };
    note.value = 'The report I clicked Copy for';
    f.w.document.getElementById('rpCopy').click();
    assert.equal(typeof release, 'function', 'copy waits for its fresh report snapshot');
    note.value = 'A later edit while storage is still being read';
    note.dispatchEvent(new f.w.Event('input', { bubbles: true }));
    release(); await tick();
    assert.equal(copied.note, 'The report I clicked Copy for', 'copy uses the requested snapshot even when a later edit supersedes its preview');
    assert.equal(JSON.parse(preview.textContent).note, '', 'an obsolete rebuild never overwrites the newer form preview');
    f.close();
  }
  console.log('Report consent/UI tests OK: one-time invitation, explicit opt-in, keyboard/accessibility, Greek copy, selected errors and copy snapshots.');
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
