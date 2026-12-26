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

await bulkChoicesFollowTheSearchTests();
console.log('collection panel and its dialogs: OK');
process.exit(0);
