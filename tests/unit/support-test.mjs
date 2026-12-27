// Supporting the project is something a person looks for, never something they are asked: the popup and the
// collection panel stay silent however much the extension has been used. And the places to give are the
// same, letter for letter, in the popup, the README and GitHub's Sponsor button.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { browserPage, COLLECTION_SCRIPTS, read, tick } from './helpers/browser-page.mjs';

const REPO = 'https://github.com/thomasthanos/nexusmods-bypass';
const MONEY = [
  ['GitHub Sponsors', 'https://github.com/sponsors/thomasthanos'],
  ['Patreon', 'https://patreon.com/ThomasT2873'],
  ['Buy Me a Coffee', 'https://buymeacoffee.com/thomasthan2'],
  ['Ko-fi', 'https://ko-fi.com/thomasth'],
  ['PayPal', 'https://www.paypal.com/paypalme/Thomasthanos'],
  ['Revolut', 'https://revolut.me/thomas2873']
];
const STORE = {
  chrome: { id: 'chfghiknjhpcncpcjopglefnckckdlpj', name: 'Chrome Web Store', page: /^https:\/\/chromewebstore\.google\.com\/.+\/reviews$/ },
  edge: { id: 'hcjpcnajmkanhodhpkoinodjbkeolgaa', name: 'Edge Add-ons', page: /^https:\/\/microsoftedge\.microsoft\.com\// }
};

// Somebody who has used this for a year, with what 4.1.8 kept for its questions.
const HEAVY_USE = {
  nxtk_total_downloads: 2500,
  nxtk_runs_finished: 40,
  nxtk_rating_state: { done: false, cleared: 25, askedAt: 1, snoozeUntil: 1 }
};

const shown = (node) => {
  for (let el = node; el; el = el.parentElement) if (el.hidden || el.style.display === 'none') return false;
  return true;
};

async function openPopup(options = {}) {
  const f = browserPage({
    html: read('src/popup/popup.html'), url: 'https://extension.test/popup/popup.html',
    answer: (message) => (message.type === 'NDC_QUEUE_LIST' ? { ok: true, value: [] } : undefined), ...options
  });
  f.load('src/lib/shared.js', 'src/lib/report.js', 'src/popup/popup.js');
  await tick();
  return f;
}

// Links and buttons on screen that lead to a store, a star or money. The support row leads to the screen that has them.
const asks = (root) => [...root.querySelectorAll('a[href], button')].filter(shown)
  .filter((el) => /chromewebstore|microsoftedge|addons\.mozilla|sponsors|patreon|paypal|revolut|ko-fi|buymeacoffee/i.test(el.getAttribute('href') || '')
    || el.getAttribute('href') === REPO || /\b(rate|review|star)\b/i.test(el.textContent))
  .map((el) => el.textContent.trim());

async function nothingIsAskedTests() {
  const popup = await openPopup({ store: HEAVY_USE });
  try {
    assert.deepEqual(asks(popup.d.body), [], 'the popup asks for nothing after 2,500 downloads and 40 runs');
    assert.deepEqual(popup.tabs, [], 'and opens nothing by itself');
    assert.deepEqual(popup.written, [], 'and keeps no count of having asked');
  } finally { popup.close(); }

  const page = browserPage({ store: HEAVY_USE });
  try {
    page.load(...COLLECTION_SCRIPTS);
    const ndc = new page.w.NexusExt.NDC('skyrimspecialedition', 'abc');
    ndc.mods.all = Array.from({ length: 40 }, (_, i) => ({ fileId: i + 1, file: { fileId: i + 1, name: `File ${i + 1}`, mod: { modId: i + 1, name: `Mod ${i + 1}` } } }));
    ndc.mods.mandatory = ndc.mods.all;
    const deck = page.w.NexusExt.UI.createControlDeck(ndc);
    page.d.body.append(deck);
    const parts = [...deck.children];
    for (let run = 0; run < 6; run += 1) {
      ndc.ui.startDownload(40);
      ndc.ui.setProgress(40);
      ndc.ui.endDownload('finished');
      await tick();
      assert.deepEqual(asks(page.d.body), [], `run ${run + 1} ends without a question`);
      assert.deepEqual([...deck.children], parts, 'and adds nothing to the panel');
    }
    assert.deepEqual(page.written, [], 'finished runs are not counted for a question');
  } finally { page.close(); }
}

async function supportScreenTests() {
  const f = await openPopup();
  try {
    const { d } = f;
    const opener = d.getElementById('openSupport');
    const view = d.getElementById('popupSupportView');
    assert.ok(!opener.closest('[role="tabpanel"]') && shown(opener), 'the way in is there on both tabs');
    assert.equal(view.hidden, true, 'and the screen is closed until it is asked for');
    opener.click();
    assert.equal(view.hidden, false);
    assert.equal(d.getElementById('popupMainView').hidden, true);
    assert.equal(d.activeElement, d.getElementById('closeSupport'), 'the keyboard starts at Back');

    const links = [...view.querySelectorAll('a[href]')].filter(shown);
    assert.deepEqual(links.map((a) => a.textContent.trim()), [
      ...MONEY.map(([name]) => name), 'Star on GitHub', 'Send bug report', 'Contribute code or translations'
    ], 'the six services, then what costs nothing');
    const drawn = links.map((a) => a.querySelector('svg[aria-hidden="true"] path')?.getAttribute('d'));
    assert.equal(new Set(drawn).size, links.length, 'each with a picture of its own');
    for (const a of links) {
      assert.equal(a.target, '_blank', `${a.textContent.trim()} leaves the popup alone`);
      assert.match(a.rel, /noopener/);
      assert.match(a.rel, /noreferrer/);
    }
    assert.deepEqual(MONEY.map(([name]) => links.find((a) => a.textContent.trim() === name).getAttribute('href')), MONEY.map(([, href]) => href));
    const free = links.slice(MONEY.length);
    assert.equal(free[0].getAttribute('href'), REPO);
    assert.ok(fs.existsSync(new URL(free[1].getAttribute('href'), 'file:///src/popup/').pathname.slice(1)), 'a report starts on the page of the extension');
    const guide = free[2].getAttribute('href').replace(`${REPO}/blob/main/`, '');
    assert.ok(fs.existsSync(guide), `${guide} is in the repository`);
    const last = view.lastElementChild;
    assert.match(last.textContent, /completely optional/, 'and it ends by saying that all of it is optional');

    d.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.equal(view.hidden, true, 'Escape goes back');
    assert.equal(d.activeElement, opener, 'to the row that opened it');
    opener.click();
    d.getElementById('closeSupport').click();
    assert.equal(d.activeElement, opener, 'and so does Back');
    assert.deepEqual(f.tabs, [], 'no tab was opened by any of this');
  } finally { f.close(); }
}

async function reviewLinkTests() {
  for (const [options, expected] of [
    [{ id: STORE.chrome.id }, STORE.chrome],
    [{ id: STORE.edge.id }, STORE.edge],
    [{ manifest: { browser_specific_settings: { gecko: { id: 'x' } } } }, { name: 'Firefox Add-ons', page: /^https:\/\/addons\.mozilla\.org\/.+\/reviews\/$/ }],
    [{}, null]
  ]) {
    const f = await openPopup(options);
    try {
      f.d.getElementById('openSupport').click();
      const link = [...f.d.querySelectorAll('#popupSupportView a[href]')].find((a) => /Rate on/.test(a.textContent) && shown(a));
      if (!expected) {
        assert.equal(link, undefined, 'a copy that came from no store has none to be rated on');
        continue;
      }
      assert.equal(link.textContent.trim(), `Rate on ${expected.name}`);
      assert.ok(link.querySelector('svg'), 'and it keeps its picture');
      assert.match(link.getAttribute('href'), expected.page, 'a review goes to the store this copy came from');
    } finally { f.close(); }
  }
}

// GitHub's own keys take a name; the rest are whole addresses.
function sameAddressesTests() {
  const readme = new JSDOM(`<body>${read('README.md').replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>')}</body>`).window.document;
  const start = readme.getElementById('support');
  assert.ok(start, 'the README has a section to link to');
  const funding = read('.github/FUNDING.yml').replace(/^#.*$/gm, '');
  const name = (key) => funding.match(new RegExp(`^${key}: (\\S+)$`, 'm'))?.[1];
  const custom = [...funding.matchAll(/^ {2}- "([^"]+)"$/gm)].map((m) => m[1]);
  const byGithub = {
    'GitHub Sponsors': `https://github.com/sponsors/${name('github')}`,
    Patreon: `https://patreon.com/${name('patreon')}`,
    'Ko-fi': `https://ko-fi.com/${name('ko_fi')}`,
    'Buy Me a Coffee': `https://buymeacoffee.com/${name('buy_me_a_coffee')}`,
    PayPal: custom[0],
    Revolut: custom[1]
  };
  const inReadme = [...readme.querySelectorAll('a[href]')].filter((a) => start.compareDocumentPosition(a) & 4);
  for (const [label, href] of MONEY) {
    assert.equal(byGithub[label], href, `${label} in FUNDING.yml`);
    assert.equal(inReadme.find((a) => a.textContent.trim() === label)?.getAttribute('href'), href, `${label} in the README`);
  }
  assert.equal(custom.length, 2);
  for (const file of ['README.md', '.github/FUNDING.yml', 'src/popup/popup.html', 'src/popup/popup.js']) {
    assert.doesNotMatch(read(file), /patreon\.com\/cw|paypal\.me/i, `${file} has no other spelling of an address`);
  }
}

// The popup draws a button's title itself and takes the attribute away meanwhile: what it says must not go with it.
async function tooltipTests() {
  const f = await openPopup();
  try {
    f.d.getElementById('tabHelp').click();
    const button = f.d.getElementById('sendReport');
    const { title } = button;
    assert.ok(title);
    button.focus();
    assert.equal(button.hasAttribute('title'), false, 'one tooltip, not two');
    assert.equal(f.d.getElementById(button.getAttribute('aria-describedby'))?.textContent.trim(), title, 'and a screen reader still says it');
    button.blur();
    assert.equal(button.title, title);
    assert.equal(button.hasAttribute('aria-describedby'), false);
  } finally { f.close(); }
}

// Quiet links to the same README section, for somebody already in the settings or on the welcome page.
function quietLinksTests() {
  for (const file of ['src/onboarding/welcome.html', 'src/content/ui-settings.js']) {
    assert.match(read(file), /#support["'`]/, `${file} links to the README's section`);
  }
}

// U15: everybody can read the source, but the licence is no open-source licence ("source-available, NOT open source").
function licenceTests() {
  const pictures = fs.readdirSync('docs/assets').map((file) => `docs/assets/${file}`);
  for (const file of ['README.md', 'src/popup/popup.html', 'src/onboarding/welcome.html', ...pictures]) {
    assert.doesNotMatch(read(file), /open[\s-]source/i, `${file} does not call the project open source`);
  }
}

await nothingIsAskedTests();
await supportScreenTests();
await reviewLinkTests();
sameAddressesTests();
quietLinksTests();
await tooltipTests();
licenceTests();
console.log('support is offered, never asked for: OK');
process.exit(0);
