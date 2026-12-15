import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {
  LegacyChromiumURL,
  MANUAL_URL,
  SECOND_MANUAL_URL,
  VORTEX_URL,
  runParserCases
} from './download-parser-cases.mjs';

// The parser as the service worker loads it: through importScripts, with no window, document or location.
function loadWorkerParser({ withShared = true, url = URL } = {}) {
  const context = vm.createContext({
    console,
    URL: url,
    URLSearchParams,
    chrome: {
      runtime: { id: 'test-extension-id', lastError: null },
      i18n: { getMessage: () => '', getUILanguage: () => 'en' },
      storage: {
        local: { get: (_key, callback) => callback({}) },
        onChanged: { addListener: () => {} }
      }
    }
  });
  context.importScripts = (...paths) => {
    for (const path of paths) {
      vm.runInContext(fs.readFileSync(`src/${path}`, 'utf8'), context, { filename: `src/${path}` });
    }
  };
  if (withShared) context.importScripts('lib/shared.js');
  context.importScripts('lib/download-url-parser.js');
  return context;
}

function workerRunsEveryCase() {
  const context = loadWorkerParser();
  for (const name of ['window', 'document', 'location']) {
    assert.equal(vm.runInContext(`typeof ${name}`, context), 'undefined', `the worker context has no ${name}`);
  }
  const Parser = context.NXTKDownloadParser;
  runParserCases({
    parse: (text, options) => Parser.findDownloadLink(text, options),
    parseNxmDownloadLink: (text) => Parser.findSignedNxmLink(text),
    label: 'worker'
  });
  return Parser;
}

function workerEdgeCases(Parser) {
  assert.equal(
    Parser.findDownloadLink('{"url":"/api/files/200"}', { mode: 'vortex' })?.url,
    'https://www.nexusmods.com/api/files/200',
    'with no page to resolve against, a relative resolver link resolves against Nexus'
  );
  assert.equal(
    Parser.findDownloadLink('{"url":"/api/files/200"}', { mode: 'vortex', baseUrl: 'https://next.nexusmods.com/skyrim/mods/1' })?.url,
    'https://next.nexusmods.com/api/files/200',
    'and against the page when the caller passes one'
  );

  // The worker's old reader took vortexDownloadUrl in browser mode, which could hand a Nexus page to
  // chrome.downloads as though it were the file.
  assert.equal(
    Parser.findDownloadLink(JSON.stringify({
      vortexDownloadUrl: 'https://www.nexusmods.com/Core/Libs/Common/Managers/Downloads?GenerateDownloadUrl'
    })),
    null,
    'a browser download never takes the Vortex resolver page as the file'
  );

  assert.equal(
    Parser.findDownloadLink(JSON.stringify([
      { fileId: 201, downloadUrl: SECOND_MANUAL_URL },
      { fileId: 200, downloadUrl: MANUAL_URL }
    ]), { fileId: 200, allowBareCdn: false })?.url,
    MANUAL_URL,
    'a list of files yields the requested one, whatever its position'
  );
  assert.equal(
    Parser.findDownloadLink(JSON.stringify({ fileId: 201, downloadUrl: SECOND_MANUAL_URL }), { fileId: '200', allowBareCdn: false }),
    null,
    'a link that belongs to another file is refused'
  );

  let deep = { downloadUrl: MANUAL_URL };
  for (let level = 0; level < 40; level += 1) deep = { data: deep };
  assert.equal(Parser.findDownloadLink(JSON.stringify(deep), { allowBareCdn: false }), null,
    'nesting beyond the cap is not followed');

  const crowd = JSON.stringify([
    ...Array.from({ length: 5000 }, (_, index) => ({ fileId: index + 1000 })),
    { downloadUrl: MANUAL_URL }
  ]);
  assert.equal(Parser.findDownloadLink(crowd, { allowBareCdn: false }), null,
    'a huge response stops at the node budget instead of being walked in full');

  const padded = `${' '.repeat(Parser.MAX_INPUT_CHARS)}${JSON.stringify({ downloadUrl: MANUAL_URL })}`;
  assert.equal(Parser.findDownloadLink(padded), null, 'nothing past the input cap is read');

  assert.equal(
    Parser.decodeLinkText('a&amp;b&#38;c&#x26;d&quot;e\\/f\\u0026g'),
    'a&b&c&d"e/f&g',
    'named and numeric entities and JSON escapes are resolved'
  );
  assert.equal(
    Parser.decodeLinkText('&bogus;&#0;&#x110000;&constructor;'),
    '&bogus;&#0;&#x110000;&constructor;',
    'unknown or out-of-range entities are left as written'
  );

  // Why there was no link, as the page and the worker put it in a report: the answer's shape and what
  // became of each candidate, with no link, key, number or page text in it.
  const browser = { mode: 'browser', fileId: '200' };
  const vortex = { mode: 'vortex', fileId: '200' };
  for (const [text, options, expected] of [
    ['{"url":""}', vortex, 'JSON {url}; url empty; no link in it'],
    ['{"success":false,"error":"Invalid file 200 for jane@example.com"}', browser, 'JSON {success, error}; success false; error text present; no link in it'],
    ['{"url":"nxm://skyrimspecialedition/mods/1/files/200?key=abc&expires=17"}', vortex, 'JSON {url}; unsigned nxm link (no user_id)'],
    ['{"url":"https://files.example.net/a.7z"}', browser, 'JSON {url}; link refused (host-not-allowed:files.example.net)'],
    ['{"url":"http://premium-files.nexus-cdn.com/a.7z"}', browser, 'JSON {url}; link refused (bad-protocol:http)'],
    [JSON.stringify({ fileId: 201, downloadUrl: SECOND_MANUAL_URL }), browser, 'JSON {fileId, downloadUrl}; links only for other files'],
    ['{"url":"nxm://skyrimspecialedition/mods/1/files/200?key=a&expires=1&user_id=2"}', browser, 'JSON {url}; nxm link where the browser needs the file'],
    ['<!doctype html><html><body><h3 id="Notice7-title">Adult content disabled</h3></body></html>', vortex, 'HTML page; adult-content notice; no link in it'],
    ['<!doctype html><html><body><h3 id="Notice7-title">Removed by author</h3></body></html>', browser, 'HTML page; removed-or-hidden notice; no link in it'],
    ['<!doctype html><html><body><button id="slowDownloadButton">Slow download</button></body></html>', vortex, 'HTML page; slow-download button; no link in it'],
    // A plain "site notice" said nothing about why a file page had no link; the kind is named, never its words.
    ['<!doctype html><html><body><h3 id="Notice2-title">You need to be logged in</h3></body></html>', vortex, 'HTML page; sign-in notice; no link in it'],
    ['<!doctype html><html><body><h3 id="Notice2-title">This file has been archived</h3></body></html>', browser, 'HTML page; archived-file notice; no link in it'],
    ['<!doctype html><html><body><h3 id="Notice2-title">Under moderation</h3></body></html>', browser, 'HTML page; moderation notice; no link in it'],
    ['<!doctype html><html><body><h3 id="Notice2-title">Downloads unavailable</h3></body></html>', browser, 'HTML page; unavailable notice; no link in it'],
    ['<!doctype html><html><body><h3 id="Notice2-title">Something else entirely</h3></body></html>', browser, 'HTML page; site notice; no link in it'],
    // 2026-11-02, most failed Vortex links on Opera: a notice of no known kind where the file's card would
    // be. A title that names no kind is read by the sentence under it; a bare "Error" is at least an error.
    ['<!doctype html><html><body><div id="Notice9"><h3 id="Notice9-title">Error</h3><p id="Notice9-paragraph">You have reached your daily download limit.</p></div></body></html>', vortex,
      'HTML page; download-limit notice; no link in it'],
    ['<!doctype html><html><body><div id="Notice9"><h3 id="Notice9-title">Error</h3> Something went wrong. </div></body></html>', vortex, 'HTML page; error notice; no link in it'],
    ['<!doctype html><html><body><div id="Notice9"><h3 id="Notice9-title">Attention</h3><p>Read this.</p></div></body></html>', vortex, 'HTML page; warning notice; no link in it'],
    ['<!doctype html><html><body><h3 id="Notice9-title">Adblock detected</h3></body></html>', vortex, 'HTML page; ad-blocker notice; no link in it'],
    ['<!doctype html><html><body><h3 id="Notice9-title">Mod manager download unavailable</h3></body></html>', vortex, 'HTML page; mod-manager notice; no link in it'],
    ['<!doctype html><html><body><div id="Notice8"><h3 id="Notice8-title">Please verify you are human</h3></div></body></html>', browser, 'HTML page; verification notice; no link in it'],
    // A notice for the whole site can come before the one in place of the file: both are named, once each.
    ['<!doctype html><html><body><div id="Notice1"><h3 id="Notice1-title">Scheduled maintenance</h3></div><div id="Notice9"><h3 id="Notice9-title">Error</h3> Object not found. </div><div id="Notice10"><h3 id="Notice10-title">Scheduled maintenance</h3></div></body></html>', vortex,
      'HTML page; maintenance notice; removed-or-hidden notice; no link in it'],
    // The sentence only names a kind for the notice it belongs to, not a later box's.
    ['<!doctype html><html><body><div id="Notice9"><h3 id="Notice9-title">Error</h3> Nope. </div><p>Your daily download limit is fine.</p></body></html>', vortex, 'HTML page; error notice; no link in it'],
    // "A usable link was in it" could not tell the nxm:// link from a route that only leads to another page.
    [JSON.stringify({ url: VORTEX_URL }), vortex, 'JSON {url}; a usable link was in it (nxm link)'],
    [JSON.stringify({ fileId: 200, downloadUrl: MANUAL_URL }), browser, 'JSON {fileId, downloadUrl}; a usable link was in it (file link)'],
    // E-0jjutro in 3.1.8: the page held only a route on to another page, and its uid names file 200.
    [JSON.stringify({ vortexDownloadUrl: 'https://www.nexusmods.com/api/files/858993459400/download?nmm=1' }), vortex,
      'JSON {vortexDownloadUrl}; a usable link was in it (download route)'],
    [JSON.stringify({ vortexDownloadUrl: 'https://www.nexusmods.com/newvegas/mods/100?tab=files&file_id=200&nmm=1' }), vortex,
      'JSON {vortexDownloadUrl}; a usable link was in it (file page)'],
    ['<!doctype html><html><body><h3 id="Notice1-title">Premium members only</h3></body></html>', vortex, 'HTML page; premium notice; no link in it'],
    ['<!doctype html><html><body><h3 id="Notice1-title">File quarantined: virus scan</h3></body></html>', browser, 'HTML page; file-safety notice; no link in it'],
    // What else can stand between a file page and its link (2026-10-30: the generator answering an empty
    // list for some files): a check a person completes, a form to a download route, a self-reloading page.
    ['<!doctype html><html><body><div class="cf-turnstile" data-sitekey="0x4AAAA-secret"></div></body></html>', vortex, 'HTML page; captcha widget; no link in it'],
    ['<!doctype html><html><head><script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script></head><body></body></html>', browser, 'HTML page; captcha widget; no link in it'],
    ['<!doctype html><html><body><div class="g-recaptcha"></div></body></html>', browser, 'HTML page; captcha widget; no link in it'],
    ['<!doctype html><html><body><form method="post" action="/api/files/858993459400/download?nmm=1"><button>Slow download</button></form></body></html>', vortex,
      'HTML page; download form (POST); no link in it'],
    ['<!doctype html><html><body><form action="/Core/Libs/Common/Managers/Downloads?GenerateDownloadUrl"></form></body></html>', browser,
      'HTML page; download form (GET); no link in it'],
    ['<!doctype html><html><body><form method="post" action="/search"></form></body></html>', browser, 'HTML page; no link in it'],
    ['<!doctype html><html><head><meta http-equiv="refresh" content="5"></head><body></body></html>', browser, 'HTML page; self-reloading page; no link in it'],
    // The first kind that fits wins: an adult-content notice that also says "disabled" stays adult content.
    ['<!doctype html><html><body><h3 id="Notice1-title">Adult content disabled</h3></body></html>', browser, 'HTML page; adult-content notice; no link in it'],
    ['', browser, 'empty body; no link in it'],
    ['[]', browser, 'empty JSON list; no link in it'],
    ['Service Unavailable', browser, 'plain text body; no link in it'],
    // Diagnostics #4 (Firefox 160, 4.1.0): "page HTTP 200: plain text body; no link in it", five times, with
    // nothing to tell what the answer was. Its media type is not page content, so a report names it.
    ['Service Unavailable', { ...browser, contentType: 'text/plain; charset=utf-8' }, 'plain text body (text/plain); no link in it'],
    ['0:["$","div",null,{}]', { ...vortex, contentType: 'text/x-component' }, 'plain text body (text/x-component); no link in it'],
    ['Service Unavailable', { ...browser, contentType: 'text/<b>; jane@example.com' }, 'plain text body; no link in it'],
    ['<!doctype html><html><body></body></html>', { ...browser, contentType: 'text/html' }, 'HTML page; no link in it']
  ]) {
    assert.equal(Parser.explainMissingLink(text, options), expected, `explained: ${text.slice(0, 60) || '(empty)'}`);
  }
  assert.doesNotMatch(Parser.explainMissingLink('{"error":"Invalid file 200 for jane@example.com"}', browser), /jane|200|Invalid/,
    'the answer\'s own text never reaches the explanation');
  // Diagnostics issue #4: what a notice says, in its own words, is for the person's own error dialog only.
  assert.deepEqual([...Parser.noticeHeadlines('<!doctype html><html><body><div id="Notice1"><h3 id="Notice1-title">Scheduled maintenance</h3></div>'
    + '<div id="Notice9"><h3 id="Notice9-title">Error</h3><p id="Notice9-paragraph">This file can only be downloaded <b>manually</b> &amp; not with Vortex.</p></div>'
    + '<div id="Notice10"><h3 id="Notice10-title">Scheduled maintenance</h3></div><div id="Notice11"><h3 id="Notice11-title">Fourth</h3></div></body></html>')],
  ['Scheduled maintenance', 'Error: This file can only be downloaded manually & not with Vortex.', 'Fourth'],
  'title and sentence, tags gone, entities read, each once, at most three');
  assert.deepEqual([...Parser.noticeHeadlines('<h3 id="Notice1-title">Note</h3><p>&lt;script&gt;x&lt;/script&gt;' + 'y'.repeat(400) + '</p>')].map((line) => line.length <= 200 && !/[<>]/.test(line)), [true],
    'no markup, and no longer than a line');
  assert.deepEqual([...Parser.noticeHeadlines('<!doctype html><html><body><p>No notice here.</p></body></html>')], []);
  assert.deepEqual([...Parser.noticeHeadlines(null)], []);

  // The kind of a link or a notice is named, never the link, its ids or the notice's words.
  for (const [text, options] of [
    [JSON.stringify({ vortexDownloadUrl: 'https://www.nexusmods.com/api/files/858993459400/download?nmm=1&key=secret' }), vortex],
    [JSON.stringify({ url: VORTEX_URL }), vortex],
    [JSON.stringify({ fileId: 200, downloadUrl: MANUAL_URL }), browser],
    ['<!doctype html><html><body><h3 id="Notice1-title">Premium members only for jane</h3></body></html>', vortex],
    ['<!doctype html><html><body><div class="cf-turnstile" data-sitekey="0x4AAAA-secret"></div><form method="post" action="/api/files/858993459400/download?nmm=1&key=secret"></form></body></html>', vortex],
    ['<!doctype html><html><body><div id="Notice9"><h3 id="Notice9-title">Error</h3><p>jane, file 200 of newvegas has reached its download limit (secret)</p></div></body></html>', vortex]
  ]) {
    assert.doesNotMatch(Parser.explainMissingLink(text, options), /858993459400|api\/files|nexusmods\.com|nexus-cdn|secret|newvegas|members|jane|\b200\b/,
      `nothing of the answer itself: ${text.slice(0, 50)}`);
  }

  // linkKind names a link by kind for the page's reports (where a download route sent a request on).
  assert.equal(Parser.linkKind('https://www.nexusmods.com/newvegas/mods/100?tab=files&file_id=200&nmm=1'), 'file page');
  assert.equal(Parser.linkKind('https://www.nexusmods.com/api/files/858993459400/download?nmm=1'), 'download route');
  // E-1hmdsrg (3.3.6, 19 times): a collection run's generator answered with "a Nexus page", which could not
  // be told apart. Which kind of page it is, from a fixed list and never the address, says why next time.
  assert.equal(Parser.linkKind('https://www.nexusmods.com/newvegas/mods/100'), 'Nexus mod page');
  assert.equal(Parser.linkKind('https://users.nexusmods.com/auth/sign_in?redirect_url=x'), 'Nexus sign-in page');
  assert.equal(Parser.linkKind('https://www.nexusmods.com/premium?utm=dl'), 'Nexus Premium page');
  assert.equal(Parser.linkKind('https://www.nexusmods.com/games/skyrimspecialedition/collections/abc'), 'Nexus collection page');
  assert.equal(Parser.linkKind('https://www.nexusmods.com/'), 'Nexus home page');
  assert.equal(Parser.linkKind('https://www.nexusmods.com/some/other/path'), 'Nexus page');
  assert.equal(Parser.linkKind('https://example.com/elsewhere'), 'other link');

  assert.equal(Parser.isSignedNxmLink(VORTEX_URL), true, 'a signed handoff link is recognised');
  assert.equal(Parser.isSignedNxmLink(VORTEX_URL.replace(/&/g, '&amp;')), true, 'also when it arrives encoded');
  assert.equal(Parser.isSignedNxmLink(`${VORTEX_URL}#more`), false, 'a fragment is not part of a handoff link');
  assert.equal(Parser.isSignedNxmLink('nxm://newvegas/mods/100/files/200?key=&expires=1&user_id=7'), false,
    'an empty key is not a signature');
  assert.equal(Parser.isSignedNxmLink('nxm://newvegas/mods/x/files/200?key=a&expires=1&user_id=7'), false,
    'the mod id has to be a number');
  assert.equal(Parser.isSignedNxmLink(`${VORTEX_URL} and more`), false, 'a link with text after it is not the link');
}

function failsClosedWithoutShared() {
  const Parser = loadWorkerParser({ withShared: false }).NXTKDownloadParser;
  assert.equal(Parser.findDownloadLink(JSON.stringify({ downloadUrl: MANUAL_URL })), null,
    'without the shared download-target rules no https link is trusted');
  assert.equal(Parser.findDownloadLink(JSON.stringify({ vortexDownloadUrl: VORTEX_URL }), true)?.url, VORTEX_URL,
    'a signed nxm link is still checked by the parser itself');
}

function readsVortexLinksOnLegacyChromium() {
  const legacy = new LegacyChromiumURL(VORTEX_URL);
  assert.equal(legacy.hostname, '', 'the stand-in reproduces the old parser');
  assert.equal(legacy.pathname, '//newvegas/mods/100/files/200', 'down to the pathname');

  const context = loadWorkerParser({ url: LegacyChromiumURL });
  const Parser = context.NXTKDownloadParser;
  runParserCases({
    parse: (text, options) => Parser.findDownloadLink(text, options),
    parseNxmDownloadLink: (text) => Parser.findSignedNxmLink(text),
    label: 'legacy chromium'
  });
  assert.equal(Parser.isSignedNxmLink(VORTEX_URL), true, 'a signed handoff link is recognised on Chrome 119');
  assert.equal(Parser.findSignedNxmLink(JSON.stringify({ url: VORTEX_URL })), VORTEX_URL,
    'and found in the GenerateDownloadUrl answer');
  assert.equal(Parser.isSignedNxmLink('nxm://newvegas/mods/x/files/200?key=a&expires=1&user_id=7'), false,
    'the checks still apply there');
  assert.equal(Parser.isSignedNxmLink('nxm://user@newvegas/mods/100/files/200?key=a&expires=1&user_id=7'), false,
    'a link with credentials in it is refused');
  assert.equal(Parser.isSignedNxmLink('nxm://newvegas:8080/mods/100/files/200?key=a&expires=1&user_id=7'), false,
    'and so is one with a port');
  assert.equal(context.NXTK.sanitizeUrlForReport(VORTEX_URL), 'nxm://newvegas/mods/100/files/200 (query removed)',
    'a report names the link the same way');
  assert.equal(context.NXTK.validateDownloadTarget(VORTEX_URL, { method: 0 }).hostname, 'newvegas',
    'and the download check reads its game');

  // Vortex hands a link only to the download waiting for that game, mod and file, so a link for
  // another file is never taken for this one.
  const other = 'nxm://newvegas/mods/100/files/999?key=b&expires=1&user_id=7';
  const both = JSON.stringify({ links: [other, VORTEX_URL] });
  assert.equal(Parser.nxmFileId(VORTEX_URL), '200');
  assert.equal(Parser.nxmFileId('nxm://newvegas/mods/100/files/0200/?key=a'), '200', 'leading zeros and a trailing slash read as Vortex reads them');
  assert.equal(Parser.nxmFileId('nxm://newvegas/collections/abc/revisions/3'), '', 'a collection link names no file');
  assert.equal(Parser.findSignedNxmLink(both), other, 'without a file id the first signed link is taken');
  assert.equal(Parser.findSignedNxmLink(both, { fileId: '200' }), VORTEX_URL, 'with one, the link for that file');
  assert.equal(Parser.findSignedNxmLink(other, { fileId: '200' }), null, 'and never another file\'s');
  assert.equal(Parser.findDownloadLink(JSON.stringify({ url: other }), { mode: 'vortex', fileId: '200' }), null,
    'a generator answer that hands back another file\'s link gives no link');
  assert.equal(Parser.findDownloadLink(JSON.stringify({ url: VORTEX_URL }), { mode: 'vortex', fileId: '200' })?.url, VORTEX_URL);
  assert.match(Parser.explainMissingLink(JSON.stringify({ url: other }), { mode: 'vortex', fileId: '200' }), /nxm link for another file/,
    'and a report says so');
}

// Nexus's file components and /api/files/<id>/download routes name a file by its uid: the game id
// times 2^32 plus the file id (Final Fantasy XII is game 2304, so its file 2394 is 9895604652378).
// Taken as a file id, it matched no nxm link and made every right link look like another file's.
function readsFileUids(Parser) {
  const UID = '9895604652378';
  assert.equal(Parser.normalizeFileId(UID), '2394', 'a uid reads as the file id it carries');
  assert.equal(Parser.normalizeFileId(Number(UID)), '2394', 'as a number too');
  assert.equal(Parser.normalizeFileId('2394'), '2394');
  assert.equal(Parser.normalizeFileId(' 0200 '), '200', 'leading zeros and spaces read as the id');
  assert.equal(Parser.normalizeFileId('472446402760'), '200', 'a 12-digit uid (a game id under 233) is a uid as well');
  for (const bad of ['', '0', 'abc', '-5', '1.5', '3000000000', String(2304 * 2 ** 32), '99999999999999999999', null, undefined]) {
    assert.equal(Parser.normalizeFileId(bad), '', `${String(bad)} names no file`);
  }

  const nxm = (file) => `nxm://finalfantasy12/mods/375/files/${file}?key=k&expires=1&user_id=7`;
  const page = `<p>${nxm(2393)}</p><p>${nxm(2394)}</p>`;
  assert.equal(Parser.findSignedNxmLink(page, { fileId: UID }), nxm(2394), 'a uid scopes the search to its file');
  assert.equal(Parser.findSignedNxmLink(nxm(2393), { fileId: UID }), null, 'and never takes the other file');

  // Two files on one files tab, each modal naming its file only by uid, slashes escaped as Nexus writes them.
  const modal = (uid) => `<mod-download-modal file='${JSON.stringify({
    name: 'A', uid: Number(uid),
    downloadUrl: `https://www.nexusmods.com/api/files/${uid}/download`,
    vortexDownloadUrl: `https://www.nexusmods.com/api/files/${uid}/download?nmm=1`
  }).replace(/\//g, '\\/')}'></mod-download-modal>`;
  const tab = modal('9895604652377') + modal(UID);
  assert.equal(Parser.findDownloadLink(tab, { mode: 'vortex', fileId: '2394' })?.url,
    `https://www.nexusmods.com/api/files/${UID}/download?nmm=1`, 'the modal for the requested file is the one read');
  assert.doesNotMatch(Parser.explainMissingLink(modal('9895604652377'), { mode: 'vortex', fileId: '2394' }), /usable link/,
    'a modal that names another file by uid is not this file\'s link');
}

const Parser = workerRunsEveryCase();
{
  const gameId = 1704;
  const fileId = 200;
  const uid = gameId * 2 ** 32 + fileId;
  const route = `https://www.nexusmods.com/api/files/${uid}/download`;
  const options = { fileId, gameId, mode: 'browser', baseUrl: 'https://www.nexusmods.com/skyrimspecialedition/mods/1' };
  assert.equal(Parser.downloadRouteFor(route, options), route);
  assert.equal(Parser.downloadRouteFor(`/api/files/${uid}/download`, options), route);
  assert.equal(Parser.downloadRouteFor('/api/files/200?game=1704', options), 'https://www.nexusmods.com/api/files/200?game=1704');
  for (const wrong of [
    `/api/files/${1151 * 2 ** 32 + fileId}/download`, `/api/files/${uid + 1}/download`,
    '/api/files/200', `${route}?game=1151`, `${route}?game=1704&game=1151`,
    `${route}?nmm=1`, `${route}?nmm=0&nmm=1`, `${route}?nmm=10`, `${route}#other`,
    `${route}/extra`, route.replace('www.nexusmods.com', 'next.nexusmods.com'),
    route.replace('www.nexusmods.com', 'evil.example'), route.replace('https:', 'http:'),
    route.replace('www.', 'user@www.'), 'https://premium-files.nexus-cdn.com/a.zip'
  ]) assert.equal(Parser.downloadRouteFor(wrong, options), null, `untrusted resolver: ${wrong}`);
  assert.equal(Parser.downloadRouteFor(`${route}?nmm=1`, { ...options, mode: 'vortex' }), `${route}?nmm=1`);
  const html = `<mod-file-download file='${JSON.stringify({ fileId, downloadUrl: route })}'></mod-file-download>`;
  assert.equal(Parser.findDownloadRoute(html, options)?.url, route);
  assert.equal(Parser.findDownloadRoute(JSON.stringify([{ fileId: 201, downloadUrl: route }, { fileId, downloadUrl: route }]), options)?.url, route);
  assert.equal(Parser.findDownloadRoute(JSON.stringify({ fileId: 201, downloadUrl: route }), options), null);
  assert.equal(Parser.findDownloadRoute(JSON.stringify({ fileId, vortexDownloadUrl: `${route}?nmm=1` }), options), null);
  assert.equal(Parser.findDownloadRoute(JSON.stringify({ fileId, vortexDownloadUrl: `${route}?nmm=1` }), { ...options, mode: 'vortex' })?.url, `${route}?nmm=1`);
  assert.equal(Parser.findDownloadRoute(JSON.stringify({ fileId, downloadUrl: 'https://premium-files.nexus-cdn.com/a.zip' }), options), null);
  assert.equal(Parser.findDownloadRoute(VORTEX_URL, { ...options, mode: 'vortex' }), null, 'a signed nxm link is not an HTTP resolver');
}
// Issue #3 (Firefox, Amethyst, Fallout: New Vegas): file ids there have ten digits (1000160600). A link
// is still found, for a browser download and for Vortex, and the file id is not cut short.
function readsTenDigitFileIds(P) {
  const options = { fileId: '1000160600', gameId: '130' };
  const cdn = 'https://cf-files.nexus-cdn.com/130/90824/Some Mod-90824-1-0-1700000000.zip?md5=abc&expires=1800000000&user_id=1';
  assert.equal(P.normalizeFileId('1000160600'), '1000160600');
  assert.ok(P.findDownloadLink(JSON.stringify({ url: cdn }), { ...options, mode: 'browser' })?.url.startsWith('https://cf-files.nexus-cdn.com/130/90824/'),
    'a browser link for a ten-digit file id');
  const nxm = 'nxm://newvegas/mods/90824/files/1000160600?key=abc&expires=1800000000&user_id=1';
  assert.equal(P.findDownloadLink(nxm, { ...options, mode: 'vortex' })?.url, nxm, 'and a Vortex link');
}
workerEdgeCases(Parser);
readsTenDigitFileIds(Parser);
readsFileUids(Parser);
failsClosedWithoutShared();
readsVortexLinksOnLegacyChromium();
console.log('download-url parser behavior OK');
