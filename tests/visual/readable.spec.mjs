// What every surface owes the person looking at it: text that stands out from what is really behind it, a mark on
// the control the keyboard is at, no movement for those who asked for none, and controls that survive forced colours.
/* global chrome, getComputedStyle, window, NodeFilter, innerWidth, createImageBitmap, OffscreenCanvas */
import { test, expect } from '@playwright/test';
import { closeExtension, extensionId, launchExtension, resetStorage, settle } from './helpers.mjs';

const COLLECTION_URL = 'https://www.nexusmods.com/games/skyrimspecialedition/collections/abc123';

let ctx;
let id;
test.beforeAll(async () => { ctx = await launchExtension(); id = await extensionId(ctx); });
test.afterAll(async () => { await closeExtension(ctx); });
test.beforeEach(async () => { await resetStorage(ctx, { nxtk_settings: { AutoErrorReports: false, WabbajackImport: true } }); });
test.afterEach(async () => { for (const open of ctx.pages()) await open.close(); });

async function openPage(url, { width = 1280, height = 1800, init } = {}) {
  const page = await ctx.newPage();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  if (init) await page.addInitScript(init);
  await page.setViewportSize({ width, height });
  await page.goto(url.startsWith('http') ? url : `chrome-extension://${id}/${url}`);
  await settle(page);
  return page;
}
async function collectionPage(size) {
  const page = await openPage(COLLECTION_URL, size);
  await expect(page.locator('#nxtk-control-deck')).toBeVisible({ timeout: 30000 });
  await expect(page.locator('#nxtk-all-count')).toHaveText(/40/);
  return page;
}
// The popup with one download running and one that paused itself. Its worker has none in a test.
const popupWithQueue = () => {
  const real = chrome.runtime.sendMessage.bind(chrome.runtime);
  const job = (jobId, label, rest) => ({ jobId, label, index: 12, total: 40, status: 'running', ...rest });
  chrome.runtime.sendMessage = (message, callback) => (message?.type === 'NDC_QUEUE_LIST'
    ? callback?.({ ok: true, value: [job('a', 'A collection'), job('b', 'Another one', { status: 'paused', pausedFor: 'rate_limited' })] })
    : real(message, callback));
};

// The texts in `scope` that are hard to read. The page is pictured once with every text made see-through; then each
// text's own colour is compared with all the pixels it stands on, so gradients, layers and opacity count as seen.
async function hardToRead(page, scope) {
  await settle(page);
  const texts = await page.evaluate((selector) => {
    const found = [];
    const add = (el, text, rects) => {
      if (!text.trim() || el.closest('[inert], :disabled, .nxtk-sr-only') || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return;
      const cs = getComputedStyle(el);
      let alpha = 1;
      for (let up = el; up; up = up.parentElement) alpha *= Number(getComputedStyle(up).opacity);
      const size = parseFloat(cs.fontSize);
      for (const rect of rects) {
        let [left, top, right, bottom] = [Math.max(0, rect.left), Math.max(0, rect.top), Math.min(window.innerWidth, rect.right), Math.min(window.innerHeight, rect.bottom)];
        for (let up = el.parentElement; up; up = up.parentElement) {
          if (getComputedStyle(up).overflow === 'visible' || up === document.body || up === document.documentElement) continue;
          const box = up.getBoundingClientRect();
          [left, top, right, bottom] = [Math.max(left, box.left), Math.max(top, box.top), Math.min(right, box.right), Math.min(bottom, box.bottom)];
        }
        if (right - left < 3 || bottom - top < 6) continue;
        found.push({ text: text.trim().slice(0, 60), color: cs.webkitTextFillColor, alpha, size, bold: Number(cs.fontWeight) >= 700, left, top, width: right - left, height: bottom - top });
      }
    };
    for (const root of document.querySelectorAll(selector)) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const range = document.createRange();
        range.selectNodeContents(node);
        add(node.parentElement, node.textContent, range.getClientRects());
      }
      root.querySelectorAll('input:not([type="checkbox"], [type="radio"]), select').forEach((el) => add(el, el.value, [el.getBoundingClientRect()]));
    }
    const style = document.createElement('style');
    style.id = 'see-through';
    style.textContent = '*, *::before, *::after, *::placeholder { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; transition: none !important; animation: none !important; }';
    document.head.append(style);
    return found;
  }, scope);
  expect(texts.length, `${scope} has text`).toBeGreaterThan(0);
  const picture = (await page.screenshot()).toString('base64');
  return page.evaluate(async ({ picture: png, texts: list }) => {
    document.getElementById('see-through').remove();
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], { type: 'image/png' }));
    const g = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d', { willReadFrequently: true });
    g.drawImage(bitmap, 0, 0);
    const scale = bitmap.width / innerWidth;
    const light = (rgb) => rgb.reduce((sum, value, i) => {
      const c = value / 255;
      return sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    }, 0);
    const bad = [];
    for (const entry of list) {
      const [r, green, b, a = 1] = entry.color.match(/[\d.]+/g).map(Number);
      const alpha = a * entry.alpha;
      const { data } = g.getImageData(Math.floor(entry.left * scale), Math.floor(entry.top * scale), Math.max(1, Math.floor(entry.width * scale)), Math.max(1, Math.floor(entry.height * scale)));
      let worst = 21;
      for (let i = 0; i < data.length; i += 12) {
        const behind = [data[i], data[i + 1], data[i + 2]];
        const text = [r, green, b].map((value, at) => value * alpha + behind[at] * (1 - alpha));
        const [one, two] = [light(text), light(behind)];
        worst = Math.min(worst, (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05));
      }
      const need = entry.size >= 24 || (entry.size >= 18.66 && entry.bold) ? 3 : 4.5;
      if (worst < need) bad.push(`${worst.toFixed(2)}:1 "${entry.text}" (${entry.size}px)`);
    }
    return [...new Set(bad)];
  }, { picture, texts });
}

// Goes once around a page or a dialog with Tab and names the stops that do not show it: no line around the control
// (or around what stands for it, such as the track of a switch), or a line that is cut off. `within` ends the round
// where the focus leaves that part.
async function unmarkedStops(page, { max = 90, within = 'body' } = {}) {
  const bad = [];
  let stops = 0;
  await page.evaluate(() => { window.firstStop = null; });
  for (; stops < max; stops += 1) {
    await page.keyboard.press('Tab');
    await settle(page);
    const at = await page.evaluate((part) => {
      const el = document.activeElement;
      if (!el?.closest(part) || el === document.body || el === window.firstStop) return 'around';
      window.firstStop ??= el;
      window.stopsSeen ??= new WeakSet();
      if (window.stopsSeen.has(el)) return 'seen';
      window.stopsSeen.add(el);
      const name = `${el.id || el.dataset.key || el.dataset.setting || el.className || el.tagName} "${(el.getAttribute('aria-label') || el.textContent || el.value || '').trim().slice(0, 30)}"`;
      const mark = [el, el.nextElementSibling, el.closest('label'), el.closest('.nxtk-modal-scroll')].find((node) => {
        const cs = node && getComputedStyle(node);
        return cs && cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2 && node.checkVisibility({ opacityProperty: true }) && node.getBoundingClientRect().width > 8;
      });
      if (!mark) return { name };
      const cs = getComputedStyle(mark);
      const box = mark.getBoundingClientRect();
      const off = parseFloat(cs.outlineOffset) + parseFloat(cs.outlineWidth) / 2;
      const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
      return {
        name, color: cs.outlineColor, wraps: mark.getClientRects().length > 1,
        points: [[x, box.top - off], [x, box.bottom + off], [box.left - off, y], [box.right + off, y]],
        view: [window.innerWidth, window.innerHeight]
      };
    }, within);
    if (at === 'around') break;
    if (at !== 'seen' && !at.points) bad.push(`${at.name}: no mark`);
    if (!at.points || at.wraps) continue;
    // Only the piece around the ring: pictures of the whole page took most of this test's time.
    const [left, top] = [Math.max(0, Math.floor(at.points[2][0]) - 3), Math.max(0, Math.floor(at.points[0][1]) - 3)];
    const [right, bottom] = [Math.min(at.view[0], Math.ceil(at.points[3][0]) + 3), Math.min(at.view[1], Math.ceil(at.points[1][1]) + 3)];
    const picture = (await page.screenshot({ clip: { x: left, y: top, width: right - left, height: bottom - top } })).toString('base64');
    const points = at.points.map(([x, y]) => [x - left, y - top]);
    const seen = await page.evaluate(async ({ picture: png, points: spots, color }) => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], { type: 'image/png' }));
      const g = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d', { willReadFrequently: true });
      g.drawImage(bitmap, 0, 0);
      const want = color.match(/[\d.]+/g).map(Number);
      return spots.map(([x, y]) => {
        const { data } = g.getImageData(Math.floor(x) - 1, Math.floor(y) - 1, 3, 3);
        for (let i = 0; i < data.length; i += 4) {
          if (Math.abs(data[i] - want[0]) + Math.abs(data[i + 1] - want[1]) + Math.abs(data[i + 2] - want[2]) < 60) return true;
        }
        return false;
      });
    }, { picture, points, color: at.color });
    if (seen.includes(false)) bad.push(`${at.name}: cut off (top, bottom, left, right: ${seen})`);
  }
  expect(stops, 'Tab reaches the controls').toBeGreaterThan(1);
  return bad;
}

test('popup: every text stands out, and the keyboard shows where it is', async () => {
  const page = await openPage('popup/popup.html', { width: 380, height: 640, init: popupWithQueue });
  await expect(page.locator('.popup-queue-row')).toHaveCount(2);
  expect.soft(await hardToRead(page, '#popupMainView')).toEqual([]);
  expect.soft(await unmarkedStops(page)).toEqual([]);
  await page.locator('#tabHelp').click();
  expect.soft(await hardToRead(page, '#popupMainView')).toEqual([]);
  expect.soft(await unmarkedStops(page)).toEqual([]);
  await page.locator('#reportBug').click();
  await expect(page.locator('#githubReportMenu')).toBeVisible();
  expect.soft(await hardToRead(page, '#githubReportMenu')).toEqual([]);
  await page.keyboard.press('Escape');
  await page.locator('#openSupport').click();
  expect.soft(await hardToRead(page, '#popupSupportView')).toEqual([]);
  expect.soft(await unmarkedStops(page)).toEqual([]);
});

test('welcome page: every text stands out, and the keyboard shows where it is', async () => {
  const page = await openPage('onboarding/welcome.html', { width: 1000, height: 1600 });
  expect.soft(await hardToRead(page, '.wrap')).toEqual([]);
  for (const method of ['browser', 'vortex']) {
    await page.locator(`input[name="method"][value="${method}"]`).check();
    expect.soft(await hardToRead(page, '#setup')).toEqual([]);
    expect.soft(await unmarkedStops(page)).toEqual([]);
  }
  await page.locator('#setupTestVortex').click();
  expect.soft(await hardToRead(page, '.vortex-dialog')).toEqual([]);
});

test('report and debug pages: every text stands out, and the keyboard shows where it is', async () => {
  const at = Date.now();
  const line = (level, text, more) => ({ at, level, page: 'collection', text, ...more });
  await resetStorage(ctx, {
    nxtk_settings: { AutoErrorReports: false, DebugLogs: true },
    nxtk_error_log: [{ at, code: 'queue_item_failed', causeCode: 'timeout', status: 504, run: 'A-7K2F', context: 'Downloading queued file 42 for game 1704 (timeout, all)', technicalMessage: 'page HTTP 504' }],
    nxtk_debug_log: [line('debug', 'one'), line('info', 'two'), line('warn', 'three'), line('error', 'file 42 failed: timeout', { run: 'A-7K2F', stage: 'failed', ms: 1205, dest: 'browser' })]
  });
  const report = await openPage('report-page/report.html', { height: 1500 });
  await expect(report.locator('.rp-error-context')).toBeVisible();
  expect.soft(await hardToRead(report, 'body')).toEqual([]);
  expect.soft(await unmarkedStops(report)).toEqual([]);
  const debug = await openPage('debug-page/debug.html', { height: 1000 });
  await expect(debug.locator('.db-row')).toHaveCount(4);
  expect.soft(await hardToRead(debug, 'body')).toEqual([]);
  expect.soft(await unmarkedStops(debug)).toEqual([]);
  // A chosen level and a paused list have colours of their own.
  await debug.locator('.db-stat-error').click();
  await debug.locator('.db-stat-warn').click();
  await debug.locator('#dbPauseFeed').click();
  expect.soft(await hardToRead(debug, 'body')).toEqual([]);
});

test('collection panel: every text stands out, and the keyboard shows where it is', async () => {
  const page = await collectionPage();
  const deck = page.locator('#nxtk-control-deck');
  await page.locator('#nxtk-settings-fab').focus(); // which shows its label
  expect.soft(await hardToRead(page, '#nxtk-control-deck, #nxtk-settings-fab')).toEqual([]);
  // A run half way: the labels stand on the filled and on the empty part of the bar.
  await deck.evaluate((el) => {
    el.querySelector('#nxtk-progress-area').classList.add('nxtk-active');
    el.querySelector('#nxtk-progress-area').dataset.runState = 'running';
    el.querySelector('#nxtk-progress-fill').style.width = '52%';
    const eta = el.querySelector('#nxtk-eta');
    eta.hidden = false;
    eta.textContent = 'About 12 min left';
    const why = el.querySelector('#nxtk-paused-why');
    if (why) { why.hidden = false; why.textContent = 'Paused: a reason.'; }
  });
  expect.soft(await hardToRead(page, '#nxtk-progress-area')).toEqual([]);
  await deck.locator('#nxtk-dl-all').focus();
  await page.keyboard.press('Shift+Tab');
  expect.soft(await unmarkedStops(page, { max: 8 })).toEqual([]);
  await deck.locator('#nxtk-menu-toggle').click();
  await expect(page.locator('#nxtk-dl-menu')).toHaveClass(/nxtk-open/);
  expect.soft(await hardToRead(page, '#nxtk-dl-menu')).toEqual([]);
});

test('settings: every text stands out, and the keyboard shows where it is', async () => {
  const page = await collectionPage({ width: 1280, height: 900 });
  await page.locator('#nxtk-settings-fab').click();
  const dialog = page.locator('#nxtk-settings-modal');
  await expect(dialog.locator('.nxtk-modal')).toBeVisible();
  for (const name of ['basics', 'downloads', 'collections', 'appearance', 'diagnostics', 'advanced']) {
    await dialog.locator(`[data-settings-tab="${name}"]`).click();
    await dialog.locator(`[data-settings-group="${name}"]`).evaluate((panel) => {
      panel.querySelectorAll('details').forEach((details) => { details.open = true; });
      panel.querySelector('[data-setting-help]')?.click();
    });
    expect.soft(await hardToRead(page, '#nxtk-settings-modal'), name).toEqual([]);
    await dialog.locator(`[data-settings-tab="${name}"]`).focus();
    // Once around the whole dialog, then only through what each group adds.
    expect.soft(await unmarkedStops(page, name === 'basics' ? {} : { within: `[data-settings-group="${name}"]` }), name).toEqual([]);
  }
});

test('dialogs of the collection panel: every text stands out, and the keyboard shows where it is', async () => {
  const page = await collectionPage({ width: 1280, height: 900 });
  const fromMenu = async (item) => {
    await page.locator('#nxtk-menu-toggle').click();
    await page.locator(item).click();
  };
  await fromMenu('#nxtk-select-mods');
  const picker = page.locator('#nxtk-select-modal');
  await expect(picker.locator('.nxtk-mod-item').first()).toBeVisible();
  await expect(picker.locator('#nxtk-sel-count'), 'no empty badge while nothing is chosen').toBeHidden();
  await picker.locator('.nxtk-mod-item').nth(1).click();
  expect.soft(await hardToRead(page, '#nxtk-select-modal')).toEqual([]);
  expect.soft(await unmarkedStops(page)).toEqual([]);
  await picker.locator('#nxtk-sel-opts-toggle').click();
  expect.soft(await hardToRead(page, '#nxtk-sel-opts-menu')).toEqual([]);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  for (const [item, dialog] of [['#nxtk-history-view', '#nxtk-history-view-modal'], ['#nxtk-update-collection', '#nxtk-update-modal']]) {
    await fromMenu(item);
    await expect(page.locator(`${dialog} .nxtk-modal-title`)).toBeVisible();
    await expect(page.locator(`${dialog} .nxtk-spinner:not(.nxtk-hidden)`)).toHaveCount(0);
    expect.soft(await hardToRead(page, dialog), dialog).toEqual([]);
    expect.soft(await unmarkedStops(page), dialog).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.locator(dialog)).toHaveCount(0);
  }
});

// What still moves in the extension's own UI. Fading in place is no movement, and a one-off change in a hundredth of a
// millisecond is none either; the same change over and over is a flicker.
const moving = (page, scope) => page.evaluate((selector) => {
  const found = new Set();
  for (const root of document.querySelectorAll(selector)) {
    for (const el of [root, ...root.querySelectorAll('*')]) {
      for (const part of [null, '::before', '::after']) {
        const cs = getComputedStyle(el, part);
        if (part && cs.content === 'none') continue;
        const name = `${el.id || el.getAttribute('class') || el.tagName}${part || ''}`;
        const long = (times) => times.split(', ').some((time) => parseFloat(time) > 0.02);
        if (!['none', 'nxtk-pulse'].includes(cs.animationName) && (long(cs.animationDuration) || cs.animationIterationCount === 'infinite')) found.add(`${name}: ${cs.animationName} ${cs.animationDuration} ${cs.animationIterationCount}`);
        if (cs.transitionProperty !== 'none' && long(cs.transitionDuration)) found.add(`${name}: ${cs.transitionProperty} ${cs.transitionDuration}`);
      }
    }
  }
  return [...found];
}, scope);

test('reduced motion: nothing moves, and nothing is sped up instead', async () => {
  const popup = await openPage('popup/popup.html', { width: 380, height: 640 });
  expect.soft(await moving(popup, 'body')).toEqual([]);
  const welcome = await openPage('onboarding/welcome.html');
  await welcome.locator('#setupTestVortex').click();
  expect.soft(await moving(welcome, 'body')).toEqual([]);
  const page = await collectionPage();
  await page.locator('#nxtk-progress-area').evaluate((el) => { el.classList.add('nxtk-active'); el.dataset.runState = 'running'; });
  await page.locator('#nxtk-menu-toggle').click();
  expect.soft(await moving(page, '#nxtk-control-deck, #nxtk-dl-menu, #nxtk-settings-fab')).toEqual([]);
  await page.keyboard.press('Escape');
  await page.locator('#nxtk-settings-fab').click();
  await expect(page.locator('#nxtk-settings-modal')).toBeVisible();
  expect.soft(await moving(page, '#nxtk-settings-modal')).toEqual([]);
});

test('forced colours: on and off, chosen and not chosen still look different', async () => {
  // The same control before and after a click, with the pointer elsewhere: how many pixels are clearly another colour.
  const looksDifferent = async (page, control, target = control) => {
    const look = async () => {
      await page.mouse.move(1, 1);
      await page.evaluate(() => document.activeElement?.blur());
      await settle(page);
      return (await control.screenshot()).toString('base64');
    };
    const before = await look();
    await target.click();
    const changed = await page.evaluate(async (pictures) => {
      const [one, two] = await Promise.all(pictures.map(async (png) => {
        const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], { type: 'image/png' }));
        const g = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
        g.drawImage(bitmap, 0, 0);
        return g.getImageData(0, 0, bitmap.width, bitmap.height).data;
      }));
      let count = 0;
      for (let i = 0; i < one.length; i += 4) count += [0, 1, 2].some((at) => Math.abs(one[i + at] - two[i + at]) > 60);
      return count;
    }, [before, await look()]);
    expect.soft(changed, `${control} shows its state`).toBeGreaterThan(30);
  };
  const popup = await openPage('popup/popup.html', { width: 380, height: 640 });
  await popup.emulateMedia({ forcedColors: 'active' });
  await looksDifferent(popup, popup.locator('.nxtk-toggle').first());
  await looksDifferent(popup, popup.locator('#tabHelp'));
  const welcome = await openPage('onboarding/welcome.html');
  await welcome.emulateMedia({ forcedColors: 'active' });
  await looksDifferent(welcome, welcome.locator('.setup-check'));
  await looksDifferent(welcome, welcome.locator('.setup-choice').nth(1));
  const page = await collectionPage({ width: 1280, height: 900 });
  await page.emulateMedia({ forcedColors: 'active' });
  await looksDifferent(page, page.locator('.nxtk-radio-label').nth(1));
  await page.locator('#nxtk-menu-toggle').click();
  await page.locator('#nxtk-select-mods').click();
  await looksDifferent(page, page.locator('.nxtk-mod-item').nth(1), page.locator('.nxtk-mod-item').nth(1).locator('.nxtk-ml-size'));
  await page.keyboard.press('Escape');
  await page.locator('#nxtk-settings-fab').click();
  await looksDifferent(page, page.locator('#nxtk-settings-modal .nxtk-toggle').first());
  await looksDifferent(page, page.locator('#nxtk-settings-modal .nxtk-preset').nth(1));
  await looksDifferent(page, page.locator('[data-settings-tab="downloads"]'));
});

// A title can hold a file's name. The close button used to wrap under it, to the left.
test('dialogs: the close button stays at the top right, beside a title of any length', async () => {
  for (const width of [320, 360, 560, 1280]) {
    const page = await collectionPage({ width, height: 800 });
    for (const [buttons, dialog] of [
      [['#nxtk-menu-toggle', '#nxtk-history-view'], '#nxtk-history-view-modal'],
      [['#nxtk-menu-toggle', '#nxtk-select-mods'], '#nxtk-select-modal'],
      [['#nxtk-menu-toggle', '#nxtk-update-collection'], '#nxtk-update-modal'],
      [['#nxtk-settings-fab', '#nxtk-settings-modal [data-reset]'], '#nxtk-confirm-modal']
    ]) {
      for (const button of buttons) await page.locator(button).click();
      const title = page.locator(`${dialog} .nxtk-modal-title`);
      await expect(title).toBeVisible();
      await title.evaluate((el) => { el.textContent = 'Particle_Patch_for_ENB_with_a_really_long_file_name_that_never_ends-1.4.12-2026.7z did not finish'; });
      await settle(page);
      const at = await page.locator(dialog).evaluate((el) => {
        const box = (selector) => { const { left, right, top } = el.querySelector(selector).getBoundingClientRect(); return { left, right, top }; };
        return { title: box('.nxtk-modal-title'), close: box('.nxtk-modal-close'), modal: box('.nxtk-modal'), over: el.querySelector('.nxtk-modal').scrollWidth - el.querySelector('.nxtk-modal').clientWidth };
      });
      const where = `${dialog} at ${width}px`;
      expect.soft(at.close.top, `${where}: beside the first line of the title`).toBeLessThanOrEqual(at.title.top + 6);
      expect.soft(at.close.left, `${where}: right of the title`).toBeGreaterThanOrEqual(at.title.right - 1);
      expect.soft(at.modal.right - at.close.right, `${where}: at the right edge`).toBeLessThan(34);
      expect.soft(at.title.right - at.title.left, `${where}: the title keeps room to read`).toBeGreaterThan(110);
      expect.soft(at.over, `${where}: nothing sticks out`).toBeLessThanOrEqual(0);
      await page.keyboard.press('Escape');
      await expect(page.locator(dialog)).toHaveCount(0);
    }
    await page.close();
  }
});
