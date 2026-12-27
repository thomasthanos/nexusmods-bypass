import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

new Function(fs.readFileSync('src/lib/response-classifier.js', 'utf8'))();

// These helpers live inside the content-script IIFEs and have no runtime
// consumer outside them, so they are lifted out by source instead of widening
// the public surface just for a test.
function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} was not found — the test needs updating`);

  // Step over the parameter list first: destructured defaults contain braces.
  let cursor = source.indexOf('(', start);
  let parens = 0;
  for (; cursor < source.length; cursor += 1) {
    if (source[cursor] === '(') parens += 1;
    else if (source[cursor] === ')') {
      parens -= 1;
      if (parens === 0) break;
    }
  }

  const open = source.indexOf('{', cursor);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    else if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  return assert.fail(`${name} is unterminated`);
}

// The page UI is split between what every Nexus page loads and the bundles added when a page needs them;
// checks on its source read all of it.
const UI_SOURCES = ['src/content/ui.js', 'src/content/ui-settings.js', 'src/content/ui-collection.js', 'src/content/ui-wabbajack.js'];
const readUi = () => UI_SOURCES.map((file) => fs.readFileSync(file, 'utf8')).join('\n');

const nnw = fs.readFileSync('src/content/nnw.js', 'utf8');
const ui = readUi();

function archivedFilesUrlTests() {
  const location = { href: 'https://www.nexusmods.com/skyrim/mods/1?tab=files' };
  const buildArchivedFilesUrl = new Function('location', 'URL',
    `${extractFunction(nnw, 'buildArchivedFilesUrl')}; return buildArchivedFilesUrl;`)(location, URL);

  assert.equal(
    buildArchivedFilesUrl('https://www.nexusmods.com/skyrim/mods/1?tab=files'),
    'https://www.nexusmods.com/skyrim/mods/1?tab=files&category=archived'
  );
  assert.equal(
    buildArchivedFilesUrl('https://www.nexusmods.com/skyrim/mods/1?tab=files#file-2'),
    'https://www.nexusmods.com/skyrim/mods/1?tab=files&category=archived#file-2',
    'the category must stay in the query even when the page URL carries a fragment'
  );
  assert.equal(
    buildArchivedFilesUrl('https://www.nexusmods.com/skyrim/mods/1?tab=files&category=main'),
    'https://www.nexusmods.com/skyrim/mods/1?tab=files&category=archived',
    'an existing category must be replaced, not appended twice'
  );
  assert.equal(buildArchivedFilesUrl('http://['), '', 'an unparsable URL yields no button');
}

function fakeButton({ id = '', text = '', cardText = '', bound = false }) {
  const button = {
    id,
    textContent: text,
    dataset: bound ? { nxtkSlowBound: '1' } : {},
    closest: () => ({ textContent: cardText })
  };
  return button;
}

// Honour whatever attribute the selector excludes, so the test measures the
// production selector instead of one hard-coded in the mock.
function fakeRoot(buttons) {
  return {
    querySelectorAll: (selector) => {
      const excluded = /:not\(\[([a-z-]+)\]\)/.exec(selector)?.[1];
      if (!excluded) return buttons;
      const key = excluded.replace(/^data-/, '').replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
      return buttons.filter((button) => button.dataset[key] !== '1');
    }
  };
}

function slowDownloadButtonTests() {
  const source = `${extractFunction(nnw, 'normalizeText')}
${extractFunction(nnw, 'findSlowDownloadButtons')}
return findSlowDownloadButtons;`;
  const findSlowDownloadButtons = new Function('String', 'Array', source)(String, Array);

  const button = fakeButton({ id: 'slowDownloadButton', text: 'Please wait 5' });
  const root = fakeRoot([button]);

  assert.deepEqual(findSlowDownloadButtons(root), [], 'a countdown label is not a download button');

  // Nexus re-labels the same element once the wait is over.
  button.textContent = 'Slow download';
  assert.deepEqual(
    findSlowDownloadButtons(root),
    [button],
    'a button that becomes "Slow download" later must still be picked up'
  );

  button.dataset.nxtkSlowBound = '1';
  assert.deepEqual(findSlowDownloadButtons(root), [], 'an already bound button is not returned twice');
  assert.deepEqual(
    findSlowDownloadButtons(root, { includeBound: true }),
    [button],
    'the fallback lookup still sees bound buttons'
  );

  const unrelated = fakeButton({ text: 'Slow download', cardText: 'unrelated card' });
  assert.deepEqual(
    findSlowDownloadButtons(fakeRoot([unrelated])),
    [],
    'a "Slow download" label outside a throttled-download card is ignored'
  );
}

function dominantGameDomainTests() {
  const dominantGameDomain = new Function('String', 'Map', 'Array',
    `${extractFunction(ui, 'dominantGameDomain')}; return dominantGameDomain;`)(String, Map, Array);

  const mod = (domainName) => ({ file: { mod: { game: { domainName } } } });

  assert.equal(dominantGameDomain([]), '', 'an empty list has no game');
  assert.equal(dominantGameDomain([mod('skyrimspecialedition')]), 'skyrimspecialedition');
  assert.equal(
    dominantGameDomain([mod('site'), mod('skyrimspecialedition'), mod('skyrimspecialedition')]),
    'skyrimspecialedition',
    'the game with the most files wins, whatever the manifest order'
  );
  assert.equal(
    dominantGameDomain([mod('skyrimspecialedition'), mod('skyrimspecialedition'), mod('site')]),
    'skyrimspecialedition',
    'reordering the same modlist must not move the history bucket'
  );
  assert.equal(
    dominantGameDomain([mod('starfield'), mod('fallout4')]),
    'fallout4',
    'a tie resolves alphabetically so the bucket stays stable'
  );
  assert.equal(dominantGameDomain([mod(''), mod('valheim')]), 'valheim', 'blank domains are skipped');
}

function extractConstExpression(source, name) {
  const match = new RegExp(`const ${name} = ([^;]+);`).exec(source);
  assert.ok(match, `${name} was not found — the test needs updating`);
  return match[1];
}

function nativePassthroughTests() {
  const api = new Function(`
    const NATIVE_PASSTHROUGH_TTL_MS = ${extractConstExpression(nnw, 'NATIVE_PASSTHROUGH_TTL_MS')};
    const MAX_NATIVE_PASSTHROUGH_FILES = ${extractConstExpression(nnw, 'MAX_NATIVE_PASSTHROUGH_FILES')};
    const nativePassthroughFiles = new Map();
    const passthroughKey = ${extractConstExpression(nnw, 'passthroughKey')};
    ${extractFunction(nnw, 'allowNativeDownload')}
    ${extractFunction(nnw, 'shouldPassThroughToNative')}
    ${extractFunction(nnw, 'clearNativeDownloadPassthrough')}
    return {
      allowNativeDownload,
      shouldPassThroughToNative,
      clearNativeDownloadPassthrough,
      store: nativePassthroughFiles,
      ttl: NATIVE_PASSTHROUGH_TTL_MS,
      cap: MAX_NATIVE_PASSTHROUGH_FILES
    };
  `)();

  assert.ok(api.ttl > 0 && api.ttl <= 15 * 60 * 1000, 'the hand-back window is short-lived');
  assert.equal(api.shouldPassThroughToNative('42'), false, 'nothing is handed back by default');

  api.allowNativeDownload('42', false);
  assert.equal(api.shouldPassThroughToNative('42', false), true, 'the failed file is handed back');
  assert.equal(api.shouldPassThroughToNative(42, false), true, 'numeric and string IDs are the same file');
  assert.equal(api.shouldPassThroughToNative('43', false), false, 'other files are unaffected');
  assert.equal(api.shouldPassThroughToNative('42', true), false,
    'and only for the method that failed: a Vortex hand-off of the same file is still the extension\'s');
  api.allowNativeDownload('42', true);
  assert.equal(api.shouldPassThroughToNative('42', true), true);

  api.allowNativeDownload('', true);
  assert.equal(api.store.size, 2, 'a missing file ID is not stored');

  // An expired entry must let the extension try again: whatever blocked the
  // download (a sign-in, a moderation hold) can be resolved while the page lives.
  api.store.set('browser:42', Date.now() - 1);
  assert.equal(api.shouldPassThroughToNative('42', false), false, 'the hand-back expires');
  assert.equal(api.store.has('browser:42'), false, 'the expired entry is dropped');

  for (let index = 0; index < api.cap + 6; index += 1) api.allowNativeDownload(String(1000 + index), false);
  assert.equal(api.store.size, api.cap, 'the set cannot grow without bound');
  assert.equal(api.shouldPassThroughToNative('1000', false), false, 'the oldest entries are evicted');
  assert.equal(api.shouldPassThroughToNative(String(1000 + api.cap + 5), false), true, 'the newest is kept');

  api.clearNativeDownloadPassthrough();
  assert.equal(api.store.size, 0, 'navigating away clears every hand-back');
}

function importFileFilterTests() {
  // The list is shared with the worker and the download namer, so it comes from shared.js.
  // The picker lists every file (issue #42), so this filter is the only one.
  const shared = fs.readFileSync('src/lib/shared.js', 'utf8');
  const NXTK = {
    ARCHIVE_FILE_EXTENSIONS: new Function(`return ${extractConstExpression(shared, 'ARCHIVE_FILE_EXTENSIONS')};`)()
  };
  const api = new Function('Array', 'RegExp', 'NXTK', `
    const IMPORT_FILE_PATTERN = ${extractConstExpression(ui, 'IMPORT_FILE_PATTERN')};
    const CONTENT_ADDRESS_NAME = ${extractConstExpression(ui, 'CONTENT_ADDRESS_NAME')};
    ${extractFunction(ui, 'collectImportFileNames')}
    return { collectImportFileNames };
  `)(Array, RegExp, NXTK);

  for (const extension of ['zip', '7z', 'rar']) {
    assert.deepEqual(api.collectImportFileNames([{ name: `Mod.${extension}` }]).names, [`Mod.${extension}`], `.${extension} is taken — Nexus serves it`);
  }
  // Issue #42: what Firefox saved a newer file as in 4.0.0 and 4.0.1, a "(1)" copy too.
  assert.deepEqual(api.collectImportFileNames([
    { name: '1895579d-e5d5-4f87-9ed6-75c5fdccd000' },
    { name: '0B7A9AFF-7395-4CC8-AF40-F1DCE05808C2 (2)' },
    { name: '1895579d-e5d5-4f87-9ed6-75c5fdccd000.meta' },
    { name: '1895579d-e5d5-4f87' }
  ]).names, ['1895579d-e5d5-4f87-9ed6-75c5fdccd000', '0B7A9AFF-7395-4CC8-AF40-F1DCE05808C2 (2)'],
  'a bare uuid is a newer file Firefox saved, its sidecar and a cut one are not');

  const picked = api.collectImportFileNames([
    { name: 'Cool Mod-266-1-0.zip' },
    { name: 'Cool Mod-266-1-0.zip.meta' },
    { name: 'Other Mod-1-2.7z' },
    { name: 'Third Mod.RAR' },
    { name: 'Split Mod.part1.001' },
    { name: 'installer.exe' },
    { name: 'readme.txt' },
    { name: 'screenshot.png' },
    { name: 'no-extension' }
  ]);
  assert.deepEqual(
    picked.names,
    ['Cool Mod-266-1-0.zip', 'Other Mod-1-2.7z', 'Third Mod.RAR', 'Split Mod.part1.001', 'installer.exe'],
    'only mod files are handed to the matcher, whatever the case'
  );
  assert.equal(picked.skipped, 4, 'everything else is counted so the user can be told');

  assert.deepEqual(
    api.collectImportFileNames([{ name: 'Cut Off-7-1-0.7z', size: 0 }, { name: 'Whole-8-1-0.7z', size: 2048 }, { name: 'Listed-9-1-0.7z' }]),
    { names: ['Whole-8-1-0.7z', 'Listed-9-1-0.7z'], skipped: 1 },
    'an empty archive, which Firefox leaves when it is closed during a download, is not a downloaded mod'
  );

  assert.deepEqual(api.collectImportFileNames([]), { names: [], skipped: 0 });
  assert.deepEqual(api.collectImportFileNames(undefined), { names: [], skipped: 0 });
  assert.deepEqual(
    api.collectImportFileNames([{ name: 'a.meta' }, { name: 'b.json' }]),
    { names: [], skipped: 2 },
    'a folder of sidecars imports nothing instead of matching nothing'
  );
}

function skippedArchiveLogTests() {
  const logSkippedArchives = new Function('NXTK', 'String', 'Map', 'Set', 'Array', 'RegExp',
    `const SKIPPED_NAMES_SHOWN = ${extractConstExpression(ui, 'SKIPPED_NAMES_SHOWN')};
     ${extractFunction(ui, 'skippedBucket')}
     ${extractFunction(ui, 'logSkippedArchives')}
     return logSkippedArchives;`)(
    { t: (_key, _subs, fallback) => fallback }, String, Map, Set, Array, RegExp
  );

  const lines = [];
  const ndc = { ui: { logText: (text, type) => lines.push(`${type}|${text}`) } };

  logSkippedArchives(ndc, []);
  assert.deepEqual(lines, [], 'nothing to say when nothing was skipped');

  logSkippedArchives(ndc, [
    ...Array.from({ length: 129 }, (_, index) => ({ name: `Data_File${index}.esm`, reason: 'not-on-nexus:GameFileSource' })),
    { name: 'Mod.Organizer-2.5.2.7z', reason: 'not-on-nexus:Http' },
    { name: 'Synthesis.zip', reason: 'not-on-nexus:GitHub' },
    { name: 'AskMe.7z', reason: 'not-on-nexus:Manual' },
    { name: 'Broken.7z', reason: 'unknown-game:SomeGame' }
  ]);

  assert.equal(lines.length, 5, `a heading and one line per group (got ${lines.length})`);
  assert.match(lines[0], /^info\|Not queued here/);
  assert.match(lines[1], /^info\|· 129 come from your game install/, 'game files are named as such');
  assert.doesNotMatch(lines[1], /Data_File/, 'no point listing files nobody has to fetch');
  assert.match(lines[2], /^info\|· 2 are hosted on other sites/, 'http and github count together');
  assert.match(lines[3], /^info\|· 1 will have to be downloaded by hand.*AskMe\.7z/, 'manual work is spelled out');
  assert.match(lines[4], /^error\|· 1 could not be read by this version/, 'our own failure stands out');
  assert.match(lines[4], /unknown-game:SomeGame/, 'and keeps the detail needed to report it');

  lines.length = 0;
  logSkippedArchives(ndc, Array.from({ length: 20 }, (_, index) => ({
    name: `Manual${index}.7z`,
    reason: 'not-on-nexus:Manual'
  })));
  assert.match(lines[1], /… \+14$/, 'long name lists are capped and the remainder counted');

  for (const [reason, bucket] of [
    ['not-on-nexus:GameFileSource', 'game'],
    ['not-on-nexus:Manual', 'manual'],
    ['not-on-nexus:Http', 'other'],
    ['not-on-nexus', 'other'],
    ['unknown-game:X', 'unreadable'],
    ['incomplete-entry', 'unreadable'],
    ['duplicate-entry', 'duplicate']
  ]) {
    lines.length = 0;
    logSkippedArchives(ndc, [{ name: 'x.7z', reason }]);
    const expected = { game: /game install/, manual: /by hand/, other: /other sites/, unreadable: /could not be read/, duplicate: /listed more than once/ };
    assert.match(lines[1], expected[bucket], `${reason} belongs in the ${bucket} group`);
  }
  // A file listed twice is queued once: that is no fault of this version, so it is no error line.
  lines.length = 0;
  logSkippedArchives(ndc, [{ name: 'Twice.7z', reason: 'duplicate-entry' }]);
  assert.match(lines[1], /^info\|· 1 are listed more than once/);

  // The reasons shown before the names take places in the list, so they count against what is hidden.
  lines.length = 0;
  logSkippedArchives(ndc, Array.from({ length: 10 }, (_, index) => ({ name: `Broken${index}.7z`, reason: `unknown-game:Game${index % 3}` })));
  assert.match(lines[1], /unknown-game:Game0, unknown-game:Game1, unknown-game:Game2, Broken0\.7z, Broken1\.7z, Broken2\.7z … \+7$/,
    'three reasons and three names are shown, and the other seven names are counted');

  // The import summary says what was not queued and why, instead of calling every skip "not Nexus".
  const importSummaryLines = new Function('NXTK', 'String',
    `${extractFunction(ui, 'importSummaryLines')} return importSummaryLines;`)({ t: (_key, _subs, fallback) => fallback }, String);
  const summary = importSummaryLines({ total: 10, skipped: [
    ...Array.from({ length: 5 }, () => ({ reason: 'not-on-nexus:Http' })),
    { reason: 'duplicate-entry' }, { reason: 'unknown-game:X' }
  ] }, [1, 2, 3], 'List');
  assert.equal(summary.length, 3);
  assert.match(summary[0], /^3 of the 10 archives in List come from Nexus/);
  assert.match(summary[1], /The other 5 are not Nexus downloads/, 'only files hosted elsewhere are called that');
  assert.match(summary[2], /^2 Nexus archives were not queued/, 'a duplicate or an unknown game is counted on its own');
  assert.equal(importSummaryLines({ total: 3, skipped: [] }, [1, 2, 3], 'List').length, 1);
}

function errorDialogTests() {
  // Verbose console output is no longer a switch a reader has to find and flip:
  // the report carries its own trail, and the console stays quiet while things work.
  assert.doesNotMatch(ui, /key: 'DebugLogs'/, 'the settings dialog no longer offers the log switch');
  const nnw = fs.readFileSync('src/content/nnw.js', 'utf8');
  assert.match(nnw, /info: \(\.\.\.args\) => \{ NXTK\.noteActivity\?\.\('info', args\); if \(cfg\.DebugLogs\)/, 'info is recorded but not printed');
  assert.match(nnw, /warn: \(\.\.\.args\) => \{ NXTK\.noteActivity\?\.\('warn', args\); emitLog/, 'warn is recorded and printed');
  assert.match(nnw, /debug: \(\.\.\.args\) => \{ NXTK\.noteDebug\?\.\(args\); if \(cfg\.DebugLogs\)/,
    'debug lines reach the debug log (it keeps them only while debug logs are on) and print behind the flag');
  const shared = fs.readFileSync('src/lib/shared.js', 'utf8');
  assert.match(shared, /DebugLogs: false/, 'the stored setting stays so nothing needs migrating');
  // A rate limit, a sign-in and a Cloudflare check are Nexus asking for something,
  // not faults to file. Offering "Report a bug" for them fills the tracker.
  const footer = ui.slice(ui.indexOf('nxtk-error-footer'), ui.indexOf('nxtk-error-footer') + 900);
  assert.match(footer, /normalized\.blocking/, 'the footer must branch on the blocking flag');
  assert.match(footer, /dlgWhatDoesThisMean/, 'blocking errors get an explanation link');
  assert.match(footer, /TROUBLESHOOTING_URL/, 'pointing at the troubleshooting section');
  assert.match(footer, /data-report/, 'real failures still offer the reporter');

  const blocking = ['requires_login', 'cloudflare', 'rate_limited', 'account_suspended'];
  const errors = fs.readFileSync('src/content/errors.js', 'utf8');
  for (const code of blocking) {
    const at = errors.indexOf(`    ${code}: {`);
    assert.notEqual(at, -1, `${code} must exist`);
    const block = errors.slice(at, errors.indexOf('\n    },', at));
    assert.match(block, /blocking: true/, `${code} must stay flagged as blocking`);
  }
  for (const code of ['no_download_url', 'unsafe_download_url', 'request_failed', 'invalid_response']) {
    const at = errors.indexOf(`    ${code}: {`);
    const block = errors.slice(at, errors.indexOf('\n    },', at));
    assert.doesNotMatch(block, /blocking: true/, `${code} is a real failure and keeps the reporter`);
  }
}

// The Nexus ad timer is bypassed with a cookie, and a cookie is the one thing a
// service worker cannot write. A background collection run therefore depends on this
// tab refreshing it, so both the writer and the refresher are pinned down here.
function adTimerCookieBehaviour() {
  const nnw = fs.readFileSync('src/content/nnw.js', 'utf8');
  const body = extractFunction(nnw, 'refreshAdTimerCookie');

  const build = ({ hostname = 'www.nexusmods.com', hideAds = true } = {}) => {
    const written = [];
    let now = 1700000000000;
    const DateShim = function (value) {
      return new Date(value === undefined ? now : value);
    };
    DateShim.now = () => now;
    const factory = new Function('written', 'hostname', 'hideAds', 'DateShim', `
      const AD_TIMER_WINDOW_MS = 5 * 60 * 1000;
      const AD_TIMER_REFRESH_MS = 60 * 1000;
      let adTimerWrittenAt = 0;
      const cfg = { HidePremiumUpsells: hideAds };
      const location = { hostname };
      const document = { set cookie(value) { written.push(value); } };
      const Date = DateShim;
      ${body}
      return refreshAdTimerCookie;
    `);
    return {
      written,
      run: factory(written, hostname, hideAds, DateShim),
      advance: (ms) => { now += ms; }
    };
  };

  const off = build({ hideAds: false });
  off.run();
  assert.deepStrictEqual(off.written, [], 'with the ads setting off, no cookie is written');

  const foreign = build({ hostname: 'example.com' });
  foreign.run();
  assert.deepStrictEqual(foreign.written, [], 'the cookie is never written off Nexus');

  const nexus = build();
  nexus.run();
  assert.equal(nexus.written.length, 1, 'a Nexus page writes the cookie');
  assert.match(nexus.written[0], /^ab=0\|\d+;/, 'as ab=0 plus an elapsed stamp');
  assert.match(nexus.written[0], /domain=nexusmods\.com/);
  assert.match(nexus.written[0], /Secure/, 'and it is not sent in the clear');

  nexus.run();
  assert.equal(nexus.written.length, 1, 'repeat calls inside a minute are ignored');
  nexus.advance(30000);
  nexus.run();
  assert.equal(nexus.written.length, 1, 'still ignored half a minute in');
  nexus.advance(31000);
  nexus.run();
  assert.equal(nexus.written.length, 2, 'and refreshed once the minute is up');

  // The five minute life is shorter than a collection run, so the watchdog that polls
  // the background queue has to keep it alive or the rest of the run goes unprotected.
  const ndc = fs.readFileSync('src/content/ndc.js', 'utf8');
  assert.match(
    ndc,
    /const runWatchdog = \(\) => \{\s*NexusExt\.NNW\?\.refreshAdTimerCookie\?\.\(\);/,
    'the queue watchdog refreshes the cookie on every tick'
  );
  const upFront = ndc.replace(/\r\n/g, '\n').indexOf("NexusExt.NNW?.refreshAdTimerCookie?.();\n        watchdogTimer");
  assert.notEqual(upFront, -1, 'and once up front, before the interval is armed');
  assert.ok(upFront < ndc.indexOf('Promise.resolve(start())'), 'which must precede the start command');
}

// An archive that has to be extracted is the user's next step, not a fault, so it must not
// arrive wrapped in the failure wording that invites a bug report.
function needsExtractingIsNotAFailure() {
  const ui = readUi();
  const at = ui.indexOf("if (cause?.code === 'needs-extracting')");
  assert.notEqual(at, -1, 'the dialog separates it from a read failure');

  const block = ui.slice(at, at + 460);
  assert.match(block, /wjImportNeedsExtracting/, 'and uses its own string');
  assert.doesNotMatch(block.slice(0, block.indexOf('return;')), /wjImportFailed/,
    'never the "could not read this modlist" wording');
  assert.match(block, /return;/, 'and stops there rather than falling through');

  const catalogues = fs.readdirSync('src/_locales');
  for (const locale of catalogues) {
    const messages = JSON.parse(fs.readFileSync(`src/_locales/${locale}/messages.json`, 'utf8'));
    const entry = messages.wjImportNeedsExtracting;
    assert.ok(entry?.message, `${locale} carries the string`);
    assert.match(entry.message, /\$1/, `${locale} keeps the format placeholder`);
    assert.match(entry.message, /\.wabbajack/, `${locale} still names the file to pick`);
  }

  const importer = fs.readFileSync('src/content/wabbajack-importer.js', 'utf8');
  assert.match(importer, /error\.format = unreadable;/, 'the format is attached for the dialog');
}

// PR #22 review fixes, each pinned to the line of code that carried the bug.
function reviewFixesBehaviour() {
  const shared = fs.readFileSync('src/lib/shared.js', 'utf8');
  const { isNexusPageUrl, pageSettingsUrl } = new Function('PAGE_SETTINGS_HASH', `${extractFunction(shared, 'isNexusPageUrl')}\n${extractFunction(shared, 'pageSettingsUrl')}\nreturn { isNexusPageUrl, pageSettingsUrl };`)('#nxtk-settings');
  assert.equal(isNexusPageUrl('https://www.nexusmods.com/skyrimspecialedition/mods/1'), true);
  assert.equal(isNexusPageUrl('https://users.nexusmods.com/account'), false, 'no content script there');
  assert.equal(isNexusPageUrl('https://evil.example/nexusmods.com'), false, 'a substring is not the host');
  assert.equal(pageSettingsUrl('https://www.nexusmods.com/x/mods/1?tab=files'), 'https://www.nexusmods.com/x/mods/1?tab=files#nxtk-settings');
  assert.equal(pageSettingsUrl('https://example.com/'), 'https://www.nexusmods.com/#nxtk-settings', 'a non-Nexus tab gets the Nexus home page');
  const popup = fs.readFileSync('src/popup/popup.js', 'utf8');
  assert.doesNotMatch(popup, /createTab\('https:\/\/www\.nexusmods\.com'\);\s*\n\s*\}\s*\n\s*\}\);/, 'Page settings no longer opens a bare home page');
  assert.match(fs.readFileSync('src/content/main.js', 'utf8'), /location\.hash !== NXTK\.PAGE_SETTINGS_HASH/);

  const popupCss = fs.readFileSync('src/popup/popup.css', 'utf8');
  assert.doesNotMatch(popupCss, /font:[^;]*\S\s+inherit\b/, 'inherit cannot sit inside the font shorthand');
  assert.doesNotMatch(popupCss, /\.popup-bug-btn/, 'dead button rules removed');

  const css = fs.readFileSync('src/content/content-styles.css', 'utf8');
  for (const match of css.matchAll(/^\s+min-width:\s*(\d{3,})px/gm)) {
    assert.ok(Number(match[1]) < 200, `a fixed min-width of ${match[1]}px overflows at high zoom; use min(…, 100vw - …)`);
  }
  const z = (selector) => Number(css.match(new RegExp(`${selector.replace(/[#.]/g, '\\$&')} \\{[^}]*?z-index: (\\d+)`))?.[1]);
  assert.ok(z('#nxtk-dropdown-portal') > z('.nxtk-settings-fab'), 'menus open above the settings button');
  assert.ok(z('#nxtk-dropdown-portal') < 999999, 'and below modals');

  const ndc = fs.readFileSync('src/content/ndc.js', 'utf8');
  const rate = ndc.slice(ndc.indexOf("if (error.code === 'rate_limited') {"));
  assert.ok(rate.indexOf('if (attempt >= attempts) return result;') < rate.indexOf("'logBackingOff'"),
    '"Backing off" is only logged when the attempt really waits');
  assert.match(rate.slice(0, 400), /error\.retryAfterSeconds/, 'Retry-After also comes from the error');
  assert.match(ndc, /TS\('logRetryingAttempt'/, 'the retry line is translated');
  assert.doesNotMatch(ndc, /— retrying \(attempt \$\{attempt \+ 1\}\) \$\{`/, 'no hard-coded English retry line');
  assert.match(ndc, /logVortexHandoffSummary/, 'a Vortex run ends by saying hand-offs are unconfirmed');
  assert.match(ndc, /\(adopted \? 0 : Number\(sizesKb\[queueIndex - 1\]\)/, 'an adopted job never borrows this tab\'s sizes');
  assert.match(ndc, /method: this\.claimMethod\(\)/, 'claims say which method the run uses');

  const background = fs.readFileSync('src/background.js', 'utf8');
  assert.match(background, /itemState: 'complete',\s*itemSizeKb: item\.sizeKb/, 'the worker names the finished file\'s size');

  const errors = fs.readFileSync('src/content/errors.js', 'utf8');
  const errorContext = vm.createContext({ URL });
  vm.runInContext(fs.readFileSync('src/lib/shared.js', 'utf8'), errorContext);
  const buildError = new Function('DEFINITIONS', 'NXTK', `${extractFunction(errors, 'buildError')}\nreturn buildError;`)({ rate_limited: { userMessage: 'x', recovery: 'y' }, request_failed: { userMessage: 'x', recovery: 'y' } }, errorContext.NXTK);
  assert.equal(buildError('rate_limited', { retryAfterSeconds: 90 }).retryAfterSeconds, 90, 'normalize keeps Retry-After');
  assert.equal(buildError('rate_limited', {}).retryAfterSeconds, null);

  const ui = readUi();
  assert.match(ui, /toLocaleDateString\(NXTK\.uiLocale/, 'the midnight line uses the UI language');
  for (const locale of fs.readdirSync('src/_locales')) {
    const messages = JSON.parse(fs.readFileSync(`src/_locales/${locale}/messages.json`, 'utf8'));
    for (const key of ['btnStateSendingVortex', 'btnGithubReport', 'btnGithubReportTip', 'logRetryingAttempt', 'logVortexHandoffSummary']) {
      assert.ok(messages[key]?.message, `${locale} has ${key}`);
    }
    for (const key of ['btnReportBug', 'btnCopyReport']) assert.equal(messages[key], undefined, `${locale} drops unused ${key}`);
  }
}

// The remaining-time figure is the one number in the deck a user will plan around, so it
// has to come from measurement and say nothing at all until there is something to measure.
function queueEtaBehaviour() {
  const shared = fs.readFileSync('src/lib/shared.js', 'utf8');
  const body = extractFunction(shared, 'createQueueEta');
  const ndc = fs.readFileSync('src/content/ndc.js', 'utf8');
  assert.match(ndc, /NXTK\.createQueueEta\(sizesKb, \{ fallbackMBps: this\.resolveDownloadSpeed\(\)\.speed \}\)/,
    'the queue uses the shared estimator with the configured speed as fallback');

  const build = (sizesKb, options = {}) => {
    let now = 0;
    const factory = new Function('sizes', 'options', `
      const ETA_LARGE_BYTES = 1024 * 1024;
      ${body}
      return createQueueEta(sizes, options);
    `);
    return { eta: factory(sizesKb, { ...options, now: () => now }), at: (ms) => { now = ms; } };
  };

  // The reported bug: 1975 small files at about one a second showed "17645:01:37".
  // Per-file latency must win over bytes/second for latency-bound files.
  const many = build(Array.from({ length: 1975 }, () => 200));
  for (let index = 0; index < 19; index += 1) {
    many.at(index * 1000);
    many.eta.itemStarted();
    many.at(index * 1000 + 900);
    many.eta.itemCompleted(index);
  }
  const left = many.eta.remainingSeconds(19, 1975);
  assert.ok(left > 25 * 60 && left < 40 * 60, `1956 one-second files are about half an hour, got ${left}s`);

  const formatEta = new Function(`
    ${extractFunction(shared, 'formatUnit')}
    ${extractFunction(shared, 'formatEta')}
    return formatEta;
  `)();
  assert.equal(formatEta(7 * 86400 + 8 * 3600 + 100, 'en'), '7d 8h');
  assert.equal(formatEta(3 * 3600 + 12 * 60 + 5, 'en'), '3h 12m');
  assert.equal(formatEta(45 * 60, 'en'), '45m');
  assert.equal(formatEta(30, 'en'), '30s');
  assert.equal(formatEta(0, 'en'), '0s');
  const formatBytes = new Function(`${extractFunction(shared, 'formatBytes')}\nreturn formatBytes;`)();
  assert.equal(formatBytes(12.4 * 1024 * 1024, 'en'), '12.4 MB');
  assert.equal(formatBytes(512, 'en'), '512 B');
  assert.equal(formatBytes(3 * 1024 ** 3, 'en'), '3.0 GB');
  for (const locale of fs.readdirSync('src/_locales')) {
    const messages = JSON.parse(fs.readFileSync(`src/_locales/${locale}/messages.json`, 'utf8'));
    assert.match(messages.logCompletedSize?.message || '', /\$NAME\$[\s\S]*\$SIZE\$/, `${locale} has the sized completed line`);
  }

  const TEN_MB_KB = 10 * 1024;

  const nothingYet = build([TEN_MB_KB, TEN_MB_KB, TEN_MB_KB]);
  assert.equal(nothingYet.eta.remainingSeconds(0, 3), 0, 'no estimate before a file has finished');
  nothingYet.at(0);
  nothingYet.eta.itemStarted();
  assert.equal(nothingYet.eta.remainingSeconds(0, 3), 0, 'and none while the first file is still running');

  // 10 MB in 5 s is 2 MB/s, so the two files left are ten seconds of transfer.
  const run = build([TEN_MB_KB, TEN_MB_KB, TEN_MB_KB]);
  run.at(0);
  run.eta.itemStarted();
  run.at(5000);
  run.eta.itemCompleted(0);
  assert.equal(Math.round(run.eta.remainingSeconds(1, 3)), 10, 'measured throughput drives the estimate');

  // A second file, started a second after the first finished: that gap is the link
  // resolve, and it is charged to every file still to come.
  run.at(6000);
  run.eta.itemStarted();
  run.at(11000);
  run.eta.itemCompleted(1);
  assert.equal(Math.round(run.eta.remainingSeconds(2, 3)), 6,
    'five seconds of transfer plus the one second gap the queue really spends');

  // A pause makes the sample meaningless, so it is dropped rather than averaged in.
  run.at(12000);
  run.eta.itemStarted();
  run.eta.spoil();
  run.at(300000);
  run.eta.itemCompleted(2);
  assert.equal(Math.round(run.eta.remainingSeconds(2, 3)), 6,
    'a paused file does not drag the average down');

  // A file the collection page gave no size for is charged the average of the known ones.
  const mixed = build([TEN_MB_KB, 0, TEN_MB_KB]);
  mixed.at(0);
  mixed.eta.itemStarted();
  mixed.at(5000);
  mixed.eta.itemCompleted(0);
  assert.equal(Math.round(mixed.eta.remainingSeconds(1, 3)), 10,
    'an unknown size counts as an average one rather than as nothing');

  const noSizes = build([0, 0, 0]);
  noSizes.at(0);
  noSizes.eta.itemStarted();
  noSizes.at(5000);
  noSizes.eta.itemCompleted(0);
  assert.equal(noSizes.eta.remainingSeconds(1, 3), 0,
    'with no size anywhere there is nothing to claim');

  const ui = readUi();
  const setter = ui.slice(ui.indexOf('ui.setTimeLeft = (seconds)'));
  assert.match(setter.slice(0, 420), /row\.hidden = true;/, 'zero hides the row instead of showing 0s');
  assert.match(setter.slice(0, 620), /deckTimeLeft/, 'and the text is translated');
  assert.match(ui, /ui\.endDownload = \(outcome = 'finished'\) => \{\s*ui\.setTimeLeft\?\.\(0\);/,
    'a finished run stops claiming a remaining time');

  for (const locale of fs.readdirSync('src/_locales')) {
    const messages = JSON.parse(fs.readFileSync(`src/_locales/${locale}/messages.json`, 'utf8'));
    assert.match(messages.deckTimeLeft?.message || '', /\$1/, `${locale} keeps the duration placeholder`);
  }
}

// A rating can only be left on the listing a copy was installed from. Each store issues
// its own extension id, so the id decides — not the browser, which was the old guess and
// sent every Edge user to the Edge listing even when their copy came from Chrome's.
function storeListingBehaviour() {
  const shared = fs.readFileSync('src/lib/shared.js', 'utf8');
  const body = extractFunction(shared, 'getStoreListing');
  const listings = extractConstExpression(shared, 'STORE_LISTINGS');

  const resolve = ({ id, gecko = false, ua = '' }) => {
    const factory = new Function('id', 'gecko', 'userAgent', `
      const STORE_LISTINGS = ${listings};
      const chrome = {
        runtime: {
          id,
          getManifest: () => (gecko ? { browser_specific_settings: { gecko: { id: 'x' } } } : {})
        }
      };
      const navigator = { userAgent };
      ${body}
      return getStoreListing();
    `);
    return factory(id, gecko, ua);
  };

  const chromeId = 'chfghiknjhpcncpcjopglefnckckdlpj';
  const edgeId = 'hcjpcnajmkanhodhpkoinodjbkeolgaa';

  const onChrome = resolve({ id: chromeId });
  assert.equal(onChrome.name, 'Chrome Web Store');
  assert.match(onChrome.reviewUrl, /^https:\/\/chromewebstore\.google\.com\//);

  // The whole point: an Edge browser running a Chrome Web Store copy is sent to Chrome.
  const chromeCopyInEdge = resolve({ id: chromeId, ua: 'Mozilla/5.0 Chrome/140 Edg/140' });
  assert.equal(chromeCopyInEdge.name, 'Chrome Web Store',
    'the browser does not override where the copy came from');

  const onEdge = resolve({ id: edgeId, ua: 'Mozilla/5.0 Chrome/140 Edg/140' });
  assert.equal(onEdge.name, 'Edge Add-ons');
  assert.match(onEdge.reviewUrl, /^https:\/\/microsoftedge\.microsoft\.com\//);

  // And an Edge Add-ons copy running in plain Chrome still belongs to Edge.
  assert.equal(resolve({ id: edgeId, ua: 'Mozilla/5.0 Chrome/140' }).name, 'Edge Add-ons');

  const firefox = resolve({ id: 'anything', gecko: true });
  assert.equal(firefox.name, 'Firefox Add-ons');
  assert.match(firefox.reviewUrl, /^https:\/\/addons\.mozilla\.org\//);

  // An unpacked copy has an id of its own; the primary listing is the sane default.
  assert.equal(resolve({ id: 'abcdefghijklmnopabcdefghijklmnop' }).name, 'Chrome Web Store');
  assert.equal(resolve({ id: '', ua: 'Mozilla/5.0 Edg/140' }).name, 'Chrome Web Store',
    'a missing id never matches a listing by accident');

  // The ids in the review links must be the ids being matched, or the match is decorative.
  for (const [key, storeId] of [['chromewebstore', chromeId], ['microsoftedge', edgeId]]) {
    const listing = Object.values(JSON.parse(JSON.stringify(
      new Function(`return ${listings};`)()
    ))).find((entry) => entry.reviewUrl.includes(key));
    assert.equal(listing.id, storeId, `${key}: the matched id is the one in its own url`);
    assert.ok(listing.reviewUrl.includes(storeId), `${key}: url and id agree`);
  }

  assert.doesNotMatch(body, /navigator|userAgent|Edg/,
    'no user-agent sniffing is left in the decision');

  // Both surfaces ask through one helper, so the listing and its wording are pinned there once.
  const prompt = extractFunction(shared, 'prepareRatingPrompt');
  assert.match(prompt, /getStoreListing\(\)/, 'the ask uses the resolved listing');
  assert.match(prompt, /ratingCta/, 'and names the store in the link');

  const ui = readUi();
  const popup = fs.readFileSync('src/popup/popup.js', 'utf8');
  for (const [label, source] of [['deck', ui], ['popup', popup]]) {
    assert.match(source, /NXTK\.prepareRatingPrompt\((\{ includeRuns: true \})?\)/, `${label}: asks through the shared helper`);
    assert.match(source, /prompt\.listing\.reviewUrl/, `${label}: links to the resolved listing`);
  }
  assert.match(ui, /stars\.setAttribute\('aria-hidden', 'true'\)/, 'deck: the stars are decoration, not a control');
  assert.match(fs.readFileSync('src/popup/popup.html', 'utf8'), /id="ratingStars" aria-hidden="true"/,
    'popup: the stars are decoration, not a control');

  for (const locale of fs.readdirSync('src/_locales')) {
    const messages = JSON.parse(fs.readFileSync(`src/_locales/${locale}/messages.json`, 'utf8'));
    assert.match(messages.ratingCta?.message || '', /\$1/, `${locale} keeps the store placeholder`);
  }
}

// Browser-action popups are sized from their document. A viewport-relative cap on the root creates a
// feedback loop while Chromium is measuring it: the provisional narrow viewport clamps the requested
// width, so the popup can settle as a tall strip instead of the intended panel.
// On a phone the browser's toolbar collapses as the page scrolls, and 100vh is the height without it:
// a page or panel sized by it runs under the toolbar. Each one also says 100dvh, after the vh line that
// older browsers keep.
function viewportHeightTests() {
  for (const [file, pattern] of [
    ['src/onboarding/welcome.css', /min-height: 100vh;\s*min-height: 100dvh;/],
    ['src/debug-page/debug.css', /height: calc\(100vh - 230px\);\s*height: calc\(100dvh - 230px\);/],
    ['src/content/content-styles.css', /max-height: calc\(100vh - 24px\);\s*max-height: calc\(100dvh - 24px\);/]
  ]) {
    assert.match(fs.readFileSync(file, 'utf8'), pattern, `${file} follows the visible height on a phone`);
  }
}

function popupSizingTests() {
  const css = fs.readFileSync('src/popup/popup.css', 'utf8');
  assert.match(css, /html, body\s*\{[^}]*\bwidth:\s*380px;/s,
    'the popup root requests its full panel width');
  assert.doesNotMatch(css, /html, body\s*\{[^}]*\bmax-width:\s*100vw;/s,
    'the popup root width is not clamped to Chromium\'s provisional viewport');
}

function downloadDoctorRemovedTests() {
  assert.equal(fs.existsSync('src/download-doctor.js'), false,
    'the Download Doctor runtime is not shipped');
  for (const file of [
    'src/background.js',
    'src/lib/shared.js',
    'src/content/ui-settings.js',
    'src/popup/popup.html',
    'src/popup/popup.js',
    'src/popup/popup.css',
    'tools/build-zip.mjs'
  ]) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /download[ -]?doctor|DoctorDownloads|DOCTOR_/i,
      `${file} has no Download Doctor integration left`);
  }
  for (const locale of fs.readdirSync('src/_locales')) {
    const messages = fs.readFileSync(`src/_locales/${locale}/messages.json`, 'utf8');
    assert.doesNotMatch(messages, /"(?:toggleDoctor|doctor[A-Z]|setDoctor)/,
      `${locale} has no Download Doctor locale keys left`);
  }
}

// The phrases that mean "this mod is gone" are read from the whole page, description and
// changelog included. An author writing about some other mod being pulled must not get their
// own live mod refused, and a mod that really is gone must still be recognised.
function modUnavailableTests() {
  const errors = fs.readFileSync('src/content/errors.js', 'utf8');
  const classify = extractFunction(errors, 'classifyContent');

  const run = (html) => {
    const factory = new Function('html', `
      const create = (code, extra) => ({ code, ...extra });
      const isLiveDocumentSignedIn = () => false;
      const MAX_CLASSIFY_CHARS = 200000;
      const safeUrl = (u) => String(u || '');
      ${classify}
      return classifyContent(html, { status: 200 });
    `);
    return factory(html);
  };

  const signedIn = '<a href="/auth/sign_out">Log out</a>';
  const fileControl = '<a data-download-url="https://premium-files.nexus-cdn.com/x.zip">Download</a>';

  // A live file page whose description talks about another mod being pulled.
  for (const description of [
    'The original version of this mod has been removed by its author, so I reuploaded it here.',
    'Note: this file has been removed from the old page, grab it here instead.',
    'this mod is archived, use the new one linked below',
    'This mod has hidden requirements — read the description before installing.',
    'the predecessor mod is no longer available anywhere'
  ]) {
    const page = `<html><body>${signedIn}<div class="mod-description">${description}</div>${fileControl}</body></html>`;
    const verdict = run(page);
    assert.notEqual(verdict?.code, 'mod_unavailable',
      `a live page offering a file is not refused for: ${description.slice(0, 48)}`);
  }

  // The real thing: the phrase, and no download control anywhere.
  for (const phrase of [
    'This mod has been set to hidden',
    'The author has hidden this mod',
    'This mod has been removed',
    'This file has been removed'
  ]) {
    const page = `<html><body>${signedIn}<h1>Not available</h1><p>${phrase}</p></body></html>`;
    const verdict = run(page);
    assert.equal(verdict?.code, 'mod_unavailable', `still recognised: ${phrase}`);
    assert.match(verdict.technicalMessage, /hidden\/removed mod page markup: "/,
      'and the report names which phrase matched');
  }

  // Which phrase it was has to reach the report, or the next case is guesswork again.
  const named = run(`<html><body>${signedIn}<p>this mod has been set to hidden</p></body></html>`);
  assert.match(named.technicalMessage, /this mod has been set to hidden/, 'the phrase is quoted');

  // Each corroborating marker on its own is enough to keep a live page.
  for (const marker of [
    '<a data-download-url="https://x/y.zip">go</a>',
    '<input id="dl_link" value="https://x/y.zip">',
    "<input id='dl_link' value='https://x/y.zip'>",
    '<a href="/file?nmm=1">vortex</a>'
  ]) {
    const page = `<html><body>${signedIn}<p>this mod has been removed</p>${marker}</body></html>`;
    assert.notEqual(run(page)?.code, 'mod_unavailable', `kept live by: ${marker.slice(0, 40)}`);
  }

  const sharedClassifier = globalThis.NXTKResponseClassifier.classify;
  assert.equal(sharedClassifier({ text: '<p>This mod has been removed</p>' })?.code,
    'mod_unavailable', 'shared classifier: refuses a gone mod');
  assert.equal(sharedClassifier({ text: '<p>This mod has been removed</p><a data-download-url="x">d</a>' }),
    null, 'shared classifier: keeps a page that still offers a file');

  // What Nexus serves in place of a mod it will not show, as fetched on 2026-09-17. "Removed by author"
  // is residentevilrequiem/mods/972?file_id=2576 from bug report #7, which ended as no_download_url.
  const notice = (title, paragraph) => '<div id="Notice6293" class="info warning clearfix site-notice " style="">'
    + ' <svg class="icon icon-info info-white"> <use xlink:href="/assets/images/icons/icons.svg#icon-info"></use> </svg>'
    + ` <div class="info-content"> <h3 id="Notice6293-title">${title}</h3>`
    + ` <p id="Notice6293-paragraph"> ${paragraph} </p> </div> </div>`;
  const signOutForm = '<form action="https://users.nexusmods.com/auth/sign_out"><button type="submit" role="link">Sign out</button></form>';
  const noticePage = (body, head = '') => `<html><head>${head}</head><body>${signOutForm}`
    + `<div class="wrapper" id="mainContent">${body}</div></body></html>`;
  const removedByAuthor = notice('Removed by author', 'The mod you were looking for was removed by its author');

  for (const [title, paragraph] of [
    ['Removed by author', 'The mod you were looking for was removed by its author'],
    ['Removed by staff', 'The mod you were looking for was removed by a member of staff'],
    ['Hidden mod', 'This mod has been set to hidden<br><br><p><b>Hidden at 03 Aug 2023, 10:26AM by <a href="/users/1">someone</a></b> for the following reason: unsupported</p>'],
    ['Not published', 'The author of this mod has not published it yet'],
    ['Not found', "The mod you were looking for couldn't be found"]
  ]) {
    const verdict = run(noticePage(notice(title, paragraph)));
    assert.equal(verdict?.code, 'mod_unavailable', `a "${title}" page is refused`);
    assert.match(verdict.technicalMessage, new RegExp(`hidden/removed mod page markup: "${title}" notice`),
      'and the report names the notice');
  }

  const longHead = `<script>${'x'.repeat(globalThis.NXTKResponseClassifier.MAX_CLASSIFY_CHARS + 50000)}</script>`;
  assert.equal(run(noticePage(removedByAuthor, longHead))?.code, 'mod_unavailable',
    'a notice after a long page head is still read');

  assert.equal(run(noticePage(notice('Adult content disabled',
    'This page is hidden because adult content is turned off in your preferences<br /><a href="https://next.nexusmods.com/settings/content-blocking" class="btn btn-primary">View adult content preferences</a>'))),
  null, 'hidden adult content is a preference, not a gone mod');

  // The notice's words written as page text, and anything said above or inside a mod the page still
  // renders, refuse nothing. A mod page fetched for its link carries none of the file-offer markers.
  const renderedMod = (description) => '<section id="section" class="modpage" data-game-id="8863"  data-mod-id="55">'
    + `<div class="mod_description_container">${description}</div></section>`;
  for (const [label, page] of [
    ['the notice quoted as text', noticePage('<h3>Removed by author</h3><p>The mod you were looking for was removed by its author</p>')],
    ['a notice above a rendered mod', noticePage(removedByAuthor + renderedMod('A mod.'))],
    ['a hidden-mod notice above a rendered mod', noticePage(notice('Hidden mod', 'This mod has been set to hidden') + renderedMod('A mod.'))],
    ['a description that says a mod was removed', noticePage(renderedMod('The old version of this mod has been removed, so use this one.'))]
  ]) {
    assert.equal(run(page), null, `not refused: ${label}`);
  }

  const { unavailableNotice } = globalThis.NXTKResponseClassifier;
  assert.equal(unavailableNotice('<h3 id="Notice1-title">Removed by author</h3>'), '"Removed by author" notice');
  assert.equal(unavailableNotice('<h3 id="Notice1-title">Error</h3>'), '', 'another notice is not a gone mod');
  assert.equal(unavailableNotice('<h3 class="Notice1-title">Removed by author</h3>'), '', 'nor a heading that only looks like one');
  assert.equal(unavailableNotice('<h3 id="Notice1-title"><font>Удалено автором</font></h3>'), '',
    'a title the browser translated is not read');
}

// E-0jjutro / E-1bwikgk / E-1hmdsrg (91 reports, 3.3.1–3.3.6): what a file page says when it cannot give a
// link, as Nexus served it on 2026-11-01 (readyornot/mods/4212, skyrimspecialedition/mods/266).
//  - Signed out, the download card has no user-is-logged-in="true" and carries the account gate
//    (dl-gate-variant). The page still has a sign-out path in its scripts and the main file's ?nmm=1
//    route in <mod-download-modal file="…">, which read as a session and a file offer: the reports said
//    "no Vortex link" (83 times) where Nexus had answered a signed-out visitor.
//  - A file the mod no longer has is an "Error" notice reading "Object not found.", with no card, inside
//    the mod's own page.
//  - A file under moderation is a moderation notice with no card.
function downloadCardTests() {
  const classify = globalThis.NXTKResponseClassifier.classify;
  const scripts = '<script>window.config = { signOutUrl: "https://users.nexusmods.com/auth/sign_out" };</script>';
  const modal = '<mod-download-modal file="{&quot;name&quot;:&quot;Main&quot;,&quot;uid&quot;:18060337510688,&quot;vortexDownloadUrl&quot;:&quot;https://www.nexusmods.com/api/files/18060337510688/download?nmm=1&quot;}"></mod-download-modal>';
  const card = (attributes) => `<mod-file-download file-id="29928" game-id="4205" user-is-premium="false" is-nmm-download="true" ${attributes}></mod-file-download>`;
  const page = (body) => `<html><head>${scripts}</head><body><div id="mainContent"><section id="section" data-game-id="4205">${modal}${body}</section></div></body></html>`;
  const nxm = 'nxm://readyornot/mods/4212/files/29928?key=k&amp;expires=1&amp;user_id=2';

  const signedOut = classify({ text: page(card('dl-gate-variant="a" download-url=""')) });
  assert.equal(signedOut?.code, 'requires_login', 'a card for a signed-out visitor asks for a sign-in');
  assert.match(signedOut.reason, /download card/, 'and says how it knew');
  assert.equal(classify({ text: page(card('dl-gate-variant="b" download-url="#ERROR-download-location-not-found" is-nmm-download="false"')) })?.code,
    'requires_login', 'for a browser download too');
  for (const [label, attributes] of [
    ['a signed-in Vortex card', `user-is-logged-in="true" download-url="${nxm}"`],
    ['a signed-in manual card, whose link the page asks for later', 'user-is-logged-in="true" download-url="#ERROR-download-location-not-found"'],
    // Each signal alone proves nothing: if Nexus renames one, a signed-in download must still go ahead.
    ['a card that says signed in beside a gate', `user-is-logged-in="true" dl-gate-variant="a" download-url="${nxm}"`],
    ['a card with neither signal', 'download-url=""']
  ]) {
    assert.equal(classify({ text: page(card(attributes)) }), null, `not refused: ${label}`);
  }

  const notice = (title, rest) => `<div id="Notice9003" class="info warning clearfix site-notice col-1-1"><div class="info-content"><h3 id="Notice9003-title">${title}</h3> ${rest} </div></div>`;
  const gone = classify({ text: page(notice('Error', 'Object not found.')) });
  assert.equal(gone?.code, 'file_not_found', 'a file the mod no longer has is not found');
  assert.match(gone.reason, /Object not found/);
  assert.equal(classify({ text: page(notice('Error', 'Something else went wrong.')) }), null, 'another error notice is not');
  assert.equal(classify({ text: page(notice('Error', 'Object not found.') + card(`user-is-logged-in="true" download-url="${nxm}"`)) }), null,
    'nor one beside a card that offers the file');

  const held = classify({ text: page(notice('File under moderation', 'This file is being checked by our moderators.')) });
  assert.equal(held?.code, 'moderation_hold', 'a file under moderation is held');
  assert.equal(classify({ text: page(notice('File under moderation', 'Checked.') + card(`user-is-logged-in="true" download-url="${nxm}"`)) }), null,
    'unless the card still offers it');

  // Diagnostics #4, #5, #7 (4.0–4.1.1, Opera and Chrome): "HTML page; file-safety notice; no link in it" and
  // "removed-or-hidden notice; metadata only for other files". Nexus put a notice where the file's card would
  // be, the dialog showed it, and the run still ended as "no link" and was reported as a fault. The reports
  // carry the kind only (download-url-parser.js noticeKinds), so these read the notice the same way.
  const filePage = 'https://www.nexusmods.com/readyornot/mods/4212?tab=files&file_id=29928&nmm=1';
  const onFilePage = (body) => classify({ text: page(body), finalUrl: filePage });
  for (const [label, title, rest] of [
    ['a notice titled for the virus scan', 'File quarantined', 'Our scan found a problem.'],
    ['a warning whose sentence names malware', 'Warning', 'This file has been flagged as potentially harmful (malware).'],
    ['an unsafe-file notice', 'Unsafe file', 'This file is not available.']
  ]) {
    const flagged = onFilePage(notice(title, rest));
    assert.equal(flagged?.code, 'file_flagged', `${label}: Nexus is holding the file back`);
    assert.match(flagged.reason, /virus-scan notice/);
    assert.equal(onFilePage(notice(title, rest) + card(`user-is-logged-in="true" download-url="${nxm}"`)), null,
      `${label}: not while the card still offers the file`);
    assert.equal(classify({ text: page(notice(title, rest)), finalUrl: 'https://www.nexusmods.com/readyornot/mods/4212' }), null,
      `${label}: not on a mod page, which has no card to miss`);
  }
  for (const [label, title, rest] of [
    ['an error notice saying the file was removed', 'Error', 'This file has been removed by its author.'],
    ['a notice titled for a hidden file', 'File hidden', 'The author has hidden this file.']
  ]) {
    assert.equal(onFilePage(notice(title, rest))?.code, 'file_not_found', `${label} is a file that is gone`);
    assert.equal(onFilePage(notice(title, rest) + card(`user-is-logged-in="true" download-url="${nxm}"`)), null,
      `${label}: not beside a card that offers it`);
  }
  // A site-wide notice before the file's own one is passed over; one that says nothing about the file is not a verdict.
  const maintenance = notice('Scheduled maintenance', 'Some features may be slow tonight.');
  assert.equal(onFilePage(maintenance + notice('Virus scan', 'Quarantined.'))?.code, 'file_flagged');
  assert.equal(onFilePage(maintenance), null, 'a maintenance notice alone says nothing about the file');
  assert.equal(onFilePage(notice('Adult content disabled', 'This page is hidden because adult content is turned off.')), null,
    'hidden adult content is a preference here too, read before "hidden" as the report reads it');
}

// Bug report #7: a file page of a mod its author had removed started a download on its own, found no link,
// and offered Retry under "check that you are signed in", while the page itself said the mod was removed.
function unavailableModPageTests() {
  const autoStart = extractFunction(nnw, 'autoStartDownload');
  const check = autoStart.indexOf('unavailableModNotice()');
  assert.ok(check !== -1 && check < autoStart.indexOf('runDownload('), 'the page is read before anything is requested');
  assert.ok(autoStart.indexOf('lastAutoStartHref = autoStartKey') < check, 'once per address, so the trail says it once');

  const title = (text) => ({ outerHTML: `<h3 id="Notice6293-title">${text}</h3>` });
  const read = ({ section = false, titles = [] } = {}) => {
    const document = {
      getElementById: (id) => (id === 'section' && section ? {} : null),
      querySelectorAll: (selector) => {
        assert.equal(selector, 'h3[id^="Notice"][id$="-title"]', 'only notice titles are read');
        return titles;
      }
    };
    return new Function('document', `${extractFunction(nnw, 'unavailableModNotice')}; return unavailableModNotice();`)(document);
  };

  assert.equal(read({ titles: [title('Removed by author')] }), '"Removed by author" notice', 'the page from the report');
  assert.equal(read({ titles: [title('Hidden mod')] }), '"Hidden mod" notice');
  assert.equal(read(), '', 'an ordinary file page has no notice');
  assert.equal(read({ titles: [title('Adult content disabled')] }), '', 'hidden adult content still gets its try');
  assert.equal(read({ section: true, titles: [title('Hidden mod')] }), '', 'a notice above a rendered mod stops nothing');
  assert.equal(read({ titles: [{ outerHTML: '<h3 id="Notice1-title"><font>Удалено автором</font></h3>' }] }), '',
    "a translated title is left to the request, which reads Nexus's own answer");
}

// These three verdicts stop the queue and tell the reader their account or their connection is
// the problem, so a phrase in a mod description must never be enough to reach them.
function blockingVerdictTests() {
  const errors = fs.readFileSync('src/content/errors.js', 'utf8');
  const classify = extractFunction(errors, 'classifyContent');
  const run = (html) => new Function('html', `
    const create = (code, extra) => ({ code, ...extra });
    const isLiveDocumentSignedIn = () => false;
    const MAX_CLASSIFY_CHARS = 200000;
    const safeUrl = (u) => String(u || '');
    ${classify}
    return classifyContent(html, { status: 200 });
  `)(html);

  const signedIn = '<a href="/auth/sign_out">Log out</a>';
  const fileControl = '<a data-download-url="https://premium-files.nexus-cdn.com/x.zip">Download</a>';

  // Ordinary description text on a working page.
  const innocent = [
    ['just a moment', 'Wait just a moment for the plugin to initialise.'],
    ['temporarily suspended', 'Updates are temporarily suspended while I rebuild the meshes.'],
    ['too many requests', 'The old mirror died from too many requests, so use this one.']
  ];
  for (const [phrase, description] of innocent) {
    const page = `<html><body>${signedIn}<div class="mod-description">${description}</div>${fileControl}</body></html>`;
    const verdict = run(page);
    assert.equal(verdict, null, `"${phrase}" in a description does not stop the queue`);
  }

  // The same phrase where there is no Nexus page around it.
  assert.equal(run('<html><head><title>Just a moment...</title></head><body></body></html>')?.code,
    'cloudflare', 'a bare challenge page is still caught');
  assert.equal(run('<html><body><h1>Account temporarily suspended</h1></body></html>')?.code,
    'account_suspended', 'a real suspension notice is still caught');
  assert.equal(run('<html><body><p>Too many requests</p></body></html>')?.code,
    'rate_limited', 'a real rate-limit notice is still caught');

  // The markers that cannot occur in ordinary page text are still trusted on their own, even
  // on a page that otherwise looks normal — a challenge can be injected into anything.
  for (const marker of [
    '<div id="challenge-form"></div>',
    '<script src="/cdn-cgi/challenge-platform/h/g/orchestrate/chl_page/v1?ray=1"></script>',
    '<div class="cf-chl-interstitial"></div>',
    '<script>(function(){window._cf_chl_opt = {cvId: \'3\'};}());</script>',
    '<title>Attention Required! | Cloudflare</title>'
  ]) {
    const page = `<html><body>${signedIn}${fileControl}${marker}</body></html>`;
    assert.equal(run(page)?.code, 'cloudflare', `strong marker still fires: ${marker.slice(0, 42)}`);
  }

  // Cloudflare's passive bot check rides along on ordinary pages. It is not a challenge, and taking it
  // for one stopped a collection queue on every such page with no captcha to solve (#10).
  const botCheck = '<script>(function(){var d=b.createElement(\'script\');'
    + 'd.innerHTML="window.__CF$cv$params={r:\'8c1\',t:\'MTc=\'};var a=document.createElement(\'script\');'
    + 'a.src=\'/cdn-cgi/challenge-platform/scripts/jsd/main.js\';";})();</script>';
  assert.equal(run(`<html><body>${signedIn}${fileControl}${botCheck}</body></html>`), null,
    'the passive bot-check script on a file page is not a challenge');
  assert.equal(run(`<html><body>${signedIn}${botCheck}</body></html>`), null,
    'the passive bot-check script on a signed-in page is not a challenge');

  // A page that offers the file cannot simultaneously be a refusal.
  for (const [phrase, code] of [['temporarily suspended', 'account_suspended'], ['too many requests', 'rate_limited']]) {
    const page = `<html><body><p>${phrase}</p>${fileControl}</body></html>`;
    assert.notEqual(run(page)?.code, code, `"${phrase}" beside a download control is not ${code}`);
  }

}

// Page requests and service-worker requests must attach the same meaning to the same Nexus
// response. Both real wrappers are exercised so a future copy/paste classifier cannot drift.
function classifierParityTests() {
  const errors = fs.readFileSync('src/content/errors.js', 'utf8');
  const background = fs.readFileSync('src/background.js', 'utf8');
  const contentClassify = extractFunction(errors, 'classifyContent');
  const workerClassify = extractFunction(background, 'classifyNexusResponse');

  const runContent = new Function('text', 'options', `
    const create = (code, extra) => ({ code, ...extra });
    const isLiveDocumentSignedIn = () => options.liveSignedIn === true;
    ${contentClassify}
    return classifyContent(text, options);
  `);
  const runWorker = new Function('response', 'text', 'RESPONSE_CLASSIFIER', `
    ${workerClassify}
    return classifyNexusResponse(response, text);
  `);
  const shared = globalThis.NXTKResponseClassifier;

  const cases = [
    ['API login response', '{"code":"unauthenticated"}', {}, 'requires_login'],
    ['GraphQL login error', '{"errors":[{"message":"Sign in","extensions":{"code":"UNAUTHENTICATED"}}]}',
      { contentType: 'application/json' }, 'requires_login'],
    ['GraphQL unavailable-mod error', '{"errors":[{"message":"This mod has been removed"}]}',
      { contentType: 'application/graphql-response+json' }, 'mod_unavailable'],
    ['successful GraphQL user prose', '{"data":{"collection":{"description":"Just a moment: too many requests; temporarily suspended; this mod has been removed"}}}',
      { contentType: 'application/json; charset=utf-8' }, null],
    ['login button', '<button>Sign in</button>', {}, 'requires_login'],
    ['login button beside file offer', '<button>Sign in</button><a data-download-url="x">Download</a>', {}, null],
    ['login link on signed-in page', '<a>Sign in</a><a href="/auth/sign_out">Log out</a>', {}, null],
    ['login redirect wins over signed-in markup', '<a href="/auth/sign_out">Log out</a>',
      { finalUrl: 'https://users.nexusmods.com/auth/sign_in' }, 'requires_login'],
    ['Cf-Mitigated header', '<html></html>', { cfMitigated: 'challenge' }, 'cloudflare'],
    ['strong Cloudflare marker', '<div id="challenge-form"></div>', {}, 'cloudflare'],
    ['bare attention wording', '<h1>Attention required!</h1>', {}, null],
    ['Cloudflare title', '<title>Attention Required! | Cloudflare</title>', {}, 'cloudflare'],
    ['bare challenge page', '<title>Just a moment...</title>', {}, 'cloudflare'],
    ['mislabelled JSON challenge page', '<title>Just a moment...</title>', { contentType: 'application/json' }, 'cloudflare'],
    // Cloudflare writes its page in the reader's language; what runs the check is the same in each.
    ['German challenge page', fs.readFileSync(new URL('../fixtures/cloudflare-check-german.html', import.meta.url), 'utf8'), {}, 'cloudflare'],
    ['a mod called "Just a moment"', '<title>Just a moment... at Skyrim Special Edition Nexus - Mods and Community</title><section id="section"></section>', {}, null],
    ['the address of a page opened after a check', '<link rel="canonical" href="/skyrim/mods/1?__cf_chl_tk=abc"><a href="?__cf_chl_rt_tk=abc">Files</a>', {}, null],
    ['a header name in prose', '<p>Nexus answers with cf-mitigated: challenge, and cf_chl_opt in the page</p>', {}, null],
    ['challenge markup quoted in a description', '<p>&lt;form id="challenge-form"&gt; and window._cf_chl_opt</p>', {}, null],
    ['everything of a check quoted on a mod\'s page', '<section id="section"><pre>window._cf_chl_opt = {}; /cdn-cgi/challenge-platform/h/g/orchestrate/x</pre></section>', {}, null],
    // An error page has the site's header, "Log in" button and all. Its status says what it is.
    ...[404, 410, 429, 500, 503].map((status) => [`"Log in" button on a ${status} page`, '<header><button>Log in</button></header><h1>Error</h1>', { status }, null]),
    ['"Log in" button on a 403 page', '<header><button>Log in</button></header>', { status: 403 }, 'requires_login'],
    ['sign-in redirect that ends in an error', '', { status: 503, finalUrl: 'https://users.nexusmods.com/auth/sign_in' }, 'requires_login'],
    ['a check answered 503', '<title>Just a moment...</title><button>Log in</button>', { status: 503 }, 'cloudflare'],
    ['challenge prose on live page', '<a href="/auth/sign_out">Log out</a><a data-download-url="x">Download</a><p>Just a moment</p>', {}, null],
    ['removed mod', '<p>This mod has been removed</p>', {}, 'mod_unavailable'],
    ['removed prose beside encoded file offer', '<p>This mod has been removed</p><a href="/file?x=1&amp;nmm=1">Download</a>', {}, null],
    ['removed-by-author notice', '<form action="https://users.nexusmods.com/auth/sign_out"></form><div id="Notice3354" class="info warning clearfix site-notice "><div class="info-content"><h3 id="Notice3354-title">Removed by author</h3><p id="Notice3354-paragraph"> The mod you were looking for was removed by its author </p></div></div>',
      {}, 'mod_unavailable'],
    ['adult-content notice', '<div id="Notice1" class="site-notice"><h3 id="Notice1-title">Adult content disabled</h3></div>', {}, null],
    ['removed prose in a rendered mod', '<section id="section" class="modpage" data-game-id="1"><p>This mod has been removed</p></section>', {}, null],
    ['account suspension', '<h1>Account temporarily suspended</h1>', {}, 'account_suspended'],
    ['account suspension inside signed-in shell', '<a href="/auth/sign_out">Log out</a><h1>Your account has been temporarily suspended</h1>', {}, 'account_suspended'],
    ['rate limit', '<p>Too many requests</p>', {}, 'rate_limited'],
    ['account-scoped rate limit', '<p>Too many requests from your account</p>', {}, 'rate_limited'],
    ['account suspension inside file shell', '<a data-download-url="x">Download</a><p>Your account has been temporarily suspended</p>', {}, null],
    ['account-scoped rate limit inside file shell', '<a data-download-url="x">Download</a><p>Too many requests from your account</p>', {}, null],
    ['rate-limit prose on live page', '<a href="/auth/sign_out">Log out</a><a id="dl_link">Download</a><p>Too many requests</p>', {}, null],
    ['ordinary response', '<html><body>Skyrim Special Edition</body></html>', {}, null]
  ];
  cases.push([
    'large successful GraphQL user prose',
    JSON.stringify({
      data: {
        padding: 'x'.repeat(shared.MAX_CLASSIFY_CHARS + 1000),
        description: 'Your account has been temporarily suspended; just a moment; this mod has been removed'
      }
    }),
    { contentType: 'application/json' },
    null
  ]);

  for (const [label, body, options, expected] of cases) {
    const input = {
      text: body,
      status: options.status || 200,
      finalUrl: options.finalUrl || '',
      cfMitigated: options.cfMitigated || '',
      contentType: options.contentType || '',
      liveSignedIn: false
    };
    const contentCode = runContent(body, { status: 200, ...options })?.code || null;
    const workerCode = runWorker({
      status: input.status,
      url: input.finalUrl,
      cfMitigated: input.cfMitigated,
      contentType: input.contentType
    }, body, shared)?.code || null;
    const sharedCode = shared.classify(input)?.code || null;

    assert.equal(contentCode, expected, `${label}: content verdict`);
    assert.equal(workerCode, expected, `${label}: worker verdict`);
    assert.equal(sharedCode, expected, `${label}: shared verdict`);
  }

  assert.equal(runContent('<button>Sign in</button>', { status: 200, liveSignedIn: true }), null,
    'a content script with live signed-in session evidence ignores page login prose');
  assert.equal(runContent('{"code":"unauthenticated"}', { status: 200, liveSignedIn: true })?.code,
    'requires_login', 'an explicit API authentication failure overrides stale signed-in page UI');
}

async function requestClassifierForwardingTests() {
  const responseClassifier = fs.readFileSync('src/lib/response-classifier.js', 'utf8');
  const errorsSource = fs.readFileSync('src/content/errors.js', 'utf8');

  const requestWith = async ({ body = '<html></html>', finalUrl = 'https://www.nexusmods.com/', headers = {}, failure = null, readFailure = null, cancelDuringBody = false } = {}) => {
    const external = new AbortController();
    const runtime = vm.createContext({
      console,
      URL,
      AbortController,
      setTimeout,
      clearTimeout,
      window: { NexusExt: {} },
      document: { querySelector: () => null },
      navigator: { onLine: true },
      chrome: { runtime: { lastError: null }, tabs: { create: () => {} } },
      NXTK: {
        REPORT_ISSUE_URL: 'https://example.invalid/report',
        recordError: () => {},
        sanitizeUrlForReport: (value) => String(value || '')
      },
      fetch: async () => {
        if (failure) throw failure;
        return {
        ok: true,
        status: 200,
        url: finalUrl,
        text: async () => {
          if (cancelDuringBody) external.abort();
          if (readFailure) throw readFailure;
          return body;
        },
        headers: {
          get: (name) => Object.entries(headers)
            .find(([key]) => key.toLowerCase() === String(name).toLowerCase())?.[1] || ''
        }
        };
      }
    });
    vm.runInContext(responseClassifier, runtime, { filename: 'src/lib/response-classifier.js' });
    vm.runInContext(errorsSource, runtime, { filename: 'src/content/errors.js' });
    return runtime.window.NexusExt.Errors.request('https://www.nexusmods.com/api/files/200?token=private', { method: 'GET' }, { signal: external.signal });
  };

  const redirected = await requestWith({ finalUrl: 'https://users.nexusmods.com/auth/sign_in' });
  assert.equal(redirected.error?.code, 'requires_login',
    'the real request path forwards the final response URL to the classifier');

  const challenged = await requestWith({ headers: { 'Cf-Mitigated': 'challenge' } });
  assert.equal(challenged.error?.code, 'cloudflare',
    'the real request path forwards Cf-Mitigated to the classifier');

  const unreadable = await requestWith({ failure: new TypeError('Failed to fetch') });
  // Failing at once while online, it never left the browser (4.0.2 reports, "after 1ms"): an extension or
  // a privacy setting stopped it, and the person is told so (request_blocked).
  assert.equal(unreadable.error.code, 'request_blocked');
  assert.match(unreadable.error.userMessage, /browser stopped the request/);
  assert.match(unreadable.error.technicalMessage, /fetch failed after \d+ms: GET Nexus API download endpoint; no readable HTTP response/,
    'a failed request says how long it took, which tells a refused request from a dropped connection');
  assert.doesNotMatch(unreadable.error.technicalMessage, /token=|private|api\/files\/200|cloudflare|CORS/i,
    'diagnostics expose neither the URL nor a guessed network cause');
  const interrupted = await requestWith({ readFailure: new TypeError('Failed to fetch') });
  assert.equal(interrupted.error.status, 200, 'the received HTTP status survives a body read failure');
  assert.match(interrupted.error.technicalMessage, /reading response: GET Nexus API download endpoint; HTTP 200/,
    'a response body failure is distinct from failing before an HTTP response');
  const cancelled = await requestWith({ readFailure: Object.assign(new Error('The request was aborted'), { name: 'AbortError' }), cancelDuringBody: true });
  assert.equal(cancelled.error.code, 'aborted', 'cancelling during a body read is not reported as a timeout');
  const untimed = await requestWith({ failure: Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' }) });
  assert.equal(untimed.error.code, 'network_error', 'an abort the request did not time is not "took too long"');

  // Only a request that got no answer is a connection problem. A fault in the extension used to come
  // out as "check your connection", and a collection run would wait it out as an outage.
  const runtime = vm.createContext({
    console, URL, AbortController, setTimeout, clearTimeout,
    window: { NexusExt: {} },
    document: { querySelector: () => null },
    navigator: { onLine: true },
    chrome: { runtime: { lastError: null }, tabs: { create: () => {} } },
    NXTK: { REPORT_ISSUE_URL: 'https://example.invalid/report', recordError: () => {}, sanitizeUrlForReport: (value) => String(value || '') }
  });
  vm.runInContext(responseClassifier, runtime, { filename: 'src/lib/response-classifier.js' });
  vm.runInContext(errorsSource, runtime, { filename: 'src/content/errors.js' });
  const { fromException } = runtime.window.NexusExt.Errors;
  assert.equal(fromException(new TypeError("Cannot read properties of undefined (reading 'file')")).code, 'request_failed',
    'a bug in the extension is not a network error');
  assert.equal(fromException(new TypeError('Failed to fetch')).code, 'network_error', 'Chromium\'s failed fetch is');
  assert.equal(fromException(new TypeError('NetworkError when attempting to fetch resource.')).code, 'network_error', 'and Firefox\'s');
  assert.equal(fromException(Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' })).code, 'aborted',
    'an abort outside a request is a cancel, not a timeout');
  assert.equal(fromException(new Error('Extension context invalidated.')).code, 'context_invalid');
  // 4.0.2 reports, hourly from one install: the browser could not read one of the extension's own files.
  const damaged = fromException(new Error("Could not load collection: Could not load file: 'content/ndc.js'."));
  assert.equal(damaged.code, 'extension_damaged', 'an unreadable packaged file is an install problem');
  assert.match(damaged.recovery, /Reinstall the extension/, 'and the person is told how to mend it');
  runtime.navigator.onLine = false;
  assert.equal(fromException(new TypeError('Failed to fetch')).code, 'offline', 'a failed fetch while offline says so');
  assert.equal(fromException(new RangeError('Invalid array length')).code, 'request_failed', 'being offline does not explain a bug');
}

// What the deck shows when a file fails. The worker sends a code with its measurements
// attached; a screenshot of that read as a stack trace, and the numbers now live in the report.
function failureTextTests() {
  const errors = fs.readFileSync('src/content/errors.js', 'utf8');
  const ndc = fs.readFileSync('src/content/ndc.js', 'utf8');

  const definitions = extractConstExpression(errors, 'DEFINITIONS');
  const render = new Function('raw', `
    const DEFINITIONS = ${definitions};
    ${extractFunction(errors, 'buildError')}
    ${extractFunction(errors, 'normalize')}
    ${extractFunction(errors, 'messageKeyFor')}
    const globalThis = {};
    ${extractFunction(errors, 'displayText')}
    ${extractFunction(errors, 'toLogMessage')}
    const Errors = { normalize, displayText, toLogMessage };
    const code = String(raw || '').split(' ')[0].trim();
    const known = code && Errors.normalize({ code }).code === code;
    return known
      ? Errors.toLogMessage({ code })
      : (raw || Errors.displayText({ code: 'request_failed' }).message);
  `);

  // The exact string from the reported screenshot.
  const reported = 'short_file (got 16103 of 166716 declared, Nexus listed 166912, application/x-7z-compressed)';
  const shown = render(reported);
  assert.equal(shown, 'The download stopped before the whole file arrived. Retry it. If it keeps stopping, download that one from its file page.',
    'a measured failure reads as a sentence with recovery advice, not as its measurements');
  assert.doesNotMatch(shown, /\d{4}/, 'no byte counts are put in front of the reader');
  assert.doesNotMatch(shown, /_/, 'and no internal code either');

  for (const [code, expected] of [
    ['empty_file', /empty file/i],
    ['not_a_file', /page instead of the file/i],
    ['download_not_started', /refused to start/i],
    ['previous_download_not_retired', /previous download.*Downloads list.*retry this collection/i],
    ['cloudflare', /./],
    ['requires_login', /./],
    ['mod_unavailable', /./]
  ]) {
    assert.match(render(`${code} (detail here)`), expected, `${code} has a sentence of its own`);
  }

  // A code with no sentence keeps its raw text rather than being flattened to something generic.
  assert.equal(render('queue-items-missing'), 'queue-items-missing',
    'an unregistered code is left as it came, so nothing is lost');
  assert.equal(render('interrupted'), 'interrupted', 'including the browser\'s own wording');
  assert.ok(render('').length > 0, 'and an empty reason still says something');

  // Every code the worker can send for a failed file must be spelled the way the
  // definitions are, or the sentence lookup silently misses.
  const bg = fs.readFileSync('src/background.js', 'utf8');
  const workerCodes = [...new Set([...bg.matchAll(/code: '([a-z_]+)'/g)].map((m) => m[1]))];
  for (const code of ['short_file', 'empty_file', 'not_a_file', 'download_not_started']) {
    assert.ok(workerCodes.includes(code), `the worker emits ${code}`);
    assert.match(errors, new RegExp(`^\\s{4}${code}:\\s*\\{`, 'm'), `and ${code} is defined`);
  }
  assert.doesNotMatch(bg, /short-file|empty-file|not-a-file|download-not-started/,
    'no hyphenated spelling is left behind to miss the lookup');
  assert.match(ndc, /Errors\.normalize\(\{ code \}\)\.code === code/, 'the deck checks before translating');
  assert.match(ndc, /Errors\.toLogMessage\(\{ code \}\)/,
    'a known queue failure includes its translated recovery advice');
  // The copy of the logic above proves the wording; this pins the real call site, so changing
  // it cannot pass unnoticed.
  assert.match(ndc, /:\s*\(raw \|\| Errors\.displayText\(\{ code: 'request_failed' \}\)\.message\)/,
    'an unregistered code keeps its own text rather than being flattened to something generic');
  assert.match(ndc, /const code = raw\.split\(' '\)\[0\]\.trim\(\);/,
    'and the code is taken from the front of what the worker sent');
}

// A report that contradicts itself costs whoever reads it time. The settings block said the
// tab auto-close was on while the action line said it was off, because auto-close is a Vortex
// step and the flag was recorded as false for every browser download.
function activityLineTests() {
  const shared = fs.readFileSync('src/lib/shared.js', 'utf8');
  const describe = new Function('source', `
    const TRIGGER_LABELS = ${extractConstExpression(shared, 'TRIGGER_LABELS')};
    const METHOD_LABELS = ${extractConstExpression(shared, 'METHOD_LABELS')};
    const activity = {};
    ${extractFunction(shared, 'describeActivity')}
    return describeActivity(source);
  `);

  const browser = describe({ trigger: 'automatic', method: 'browser', fileId: '1000169376', autoClose: false });
  assert.match(browser, /browser download/, 'the method is still named');
  assert.doesNotMatch(browser, /auto-close/,
    'a browser download says nothing about closing a tab it never opens');

  const vortexOff = describe({ trigger: 'manual', method: 'vortex', autoClose: false });
  assert.match(vortexOff, /tab auto-close off/, 'a Vortex handoff still reports it off');
  const vortexOn = describe({ trigger: 'manual', method: 'vortex', autoClose: true });
  assert.match(vortexOn, /tab auto-close armed/, 'and armed');

  assert.equal(describe({ trigger: 'popup' }), 'popup action', 'a bare trigger is unchanged');
  assert.equal(describe({}), '', 'and nothing without one');
}

// Every dialog is built by openModal. Enter on a focused Cancel used to confirm "Restore defaults",
// Escape closed an alert and the dialog under it together, and the revision comparison rendered
// whichever answer arrived last rather than the one for the revisions on screen.
function dialogRegressionTests() {
  const ui = readUi();
  assert.doesNotMatch(ui, /registerModalSettle|settleModalBackdrop/, 'no dialog is wired by hand any more');
  assert.match(extractFunction(ui, 'nxtkConfirm'), /closest\?\.\('button, a, input, select, textarea'\)\) return;/,
    'Enter on a focused control does what that control does instead of confirming');
  assert.match(extractFunction(ui, 'openModal'), /getTopModalBackdrop\(\) !== backdrop/,
    'only the dialog on top answers the keyboard');
  assert.match(extractFunction(ui, 'showUpdateModal'), /if \(run !== compareRun/,
    'a stale revision comparison cannot render');
  assert.match(extractFunction(ui, 'importWabbajackModlist'), /deckRunIsActive/,
    'a modlist import never replaces a deck whose run is still going');
  assert.match(extractFunction(ui, 'disposeControlDeck'), /deckOwners\.get\(deck\)\?\.dispose\?\.\(\)/,
    'removing a deck ends the run it was showing');
}

// A worker verdict that needs the reader to act (a Cloudflare check, a suspended account) used to end a
// browser run as a bare "Download ended with an error", with nothing saying what to do about it.
function blockingQueueOutcomeTests() {
  const ndc = fs.readFileSync('src/content/ndc.js', 'utf8');
  const at = ndc.indexOf('const finish = (outcome');
  assert.notEqual(at, -1, 'the queue watcher still settles through finish');
  const finish = ndc.slice(at, ndc.indexOf('\n        };', at));
  assert.match(finish, /Errors\.isBlocking\(\{ code \}\)/, 'the verdict is checked for being blocking');
  assert.match(finish, /'blocked'/, 'such a run ends as blocked');
  assert.match(finish, /showError/, 'with the dialog that explains it');
  assert.match(finish, /queueErrorText\(reason\)/, 'and the log names the reason in words');
  assert.doesNotMatch(ndc, /TERMINAL_STATUS/, 'the status poll shares the outcomes the events use');
  assert.match(ndc, /message\.startId !== this\.backgroundStartId/,
    'before START answers, only events from this start are adopted');
}

// Firefox serves extension files from moz-extension://, where the old chrome-extension:// check
// meant no uncaught extension error was ever recorded.
function extensionErrorFilterTests() {
  const main = fs.readFileSync('src/content/main.js', 'utf8');
  const build = (chrome) => new Function('chrome',
    `${extractFunction(main, 'isExtensionScript')}; return isExtensionScript;`)(chrome);

  const firefox = build({ runtime: { id: 'x', getURL: () => 'moz-extension://abc/' } });
  assert.equal(firefox('moz-extension://abc/content/ui.js'), true, 'a Firefox extension file is recognised');
  assert.equal(firefox('https://www.nexusmods.com/assets/app.js'), false, 'a page script is not');

  const chromium = build({ runtime: { id: 'x', getURL: () => 'chrome-extension://abc/' } });
  assert.equal(chromium('chrome-extension://abc/content/nnw.js'), true);
  assert.equal(chromium('chrome-extension://other/content.js'), false, 'another extension is not ours');

  const reloaded = build({ runtime: {} });
  assert.equal(reloaded('moz-extension://abc/content/ui.js'), true,
    'once the context is gone the scheme still decides');
}

// Most Nexus pages need neither the collection deck, the settings dialog, the modlist importer nor the bug
// report, so those are bundles the worker adds to a page when it first asks. What every page loads must
// not reach into them before they are there, and the worker must add nothing else.
// Diagnostics #18 (4.1.5, Chrome): "Could not load settings: … the message channel closed before a response
// was received". The worker went away while it answered: a bundle it did add is used, one it did not is asked
// for once more, and any other failure is told as before.
async function bundleLoadSurvivesAClosedWorkerChannel() {
  const core = fs.readFileSync('src/content/ui.js', 'utf8');
  const closed = 'A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received';
  const make = (answers, { addsAnyway = false } = {}) => {
    const asked = [];
    let registered = false;
    const chrome = { runtime: { lastError: null, sendMessage: (message, callback) => {
      asked.push(message.bundle);
      const answer = answers[asked.length - 1] ?? { ok: true };
      if (answer.ok || addsAnyway) registered = true;
      chrome.runtime.lastError = answer.lastError ? { message: answer.lastError } : null;
      callback(answer.lastError ? undefined : answer);
      chrome.runtime.lastError = null;
    } } };
    const loadBundle = new Function('chrome', 'BUNDLES', 'bundleLoads', `
      ${core.match(/const WORKER_GONE = .*;/)[0]}
      ${extractFunction(core, 'requestBundle')}
      ${extractFunction(core, 'loadBundle')}
      return loadBundle;
    `)(chrome, { settings: { ready: () => registered } }, new Map());
    return { loadBundle, asked };
  };
  const retried = make([{ lastError: closed }, { ok: true }]);
  await retried.loadBundle('settings');
  assert.deepEqual(retried.asked, ['settings', 'settings'], 'asked once more after the channel closed');
  const addedAnyway = make([{ lastError: closed }], { addsAnyway: true });
  await addedAnyway.loadBundle('settings');
  assert.deepEqual(addedAnyway.asked, ['settings'], 'a bundle the worker did add is not added again');
  const refused = make([{ ok: false, error: "Could not load file: 'content/ui-settings.js'." }]);
  await assert.rejects(refused.loadBundle('settings'), /Could not load settings: Could not load file/);
  assert.deepEqual(refused.asked, ['settings'], 'a real refusal is not asked again');
  const twice = make([{ lastError: closed }, { lastError: closed }]);
  await assert.rejects(twice.loadBundle('settings'), /message channel closed/, 'and the second ask is the last');
}

function bundleBoundaryTests() {
  const core = fs.readFileSync('src/content/ui.js', 'utf8');
  for (const name of ['NDC_CONSTANTS', 'WabbajackImporter', 'function createControlDeck(', 'function bindDropdownToggle(',
    'SETTINGS_UI', 'function nxtkConfirm(', 'function importWabbajackModlist(']) {
    assert.ok(!core.includes(name), `the core UI does not carry ${name}`);
  }
  const copy = extractFunction(core, 'copyReportAndOpenIssue');
  const loadsReport = copy.indexOf("await loadBundle('report')");
  assert.ok(loadsReport !== -1 && loadsReport < copy.indexOf('NXTK.buildReportIssueUrl('),
    'the report builder is loaded before it is used');
  assert.match(extractFunction(core, 'showSettingsModal'), /isContextValid[\s\S]*await loadBundle\('settings'\)/,
    'a reloaded extension is reported before the settings are asked for');

  const manifest = JSON.parse(fs.readFileSync('src/manifest.json', 'utf8'));
  const declared = manifest.content_scripts.flatMap((script) => script.js);
  for (const file of ['content/ndc.js', 'content/zip-reader.js', 'content/wabbajack-importer.js',
    'content/ui-collection.js', 'content/ui-settings.js', 'content/ui-wabbajack.js', 'lib/report.js']) {
    assert.ok(!declared.includes(file), `${file} is loaded on demand, not by every page`);
  }
  assert.ok(manifest.permissions.includes('scripting'), 'adding a bundle to a page needs the scripting permission');

  const main = fs.readFileSync('src/content/main.js', 'utf8');
  assert.doesNotMatch(main, /const \{[^}]*\bNDC\b[^}]*\} = window\.NexusExt/, 'main.js does not read NDC before it is loaded');
  const route = extractFunction(main, 'handleRouteChangeInner');
  const loadsCollection = route.indexOf("UI.loadBundle('collection')");
  assert.ok(loadsCollection !== -1 && loadsCollection < route.indexOf('new window.NexusExt.NDC('),
    'a collection page loads the downloader before creating one');

  const worker = fs.readFileSync('src/background.js', 'utf8');
  const inject = extractFunction(worker, 'injectContentBundle');
  assert.match(inject, /hasOwnProperty\.call\(CONTENT_BUNDLES, name\)/, 'only a listed bundle can be injected');
  assert.match(inject, /TRUSTED_SENDER_URL\.test/, 'and only into a Nexus Mods page');
  assert.match(inject, /executeScript\(\{ target, files \}\)/, 'with the packaged files of that bundle');
  assert.equal((worker.match(/chrome\.scripting\./g) || []).length, 1, 'nothing else in the worker injects anything');

  assert.doesNotMatch(fs.readFileSync('src/lib/shared.js', 'utf8'), /function buildReport\(/,
    'the report builder is not part of shared.js, which the worker and every page load');
  assert.match(fs.readFileSync('src/lib/report.js', 'utf8'), /Object\.assign\(NXTK, \{ buildBugReport, buildReportIssueUrl[,} ]/,
    'report.js provides it instead');
}

// A background tab starts on its own; handing a link to Vortex is the one start that waits to be seen.
async function hiddenTabStartTests() {
  const main = fs.readFileSync('src/content/main.js', 'utf8');
  const paint = extractFunction(main, 'waitForNextPaint');
  assert.match(paint, /if \(document\.hidden\) return Promise\.resolve\(\);/,
    'a background tab does not wait for a frame it will never paint');
  assert.match(paint, /setTimeout\(done, \d+\)/, 'nor does a page that says it is visible but is not being drawn');
  const autoStart = extractFunction(nnw, 'autoStartDownload');
  assert.match(autoStart, /if \(isNMM && !await waitUntilShown\(autoStartKey\)\) return;/,
    'an automatic Vortex handoff waits for the tab to be shown');
  assert.ok(autoStart.indexOf('waitUntilShown') < autoStart.indexOf('runDownload('), 'before anything is requested');

  const page = () => {
    const listeners = new Set();
    const state = {
      listeners,
      cfg: { AutoStartDownload: true },
      location: { origin: 'https://www.nexusmods.com', pathname: '/skyrim/mods/1', search: '?tab=files&file_id=2&nmm=1' },
      document: {
        hidden: true,
        addEventListener: (_type, listener) => listeners.add(listener),
        removeEventListener: (_type, listener) => listeners.delete(listener)
      },
      show() {
        state.document.hidden = false;
        [...listeners].forEach((listener) => listener());
      }
    };
    state.key = state.location.origin + state.location.pathname + state.location.search;
    state.wait = new Function('document', 'location', 'cfg',
      `${extractFunction(nnw, 'waitUntilShown')}; return waitUntilShown;`)(state.document, state.location, state.cfg);
    return state;
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  const hidden = page();
  let outcome = null;
  hidden.wait(hidden.key).then((value) => { outcome = value; });
  await settle();
  assert.equal(outcome, null, 'a hidden tab keeps waiting');
  hidden.show();
  await settle();
  assert.equal(outcome, true, 'and goes ahead once it is shown');
  assert.equal(hidden.listeners.size, 0, 'without leaving its listener behind');

  const moved = page();
  const movedOutcome = moved.wait(moved.key);
  moved.location.search = '?tab=files&file_id=3&nmm=1';
  moved.show();
  assert.equal(await movedOutcome, false, 'a tab that moved on to another file does not start the old one');

  const switchedOff = page();
  const switchedOffOutcome = switchedOff.wait(switchedOff.key);
  switchedOff.cfg.AutoStartDownload = false;
  switchedOff.show();
  assert.equal(await switchedOffOutcome, false, 'nor once automatic starts were switched off');

  const visible = page();
  visible.document.hidden = false;
  assert.equal(await visible.wait(visible.key), true, 'a tab already shown does not wait');
}

async function apiFileMetadataNavigationTests() {
  function page() {
    const route = { domain: 'skyrim', modId: '7', gameId: '110' };
    let fileResponse = [{ fileId: 11, name: 'Shared name', version: '1' }];
    let applied = 0;
    const api = { modFiles: async () => fileResponse };
    const helpers = new Function('officialApi', 'isModPage', 'currentModId', 'getGameDomainFromUrl',
      'prefetchGameIdFromApi', 'getGameId', 'archivedFileHandler', 'toFileId', 'document', `
      let apiFileList = { key: '', files: [] };
      let apiFileListLoad = null;
      ${extractFunction(nnw, 'loadApiFileList')}
      async ${extractFunction(nnw, 'fetchApiFileList')}
      ${extractFunction(nnw, 'apiFileIdForHeader')}
      ${extractFunction(nnw, 'apiFileEntry')}
      ${extractFunction(nnw, 'fileVersionOf')}
      return { loadApiFileList, apiFileIdForHeader, fileVersionOf, apiFileEntry };
    `)(() => api, () => true, () => route.modId, () => route.domain,
      async () => route.gameId, () => route.gameId, () => { applied++; }, String,
      { querySelector: () => null });
    return { ...helpers, route, setResponse: (value) => { fileResponse = value; }, applied: () => applied };
  }
  const header = { textContent: 'Shared name 1' };
  const current = page();
  await current.loadApiFileList();
  assert.equal(current.apiFileIdForHeader(header), '11');
  assert.equal(current.fileVersionOf(11), '1');
  Object.assign(current.route, { domain: 'fallout4', gameId: '1151' });
  assert.equal(current.apiFileIdForHeader(header), '', 'matching mod ids in different games cannot reuse an archived file id');
  assert.equal(current.fileVersionOf(11), '', 'MO2 metadata never takes another game\'s file version');
  current.setResponse([{ fileId: 22, name: 'Shared name', version: '1' }]);
  await current.loadApiFileList();
  assert.equal(current.apiFileIdForHeader(header), '22', 'the new game gets its own API file list');

  const pending = page();
  let release;
  pending.setResponse(new Promise((resolve) => { release = resolve; }));
  const loading = pending.loadApiFileList();
  await new Promise((resolve) => setImmediate(resolve));
  Object.assign(pending.route, { domain: 'fallout4', gameId: '1151' });
  release([{ fileId: 11, name: 'Shared name', version: '1' }]);
  await loading;
  assert.equal(pending.applied(), 0, 'a response arriving after cross-game navigation cannot enhance the new page');
  assert.equal(pending.apiFileIdForHeader(header), '');
}

// Importing a modlist on a collection page put its deck above the page's content, on the black strip over it,
// and removed the collection's deck before the modlist had loaded, so content/main.js put that deck back in
// the gap and the page showed two.
function modlistDeckTests() {
  const wabbajack = fs.readFileSync('src/content/ui-wabbajack.js', 'utf8');
  const mount = extractFunction(wabbajack, 'mountWabbajackDeck');
  const built = mount.indexOf('await ndc.initFromMods(mods)');
  assert.ok(built !== -1 && built < mount.indexOf("querySelectorAll('.nxtk-deck')"),
    'the page is only changed once the modlist deck is built');
  assert.match(mount, /current\.replaceWith\(deck\)/, 'an existing deck is replaced where it stands');
  assert.doesNotMatch(mount, /\.remove\(\);\s*\}\s*const gameDomain/, 'nothing is removed before the modlist loads');
  assert.match(extractFunction(wabbajack, 'findDeckHost'), /#mainContent \.next-container/,
    'a page with no deck gets it inside its content column');
  assert.match(extractFunction(wabbajack, 'importWabbajackModlist'),
    /\[\.\.\.document\.querySelectorAll\('\.nxtk-deck'\)\]\.some\(deckRunIsActive\)/,
    'every deck on the page is asked whether its run is going');
  assert.match(extractFunction(wabbajack, 'addCloseButton'), /if \(deckRunIsActive\(deck\)\)/,
    'a modlist deck cannot be closed under a running download');
  // An imported list never shows API details (no update policy, no endorse buttons), so opening its mod
  // picker must not send up to 200 requests for them.
  const ndcSource = fs.readFileSync('src/content/ndc.js', 'utf8');
  const details = ndcSource.slice(ndcSource.indexOf('ensureApiDetails() {'), ndcSource.indexOf('this.apiDetailsPromise = api.modsByDomain'));
  assert.match(details, /if \(!api \|\| this\.external \|\| !this\.mods\?\.all\?\.length\) return Promise\.resolve\(0\);/,
    'an imported list asks for no API details');

  const main = fs.readFileSync('src/content/main.js', 'utf8');
  assert.match(extractFunction(main, 'handleRouteChangeInner'),
    /!!activeNdc\?\.disposed && !document\.getElementById\('nxtk-control-deck'\)/,
    'a collection whose deck a closed modlist had replaced starts over');
}

archivedFilesUrlTests();
slowDownloadButtonTests();
dominantGameDomainTests();
nativePassthroughTests();
importFileFilterTests();
skippedArchiveLogTests();
errorDialogTests();
adTimerCookieBehaviour();
needsExtractingIsNotAFailure();
queueEtaBehaviour();
reviewFixesBehaviour();
storeListingBehaviour();
popupSizingTests();
viewportHeightTests();
downloadDoctorRemovedTests();
modUnavailableTests();
downloadCardTests();
unavailableModPageTests();
blockingVerdictTests();
classifierParityTests();
failureTextTests();
activityLineTests();
dialogRegressionTests();
blockingQueueOutcomeTests();
extensionErrorFilterTests();
bundleBoundaryTests();
modlistDeckTests();
requestClassifierForwardingTests()
  .then(hiddenTabStartTests)
  .then(apiFileMetadataNavigationTests)
  .then(bundleLoadSurvivesAClosedWorkerChannel)
  .then(() => console.log('content-script helper behavior OK'))
  .catch((error) => { console.error(error); process.exitCode = 1; });
