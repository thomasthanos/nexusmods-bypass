#!/usr/bin/env node
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname, extname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = join(root, 'src');

const ALLOWLIST = [
  { path: 'manifest.json' },
  { path: 'LICENSE-GPL-3.0-or-later.txt' },
  { path: 'background.js' },
  { path: 'lib', ext: ['.js'] },
  { path: 'content', ext: ['.js', '.css'] },
  { path: 'popup', ext: ['.js', '.css', '.html'] },
  { path: 'onboarding', ext: ['.js', '.css', '.html'] },
  { path: 'report-page', ext: ['.js', '.css', '.html'] },
  { path: 'debug-page', ext: ['.js', '.css', '.html'] },
  { path: 'icons', ext: ['.png'] },
  { path: '_locales', ext: ['.json'] }
];

const FORBIDDEN = [
  /^tools\//, /^internal\//, /^dist\//, /^\.claude\//,
  /\.md$/i, /\.zip$/i, /\.aep$/i, /\.mp4$/i, /(^|\/)\.[^/]/,
  // Test code and fixtures inside a packaged folder would ship with the extension.
  /(^|\/)(?:tests?|__tests__|fixtures|node_modules)\//i, /\.(?:test|spec)\.[cm]?js$/i
];

const fail = (message) => {
  console.error(`FAIL: ${message}`);
  process.exit(1);
};

// The release gate: nothing is packaged unless every check passes. Paths are from the repository root.
const CHECKS = [
  'tools/check-locales.mjs',
  'tests/unit/check-locales-test.mjs',
  'tests/unit/vortex-preflight-test.mjs',
  'tests/unit/nnw-parser-test.mjs',
  'tests/unit/download-parser-test.mjs',
  'tests/unit/background-rules-test.mjs',
  'tests/unit/background-queue-test.mjs',
  'tests/unit/background-downloads-test.mjs',
  'tests/unit/background-reports-test.mjs',
  'tests/unit/response-matrix-worker-test.mjs',
  'tests/unit/auto-reports-test.mjs',
  'tests/unit/report-consent-test.mjs',
  'tests/unit/wabbajack-importer-test.mjs',
  'tests/unit/content-helpers-test.mjs',
  'tests/unit/report-builder-test.mjs',
  'tests/unit/page-check-test.mjs',
  'tests/unit/dom-fixtures-test.mjs',
  'workers/relay/test/relay-test.mjs',
  'workers/relay/test/relay-diagnostics-test.mjs',
  'workers/relay/test/discord-dispatch-test.mjs',
  'tests/unit/discord-notification-test.mjs',
  'tests/unit/manifest-diff-test.mjs',
  'tests/unit/nexus-api-test.mjs',
  'tests/unit/debug-view-test.mjs',
  'tests/unit/ux-friendly-test.mjs',
  'tests/unit/settings-ui-test.mjs'
];
const CHECK_TIMEOUT_MS = 5 * 60 * 1000;

// A test file this list does not name never runs, so it cannot fail; and tools/ holds scripts, not tests.
const isTest = (name) => /-test\.[cm]?js$/.test(name);
const strays = readdirSync(join(root, 'tools')).filter(isTest);
if (strays.length) fail(`tools/ holds build and CI scripts only; move ${strays.join(', ')} to tests/unit/.`);
const unlisted = ['tests/unit', 'workers/relay/test']
  .flatMap((dir) => readdirSync(join(root, dir)).filter(isTest).map((name) => `${dir}/${name}`))
  .filter((file) => !CHECKS.includes(file));
if (unlisted.length) fail(`tests the release gate does not run: ${unlisted.join(', ')} — add them to CHECKS.`);

// The suites share no files or ports (each makes its own temporary folders), so several run at once. Each
// one's output is held back and printed in CHECKS order. NXTK_TEST_JOBS=1 runs them one at a time.
const JOBS = Math.max(1, Math.floor(Number(process.env.NXTK_TEST_JOBS)) || Math.min(4, availableParallelism()));
const children = new Set();

function runCheck(check) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [join(root, check)], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    children.add(child);
    const stdout = [];
    const stderr = [];
    child.stdout.on('data', (chunk) => stdout.push(chunk));
    child.stderr.on('data', (chunk) => stderr.push(chunk));
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, CHECK_TIMEOUT_MS);
    const settle = (fields) => {
      clearTimeout(timer);
      children.delete(child);
      resolve({ check, timedOut, stdout: Buffer.concat(stdout).toString('utf8'), stderr: Buffer.concat(stderr).toString('utf8'), ...fields });
    };
    child.on('error', (error) => settle({ error }));
    child.on('close', (status, signal) => settle({ status, signal }));
  });
}

function problemWith(run) {
  const { check } = run;
  if (run.timedOut) return `${check} did not finish within ${CHECK_TIMEOUT_MS / 60000} minutes — package not built.`;
  if (run.error) return `${check} could not run: ${run.error.message} — package not built.`;
  if (run.status !== 0) return `${check} did not pass (${run.status ?? run.signal}) — package not built.`;
  // A test whose promise chain stalls on a promise that never settles exits 0 having skipped every step
  // after it. Each test ends by printing an OK line, which only a run that got there prints.
  const last = run.stdout.trim().split(/\r?\n/).pop() || '';
  if (!/\b(?:OK|passed)\b/.test(last)) {
    return `${check} exited 0 without its closing OK line (last line: "${last.slice(0, 120)}") — a step in it never finished. Package not built.`;
  }
  return '';
}

// Suites start in CHECKS order as slots free up.
let active = 0;
const waiting = [];
const slot = () => new Promise((resolve) => { if (active < JOBS) { active += 1; resolve(); } else waiting.push(resolve); });
const freeSlot = () => { const next = waiting.shift(); if (next) next(); else active -= 1; };
let stopped = false;
const runs = CHECKS.map(async (check) => {
  await slot();
  try {
    return stopped ? null : await runCheck(check);
  } finally {
    freeSlot();
  }
});
for (const pending of runs) {
  const run = await pending;
  process.stdout.write(run.stdout);
  process.stderr.write(run.stderr);
  const problem = problemWith(run);
  if (problem) {
    stopped = true;
    for (const child of children) child.kill('SIGKILL');
    fail(problem);
  }
}

function walk(absolute, prefix, allowedExt) {
  const found = [];
  for (const name of readdirSync(absolute).sort()) {
    const child = join(absolute, name);
    const entryName = prefix ? `${prefix}/${name}` : name;
    if (statSync(child).isDirectory()) {
      found.push(...walk(child, entryName, allowedExt));
    } else if (!allowedExt || allowedExt.includes(extname(name).toLowerCase())) {
      found.push(entryName);
    }
  }
  return found;
}

const entryNames = [];
for (const rule of ALLOWLIST) {
  const absolute = join(pkg, rule.path);
  if (!existsSync(absolute)) fail(`allowlisted path is missing: ${rule.path}`);
  if (statSync(absolute).isDirectory()) {
    entryNames.push(...walk(absolute, rule.path, rule.ext));
  } else {
    entryNames.push(rule.path);
  }
}
entryNames.sort();

for (const name of entryNames.filter((entry) => entry.endsWith('.js'))) {
  const syntax = spawnSync(process.execPath, ['--check', join(pkg, name)], {
    cwd: root,
    encoding: 'utf8'
  });
  if (syntax.status !== 0) {
    fail(`${name} does not parse as JavaScript:\n${String(syntax.stderr || syntax.stdout || '').trim()}`);
  }
}

for (const name of entryNames) {
  const hit = FORBIDDEN.find((pattern) => pattern.test(name));
  if (hit) fail(`${name} matched a forbidden pattern (${hit}) — check ALLOWLIST.`);
  if (!/^[\x20-\x7E]+$/.test(name)) fail(`entry name is not plain ASCII: ${name}`);
}

let manifest;
try {
  manifest = JSON.parse(readFileSync(join(pkg, 'manifest.json'), 'utf8'));
} catch (cause) {
  fail(`manifest.json is not valid JSON — ${cause.message}`);
}

const version = String(manifest.version || '');
if (!/^\d+\.\d+\.\d+$/.test(version)) fail(`manifest version is not x.y.z: "${version}"`);

// The release workflow refuses a tag whose package files disagree; this says so before a PR is merged.
{
  const read = (file) => (existsSync(join(root, file)) ? JSON.parse(readFileSync(join(root, file), 'utf8')) : null);
  const npmPackage = read('package.json');
  const lock = read('package-lock.json');
  for (const [label, value] of [
    ['package.json version', npmPackage?.version],
    ['package-lock.json version', lock?.version],
    ['package-lock.json packages[""].version', lock?.packages?.['']?.version]
  ]) {
    if (value !== undefined && value !== version) fail(`${label} is ${value}, but manifest.json is ${version}`);
  }
}

// Only <locale>/messages.json belongs under _locales; anything else there would be packaged as is.
for (const name of entryNames.filter((n) => n.startsWith('_locales/'))) {
  if (!/^_locales\/[A-Za-z]{2,3}(?:_[A-Za-z0-9]{2,4})?\/messages\.json$/.test(name)) {
    fail(`${name} is not a locale catalogue (_locales/<locale>/messages.json)`);
  }
}

for (const name of entryNames.filter((n) => n.startsWith('_locales/'))) {
  try {
    JSON.parse(readFileSync(join(pkg, name), 'utf8'));
  } catch (cause) {
    fail(`${name} is not valid JSON — ${cause.message}`);
  }
}

function collectReferenced(source) {
  const referenced = new Set();
  for (const script of source.content_scripts || []) {
    for (const file of [...(script.js || []), ...(script.css || [])]) referenced.add(file);
  }
  if (source.background?.service_worker) referenced.add(source.background.service_worker);
  for (const file of source.background?.scripts || []) referenced.add(file);
  if (source.action?.default_popup) referenced.add(source.action.default_popup);
  for (const icons of [source.icons, source.action?.default_icon]) {
    for (const path of Object.values(icons || {})) referenced.add(path);
  }
  // Pages and resources a manifest can name besides those, so adding one cannot ship a dead link.
  for (const page of [source.options_ui?.page, source.options_page, source.devtools_page, source.side_panel?.default_path,
    ...Object.values(source.chrome_url_overrides || {})]) {
    if (page) referenced.add(page);
  }
  for (const entry of source.web_accessible_resources || []) {
    for (const resource of entry.resources || []) if (!resource.includes('*')) referenced.add(resource);
  }
  return referenced;
}

const packaged = new Set(entryNames);

function assertReferencesArePackaged(source, label) {
  const missing = [...collectReferenced(source)].filter((file) => !packaged.has(file));
  if (missing.length) {
    fail(`the ${label} manifest references files the package does not include:\n  ${missing.join('\n  ')}`);
  }
}

assertReferencesArePackaged(manifest, 'Chrome');

// The packaged files the worker imports, in the order it imports them.
function workerImports() {
  const worker = String(manifest.background?.service_worker || '');
  if (!worker) return [];
  const source = readFileSync(join(pkg, worker), 'utf8');
  const baseDir = worker.includes('/') ? worker.slice(0, worker.lastIndexOf('/')) : '';
  const targets = [];
  for (const call of source.matchAll(/\bimportScripts\s*\(([^)]*)\)/g)) {
    const references = [...call[1].matchAll(/(['"])([^'"]+)\1/g)].map((match) => match[2]);
    if (!references.length) fail(`${worker}: importScripts must use packaged literal paths`);
    for (const reference of references) {
      targets.push(relative(pkg, join(pkg, baseDir, reference)).replace(/\\/g, '/'));
    }
  }
  return targets;
}

function assertWorkerImportsArePackaged() {
  const missing = workerImports().filter((target) => !packaged.has(target));
  if (missing.length) fail(`service-worker imports are not packaged:\n  ${missing.join('\n  ')}`);
}

assertWorkerImportsArePackaged();

for (const [index, script] of (manifest.content_scripts || []).entries()) {
  const files = script.js || [];
  const errorsIndex = files.indexOf('content/errors.js');
  const classifierIndex = files.indexOf('lib/response-classifier.js');
  if (errorsIndex !== -1 && (classifierIndex === -1 || classifierIndex > errorsIndex)) {
    fail(`content_scripts[${index}] must load lib/response-classifier.js before content/errors.js`);
  }
  const nnwIndex = files.indexOf('content/nnw.js');
  const sharedIndex = files.indexOf('lib/shared.js');
  const parserIndex = files.indexOf('lib/download-url-parser.js');
  if (nnwIndex !== -1 && (sharedIndex === -1 || parserIndex === -1 || sharedIndex > parserIndex || parserIndex > nnwIndex)) {
    fail(`content_scripts[${index}] must load lib/shared.js, then lib/download-url-parser.js, before content/nnw.js`);
  }
}

const HTML_REFERENCE = /<(script|link|img)\b[^>]*?\b(?:src|href)\s*=\s*["']([^"']+)["']/gi;
const EXTERNAL_REFERENCE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;

function assertHtmlReferencesArePackaged() {
  const problems = [];
  for (const name of entryNames.filter((n) => n.endsWith('.html'))) {
    const source = readFileSync(join(pkg, name), 'utf8');
    const baseDir = name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : '';
    for (const [, tag, reference] of source.matchAll(HTML_REFERENCE)) {
      // Manifest V3 runs no code it did not ship: a remote script or stylesheet is refused by the stores.
      if (/^(?:https?:)?\/\//i.test(reference) && tag.toLowerCase() !== 'img') {
        problems.push(`${name}: <${tag}> loads ${reference} from the network; package it instead`);
        continue;
      }
      if (EXTERNAL_REFERENCE.test(reference)) continue;
      if (reference.startsWith('/')) {
        problems.push(`${name}: "${reference}" is an absolute path — nothing resolves it inside the package`);
        continue;
      }
      const target = relative(pkg, join(pkg, baseDir, reference.split(/[?#]/)[0])).replace(/\\/g, '/');
      if (!packaged.has(target)) problems.push(`${name}: "${reference}" resolves to ${target}, which is not packaged`);
    }
  }
  if (problems.length) fail(`packaged HTML references files the package does not include:\n  ${problems.join('\n  ')}`);
}

assertHtmlReferencesArePackaged();

// The extension pages' CSP has no 'unsafe-eval', so eval and new Function throw at run time instead of
// failing a test; and a store review rejects them.
for (const name of entryNames.filter((entry) => entry.endsWith('.js'))) {
  const source = readFileSync(join(pkg, name), 'utf8');
  const hit = source.match(/(?<![\w$.])eval\s*\(|\bnew\s+Function\s*\(/);
  if (hit) fail(`${name} uses ${hit[0].trim()} — not allowed in a Manifest V3 package`);
}

// The worker loads shared.js rather than carrying copies of its defaults, redaction rules and
// download-target checks, so a copy creeping back in is the drift this build refuses.
function assertWorkerUsesShared() {
  const imports = workerImports();
  for (const required of ['lib/shared.js', 'lib/download-url-parser.js']) {
    if (!imports.includes(required)) fail(`background.js must importScripts ${required}`);
  }
  if (imports.indexOf('lib/shared.js') > imports.indexOf('lib/download-url-parser.js')) {
    fail('background.js must import lib/shared.js before lib/download-url-parser.js');
  }
  const worker = readFileSync(join(pkg, 'background.js'), 'utf8');
  for (const needle of ['DEFAULTS = {', 'SENSITIVE_PARAM_NAMES = ', 'function validateDownloadTarget(']) {
    if (worker.includes(needle)) fail(`background.js carries its own ${needle.trim()} — use lib/shared.js instead`);
  }
}

assertWorkerUsesShared();

// The worker adds these files to a page the first time it needs them (loadBundle in content/ui.js). Each has
// to be packaged, must not also be a manifest content script — a second copy would run over the first —
// and comes after the files it builds on. The page and the worker have to agree on which bundles exist.
function assertContentBundles() {
  const bundles = readLiteralAfter(readFileSync(join(pkg, 'background.js'), 'utf8'),
    'const CONTENT_BUNDLES = ', '{', '}', 'background.js');
  const asked = readLiteralAfter(readFileSync(join(pkg, 'content/ui.js'), 'utf8'),
    'const BUNDLES = ', '{', '}', 'content/ui.js');
  const declared = new Set((manifest.content_scripts || []).flatMap((script) => script.js || []));
  const problems = [];
  for (const [name, files] of Object.entries(bundles)) {
    if (!Array.isArray(files) || !files.length) {
      problems.push(`${name} lists no files`);
      continue;
    }
    for (const file of files) {
      if (!packaged.has(file)) problems.push(`${name}: ${file} is not packaged`);
      if (declared.has(file)) problems.push(`${name}: ${file} is also a manifest content script`);
    }
  }
  for (const [name, first, then] of [
    ['collection', 'content/ndc.js', 'content/ui-collection.js'],
    ['wabbajack', 'content/zip-reader.js', 'content/wabbajack-importer.js'],
    ['wabbajack', 'content/wabbajack-importer.js', 'content/ui-wabbajack.js']
  ]) {
    const files = Array.isArray(bundles[name]) ? bundles[name] : [];
    const at = files.indexOf(first);
    if (at === -1 || at > files.indexOf(then)) problems.push(`${name} must list ${first} before ${then}`);
  }
  const workerNames = Object.keys(bundles).sort().join(', ');
  const pageNames = Object.keys(asked).sort().join(', ');
  if (workerNames !== pageNames) problems.push(`content/ui.js asks for ${pageNames}; the worker has ${workerNames}`);
  if (problems.length) fail(`CONTENT_BUNDLES in background.js:\n  ${problems.join('\n  ')}`);
}

assertContentBundles();

// The popup builds bug reports with report.js, which extends what shared.js defines.
function assertPopupLoadsReport() {
  const popup = readFileSync(join(pkg, 'popup/popup.html'), 'utf8');
  const at = ['../lib/shared.js', '../lib/report.js', 'popup.js'].map((file) => popup.indexOf(`<script src="${file}"></script>`));
  if (at.includes(-1) || at[0] > at[1] || at[1] > at[2]) {
    fail('popup/popup.html must load ../lib/shared.js, then ../lib/report.js, before popup.js');
  }
}

assertPopupLoadsReport();

function readLiteralAfter(source, needle, openChar, closeChar, file) {
  const start = source.indexOf(needle);
  if (start === -1) fail(`${file}: no ${needle.trim()} literal found`);
  const open = source.indexOf(openChar, start);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === openChar) depth += 1;
    else if (source[i] === closeChar) {
      depth -= 1;
      if (depth === 0) {
        try {
          return new Function(`return ${source.slice(open, i + 1)}`)();
        } catch (cause) {
          fail(`${file}: ${needle.trim()} is not a plain literal — ${cause.message}`);
        }
      }
    }
  }
  return fail(`${file}: ${needle.trim()} is unterminated`);
}

function assertRedactionIsConsistent() {
  const source = readFileSync(join(pkg, 'lib/shared.js'), 'utf8');
  const sensitive = readLiteralAfter(source, 'SENSITIVE_PARAM_NAMES = ', '[', ']', 'lib/shared.js');
  const ambiguous = [...readLiteralAfter(source, 'AMBIGUOUS_PARAM_NAMES = new Set(', '[', ']', 'lib/shared.js')];
  for (const name of ambiguous) {
    if (!sensitive.includes(name)) {
      fail(`lib/shared.js: "${name}" is exempt from the loose redaction rule but is not a sensitive name`);
    }
  }
}

assertRedactionIsConsistent();

const GECKO_ID = 'nexus-mods-bypass@thomasthanos.github.io';

const GECKO_MIN_VERSION = '140.0';

// Every permission the package asks for, each one explained in README.md, PRIVACY.md and the store
// listing. A new permission that shows a warning stops an update until the user accepts it, so one is
// never added without changing this list on purpose.
const EXPECTED_PERMISSIONS = ['storage', 'downloads', 'downloads.ui', 'scripting', 'alarms'];
// Chromium-only: Firefox has no downloads.setUiOptions and rejects the unknown permission.
const CHROME_ONLY_PERMISSIONS = ['downloads.ui'];
const EXPECTED_HOST_PERMISSIONS = ['https://www.nexusmods.com/*'];
// Reports use ordinary CORS, without additional host permissions. The one optional host is JDownloader's
// local External Interface, asked for only when the person sends links to it (PRIVACY.md, issue #56).
const EXPECTED_OPTIONAL_HOST_PERMISSIONS = ['http://127.0.0.1:9666/*'];
// Firefox also asks, once, to read the CDN's Content-Disposition: it names a download by its link alone, and
// a newer Nexus file's link has no name (issue #62, PRIVACY.md). Chromium reads the name from the answer.
const FIREFOX_OPTIONAL_HOST_PERMISSIONS = ['http://127.0.0.1/*', 'https://*.nexus-cdn.com/*'];

function assertPermissions(source) {
  const same = (actual, expected) => JSON.stringify([...(actual || [])].sort()) === JSON.stringify([...expected].sort());
  if (!same(source.permissions, EXPECTED_PERMISSIONS)) {
    fail(`manifest permissions are ${JSON.stringify(source.permissions || [])}, expected ${JSON.stringify(EXPECTED_PERMISSIONS)}`);
  }
  if (!same(source.host_permissions, EXPECTED_HOST_PERMISSIONS)) {
    fail(`manifest host_permissions are ${JSON.stringify(source.host_permissions || [])}, expected ${JSON.stringify(EXPECTED_HOST_PERMISSIONS)}`);
  }
  if (source.optional_permissions?.length || !same(source.optional_host_permissions, EXPECTED_OPTIONAL_HOST_PERMISSIONS)) {
    fail('manifest declares optional permissions that nothing documents');
  }
}

assertPermissions(manifest);

function assertChromeManifest(source) {
  if (source.manifest_version !== 3) fail(`manifest_version is ${source.manifest_version}, expected 3`);
  for (const key of ['name', 'description', 'default_locale']) {
    if (!source[key]) fail(`manifest.json has no ${key}`);
  }
  if (source.background?.scripts) fail('manifest.json declares background.scripts; Chromium needs service_worker (the Firefox build adds scripts)');
  if (source.browser_specific_settings) fail('manifest.json carries browser_specific_settings; the Firefox build adds them, Chromium warns about them');
  const csp = JSON.stringify(source.content_security_policy || {});
  if (/unsafe-eval|https?:/i.test(csp)) fail(`manifest.json CSP allows eval or remote code: ${csp}`);
}

assertChromeManifest(manifest);

function toFirefoxManifest(source) {
  const firefox = JSON.parse(JSON.stringify(source));
  firefox.permissions = (firefox.permissions || []).filter((name) => !CHROME_ONLY_PERMISSIONS.includes(name));
  firefox.optional_host_permissions = [...FIREFOX_OPTIONAL_HOST_PERMISSIONS];

  firefox.browser_specific_settings = {
    gecko: {
      id: GECKO_ID,
      strict_min_version: GECKO_MIN_VERSION,
      data_collection_permissions: { required: ['none'] }
    }
  };

  const worker = source.background?.service_worker;
  if (!worker) fail('manifest.json has no background.service_worker to map onto Firefox.');
  // A Firefox background page has no importScripts, so the worker's imports load before it,
  // in the order the worker imports them.
  firefox.background = { scripts: [...workerImports(), worker] };

  return firefox;
}

const firefoxManifest = toFirefoxManifest(manifest);
assertReferencesArePackaged(firefoxManifest, 'Firefox');

// What addons.mozilla.org and Firefox 140+ check when the package is uploaded or installed.
function assertFirefoxManifest(firefox) {
  const gecko = firefox.browser_specific_settings?.gecko || {};
  if (!/^(?:[\w.+-]+@[\w.-]+|\{[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\})$/i.test(String(gecko.id || ''))) {
    fail(`Firefox: gecko.id "${gecko.id}" is neither an e-mail-style id nor a {UUID}`);
  }
  const [major] = String(gecko.strict_min_version || '').split('.').map(Number);
  if (!(major >= 140)) fail(`Firefox: strict_min_version is "${gecko.strict_min_version}"; this package is built and tested for 140 and later`);
  const required = gecko.data_collection_permissions?.required;
  if (!Array.isArray(required) || !required.length) fail('Firefox: data_collection_permissions.required must be declared (AMO requires it)');
  if (firefox.background?.service_worker) fail('Firefox: background.service_worker is not supported; use background.scripts');
  const scripts = firefox.background?.scripts || [];
  if (scripts[scripts.length - 1] !== manifest.background.service_worker) fail('Firefox: background.scripts must end with the worker');
  if (scripts.indexOf('lib/shared.js') > scripts.indexOf('lib/download-url-parser.js')) fail('Firefox: lib/shared.js must load before lib/download-url-parser.js');
  const unsupported = (firefox.permissions || []).filter((name) => CHROME_ONLY_PERMISSIONS.includes(name));
  if (unsupported.length) fail(`Firefox: Chromium-only permissions remain: ${unsupported.join(', ')}`);
  for (const key of ['minimum_chrome_version', 'side_panel', 'offline_enabled', 'update_url', 'key']) {
    if (key in firefox) fail(`Firefox: "${key}" is a Chromium-only manifest key`);
  }
}

assertFirefoxManifest(firefoxManifest);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let value = i;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xEDB88320 ^ (value >>> 1) : value >>> 1;
    }
    table[i] = value >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xFFFFFFFF;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

const DOS_TIME = 0;
const DOS_DATE = 0x0021;

// Fixed timestamps make identical sources produce identical archives.
function buildArchive(names, replacements = new Map(), { verbose = false } = {}) {
  const chunks = [];
  const directory = [];
  let offset = 0;

  for (const name of names) {
    const raw = replacements.get(name) ?? readFileSync(join(pkg, name));
    const deflated = deflateRawSync(raw, { level: 9 });
    const useDeflate = deflated.length < raw.length;
    const body = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const nameBytes = Buffer.from(name, 'ascii');

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034B50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc32(raw), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014B50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc32(raw), 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);

    chunks.push(local, nameBytes, body);
    directory.push(central, nameBytes);
    offset += local.length + nameBytes.length + body.length;

    if (verbose) {
      console.log(`  ${String(raw.length).padStart(7)} -> ${String(body.length).padStart(7)}  ${name}`);
    }
  }

  const centralBuffer = Buffer.concat(directory);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054B50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(names.length, 8);
  eocd.writeUInt16LE(names.length, 10);
  eocd.writeUInt32LE(centralBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...chunks, centralBuffer, eocd]);
}

// A description in messages.json is a note for translators that no browser ever shows, and most of the
// English catalogue is those notes. The package carries each catalogue without them and compacted, with
// every key, message and placeholder exactly as written — checked here before any archive is built.
function packagedLocale(name) {
  const source = JSON.parse(readFileSync(join(pkg, name), 'utf8'));
  const kept = {};
  for (const [key, entry] of Object.entries(source)) {
    if (!entry || typeof entry.message !== 'string') fail(`${name}: "${key}" has no message`);
    const { description, ...rest } = entry;
    if (rest.placeholders) {
      rest.placeholders = Object.fromEntries(Object.entries(rest.placeholders)
        .map(([placeholder, { example, ...definition }]) => [placeholder, definition]));
    }
    kept[key] = rest;
  }

  const text = JSON.stringify(kept);
  const packaged = JSON.parse(text);
  if (Object.keys(packaged).join('\n') !== Object.keys(source).join('\n')) {
    fail(`${name}: packaging changed the keys`);
  }
  const placeholderContent = (entry) => JSON.stringify(Object.entries(entry.placeholders || {})
    .map(([placeholder, definition]) => [placeholder, definition?.content]));
  for (const [key, entry] of Object.entries(source)) {
    if (packaged[key].message !== entry.message) fail(`${name}: packaging changed the message of "${key}"`);
    if (placeholderContent(packaged[key]) !== placeholderContent(entry)) {
      fail(`${name}: packaging changed the placeholders of "${key}"`);
    }
  }
  return Buffer.from(text, 'utf8');
}

const localeReplacements = new Map(entryNames
  .filter((name) => name.startsWith('_locales/'))
  .map((name) => [name, packagedLocale(name)]));

const outDir = join(root, 'dist');
mkdirSync(outDir, { recursive: true });

// Reads an archive back the way an unzip tool does: every entry is found from the central directory,
// inflated, and checked against its CRC, its size and the bytes it was built from.
function verifyArchive(fileName, archive, replacements) {
  const end = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) fail(`${fileName}: no end-of-central-directory record`);
  const count = archive.readUInt16LE(end + 10);
  if (count !== entryNames.length) fail(`${fileName}: holds ${count} entries, expected ${entryNames.length}`);
  let at = archive.readUInt32LE(end + 16);
  for (let index = 0; index < count; index += 1) {
    if (archive.readUInt32LE(at) !== 0x02014b50) fail(`${fileName}: central directory entry ${index} is corrupt`);
    const method = archive.readUInt16LE(at + 10);
    const crc = archive.readUInt32LE(at + 16);
    const compressed = archive.readUInt32LE(at + 20);
    const size = archive.readUInt32LE(at + 24);
    const nameLength = archive.readUInt16LE(at + 28);
    const skip = nameLength + archive.readUInt16LE(at + 30) + archive.readUInt16LE(at + 32);
    const offset = archive.readUInt32LE(at + 42);
    const name = archive.toString('ascii', at + 46, at + 46 + nameLength);
    if (name !== entryNames[index]) fail(`${fileName}: entry ${index} is ${name}, expected ${entryNames[index]}`);
    if (archive.readUInt32LE(offset) !== 0x04034b50) fail(`${fileName}: ${name} has no local header`);
    const start = offset + 30 + archive.readUInt16LE(offset + 26) + archive.readUInt16LE(offset + 28);
    const body = archive.subarray(start, start + compressed);
    let data;
    if (method === 8) data = inflateRawSync(body);
    else if (method === 0) data = body;
    else fail(`${fileName}: ${name} uses compression method ${method}`);
    if (data.length !== size || crc32(data) !== crc) fail(`${fileName}: ${name} does not match its size or CRC`);
    const source = replacements.get(name) ?? readFileSync(join(pkg, name));
    if (!data.equals(source)) fail(`${fileName}: ${name} differs from the file it was built from`);
    at += 46 + skip;
  }
}

const written = [];
function emit(fileName, archive, replacements) {
  verifyArchive(fileName, archive, replacements);
  const outPath = join(outDir, fileName);
  writeFileSync(outPath, archive);
  if (!readFileSync(outPath).equals(archive)) {
    fail(`${fileName} does not match the archive assembled from the current source tree`);
  }
  const shown = relative(process.cwd(), outPath).replace(/\\/g, '/');
  written.push(`${shown}  (${(archive.length / 1024).toFixed(1)} KB)`);
}

// Relay flag: the report page shows "Send" as available only when the relay is deployed. Set
// NXTK_RELAY_CONFIGURED=1 for a build made after `wrangler deploy` (workers/relay/README.md); otherwise the
// flag in src/lib/shared.js is packaged as written.
const RELAY_FLAG = /const RELAY_CONFIGURED = (true|false);/;
{
  const shared = readFileSync(join(pkg, 'lib/shared.js'), 'utf8');
  if (!RELAY_FLAG.test(shared)) fail('lib/shared.js must declare `const RELAY_CONFIGURED = true|false;`');
  const wanted = process.env.NXTK_RELAY_CONFIGURED;
  if (wanted === '1' || wanted === '0') {
    localeReplacements.set('lib/shared.js', Buffer.from(shared.replace(RELAY_FLAG, `const RELAY_CONFIGURED = ${wanted === '1'};`), 'utf8'));
  }
  console.log(`Relay: ${(wanted ? wanted === '1' : shared.match(RELAY_FLAG)[1] === 'true') ? 'configured' : 'not configured (Send shows as unavailable)'}`);
}

emit(`nexus.mods.bypass-${version}.zip`, buildArchive(entryNames, localeReplacements, { verbose: true }), localeReplacements);

const firefoxOverride = new Map([
  ...localeReplacements,
  ['manifest.json', Buffer.from(`${JSON.stringify(firefoxManifest, null, 2)}\n`, 'utf8')]
]);
emit(`nexus.mods.bypass-${version}-firefox.zip`, buildArchive(entryNames, firefoxOverride), firefoxOverride);

console.log(`\nv${version} — ${entryNames.length} files`);
console.log(`Chrome/Edge:  ${written[0]}`);
console.log(`Firefox/AMO:  ${written[1]}`);
console.log(`              id ${GECKO_ID}, Firefox ${GECKO_MIN_VERSION}+`);
