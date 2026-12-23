import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium, webkit, expect } from '@playwright/test';
import { startPreviewServer } from '../helpers/preview-server.mjs';

const engineName = process.env.NXTK_DIAGNOSTICS_BROWSER ?? 'chromium';
assert.ok(['chromium', 'webkit'].includes(engineName), 'Choose a supported diagnostics browser');
const screenshots = new URL(`../../.wrangler/browser-qa/${engineName}/`, import.meta.url);
const PAGES = { home: '2 ανοιχτά προβλήματα', problems: 'Προβλήματα', store: 'Store', settings: 'Ρυθμίσεις' };
let browser;
before(async () => { browser = await ({ chromium, webkit })[engineName].launch({ headless: true }); await mkdir(screenshots, { recursive: true }); });
after(async () => { await browser?.close(); });

/** Its own server and database for every test, so one that solves a problem does not change another. */
async function session(t, width = 390, { init } = {}) {
  const preview = await startPreviewServer({ showcase: true }); t.after(() => preview.close());
  // Headless WebKit exposes PushManager.getSubscription, but its native implementation freezes the page on CI.
  // Push has its own tests; here only the pages matter.
  const context = await browser.newContext({ viewport: { width, height: 844 }, deviceScaleFactor: 1, isMobile: width < 600, hasTouch: width < 600, locale: 'el-GR', timezoneId: 'Europe/Athens', reducedMotion: 'reduce', ...(engineName === 'webkit' ? { serviceWorkers: 'block' } : {}) });
  t.after(() => context.close());
  await context.addInitScript(() => { window.violations = []; document.addEventListener('securitypolicyviolation', (event) => { window.violations.push(`${event.effectiveDirective} ${event.blockedURI}`); }); });
  if (init) await context.addInitScript(init);
  const page = await context.newPage(); page.setDefaultTimeout(15_000);
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  const external = []; page.on('request', (request) => { if (!request.url().startsWith(preview.origin)) external.push(request.url()); });
  t.after(() => { assert.deepEqual(errors, []); assert.deepEqual(external, [], 'nothing is loaded from anywhere else'); });
  const open = async (path = '/') => { await page.goto(preview.origin + path); await expect(page.locator('#view .loading')).toHaveCount(0); };
  const show = async (name) => { await page.locator(`[data-view="${name}"]`).click(); await expect(page.locator('#view h1')).toHaveText(PAGES[name]); await expect(page.locator('#view .loading')).toHaveCount(0); };
  const picture = (name) => page.screenshot({ path: fileURLToPath(new URL(`${name}-${width}.png`, screenshots)) });
  return { page, preview, open, show, picture, sheet: page.locator('#sheet') };
}
async function fits(page, scope, touch) {
  const found = await page.locator(scope).evaluate((root, checkTouch) => {
    const seen = [...root.querySelectorAll('button, a, input, select, textarea, summary')].filter((item) => { const box = item.getBoundingClientRect(); return box.width > 0 && box.height > 0; });
    const problems = seen.flatMap((item) => {
      const box = (item.matches('[type="checkbox"]') ? item.closest('label') : item).getBoundingClientRect(); const name = item.getAttribute('aria-label') || item.name || item.textContent.trim().slice(0, 40);
      // The row of chips scrolls sideways by design.
      const outside = !item.closest('.chips') && (box.left < -1 || box.right > innerWidth + 1);
      return [outside ? `${name}: outside` : '', checkTouch && (box.width < 43.5 || box.height < 43.5) ? `${name}: ${Math.round(box.width)}×${Math.round(box.height)}` : '',
        item.matches('input:not([type="checkbox"]), select, textarea') && Number.parseFloat(getComputedStyle(item).fontSize) < 16 ? `${name}: small text makes iOS zoom` : ''].filter(Boolean);
    });
    // Text that is cut off without an ellipsis, anywhere on the page.
    const cut = [...root.querySelectorAll('strong, span, h1, h2, h3, p, dd, dt')].filter((item) => item.getClientRects().length && !item.closest('.sr-only, .code-block, .chart-plot, .chips') && item.getBoundingClientRect().right > innerWidth + 1).map((item) => item.textContent.slice(0, 40));
    return { problems, cut, page: document.documentElement.scrollWidth - innerWidth, own: root.scrollWidth - root.clientWidth, violations: window.violations };
  }, touch);
  assert.deepEqual({ ...found, page: Math.max(0, found.page), own: Math.max(0, found.own) }, { problems: [], cut: [], page: 0, own: 0, violations: [] }, scope);
}

for (const width of [320, 390, 430, 1280]) {
  test(`every page and sheet fits ${width}px, with room for a finger and nothing under the bar`, { timeout: 90_000 }, async (t) => {
    const { page, preview, open, show, picture, sheet } = await session(t, width); const touch = width < 600;
    await open(); await fits(page, '.nav', touch);
    for (const name of Object.keys(PAGES)) {
      await show(name); await expect(page.locator(`[data-view="${name}"]`)).toHaveAttribute('aria-current', 'page');
      if (name === 'problems') await page.getByRole('button', { name: 'Φίλτρα' }).click();
      for (const summary of await page.locator('#view summary').all()) await summary.click();
      await fits(page, '#main-content', touch); await picture(name);
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      const [last, bar] = await page.evaluate(() => [document.querySelector('#view').getBoundingClientRect().bottom, document.querySelector('.nav').getBoundingClientRect().top]);
      assert.ok(last <= bar + 1, `${name}: the end of the page is above the bar (${last} ≤ ${bar})`);
    }
    for (const address of [`issue=${preview.ids.noLink}`, `issue=${preview.ids.solved}`, 'github=62', 'open=notifications', 'open=devices', 'open=muted', 'open=connection']) {
      await open(`/?${address}`); await expect(sheet).toBeVisible(); await expect(sheet.locator('.loading')).toHaveCount(0);
      const folds = sheet.locator('summary'); for (let index = 0; index < await folds.count(); index++) { await folds.nth(index).click(); await expect(sheet.locator('.loading')).toHaveCount(0); }
      await fits(page, '#sheet', touch); await picture(address.replace(/\W+/g, '-'));
    }
  });
}

test('a problem opens and closes with the keyboard and leaves the reader where they were', async (t) => {
  const { page, preview, open, sheet } = await session(t); await open();
  const row = page.locator(`[data-key="issue-${preview.ids.noLink}"]`); await page.evaluate(() => scrollTo(0, 60)); await row.focus();
  const before = await page.evaluate(() => scrollY); assert.ok(before > 0);
  await page.keyboard.press('Enter'); await expect(sheet.locator('h3').first()).toHaveText('Το Nexus δεν έδωσε link για Vortex'); assert.equal(new URL(page.url()).search, `?issue=${preview.ids.noLink}`);
  for (let press = 0; press < 12; press++) { await page.keyboard.press('Tab'); assert.ok(await page.evaluate(() => document.activeElement === document.body || document.querySelector('#sheet').contains(document.activeElement)), 'focus stays in the sheet'); }
  await page.keyboard.press('Escape'); await expect(sheet).toBeHidden(); await expect(row).toBeFocused();
  assert.equal(await page.evaluate(() => scrollY), before); assert.equal(new URL(page.url()).search, '');
  await row.click(); await expect(sheet).toBeVisible(); await page.goBack(); await expect(sheet).toBeHidden();
});

test('solving a problem in the app is stored, moves it, and one that changed meanwhile is not overwritten', async (t) => {
  const { page, preview, open, sheet } = await session(t, 390, { init: () => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { async writeText(text) { window.copied = text; } } }) });
  const stored = (id) => ({ ...preview.db.sqlite.prepare('SELECT status,fixed_in_version,muted FROM issues WHERE id=?').get(id) });
  await open(); await page.locator('[data-view="problems"]').click(); await page.locator(`[data-key="issue-${preview.ids.noLink}"]`).click();
  await sheet.getByRole('button', { name: 'Αντιγραφή για Claude' }).click(); await expect(page.locator('#toast')).toContainText('Αντιγράφηκε'); assert.match(await page.evaluate(() => window.copied), /no_nmm_link/);
  await sheet.getByRole('button', { name: 'Λύθηκε' }).click(); await expect(sheet.locator('[name="version"]')).toHaveValue('4.1.8'); await sheet.getByRole('button', { name: 'Αποθήκευση' }).click();
  await expect(sheet.locator('.pills')).toContainText('Λύθηκε στην 4.1.8'); assert.deepEqual(stored(preview.ids.noLink), { status: 'fixed', fixed_in_version: '4.1.8', muted: 0 });
  await page.getByRole('button', { name: 'Κλείσιμο' }).click(); await expect(page.locator(`[data-key="issue-${preview.ids.noLink}"]`)).toHaveCount(0); await expect(page.locator('.chip').first()).toHaveText('Του extension1');
  await page.locator(`[data-key="issue-${preview.ids.empty}"]`).click(); await expect(sheet.getByLabel('Σίγαση')).toBeVisible();
  preview.db.sqlite.prepare("UPDATE issues SET status='regressed',fixed_in_version='4.1.6',updated_at=updated_at+1 WHERE id=?").run(preview.ids.empty);
  await sheet.getByLabel('Σίγαση').click(); await expect(page.locator('#toast')).toContainText('Άλλαξε στο μεταξύ'); await expect(sheet.locator('.pills')).toContainText('Ξαναβγήκε'); assert.equal(stored(preview.ids.empty).muted, 0);
  await sheet.getByLabel('Σίγαση').click(); await expect(sheet.locator('.pills')).toContainText('Σε σίγαση'); assert.equal(stored(preview.ids.empty).muted, 1);
});

test('what people sent is shown as text only', async (t) => {
  const { page, preview, open, sheet } = await session(t); await open(`/?issue=${preview.ids.antivirus}`);
  await sheet.locator('[data-key="technical"] > summary').click(); await expect(sheet.locator('.code-block').first()).toContainText('<img src=x onerror=');
  assert.equal(await page.evaluate(() => window.__diagnosticsXss), undefined);
});

test('a session that ended clears the pages; signing in again brings them back', async (t) => {
  const { page, preview, open, show, sheet } = await session(t); await open(`/?issue=${preview.ids.noLink}`); await expect(sheet.locator('.figures')).toContainText('14 φορές');
  preview.setAccessRedirect(true); await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect(page.getByRole('link', { name: 'Σύνδεση' })).toBeVisible(); await expect(page.locator('#view')).toBeEmpty(); await expect(page.locator('#sheet-body')).toBeEmpty(); await expect(sheet).toBeHidden();
  assert.equal(await page.locator('[data-view="problems"]').isDisabled(), true);
  preview.setAccessRedirect(false); await page.getByRole('button', { name: 'Έλεγχος' }).click();
  await expect(sheet.locator('.figures')).toContainText('14 φορές'); await expect(page.locator('#app-message')).toBeHidden();
  await page.keyboard.press('Escape'); await show('problems');
});

test('coming back to the app refreshes what is shown', async (t) => {
  const { page, preview, open } = await session(t); await open(); await expect(page.locator('[data-key="problems"]')).toContainText('2');
  preview.db.sqlite.prepare("UPDATE issues SET status='ignored' WHERE id=?").run(preview.ids.empty);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))); await expect(page.locator('h1')).toHaveText('1 ανοιχτό πρόβλημα');
});

test('the skip link appears only when the keyboard reaches it', async (t) => {
  const { page, open } = await session(t); await open(); const link = page.locator('.skip-link');
  assert.ok((await link.boundingBox()).y < -40); await link.focus(); assert.ok((await link.boundingBox()).y >= 0);
});

test('the note about no internet does not cover the title', async (t) => {
  const { page, open } = await session(t); await open(); await page.context().setOffline(true);
  const note = page.locator('#connection-status'); await expect(note).toContainText('Χωρίς ίντερνετ');
  const box = await note.boundingBox(); assert.ok(box.y >= 0 && box.y + box.height <= (await page.locator('#view h1').boundingBox()).y);
});
