// What the content scripts do on Nexus's own pages: which clicks are theirs, and what is left of the page's own
// buttons, boxes and windows afterwards. The real scripts run in jsdom (helpers/nexus-page.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openCollection, vortexPage, openPage, until, wait, fixture, generatorAnswer, MOD_PAGE } from './helpers/nexus-page.mjs';

const uid = (game, file) => game * 2 ** 32 + file;

// A file's page with Nexus's download card on it, as its web component draws it: everything in a shadow root.
const CARD_FILE = `${MOD_PAGE}?tab=files&file_id=900001`;
const FREE_CARDS = '<div id="upsell-cards"><div><p>Slow download. Wait more.</p><button type="button">Slow download</button></div></div>';
async function openCard(inside, { name = 'HeavyRain Greek V1.0.1', large = false, settings = {}, ...page } = {}) {
  const opened = openPage({ url: CARD_FILE, settings, ...page });
  opened.d.querySelector('mod-file-download').remove();
  opened.d.querySelector('.download-card').remove();
  // Nexus asks "standard or resumable" only where the browser can write to a file it picks.
  if (large) opened.w.showSaveFilePicker = () => Promise.reject(new Error('not in tests'));
  const host = opened.d.createElement('mod-file-download');
  const attributes = { 'file-id': '900001', filename: name, filesize: large ? '1.5GB' : '12MB', 'filesize-bytes': String(large ? 1.5 * 1024 ** 3 : 12e6),
    'is-managed-download-enabled': 'true', 'is-nmm-download': 'false', 'user-is-logged-in': 'true', 'timeout-seconds': '5' };
  for (const [key, value] of Object.entries(attributes)) host.setAttribute(key, value);
  host.attachShadow({ mode: 'open' }).innerHTML = `<div id="download-section"><div class="file-row"><span>${name}</span><span> (${attributes.filesize})</span></div>${inside}</div>`;
  opened.d.getElementById('section').append(host);
  await opened.w.NexusExt.NNW.init();
  await wait(60);
  return Object.assign(opened, { host, shadow: host.shadowRoot, section: host.shadowRoot.getElementById('download-section') });
}

// --- A click is taken only for a file of this mod ------------------------------------------------------------
// A link in a description to another game's file was asked for under this page's game number, so Nexus sent the
// file of this game that has the same number. A link to another site with a file_id in it never opened.
{
  const page = openPage({ url: `${MOD_PAGE}?tab=description` });
  await page.w.NexusExt.NNW.init();
  const cases = [
    ['a file of this mod', `${MOD_PAGE}?tab=files&file_id=101`, true],
    ['the same page written another way', 'https://www.nexusmods.com/SkyrimSpecialEdition/mods/12604/?tab=files&file_id=102', true],
    ['the same page under /games', '/games/skyrimspecialedition/mods/12604?tab=files&file_id=106', true],
    ['a file of this mod, for Vortex', '?tab=files&file_id=103&nmm=1', true],
    ['Nexus\'s requirements window for a file', '/Core/Libs/Common/Widgets/ModRequirementsPopUp?id=104&game_id=1704', true],
    ['Nexus\'s download route', `/api/files/${uid(1704, 105)}/download`, true],
    ['the download route with no game in it', '/api/files/107/download', true],
    ['another mod of the same game', '/skyrimspecialedition/mods/2347?tab=files&file_id=201', false],
    ['another game', '/fallout4/mods/318?tab=files&file_id=138909', false],
    ['another game\'s mod with this mod\'s number', '/fallout4/mods/12604?tab=files&file_id=202', false],
    ['another site', 'https://www.example.org/download.php?file_id=4711', false],
    ['a copy of this page on another site', `https://web.archive.org/web/2020/${MOD_PAGE}?tab=files&file_id=203`, false],
    ['another Nexus window, which names the mod', '/Core/Libs/Common/Widgets/AnotherPopUp?id=12604&game_id=1704', false],
    ['the requirements window of another game\'s file', '/Core/Libs/Common/Widgets/ModRequirementsPopUp?id=204&game_id=1151', false],
    ['the download route of another game\'s file', `/api/files/${uid(1151, 205)}/download`, false],
    ['the short download route of another game\'s file', '/api/files/206/download?game=1151', false]
  ];
  const press = async (on, what, href, taken, parent) => {
    const link = on.add(`<a href="${href.replace(/&/g, '&amp;')}">Get the file</a>`, parent);
    let reachedNexus = 0;
    link.addEventListener('click', () => { reachedNexus += 1; });
    const before = on.requests.length;
    const event = on.click(link);
    await wait(15);
    assert.equal(event.defaultPrevented, taken, `${what}: ${taken ? 'the extension takes the click' : 'the browser opens the link'}`);
    assert.equal(reachedNexus, taken ? 0 : 1, `${what}: ${taken ? 'one owner' : 'the page\'s own handlers run'}`);
    assert.equal(on.requests.length - before, taken ? 1 : 0, `${what}: ${taken ? 'one' : 'no'} request`);
  };
  for (const [what, href, taken] of cases) await press(page, what, href, taken);
  page.close();

  // Nexus's link by the short id of a file (ModFile.sqid), on the file's own page and inside its download card since
  // September 2026. Its address has not been seen: none that names no file_id starts a download.
  const card = await openCard(FREE_CARDS);
  for (const address of ['/FKtYKraZp', '/files/FKtYKraZp', '/skyrimspecialedition/mods/12604/files/FKtYKraZp', `${MOD_PAGE}?tab=files&sqid=FKtYKraZp`]) {
    await press(card, `a link by a file's short id, ${address}`, address, false, card.section);
  }
  assert.deepEqual([card.commands, card.shown], [[], []], 'nothing is started, and nothing said');
  card.close();
}

// Which file a requirements window is for comes from the click that opened it, and only from a click on a file.
{
  const page = openPage({ url: `${MOD_PAGE}?tab=description` });
  await page.w.NexusExt.NNW.init();
  page.click(page.add('<a href="https://www.example.org/view?id=998">A video</a>'));
  const modal = page.add('<download-modal></download-modal>');
  modal.attachShadow({ mode: 'open' }).innerHTML = '<button>Download mod file</button>';
  const button = modal.shadowRoot.querySelector('button');
  assert.equal(page.click(button).defaultPrevented, false, 'the window is for no known file: left to Nexus');
  await wait(15);
  assert.equal(page.requests.length, 0, 'and the number in another site\'s link is never asked for');
  page.close();
}

// The window lists the mods a file needs, each with its own link. One called "Vortex Download Helper" was taken
// for the window's download button.
{
  const page = openPage({ url: `${MOD_PAGE}?tab=files` });
  await page.w.NexusExt.NNW.init();
  const modal = page.add('<mod-download-modal file="{&quot;id&quot;:301}"></mod-download-modal>');
  modal.attachShadow({ mode: 'open' }).innerHTML = `
    <a id="needed" href="/skyrimspecialedition/mods/2347">Vortex Download Helper</a>
    <a id="outside" href="https://www.example.org/">Download SKSE</a>
    <a id="hash" href="#">Manual download</a>
    <a id="own" href="/api/files/${uid(1704, 301)}/download?nmm=1">Mod manager download</a>`;
  for (const id of ['needed', 'outside']) {
    assert.equal(page.click(modal.shadowRoot.getElementById(id)).defaultPrevented, false, `${id}: a required mod's link opens`);
  }
  await wait(15);
  assert.equal(page.requests.length, 0, 'and downloads nothing');
  // A click for a new tab or window is the browser's there as well.
  for (const key of ['ctrlKey', 'metaKey', 'shiftKey', 'altKey']) {
    assert.equal(page.click(modal.shadowRoot.getElementById('own'), { [key]: true }).defaultPrevented, false, `${key}: left to the browser`);
  }
  await wait(15);
  assert.equal(page.requests.length, 0);
  for (const id of ['hash', 'own']) {
    const before = page.requests.length;
    assert.equal(page.click(modal.shadowRoot.getElementById(id)).defaultPrevented, true, `${id}: the window's own button is taken`);
    await wait(15);
    assert.equal(page.requests.length, before + 1, `${id}: one request`);
  }
  page.close();
}

// The requirements tab is skipped for this mod only, and only by a plain click: Ctrl opens a new tab.
{
  const page = openPage({ url: `${MOD_PAGE}?tab=description` });
  const listeners = [];
  const add = page.d.addEventListener.bind(page.d);
  page.d.addEventListener = (type, listener, options) => { if (type === 'click') listeners.push(listener); return add(type, listener, options); };
  await page.w.NexusExt.NNW.init();
  assert.equal(listeners.length, 1, 'the requirements tab has one listener');
  const taken = (href, init = {}) => {
    let stopped = false;
    const link = page.add(`<a href="${href}">Requirements</a>`);
    listeners[0]({ isTrusted: true, defaultPrevented: false, button: 0, composedPath: () => [link], target: link,
      preventDefault: () => { stopped = true; }, stopImmediatePropagation() {}, ...init });
    return stopped;
  };
  assert.equal(taken(`${MOD_PAGE}?tab=requirements`), true, 'this mod\'s requirements tab is skipped');
  assert.equal(taken('/skyrimspecialedition/mods/2347?tab=requirements'), false, 'another mod\'s is the browser\'s');
  assert.equal(taken(`${MOD_PAGE}?tab=requirements`, { ctrlKey: true }), false, 'and so is a click for a new tab');
  page.close();
}

// --- A clicked download goes on while the person looks at another tab of the mod --------------------------------
// The lookup was dropped without a word when the address changed, as an automatic start's should be.
{
  const slow = (url) => new Promise((resolve) => setTimeout(() => resolve(generatorAnswer(url)), 80));
  const started = async (settings, begin, ...next) => {
    const page = openPage({ url: `${MOD_PAGE}?tab=files`, settings, answer: slow });
    await page.w.NexusExt.NNW.init();
    await begin(page);
    await until(() => page.requests.length === 1, 'the link is asked for');
    for (const address of next) await page.go(address);
    await wait(250);
    const count = page.sent('DOWNLOAD_START').length;
    assert.equal(page.requests.length, 1, 'nothing is asked for twice');
    page.close();
    return count;
  };
  const description = `${MOD_PAGE}?tab=description`;
  const otherMod = 'https://www.nexusmods.com/skyrimspecialedition/mods/2347';
  const click = (page) => page.click(page.add(`<a href="${MOD_PAGE}?tab=files&amp;file_id=101">Manual download</a>`));
  assert.equal(await started({}, click, description), 1, 'the file clicked is downloaded, once');
  assert.equal(await started({}, click, otherMod), 0, 'not when the mod itself was left');
  assert.equal(await started({}, click, otherMod, `${MOD_PAGE}?tab=files`), 0, 'nor when the person came back to it');

  const filePage = `${MOD_PAGE}?tab=files&file_id=101`;
  const automatic = [{ AutoStartDownload: true, NDC_downloadMethod: 1 }, (page) => page.go(filePage)];
  assert.equal(await started(...automatic), 1, 'an automatic start downloads its file');
  assert.equal(await started(...automatic, description), 0, 'and is only for the page it began on');
  assert.equal(await started(...automatic, description, filePage), 0, 'also when that page is opened again meanwhile');
}

// --- A Cloudflare check is known by Cloudflare's own marks, whatever the language ------------------------------
// Its page follows the browser's language and only English titles were known. On a German one an automatic start
// asked Nexus once more and put an error in front of the check. A mod called "Just a moment" was taken for one.
{
  const filePage = `${MOD_PAGE}?tab=files&file_id=734848`;
  const open = async (html, url = filePage) => {
    const page = openPage({ html, url, settings: { AutoStartDownload: true, NDC_downloadMethod: 1 }, answer: generatorAnswer });
    await page.w.NexusExt.NNW.init();
    await wait(400);
    const result = [page.requests.length, page.sent('DOWNLOAD_START').length, page.shown.length,
      page.w.NexusExt.PageCheck.runChecks({ isCollectionRoute: () => false }).skipped || ''];
    page.close();
    return result;
  };
  const german = fixture('cloudflare-check-german.html');
  const waits = [0, 0, 0, 'Cloudflare check on screen'];
  assert.deepEqual(await open(german), waits, 'a German check: nothing is asked, started or shown over it');
  assert.deepEqual(await open(german.replace(/<script src[^>]*><\/script>/, '')), waits, 'known by its settings before its script has loaded');
  assert.deepEqual(await open('<!doctype html><title>Just a moment...</title><body></body>'), waits, 'and an English one by its whole title');

  const file = fixture('file-page-signed-in.html');
  const downloads = [1, 1, 0, ''];
  assert.deepEqual(await open(file), downloads, 'an ordinary file page starts its download');
  for (const title of ['Just a moment... at Skyrim Special Edition Nexus - Mods and Community', 'Security verification - Attention required at Skyrim Nexus']) {
    assert.deepEqual(await open(file.replace(/<title>[^<]*/, `<title>${title}`)), downloads, `a mod called "${title.slice(0, 21)}" as well`);
  }
  assert.deepEqual(await open(file.replace('</body>', '<script src="/cdn-cgi/challenge-platform/h/g/scripts/jsd/main.js"></script></body>')), downloads,
    'and a page with the bot check Cloudflare adds to ordinary pages');
  assert.deepEqual(await open(file, `${filePage}&__cf_chl_tk=x`), downloads, 'and one opened after a check');
}

// --- A Nexus button keeps what Nexus put in it -----------------------------------------------------------------
// A button that is only an icon had the icon replaced by our text, and after a browser download the label was
// never given back.
{
  const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v16H4z"></path></svg>';
  const row = (own) => `<div class="flex row">
    <button type="button" class="track">${ICON}</button>${own}<a class="btn" href="/skyrimspecialedition/mods/2347">${ICON} Endorse</a></div>`;
  const button = (classes, inside, attributes = '') => row(`<a class="${classes}" ${attributes} href="${MOD_PAGE}?tab=files&amp;file_id=101">${inside}</a>`);
  const press = async (markup, { settings = {}, answer = generatorAnswer, meanwhile = null } = {}) => {
    const page = openPage({ speed: 10, settings, answer });
    await page.w.NexusExt.NNW.init();
    const line = page.add(markup);
    const own = line.children[1];
    const [before, icon] = [line.outerHTML, own.querySelector('svg')];
    page.click(own);
    await until(() => page.sent('DOWNLOAD_START').length || page.shown.length, 'the click ends in a download or a message');
    meanwhile?.(own);
    await wait(20);
    const during = { text: own.textContent.trim(), spoken: own.getAttribute('aria-label'), icon: own.querySelector('svg') === icon, classes: own.className };
    await until(() => line.outerHTML === before, `the row is as Nexus left it a moment later:\n${before}\nand not:\n${line.outerHTML}`, 3000);
    page.close();
    return during;
  };
  assert.deepEqual(await press(button('btn inline-flex z-10', ICON, 'aria-label="Manual download"')),
    { text: '', spoken: 'Downloading!', icon: true, classes: 'btn inline-flex z-10' }, 'an icon stays an icon');
  assert.deepEqual(await press(button('z-10 inline-flex btn extra', ICON, 'title="Manual download" style="margin: 0px;"')),
    { text: '', spoken: 'Downloading!', icon: true, classes: 'z-10 inline-flex btn extra' }, 'with other classes, in another order');
  const labelled = button('btn', `<span class="icon">${ICON}</span><span>Manual download</span>`);
  assert.deepEqual(await press(labelled), { text: 'Downloading!', spoken: 'Downloading!', icon: true, classes: 'btn' }, 'a label says what goes on');
  // Nexus draws the button once more while it says so.
  const again = (own) => { own.innerHTML = String(own.innerHTML).replace('Downloading!', 'Manual download'); };
  assert.deepEqual(await press(labelled, { meanwhile: again }), { text: 'Downloading!', spoken: 'Downloading!', icon: false, classes: 'btn' });
  // What Nexus writes there meanwhile is what it gets back: its countdown, here.
  {
    const page = openPage({ speed: 10, answer: generatorAnswer });
    await page.w.NexusExt.NNW.init();
    const own = page.add(labelled).children[1];
    page.click(own);
    await until(() => own.textContent.trim() === 'Downloading!', 'the label says what goes on');
    own.lastElementChild.firstChild.nodeValue = 'Manual download (4)';
    await wait(20);
    assert.equal(own.textContent.trim(), 'Downloading!');
    await until(() => own.textContent.trim() === 'Manual download (4)', `not "${own.textContent.trim()}"`, 3000);
    page.close();
  }
  const lost = await press(labelled, { answer: () => ({ status: 404 }) });
  assert.equal(lost.icon, true);
  assert.notEqual(lost.text, 'Manual download', 'a failure is named on the button too');
  const lostIcon = await press(button('btn', ICON), { answer: () => ({ status: 404 }) });
  assert.deepEqual([lostIcon.text, lostIcon.icon], ['', true], 'and never in place of an icon');
}

// --- What a file is called says nothing about its download -----------------------------------------------------
// The state of Nexus's panel was read from every line of the card, the file's own name with them: a large file
// called "Preparing for Winter" showed a download that never ran, and was not started by itself.
for (const name of ['Preparing for Winter', 'Reconnecting Whiterun', 'Download complete pack', 'Whiterun - Download Paused fix']) {
  const page = await openCard(FREE_CARDS, { name, large: true });
  assert.equal(page.shadow.querySelector('.nxtk-rd'), null, `"${name}": no download is shown before one runs`);
  page.section.insertAdjacentHTML('beforeend', '<div class="space-y-6"><div class="rounded"><p>Downloading: <strong>8%</strong></p></div></div>');
  await until(() => page.shadow.querySelector('.nxtk-rd')?.dataset.state === 'downloading', `"${name}": the real one is`);
  page.close();
}

// --- Only the boxes the extension knows are dressed -------------------------------------------------------------
// The panel of a download under way and the sign-in box were styled by rules on Nexus's utility classes, which
// also caught its other boxes: requirements, permissions, a notice. Each got the extension's look and name.
{
  // Boxes of Nexus's own, with the classes and parts those rules looked for.
  const OTHERS = `<div class="tabcontent"><div class="space-y-6">
      <div class="rounded bg-surface-low p-6"><p class="font-semibold">Permissions and credits</p><a href="https://cf-files.nexus-cdn.com/readme.txt">Readme</a></div>
    </div></div>`;
  const BOX = '<div class="rounded bg-surface-low p-6">';
  const STARTING = `<div class="space-y-6">${BOX}<p class="font-semibold">Your download is starting</p><p>If not, <a class="nxm-link" href="https://cf-files.nexus-cdn.com/x.7z">click here</a></p></div></div>`;
  const SCANNED = `<div class="space-y-6">${BOX}<p class="font-semibold">Virus scan: clean</p></div></div>`;
  const GATE = '<div class="gate"><div><svg></svg><p>Log in or register to download this file</p></div>'
    + '<div><button type="button">Log in</button><a href="https://users.nexusmods.com/register">Register</a></div></div>';
  const ours = (root) => Array.from(root.querySelectorAll('[class*="nxtk-nexus"]'), (box) => [box.className.match(/nxtk-\S+/g).join(' '), box.textContent.trim().slice(0, 25)]);

  const page = await openCard(SCANNED + STARTING);
  const others = page.add(OTHERS, page.d.getElementById('section'));
  const before = others.outerHTML;
  assert.deepEqual(ours(page.shadow), [['nxtk-nexus-panel', 'Your download is starting']], 'the panel of the download under way');
  assert.equal(page.shadow.querySelector('.nxtk-nexus-panel').className, 'rounded bg-surface-low p-6 nxtk-nexus-panel', 'its own classes stay, in their order');
  // Drawn again, and then something else in the same box.
  page.section.lastElementChild.remove();
  page.section.insertAdjacentHTML('beforeend', STARTING.replace('p-6 ', 'p-6 text-center '));
  await until(() => ours(page.shadow).length === 1, 'a panel Nexus draws again is dressed again');
  page.shadow.querySelector('.nxtk-nexus-panel').innerHTML = '<p class="font-semibold">Virus scan: clean</p>';
  await until(() => ours(page.shadow).length === 0, 'and one that says something else is Nexus\'s own again');
  assert.equal(others.outerHTML, before, 'no other box of the page is touched');
  assert.deepEqual(ours(page.d), []);
  assert.equal(page.shadow.querySelectorAll('style[data-nxtk-rd]').length, 1, 'one sheet, however often the card is drawn');

  // Signed out, Nexus asks for a sign-in in the card, or on the page beside it.
  const signedOut = await openCard(GATE);
  assert.deepEqual(ours(signedOut.shadow), [['nxtk-nexus-gate', 'Log in or register to dow']]);
  const header = signedOut.add(`<header>${GATE}</header>`);
  const plain = signedOut.add('<p><a href="https://users.nexusmods.com/register">Register</a></p>', signedOut.d.getElementById('section'));
  signedOut.add(GATE, signedOut.d.getElementById('section'));
  await until(() => ours(signedOut.d).length === 1, 'the page\'s own sign-in box is dressed as well');
  assert.equal(signedOut.d.querySelectorAll('style[data-nxtk-rd]').length, 1, 'with the same one sheet');
  assert.equal(header.querySelector('[class*="nxtk"]') || plain.querySelector('[class*="nxtk"]'), null, 'not a box outside the mod, nor any link to register');

  // Every rule names something of ours; the page's :root carries the colours.
  const selectors = (css) => {
    const found = [];
    const text = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, '').replace(/@media[^{]*\{/g, '');
    for (const [, head] of text.matchAll(/([^{}]+)\{[^{}]*\}/g)) found.push(...head.trim().split(/,(?![^(]*\))/).map((part) => part.trim()));
    return found;
  };
  const cardSheet = page.shadow.querySelector('style[data-nxtk-rd]').textContent;
  for (const [sheet, css] of [['content-styles.css', fs.readFileSync('src/content/content-styles.css', 'utf8')], ['the card\'s sheet', cardSheet]]) {
    assert.ok(selectors(css).length > 40, `${sheet} is read`);
    assert.deepEqual(selectors(css).filter((selector) => !selector.includes('nxtk') && selector !== ':root'), [], `${sheet} styles only what is ours`);
  }
  for (const [rule] of cardSheet.matchAll(/[^{}]+\{[^{}]*135deg,var\(--nxtk-accent,#d98f40\)[^{}]*\}/g)) {
    assert.match(rule, /;color:#1d1409[;}]/, `dark text on amber, to be read: ${rule.slice(0, 60)}`);
  }
  page.close();
  signedOut.close();
}

// --- A hidden panel whose classes Nexus writes anew ----------------------------------------------------------------
{
  const page = openPage({ settings: { HidePremiumUpsells: true } });
  await page.w.NexusExt.NNW.init();
  const banner = page.add('<div class="premium-banner" aria-hidden="false">Go Premium</div>', page.d.getElementById('section'));
  const state = () => [banner.classList.contains('nxtk-upsell-hidden'), banner.getAttribute('aria-hidden')];
  await until(() => state()[0], 'the panel is hidden');
  for (const classes of ['premium-banner is-wide', 'premium-banner']) {
    banner.className = classes;
    await until(() => state()[0], `hidden again as "${classes}"`);
    assert.equal(banner.className, `${classes} nxtk-upsell-hidden`);
  }
  // React uses the element for something else.
  banner.className = 'mod-notes';
  await until(() => state()[1] === 'false', 'an element that is no panel any more is given back as it was');
  await wait(150);
  assert.equal(banner.outerHTML, '<div class="mod-notes" aria-hidden="false">Go Premium</div>');
  page.close();
}

// --- Nexus's slow download in a language the extension has no words for ------------------------------------------
// Its label was read before its id. In Finnish or Vietnamese the file's line, which stands in for the hidden
// Free/Premium cards, got no Download button, and a large file's question was not opened.
{
  const cards = (label) => `<div id="upsell-cards"><div><button id="slowDownloadButton" type="button">${label}</button></div></div>`;
  for (const [label, ready] of [['Hidas lataus', true], ['Tải xuống chậm', true], ['Odota 5', false], ['', false]]) {
    const page = await openCard(cards(label));
    const stand = page.shadow.querySelector('.nxtk-rd-file-download');
    assert.equal(!!stand, ready, ready ? `"${label}" is the button` : `"${label}" is not ready yet`);
    if (ready) {
      page.click(stand);
      await until(() => page.requests.length === 1, `"${label}": one press asks for the file, once`);
    }
    page.close();
  }
}

// --- Where a collection's deck goes, and the box of Nexus's it covers -------------------------------------------
// On an older collection page the deck takes the place of Nexus's download box, known only by six utility classes.
// Any card of the page can have those, and the box was never shown again once the collection was left.
{
  const COLLECTION = 'https://www.nexusmods.com/games/skyrimspecialedition/collections/abc123';
  const BOX = 'bg-surface-low w-full space-y-3 rounded-lg p-4 mt-4';
  const open = async (inside, after = '') => {
    const page = openPage({ url: COLLECTION, html: `<!doctype html><title>Collection</title><body><div id="mainContent">${inside}</div>${after}</body>` });
    const { w, d } = page;
    page.notes = [];
    w.NXTK.noteDebug = ([line]) => { if (/^Collection panel: /.test(line)) page.notes.push(line); };
    w.NexusExt.NDC = class {
      constructor(game, slug, revision) { Object.assign(this, { revision, initialized: false, disposed: false }); }
      async init() { this.initialized = true; return true; }
      async resumeBackgroundRun() {}
      dispose() { this.disposed = true; }
    };
    Object.assign(w.NexusExt.UI, {
      createSettingsFAB() {}, disposeControlDeck() {}, closeExtensionOverlays() {},
      createControlDeck: () => Object.assign(d.createElement('div'), { id: 'nxtk-control-deck' })
    });
    page.before = d.getElementById('mainContent').innerHTML;
    w.eval(fs.readFileSync('src/content/main.js', 'utf8'));
    page.deck = () => d.getElementById('nxtk-control-deck');
    await until(page.deck, 'the deck is on the page', 6000);
    page.hidden = () => Array.from(d.querySelectorAll('.nxtk-hidden'), (box) => box.textContent);
    page.leave = async (path = '/skyrimspecialedition/mods/12604') => {
      w.history.pushState({}, '', path);
      w.dispatchEvent(new w.PopStateEvent('popstate'));
      await until(() => !page.deck(), 'the deck goes with its page', 6000);
    };
    return page;
  };
  const column = (inside, title = '<h1>My collection</h1>') => `<div><div class="relative"><div class="next-container">${title}${inside}</div></div></div>`;
  const box = (text) => `<div class="${BOX}">${text}</div>`;

  const older = await open(column(box('Download collection')));
  assert.deepEqual([older.hidden(), older.deck().previousElementSibling.textContent], [['Download collection'], 'Download collection'], 'one such box: the deck stands in its place');
  await older.leave();
  assert.equal(older.d.getElementById('mainContent').innerHTML, older.before, 'and the page is as Nexus drew it once the deck is gone');
  older.close();

  for (const [what, inside, after] of [
    ['two cards with those classes', column(box('Requirements') + box('Off-site mods')), ''],
    ['the box with the page\'s title', column(box('<h1>My collection</h1>'), ''), ''],
    ['a card outside the collection', column(''), `<footer>${box('Newsletter')}</footer>`]
  ]) {
    const page = await open(inside, after);
    assert.deepEqual(page.hidden(), [], `${what}: nothing of Nexus's is hidden`);
    assert.equal(page.deck().parentElement.className, 'next-container', `${what}: the deck is in the page's column`);
    assert.deepEqual(page.notes, what.startsWith('two') ? ['Collection panel: 2 cards look like Nexus\'s download box; none is hidden.'] : [], `${what}: in doubt, the debug log says so`);
    page.close();
  }

  // Several columns: the one with the collection's title, or the first with a word about it.
  const wide = (inside) => `<section><div class="next-container">${inside}</div></section>`;
  const titled = await open(wide('<p>Notice</p>') + wide('<h1>My collection</h1>'));
  assert.ok(titled.deck().parentElement.querySelector('h1'));
  assert.deepEqual(titled.notes, []);
  titled.close();
  const untitled = await open(wide('<p>One</p>') + wide('<p>Two</p>'));
  assert.equal(untitled.deck().parentElement.textContent, 'One');
  assert.deepEqual(untitled.notes, ['Collection panel: 2 content columns, 0 with the title; the first is used.']);
  untitled.close();
}

// --- Archived files: Nexus's boxes keep their parts --------------------------------------------------------------
// What was in a box was taken out and later built again from a string, without Nexus's handlers on it. A box Nexus
// drew again kept the mark and got no buttons.
{
  const FILES = 'https://www.nexusmods.com/riseofthetombraider/mods/23?tab=files';
  const open = async (url, change = () => {}) => {
    const page = openPage({ html: fixture('mod-files-archived.html'), url, settings: { HandleArchivedFiles: true } });
    page.add(`<style>${fs.readFileSync('src/content/content-styles.css', 'utf8')}</style>`, page.d.head);
    page.files = page.d.getElementById('mod_files');
    change(page);
    page.before = page.files.outerHTML;
    page.shownIn = (box) => Array.from(box.querySelectorAll('a, p')).filter((el) => el.getClientRects().length).map((el) => el.textContent);
    page.off = () => page.w.NexusExt.NNW.updateConfig({ ...page.w.NXTK.DEFAULTS, AutoStartDownload: false, UseOfficialApi: false, HandleArchivedFiles: false });
    await page.w.NexusExt.NNW.init();
    return page;
  };
  const ours = ['Mod manager download', 'Manual download'];

  const page = await open(`${FILES}&category=archived`);
  const box = page.d.querySelector('#file-expander-header-301 + dd .accordion-downloads');
  const own = box.firstElementChild;
  let previews = 0;
  own.addEventListener('click', (event) => { event.preventDefault(); previews += 1; });
  await until(() => page.shownIn(box).join() === ours.join(), 'an archived file gets its two buttons');
  assert.equal(own.parentElement, box, 'beside what Nexus has there');
  box.replaceChildren(own);
  await until(() => page.shownIn(box).join() === ours.join(), 'and gets them again when Nexus draws the box anew');
  page.off();
  assert.equal(page.files.outerHTML, page.before, 'turned off, the list is as Nexus drew it');
  page.click(own.querySelector('a'));
  assert.equal(previews, 1, 'with Nexus\'s own handlers on it');
  page.close();

  const footerOf = (from) => from.d.getElementById('files-tab-footer');
  const list = await open(FILES, (from) => footerOf(from).querySelector('p').setAttribute('style', 'margin: 0px; display: block;'));
  await until(() => page.shownIn(footerOf(list)).join() === 'File archive', 'the files tab gets a button in place of the line under it');
  list.off();
  assert.equal(list.files.outerHTML, list.before, 'and the line back with its own style');
  list.close();
}

// --- A file the browser stopped before its end --------------------------------------------------------------------
// The worker tells the page it was started from (background.js singleDownloadEnded), which names the file, says why
// and starts it again. It only showed in the browser's own list of downloads.
{
  const stopped = (fileId, code = 'short_file') => ({ type: 'NXT_DOWNLOAD_STOPPED', fileId, code, name: `File-${fileId}.7z`,
    pageUrl: `${MOD_PAGE}?tab=files&file_id=${fileId}` });
  const start = async (fileId, settings = {}) => {
    const page = openPage({ answer: generatorAnswer, settings });
    await page.w.NexusExt.NNW.init();
    page.click(page.add(`<a href="${MOD_PAGE}?tab=files&amp;file_id=${fileId}">Download</a>`));
    await until(() => page.sent('DOWNLOAD_START').length === 1, 'the file is started');
    await wait(20);
    return page;
  };
  const dialogs = (page) => page.shown.filter((entry) => entry.kind === 'dialog');

  const page = await start('101');
  const asked = page.requests.length;
  page.tell(stopped('101'));
  await until(() => dialogs(page).length, 'the person is told');
  const [{ text, options }] = dialogs(page);
  assert.equal(text, 'short_file');
  assert.match(options.title, /File-101\.7z/, 'which file it was');
  assert.equal(options.filePageUrl, `${MOD_PAGE}?tab=files&file_id=101`);
  assert.deepEqual(page.recorded, [], 'the worker has already written it down');
  // At once, inside the time in which a second click on the same file counts as a double click.
  options.onRetry();
  await until(() => page.sent('DOWNLOAD_START').length === 2, 'Retry starts the file again');
  assert.ok(page.requests.length > asked, 'with a new link');
  page.tell({ type: 'SOMETHING_ELSE', fileId: '101', code: 'short_file' });
  // A lost connection stops several files: one message after the other, none in place of another.
  const closed = [];
  page.w.NexusExt.UI.showError = (error, given) => { page.shown.push({ kind: 'dialog', text: error.code, options: given }); return new Promise((done) => closed.push(done)); };
  page.tell(stopped('101'));
  page.tell(stopped('102', 'save_failed'));
  await wait(20);
  assert.equal(dialogs(page).length, 2);
  closed.shift()();
  await until(() => dialogs(page).length === 3, 'the second file is told once the first message is closed');
  assert.equal(dialogs(page)[2].text, 'save_failed');
  assert.equal(dialogs(page)[2].options.onRetry, null, 'a file this page did not start has its page to go to');
  page.close();

  // On another mod's page by then: that page's game and mod must not be used for the file.
  const moved = await start('103');
  await moved.go('/skyrimspecialedition/mods/999');
  moved.tell(stopped('103'));
  await until(() => dialogs(moved).length, 'the person is told there too');
  assert.equal(dialogs(moved)[0].options.onRetry, null);
  assert.equal(dialogs(moved)[0].options.filePageUrl, `${MOD_PAGE}?tab=files&file_id=103`);
  moved.close();

  const quiet = await start('104', { ShowAlertsOnError: false });
  quiet.tell(stopped('104'));
  await until(() => quiet.shown.some((entry) => entry.kind === 'toast' && /File-104\.7z/.test(entry.text)), 'a line at the edge of the page');
  assert.deepEqual(dialogs(quiet), [], 'and no dialog for whoever turned them off');
  quiet.close();
}

// --- What a single download leaves in the debug log --------------------------------------------------------------
// One line for each stage that ends, with how long it took and where the file goes, all under the attempt's id.
{
  const press = async (query, answer, last, meanwhile = () => {}) => {
    const page = openPage({ settings: { DebugLogs: true }, answer });
    page.w.NXTK.waitForProtocolHandoff = async () => true;
    await page.w.NexusExt.NNW.init();
    page.click(page.add(`<a href="${MOD_PAGE}?tab=files&amp;file_id=101${query}">Download</a>`));
    await until(() => page.requests.length, 'Nexus is asked');
    meanwhile(page);
    await until(() => page.steps().some(([stage]) => stage === last), `the click ends in "${last}"`);
    await wait(20);
    const steps = page.steps();
    const lines = page.log.filter((line) => line.stage);
    assert.equal(new Set(lines.map((line) => line.run)).size, 1, 'one attempt');
    assert.ok(lines[0].run && lines.every((line) => Number.isFinite(line.ms)), 'each with its id and time');
    assert.ok(lines.every((line) => !/[?&]|key=/.test(line.text)), 'and nothing of an address behind its path');
    page.close();
    return steps;
  };
  assert.deepEqual(await press('', generatorAnswer, 'start'),
    [['link', 'browser', 'file 101: HTTP 200'], ['start', 'browser', 'file 101: given to the browser']]);
  assert.deepEqual(await press('&amp;nmm=1', () => ({ body: vortexPage(101) }), 'hand-off'),
    [['page', 'vortex', 'file 101: HTTP 200'], ['hand-off', 'vortex', 'file 101: link sent to Vortex']]);
  const failed = await press('&amp;nmm=1', () => ({ status: 404 }), 'failed');
  assert.deepEqual(failed[0], ['page', 'vortex', 'file 101: HTTP 404 (file_not_found)']);
  assert.match(failed[1].join(' '), /^failed vortex file 101 failed: file_not_found: HTTP 404 .*\/skyrimspecialedition\/mods\/12604$/, 'a failure says why');
  assert.equal(failed.length, 2);
  // Left while Nexus was asked: the click had no end at all in the log.
  const slowly = async (url) => { await wait(60); return generatorAnswer(url); };
  assert.deepEqual(await press('', slowly, 'left', (page) => page.go('/skyrimspecialedition/mods/999')),
    [['link', 'browser', 'file 101: HTTP 200'], ['left', 'browser', 'file 101: the page was left, nothing was started']]);

  // Only Nexus's download route is left, and it is not opened: a newer click has the page, or an automatic start
  // cannot keep that it opened it once.
  const uid = 1704 * 2 ** 32 + 101;
  const route = `<mod-download-modal file='${JSON.stringify({ uid, vortexDownloadUrl: `https://www.nexusmods.com/api/files/${uid}/download?nmm=1` })}'></mod-download-modal>`;
  const link = (fileId) => `<a href="${MOD_PAGE}?tab=files&amp;file_id=${fileId}&amp;nmm=1">Download</a>`;
  const open = (options) => {
    const page = openPage({ settings: { DebugLogs: true, ...options.settings }, ...options.at, answer: async (url) => {
      if (!/\/api\/files\//.test(url)) return options.other?.(url) || { body: /file_id=102/.test(url) ? vortexPage(102) : route };
      await wait(60);
      return new TypeError('Failed to fetch');
    } });
    page.w.NXTK.waitForProtocolHandoff = async () => true;
    return page;
  };
  const endOf = async (page, stage) => {
    await until(() => page.steps().some((step) => step[0] === stage), `an attempt ends in "${stage}"`);
    const line = page.steps().find((step) => step[0] === stage).join(' ');
    page.close();
    return line;
  };
  const twice = open({});
  await twice.w.NexusExt.NNW.init();
  twice.click(twice.add(link(101)));
  await until(() => twice.requests.length > 1, 'the first click is at the route');
  twice.click(twice.add(link(102)));
  assert.equal(await endOf(twice, 'left'), 'left vortex file 101: a newer download took over, its download route was not opened');

  const checked = open({ other: (url) => (/file_id=102/.test(url) ? null : { status: 403, headers: { 'Cf-Mitigated': 'challenge' } }) });
  await checked.w.NexusExt.NNW.init();
  checked.click(checked.add(link(101)));
  checked.click(checked.add(link(102)));
  assert.equal(await endOf(checked, 'left'), 'left vortex file 101: a browser check, and a newer download took over');

  const automatic = open({ at: { url: `${MOD_PAGE}?tab=files&file_id=101&nmm=1` }, settings: { AutoStartDownload: true } });
  automatic.w.Storage.prototype.setItem = () => { throw new Error('storage is full'); };
  automatic.w.NexusExt.NNW.init();
  assert.equal(await endOf(automatic, 'skipped'), 'skipped vortex file 101: its download route opens by itself only once in a tab');
}

// --- And a collection sent to Vortex --------------------------------------------------------------------------------
// One line for a file that went through or was passed over, and every step of one that failed.
{
  const page = openCollection({ files: 3, speed: 200, settings: { DebugLogs: true }, answer: (url) => {
    const [, modId, fileId] = /mods\/(\d+)\?.*file_id=(\d+)/.exec(url) || [];
    return fileId === '101' ? { body: vortexPage(fileId, modId) } : { status: fileId === '102' ? 404 : 500 };
  } });
  page.w.NXTK.setDebugLogging(true);
  await page.run();
  const steps = page.steps();
  assert.ok(page.log.filter((line) => line.stage).every((line) => line.dest === 'vortex' && line.run === page.log[0].run));
  assert.deepEqual(steps.map(([stage, , text]) => [stage, text.replace(/ \| .*/, '')]), [
    ['run', 'run started: 3 files (all)'],
    ['done', 'file 101 sent to Vortex, 1 of 3'],
    ['skipped', 'file 102 skipped (file_not_found), 2 of 3'],
    ['page', 'file 103: HTTP 500 (server_error)'],
    ['page', 'file 103: HTTP 500 (server_error)'],
    ['failed', 'file 103 failed: server_error: HTTP 500'],
    ['run', 'run ended: partial; 1 of 3 sent, 1 failed, 1 skipped']
  ]);
  page.close();

  const held = openCollection({ files: 1, speed: 2000, settings: { DebugLogs: true },
    answer: (_url, _init, count) => (count === 1 ? { status: 429, headers: { 'Retry-After': '240' } } : { body: vortexPage(101, 201) }) });
  held.w.NXTK.setDebugLogging(true);
  await held.run();
  // The clock runs 2000 times faster here, so a few seconds of the wait can be gone by the time it is written.
  assert.deepEqual(held.steps().map(([stage, , text]) => [stage, text.replace(/in 2[23]\d s/, 'in 240 s')]), [
    ['run', 'run started: 1 files (all)'],
    ['wait', 'Nexus asked to slow down, going on in 240 s'],
    ['done', 'file 101 sent to Vortex, 1 of 1'],
    ['run', 'run ended: finished; 1 of 1 sent, 0 failed, 0 skipped']
  ]);
  held.close();
}

console.log('Nexus page behavior OK');
process.exit(0);
