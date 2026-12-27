// The collection panel and its dialogs, as a person uses them: what a search hides stays untouched, the history
// says what really happened, the panel says what is going on, and the keyboard reaches everything.
import assert from 'node:assert/strict';
import { browserPage, COLLECTION_SCRIPTS, tick } from './helpers/browser-page.mjs';

const mods = (count, name = (i) => `Mod ${i}`) => Array.from({ length: count }, (_, k) => {
  const i = k + 1;
  return { fileId: i, optional: i % 5 === 0, file: { fileId: i, name: `File ${i}`, size: 1024 * i, mod: { modId: i, name: name(i) } } };
});

function openDeck(f, list) {
  f.load(...COLLECTION_SCRIPTS);
  const ndc = new f.w.NexusExt.NDC('skyrimspecialedition', 'abc');
  ndc.mods.all = list;
  ndc.mods.mandatory = list.filter((mod) => !mod.optional);
  ndc.mods.optional = list.filter((mod) => mod.optional);
  const deck = f.w.NexusExt.UI.createControlDeck(ndc);
  f.d.body.append(deck);
  return { ndc, deck };
}

// U1: "Select all" with a search typed chose all the mods of the collection, not the three on screen, and
// "Download selected" then queued every one of them.
async function bulkChoicesFollowTheSearchTests() {
  const f = browserPage();
  try {
    const { deck } = openDeck(f, mods(40, (i) => (i % 13 === 0 ? `SkyUI ${i}` : `Mod ${i}`)));
    deck.querySelector('#nxtk-select-mods').click();
    await tick();
    const dialog = f.d.getElementById('nxtk-select-modal');
    const rows = () => [...dialog.querySelectorAll('.nxtk-mod-item')];
    const chosen = () => rows().filter((row) => row.classList.contains('nxtk-selected')).map((row) => Number(row.dataset.fileId));
    const search = async (text) => {
      const input = dialog.querySelector('#nxtk-mod-search');
      input.value = text;
      input.dispatchEvent(new f.w.Event('input', { bubbles: true }));
      await tick(160);
    };
    const press = (id) => f.d.getElementById(id).click();
    const click = (fileId, shiftKey = false) => rows().find((row) => row.dataset.fileId === String(fileId))
      .dispatchEvent(new f.w.MouseEvent('click', { bubbles: true, shiftKey }));

    await search('skyui');
    assert.equal(rows().filter((row) => row.style.display !== 'none').length, 3);
    press('nxtk-sel-all');
    assert.deepEqual(chosen(), [13, 26, 39], 'Select all takes the mods the search shows');
    assert.match(dialog.querySelector('#nxtk-sel-count').textContent, /^3 /);

    await search('');
    press('nxtk-sel-all');
    assert.equal(chosen().length, 40, 'without a search it takes every mod');
    await search('skyui');
    press('nxtk-desel-all');
    assert.equal(chosen().length, 37, 'Deselect all leaves the mods the search hides');
    press('nxtk-invert-sel');
    assert.equal(chosen().length, 40, 'and so does Invert selection');

    press('nxtk-desel-all');
    await search('');
    press('nxtk-desel-all');
    await search('skyui');
    click(13);
    click(39, true);
    assert.deepEqual(chosen(), [13, 26, 39], 'a range skips the mods between them that are not on screen');
    await search('');
    click(20);
    await search('skyui');
    click(26, true);
    assert.deepEqual(chosen(), [13, 20, 39], 'and a range from a mod that is hidden now is one click');
  } finally { f.close(); }
}

// U2, U6: a run that finished everything empties its lists, so the history said "0 downloaded, 40 not yet" about a
// collection that was complete, and offered to send all of it again as "missing".
async function historyViewTests() {
  const KEY = 'nxtk_ndc_history';
  const at = Date.UTC(2026, 11, 24, 18, 5);
  const every = Array.from({ length: 40 }, (_, i) => i + 1);
  const complete = (method, type = 'all', count = 40) => ({ [type]: [], lastComplete: { at, type, method, count } });

  async function openHistory(collection) {
    const f = browserPage({
      store: { [KEY]: { skyrimspecialedition: { abc: collection } } },
      // The worker's two answers, as src/background.js gives them.
      answer: ({ type, payload }) => {
        const root = f.store[KEY].skyrimspecialedition;
        const reply = (more) => ({ ok: true, value: { gameId: payload.gameId, collectionId: payload.collectionId, collection: root.abc, ...more } });
        if (type === 'NDC_HISTORY_CLEAR_COLLECTION') {
          const cleared = Object.keys(root.abc || {}).length ? root.abc : null;
          root.abc = {};
          return reply({ cleared });
        }
        if (type === 'NDC_HISTORY_MERGE') { root.abc = { ...payload.lists }; return reply(); }
        return undefined;
      }
    });
    const { ndc } = openDeck(f, mods(40));
    const resent = [];
    f.w.NexusExt.UI.showHistoryView(ndc, { onResend: (list) => resent.push(list.map((mod) => mod.fileId)) });
    await tick();
    const view = f.d.getElementById('nxtk-history-view-modal');
    const button = (name) => {
      const el = view.querySelector(`[data-history-${name}]`);
      return el && !el.hidden ? el : null;
    };
    return {
      f, view, button, resent,
      counts: () => ['sent', 'downloaded', 'missing'].map((name) => Number(view.querySelector(`#nxtk-hv-${name}`).textContent)),
      lastRun: () => { const el = view.querySelector('.nxtk-history-last'); return el && !el.hidden ? el.textContent : ''; }
    };
  }

  let h = await openHistory(complete('browser'));
  try {
    assert.deepEqual(h.counts(), [0, 40, 0], 'a finished browser run is 40 downloaded, none left');
    assert.match(h.lastRun(), /Last complete run: .*2026.*Files: 40/, 'with its date and its size');
    assert.equal(h.button('resend'), null, 'nothing is missing, so nothing is offered to send again');
    assert.equal(h.button('resend-unsent'), null);

    h.button('clear').focus();
    h.button('clear').click();
    await tick();
    assert.equal(h.f.sent.filter((m) => m.type.startsWith('NDC_HISTORY')).length, 1, 'cleared in one step');
    assert.deepEqual(h.counts(), [0, 0, 40]);
    assert.equal(h.lastRun(), '');
    assert.match(h.button('resend').textContent, /40/);
    assert.equal(h.button('clear').textContent, 'Undo', 'a cleared history can be taken back while the dialog is open');
    assert.equal(h.f.d.activeElement, h.button('clear'), 'and the keyboard is on it');
    h.button('clear').click();
    await tick();
    assert.deepEqual(h.counts(), [0, 40, 0], 'Undo brings it all back');
    assert.match(h.lastRun(), /Files: 40/);
    assert.equal(h.button('clear').textContent, 'Clear history');
  } finally { h.f.close(); }

  h = await openHistory(complete('vortex'));
  try {
    assert.deepEqual(h.counts(), [40, 0, 0], 'a finished Vortex run was sent: whether Vortex has the files, the browser cannot see');
    assert.match(h.button('resend').textContent, /^Send all .*40/, 'sending again is not called "missing"');
    h.button('resend').click();
    await tick();
    assert.deepEqual(h.resent, [every]);
  } finally { h.f.close(); }

  h = await openHistory(complete('browser', 'mandatory', 32));
  try {
    assert.deepEqual(h.counts(), [0, 32, 8], 'a run of the mandatory mods leaves the optional ones');
    assert.match(h.lastRun(), /Files: 32/);
    h.button('resend').click();
    await tick();
    assert.deepEqual(h.resent, [[5, 10, 15, 20, 25, 30, 35, 40]]);
  } finally { h.f.close(); }

  h = await openHistory({ vortexSent_all: [1, 2], all: [3] });
  try {
    assert.deepEqual(h.counts(), [2, 1, 37], 'an unfinished run: every file is counted once');
    assert.equal(h.lastRun(), '', 'and no run is claimed to be complete');
    assert.match(h.button('resend-unsent').textContent, /37/);
    assert.match(h.button('resend').textContent, /39/);
  } finally { h.f.close(); }

  h = await openHistory({});
  try {
    h.button('clear').click();
    await tick();
    assert.equal(h.button('clear').textContent, 'Clear history', 'nothing was cleared, so there is nothing to undo');
  } finally { h.f.close(); }
}

const key = (f, name, options = {}) => {
  const event = new f.w.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...options });
  (f.d.activeElement || f.d.body).dispatchEvent(event);
  return event;
};

// U4, U9: every dialog says its name, takes the keyboard, keeps it, and gives it back. Escape answers the topmost
// thing only: a menu that is open in a dialog, then the dialog.
async function dialogKeyboardTests() {
  const f = browserPage();
  try {
    const { ndc, deck } = openDeck(f, mods(3));
    const opener = deck.querySelector('#nxtk-menu-toggle');
    opener.focus();
    deck.querySelector('#nxtk-select-mods').click();
    await tick();
    const backdrop = f.d.getElementById('nxtk-select-modal');
    const dialog = backdrop.querySelector('[role="dialog"]');
    const nameOf = (el) => el.getAttribute('aria-label') || f.d.getElementById(el.getAttribute('aria-labelledby'))?.textContent.trim();
    assert.equal(nameOf(dialog), 'Select Mods', 'a dialog is named by its title');
    assert.ok(dialog.contains(f.d.activeElement), 'the keyboard is in the dialog');
    assert.ok(dialog.querySelector('.nxtk-modal-close').getAttribute('aria-label'), 'its close button has a name, not a multiplication sign');

    const options = f.d.getElementById('nxtk-sel-opts-toggle');
    const menu = f.d.getElementById('nxtk-sel-opts-menu');
    options.focus();
    key(f, 'Enter');
    assert.equal(options.getAttribute('aria-expanded'), 'true');
    key(f, 'Escape');
    assert.equal(options.getAttribute('aria-expanded'), 'false', 'Escape closes the open menu');
    assert.ok(backdrop.isConnected, 'and not the dialog with everything chosen in it');
    assert.equal(f.d.activeElement, options, 'the keyboard goes back to the button of the menu');
    assert.equal(menu.hasAttribute('inert'), true);

    const sort = f.d.getElementById('nxtk-mod-sort-trigger');
    sort.focus();
    key(f, 'ArrowDown');
    await tick(40);
    assert.equal(f.d.activeElement.getAttribute('role'), 'option');
    key(f, 'Escape');
    assert.ok(backdrop.isConnected, 'the same for the sort list');
    assert.equal(f.d.activeElement, sort);

    const stops = [...dialog.querySelectorAll('button, input, [tabindex="0"]')].filter((el) => el.tabIndex >= 0 && !el.closest('[inert]'));
    stops.at(-1).focus();
    assert.equal(key(f, 'Tab').defaultPrevented, true);
    assert.equal(f.d.activeElement, stops[0], 'Tab on the last control goes to the first');
    key(f, 'Tab', { shiftKey: true });
    assert.equal(f.d.activeElement, stops.at(-1), 'and Shift+Tab back to the last');

    key(f, 'Escape');
    assert.equal(backdrop.isConnected, false);
    assert.equal(f.d.activeElement, opener, 'closing gives the keyboard back to what opened the dialog');

    // One dialog over another: Escape closes the one on top, and the one below has the keyboard again.
    f.w.NexusExt.UI.showHistoryView(ndc);
    await tick();
    const below = f.d.querySelector('#nxtk-history-view-modal [data-history-clear]');
    below.focus();
    f.w.NexusExt.UI.nxtkAlert('One\nTwo');
    assert.equal(nameOf(f.d.querySelector('.nxtk-alert-modal')), 'NexusMods Bypass');
    key(f, 'Escape');
    assert.equal(f.d.querySelector('.nxtk-alert-modal'), null);
    assert.ok(f.d.getElementById('nxtk-history-view-modal'), 'the dialog below stays');
    assert.equal(f.d.activeElement, below);
    key(f, 'Escape');

    // The revision list can take a while, or never come: there is a way out from the first moment.
    let answer;
    ndc.fetchRevisions = () => new Promise((resolve) => { answer = resolve; });
    deck.querySelector('#nxtk-update-collection').click();
    await tick();
    const update = f.d.getElementById('nxtk-update-modal');
    assert.ok(update.querySelector('.nxtk-modal-close') && !update.querySelector('.nxtk-modal-close').closest('.nxtk-hidden'), 'Close is there while it loads');
    answer(null);
    await tick();
    assert.equal(nameOf(update.querySelector('[role="dialog"]')), 'Update Collection', 'and the dialog keeps its name when loading failed');
    assert.match(update.textContent, /Failed to fetch revisions/);
    update.querySelector('.nxtk-modal-close').click();
    assert.equal(update.isConnected, false);
  } finally { f.close(); }
}

// U3: the panel's menu can be used without a mouse, and says it is a menu.
async function deckMenuKeyboardTests() {
  const f = browserPage();
  try {
    const { deck } = openDeck(f, mods(3));
    const toggle = deck.querySelector('#nxtk-menu-toggle');
    const menu = f.d.getElementById('nxtk-dl-menu');
    const items = [...menu.querySelectorAll('button')];
    assert.equal(menu.getAttribute('role'), 'menu');
    assert.ok(menu.getAttribute('aria-labelledby') === toggle.id || menu.getAttribute('aria-label'), 'the menu has a name');
    assert.ok(items.length > 3 && items.every((item) => item.getAttribute('role') === 'menuitem' && item.tabIndex === -1), 'its items are reached with the arrows, not with Tab');

    toggle.focus();
    key(f, 'Enter');
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(f.d.activeElement, items[0], 'opened with the keyboard, the first item has it');
    for (const [name, index] of [['ArrowDown', 1], ['End', items.length - 1], ['ArrowDown', 0], ['ArrowUp', items.length - 1], ['Home', 0]]) {
      assert.equal(key(f, name).defaultPrevented, true, `${name} does not scroll the page`);
      assert.equal(f.d.activeElement, items[index], name);
    }
    key(f, 'Escape');
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(f.d.activeElement, toggle);

    key(f, 'ArrowUp');
    assert.equal(f.d.activeElement, items.at(-1), 'ArrowUp opens it at the end');
    key(f, 'Tab');
    assert.equal(toggle.getAttribute('aria-expanded'), 'false', 'Tab closes it');
    assert.equal(f.d.activeElement, toggle, 'and goes on from the button');

    toggle.dispatchEvent(new f.w.MouseEvent('click', { bubbles: true }));
    assert.equal(toggle.getAttribute('aria-expanded'), 'true', 'a click still opens it');
    assert.equal(f.d.activeElement, toggle);
    toggle.dispatchEvent(new f.w.MouseEvent('click', { bubbles: true }));
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');

    const log = deck.querySelector('#nxtk-log-toggle');
    assert.equal(log.getAttribute('aria-expanded'), 'false', 'the log says whether it is open');
    log.click();
    assert.equal(log.getAttribute('aria-expanded'), 'true');
  } finally { f.close(); }
}

// U3: the list of mods was rows of plain <div>, so without a mouse nobody could choose one.
async function modListKeyboardTests() {
  const f = browserPage();
  try {
    const list = mods(30, (i) => (i % 10 === 0 ? `SkyUI ${i}` : `Mod ${i}`));
    list[1].api = { uid: '7000002', viewerEndorsed: false, viewerTracked: false };
    const { ndc, deck } = openDeck(f, list);
    ndc.useOfficialApi = true;
    ndc.showModActions = true;
    ndc.ensureApiDetails = async () => true;
    deck.querySelector('#nxtk-select-mods').click();
    await tick();
    const dialog = f.d.getElementById('nxtk-select-modal');
    const grid = dialog.querySelector('#nxtk-mod-list');
    const rows = () => [...dialog.querySelectorAll('.nxtk-mod-item')];
    const chosen = () => rows().filter((row) => row.getAttribute('aria-selected') === 'true').map((row) => Number(row.dataset.fileId));
    const stops = () => [...grid.querySelectorAll('[tabindex="0"], button:not([tabindex="-1"])')];
    assert.equal(grid.getAttribute('role'), 'grid');
    assert.equal(grid.getAttribute('aria-multiselectable'), 'true');
    assert.ok(grid.getAttribute('aria-label'));
    assert.ok(rows().every((row) => row.getAttribute('role') === 'row' && row.getAttribute('aria-selected') === 'false'));
    assert.ok(rows().every((row) => [...row.children].every((cell) => cell.getAttribute('role') === 'gridcell')));
    assert.deepEqual(stops(), [rows()[0]], 'the whole list is one stop for Tab, whatever its length');

    rows()[0].focus();
    assert.equal(key(f, ' ').defaultPrevented, true);
    assert.deepEqual(chosen(), [1], 'Space chooses');
    assert.match(dialog.querySelector('#nxtk-sel-count').textContent, /^1 /);
    key(f, ' ');
    assert.deepEqual(chosen(), [], 'and takes it back');
    key(f, 'ArrowDown');
    assert.equal(f.d.activeElement, rows()[1]);
    assert.deepEqual(stops().map((el) => el.dataset.modAction || el.dataset.fileId), ['2', 'endorse', 'track'],
      'the buttons of the row with the keyboard follow it; those of the others are not in the way');
    key(f, 'Enter');
    key(f, 'End');
    assert.equal(f.d.activeElement, rows()[29]);
    key(f, 'Home');
    assert.equal(f.d.activeElement, rows()[0]);
    key(f, 'ArrowUp');
    assert.equal(f.d.activeElement, rows()[0], 'nothing above the first');
    key(f, 'ArrowDown');
    key(f, 'ArrowDown');
    key(f, 'ArrowDown');
    key(f, ' ', { shiftKey: true });
    assert.deepEqual(chosen(), [2, 3, 4], 'Shift+Space chooses from the last one to here');

    // On a button inside the row, keys are the button's own.
    rows()[1].focus();
    grid.querySelector('[data-mod-action="endorse"]').focus();
    assert.equal(key(f, ' ').defaultPrevented, false);
    assert.deepEqual(chosen(), [2, 3, 4]);

    const input = dialog.querySelector('#nxtk-mod-search');
    input.value = 'skyui';
    input.dispatchEvent(new f.w.Event('input', { bubbles: true }));
    await tick(160);
    assert.deepEqual(stops().map((el) => el.dataset.fileId), ['10'], 'the stop moves to the first mod the search shows');
    rows()[9].focus();
    key(f, 'ArrowDown');
    assert.equal(f.d.activeElement, rows()[19], 'arrows go to the next mod on screen');

    const sort = dialog.querySelector('#nxtk-mod-sort');
    sort.value = 'size_desc';
    sort.dispatchEvent(new f.w.Event('change', { bubbles: true }));
    assert.deepEqual(chosen().sort((a, b) => a - b), [2, 3, 4], 'sorting keeps the choice');
    f.d.getElementById('nxtk-sel-all').click();
    assert.deepEqual(chosen().sort((a, b) => a - b), [2, 3, 4, 10, 20, 30]);
  } finally { f.close(); }
}

// U10: a file handed to Vortex is sent, not downloaded, and a run that paused itself says why where it says so.
async function deckSaysWhatHappensTests() {
  const f = browserPage();
  try {
    const { ndc, deck } = openDeck(f, mods(3));
    const [VORTEX, BROWSER] = [0, 1];
    const status = () => deck.querySelector('#nxtk-status-text').textContent;
    const log = () => deck.querySelector('#nxtk-log-container').textContent;
    const why = deck.querySelector('#nxtk-paused-why');
    assert.ok(why && deck.querySelector('#nxtk-progress-area').contains(why) && why.getAttribute('role') === 'status', 'the panel has a place for the reason');

    ndc.downloadMethod = VORTEX;
    ndc.ui.startDownload(3);
    assert.equal(status(), 'Sending to Vortex…', 'what it is doing, not the name of the choice');
    ndc.ui.endDownload('partial');
    assert.match(log(), /not sent to Vortex/);
    assert.doesNotMatch(log(), /Download completed|skip successful/, 'nothing says the files are downloaded, or that a new run skips them');

    ndc.downloadMethod = BROWSER;
    ndc.ui.startDownload(3);
    assert.equal(status(), 'Downloading...');
    // The two calls ndc makes for each message about the run, in its order.
    const heard = async (state, code) => {
      ndc.ui.setDownloadStatus(state);
      ndc.notePausedFor(code);
      await tick();
    };
    await heard('paused', '');
    assert.equal(why.hidden, true, 'a pause the person chose needs no reason');
    await heard('paused', 'rate_limited');
    assert.equal(why.hidden, false, 'the reason shows, also when it comes after the pause');
    assert.match(why.textContent, /keeps asking to slow down/);
    await heard('running', '');
    assert.equal(why.hidden, true, 'and goes when the run goes on');
    await heard('paused', 'missing_download_link');
    assert.match(why.textContent, /failed for the same reason/);
    deck.querySelector('#nxtk-stop').click();
    await tick();
    assert.equal(why.hidden, true, 'a stopped run is not paused');
    ndc.ui.endDownload('partial');
    assert.match(log(), /Retrying will skip successful files/, 'browser downloads are skipped the next time');
  } finally { f.close(); }
}

// U21: Nexus's pages are in English and say so; what the extension adds in Greek has to say it is Greek.
async function ownLanguageTests() {
  for (const [locale, forced] of [['el', false], ['el', true]]) {
    const f = browserPage({ locale, store: { nxtk_settings: { ForceEnglish: forced } } });
    try {
      f.d.documentElement.lang = 'en';
      f.w.visualViewport = new f.w.EventTarget();
      const { deck } = openDeck(f, mods(3));
      const { UI } = f.w.NexusExt;
      UI.createSettingsFAB();
      UI.showNotice({ title: 'a', detail: 'b' });
      UI.showStatusToast('c');
      UI.showCloseCountdown({ ms: 60000 });
      // Every text, with the language it is in: [text, lang].
      const wrong = () => [...f.d.body.querySelectorAll('*')].filter((el) => [...el.childNodes].some((node) => node.nodeType === 3 && node.data.trim()))
        .map((el) => [el.textContent.trim().slice(0, 40), el.closest('[lang]').lang]).filter(([, lang]) => lang !== (forced ? 'en' : 'el'));
      deck.querySelector('#nxtk-menu-toggle').click();
      assert.deepEqual(wrong(), [], 'the panel, its open menu, the settings button and three notices');
      f.d.getElementById('nxtk-history-view').click();
      await tick();
      assert.ok(f.d.querySelector('#nxtk-history-view-modal .nxtk-modal-title'));
      assert.deepEqual(wrong(), [], 'and a dialog');
    } finally { f.close(); }
  }
}

// U23: the tab closed three seconds after a file was sent, also under the hand of somebody on the way to "Keep open".
async function countdownWaitsTests() {
  const f = browserPage();
  try {
    f.load(...COLLECTION_SCRIPTS);
    const ticks = [];
    f.w.setInterval = (tickOnce) => ticks.push(tickOnce);
    let done = 0;
    f.w.NexusExt.UI.showCloseCountdown({ ms: 3000, onDone: () => { done += 1; } });
    const keep = f.d.querySelector('.nxtk-close-toast-keep');
    const left = () => f.d.querySelector('.nxtk-close-toast-copy span').textContent;
    ticks[0]();
    assert.match(left(), /2 seconds/);
    keep.focus();
    ticks[0]();
    ticks[0]();
    ticks[0]();
    assert.match(left(), /2 seconds/, 'the count waits while the keyboard is at the notice');
    assert.equal(done, 0);
    keep.blur();
    ticks[0]();
    ticks[0]();
    assert.equal(done, 1, 'and goes on when it leaves');
  } finally { f.close(); }
}

// U25: "Open failed pages" opened the first ten and said nothing of the others; a second click opened the same ten again.
async function openFailedPagesTests() {
  const f = browserPage();
  try {
    f.load(...COLLECTION_SCRIPTS);
    const failed = Array.from({ length: 12 }, (_, i) => ({ name: `Mod ${i}`, pageUrl: `https://www.nexusmods.com/skyrimspecialedition/mods/${i + 1}` }));
    f.w.NexusExt.UI.showRunSummary({ method: 'browser', sent: [], skipped: [], failed });
    const open = f.d.querySelector('[data-summary-open]');
    open.click();
    assert.equal(f.tabs.length, 10);
    assert.equal(open.disabled, false, 'two are left');
    open.click();
    assert.deepEqual(f.tabs, failed.map((mod) => mod.pageUrl), 'the second click opens the rest, each page once');
    assert.equal(open.disabled, true, 'and then there is nothing left to open');
  } finally { f.close(); }
}

await bulkChoicesFollowTheSearchTests();
await historyViewTests();
await dialogKeyboardTests();
await deckMenuKeyboardTests();
await modListKeyboardTests();
await deckSaysWhatHappensTests();
await countdownWaitsTests();
await ownLanguageTests();
await openFailedPagesTests();
console.log('collection panel and its dialogs: OK');
process.exit(0);
