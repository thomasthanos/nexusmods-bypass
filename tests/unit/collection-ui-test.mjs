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

await bulkChoicesFollowTheSearchTests();
await historyViewTests();
console.log('collection panel and its dialogs: OK');
process.exit(0);
