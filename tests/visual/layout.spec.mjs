import http from 'node:http';
/* global window, getComputedStyle */
// Layout checks for every piece of UI the extension draws, at four screen sizes and three browser zoom
// levels. Browser zoom Z on a W×H screen is emulated as a W/Z × H/Z CSS viewport at device scale Z,
// which is what the page actually sees. Pages are local fixtures served for www.nexusmods.com, so the
// real content scripts run; the collection API answer is canned. Screenshots go to test-results/visual.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  closeExtension, extensionDir, extensionId, fixture, launchExtension, profileOf, root, serviceWorker, settle
} from './helpers.mjs';

const shotDir = path.join(root, 'test-results', 'visual');
fs.mkdirSync(shotDir, { recursive: true });

const SCREENS = [[3840, 2160], [2560, 1440], [1920, 1080], [1280, 720]];
const ZOOMS = [1, 1.25, 1.5];

async function settingsCategory(modal, name) {
  await expect(modal).toBeVisible();
  const picker = modal.locator('#nxtk-settings-category');
  if (await picker.isVisible()) await picker.selectOption(name);
  else await modal.locator(`[data-settings-tab="${name}"]`).click();
  await expect(modal.locator('[role="tabpanel"]:visible')).toHaveCount(1);
  await expect(modal.locator(`[data-settings-group="${name}"]`)).toBeVisible();
}

// Offline Chromium with the extension installed and the welcome tab closed (tests/visual/helpers.mjs).
const launchContext = ({ dir = extensionDir, userDataDir = null } = {}) => launchExtension({ extensions: [dir], userDataDir });

// Closes the dialogs on screen one at a time: each Escape has to take exactly the top one away.
async function dismissDialogs(page) {
  const backdrops = page.locator('.nxtk-modal-backdrop');
  for (let open = await backdrops.count(); open > 0; open -= 1) {
    await page.keyboard.press('Escape');
    await expect(backdrops, 'Escape closes the dialog on top').toHaveCount(open - 1);
  }
}

let context;
test.beforeAll(async () => {
  context = await launchContext();
});
test.afterAll(async () => { await closeExtension(context); });

for (const semanticMain of [false, true]) {
  test(`collection mounts and recovers without legacy container classes (${semanticMain ? 'semantic main' : 'mainContent'})`, async () => {
    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 800 });
    const url = 'https://www.nexusmods.com/games/skyrimspecialedition/collections/fallback';
    const root = semanticMain ? 'main' : '#mainContent';
    const html = semanticMain
      ? '<!doctype html><title>Collection</title><header><a href="/auth/sign_out">Sign out</a></header><main><h1>Test collection</h1><p>Collection content</p></main>'
      : fixture('visual-collection-page.html').replaceAll('class="next-container"', 'class="collection-content"');
    await page.route(url, route => route.fulfill({ status: 200, contentType: 'text/html', body: html }));
    await page.goto(url);
    const deck = page.locator('#nxtk-control-deck');
    await expect(deck).toBeVisible({ timeout: 30000 });
    expect(await deck.evaluate((node, selector) => node.parentElement.matches(selector), root)).toBe(true);
    const worker = await serviceWorker(context);
    const check = await worker.evaluate(async url => {
      const [tab] = await globalThis.chrome.tabs.query({ url });
      const [check] = await globalThis.chrome.scripting.executeScript({ target: { tabId: tab.id },
        func: () => globalThis.NexusExt.PageCheck.runChecks() });
      return check.result;
    }, url);
    expect(check.checks.find(c => c.id === 'deck-spot').ok).toBe(true);
    // Nexus re-renders the page while keeping the same route: the panel must self-heal once.
    await page.evaluate(() => document.getElementById('nxtk-control-deck').remove());
    await expect(deck).toBeVisible({ timeout: 15000 });
    await expect(deck).toHaveCount(1);
    await assertFits(page, '#nxtk-control-deck', 'fallback collection panel');
    await page.close();
  });
}

test('late collection content waits for mounting instead of declaring a page change', async () => {
  const page = await context.newPage();
  const url = 'https://www.nexusmods.com/games/skyrimspecialedition/collections/latecontent';
  await page.route(url, route => route.fulfill({ status: 200, contentType: 'text/html',
    body: fixture('collection-late-hydration.html') }));
  await page.goto(url);
  await expect(page.locator('#nxtk-settings-fab')).toBeVisible({ timeout: 20000 });
  const worker = await serviceWorker(context);
  const check = await worker.evaluate(async url => {
    const [tab] = await globalThis.chrome.tabs.query({ url });
    const [check] = await globalThis.chrome.scripting.executeScript({ target: { tabId: tab.id },
      func: () => globalThis.NexusExt.PageCheck.runChecks() });
    return check.result;
  }, url);
  expect(check.skipped).toBe('Collection panel still loading');
  expect(check.checks).toEqual([]);
  await page.evaluate(() => {
    const heading = document.createElement('h1');
    heading.textContent = 'Collection finally rendered';
    document.getElementById('mainContent').append(heading);
  });
  await expect(page.locator('#nxtk-control-deck')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#nxtk-control-deck')).toHaveCount(1);
  await page.close();
});

// The content script's own read of a file's Vortex page (…?tab=files&file_id=<id>&nmm=1). A navigation to
// that page still gets the fixture document.
async function routeVortexPage(page, fileId, answer) {
  await page.route((url) => url.searchParams.get('file_id') === String(fileId) && url.searchParams.get('nmm') === '1',
    (route) => (route.request().isNavigationRequest() ? route.fallback() : answer(route)));
}

// Where Nexus puts a signed-in visitor's Vortex link: the card's download-url.
const vortexCardPage = (fileId, nxm) => '<!doctype html><html><body><section id="section">'
  + `<mod-file-download file-id="${fileId}" user-is-logged-in="true" download-url="${nxm.replaceAll('&', '&amp;')}"></mod-file-download>`
  + '</section></body></html>';

test('download API fetch failure recovers through the file page without reporting a failed download', async () => {
  const worker = await serviceWorker(context);
  await worker.evaluate(async () => {
    await globalThis.chrome.storage.local.set({ nxtk_settings: { AutoErrorReports: false } });
  });
  const page = await openPage('https://www.nexusmods.com/newvegas/mods/100?tab=files', 1280, 800, 1);
  await expect(page.locator('#nxtk-settings-fab')).toBeVisible({ timeout: 20000 });
  await page.route('**/api/files/**', route => route.abort('failed'));
  const signed = 'nxm://newvegas/mods/100/files/200?key=test&expires=2000000000&user_id=7';
  await routeVortexPage(page, 200, route => route.fulfill({ status: 200, contentType: 'text/html', body: vortexCardPage(200, signed) }));
  const recovered = await worker.evaluate(async () => {
    const [tab] = await globalThis.chrome.tabs.query({ url: 'https://www.nexusmods.com/newvegas/mods/100?tab=files' });
    const [result] = await globalThis.chrome.scripting.executeScript({ target: { tabId: tab.id }, func: async () => {
      const errors = [];
      const record = globalThis.NXTK.recordError;
      globalThis.NXTK.recordError = entry => errors.push(entry);
      try {
        const result = await globalThis.NexusExt.NNW.getDownloadUrl({ fileId: '200', gameId: '130', isNMM: true,
          href: 'https://www.nexusmods.com/api/files/200?game=130' });
        return { result, errors };
      } finally { globalThis.NXTK.recordError = record; }
    } });
    return result.result;
  });
  expect(recovered.result.url).toBe(signed);
  expect(recovered.errors).toEqual([]);
  await page.close();
});

// Issue #30: Nexus sends a click on the download route on where a fetch cannot follow (to the nxm:// link
// itself), so the route could not be read and the click ended as a lost connection. The click now opens
// the route as Nexus's own button does. Here a fetch of it fails and the page load is cut off as a hand-off
// to another program is (ERR_ABORTED), which keeps the page, so the request shows the route was opened.
test('Vortex: a download route a fetch cannot read is opened the way the click opens it (#30)', async () => {
  const { ext, patch } = await extensionPage();
  await patch({ NDC_downloadMethod: 0, ShowAlertsOnError: true });
  const pageUrl = 'https://www.nexusmods.com/skyrimspecialedition/mods/12604?tab=files';
  const page = await openPage(pageUrl, 1280, 800, 1);
  await expect(page.locator('#nxtk-settings-fab')).toBeVisible({ timeout: 20000 });
  const uid = 1704 * 2 ** 32 + 35409;
  const routeUrl = `https://www.nexusmods.com/api/files/${uid}/download?nmm=1`;
  const opened = [];
  await page.route('**/api/files/**', (route) => {
    if (!route.request().isNavigationRequest()) return route.abort('failed');
    opened.push(route.request().url());
    return route.abort('aborted');
  });
  await page.route('**/Core/Libs/Common/Managers/Downloads**', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ url: 'https://cf-files.nexus-cdn.com/skyrimspecialedition/12604/SkyUI.7z?md5=x&expires=2000000000' })
  }));
  await page.evaluate(({ uid, routeUrl }) => {
    const host = document.createElement('mod-file-download');
    host.setAttribute('file', JSON.stringify({ id: 35409 }));
    host.setAttribute('game-id', '1704');
    const outer = host.attachShadow({ mode: 'open' });
    const modal = document.createElement('mod-download-modal');
    modal.setAttribute('file', JSON.stringify({ uid, downloadUrl: routeUrl.replace('?nmm=1', ''), vortexDownloadUrl: routeUrl }));
    outer.append(modal);
    modal.attachShadow({ mode: 'open' }).innerHTML = '<button id="v">Mod manager download</button>';
    document.body.append(host);
  }, { uid, routeUrl });
  await page.locator('mod-file-download').locator('#v').click();
  await expect.poll(() => opened, { timeout: 15000 }).toEqual([routeUrl]);
  await expect(page.locator('.nxtk-status-toast[role="status"]')).toContainText(/Sent to Vortex/, { timeout: 5000 });
  await expect(page.locator('[data-retry]'), 'no error dialog').toHaveCount(0);
  expect(page.url(), 'and the page stays').toBe(pageUrl);
  await page.close();
  await ext.close();
});

for (const [status, code] of [[200, ''], [403, 'access_denied'], [404, 'file_not_found']]) {
  test(`Vortex: classic #30 button keeps the Vortex page's HTTP ${status}`, async () => {
    const { ext, patch, read } = await extensionPage();
    let page;
    try {
      await patch({ NDC_downloadMethod: 0, AutoStartDownload: true, AutoCloseTab: true,
        AutoErrorReports: false, ShowAlertsOnError: true }, { nxtk_error_log: [] });
      page = await context.newPage();
      const pageUrl = 'https://www.nexusmods.com/thebloodofdawnwalker/mods/224';
      const routeUrl = `https://www.nexusmods.com/api/files/${9719 * 2 ** 32 + 3357}/download?nmm=1`;
      const opened = [];
      const generated = [];
      let routeFetches = 0;
      let pageFetches = 0;
      await page.route(pageUrl, route => route.fulfill({ status: 200, contentType: 'text/html',
        body: fixture('visual-mod-page.html').replace('data-game-id="1704"', 'data-game-id="9719"') }));
      await page.route('https://api.nexusmods.com/v2/graphql', route => {
        if (route.request().method() !== 'POST' || route.request().postDataJSON()?.operationName !== 'GameId') return route.fallback();
        return route.fulfill({ status: 200, contentType: 'application/json',
          headers: { 'access-control-allow-origin': 'https://www.nexusmods.com', 'access-control-allow-credentials': 'true' },
          body: JSON.stringify({ data: { game: { id: 9719, domainName: 'thebloodofdawnwalker' } } }) });
      });
      await page.route('**/api/files/**', route => {
        if (!route.request().isNavigationRequest()) {
          routeFetches += 1;
          return route.abort('failed');
        }
        opened.push(route.request().url());
        return route.abort('aborted');
      });
      // A Vortex link is never asked of the generator: it answers with a browser link at best.
      await page.route('**/Core/Libs/Common/Managers/Downloads**', route => {
        generated.push(Object.fromEntries(new URLSearchParams(route.request().postData())));
        return route.fulfill({ status: 200, contentType: 'application/json',
          body: JSON.stringify({ url: 'https://cf-files.nexus-cdn.com/thebloodofdawnwalker/224/Mod.zip?md5=x&expires=2000000000' }) });
      });
      // The file's Vortex page, answered with a page that has no link (200) or refused (403, 404).
      await routeVortexPage(page, 3357, route => {
        pageFetches += 1;
        return route.fulfill({ status, contentType: 'text/html',
          body: status === 200 ? '<!doctype html><html><body><section id="section"><p>Files</p></section></body></html>' : '' });
      });
      await page.goto(pageUrl);
      await expect(page.locator('#nxtk-settings-fab')).toBeVisible({ timeout: 20000 });
      await page.evaluate(href => {
        const link = document.createElement('a');
        link.id = 'issue-30-classic';
        link.href = href;
        link.textContent = 'Mod Manager Download';
        document.querySelector('#section main').append(link);
      }, routeUrl);
      await page.locator('#issue-30-classic').click();
      if (status === 200) {
        await expect.poll(() => opened).toEqual([routeUrl]);
        await expect(page.locator('.nxtk-status-toast[role="status"]')).toContainText('Sent to Vortex');
        await expect(page.locator('[data-retry]')).toHaveCount(0);
        expect(await read('nxtk_error_log')).toEqual([]);
      } else {
        await expect(page.locator('#nxtk-error-modal .nxtk-error-code')).toContainText(code);
        await expect.poll(async () => (await read('nxtk_error_log'))?.map(entry => entry.code)).toEqual([code]);
        expect(opened).toEqual([]);
        await expect(page.locator('.nxtk-status-toast[role="status"]').filter({ hasText: 'Sent to Vortex' })).toHaveCount(0);
      }
      expect(routeFetches).toBe(1);
      expect(pageFetches).toBe(1);
      expect(generated).toEqual([]);
      expect(page.url()).toBe(pageUrl);
      expect(page.isClosed()).toBe(false);
    } finally {
      await page?.close();
      await ext.close();
    }
  });
}

// Issue #33: in a mod's archived files only the top file got download buttons. The extension's own content
// script on the archived category of the classic files tab, including a file Nexus draws after the page.
test('archived files: every file gets its own download buttons, also one drawn later (#33)', async () => {
  const { ext, patch } = await extensionPage();
  let page;
  try {
    await patch({ HandleArchivedFiles: true });
    page = await context.newPage();
    const mod = 'https://www.nexusmods.com/riseofthetombraider/mods/23';
    const url = `${mod}?tab=files&category=archived`;
    await page.route(url, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: fixture('mod-files-archived.html') }));
    await page.goto(url);
    // The parts of its box that show: what Nexus put there is hidden, not taken away.
    const hrefs = (id) => page.locator(`#file-expander-header-${id} + dd .accordion-downloads > *`).evaluateAll((parts) => parts
      .filter((part) => getComputedStyle(part).display !== 'none')
      .flatMap((part) => (part.tagName === 'A' ? [part] : [...part.querySelectorAll('a')])).map((a) => a.href));
    const buttons = (id) => [`${mod}?tab=files&file_id=${id}&nmm=1`, `${mod}?tab=files&file_id=${id}`];
    for (const id of ['301', '202', '101', '55', '92']) {
      await expect.poll(() => hrefs(id), { timeout: 15000, message: `archived file ${id} has its own buttons` }).toEqual(buttons(id));
    }
    expect(await hrefs('77'), 'a notice Nexus put in the box stays').toEqual([]);
    await page.evaluate(() => document.querySelector('dl.accordion').insertAdjacentHTML('beforeend',
      '<dt id="file-expander-header-44" class="file-expander-header" data-id="44"><p>Late</p></dt>'
      + '<dd data-id="44"><div class="tabbed-block"><ul class="accordion-downloads"></ul></div></dd>'));
    await expect.poll(() => hrefs('44'), { timeout: 5000, message: 'a file drawn later gets its buttons' }).toEqual(buttons('44'));
  } finally {
    await page?.close();
    await ext.close();
  }
});

test('automatic reports: accessible one-time Nexus invitation without extra permissions', async () => {
  const worker = await serviceWorker(context);
  await worker.evaluate(async () => {
    await globalThis.chrome.storage.local.set({ nxtk_settings: { AutoErrorReports: false }, nxtk_auto_report_prompt_v1: { pending: true, shown: false } });
  });
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('https://www.nexusmods.com/skyrimspecialedition/mods/12604');
  const notice = page.locator('.nxtk-report-invitation');
  await expect(notice).toBeVisible({ timeout: 30000 });
  await expect(notice).toHaveAttribute('role', 'region');
  expect(await worker.evaluate(async () => (await globalThis.chrome.storage.local.get('nxtk_settings')).nxtk_settings.AutoErrorReports)).toBe(false);
  const enable = notice.locator('.nxtk-notice-action');
  await enable.focus(); await page.keyboard.press('Escape');
  await expect(notice).toHaveCount(0);
  expect(await worker.evaluate(async () => (await globalThis.chrome.storage.local.get('nxtk_settings')).nxtk_settings.AutoErrorReports)).toBe(false);
  await page.reload();
  await expect(page.locator('#nxtk-settings-fab')).toBeVisible({ timeout: 30000 });
  await expect(notice).toHaveCount(0);
  // A fresh prompt state simulates a separate user for the positive opt-in path.
  await worker.evaluate(async () => { await globalThis.chrome.storage.local.set({ nxtk_auto_report_prompt_v1: { pending: true, shown: false } }); });
  await page.reload(); await expect(notice).toBeVisible({ timeout: 30000 });
  await page.screenshot({ path: path.join(shotDir, 'auto-reports-invitation.png') });
  for (const width of [853, 390]) {
    await page.setViewportSize({ width, height: 800 });
    const box = await notice.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
    await page.screenshot({ path: path.join(shotDir, `auto-reports-invitation-${width}.png`) });
  }
  const greek = JSON.parse(fs.readFileSync(path.join(extensionDir, '_locales/el/messages.json'), 'utf8'));
  await worker.evaluate(async (messages) => {
    const [tab] = await globalThis.chrome.tabs.query({ url: 'https://www.nexusmods.com/skyrimspecialedition/mods/12604' });
    await globalThis.chrome.scripting.executeScript({ target: { tabId: tab.id }, args: [messages], func: (messages) => {
      globalThis.chrome.i18n.getMessage = key => messages[key]?.message || '';
      globalThis.NXTK.setForceEnglish(false);
      const root = document.querySelector('.nxtk-report-invitation');
      root.querySelector('strong').textContent = messages.autoPromptTitle.message;
      root.querySelector('#nxtk-report-invitation-description').textContent = messages.autoPromptBody.message;
      root.querySelector('.nxtk-notice-action').textContent = messages.autoEnable.message;
      root.querySelector('.nxtk-report-invitation-privacy').textContent = messages.autoPrivacyLink.message;
      root.querySelector('button:not(.nxtk-notice-action)').textContent = messages.autoNoThanks.message;
    } });
  }, greek);
  await page.screenshot({ path: path.join(shotDir, 'auto-reports-invitation-greek-390.png') });
  for (const [width, height] of [[640, 360], [320, 480]]) {
    await page.setViewportSize({ width, height });
    const box = await notice.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(height);
    await enable.focus();
    await expect(enable).toBeInViewport();
    await page.screenshot({ path: path.join(shotDir, `auto-reports-invitation-zoom-${width}.png`) });
  }
  const pagesBefore = context.pages().length;
  await enable.focus(); await page.keyboard.press('Enter');
  await expect(notice).toHaveCount(0);
  await expect(page.locator('.nxtk-status-toast')).toContainText('ενεργοποιήθηκαν');
  expect(context.pages().length).toBe(pagesBefore);
  expect(await worker.evaluate(async () => (await globalThis.chrome.storage.local.get('nxtk_settings')).nxtk_settings.AutoErrorReports)).toBe(true);
  await worker.evaluate(async () => { await globalThis.chrome.storage.local.set({ nxtk_settings: { AutoErrorReports: false } }); });
  await page.close();
});

test('reporting CORS: manual and background delivery work without relay host permissions', async () => {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      requests.push({ method: req.method, path: req.url, origin: req.headers.origin, body });
      if (req.url !== '/no-cors') {
        res.setHeader('access-control-allow-origin', req.headers.origin || '*');
        res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
        res.setHeader('access-control-allow-headers', 'content-type');
      }
      if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true, configured: true, id: 'local-cors-test' }));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const route = r => r.continue();
  await context.route(`${base}/**`, route);
  const worker = await serviceWorker(context);
  let page;
  try {
    const result = await worker.evaluate(async (base) => {
      const manifest = globalThis.chrome.runtime.getManifest();
      const response = await fetch(`${base}/cors`, { method: 'POST', mode: 'cors', headers: { 'content-type': 'application/json' }, body: '{}' });
      let blocked = false;
      try { await fetch(`${base}/no-cors`, { method: 'POST', mode: 'cors', headers: { 'content-type': 'application/json' }, body: '{}' }); }
      catch (_) { blocked = true; }
      return { manifest, body: await response.json(), blocked };
    }, base);
    // The one optional host is JDownloader's local interface (issue #56); reporting asks for none.
    expect(result.manifest.optional_host_permissions || []).toEqual(['http://127.0.0.1:9666/*']);
    expect(result.manifest.host_permissions).toEqual(['https://www.nexusmods.com/*']);
    expect(result.body.ok).toBe(true);
    expect(result.blocked).toBe(true);
    const id = new URL(worker.url()).host;
    page = await context.newPage();
    await page.goto(`chrome-extension://${id}/report-page/report.html`);
    await page.waitForFunction(() => document.getElementById('rpPreview').textContent.includes('schema'));
    await page.evaluate((base) => {
      globalThis.chrome.permissions.request = () => { throw new Error('No extra permission may be requested'); };
      globalThis.NXTK.RELAY_HEALTH_URL = `${base}/health`;
      globalThis.NXTK.RELAY_REPORT_URL = `${base}/cors`;
    }, base);
    await page.locator('#rpSummary').fill('Local CORS test');
    await page.locator('#rpSend').click();
    await expect(page.locator('#rpReference')).toHaveText('local-cors-test');
    await worker.evaluate(async (base) => {
      await globalThis.chrome.storage.local.set({ nxtk_settings: { AutoErrorReports: true } });
      const reporter = new globalThis.NXTKAutoReports.Reporter({
        kit: globalThis.NXTK, api: globalThis.chrome,
        read: globalThis.storageGetLocal, write: globalThis.storageSetLocal,
        fetchImpl: (_url, init) => fetch(`${base}/cors`, init)
      });
      try {
        await reporter.enqueue(globalThis.NXTK.buildErrorEntry({ code: 'nexus_api_changed', context: 'CORS integration check' }));
        await reporter.flush();
      } finally {
        await globalThis.chrome.storage.local.set({ nxtk_settings: { AutoErrorReports: false } });
        await reporter.stop();
      }
    }, base);
    const posts = requests.filter(r => r.method === 'POST').map(r => JSON.parse(r.body));
    expect(posts.some(p => p.kind === 'manual')).toBe(true);
    expect(posts.some(p => p.kind === 'auto')).toBe(true);
    expect(requests.filter(r => r.method === 'POST').every(r => /^chrome-extension:\/\//.test(r.origin || ''))).toBe(true);
  } finally {
    await page?.close();
    await context.unroute(`${base}/**`, route);
    await new Promise(resolve => server.close(resolve));
  }
});

async function openPage(url, width, height, zoom) {
  const page = await context.newPage();
  await page.setViewportSize({ width: Math.round(width / zoom), height: Math.round(height / zoom) });
  await page.goto(url);
  return page;
}

// No horizontal scrollbar, and every box of the given selector sits fully inside the viewport.
async function assertFits(page, selector, label) {
  const result = await page.evaluate((sel) => {
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const overflowX = document.documentElement.scrollWidth - vw;
    const boxes = Array.from(document.querySelectorAll(sel)).map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: r.width, h: r.height };
    });
    return { vw, vh, overflowX, boxes };
  }, selector);
  expect(result.overflowX, `${label}: page scrolls horizontally`).toBeLessThanOrEqual(1);
  expect(result.boxes.length, `${label}: ${selector} not found`).toBeGreaterThan(0);
  for (const b of result.boxes) {
    expect(b.left, `${label}: left edge clipped`).toBeGreaterThanOrEqual(-1);
    expect(b.right, `${label}: right edge clipped`).toBeLessThanOrEqual(result.vw + 1);
    if (selector !== '.nxtk-deck') {
      expect(b.top, `${label}: top clipped`).toBeGreaterThanOrEqual(-1);
      expect(b.bottom, `${label}: bottom clipped`).toBeLessThanOrEqual(result.vh + 1);
    }
  }
  return result;
}

for (const [w, h] of SCREENS) {
  for (const zoom of ZOOMS) {
    const tag = `${w}x${h}@${Math.round(zoom * 100)}`;

    test(`settings button and modal fit at ${tag}`, async () => {
      const page = await openPage('https://www.nexusmods.com/skyrimspecialedition/mods/1', w, h, zoom);
      const fab = page.locator('#nxtk-settings-fab');
      await expect(fab).toBeVisible({ timeout: 20000 });
      await assertFits(page, '#nxtk-settings-fab', `${tag} FAB`);
      const fabBox = await fab.boundingBox();
      expect(Math.min(fabBox.width, fabBox.height), 'FAB is a usable touch target').toBeGreaterThanOrEqual(36);
      await fab.click();
      const modal = page.locator('.nxtk-modal').first();
      await expect(modal).toBeVisible({ timeout: 10000 });
      await settle(page);
      await assertFits(page, '.nxtk-modal', `${tag} settings modal`);
      // The modal's content must be reachable: it scrolls inside itself, not the page.
      const scrolls = await modal.evaluate((el) => {
        const inner = el.querySelector('.nxtk-modal-scroll') || el;
        return inner.scrollHeight <= inner.clientHeight + 1 || ['auto', 'scroll'].includes(getComputedStyle(inner).overflowY);
      });
      expect(scrolls, `${tag}: settings content is not reachable`).toBe(true);
      await page.screenshot({ path: path.join(shotDir, `settings-${tag}.png`) });
      await page.close();
    });

    test(`collection deck and mod picker fit at ${tag}`, async () => {
      const page = await openPage('https://www.nexusmods.com/games/skyrimspecialedition/collections/abc123', w, h, zoom);
      const deck = page.locator('#nxtk-control-deck');
      await expect(deck).toBeVisible({ timeout: 30000 });
      await settle(page);
      await assertFits(page, '.nxtk-deck', `${tag} deck`);
      // Official API: newer published revision badge.
      await expect(deck.locator('.nxtk-badge-new')).toBeVisible({ timeout: 10000 });
      await assertFits(page, '.nxtk-badge-new', `${tag} new-revision badge`);
      await page.screenshot({ path: path.join(shotDir, `deck-${tag}.png`), fullPage: true });
      // The mod picker: split-button menu → "Select mods".
      await deck.locator('#nxtk-menu-toggle').click();
      await page.locator('#nxtk-select-mods').click({ timeout: 10000 });
      const modal = page.locator('.nxtk-modal').first();
      await expect(modal).toBeVisible({ timeout: 10000 });
      await settle(page);
      await assertFits(page, '.nxtk-modal', `${tag} mod picker`);
      // Update badges and endorse/track buttons from the batched details, inside each row.
      await expect(modal.locator('.nxtk-tag-update').first()).toBeVisible({ timeout: 10000 });
      await expect(modal.locator('[data-mod-action="endorse"]').first()).toBeVisible();
      const rowsFit = await modal.evaluate((el) => Array.from(el.querySelectorAll('.nxtk-mod-item')).slice(0, 10).every((row) => {
        const r = row.getBoundingClientRect();
        return Array.from(row.querySelectorAll('.nxtk-mini-btn, .nxtk-tag-update')).every((b) => {
          const q = b.getBoundingClientRect();
          return q.left >= r.left - 1 && q.right <= r.right + 1;
        });
      }));
      expect(rowsFit, `${tag}: row extras overflow their row`).toBe(true);
      // A click on a row button must not toggle the row's selection.
      const firstRow = modal.locator('.nxtk-mod-item').filter({ has: page.locator('[data-mod-action]') }).first();
      const selectedBefore = await firstRow.evaluate((row) => row.classList.contains('nxtk-selected'));
      await page.route('https://api.nexusmods.com/v2/graphql', (route) => route.fulfill({
        status: 200, contentType: 'application/json',
        headers: { 'access-control-allow-origin': 'https://www.nexusmods.com', 'access-control-allow-credentials': 'true' },
        body: JSON.stringify({ data: { createModEndorsement: { success: true }, abstainFromModEndorsement: { success: true }, trackMod: { success: true } } })
      }));
      await firstRow.locator('[data-mod-action^="track"]').click();
      await expect(firstRow.locator('[data-mod-action="untrack"]')).toBeVisible({ timeout: 5000 });
      expect(await firstRow.evaluate((row) => row.classList.contains('nxtk-selected'))).toBe(selectedBefore);
      await page.screenshot({ path: path.join(shotDir, `picker-${tag}.png`) });
      await page.close();
    });
  }
}

test('popup and onboarding pages do not overflow', async () => {
  const worker = await serviceWorker(context);
  const id = new URL(worker.url()).host;
  for (const [name, file, vw, vh] of [
    ['popup', 'popup/popup.html', 380, 600],
    ['onboarding-720p-150', 'onboarding/welcome.html', 853, 480],
    ['onboarding-4k', 'onboarding/welcome.html', 3840, 2160]
  ]) {
    const page = await context.newPage();
    await page.setViewportSize({ width: vw, height: vh });
    await page.goto(`chrome-extension://${id}/${file}`);
    await settle(page);
    const overflowX = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflowX, `${name} scrolls horizontally`).toBeLessThanOrEqual(1);
    await page.screenshot({ path: path.join(shotDir, `${name}.png`) });
    await page.close();
  }
});

test('page-change notice fits at 1280x720@150 and 3840x2160', async () => {
  for (const [w, h, zoom] of [[1280, 720, 1.5], [3840, 2160, 1]]) {
    // A file page with no download control makes the page check raise its notice.
    const page = await openPage('https://www.nexusmods.com/skyrimspecialedition/mods/1?tab=files&file_id=42', w, h, zoom);
    await expect(page.locator('.nxtk-notice-toast')).toBeVisible({ timeout: 30000 });
    await settle(page);
    await assertFits(page, '.nxtk-notice-toast', `notice ${w}x${h}@${zoom * 100}`);
    await page.screenshot({ path: path.join(shotDir, `notice-${w}x${h}@${Math.round(zoom * 100)}.png`) });
    await page.close();
  }
});

test('report page: connection failures keep the description and show a retry and GitHub fallback', async () => {
  const worker = await serviceWorker(context);
  const id = new URL(worker.url()).host;
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`chrome-extension://${id}/report-page/report.html`);
  await page.waitForFunction(() => document.getElementById('rpPreview')?.textContent.includes('schema'));
  const configured = await page.evaluate(() => globalThis.NXTK.RELAY_CONFIGURED);
  if (!configured) {
    await expect(page.locator('#rpSend')).toBeDisabled();
    await expect(page.locator('#rpStatus')).toContainText(/not set up/i);
    await expect(page.locator('#rpGithub')).toHaveClass(/rp-primary/);
  }
  // A send that fails shows the cause, the fallback and (when it can help) a retry.
  await page.evaluate(() => {
    globalThis.NXTK.RELAY_CONFIGURED = true;
    globalThis.NXTK.checkRelayHealth = async () => ({ ok: false, reason: 'unreachable' });
    globalThis.chrome.permissions.contains = async () => true;
    globalThis.chrome.permissions.request = async () => true;
    document.getElementById('rpSend').disabled = false;
  });
  await page.locator('#rpSummary').fill('Download never starts');
  await page.click('#rpSend');
  await expect(page.locator('#rpStatus')).toContainText(/could not be reached/i);
  await expect(page.locator('#rpFallback')).toBeVisible();
  await expect(page.locator('#rpRetry')).toBeVisible();
  const overflowX = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflowX).toBeLessThanOrEqual(1);
  await page.screenshot({ path: path.join(shotDir, 'report-fallback.png'), fullPage: true });
  await page.close();
});

test('report workspace: preview, validation, redaction, one send and JSON export', async () => {
  const worker = await serviceWorker(context);
  const id = new URL(worker.url()).host;
  const page = await context.newPage();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`chrome-extension://${id}/report-page/report.html`);
  await page.waitForFunction(() => document.getElementById('rpPreview').textContent.includes('schema'));
  await page.click('#rpSend');
  await expect(page.locator('#rpStatus')).toContainText(/summary or describe/i);
  await expect(page.locator('#rpSummary')).toBeFocused();
  await page.locator('#rpSummary').fill('Vortex does not open');
  await page.locator('#rpNote').fill('The download button says ready, but Vortex does not open. My token=private is redacted.');
  await page.locator('input[value="vortex"]').check({ force: true });
  await page.locator('.rp-reproduction summary').click();
  await page.locator('#rpSteps').fill('1. Open a mod\n2. Click Mod manager download');
  await page.locator('#rpExpected').fill('Vortex opens the selected file.');
  await page.locator('#rpContact').fill('bad-email');
  await page.click('#rpSend');
  await expect(page.locator('#rpStatus')).toContainText(/valid e-mail/i);
  await page.locator('#rpContact').fill('reply@example.com');
  await page.click('#rpJsonTab');
  await expect(page.locator('#rpPreview')).toContainText('Vortex opens the selected file.');
  const preview = JSON.parse(await page.locator('#rpPreview').textContent());
  expect(preview.category).toBe('vortex');
  expect(preview.note).not.toContain('private');
  expect(preview.contact).toBe('reply@example.com');
  await page.locator('#rpJsonTab').press('ArrowLeft');
  await expect(page.locator('#rpSummaryTab')).toBeFocused();
  await expect(page.locator('#rpOverview')).toBeVisible();
  await page.evaluate(() => { document.activeElement.blur(); window.scrollTo(0, 0); });
  await page.screenshot({ path: path.join(shotDir, 'report-workspace.png'), fullPage: true });
  await page.evaluate(() => {
    window.reportTestCalls = [];
    globalThis.NXTK.checkRelayHealth = async () => ({ ok: true });
    globalThis.chrome.permissions.contains = async () => true;
    globalThis.chrome.permissions.request = async () => true;
    globalThis.NXTK.sendReportPayload = async (payload) => {
      window.reportTestCalls.push(payload);
      await new Promise(resolve => setTimeout(resolve, 100));
      return { ok: true, id: 'test-reference' };
    };
  });
  await page.click('#rpSend');
  await expect(page.locator('#rpSuccess')).toBeVisible();
  await expect(page.locator('#rpReference')).toHaveText('test-reference');
  await expect(page.locator('#rpSend')).toBeDisabled();
  const sent = await page.evaluate(() => window.reportTestCalls);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toEqual(preview);
  await page.screenshot({ path: path.join(shotDir, 'report-success.png'), fullPage: true });
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#rpSave')]);
  const saved = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
  expect(saved.summary).toBe(preview.summary);
  expect(saved.steps).toBe(preview.steps);
  await page.close();
});

test('report workspace: responsive layout and Greek text fit without overflow', async () => {
  const worker = await serviceWorker(context);
  const id = new URL(worker.url()).host;
  await worker.evaluate(async () => globalThis.chrome.storage.local.set({ nxtk_settings: { AutoErrorReports: false, AutoReportDiagnostics: false } }));
  const page = await context.newPage();
  await page.goto(`chrome-extension://${id}/report-page/report.html`);
  await page.locator('.rp-auto summary').click();
  await expect(page.locator('#rpAutoDetails')).toBeDisabled();
  await expect(page.locator('#rpAutoDetails')).not.toBeChecked();
  await page.locator('#rpAuto').check();
  await expect(page.locator('#rpAutoDetails')).toBeEnabled();
  await expect(page.locator('#rpAutoDetails')).not.toBeChecked();
  await page.locator('#rpAutoDetails').check();
  await expect.poll(async () => worker.evaluate(async () => (await globalThis.chrome.storage.local.get('nxtk_settings')).nxtk_settings.AutoReportDiagnostics)).toBe(true);
  await expect(page.locator('#rpAuto')).toBeEnabled();
  await page.locator('#rpAuto').uncheck();
  await expect(page.locator('#rpAutoDetails')).toBeDisabled();
  await expect(page.locator('#rpAutoDetails')).not.toBeChecked();
  await expect.poll(async () => worker.evaluate(async () => (await globalThis.chrome.storage.local.get('nxtk_settings')).nxtk_settings.AutoReportDiagnostics)).toBe(false);
  await page.locator('#rpSummary').fill('Download stops after the Nexus verification');
  for (const [width, height] of [[1920, 1080], [853, 480], [390, 844]]) {
    await page.setViewportSize({ width, height });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${width}: report workspace overflows`).toBeLessThanOrEqual(1);
    await expect(page.locator('#rpSend')).toBeVisible();
    await page.screenshot({ path: path.join(shotDir, `report-${width}.png`), fullPage: true });
  }
  const greek = JSON.parse(fs.readFileSync(path.join(extensionDir, '_locales/el/messages.json'), 'utf8'));
  await page.evaluate((messages) => {
    globalThis.chrome.i18n.getMessage = key => messages[key]?.message || '';
    globalThis.NXTK.setForceEnglish(false);
    globalThis.NXTK.applyI18nTo(document);
    document.documentElement.lang = 'el';
  }, greek);
  await page.setViewportSize({ width: 1280, height: 1000 });
  await expect(page.locator('#rpDetailsTitle')).toHaveText('Περιγραφή προβλήματος');
  await expect(page.locator('#rpAutoDetailsDesc')).toContainText('Ξεχωριστή επιλογή');
  await page.locator('.rp-auto').screenshot({ path: path.join(shotDir, 'auto-diagnostics-consent-greek.png') });
  await page.screenshot({ path: path.join(shotDir, 'report-greek.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await page.close();
});

test('debug log page: problems in words, filters, copying, pause, clear and no overflow', async () => {
  const worker = await serviceWorker(context);
  const id = new URL(worker.url()).host;
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`chrome-extension://${id}/debug-page/debug.html`);
  // What is copied is noted here: a test may not read the clipboard of an extension page.
  await page.evaluate(() => { navigator.clipboard.writeText = async (text) => { window.copied = text; }; });
  await page.evaluate(() => new Promise((r) => globalThis.chrome.storage.local.set({ nxtk_error_log: [
    { at: Date.now() - 3000, code: 'queue_item_failed', causeCode: 'timeout', status: 504, run: 'A-7K2F', context: 'Downloading queued file 42 for game 1704 (timeout, all)', technicalMessage: 'page HTTP 504' }
  ], nxtk_debug_log: [
    { at: Date.now(), level: 'info', page: 'mod', text: 'hello <img src=x onerror=alert(1)>' },
    { at: Date.now(), level: 'debug', page: 'mod', text: 'saved to C:\\Users\\Jane\\Downloads\\x.zip' },
    { at: Date.now(), level: 'error', page: 'collection', text: 'file 42 failed: timeout', run: 'A-7K2F', stage: 'failed', ms: 1205, dest: 'browser' }
  ] }, r)));
  const rows = page.locator('.db-row');
  await expect(rows).toHaveCount(3);
  await expect(page.locator('.db-log img')).toHaveCount(0);
  await expect(page.locator('#dbLog'), 'a line an older version stored is cleaned before it is shown').not.toContainText('Jane');
  // What went wrong is said in words, with what to do, and leads to its own steps.
  await expect(page.locator('.db-problem')).toHaveCount(1);
  await expect(page.locator('.db-problem-text')).toHaveText('A file of a collection was not downloaded. Nexus Mods took too long to respond.');
  await expect(page.locator('.db-problem-fix')).toHaveText('Check your connection, then retry.');
  await page.locator('.db-problem .nxtk-btn').click();
  await expect(rows).toHaveCount(1);
  await expect(page.locator('#dbRunFilter')).toHaveValue('A-7K2F');
  await page.selectOption('#dbRunFilter', 'all');
  // A level shows that level; two of them show both.
  await page.locator('.db-stat-debug').click();
  await expect(rows).toHaveCount(1);
  await page.locator('.db-stat-error').click();
  await expect(rows).toHaveCount(2);
  await expect(page.locator('.db-stat-error')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.db-stat-pill[data-level="all"]').click();
  await expect(rows).toHaveCount(3);
  // A click on a line copies it, and so does Enter once the arrow keys are on it.
  const clipboard = () => page.evaluate(() => window.copied);
  await rows.nth(2).locator('time').click();
  await expect(page.locator('#dbToast')).toBeVisible();
  expect(await clipboard()).toMatch(/Z ERROR \[collection\] \[A-7K2F failed 1205ms browser\] file 42 failed: timeout$/);
  await page.locator('#dbLog').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect.poll(clipboard).toMatch(/INFO \[mod\] hello <img/);
  // The buttons keep their icons beside their text.
  await expect(page.locator('.db-actions .nxtk-btn svg:visible')).toHaveCount(5);
  // Live: a new entry written by the background appears without reloading; paused, it waits for Continue.
  const append = (text) => page.evaluate((line) => new Promise((r) => globalThis.chrome.storage.local.get('nxtk_debug_log', (o) => globalThis.chrome.storage.local.set({ nxtk_debug_log: [...o.nxtk_debug_log, { at: Date.now(), level: 'warn', page: 'mod', text: line }] }, r))), text);
  await page.locator('#dbPauseFeed').click();
  await expect(page.locator('#dbPauseLabel')).toHaveText('Continue');
  await append('later');
  await expect(rows).toHaveCount(3);
  await page.locator('#dbPauseFeed').click();
  await expect(rows).toHaveCount(4);
  await page.fill('#dbSearch', 'later');
  await expect(rows).toHaveCount(1);
  await page.fill('#dbSearch', 'no such line');
  await expect(page.locator('#dbEmpty')).toHaveText('Nothing matches the filters.');
  await page.fill('#dbSearch', '');
  const download = page.waitForEvent('download');
  await page.click('#dbExportJson');
  expect((await download).suggestedFilename()).toMatch(/^nexusmods-bypass-debug-.*\.json$/);
  for (const [w, h] of [[720, 1280], [1280, 720], [1920, 1080], [2560, 1440], [3840, 2160]]) {
    await page.setViewportSize({ width: w, height: h });
    const overflowX = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflowX, `debug page ${w}x${h} scrolls horizontally`).toBeLessThanOrEqual(1);
    await page.screenshot({ path: path.join(shotDir, `debug-${w}x${h}.png`) });
  }
  page.once('dialog', (d) => d.accept());
  await page.click('#dbClear');
  await expect(rows).toHaveCount(0);
  await expect(page.locator('#dbEmpty')).toHaveText('No entries yet.');
  await expect(page.locator('#dbProblems')).toBeHidden();
  await page.close();
});

test('report send and automatic toggle need no extra permission prompt', async () => {
  const worker = await serviceWorker(context);
  const id = new URL(worker.url()).host;
  const page = await context.newPage();
  await page.goto(`chrome-extension://${id}/report-page/report.html`);
  await page.waitForFunction(() => document.getElementById('rpPreview').textContent.includes('schema'));
  await page.evaluate(() => {
    window.sends = 0;
    globalThis.chrome.permissions.request = () => { throw new Error('Unexpected permission request'); };
    globalThis.NXTK.checkRelayHealth = async () => ({ ok: true });
    globalThis.NXTK.sendReportPayload = async () => { window.sends += 1; return { ok: false, reason: 'server_error' }; };
  });
  await page.locator('#rpSummary').fill('Report without extra access');
  await page.locator('#rpSend').click();
  await expect.poll(() => page.evaluate(() => window.sends)).toBe(1);
  await page.locator('#rpSend').click();
  await expect.poll(() => page.evaluate(() => window.sends)).toBe(2);
  await page.locator('.rp-auto summary').click();
  await page.locator('#rpAuto').check();
  await expect.poll(() => worker.evaluate(async () => (await globalThis.chrome.storage.local.get('nxtk_settings')).nxtk_settings.AutoErrorReports)).toBe(true);
  await page.locator('#rpAuto').uncheck();
  await expect.poll(() => worker.evaluate(async () => (await globalThis.chrome.storage.local.get('nxtk_settings')).nxtk_settings.AutoErrorReports)).toBe(false);
  await page.close();
});

test('every page shows the manifest version, and the debug page can turn logging on', async () => {
  const worker = await serviceWorker(context);
  const id = new URL(worker.url()).host;
  const page = await context.newPage();
  for (const [file, sel] of [['popup/popup.html', '.popup-version'], ['report-page/report.html', '#rpVersion'], ['debug-page/debug.html', '#dbVersion']]) {
    await page.goto(`chrome-extension://${id}/${file}`);
    const version = await page.evaluate(() => globalThis.chrome.runtime.getManifest().version);
    await expect(page.locator(sel)).toHaveText(`v${version}`);
  }
  await page.evaluate(() => new Promise((r) => globalThis.chrome.storage.local.get('nxtk_settings', (o) => globalThis.chrome.storage.local.set({ nxtk_settings: { ...(o.nxtk_settings || {}), DebugLogs: false } }, r))));
  await page.reload();
  await expect(page.locator('#dbOff')).toBeVisible();
  await page.click('#dbEnable');
  await expect(page.locator('#dbOff')).toBeHidden();
  expect(await page.evaluate(() => new Promise((r) => globalThis.chrome.storage.local.get('nxtk_settings', (o) => r(o.nxtk_settings.DebugLogs))))).toBe(true);
  await page.close();
});

test('popup controls and help: raised actions, compact layout, sentence case, tooltips', async () => {
  const worker = await serviceWorker(context);
  const id = new URL(worker.url()).host;
  for (const width of [380]) { // the popup body is a fixed 380px
    const page = await context.newPage();
    await page.setViewportSize({ width, height: 600 });
    await page.goto(`chrome-extension://${id}/popup/popup.html`);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(page.locator('#openSettings')).toBeVisible();
    await page.screenshot({ path: path.join(shotDir, `popup-controls-${width}.png`) });
    for (const sel of ['#openSettings', '#goToNexus']) {
      const surface = await page.locator(sel).evaluate((el) => {
        const cs = getComputedStyle(el);
        return { background: cs.backgroundImage, shadow: cs.boxShadow };
      });
      expect(surface.background, `${sel} has a lit surface`).toContain('linear-gradient');
      expect(surface.shadow, `${sel} has depth`).not.toBe('none');
    }
    await page.click('#tabHelp');
    const primary = page.locator('#sendReport');
    await expect(primary).toBeVisible();
    // Even reduced-motion panels finish their entrance on a paint; sequential measurements must
    // not compare the first button mid-animation with the second one after it has settled.
    await settle(page);
    const style = await primary.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { opacity: cs.opacity, transform: cs.textTransform, color: cs.color, h: el.getBoundingClientRect().height };
    });
    expect(style.opacity).toBe('1');
    expect(style.transform).toBe('none');
    expect(style.color).toBe('rgb(29, 20, 9)');
    const boxes = await Promise.all(['#reportBug', '#openDebugLog'].map((sel) => page.locator(sel).boundingBox()));
    expect(Math.abs(boxes[0].y - boxes[1].y)).toBeLessThan(1);
    expect(Math.abs(boxes[0].height - style.h)).toBeLessThan(1);
    expect(boxes[0].x + boxes[0].width).toBeLessThanOrEqual(boxes[1].x);
    for (const sel of ['#sendReport', '#reportBug', '#openDebugLog']) {
      expect((await page.locator(sel).getAttribute('title')) || '').not.toBe('');
      const surface = await page.locator(sel).evaluate((el) => {
        const cs = getComputedStyle(el);
        return { background: cs.backgroundImage, shadow: cs.boxShadow };
      });
      expect(surface.background, `${sel} has a lit surface`).toContain('linear-gradient');
      expect(surface.shadow, `${sel} has depth`).not.toBe('none');
      const overflow = await page.locator(sel).evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(overflow).toBeLessThanOrEqual(1);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: path.join(shotDir, `popup-help-${width}.png`) });
    await page.close();
  }
});

// The browser gives a popup at most 600 px, which is 400 of the page's own at 150 % zoom. The rest was cut off.
test('popup at 150 % zoom: what does not fit can be scrolled to', async () => {
  const worker = await serviceWorker(context);
  const page = await context.newPage();
  await page.setViewportSize({ width: 380, height: 400 });
  await page.goto(`chrome-extension://${new URL(worker.url()).host}/popup/popup.html`);
  await page.locator('#tabHelp').click();
  await settle(page);
  await page.mouse.move(190, 300);
  await page.mouse.wheel(0, 900);
  await expect(page.locator('#openSupport')).toBeInViewport({ ratio: 1 });
  await page.close();
});

test('popup raised actions retain keyboard focus and reduced-motion press feedback', async () => {
  const worker = await serviceWorker(context);
  const page = await context.newPage();
  await page.setViewportSize({ width: 380, height: 600 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`chrome-extension://${new URL(worker.url()).host}/popup/popup.html`);
  await page.locator('#tabControls').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#tabHelp')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Tab');
  await expect(page.locator('#sendReport')).toBeFocused();
  for (const sel of ['#sendReport', '#reportBug', '#openDebugLog']) {
    const button = page.locator(sel);
    await expect(button).toBeFocused();
    expect(await button.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
    expect(await button.evaluate((el) => parseFloat(getComputedStyle(el).outlineWidth))).toBeGreaterThanOrEqual(2);
    const position = await button.boundingBox();
    await page.mouse.move(position.x + position.width / 2, position.y + position.height / 2);
    const raisedShadow = await button.evaluate((el) => getComputedStyle(el).boxShadow);
    await page.mouse.down();
    const pressedShadow = await button.evaluate((el) => getComputedStyle(el).boxShadow);
    // Release outside the button: check feedback without sending reports or opening tabs.
    await page.mouse.move(1, 1);
    await page.mouse.up();
    expect(pressedShadow).not.toBe(raisedShadow);
    expect(await button.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
    await page.keyboard.press('Tab');
  }
  await page.close();
});

// Live report on SkyUI (12604): "Mod manager download" as a plain button still opened Nexus's
// requirements modal, and that modal's Close button / Escape did nothing.
test('Vortex button without href skips the requirements modal and says it is sending; modal Close and Escape reach Nexus', async () => {
  const page = await openPage('https://www.nexusmods.com/skyrimspecialedition/mods/12604?tab=files', 1280, 800, 1);
  await expect(page.locator('#nxtk-settings-fab')).toBeVisible({ timeout: 20000 });
  // Hold the file's Vortex page so the in-between state can be seen.
  await routeVortexPage(page, 35407, async (route) => {
    await new Promise((r) => setTimeout(r, 3000));
    await route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Files</title>' });
  });
  await page.evaluate(() => {
    const host = document.createElement('mod-file-download');
    host.setAttribute('file-id', '35407');
    const vortex = document.createElement('button');
    vortex.id = 'fake-vortex';
    vortex.innerHTML = '<span>Mod manager download</span>';
    host.append(vortex);
    document.body.append(host);
    window.nativeOpened = 0;
    vortex.addEventListener('click', () => { window.nativeOpened += 1; });

    const modal = document.createElement('download-modal');
    modal.setAttribute('file-id', '35407');
    modal.setAttribute('download-links', JSON.stringify({ downloadUrl: '/skyrimspecialedition/mods/12604?tab=files&file_id=35407' }));
    modal.tabIndex = -1;
    const close = document.createElement('button');
    close.id = 'fake-close';
    close.textContent = 'Close';
    modal.append(close);
    document.body.append(modal);
    window.closeClicks = 0;
    window.escaped = 0;
    close.addEventListener('click', () => { window.closeClicks += 1; });
    modal.addEventListener('keydown', (e) => { if (e.key === 'Escape') window.escaped += 1; });
  });
  const started = Date.now();
  await page.click('#fake-vortex');
  await expect(page.locator('#fake-vortex')).toHaveText(/Sending to Vortex/, { timeout: 1000 });
  expect(Date.now() - started, 'feedback is immediate').toBeLessThan(1500);
  expect(await page.evaluate(() => window.nativeOpened), 'Nexus never sees the click, so no modal').toBe(0);

  await page.click('#fake-close');
  expect(await page.evaluate(() => window.closeClicks), 'Close reaches Nexus').toBe(1);
  await page.focus('download-modal');
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => window.escaped), 'Escape reaches Nexus').toBe(1);

  // With an extension dialog open as well, a click inside Nexus's own dialog is still not blocked.
  await page.click('#nxtk-settings-fab');
  await expect(page.locator('.nxtk-modal').first()).toBeVisible({ timeout: 10000 });
  const blocked = await page.evaluate(() => {
    const close = document.getElementById('fake-close');
    const event = new globalThis.PointerEvent('pointerdown', { bubbles: true, cancelable: true, composed: true });
    close.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(blocked, 'the overlay guard leaves Nexus dialogs alone').toBe(false);
  await page.close();
});

test('settings button stays small at 125/150% zoom and never covers Download all mods', async () => {
  for (const zoom of [1.25, 1.5]) {
    const page = await openPage('https://www.nexusmods.com/games/skyrimspecialedition/collections/abc123', 1280, 720, zoom);
    const deck = page.locator('#nxtk-control-deck');
    await expect(deck).toBeVisible({ timeout: 30000 });
    const fab = page.locator('#nxtk-settings-fab');
    await expect(fab).toBeVisible();
    const label = await fab.locator('.nxtk-fab-label').evaluate((el) => el.getBoundingClientRect().width);
    expect(label, 'icon only at this width').toBeLessThan(2);
    const button = page.locator('#nxtk-dl-all');
    for (let step = 0; step < 6; step += 1) {
      await button.scrollIntoViewIfNeeded();
      await page.mouse.wheel(0, step * 60);
      const covered = () => page.evaluate(() => {
        const target = document.getElementById('nxtk-dl-all');
        const fabEl = document.getElementById('nxtk-settings-fab');
        const a = target.getBoundingClientRect();
        const b = fabEl.getBoundingClientRect();
        if (fabEl.classList.contains('nxtk-fab-tucked')) return false;
        return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      });
      await expect.poll(covered, { message: `zoom ${zoom}, step ${step}: the FAB sits on Download all mods` }).toBe(false);
    }
    await page.screenshot({ path: path.join(shotDir, `fab-deck-${Math.round(zoom * 100)}.png`) });
    await page.close();
  }
});

test('popup Page settings deep link opens the in-page settings and drops the hash', async () => {
  const page = await openPage('https://www.nexusmods.com/skyrimspecialedition/mods/1#nxtk-settings', 1280, 800, 1);
  await expect(page.locator('.nxtk-modal').first()).toBeVisible({ timeout: 20000 });
  expect(new URL(page.url()).hash).toBe('');
  await page.close();
});

// Nexus's real markup (2026): the file card is <mod-file-download file='{"id":…}'> whose shadow root holds
// <mod-download-modal file='{…downloadUrl, vortexDownloadUrl}'>, whose own shadow root renders the
// "Mod manager download" button; the header Vortex button lives in <mod-download-buttons main-file=…>.
// No file-id attribute anywhere, which is why the first fix missed the live page.
test('real Nexus web components: Vortex buttons in nested shadow roots skip the requirements modal', async () => {
  const page = await openPage('https://www.nexusmods.com/skyrimspecialedition/mods/12604?tab=files', 1280, 800, 1);
  await expect(page.locator('#nxtk-settings-fab')).toBeVisible({ timeout: 20000 });
  const asked = [];
  const hold = async (route) => {
    asked.push({ url: route.request().url(), body: route.request().postData() || '' });
    await new Promise((r) => setTimeout(r, 3000));
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"url":""}' });
  };
  await page.route('**/Core/Libs/Common/Managers/Downloads**', hold);
  await page.route('**/api/files/**', hold);
  await page.evaluate(() => {
    window.nativeOpened = 0;
    const build = (hostTag, hostAttrs, label, id, fileId = 35407) => {
      const host = document.createElement(hostTag);
      for (const [k, v] of Object.entries(hostAttrs)) host.setAttribute(k, v);
      const outer = host.attachShadow({ mode: 'open' });
      const modal = document.createElement('mod-download-modal');
      modal.setAttribute('file', JSON.stringify({ id: fileId, name: 'SkyUI', downloadUrl: `https://www.nexusmods.com/api/files/${fileId}?game=1704`, vortexDownloadUrl: `https://www.nexusmods.com/api/files/${fileId}?game=1704&nmm=1` }));
      outer.append(modal);
      const inner = modal.attachShadow({ mode: 'open' });
      const button = document.createElement('button');
      button.id = id;
      button.innerHTML = `<span>${label}</span>`;
      // Nexus opens its requirements modal from the button's own handler.
      button.addEventListener('click', () => { window.nativeOpened += 1; });
      inner.append(button);
      document.body.append(host);
      return host;
    };
    build('mod-file-download', { file: JSON.stringify({ id: 35407 }), 'game-id': '1704' }, 'Mod manager download', 'real-card-vortex');
    // A different file: one click per file is the dedupe rule, so the same id twice would be ignored.
    build('mod-download-buttons', { 'main-file': JSON.stringify({ id: 35408 }), 'game-id': '1704' }, 'Vortex', 'real-header-vortex', 35408);
  });
  const button = (id) => page.locator(`mod-file-download, mod-download-buttons`).locator(`#${id}`);
  for (const id of ['real-card-vortex', 'real-header-vortex']) {
    await button(id).click();
    await expect(button(id)).toHaveText(/Sending to Vortex/, { timeout: 1000 });
    // The stub answers without a link, so the extension shows its error dialog; close it.
    await expect(page.locator('.nxtk-modal-backdrop'), 'one error dialog for the failed attempt').toHaveCount(1, { timeout: 15000 });
    await dismissDialogs(page);
  }
  expect(await page.evaluate(() => window.nativeOpened), 'Nexus never opened its modal').toBe(0);
  expect(asked.length, 'the link was requested').toBeGreaterThan(0);
  for (const { url, body } of asked) {
    // Either the component's signed Vortex API link or the generator, always for the clicked file, as Vortex.
    if (url.includes('/api/files/')) {
      expect(url).toMatch(/\/api\/files\/3540[78]/);
      expect(new URL(url).searchParams.get('nmm')).toBe('1');
    } else {
      expect(new URLSearchParams(body).get('fid')).toMatch(/^3540[78]$/);
      expect(new URLSearchParams(body).get('nmm')).toBe('1');
    }
  }
  await page.close();
});

test('settings button steps aside when a Nexus menu (account / Sign out) drops under it at 150%', async () => {
  const page = await openPage('https://www.nexusmods.com/skyrimspecialedition/mods/12604', 1280, 720, 1.5);
  const fab = page.locator('#nxtk-settings-fab');
  await expect(fab).toBeVisible({ timeout: 20000 });
  await page.evaluate(() => {
    const toggle = document.createElement('button');
    toggle.id = 'fake-account';
    toggle.textContent = 'Account';
    toggle.style.cssText = 'position:fixed;top:4px;right:4px;z-index:50';
    const menu = document.createElement('div');
    menu.id = 'fake-menu';
    menu.style.cssText = 'position:fixed;top:40px;right:0;bottom:0;width:260px;background:#222;z-index:50;display:none;flex-direction:column;justify-content:flex-end';
    menu.innerHTML = '<a href="/a">Profile</a><a href="/b">Settings</a><a href="https://users.nexusmods.com/auth/sign_out" style="display:block;padding:12px">Sign out</a>';
    toggle.addEventListener('click', () => { menu.style.display = menu.style.display === 'none' ? 'flex' : 'none'; });
    document.body.append(toggle, menu);
  });
  // Away from the page's own links, so only the menu can be under the button.
  await page.evaluate(() => { document.querySelector('#mainContent, main, body > div')?.setAttribute('style', 'display:none'); });
  await page.evaluate(() => globalThis.dispatchEvent(new Event('resize')));
  await settle(page);
  await expect(fab, 'visible before the menu opens').toBeVisible();
  await page.click('#fake-account');
  // The click shows the menu at once; what is polled is the button's reaction to it.
  const covered = () => page.evaluate(() => {
    const fabEl = document.getElementById('nxtk-settings-fab');
    if (getComputedStyle(fabEl).visibility === 'hidden') return false;
    const b = fabEl.getBoundingClientRect();
    return Array.from(document.querySelectorAll('#fake-menu a')).some((a) => {
      const r = a.getBoundingClientRect();
      return r.left < b.right && b.left < r.right && r.top < b.bottom && b.top < r.bottom;
    });
  });
  await expect.poll(covered, { message: 'the FAB sits on the account menu' }).toBe(false);
  await page.click('#fake-account');
  await expect(fab, 'and comes back when the menu closes').toBeVisible();
  await page.close();
});

test('Vortex button state shows on a real-style label (icon span + bare text, re-rendered) and in a status toast', async () => {
  const page = await openPage('https://www.nexusmods.com/skyrimspecialedition/mods/12604?tab=files', 1280, 800, 1);
  await expect(page.locator('#nxtk-settings-fab')).toBeVisible({ timeout: 20000 });
  const hold = async (route) => {
    await new Promise((r) => setTimeout(r, 3000));
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"url":""}' });
  };
  await page.route('**/Core/Libs/Common/Managers/Downloads**', hold);
  await page.route('**/api/files/**', hold);
  await page.evaluate(() => {
    const host = document.createElement('mod-file-download');
    host.setAttribute('file', JSON.stringify({ id: 35409 }));
    host.setAttribute('game-id', '1704');
    const outer = host.attachShadow({ mode: 'open' });
    const modal = document.createElement('mod-download-modal');
    modal.setAttribute('file', JSON.stringify({ id: 35409, downloadUrl: 'https://www.nexusmods.com/api/files/35409?game=1704', vortexDownloadUrl: 'https://www.nexusmods.com/api/files/35409?game=1704&nmm=1' }));
    outer.append(modal);
    const inner = modal.attachShadow({ mode: 'open' });
    const button = document.createElement('button');
    button.id = 'styled-vortex';
    // Like Nexus: an icon wrapper first, the label as a bare text node.
    button.innerHTML = '<span class="icon" aria-hidden="true"><svg width="16" height="16"></svg></span>Mod manager download';
    inner.append(button);
    document.body.append(host);
  });
  const button = page.locator('mod-file-download').locator('#styled-vortex');
  await button.click();
  await expect(page.locator('.nxtk-status-toast[role="status"]')).toContainText(/Sending to Vortex/, { timeout: 1000 });
  // A framework re-render puts its own label back while the link is resolved. It is done here rather
  // than in a click listener on the button: the extension owns that click, so such a listener never runs.
  await button.evaluate((el) => { el.lastChild.nodeValue = 'Mod manager download'; });
  await expect(button, 'the label survives the re-render').toHaveText(/Sending to Vortex/);
  expect(await button.locator('svg').count(), 'the icon is kept').toBe(1);
  // Both routes are intentionally delayed. Wait for the final failure, not the first attempt.
  await expect(page.locator('[data-retry]').first()).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.nxtk-status-toast'), 'a failed send removes the toast').toHaveCount(0);
  await dismissDialogs(page);
  await expect(page.locator('.nxtk-status-toast'), 'a failed send removes the toast').toHaveCount(0, { timeout: 2000 });
  await page.close();
});

test('settings button hides while a Nexus menu in a shadow root (opened on pointerdown, animated) covers it at 150%', async () => {
  const page = await openPage('https://www.nexusmods.com/skyrimspecialedition/mods/12604', 1280, 720, 1.5);
  const fab = page.locator('#nxtk-settings-fab');
  await expect(fab).toBeVisible({ timeout: 20000 });
  await page.evaluate(() => {
    const header = document.createElement('nexus-account-menu');
    header.style.cssText = 'position:fixed;top:4px;right:4px;z-index:50';
    const root = header.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <button id="acct" aria-expanded="false" aria-controls="acct-menu">Account</button>
      <div id="acct-menu" role="menu" hidden
        style="position:fixed;top:40px;right:0;bottom:0;width:260px;background:#222;display:flex;flex-direction:column;justify-content:flex-end;opacity:0;transition:opacity .5s">
        <div role="menuitem">Profile</div><div role="menuitem" style="padding:12px">Sign out</div>
      </div>`;
    const toggle = root.getElementById('acct');
    const menu = root.getElementById('acct-menu');
    toggle.addEventListener('pointerdown', () => {
      const open = menu.hidden;
      menu.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      globalThis.requestAnimationFrame(() => { menu.style.opacity = open ? '1' : '0'; });
    });
    document.body.append(header);
  });
  const toggle = page.locator('nexus-account-menu').locator('#acct');
  await toggle.dispatchEvent('pointerdown');
  const visibility = () => page.evaluate(() => getComputedStyle(document.getElementById('nxtk-settings-fab')).visibility);
  await expect.poll(visibility, { message: 'the FAB steps aside while the menu is open' }).toBe('hidden');
  await toggle.dispatchEvent('pointerdown');
  await expect(fab, 'and comes back when it closes').toBeVisible();
  await page.close();
});

test('single-file Auto NMM path (?file_id=…&nmm=1, no button) shows the Vortex toast, the "didn\'t open?" hint and logs both', async () => {
  const worker = await serviceWorker(context);
  const id = new URL(worker.url()).host;
  const ext = await context.newPage();
  await ext.goto(`chrome-extension://${id}/popup/popup.html`);
  const patch = (values) => ext.evaluate((v) => new Promise((r) => globalThis.chrome.storage.local.get('nxtk_settings', (o) => globalThis.chrome.storage.local.set({ nxtk_settings: { ...(o.nxtk_settings || {}), ...v }, nxtk_debug_log: [] }, r))), values);
  // The tab would close itself after the hand-off; keep it so the hint can be seen.
  await patch({ AutoCloseTab: false, DebugLogs: true });

  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  const expires = Math.floor(Date.now() / 1000) + 3600;
  const nxm = `nxm://skyrimspecialedition/mods/12604/files/35410?key=abc&expires=${expires}&user_id=1`;
  await routeVortexPage(page, 35410, async (route) => {
    await new Promise((r) => setTimeout(r, 800));
    return route.fulfill({ status: 200, contentType: 'text/html', body: vortexCardPage(35410, nxm) });
  });
  await page.goto('https://www.nexusmods.com/skyrimspecialedition/mods/12604?tab=files&file_id=35410&nmm=1');
  const toast = page.locator('.nxtk-status-toast[role="status"]');
  await expect(toast, 'the auto-start path announces the hand-off').toContainText(/Sending to Vortex/, { timeout: 15000 });
  await expect(toast).toContainText(/Sent to Vortex/, { timeout: 5000 });
  // Nothing takes the focus in the test browser, as when the xdg-open prompt is cancelled.
  await expect(page.locator('.nxtk-notice-toast:not(.nxtk-status-toast)'), 'a hint follows when Vortex shows no sign of opening')
    .toContainText(/Vortex didn't open\?/, { timeout: 8000 });
  const readLog = () => ext.evaluate(() => new Promise((r) => globalThis.chrome.storage.local.get('nxtk_debug_log', (o) => r((o.nxtk_debug_log || []).map((e) => e.text || JSON.stringify(e)).join('\n')))));
  // The log is written in batches.
  await expect.poll(readLog, { timeout: 10000 }).toMatch(/no sign Vortex opened/);
  const all = await readLog();
  expect(all, 'the toast is logged').toMatch(/Vortex hand-off: showing "Sending to Vortex…" \(toast\)/);
  expect(all, 'the sent state is logged').toMatch(/Vortex hand-off: link sent/);
  expect(all, 'the hint is logged').toMatch(/no sign Vortex opened/);
  await patch({ AutoCloseTab: true, DebugLogs: false });
  await page.close();
  await ext.close();
});

// ---- 3.1.0 friendlier UX ----

async function extensionPage() {
  const id = await extensionId(context);
  const ext = await context.newPage();
  await ext.goto(`chrome-extension://${id}/popup/popup.html`);
  const patch = (values, extra = {}) => ext.evaluate(([v, x]) => new Promise((r) => globalThis.chrome.storage.local.get('nxtk_settings', (o) => globalThis.chrome.storage.local.set({ nxtk_settings: { ...(o.nxtk_settings || {}), ...v }, ...x }, r))), [values, extra]);
  const read = (key) => ext.evaluate((k) => new Promise((r) => globalThis.chrome.storage.local.get(k, (o) => r(o[k]))), key);
  return { id, ext, patch, read };
}

async function autoNmmRun(page) {
  const expires = Math.floor(Date.now() / 1000) + 3600;
  const nxm = `nxm://skyrimspecialedition/mods/12604/files/35410?key=abc&expires=${expires}&user_id=1`;
  await routeVortexPage(page, 35410, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: vortexCardPage(35410, nxm) }));
  await page.goto('https://www.nexusmods.com/skyrimspecialedition/mods/12604?tab=files&file_id=35410&nmm=1');
}

test('auto-close on: a cancelled Vortex prompt keeps the tab, shows the hint, persists the log; two in a row offer browser downloads', async () => {
  const { ext, patch, read } = await extensionPage();
  await patch({ AutoCloseTab: true, CloseTabDelay: 1000, DebugLogs: true }, { nxtk_debug_log: [], nxtk_vortex_open: { confirmed: true, failStreak: 0 } });
  const readLog = async () => ((await read('nxtk_debug_log')) || []).map((e) => e.text || '').join('\n');
  for (let round = 1; round <= 2; round += 1) {
    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 800 });
    await autoNmmRun(page);
    // The watch writes its first line at once (hand-off lines skip the log batch), so once it is in
    // storage the blur below is seen by this round's watch.
    await expect.poll(async () => ((await readLog()).match(/watching whether Vortex opens/g) || []).length,
      { message: `round ${round}: the hand-off watch started`, timeout: 15000 }).toBeGreaterThanOrEqual(round);
    // As with Chrome's "Open Vortex?" dialog: the window blurs, then Cancel gives focus back with no focus event.
    await page.evaluate(() => globalThis.dispatchEvent(new Event('blur')));
    await expect(page.locator('.nxtk-notice-toast:not(.nxtk-status-toast)').first(), `round ${round}: the hint appears`)
      .toContainText(/Vortex didn't open\?/, { timeout: 9000 });
    expect(page.isClosed(), `round ${round}: the tab was kept`).toBe(false);
    if (round === 2) {
      await expect(page.locator('#nxtk-vortex-switch-offer, .nxtk-notice-toast').filter({ hasText: /not picking up the files/ }).first(),
        'the second failure offers browser downloads').toBeVisible({ timeout: 5000 });
      await expect(page.getByRole('link', { name: /Vortex install guide/ })).toBeVisible();
    }
    await page.close();
  }
  await expect.poll(readLog, { timeout: 5000 }).toMatch(/Vortex hand-off: watching whether Vortex opens/);
  expect(await readLog()).toMatch(/Vortex hand-off: no sign Vortex opened \((focus-returned|no-signal|user-back)\)/);
  expect((await read('nxtk_vortex_open')).failStreak).toBe(2);
  await patch({ AutoCloseTab: true, CloseTabDelay: 3000, DebugLogs: false }, { nxtk_vortex_open: { confirmed: false, failStreak: 0 } });
  await ext.close();
});

// The handler listens on the document (E-1vrmg48), so a real click on the page must still reach it.
test('skip requirements: a click on the requirements tab opens the files tab instead', async () => {
  const { ext, patch } = await extensionPage();
  await patch({ SkipRequirements: true });
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('https://www.nexusmods.com/skyrimspecialedition/mods/12604');
  // The settings button is drawn after the page code starts, so the handler is in place by then.
  await expect(page.locator('#nxtk-settings-fab')).toBeVisible({ timeout: 20000 });
  await page.evaluate(() => {
    const link = document.createElement('a');
    link.id = 'requirements-tab-test';
    link.href = '/skyrimspecialedition/mods/12604?tab=requirements';
    link.textContent = 'Requirements';
    document.body.prepend(link);
  });
  await page.locator('#requirements-tab-test').click();
  await expect(page).toHaveURL('https://www.nexusmods.com/skyrimspecialedition/mods/12604?tab=files');
  await page.close();
  await ext.close();
});

// The Cloudflare fallback is on by default. Turning it off asks first, in plain words: the focused answer,
// Enter and Escape keep it on, and only "Turn it off" saves it off. Turning it back on asks nothing.
test('settings: turning the Cloudflare fallback off asks first and keeps it on unless confirmed', async () => {
  const { ext, read } = await extensionPage();
  const page = await openPage('https://www.nexusmods.com/skyrimspecialedition/mods/1', 1280, 800, 1);
  await page.locator('#nxtk-settings-fab').click({ timeout: 20000 });
  const modal = page.locator('#nxtk-settings-modal .nxtk-modal');
  await settingsCategory(modal, 'advanced');
  const toggle = modal.locator('[data-setting="CloudflareFallback"]');
  const question = page.locator('#nxtk-cloudflare-off-modal');
  const saved = async () => (await read('nxtk_settings'))?.CloudflareFallback;
  await expect(toggle).toBeChecked();
  for (const answer of ['Enter', 'Escape', 'keep']) {
    await toggle.click();
    await expect(question).toBeVisible();
    await expect(question).toContainText('not a robot');
    await expect(question.locator('.nxtk-btn-primary')).toBeFocused();
    await expect(toggle, `${answer}: the switch stays on while it asks`).toBeChecked();
    if (answer === 'keep') await question.locator('.nxtk-btn-primary').click();
    else await page.keyboard.press(answer);
    await expect(question).toHaveCount(0);
    await expect(toggle, `${answer}: it stays on`).toBeChecked();
    expect(await saved(), `${answer}: nothing turned it off`).not.toBe(false);
  }
  await expect(modal, 'the settings stay open under the question').toBeVisible();
  await toggle.click();
  await question.locator('[data-close="off"]').click();
  await expect(toggle).not.toBeChecked();
  await expect.poll(saved).toBe(false);
  await toggle.click();
  await expect(question, 'turning it back on asks nothing').toHaveCount(0);
  await expect.poll(saved).toBe(true);
  await page.close();
  await ext.close();
});

test('settings: quick-setup presets apply and technical settings sit under Advanced', async () => {
  const { ext, patch, read } = await extensionPage();
  await patch({ NDC_downloadMethod: 0, AutoCloseTab: true, AutoStartDownload: true, SkipRequirements: true, HideDownloadPopup: true });
  const page = await openPage('https://www.nexusmods.com/skyrimspecialedition/mods/1', 1280, 800, 1);
  await page.locator('#nxtk-settings-fab').click({ timeout: 20000 });
  const modal = page.locator('.nxtk-modal').first();
  await expect(modal.locator('[data-preset="vortex"]')).toHaveClass(/nxtk-preset-active/, { timeout: 10000 });
  await expect(modal.locator('[data-settings-group="advanced"]')).toBeHidden();
  await modal.locator('[data-preset="browser"]').click();
  await expect.poll(async () => (await read('nxtk_settings')).NDC_downloadMethod).toBe(1);
  expect((await read('nxtk_settings')).AutoCloseTab).toBe(false);
  await expect(page.locator('.nxtk-modal [data-preset="browser"]')).toHaveClass(/nxtk-preset-active/, { timeout: 10000 });
  // The note and the highlight follow a change at once, without reopening.
  await page.locator('.nxtk-modal [data-setting="AutoStartDownload"]').evaluate((el) => { el.checked = !el.checked; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await expect(page.locator('#nxtk-preset-note')).toContainText(/Custom/);
  await expect(page.locator('.nxtk-modal .nxtk-preset-active')).toHaveCount(0);
  await page.locator('.nxtk-modal [data-setting="AutoStartDownload"]').evaluate((el) => { el.checked = !el.checked; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await expect(page.locator('#nxtk-preset-note')).toHaveText('');
  await expect(page.locator('.nxtk-modal [data-preset="browser"]')).toHaveClass(/nxtk-preset-active/);
  await settle(page);
  await assertFits(page, '.nxtk-modal', 'presets');
  await settingsCategory(modal, 'advanced');
  await expect(modal.locator('[data-settings-group="advanced"]')).toContainText(/browser check/);
  await patch({ NDC_downloadMethod: 0, AutoCloseTab: true });
  await page.close();
  await ext.close();
});

for (const [width, height] of [[1280, 800], [1366, 768], [360, 800]]) {
  for (const zoom of [...ZOOMS, 2]) {
    test(`settings categories fit at ${width}x${height}@${zoom}`, async () => {
      const page = await openPage('https://www.nexusmods.com/skyrimspecialedition/mods/1', width, height, zoom);
      await page.locator('#nxtk-settings-fab').click({ timeout: 20000 });
      const modal = page.locator('#nxtk-settings-modal .nxtk-modal');
      await expect(modal.locator('[data-settings-group="basics"]')).toBeVisible();
      await expect(modal.locator('[role="tabpanel"]:visible')).toHaveCount(1);
      await settle(page);
      await assertFits(page, '#nxtk-settings-modal .nxtk-modal', 'category settings');
      const outer = await modal.boundingBox();
      expect(outer.width).toBeLessThanOrEqual(961);
      expect(outer.height).toBeLessThanOrEqual(721);
      const footer = await modal.locator('.nxtk-modal-footer').boundingBox();
      const contentHeight = await modal.locator('.nxtk-modal-scroll').evaluate((el) => el.clientHeight);
      expect(contentHeight, 'the content needs room to read a setting and its switch').toBeGreaterThanOrEqual(80);
      await expect(modal.locator('.nxtk-settings-nav')).toBeVisible({ visible: width / zoom >= 760 });
      await expect(modal.locator('#nxtk-settings-category')).toBeVisible({ visible: width / zoom < 760 });
      await page.screenshot({ path: path.join(shotDir, `settings-basics-${width}x${height}-${zoom}.png`) });
      const settingsCount = await modal.locator('[data-setting]').count();
      let reached = 0;
      for (const name of ['basics', 'downloads', 'collections', 'appearance', 'diagnostics', 'advanced']) {
        await settingsCategory(modal, name);
        const panel = modal.locator(`[data-settings-group="${name}"]`);
        for (const summary of await panel.locator('details > summary').all()) await summary.click();
        for (const input of await panel.locator('[data-setting]').all()) {
          await input.scrollIntoViewIfNeeded();
          const bounds = await input.evaluate((el) => {
            const target = el.type === 'checkbox' ? el.closest('.nxtk-toggle') : el;
            const r = target.getBoundingClientRect();
            const outer = el.closest('.nxtk-modal-scroll').getBoundingClientRect();
            return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, parentLeft: outer.left, parentRight: outer.right, parentTop: outer.top, parentBottom: outer.bottom };
          });
          expect(bounds.left).toBeGreaterThanOrEqual(bounds.parentLeft - 1);
          expect(bounds.right).toBeLessThanOrEqual(bounds.parentRight + 1);
          expect(bounds.top).toBeGreaterThanOrEqual(bounds.parentTop - 1);
          expect(bounds.bottom).toBeLessThanOrEqual(bounds.parentBottom + 1);
          reached++;
        }
        expect(await modal.locator('.nxtk-modal-scroll').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        const footerAfter = await modal.locator('.nxtk-modal-footer').boundingBox();
        expect(Math.abs(footerAfter.y - footer.y), 'footer does not move with the content').toBeLessThanOrEqual(1);
        if (name === 'downloads') {
          await expect(panel.locator('[data-settings-details="browser"] [data-setting="BrowserQueuePauseSeconds"]')).toBeVisible();
          await modal.locator('.nxtk-modal-scroll').evaluate((el) => { el.scrollTop = 0; });
          await page.screenshot({ path: path.join(shotDir, `settings-downloads-${width}x${height}-${zoom}.png`) });
        }
      }
      expect(reached, 'all settings remain reachable').toBe(settingsCount);
      await assertFits(page, '#nxtk-settings-modal .nxtk-modal-footer', 'footer stays reachable');
      await page.close();
    });
  }
}

test('compact settings information animates gently, respects reduced motion and leaves the switch unchanged', async () => {
  const page = await openPage('https://www.nexusmods.com/skyrimspecialedition/mods/1', 1280, 800, 1);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('#nxtk-settings-fab').click({ timeout: 20000 });
  const row = page.locator('#nxtk-settings-modal [data-key="AutoStartDownload"]');
  const input = row.locator('input');
  const before = await input.isChecked();
  const help = row.locator('[data-setting-help]');
  await help.focus();
  await page.keyboard.press('Enter');
  await expect(help).toHaveAttribute('aria-expanded', 'true');
  await expect(row.locator('.nxtk-setting-help')).toBeVisible();
  const motion = await row.locator('.nxtk-setting-help').evaluate((el) => {
    const animation = el.getAnimations()[0];
    if (!animation) return null;
    const duration = Number(animation.effect.getTiming().duration);
    animation.pause();
    animation.currentTime = 0;
    const start = { opacity: Number(getComputedStyle(el).opacity), transform: getComputedStyle(el).transform, height: el.getBoundingClientRect().height };
    animation.currentTime = duration / 2;
    const middleOpacity = Number(getComputedStyle(el).opacity);
    animation.finish();
    const end = { opacity: Number(getComputedStyle(el).opacity), transform: getComputedStyle(el).transform, height: el.getBoundingClientRect().height };
    return { duration, start, middleOpacity, end };
  });
  expect(motion, 'opening the information has a reveal animation').not.toBeNull();
  expect(motion.duration).toBeGreaterThanOrEqual(220);
  expect(motion.duration).toBeLessThanOrEqual(300);
  expect(motion.start.opacity).toBe(0);
  expect(motion.middleOpacity).toBeGreaterThan(0);
  expect(motion.middleOpacity).toBeLessThan(1);
  expect(motion.end.opacity).toBe(1);
  expect(motion.start.transform).not.toBe(motion.end.transform);
  expect(motion.start.height).toBeLessThan(motion.end.height / 2);
  expect(await input.isChecked()).toBe(before);
  const closing = await help.evaluate((el) => {
    el.click();
    const detail = document.getElementById(el.getAttribute('aria-controls'));
    const animation = detail.getAnimations()[0];
    if (!animation) return null;
    animation.pause();
    animation.currentTime = 0;
    const start = { height: detail.getBoundingClientRect().height, opacity: Number(getComputedStyle(detail).opacity) };
    animation.currentTime = Number(animation.effect.getTiming().duration) / 2;
    const middle = { height: detail.getBoundingClientRect().height, opacity: Number(getComputedStyle(detail).opacity) };
    animation.finish();
    return { start, middle };
  });
  expect(closing, 'closing the information also animates before hiding').not.toBeNull();
  expect(closing.middle.height).toBeLessThan(closing.start.height);
  expect(closing.middle.opacity).toBeLessThan(closing.start.opacity);
  await expect(row.locator('.nxtk-setting-help')).toBeHidden();
  expect(await input.isChecked()).toBe(before);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.keyboard.press('Enter');
  await expect(help).toHaveAttribute('aria-expanded', 'true');
  await expect(row.locator('.nxtk-setting-help')).toBeVisible();
  expect(await row.locator('.nxtk-setting-help').evaluate((el) => el.getAnimations().length)).toBe(0);
  expect(await row.locator('.nxtk-setting-help').evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
  expect(await input.isChecked()).toBe(before);
  await page.keyboard.press('Space');
  await expect(row.locator('.nxtk-setting-help')).toBeHidden();
  await page.close();
});

test('info clicks do not re-place or flash the background NexusMods button while settings are open', async () => {
  const page = await openPage('https://www.nexusmods.com/skyrimspecialedition/mods/1', 1280, 800, 1);
  const fab = page.locator('#nxtk-settings-fab');
  await fab.click({ timeout: 20000 });
  const info = page.locator('#nxtk-settings-modal [data-key="AutoStartDownload"] [data-setting-help]');
  await expect(info).toBeVisible();
  await fab.evaluate((el) => {
    window.fabChanges = [];
    window.fabObserver = new window.MutationObserver((records) => {
      window.fabChanges.push(...records.map((r) => r.attributeName));
    });
    window.fabObserver.observe(el, { attributes: true, attributeFilter: ['class', 'style'] });
  });
  await info.click();
  // Covers the existing 120/450ms delayed placement checks as well as animation-end. Asserting that
  // nothing happens needs a window of time to watch; there is no event for "nothing changed".
  // eslint-disable-next-line no-restricted-syntax -- observation window for a negative assertion
  await page.waitForTimeout(550);
  const changes = await page.evaluate(() => {
    window.fabObserver.disconnect();
    return window.fabChanges;
  });
  expect(changes, 'info must not restart placement behind the panel').toEqual([]);
  await expect(fab, 'the page shortcut is hidden while the panel is open').toBeHidden();
  await info.click();
  await info.evaluate((el) => { el.click(); el.click(); el.click(); });
  const detail = page.locator('#nxtk-settings-modal [data-key="AutoStartDownload"] .nxtk-setting-help');
  await expect(detail, 'rapid toggles leave the final explanation open').toBeVisible();
  await expect.poll(() => detail.evaluate((el) => el.getAnimations().length)).toBe(0);
  expect(await detail.evaluate((el) => el.style.height), 'settled help does not keep a fixed height').toBe('');
  await page.locator('#nxtk-settings-modal .nxtk-modal-header [data-close]').click();
  await expect(fab, 'the shortcut returns after settings close').toBeVisible();
  await page.close();
});

test('settings shortcut stays in the corner over Nexus mod grid thumbnails', async () => {
  const url = 'https://www.nexusmods.com/games/dungeonsiegeii/mods';
  const page = await context.newPage();
  try {
    await page.setViewportSize({ width: 1874, height: 802 });
    await page.route(url, route => route.fulfill({ contentType: 'text/html', body: `<!doctype html>
      <title>Dungeon Siege II Mods - Nexus Mods</title>
      <main class="mods-grid" style="min-height:2000px">
        <article style="position:absolute;top:750px;right:0;width:280px">
          <a href="/dungeonsiegeii/mods/176" style="display:block">
            <img alt="Mod preview" width="280" height="155" style="display:block">
          </a>
          <h2><a href="/dungeonsiegeii/mods/176">Example mod</a></h2>
        </article>
      </main>` }));
    await page.goto(url);
    const fab = page.locator('#nxtk-settings-fab');
    await expect(fab).toBeVisible({ timeout: 20000 });
    await page.mouse.move(10, 10);
    await page.evaluate(() => window.scrollTo(0, 115));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(115);
    const worker = await serviceWorker(context);
    const [position] = await worker.evaluate(async (url) => {
      const [tab] = await globalThis.chrome.tabs.query({ url });
      return globalThis.chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => {
        globalThis.NexusExt.UIKit.placeFab();
        const button = document.getElementById('nxtk-settings-fab');
        return button.style.bottom;
      } });
    }, url);
    expect(position.result).toBe('');
    await expect(fab).toBeVisible();
  } finally {
    await page.close();
  }
});

test('settings shortcut does not reset its position on scroll when an overlapping control stays still', async () => {
  const page = await openPage('https://www.nexusmods.com/skyrimspecialedition/mods/1', 1280, 800, 1);
  const fab = page.locator('#nxtk-settings-fab');
  await expect(fab).toBeVisible({ timeout: 20000 });
  await page.mouse.move(10, 10);
  await page.evaluate(() => {
    // Isolate one actual overlap: other fixture controls must not affect the placement result.
    document.body.replaceChildren(document.getElementById('nxtk-extension-root'));
    document.body.style.minHeight = '3000px';
    const cover = document.createElement('button');
    cover.id = 'fixed-page-control';
    cover.textContent = 'Download';
    cover.style.cssText = 'position:fixed;right:0;bottom:0;width:180px;height:100px;z-index:5';
    document.body.appendChild(cover);
  });
  await page.mouse.wheel(0, 100);
  await expect.poll(() => fab.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(700);
  await settle(page);
  const before = await fab.boundingBox();
  await fab.evaluate((el) => {
    window.scrollFabChanges = [];
    window.scrollFabObserver = new window.MutationObserver((records) => window.scrollFabChanges.push(...records.map((r) => r.attributeName)));
    window.scrollFabObserver.observe(el, { attributes: true, attributeFilter: ['class', 'style'] });
  });
  for (let i = 0; i < 4; i++) {
    await page.mouse.wheel(0, 100);
    // eslint-disable-next-line no-restricted-syntax -- paces the wheel like a hand does; not a wait for state
    await page.waitForTimeout(80);
  }
  const changes = await page.evaluate(() => {
    window.scrollFabObserver.disconnect();
    return window.scrollFabChanges;
  });
  expect(changes, 'unchanged obstacles must not restart shortcut positioning').toEqual([]);
  const after = await fab.boundingBox();
  expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);
  await page.evaluate(() => document.getElementById('fixed-page-control').remove());
  await page.mouse.wheel(0, 100);
  await expect.poll(() => fab.evaluate((el) => el.getBoundingClientRect().bottom)).toBeGreaterThan(750);
  await page.close();
});

test('quick setup preserves the dialog, subsections, open help, scroll and focus without navigation', async () => {
  const page = await openPage('https://www.nexusmods.com/skyrimspecialedition/mods/1', 1280, 800, 1);
  await page.locator('#nxtk-settings-fab').click({ timeout: 20000 });
  const modal = page.locator('#nxtk-settings-modal .nxtk-modal');
  const original = await modal.elementHandle();
  await settingsCategory(modal, 'downloads');
  await modal.locator('[data-settings-details="vortex"] summary').click();
  await settingsCategory(modal, 'basics');
  await modal.locator('[data-key="AutoStartDownload"] [data-setting-help]').click();
  const preset = modal.locator('[data-preset="browser"]');
  await preset.focus();
  const beforeScroll = await modal.locator('.nxtk-modal-scroll').evaluate((el) => el.scrollTop);
  let navigations = 0;
  page.on('framenavigated', () => { navigations++; });
  await page.keyboard.press('Enter');
  await expect(preset).toHaveAttribute('aria-pressed', 'true');
  expect(await original.evaluate((el) => el.isConnected), 'the same modal stays mounted').toBe(true);
  await expect(modal.locator('[data-settings-details="vortex"]')).toHaveAttribute('open', '');
  await expect(modal.locator('[data-key="AutoStartDownload"] [data-setting-help]')).toHaveAttribute('aria-expanded', 'true');
  expect(await modal.locator('.nxtk-modal-scroll').evaluate((el) => el.scrollTop)).toBe(beforeScroll);
  expect(await preset.evaluate((el) => document.activeElement === el)).toBe(true);
  await expect(modal.locator('[data-setting="AutoCloseTab"]')).not.toBeChecked();
  expect(navigations).toBe(0);
  await page.close();
});

test('compact settings switches work by clicking their label, track and using Space', async () => {
  const page = await openPage('https://www.nexusmods.com/skyrimspecialedition/mods/1', 1280, 800, 1);
  await page.locator('#nxtk-settings-fab').click({ timeout: 20000 });
  const row = page.locator('#nxtk-settings-modal [data-key="SkipRequirements"]');
  const input = row.locator('input');
  const before = await input.isChecked();
  await row.locator('label').click();
  expect(await input.isChecked()).toBe(!before);
  await row.locator('.nxtk-toggle').click();
  expect(await input.isChecked()).toBe(before);
  await input.focus();
  await page.keyboard.press('Space');
  expect(await input.isChecked()).toBe(!before);
  await page.keyboard.press('Space');
  expect(await input.isChecked()).toBe(before);
  await page.close();
});

test('compact settings numeric fields show the complete valid speed value', async () => {
  const page = await openPage('https://www.nexusmods.com/skyrimspecialedition/mods/1', 1280, 800, 1);
  await page.locator('#nxtk-settings-fab').click({ timeout: 20000 });
  const modal = page.locator('#nxtk-settings-modal .nxtk-modal');
  await settingsCategory(modal, 'downloads');
  await modal.locator('[data-settings-details="vortex"] summary').click();
  const speed = page.locator('#nxtk-settings-modal [data-setting="NDC_downloadSpeed"]');
  const before = await speed.inputValue();
  await speed.fill('999.9');
  const measured = await speed.evaluate((el) => {
    const style = getComputedStyle(el);
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    // Not clientWidth: Chrome 158 leaves an input's padding out of it, Chrome 156 did not.
    const frame = ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce((sum, key) => sum + parseFloat(style[key]), 0);
    return {
      available: el.getBoundingClientRect().width - frame,
      needed: ctx.measureText('999.9').width
    };
  });
  expect(measured.available, 'the whole speed value should fit, not just the caret end').toBeGreaterThanOrEqual(measured.needed - 1);
  await speed.fill(before);
  await page.close();
});

test('compact settings long labels and reset confirmation remain usable', async () => {
  const page = await openPage('https://www.nexusmods.com/skyrimspecialedition/mods/1', 360, 800, 1);
  await page.locator('#nxtk-settings-fab').click({ timeout: 20000 });
  const modal = page.locator('#nxtk-settings-modal .nxtk-modal');
  await modal.locator('[data-key="AutoStartDownload"] .nxtk-setting-title').evaluate((el) => {
    el.textContent = 'Downloads automatisch starten, sobald eine Nexus-Dateiseite geöffnet wird';
  });
  const row = modal.locator('[data-key="AutoStartDownload"]');
  await row.scrollIntoViewIfNeeded();
  await row.locator('[data-setting-help]').click();
  await expect(row.locator('.nxtk-setting-help')).toBeVisible();
  const overflow = await modal.locator('.nxtk-modal-scroll').evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.screenshot({ path: path.join(shotDir, 'compact-settings-long-label.png') });
  // Issue #34: a full path is not saved, and the field says why without widening the dialog.
  await settingsCategory(modal, 'downloads');
  await modal.locator('[data-settings-details="browser"] summary').click();
  const folderWarning = modal.locator('#nxtk-setting-DownloadFolder-warning');
  await modal.locator('[data-key="DownloadFolder"] input').fill('D:\\mods\\Skyrim Special Edition\\Nexus downloads');
  await modal.locator('[data-key="DownloadFolder"] input').press('Tab');
  await expect(folderWarning).toBeVisible();
  await expect(folderWarning).toContainText('is a full path');
  await expect(modal.locator('[data-key="DownloadFolder"] input')).toHaveAttribute('aria-invalid', 'true');
  expect(await modal.locator('.nxtk-modal-scroll').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await folderWarning.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(shotDir, 'compact-settings-folder-full-path.png') });
  await modal.locator('[data-key="DownloadFolder"] input').fill('CompactUiTest');
  await modal.locator('[data-key="DownloadFolder"] input').press('Tab');
  await expect(folderWarning).toBeHidden();
  await modal.locator('[data-reset]').click();
  const confirm = page.locator('#nxtk-confirm-modal');
  await expect(confirm).toBeVisible();
  await confirm.locator('[data-close="cancel"]').click();
  await expect(modal.locator('[data-key="DownloadFolder"] input')).toHaveValue('CompactUiTest');
  await modal.locator('[data-reset]').click();
  await Promise.all([page.waitForEvent('domcontentloaded'), page.locator('#nxtk-confirm-modal [data-close="confirm"]').click()]);
  await page.locator('#nxtk-settings-fab').click({ timeout: 20000 });
  await expect(page.locator('#nxtk-settings-modal input[data-setting="DownloadFolder"]')).toHaveValue('');
  await page.close();
});

test('welcome page: on Opera a folder says where its files go, on a phone-width page', async () => {
  const { id } = await extensionPage();
  const page = await context.newPage();
  // Issue #34: Opera puts a file the extension names in the system Downloads folder.
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', {
    get: () => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 OPR/126.0.0.0'
  }));
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto(`chrome-extension://${id}/onboarding/welcome.html`);
  await page.locator('input[name="method"][value="browser"]').check();
  const note = page.locator('#setupFolderOpera');
  await page.locator('#setupFolder').fill('');
  await expect(note).toBeHidden();
  await page.locator('#setupFolder').fill('NexusMods');
  await expect(note).toBeVisible();
  await expect(note).toContainText('Opera');
  await expect(page.locator('#setupFolder')).toHaveAttribute('aria-describedby', /setupFolderOpera/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await note.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(shotDir, 'welcome-opera-folder-note-360.png') });
  await page.locator('#setupFolder').fill('D:\\mods');
  await expect(note).toBeHidden();
  await page.close();
});

test('welcome page: setup saves choices and Test Vortex asks when it cannot tell', async () => {
  const { id, ext, read, patch } = await extensionPage();
  await patch({}, { nxtk_vortex_open: { confirmed: false, failStreak: 0 } });
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`chrome-extension://${id}/onboarding/welcome.html`);
  await page.locator('input[name="method"][value="browser"]').check();
  await expect(page.locator('#setupTestVortex')).toBeHidden();
  // Issue #34: a full path is no folder the extension can save in; the page says why instead of "Saved".
  await page.locator('#setupFolder').fill('D:\\mods');
  await page.locator('#setupSave').click();
  await expect(page.locator('#setupStatus')).toContainText(/D:\\mods is a full path/);
  await expect(page.locator('#setupFolder')).toBeFocused();
  expect((await read('nxtk_settings'))?.DownloadFolder).not.toBe('D:\\mods');
  await page.locator('#setupFolder').fill('Mods');
  await page.locator('#setupSave').click();
  await expect(page.locator('#setupStatus')).toContainText(/Saved/);
  let saved = await read('nxtk_settings');
  expect(saved.NDC_downloadMethod).toBe(1);
  expect(saved.DownloadFolder).toBe('Mods');
  await page.locator('input[name="method"][value="vortex"]').check();
  await page.locator('#setupCloseTab').uncheck();
  await page.locator('#setupSave').click();
  await expect.poll(async () => (await read('nxtk_settings')).NDC_downloadMethod).toBe(0);
  saved = await read('nxtk_settings');
  expect(saved.AutoCloseTab).toBe(false);
  // The new dialog explains the harmless test before opening an external app.
  await page.locator('#setupTestVortex').click();
  const dialog = page.locator('.vortex-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(/harmless test link/);
  // It is a dialog by name, the keyboard is in it, Escape closes it and gives the keyboard back.
  await expect(page.getByRole('dialog', { name: 'Test Vortex Connection' })).toBeVisible();
  await expect(page.locator('#vortexDialogOpen')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('#setupTestVortex')).toBeFocused();
  await page.locator('#setupTestVortex').click();
  await page.locator('#vortexDialogCancel').click();
  await expect(dialog).toHaveCount(0);
  expect((await read('nxtk_vortex_open')).confirmed).toBe(false);
  // What a real nxm:// navigation does in a test browser depends on the build: some lose focus, some
  // replace the page with an error page, so the outcome was a coin toss. The detector has its own unit
  // tests (tests/unit/vortex-preflight-test.mjs, tests/unit/ux-friendly-test.mjs); here it gives a fixed
  // verdict and the link goes to a fragment, so this test pins down only what the welcome page does with
  // each verdict.
  const handoff = (verdict) => page.evaluate((opened) => {
    globalThis.NXTK.VORTEX_TEST_LINK = '#nxtk-vortex-test';
    globalThis.NXTK.waitForProtocolHandoff = async ({ onResult } = {}) => {
      onResult?.(opened ? 'blur-persisted' : 'no-signal');
      return opened;
    };
    // No question from the browser either, so nothing to watch for.
    globalThis.NXTK.createNxmPromptGate = () => ({ sent() {}, opened: (look) => look() });
  }, verdict);
  await handoff(false);
  await page.locator('#setupTestVortex').click();
  await page.locator('#vortexDialogOpen').click();
  await expect(page).toHaveURL(/#nxtk-vortex-test$/);
  await expect(page.locator('#vortexAskYes'), 'no sign either way: the dialog asks').toBeVisible();
  await expect(dialog).toContainText(/Did Vortex open/);
  await expect(page.locator('#vortexAskYes'), 'the keyboard goes on to the question').toBeFocused();
  await page.locator('#vortexAskYes').click();
  await expect(page.locator('#setupStatus')).toContainText(/all set/);
  expect((await read('nxtk_vortex_open')).confirmed).toBe(true);
  await page.locator('#vortexDialogDone').click();
  await expect(dialog).toHaveCount(0);
  // A "No" can be a Vortex that was running all along (it takes this link without coming to the
  // front), so it clears the "confirmed" memory without counting a failed hand-off; the dialog says
  // to close Vortex and test again. A detected hand-off needs no question at all.
  await patch({}, { nxtk_vortex_open: { confirmed: true, failStreak: 1 } });
  await page.locator('#setupTestVortex').click();
  await page.locator('#vortexDialogOpen').click();
  await expect(dialog).toContainText(/already open.*Close Vortex and test again/);
  await page.locator('#vortexAskNo').click();
  await expect(page.locator('#setupStatus')).toContainText(/did not open/);
  expect(await read('nxtk_vortex_open')).toMatchObject({ confirmed: false, failStreak: 0 });
  await page.locator('#vortexDialogDone').click();
  await handoff(true);
  await page.locator('#setupTestVortex').click();
  await page.locator('#vortexDialogOpen').click();
  await expect(page.locator('#setupStatus')).toContainText(/all set/);
  await expect(page.locator('#vortexAskYes'), 'a detected hand-off is not questioned').toHaveCount(0);
  expect(await read('nxtk_vortex_open')).toMatchObject({ confirmed: true, failStreak: 0 });
  await page.locator('#vortexDialogDone').click();
  await expect(dialog).toHaveCount(0);
  await page.locator('#setup').scrollIntoViewIfNeeded();
  await assertFits(page, '#setup', 'welcome setup');
  await patch({ AutoCloseTab: true, DownloadFolder: '' });
  await page.close();
  await ext.close();
});

test('error dialog: a missing link offers Retry, Open file page and Use browser download', async () => {
  const { ext, patch, read } = await extensionPage();
  await patch({ NDC_downloadMethod: 0, ShowAlertsOnError: true });
  const page = await openPage('https://www.nexusmods.com/skyrimspecialedition/mods/12604?tab=files', 1280, 800, 1);
  await expect(page.locator('#nxtk-settings-fab')).toBeVisible({ timeout: 20000 });
  const empty = (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"url":""}' });
  await page.route('**/Core/Libs/Common/Managers/Downloads**', empty);
  await page.route('**/api/files/**', empty);
  await page.evaluate(() => {
    const host = document.createElement('mod-file-download');
    host.setAttribute('file', JSON.stringify({ id: 35409 }));
    host.setAttribute('game-id', '1704');
    const outer = host.attachShadow({ mode: 'open' });
    const modal = document.createElement('mod-download-modal');
    modal.setAttribute('file', JSON.stringify({ id: 35409, downloadUrl: 'https://www.nexusmods.com/api/files/35409?game=1704', vortexDownloadUrl: 'https://www.nexusmods.com/api/files/35409?game=1704&nmm=1' }));
    outer.append(modal);
    const inner = modal.attachShadow({ mode: 'open' });
    inner.innerHTML = '<button id="v">Mod manager download</button>';
    document.body.append(host);
  });
  await page.locator('mod-file-download').locator('#v').click();
  const dialog = page.locator('.nxtk-modal').filter({ has: page.locator('[data-retry]') }).first();
  await expect(dialog).toBeVisible({ timeout: 15000 });
  await expect(dialog.locator('[data-open-file-page]')).toBeVisible();
  // A link among the buttons looks like them, whatever the page does with its own links.
  await expect(dialog.locator('[data-open-file-page]')).toHaveCSS('text-decoration-line', 'none');
  await dialog.locator('[data-switch-browser]').click();
  await expect.poll(async () => (await read('nxtk_settings')).NDC_downloadMethod).toBe(1);
  await expect(page.locator('.nxtk-notice-toast').filter({ hasText: /Switched to browser downloads/ })).toBeVisible();
  await patch({ NDC_downloadMethod: 0 });
  await page.close();
  await ext.close();
});

test('error dialog: a rate limit counts down before Retry is allowed', async () => {
  const { ext, patch } = await extensionPage();
  await patch({ NDC_downloadMethod: 0, ShowAlertsOnError: true });
  const page = await openPage('https://www.nexusmods.com/skyrimspecialedition/mods/12604?tab=files', 1280, 800, 1);
  await expect(page.locator('#nxtk-settings-fab')).toBeVisible({ timeout: 20000 });
  const limited = (route) => route.fulfill({ status: 429, contentType: 'text/plain', headers: { 'Retry-After': '3' }, body: 'Too Many Requests' });
  await page.route('**/Core/Libs/Common/Managers/Downloads**', limited);
  await page.route('**/api/files/**', limited);
  await page.evaluate(() => {
    const host = document.createElement('mod-file-download');
    host.setAttribute('file', JSON.stringify({ id: 35409 }));
    host.setAttribute('game-id', '1704');
    const outer = host.attachShadow({ mode: 'open' });
    const modal = document.createElement('mod-download-modal');
    modal.setAttribute('file', JSON.stringify({ id: 35409, downloadUrl: 'https://www.nexusmods.com/api/files/35409?game=1704', vortexDownloadUrl: 'https://www.nexusmods.com/api/files/35409?game=1704&nmm=1' }));
    outer.append(modal);
    modal.attachShadow({ mode: 'open' }).innerHTML = '<button id="v">Mod manager download</button>';
    document.body.append(host);
  });
  await page.locator('mod-file-download').locator('#v').click();
  const button = page.locator('[data-retry-in]');
  await expect(button).toBeVisible({ timeout: 15000 });
  await expect(button).toBeDisabled();
  await expect(button).toHaveText(/Retry in 0:0[1-3]/);
  await expect(button).toBeEnabled({ timeout: 6000 });
  await expect(button).toHaveText(/Retry now/);
  await expect(page.locator('[data-switch-browser]'), 'a rate limit never suggests switching').toHaveCount(0);
  await page.close();
  await ext.evaluate(() => new Promise((r) => globalThis.chrome.storage.local.remove('nxtk_ndc_rate_limit', r)));
  await ext.close();
});

test('collection: Download history view shows sent / downloaded / missing and clears', async () => {
  const page = await openPage('https://www.nexusmods.com/games/skyrimspecialedition/collections/abc123', 1280, 900, 1);
  const deck = page.locator('#nxtk-control-deck');
  await expect(deck).toBeVisible({ timeout: 30000 });
  await deck.locator('#nxtk-menu-toggle').click();
  await page.locator('#nxtk-history-view').click({ timeout: 10000 });
  const modal = page.locator('#nxtk-history-view-modal');
  await expect(modal).toBeVisible({ timeout: 10000 });
  await expect(modal).toContainText(/Sent to Vortex/);
  await expect(modal).toContainText(/Remaining/);
  await expect(modal.locator('[data-history-resend]')).toBeEnabled();
  await assertFits(page, '#nxtk-history-view-modal', 'history view');
  await page.close();
});

test('collection: skip-sent history action hides when redundant and fits localized labels', async () => {
  const worker = await serviceWorker(context);
  const previous = await worker.evaluate(async () => (await globalThis.chrome.storage.local.get('nxtk_ndc_history')).nxtk_ndc_history);
  let page;
  try {
    await worker.evaluate(() => globalThis.chrome.storage.local.set({ nxtk_ndc_history: {} }));
    page = await openPage('https://www.nexusmods.com/games/skyrimspecialedition/collections/historyskip', 380, 900, 1);
    const deck = page.locator('#nxtk-control-deck');
    await expect(deck).toBeVisible({ timeout: 30000 });
    const openHistory = async () => {
      await deck.locator('#nxtk-menu-toggle').click();
      await page.locator('#nxtk-history-view').click();
      await expect(page.locator('#nxtk-history-view-modal')).toBeVisible();
    };
    await openHistory();
    const modal = page.locator('#nxtk-history-view-modal');
    const skipSent = modal.locator('[data-history-resend-unsent]');
    await expect(skipSent, 'no sent files means the secondary action is redundant').toBeHidden();
    await modal.locator('[data-close]').click();

    await worker.evaluate(() => globalThis.chrome.storage.local.set({ nxtk_ndc_history: {
      skyrimspecialedition: { historyskip: { vortexSent_mandatory: [1001], vortexSent_optional: [1000] } }
    } }));
    await openHistory();
    await expect(skipSent).toBeVisible();
    await expect(skipSent).toBeEnabled();
    await expect(skipSent).toContainText('(38)');
    for (const lang of ['de', 'ru', 'el']) {
      const messages = JSON.parse(fs.readFileSync(path.join(extensionDir, `_locales/${lang}/messages.json`), 'utf8'));
      await skipSent.evaluate((button, text) => { button.textContent = text; }, messages.historyViewResendUnsent.message.replace('$1', '38'));
      await page.setViewportSize({ width: 320, height: 900 });
      await assertFits(page, '#nxtk-history-view-modal [data-history-resend-unsent]', `skip-sent action in ${lang}`);
      expect(await skipSent.evaluate(button => button.scrollWidth - button.clientWidth), `the ${lang} label is not clipped inside the button`).toBeLessThanOrEqual(1);
    }
    await modal.locator('[data-history-clear]').click();
    await expect(modal.locator('#nxtk-hv-sent')).toHaveText('0');
    await expect(skipSent, 'clearing history hides the secondary action again').toBeHidden();
    await expect(skipSent).toBeDisabled();
    await expect(skipSent).toContainText('(40)');
    await expect(modal.locator('[data-history-resend]')).toBeEnabled();

    // Undo, for as long as the dialog is open: the two sent files are back.
    await expect(modal.locator('[data-history-clear]')).toHaveText('Undo');
    await modal.locator('[data-history-clear]').click();
    await expect(modal.locator('#nxtk-hv-sent')).toHaveText('2');
    await modal.locator('[data-close]').click();

    // A finished run is a date and a number of files, with nothing left to send again.
    await worker.evaluate(() => globalThis.chrome.storage.local.set({ nxtk_ndc_history: {
      skyrimspecialedition: { historyskip: { all: [], lastComplete: { at: Date.UTC(2026, 11, 24, 18, 5), type: 'all', method: 'browser', count: 40 } } }
    } }));
    await openHistory();
    await expect(modal.locator('#nxtk-hv-downloaded')).toHaveText('40');
    await expect(modal.locator('.nxtk-history-last')).toHaveText(/Last complete run: .*2026.* Files: 40/);
    await expect(modal.locator('[data-history-resend]')).toBeHidden();
    await assertFits(page, '#nxtk-history-view-modal', 'history of a finished run');
  } finally {
    await page?.close();
    await worker.evaluate(previous => previous === undefined
      ? globalThis.chrome.storage.local.remove('nxtk_ndc_history')
      : globalThis.chrome.storage.local.set({ nxtk_ndc_history: previous }), previous);
  }
});

// ---- stress and edge cases ----

for (const lang of ['de', 'ru', 'el']) {
  test(`longest locales (${lang}): popup and collection deck fit at 380px`, async () => {
    // Headless Chromium ignores --lang for extensions, so a copy of the extension serves this
    // locale's messages as its English ones: the same strings, rendered in the real layout.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `nxtk-${lang}-`));
    fs.cpSync(extensionDir, dir, { recursive: true });
    fs.copyFileSync(path.join(extensionDir, `_locales/${lang}/messages.json`), path.join(dir, '_locales/en/messages.json'));
    const ctx = await launchContext({ dir });
    try {
      const id = await extensionId(ctx);
      const popup = await ctx.newPage();
      await popup.setViewportSize({ width: 380, height: 600 });
      await popup.goto(`chrome-extension://${id}/popup/popup.html`);
      const sample = JSON.parse(fs.readFileSync(path.join(extensionDir, `_locales/${lang}/messages.json`), 'utf8')).setupSave.message;
      expect(await popup.evaluate(() => globalThis.chrome.i18n.getMessage('setupSave'))).toBe(sample);
      await settle(popup);
      const overflow = await popup.evaluate(() => {
        const vw = document.documentElement.clientWidth;
        const clipped = Array.from(document.querySelectorAll('button, a, label, h1, h2, h3, p, span'))
          .filter((el) => el.offsetParent && el.textContent.trim() && el.getBoundingClientRect().right > vw + 1)
          .map((el) => el.textContent.trim().slice(0, 40));
        return { x: document.documentElement.scrollWidth - vw, clipped };
      });
      expect(overflow.x, `${lang} popup scrolls horizontally`).toBeLessThanOrEqual(1);
      expect(overflow.clipped, `${lang} popup text past the edge`).toEqual([]);
      await popup.screenshot({ path: path.join(shotDir, `popup-${lang}-380.png`) });
      // The support view: every way to give and the line under them, with nothing to scroll to. Also as a store's
      // copy has it, with a fourth free way.
      await popup.locator('#openSupport').click();
      await expect(popup.locator('#popupSupportView')).toBeVisible();
      await settle(popup);
      for (const inStore of [false, true]) {
        await popup.locator('#supportReview').evaluate((row, on) => { row.hidden = !on; }, inStore);
        const fit = await popup.evaluate(() => ({
          tooTall: document.documentElement.scrollHeight - 600,
          cut: [...document.querySelectorAll('#popupSupportView a')].filter((a) => a.offsetParent && (a.scrollWidth > a.clientWidth || a.scrollHeight > a.clientHeight)).map((a) => a.textContent.trim())
        }));
        expect(fit.tooTall, `${lang} support view fits the popup`).toBeLessThanOrEqual(0);
        expect(fit.cut, `${lang} support labels fit their cards`).toEqual([]);
        await popup.screenshot({ path: path.join(shotDir, `popup-support-${lang}-380${inStore ? '-store' : ''}.png`) });
      }
      await popup.locator('#closeSupport').click();
      const page = await ctx.newPage();
      await page.setViewportSize({ width: 380, height: 800 });
      await page.goto('https://www.nexusmods.com/games/skyrimspecialedition/collections/abc123');
      const deck = page.locator('#nxtk-control-deck');
      await expect(deck).toBeVisible({ timeout: 30000 });
      // Off by default, so the panel must not show it; its label is measured all the same.
      for (const id of ['#nxtk-wj-deck-import', '#nxtk-wj-info']) {
        await expect(deck.locator(id)).toBeHidden();
        await deck.locator(id).evaluate((button) => { button.hidden = false; });
      }
      // The panel cuts off what sticks out of it, so it is measured: the arrow beside "Download all mods" was gone at
      // 320 px, and the title lay under its badges. Once more with the letter spacing of WCAG 1.4.12, because how wide
      // a label is depends on the fonts of the computer.
      const spacing = await page.addStyleTag({ content: '.nxtk-deck.wide-letters * { letter-spacing: .12em !important; word-spacing: .16em !important; }' });
      for (const [width, wide] of [[320, true], [320, false], [380, true], [380, false]]) {
        await page.setViewportSize({ width, height: 800 });
        await page.locator('.nxtk-deck').evaluate((el, on) => el.classList.toggle('wide-letters', on), wide);
        await settle(page);
        const wrong = await page.locator('.nxtk-deck').evaluate((el) => {
          const edge = el.getBoundingClientRect().right;
          const name = (c) => `${c.id || c.className}: ${c.textContent.trim().slice(0, 40)}`;
          // A closed dropdown is invisible (opacity 0, no pointer events) and laid out off to the side.
          const shown = [...el.querySelectorAll('button, .nxtk-badge, .nxtk-radio-title, .nxtk-radio-hint')]
            .filter((c) => c.offsetParent && !c.closest('.nxtk-dropdown-menu:not(.nxtk-open)') && getComputedStyle(c).visibility !== 'hidden');
          const title = document.createRange();
          title.selectNodeContents([...el.querySelector('.nxtk-deck-title-main').childNodes].find((node) => node.nodeType === 3 && node.data.trim()));
          const words = [...title.getClientRects()];
          return {
            pastTheEdge: shown.filter((c) => c.getBoundingClientRect().right > edge + 1).map((c) => `${name(c)} (+${Math.round(c.getBoundingClientRect().right - edge)}px)`),
            overTheTitle: [...el.querySelectorAll('.nxtk-deck-title .nxtk-badge')].filter((badge) => {
              const b = badge.getBoundingClientRect();
              return words.some((w) => b.left < w.right - 1 && b.right > w.left + 1 && b.top < w.bottom - 1 && b.bottom > w.top + 1);
            }).map(name)
          };
        });
        expect(wrong, `${lang} deck ${width}${wide ? ', wide letters' : ''}`).toEqual({ pastTheEdge: [], overTheTitle: [] });
        await assertFits(page, '.nxtk-deck', `${lang} deck ${width}`);
      }
      await spacing.evaluate((style) => style.remove());
      await page.screenshot({ path: path.join(shotDir, `deck-${lang}-380.png`), fullPage: true });
      // The open menu with the longest labels stays on screen.
      await deck.locator('#nxtk-menu-toggle').click();
      await expect(page.locator('#nxtk-select-mods')).toBeVisible();
      await settle(page);
      await assertFits(page, '#nxtk-dropdown-portal .nxtk-open', `${lang} deck menu 380`);
      await deck.locator('#nxtk-menu-toggle').click();
      await page.locator('#nxtk-settings-fab').click();
      const settings = page.locator('#nxtk-settings-modal .nxtk-modal');
      const catalog = JSON.parse(fs.readFileSync(path.join(extensionDir, `_locales/${lang}/messages.json`), 'utf8'));
      await settingsCategory(settings, 'appearance');
      await expect(settings.locator('[data-settings-group="appearance"] h3')).toHaveText(catalog.setSectionLanguage.message);
      for (const [width, height] of [[360, 800], [1280, 800], [180, 400]]) {
        await page.setViewportSize({ width, height });
        await settle(page);
        for (const name of ['basics', 'downloads', 'collections', 'appearance', 'diagnostics', 'advanced']) {
          await settingsCategory(settings, name);
          const panel = settings.locator(`[data-settings-group="${name}"]`);
          for (const details of await panel.locator('details').all()) {
            if (!await details.evaluate((el) => el.open)) await details.locator('summary').click();
          }
          const scroll = settings.locator('.nxtk-modal-scroll');
          expect(await scroll.evaluate((el) => el.clientHeight), `${lang} needs space to read settings`).toBeGreaterThanOrEqual(80);
          const overflow = await scroll.evaluate((el) => {
            const right = el.getBoundingClientRect().right;
            return { width: el.scrollWidth - el.clientWidth, clipped: [...el.querySelectorAll('*')]
              .filter((child) => child.getBoundingClientRect().right > right + 1 || child.scrollWidth > child.clientWidth + 1)
              .map((child) => `${child.className}: ${child.textContent.trim().slice(0, 30)} (${child.scrollWidth - child.clientWidth}px)`) };
          });
          expect(overflow.width, `${lang} ${width}px ${name}: ${JSON.stringify(overflow.clipped)}`).toBeLessThanOrEqual(1);
          expect(overflow.clipped, `${lang} ${width}px ${name} settings text and controls fit`).toEqual([]);
          await assertFits(page, '#nxtk-settings-modal .nxtk-modal', `${lang} settings ${width}`);
          await assertFits(page, '#nxtk-settings-modal .nxtk-modal-footer', `${lang} footer ${width}`);
        }
        await settingsCategory(settings, 'basics');
        await page.screenshot({ path: path.join(shotDir, `compact-settings-${lang}-${width}.png`) });
      }
      // The question before the Cloudflare fallback is turned off fits as well, in these labels.
      await settingsCategory(settings, 'advanced');
      for (const [width, height] of [[360, 800], [180, 400]]) {
        await page.setViewportSize({ width, height });
        await settle(page);
        const toggle = settings.locator('[data-setting="CloudflareFallback"]');
        await toggle.click();
        const question = page.locator('#nxtk-cloudflare-off-modal .nxtk-modal');
        await expect(question).toBeVisible();
        await expect(question).toContainText(catalog.cfOffKeep.message);
        await expect(question).toContainText(catalog.cfOffTurnOff.message);
        await settle(page);
        await assertFits(page, '#nxtk-cloudflare-off-modal .nxtk-modal', `${lang} Cloudflare question ${width}`);
        const clipped = await question.evaluate((el) => [...el.querySelectorAll('button, .nxtk-alert-line, .nxtk-modal-title')]
          .filter((child) => child.scrollWidth > child.clientWidth + 1 || child.getBoundingClientRect().right > el.getBoundingClientRect().right + 1)
          .map((child) => child.textContent.trim().slice(0, 30)));
        expect(clipped, `${lang} ${width}px Cloudflare question text fits`).toEqual([]);
        await page.screenshot({ path: path.join(shotDir, `cloudflare-off-${lang}-${width}.png`) });
        await page.keyboard.press('Escape');
        await expect(page.locator('#nxtk-cloudflare-off-modal')).toHaveCount(0);
        await expect(toggle).toBeChecked();
      }
    } finally {
      await closeExtension(ctx);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

test('rapid double and triple clicks on a Vortex button start one attempt including its fallback', async () => {
  const page = await openPage('https://www.nexusmods.com/skyrimspecialedition/mods/12604?tab=files', 1280, 800, 1);
  await expect(page.locator('#nxtk-settings-fab')).toBeVisible({ timeout: 20000 });
  const hits = [];
  const slow = async (route) => {
    const url = new URL(route.request().url());
    hits.push(url.pathname.startsWith('/api/files/') ? 'api' : url.searchParams.get('nmm') === '1' ? 'page' : 'generator');
    await new Promise((r) => setTimeout(r, 1500));
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"url":""}' });
  };
  await page.route('**/Core/Libs/Common/Managers/Downloads**', slow);
  await page.route('**/api/files/**', slow);
  await routeVortexPage(page, 35409, slow);
  await page.evaluate(() => {
    const host = document.createElement('mod-file-download');
    host.setAttribute('file', JSON.stringify({ id: 35409 }));
    host.setAttribute('game-id', '1704');
    const outer = host.attachShadow({ mode: 'open' });
    const modal = document.createElement('mod-download-modal');
    modal.setAttribute('file', JSON.stringify({ id: 35409, downloadUrl: 'https://www.nexusmods.com/api/files/35409?game=1704', vortexDownloadUrl: 'https://www.nexusmods.com/api/files/35409?game=1704&nmm=1' }));
    outer.append(modal);
    modal.attachShadow({ mode: 'open' }).innerHTML = '<button id="v">Mod manager download</button>';
    document.body.append(host);
  });
  const button = page.locator('mod-file-download').locator('#v');
  await button.dblclick();
  await button.click({ delay: 0 });
  expect(await page.locator('.nxtk-status-toast').count(), 'at most one status toast').toBeLessThanOrEqual(1);
  await expect(page.locator('[data-retry]').first()).toBeVisible({ timeout: 15000 });
  expect(hits, 'one API call and one fallback, regardless of the click burst').toEqual(['api', 'page']);
  await expect(page.locator('.nxtk-modal-backdrop'), 'one error dialog, not a stack').toHaveCount(1);
  await dismissDialogs(page);
  await page.close();
});

test('extension update mid-run: after the worker restarts, the collection page restores the progress UI', async () => {
  // An update replaces the service worker and the content scripts; the queue lives in storage.
  // Closing the browser and starting it again on the same profile does the same to the extension.
  let ctx = await launchContext();
  const userDataDir = profileOf(ctx);
  const jobId = 'e2e-update-job';
  const items = Array.from({ length: 5 }, (_, i) => ({ fileId: 900 + i, modId: 100 + i, name: `Mod ${i}`, size: 10, url: '' }));
  try {
    const worker = await serviceWorker(ctx);
    await worker.evaluate(async ([jid, list]) => {
      const now = Date.now();
      await globalThis.chrome.storage.local.set({
        nxtk_background_ndc_jobs: { [jid]: {
          id: jid, tabId: -1, gameId: 'skyrimspecialedition', collectionId: 'abc123', type: 'all',
          itemCount: list.length, index: 2, completed: 2, failed: [], status: 'paused',
          activeDownloadId: null, createdAt: now, updatedAt: now
        } },
        [`nxtk_ndc_items:${jid}`]: list
      });
    }, [jobId, items]);
  } finally {
    await closeExtension(ctx, { keepProfile: true });
  }
  ctx = await launchContext({ userDataDir });
  try {
    const page = await ctx.newPage();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('https://www.nexusmods.com/games/skyrimspecialedition/collections/abc123');
    await expect(page.locator('#nxtk-control-deck')).toBeVisible({ timeout: 30000 });
    await expect(page.locator('#nxtk-progress-area'), 'the progress UI comes back').toBeVisible({ timeout: 15000 });
    await expect(page.locator('#nxtk-control-deck')).toContainText(/Reconnected|2\s*\/\s*5/, { timeout: 5000 });
  } finally {
    await closeExtension(ctx);
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('collection menu: "Select mods to download" opens the picker with a real mouse click at every zoom', async () => {
  for (const [w, h, zoom] of [[1920, 1080, 1], [1280, 720, 1.5], [1920, 1080, 1.25]]) {
    const page = await openPage('https://www.nexusmods.com/games/skyrimspecialedition/collections/abc123', w, h, zoom);
    const deck = page.locator('#nxtk-control-deck');
    await expect(deck).toBeVisible({ timeout: 30000 });
    await settle(page);
    await deck.locator('#nxtk-menu-toggle').click();
    const item = page.locator('#nxtk-select-mods');
    await expect(item).toBeVisible();
    await settle(page);
    const box = await item.boundingBox();
    const hit = await page.evaluate(([x, y]) => {
      const el = document.elementFromPoint(x, y);
      return { inside: !!el?.closest('#nxtk-select-mods'), what: el ? `${el.tagName}#${el.id}.${el.className}` : 'none' };
    }, [box.x + box.width / 2, box.y + box.height / 2]);
    expect(hit.inside, `${w}x${h}@${zoom}: the item is covered by ${hit.what}`).toBe(true);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.locator('#nxtk-select-modal'), `${w}x${h}@${zoom}: picker opens`).toBeVisible({ timeout: 5000 });
    await expect(page.locator('#nxtk-select-modal .nxtk-mod-item').first()).toBeVisible({ timeout: 10000 });
    await page.close();
  }
});

// ---- phone-width pages (320–430 px) ----

// The picker's five fixed columns need 326 px; at 320 px the mod and file names collapsed to nothing and
// the type was cut off. A narrow screen now lays each mod out on two lines.
for (const [width, height] of [[320, 640], [390, 844], [430, 932]]) {
  test(`collection mod picker keeps each mod readable at ${width}px`, async () => {
    const page = await openPage('https://www.nexusmods.com/games/skyrimspecialedition/collections/abc123', width, height, 1);
    const deck = page.locator('#nxtk-control-deck');
    await expect(deck).toBeVisible({ timeout: 30000 });
    await settle(page);
    await assertFits(page, '.nxtk-deck', `${width}px deck`);
    await deck.locator('#nxtk-menu-toggle').click();
    await page.locator('#nxtk-select-mods').click({ timeout: 10000 });
    const modal = page.locator('.nxtk-modal').first();
    await expect(modal.locator('.nxtk-mod-item').first()).toBeVisible({ timeout: 10000 });
    await settle(page);
    await assertFits(page, '.nxtk-modal', `${width}px mod picker`);
    await page.screenshot({ path: path.join(shotDir, `picker-${width}.png`) });
    // With the letter spacing of WCAG 1.4.12: in a wide font the names were left 98 px at 320 px.
    await page.addStyleTag({ content: '.nxtk-modal * { letter-spacing: .12em !important; word-spacing: .16em !important; }' });
    await assertFits(page, '.nxtk-modal', `${width}px mod picker, wide letters`);
    const rows = await modal.evaluate((el) => Array.from(el.querySelectorAll('.nxtk-mod-item')).slice(0, 8).map((row) => {
      const box = (selector) => {
        const r = row.querySelector(selector)?.getBoundingClientRect();
        return r ? { left: r.left, right: r.right, width: r.width } : null;
      };
      const r = row.getBoundingClientRect();
      const type = row.querySelector('.nxtk-ml-req .nxtk-tag').getBoundingClientRect();
      const covered = [...row.querySelectorAll('.nxtk-ml-extra > *')].filter((part) => {
        const p = part.getBoundingClientRect();
        return type.left < p.right - 1 && type.right > p.left + 1 && type.top < p.bottom - 1 && type.bottom > p.top + 1;
      }).map((part) => part.textContent.trim());
      return { row: { left: r.left, right: r.right }, name: box('.nxtk-ml-name'), file: box('.nxtk-ml-file'),
        size: box('.nxtk-ml-size'), type: box('.nxtk-ml-req .nxtk-tag'), covered };
    }));
    expect(rows.length, 'the picker lists mods').toBeGreaterThan(0);
    for (const [index, row] of rows.entries()) {
      expect(row.name.width, `${width}px row ${index}: the mod name has room`).toBeGreaterThanOrEqual(110);
      expect(row.file.width, `${width}px row ${index}: the file name has room`).toBeGreaterThanOrEqual(110);
      expect(row.covered, `${width}px row ${index}: the type lies over these`).toEqual([]);
      for (const [label, part] of Object.entries({ name: row.name, file: row.file, size: row.size, type: row.type })) {
        expect(part.left, `${width}px row ${index}: ${label} starts inside the row`).toBeGreaterThanOrEqual(row.row.left - 1);
        expect(part.right, `${width}px row ${index}: ${label} ends inside the row`).toBeLessThanOrEqual(row.row.right + 1);
      }
    }
    await page.close();
  });
}

// The report page's tabs, category chips, switches and export buttons were 20–36 px tall on a phone,
// below a comfortable touch target; the debug log and the setup page's Vortex test must fit too.
test('extension pages fit a phone and keep touch-sized controls', async () => {
  const { id } = await extensionPage();
  const page = await context.newPage();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 760 });
    await page.goto(`chrome-extension://${id}/report-page/report.html`);
    await settle(page);
    const report = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      small: Array.from(document.querySelectorAll('.rp-tabs button, .rp-category-options span, .rp-export-actions > button, .rp-switch-row'))
        .filter((el) => el.getClientRects().length)
        .map((el) => ({ what: el.textContent.trim().slice(0, 30) || el.className, height: Math.round(el.getBoundingClientRect().height) }))
        .filter((entry) => entry.height < 44)
    }));
    expect(report.overflow, `${width}px report page scrolls sideways`).toBeLessThanOrEqual(0);
    expect(report.small, `${width}px report page controls under 44 px`).toEqual([]);
    await page.screenshot({ path: path.join(shotDir, `report-page-${width}.png`), fullPage: true });
    await page.goto(`chrome-extension://${id}/debug-page/debug.html`);
    await settle(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
      `${width}px debug page scrolls sideways`).toBeLessThanOrEqual(0);
    await page.goto(`chrome-extension://${id}/onboarding/welcome.html`);
    await page.locator('input[name="method"][value="vortex"]').check();
    await page.locator('#setupTestVortex').click();
    await expect(page.locator('.vortex-dialog')).toBeVisible();
    await assertFits(page, '.vortex-dialog', `${width}px Vortex test dialog`);
    await page.screenshot({ path: path.join(shotDir, `welcome-vortex-dialog-${width}.png`) });
    await page.locator('#vortexDialogCancel').click();
  }
  await page.close();
});
