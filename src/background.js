// shared.js holds the settings defaults, redaction and download-target rules the pages use;
// loading that same file here is what keeps the worker from drifting away from them.
if (typeof importScripts === 'function') {
  if (!globalThis.NXTK) importScripts('lib/shared.js');
  if (!globalThis.NXTKResponseClassifier) importScripts('lib/response-classifier.js');
  if (!globalThis.NXTKDownloadParser) importScripts('lib/download-url-parser.js');
  if (!globalThis.NXTKAutoReports) importScripts('lib/auto-reports.js');
}

const NXTK = globalThis.NXTK;
if (!NXTK?.validateDownloadTarget) throw new Error('shared-not-loaded');

const RESPONSE_CLASSIFIER = globalThis.NXTKResponseClassifier;
if (!RESPONSE_CLASSIFIER) throw new Error('response-classifier-not-loaded');

const DOWNLOAD_PARSER = globalThis.NXTKDownloadParser;
if (!DOWNLOAD_PARSER) throw new Error('download-url-parser-not-loaded');

const LEGACY_SETTINGS_KEYS = ['PlayErrorSound', 'ErrorSoundUrl', 'QuietSiteErrors', 'HideDownloadBar'];

const LEGACY_SPEED_DEFAULT = 1.5;
// A copy updating from 2.4.2 or later already went through this migration on an earlier update.
const LEGACY_SPEED_LAST_VERSION = '2.4.2';

function isVersionBefore(version, reference) {
  const parse = (value) => String(value || '').split('.').map((part) => Number.parseInt(part, 10) || 0);
  const left = parse(version);
  const right = parse(reference);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] || 0) - (right[index] || 0);
    if (difference) return difference < 0;
  }
  return false;
}

function getRuntimeError() {
  try {
    return chrome.runtime.lastError?.message || '';
  } catch (_) {
    return 'The extension context is no longer available.';
  }
}

// The worker's own storms (an alarm or listener failing on every event) are held back the same way
// pages hold back theirs (NXTK.recordError).
const admitBackgroundError = NXTK.createErrorThrottle();

function recordBackgroundError(context, cause) {
  const entry = NXTK.buildErrorEntry({
    code: 'background_error',
    context,
    userMessage: 'A background extension task failed.',
    technicalMessage: String(cause?.message || cause || ''),
    stack: String(cause?.stack || '')
  });
  if (!admitBackgroundError(entry)) return;
  appendErrorLogEntry(entry).catch(() => undefined);
}

const STORAGE_HISTORY_KEY = 'nxtk_ndc_history';
const HISTORY_TYPES = new Set(['all', 'mandatory', 'optional']);
// "Sent to Vortex" lists live beside the downloaded ones and never cause a skip.
const VORTEX_SENT_HISTORY_TYPES = new Set([...HISTORY_TYPES].map((type) => NXTK.vortexSentType(type)));
const isWritableHistoryType = (type) => HISTORY_TYPES.has(type) || VORTEX_SENT_HISTORY_TYPES.has(type);
const ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
const MAX_HISTORY_IDS = 10000;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

// Serialize storage writes per key to prevent lost updates.
const writeQueues = new Map();

function enqueueStorageTask(storageKey, task) {
  const previous = writeQueues.get(storageKey) || Promise.resolve();
  const next = previous.then(task, task);
  const settled = next.then(() => undefined, () => undefined);
  writeQueues.set(storageKey, settled);

  settled.then(() => {
    if (writeQueues.get(storageKey) === settled) writeQueues.delete(storageKey);
  });
  return next;
}

// strict: a read that fails rejects instead of returning the fallback. Use it before any write that
// is based on the value, since the fallback would overwrite what is actually stored.
function storageGetLocal(key, fallback, { strict = false } = {}) {
  return new Promise((resolve, reject) => {
    const failed = (error) => (strict ? reject(new Error(error)) : resolve(fallback));
    try {
      chrome.storage.local.get(key, (result) => {
        const error = getRuntimeError();
        if (error) return failed(error);
        const value = result ? result[key] : undefined;
        resolve(value === undefined ? fallback : value);
      });
    } catch (cause) {
      failed(String(cause?.message || cause));
    }
  });
}

function storageSetLocal(key, value) {
  return new Promise((resolve, reject) => {
    try {
      chrome.storage.local.set({ [key]: value }, () => {
        const error = getRuntimeError();
        if (error) return reject(new Error(error));
        resolve(true);
      });
    } catch (cause) {
      reject(cause instanceof Error ? cause : new Error(String(cause)));
    }
  });
}

const ERROR_LOG_REPEAT_WINDOW_MS = 30 * 60 * 1000;

// Code, context, status and where it was thrown: unhandled rejections all share one code and context,
// so without the frame a second, different bug was folded into the first one's entry.
function errorEntrySignature(entry) {
  return [
    String(entry?.code || ''),
    String(entry?.context || ''),
    Number.isInteger(entry?.status) ? String(entry.status) : '',
    NXTK.stackFrameOf(entry)
  ].join('|');
}

// Reports are opt-in. The persisted queue survives worker suspension and marks delivery only
// after the relay confirms it; repeated faults are grouped without delaying distinct new bugs.
const autoReports = new globalThis.NXTKAutoReports.Reporter({
  kit: NXTK, read: storageGetLocal, write: storageSetLocal, api: chrome
});
const privateDiagnostics = new globalThis.NXTKAutoReports.DiagnosticsReporter({
  kit: NXTK, read: storageGetLocal, write: storageSetLocal, api: chrome
});

async function maybeAutoReport(entry) {
  const settings = await storageGetLocal(NXTK.SETTINGS_KEY, null);
  return settings?.PrivateDiagnostics === true ? privateDiagnostics.enqueue(entry) : autoReports.enqueue(entry);
}

const AUTO_REPORT_PROMPT_KEY = 'nxtk_auto_report_prompt_v1';

async function armAutoReportPrompt() {
  return enqueueStorageTask(AUTO_REPORT_PROMPT_KEY, async () => {
    const seen = await storageGetLocal(AUTO_REPORT_PROMPT_KEY, null);
    const settings = await storageGetLocal(NXTK.SETTINGS_KEY, null);
    if (seen?.shown || !NXTK.RELAY_CONFIGURED) return;
    if (settings?.AutoErrorReports) {
      await storageSetLocal(AUTO_REPORT_PROMPT_KEY, { pending: false, shown: true });
      return;
    }
    await storageSetLocal(AUTO_REPORT_PROMPT_KEY, { pending: true, shown: false });
  });
}

async function claimAutoReportPrompt(_payload, sender) {
  // A single visible Nexus tab claims the invitation, even when several load together.
  if (typeof sender?.tab?.id !== 'number' || sender.frameId > 0
    || !NXTK.isNexusPageUrl(sender.url)) return false;
  return enqueueStorageTask(AUTO_REPORT_PROMPT_KEY, async () => {
    const prompt = await storageGetLocal(AUTO_REPORT_PROMPT_KEY, null);
    const settings = await storageGetLocal(NXTK.SETTINGS_KEY, null);
    if (!prompt?.pending || prompt.shown || settings?.AutoErrorReports || !NXTK.RELAY_CONFIGURED) return false;
    await storageSetLocal(AUTO_REPORT_PROMPT_KEY, { pending: false, shown: true });
    return true;
  });
}

// What an older version stored was cleaned by its own rules; an update cleans it once more by these.
async function cleanStoredLogs() {
  const rewrite = (key, clean) => enqueueStorageTask(key, async () => {
    const log = await storageGetLocal(key, [], { strict: true });
    if (Array.isArray(log) && log.length) await storageSetLocal(key, log.map(clean));
  });
  await rewrite(NXTK.DEBUG_LOG_KEY, (line) => ({ ...line, text: NXTK.sanitizeDiagnosticText(line?.text, 400) }));
  await rewrite(NXTK.ERROR_LOG_KEY, (entry) => ({ ...entry, ...NXTK.buildErrorEntry(entry) }));
}

function appendErrorLogEntry(entry) {
  return enqueueStorageTask(NXTK.ERROR_LOG_KEY, async () => {
    const stored = await storageGetLocal(NXTK.ERROR_LOG_KEY, [], { strict: true });
    const log = Array.isArray(stored) ? stored : [];
    const signature = errorEntrySignature(entry);

    // Counted in place: a retry loop would otherwise push the whole log out.
    for (let index = log.length - 1; index >= 0; index -= 1) {
      const candidate = log[index];
      if (errorEntrySignature(candidate) !== signature) continue;
      const lastAt = Number(candidate.lastAt || candidate.at) || 0;
      if (entry.at - lastAt > ERROR_LOG_REPEAT_WINDOW_MS) break;
      log[index] = {
        ...candidate,
        count: Math.max(1, Number(candidate.count) || 1) + 1,
        lastAt: entry.at,
        userMessage: entry.userMessage || candidate.userMessage,
        technicalMessage: entry.technicalMessage || candidate.technicalMessage,
        stack: entry.stack || candidate.stack,
        action: entry.action || candidate.action,
        url: entry.url || candidate.url
      };
      if (entry.run) log[index].run = entry.run;
      if (entry.fileIdentity) log[index].fileIdentity = entry.fileIdentity;
      else delete log[index].fileIdentity;
      await storageSetLocal(NXTK.ERROR_LOG_KEY, log);
      await maybeAutoReport(entry).catch(() => undefined);
      return log.length;
    }

    log.push(entry);
    while (log.length > NXTK.MAX_LOGGED_ERRORS) log.shift();
    await storageSetLocal(NXTK.ERROR_LOG_KEY, log);
    await maybeAutoReport(entry).catch(() => undefined);
    return log.length;
  });
}

function isSafeId(value) {
  return typeof value === 'string' && ID_PATTERN.test(value) && !FORBIDDEN_KEYS.has(value);
}

function isValidFileId(value) {
  if (typeof value === 'number') return Number.isInteger(value) && value > 0 && value < 1e12;
  if (typeof value !== 'string' || !/^\d{1,12}$/.test(value)) return false;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 && number < 1e12;
}

function isValidHistoryId(value) {
  if (isValidFileId(value)) return true;
  if (typeof value !== 'string') return false;
  const parts = value.split(':');
  return parts.length === 2 && parts.every(isValidFileId);
}

function historyBranch(history, gameId, collectionId) {
  const root = Object.assign(Object.create(null), history || {});
  const game = Object.assign(Object.create(null), root[gameId] || {});
  const collection = Object.assign(Object.create(null), game[collectionId] || {});
  root[gameId] = game;
  game[collectionId] = collection;
  return { root, collection };
}

function readHistoryList(collection, type) {
  return Array.isArray(collection[type]) ? collection[type] : [];
}

async function mutateHistory(payload, mutate) {
  const { gameId, collectionId } = payload || {};
  if (!isSafeId(gameId) || !isSafeId(collectionId)) throw new Error('invalid-collection-identifier');
  return enqueueStorageTask(STORAGE_HISTORY_KEY, async () => {
    const stored = await storageGetLocal(STORAGE_HISTORY_KEY, {}, { strict: true });
    const { root, collection } = historyBranch(stored, gameId, collectionId);
    mutate(collection);
    await storageSetLocal(STORAGE_HISTORY_KEY, root);
    return { gameId, collectionId, collection: { ...collection } };
  });
}

// The debug log keeps its size, and a large collection run would push everything else out of it. The last
// problems (warnings and errors) stay longer than ordinary lines, which go first, oldest first.
const MAX_KEPT_PROBLEM_LINES = 100;

function trimDebugLog(log) {
  let over = log.length - NXTK.MAX_DEBUG_ENTRIES;
  if (over <= 0) return log;
  const kept = new Set();
  for (let index = log.length - 1; index >= 0 && kept.size < MAX_KEPT_PROBLEM_LINES; index -= 1) {
    if (log[index]?.level === 'warn' || log[index]?.level === 'error') kept.add(index);
  }
  return log.filter((_line, index) => {
    if (over <= 0 || kept.has(index)) return true;
    over -= 1;
    return false;
  });
}

const STORAGE_HANDLERS = {
  AUTO_REPORT_PROMPT_CLAIM: claimAutoReportPrompt,
  async SETTINGS_PATCH(payload, sender) {
    const patch = payload?.patch;
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('invalid-settings-patch');
    const keys = Object.keys(patch);
    if (!keys.length) throw new Error('empty-settings-patch');
    const normalized = {};
    for (const key of keys) {
      // Named the way a report keeps it: the sanitizer hides a "key: value" pair as a secret, which
      // left diagnostics #13 at "unknown-settings-key:[redacted]". Only a setting-shaped name is echoed.
      if (!Object.prototype.hasOwnProperty.call(NXTK.DEFAULTS, key)) {
        throw new Error(`unknown-settings-name:${/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key) ? key : '(not a setting name)'}`);
      }
      const value = NXTK.normalizeSetting(key, patch[key]);
      if (value === undefined) throw new Error(`invalid-settings-value:${key}`);
      normalized[key] = value;
    }
    return enqueueStorageTask(NXTK.SETTINGS_KEY, async () => {
      const stored = await storageGetLocal(NXTK.SETTINGS_KEY, null, { strict: true });
      const base = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
      const next = { ...NXTK.DEFAULTS, ...base, ...normalized };
      const enablingBasicReports = base.AutoErrorReports !== true && normalized.AutoErrorReports === true;
      if (next.AutoErrorReports !== true || (enablingBasicReports && normalized.AutoReportDiagnostics !== true)) {
        next.AutoReportDiagnostics = false;
      }
      // The installation hash/OS fields need a new explicit consent, never inferred from old flags.
      if (next.AutoErrorReports !== true || (enablingBasicReports && normalized.PrivateDiagnostics !== true)) {
        next.PrivateDiagnostics = false;
      }
      await storageSetLocal(NXTK.SETTINGS_KEY, next);
      // Turned on: ask for the one permission it needs now, while the person is looking (issue #56).
      if (normalized.JDownloaderEnabled === true && base.JDownloaderEnabled !== true) {
        offerJDownloaderAccess(sender).catch(() => undefined);
      }
      if (!next.AutoErrorReports || (base.AutoReportDiagnostics && !next.AutoReportDiagnostics)) {
        await Promise.all([autoReports.stop(), privateDiagnostics.stop()]);
      } else if (base.PrivateDiagnostics !== next.PrivateDiagnostics) {
        await (next.PrivateDiagnostics ? autoReports.stop() : privateDiagnostics.stop());
      }
      if (normalized.AutoErrorReports === true) {
        await enqueueStorageTask(AUTO_REPORT_PROMPT_KEY, () => storageSetLocal(AUTO_REPORT_PROMPT_KEY, { pending: false, shown: true }));
      }
      return next;
    });
  },

  async SETTINGS_RESET() {

    return enqueueStorageTask(NXTK.SETTINGS_KEY, async () => {
      const next = { ...NXTK.DEFAULTS };
      await storageSetLocal(NXTK.SETTINGS_KEY, next);
      return next;
    });
  },

  async ERROR_LOG_APPEND(payload) {
    const entry = payload?.entry;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('invalid-error-entry');
    const built = NXTK.buildErrorEntry(entry, 'background_error');
    const result = await appendErrorLogEntry(built);
    return result;
  },

  // The opt-in debug ring buffer (see NXTK.setDebugLogging). Entries are re-sanitized here, so a
  // caller cannot store anything a report would not be allowed to carry.
  async DEBUG_LOG_APPEND(payload) {
    const incoming = Array.isArray(payload?.entries) ? payload.entries.slice(-100) : [];
    if (!incoming.length) return { ok: true };
    return enqueueStorageTask(NXTK.DEBUG_LOG_KEY, async () => {
      const stored = await storageGetLocal(NXTK.DEBUG_LOG_KEY, [], { strict: true });
      const log = Array.isArray(stored) ? stored : [];
      for (const raw of incoming) {
        log.push({
          at: Number(raw?.at) || Date.now(),
          level: ['debug', 'info', 'warn', 'error'].includes(raw?.level) ? raw.level : 'info',
          page: String(raw?.page || '').slice(0, 20),
          text: NXTK.sanitizeDiagnosticText(raw?.text, 400),
          ...NXTK.debugStepFields(raw)
        });
      }
      const trimmed = trimDebugLog(log);
      await storageSetLocal(NXTK.DEBUG_LOG_KEY, trimmed);
      return { ok: true, count: trimmed.length };
    });
  },

  // The debug page's Clear: its lines, and the recent problems it lists above them.
  async DEBUG_LOG_CLEAR() {
    await Promise.all([NXTK.DEBUG_LOG_KEY, NXTK.ERROR_LOG_KEY]
      .map((key) => enqueueStorageTask(key, () => storageSetLocal(key, []))));
    return { ok: true };
  },

  async NDC_HISTORY_ADD(payload) {
    const { type, fileId } = payload || {};
    if (!isWritableHistoryType(type)) throw new Error('invalid-history-type');
    if (!isValidHistoryId(fileId)) throw new Error('invalid-file-id');
    return mutateHistory(payload, (collection) => {
      const list = readHistoryList(collection, type);
      if (list.length >= MAX_HISTORY_IDS) throw new Error('history-too-large');
      collection[type] = [...new Set([...list, fileId])];
    });
  },

  async NDC_HISTORY_CLEAR_TYPE(payload) {
    const { type } = payload || {};
    if (!isWritableHistoryType(type)) throw new Error('invalid-history-type');
    return mutateHistory(payload, (collection) => {
      collection[type] = [];
    });
  },

  // A run got every file of its type. The lists it worked from are emptied, so that the next run asks for all
  // of them again, and what it did is kept as one short record for the history view (NXTK.lastCompleteRun).
  // `count` is how many files the run was for; one that began before the update that added it counts its list.
  async NDC_HISTORY_COMPLETE(payload) {
    const { type } = payload || {};
    if (!HISTORY_TYPES.has(type)) throw new Error('invalid-history-type');
    const method = payload.method === 'vortex' ? 'vortex' : 'browser';
    return mutateHistory(payload, (collection) => {
      const lastComplete = NXTK.lastCompleteRun({ lastComplete: {
        at: Date.now(), type, method, count: payload.count || readHistoryList(collection, type).length
      } });
      collection[type] = [];
      if (method === 'vortex') collection[NXTK.vortexSentType(type)] = [];
      if (lastComplete) collection.lastComplete = lastComplete;
    });
  },

  // Everything the extension remembers of one collection, in one write. What it was comes back with the answer,
  // so the page can put it back (NDC_HISTORY_MERGE) when the person takes it back.
  async NDC_HISTORY_CLEAR_COLLECTION(payload) {
    let cleared = null;
    const branch = await mutateHistory(payload, (collection) => {
      cleared = { ...collection };
      for (const key of Object.keys(collection)) delete collection[key];
    });
    return { ...branch, cleared };
  },

  async NDC_HISTORY_SET_COLLECTION(payload) {
    const lists = payload?.lists;
    if (!lists || typeof lists !== 'object') throw new Error('invalid-lists');
    const cleaned = Object.create(null);
    for (const type of HISTORY_TYPES) {
      const raw = Array.isArray(lists[type]) ? lists[type] : [];
      if (raw.length > MAX_HISTORY_IDS) throw new Error('history-too-large');
      cleaned[type] = [...new Set(raw.filter(isValidHistoryId))];
    }
    return mutateHistory(payload, (collection) => {
      for (const type of HISTORY_TYPES) collection[type] = cleaned[type];
    });
  },

  // A tab that met a rate limit holds the browser queue back as well (see publishSharedRateLimit).
  async NDC_RATE_LIMIT_PUBLISH(payload) {
    const until = Number(payload?.until);
    if (!Number.isFinite(until)) return { until: await readSharedRateLimitUntil() };
    await publishSharedRateLimit(Math.min(until, Date.now() + MAX_PAGE_RATE_LIMIT_MS));
    return { until: await readSharedRateLimitUntil() };
  },

  // Ids an import found, or a cleared history the person took back, are added to what is stored, inside the
  // same write queue as NDC_HISTORY_ADD, so an id a running queue adds meanwhile is never replaced by the
  // page's older copy. A last complete run comes back only where there is none newer.
  async NDC_HISTORY_MERGE(payload) {
    const lists = payload?.lists;
    if (!lists || typeof lists !== 'object') throw new Error('invalid-lists');
    const types = [...HISTORY_TYPES, ...VORTEX_SENT_HISTORY_TYPES];
    const additions = Object.create(null);
    for (const type of types) {
      const raw = Array.isArray(lists[type]) ? lists[type] : [];
      if (raw.length > MAX_HISTORY_IDS) throw new Error('history-too-large');
      additions[type] = raw.filter(isValidHistoryId);
    }
    const lastComplete = NXTK.lastCompleteRun(lists);
    return mutateHistory(payload, (collection) => {
      for (const type of types) {
        if (!additions[type].length) continue;
        const merged = [...new Set([...readHistoryList(collection, type), ...additions[type]])];
        if (merged.length > MAX_HISTORY_IDS) throw new Error('history-too-large');
        collection[type] = merged;
      }
      if (lastComplete && !(NXTK.lastCompleteRun(collection)?.at >= lastComplete.at)) collection.lastComplete = lastComplete;
    });
  },

  async TOTAL_DOWNLOADS_INCREMENT() {
    return enqueueStorageTask(NXTK.TOTAL_DOWNLOADS_KEY, async () => {
      const count = Number(await storageGetLocal(NXTK.TOTAL_DOWNLOADS_KEY, 0, { strict: true })) || 0;
      const next = count + 1;
      await storageSetLocal(NXTK.TOTAL_DOWNLOADS_KEY, next);
      return next;
    });
  }
};

const MAX_DOWNLOAD_NAME_CHARS = 150;

function hasDownloadsApi() {
  try {
    return !!(chrome.downloads && chrome.downloads.download);
  } catch (_) {
    return false;
  }
}

// Chrome refuses a download path with a control or format character anywhere in a segment (a soft
// hyphen, a zero-width or direction mark, a byte-order mark), or with whitespace, a dot or a tilde at
// either end of one, and the download fails as "Invalid filename" (net::IsSafePortablePathComponent).
function trimSegmentEnds(segment) {
  return segment.replace(/^[\s.~]+|[\s.~]+$/gu, '');
}

function sanitizePathSegment(value, { allowDots = true } = {}) {
  let segment = String(value ?? '')
    .replace(/[\\/]+/g, ' ')
    .replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, '')
    .replace(/[<>:"|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!allowDots) segment = segment.replace(/\./g, '');
  segment = segment
    .split(' ')
    .filter((token) => token && !/^\.+$/.test(token))
    .join(' ');
  segment = trimSegmentEnds(segment);
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]|conin\$|conout\$|clock\$)(?:\..*)?$/i.test(segment)) segment = `_${segment}`;
  return segment;
}

function capFileName(name) {
  if (name.length <= MAX_DOWNLOAD_NAME_CHARS) return name;
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || name.length - dot > 12) return name.slice(0, MAX_DOWNLOAD_NAME_CHARS);
  const ext = name.slice(dot);
  return name.slice(0, MAX_DOWNLOAD_NAME_CHARS - ext.length) + ext;
}

const MAX_DOWNLOAD_DIR_CHARS = 100;

// The folder a file goes in inside the browser's download location, '' for none. A full path such as
// "D:\mods" is none: it used to become a folder "D mods" there (issue #34).
function downloadSubfolder(folder) {
  if (NXTK.isFullFolderPath(folder)) return '';
  return trimSegmentEnds(sanitizePathSegment(folder, { allowDots: false }).slice(0, MAX_DOWNLOAD_DIR_CHARS));
}

// Discussion #46: keep the revision suffix when shortening a collection's name. Metadata is a label,
// never a path: slashes, drive punctuation and reserved names go through the same portable sanitizer.
// JDownloader package (and so folder) name: Game-Collection-CollectionName, spaces and symbols dropped,
// for example StellarBlade-Collection-TastefulTease. Falls back to the collection folder naming.
function jdownloaderPackageName(meta, label, slug) {
  const squash = (text) => String(text || '').normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');
  const game = squash(meta?.game);
  const name = squash(meta?.name || label);
  if (game && name) return `${game}-Collection-${name}`.slice(0, 120);
  return collectionDownloadFolder(meta || { name: label }, slug);
}

function collectionDownloadFolder(metadata, slug) {
  const name = sanitizePathSegment(metadata?.name, { allowDots: false })
    || sanitizePathSegment(slug, { allowDots: false }) || 'Nexus collection';
  const revision = Number(metadata?.revision);
  const suffix = Number.isSafeInteger(revision) && revision > 0 ? ` (Rev ${revision})` : '';
  // Bound both UTF-16 length and UTF-8 bytes for portable filesystem components. Iterate code points
  // so shortening an emoji name cannot leave an unpaired surrogate.
  let base = '';
  let bytes = suffix.length;
  for (const character of name) {
    const point = character.codePointAt(0);
    const width = point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
    if (base.length + character.length + suffix.length > MAX_DOWNLOAD_DIR_CHARS || bytes + width > 240) break;
    base += character;
    bytes += width;
  }
  return `${trimSegmentEnds(base)}${suffix}`;
}

// Sanitize both user-controlled path segments before downloading.
function buildDownloadPath(folder, rawName) {
  // Capping can cut a name or folder just before a space or a tilde, so the ends are tidied again.
  const name = trimSegmentEnds(capFileName(sanitizePathSegment(rawName))) || 'nexus-download';
  const dir = downloadSubfolder(folder);
  return dir ? `${dir}/${name}` : name;
}

const DOWNLOAD_CONFLICT_ACTION = 'uniquify';

// Issue #34: a file the extension names is always saved in the browser's download location. With "Ask
// where to save each file" on, Chromium then opens that folder instead of the one picked last, so on
// Opera files meant for D:\mods landed in C:\Users\…\Downloads. With no folder set, the browser places
// the file as it places its own downloads. The extension places it for a folder, and for a Mod
// Organizer 2 .meta, which can only be written beside a file in that location. saveAs: false is
// Chromium's default, so its own setting still decides there; Firefox saves without asking, as before.
//
// The name is the one in the link. A newer Nexus file's link has none (files.nexus-cdn.com/d6/87/9c/<uuid>,
// checked on 2026-11-01; neither the card's file-uri nor the API's uri has it any more): its name and real
// extension come only in the answer's Content-Disposition, which the page cannot read and the browser
// does. Such a file was named "<mod>-<file id>.zip", a 7z archive included. Now the browser names it,
// and where the extension places it, Chromium's onDeterminingFilename moves that name into the folder.
// Firefox has no such event and names a download by its link alone, never by the answer, so there such
// a file is named by the extension (givenName, see namedDownloadPlan).
// folder: where in the download location the file ends up ('' for the location itself), or null where
// the browser places it.
function downloadPlan(url, folder, { writeMo2Meta = false, givenName = '' } = {}) {
  const request = { url, conflictAction: DOWNLOAD_CONFLICT_ACTION, saveAs: false };
  const linkName = NXTK.downloadNameFromUrl(url);
  const name = linkName || givenName;
  const dir = downloadSubfolder(folder);
  // A name only the extension knows is always given; the browser takes one in the link by itself.
  if (!dir && !writeMo2Meta && name === linkName) return { request, name, folder: null, browserNamed: false };
  if (name) {
    request.filename = buildDownloadPath(folder, name);
    return { request, name, folder: dir, browserNamed: false };
  }
  const placeable = !!chrome.downloads?.onDeterminingFilename?.addListener;
  return { request, name, folder: placeable ? dir : null, browserNamed: placeable };
}

// What an archive's first bytes say it is. Nexus hosts mods as these three almost only.
const ARCHIVE_SIGNATURES = Object.freeze([
  { extension: 'zip', bytes: [0x50, 0x4b, 0x03, 0x04] },
  { extension: '7z', bytes: [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c] },
  { extension: 'rar', bytes: [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07] }
]);
const ARCHIVE_SIGNATURE_BYTES = Math.max(...ARCHIVE_SIGNATURES.map(({ bytes }) => bytes.length));
const ARCHIVE_SNIFF_TIMEOUT_MS = 15000;

// Issues #60 and #62 (Firefox): a newer Nexus file's link has no name, and Firefox names a download by its
// link alone. Nexus's own name ("void_Audi_RSQ 27523 1.0.3 2026-08-12T12-51Z FKtYKraZp.zip", the one a
// collection's manager expects) comes only in the CDN's Content-Disposition. The CDN lets any origin fetch
// the file (Access-Control-Allow-Origin: *) but exposes no header beyond the safelisted ones (no
// Access-Control-Expose-Headers, checked on 2026-12-15), so sniffArchiveName read no name and the classic
// one stood in. With this optional host permission the extension's own request reads the header. It is asked
// for once, on onboarding/file-names.html, since only a click on an extension page can grant it; Chromium
// names the file from the answer itself and is never asked.
const CDN_NAME_ORIGINS = ['https://*.nexus-cdn.com/*'];
const CDN_NAME_ACCESS_PAGE = 'onboarding/file-names.html';
const CDN_NAME_ASKED_KEY = 'nxtk_cdn_names_asked';
let cdnNameOffer = null;

function hasCdnNameAccess() {
  return new Promise((resolve) => {
    try {
      chrome.permissions.contains({ origins: CDN_NAME_ORIGINS }, (granted) => {
        void getRuntimeError();
        resolve(granted === true);
      });
    } catch (_) {
      resolve(false);
    }
  });
}

// Opens the page that asks for it beside the tab that needs it, once per install: the person can grant it
// later in the add-on's permissions or the extension's settings, and a page on every download would be a nag.
// Resolves with the page's tab, or null when nothing was opened.
function offerCdnNameAccess(opener = null, { force = false } = {}) {
  if (chrome.downloads?.onDeterminingFilename?.addListener) return Promise.resolve(null);
  cdnNameOffer ||= (async () => {
    if (await hasCdnNameAccess()) return null;
    if (!force && await storageGetLocal(CDN_NAME_ASKED_KEY, 0)) return null;
    await storageSetLocal(CDN_NAME_ASKED_KEY, Date.now());
    // Opened by a download, the page says that download is waiting for the answer.
    const page = chrome.runtime.getURL(CDN_NAME_ACCESS_PAGE) + (force ? '' : '#waiting');
    const tab = await openTabBeside(page, opener).catch((error) => {
      recordBackgroundError('File name access page', error.message);
      return null;
    });
    if (tab) awaitCdnNameAnswer(tab.id);
    return tab;
  })().finally(() => { cdnNameOffer = null; });
  return cdnNameOffer;
}

// Issue #62 on 4.1.6: the download that opened the page was named before the answer, so it kept the built
// name, and downloading it again within a minute was taken for the same download ("already downloading").
// The person allowed it and still saw the built name. A download that needs the name now waits for the
// answer while the page is open: until it is given on the page, the tab is closed, or CDN_NAME_ANSWER_WAIT_MS.
let CDN_NAME_ANSWER_WAIT_MS = 90 * 1000;
let cdnNameAnswer = null;

function awaitCdnNameAnswer(tabId) {
  if (cdnNameAnswer) return cdnNameAnswer.promise;
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  const onRemoved = (id) => {
    if (id === tabId) hasCdnNameAccess().then((granted) => finish(granted));
  };
  const finish = (granted) => {
    if (cdnNameAnswer?.promise !== promise) return;
    cdnNameAnswer = null;
    clearTimeout(timer);
    try { chrome.tabs.onRemoved?.removeListener?.(onRemoved); } catch (_) { }
    resolve(granted === true);
  };
  const timer = setTimeout(() => hasCdnNameAccess().then((granted) => finish(granted)), CDN_NAME_ANSWER_WAIT_MS);
  try { chrome.tabs.onRemoved?.addListener?.(onRemoved); } catch (_) { }
  cdnNameAnswer = { promise, finish };
  return promise;
}

// Asks when it has not been asked, and waits while the question is open. Firefox only.
async function settleCdnNameAccess(opener) {
  await offerCdnNameAccess(opener);
  if (cdnNameAnswer) await cdnNameAnswer.promise;
}

function archiveNameFromDisposition(header) {
  const disposition = String(header || '');
  const valid = (name) => name && !/[\\/]/.test(name) && /\.(?:zip|7z|rar)$/i.test(name.trim());
  const encoded = /;\s*filename\*\s*=\s*UTF-8'[^']*'([^;\s]+)/i.exec(disposition)?.[1];
  if (encoded) {
    try {
      const name = decodeURIComponent(encoded);
      if (valid(name)) return name.trim();
    } catch (_) { }
  }
  const plain = /;\s*filename\s*=\s*(?:"([^"]*)"|([^;]*))/i.exec(disposition);
  const name = plain?.[1] ?? plain?.[2];
  return valid(name) ? name.trim() : '';
}

// Prefer the archive's published name when Nexus exposes it. Otherwise read only enough bytes
// to identify the format and attach the right extension to the name from file metadata.
async function sniffArchiveName(url, base) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ARCHIVE_SNIFF_TIMEOUT_MS);
  try {
    const response = await fetch(url, { method: 'GET', credentials: 'omit', cache: 'no-store', signal: controller.signal });
    if (!response?.ok) return '';
    if (DOCUMENT_MIME_PATTERN.test(response.headers?.get?.('Content-Type') || '')) return '';
    const name = archiveNameFromDisposition(response.headers?.get?.('Content-Disposition'));
    if (name) return name;
    if (!base || !response.body?.getReader) return '';
    // The first chunk can be shorter than a signature: read until there are enough bytes, or the file ends.
    const reader = response.body.getReader();
    const head = [];
    while (head.length < ARCHIVE_SIGNATURE_BYTES) {
      const { value, done } = await reader.read();
      if (done || !value?.length) break;
      for (const byte of value) {
        if (head.length >= ARCHIVE_SIGNATURE_BYTES) break;
        head.push(byte);
      }
    }
    const extension = ARCHIVE_SIGNATURES.find(({ bytes }) => bytes.every((byte, index) => head[index] === byte))?.extension;
    return extension ? `${base}.${extension}` : '';
  } catch (_) {
    return '';
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

// Issues #41 and #43: Firefox saved a newer Nexus file, whose link has no name, as the "<uuid>" in its
// link, with no extension, so it could neither be opened nor told from the others. There the extension
// names it as 3.3.7 did, "<mod name>-<file id>" (which Import recognizes), now with the extension its first
// bytes show rather than ".zip" for every file. A file it cannot tell keeps Firefox's name, as before.
// archiveBase: Nexus's classic name for the file (NXTK.nexusArchiveBase), when its details are known.
async function namedDownloadPlan(url, folder, { writeMo2Meta = false, modName = '', fileId = '', archiveBase = '', opener = null } = {}) {
  const plan = downloadPlan(url, folder, { writeMo2Meta });
  if (plan.name || chrome.downloads?.onDeterminingFilename?.addListener) return plan;
  // Only Nexus's Content-Disposition has the file's own name (CDN_NAME_ORIGINS). While the page that asks
  // for it is open, this download waits for the answer, so it can keep that name.
  await settleCdnNameAccess(opener).catch(() => undefined);
  const mod = String(modName || '').trim();
  const file = String(fileId ?? '').trim();
  const nexusName = String(archiveBase || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  let base = nexusName || (mod && /^\d{1,12}$/.test(file) ? `${mod}-${file}` : '');
  if (!base) {
    try { base = decodeURIComponent(new URL(url).pathname.split('/').pop() || ''); } catch (_) { }
  }
  const name = await sniffArchiveName(url, base);
  if (!name) return plan;
  const named = downloadPlan(url, folder, { writeMo2Meta, givenName: name });
  // Built by the extension rather than read from Nexus's answer: the file-name permission is missing.
  if (base && name.startsWith(`${base}.`) && !await hasCdnNameAccess()) named.builtName = true;
  return named;
}

// A single download saved under a built name says so on its page, at most once a day, with a way to allow
// the permission (issue #62: the page that asks shows once, and a person who closed it had no way back).
const CDN_NAME_REMINDED_KEY = 'nxtk_cdn_names_reminded';
const CDN_NAME_REMIND_EVERY_MS = 24 * 60 * 60 * 1000;

async function shouldRemindCdnNames(plan, now = Date.now()) {
  if (!plan?.builtName) return false;
  const last = Number(await storageGetLocal(CDN_NAME_REMINDED_KEY, 0)) || 0;
  if (now - last < CDN_NAME_REMIND_EVERY_MS) return false;
  await storageSetLocal(CDN_NAME_REMINDED_KEY, now);
  return true;
}

// The extension's downloads whose names are not settled yet, by the link they were asked from: a file the
// browser names and the extension places ({ folder }), or one the extension names ({ filename }). The
// listener is attached only while a file waits to be placed, so the browser's own downloads are not held
// up by it. Checked live on 2026-11-01: while any onDeterminingFilename listener of the extension is
// attached, Chrome drops the filename the extension gave downloads.download (a .meta was saved as
// "download" in the download location), so then the listener names those too.
const pendingDownloadNames = new Map();
const PENDING_DOWNLOAD_NAME_MAX_AGE_MS = 2 * 60 * 1000;

function nameOwnDownload(item, suggest) {
  const pending = pendingDownloadNames.get(item?.url);
  if (!pending || item.byExtensionId !== chrome.runtime?.id) return;
  const filename = typeof pending.filename === 'string'
    ? pending.filename
    : buildDownloadPath(pending.folder, String(item.filename || '').split(/[\\/]/).pop());
  // Suggested before the listener can be detached: Chrome ignores what a removed listener suggests.
  suggest({ filename, conflictAction: pending.conflictAction || DOWNLOAD_CONFLICT_ACTION });
  forgetDownloadName(item.url);
}

function syncDownloadNameListener() {
  const event = chrome.downloads?.onDeterminingFilename;
  if (!event?.addListener) return;
  const placing = [...pendingDownloadNames.values()].some((entry) => typeof entry.folder === 'string');
  if (placing && !event.hasListener?.(nameOwnDownload)) event.addListener(nameOwnDownload);
  else if (!placing) event.removeListener?.(nameOwnDownload);
}

function expectDownloadName(url, entry) {
  if (!chrome.downloads?.onDeterminingFilename?.addListener) return;
  const now = Date.now();
  for (const [key, pending] of pendingDownloadNames) {
    if (now - pending.at > PENDING_DOWNLOAD_NAME_MAX_AGE_MS) pendingDownloadNames.delete(key);
  }
  pendingDownloadNames.set(url, { ...entry, at: now });
  syncDownloadNameListener();
}

function forgetDownloadName(url) {
  pendingDownloadNames.delete(url);
  syncDownloadNameListener();
}

// Hands a resolved file link to JDownloader through its local FlashGot interface (127.0.0.1:9666, the
// "External Interface" every JDownloader 2 ships with) instead of the browser, so no save prompt appears.
// The Nexus CDN link is signed, so JDownloader needs no cookies. The first call from this extension makes
// JDownloader ask once whether to allow it, and holds the request until the person answers.
const JDOWNLOADER_ENDPOINT = 'http://127.0.0.1:9666/flashgot';
// FlashGot identifies approved senders by source host. This app identifier is never fetched.
const JDOWNLOADER_SOURCE = 'https://nexusmods-bypass.invalid/';
const JDOWNLOADER_TIMEOUT_MS = 60 * 1000;
// JDownloader answers without CORS headers. Without a host permission for it the browser hid every answer,
// so a link JDownloader had accepted read as jdownloader_unreachable, a retry sent it again, and a collection
// stopped at its first file (issue #56; Chromium, checked against a FlashGot stand-in). no-cors is no way
// out: Chromium does not send a no-cors request to a local address at all. The permission is optional and
// asked for on onboarding/jdownloader.html, since only a click on an extension page can grant it.
const JDOWNLOADER_ORIGINS = NXTK.jDownloaderPermissionOrigins();
const JDOWNLOADER_ACCESS_PAGE = 'onboarding/jdownloader.html';
const JDOWNLOADER_ACCESS_REOPEN_MS = 60 * 1000;
let jdownloaderAccessOpenedAt = 0;

function hasJDownloaderAccess() {
  return new Promise((resolve) => {
    try {
      chrome.permissions.contains({ origins: JDOWNLOADER_ORIGINS }, (granted) => {
        void getRuntimeError();
        resolve(granted === true);
      });
    } catch (_) {
      resolve(false);
    }
  });
}

// Opens the page that asks for the permission, beside the tab that needs it, at most once a minute.
async function offerJDownloaderAccess(sender = null, now = Date.now()) {
  if (await hasJDownloaderAccess()) return false;
  if (now - jdownloaderAccessOpenedAt < JDOWNLOADER_ACCESS_REOPEN_MS) return false;
  jdownloaderAccessOpenedAt = now;
  await openTabBeside(chrome.runtime.getURL(JDOWNLOADER_ACCESS_PAGE), sender).catch((error) => {
    recordBackgroundError('JDownloader access page', error.message);
  });
  return true;
}

async function sendToJDownloader({ url, name = '', packageName = '', autostart = true, opener = null }) {
  // Nothing is sent before the permission is there: sent without it, JDownloader adds the link and the
  // extension cannot tell, so every try added it again.
  if (!await hasJDownloaderAccess()) {
    // The page opens beside the tab; the answer does not wait for it.
    offerJDownloaderAccess(opener).catch(() => undefined);
    throw new Error('jdownloader_permission');
  }
  const fields = {
    urls: String(url),
    descriptions: String(name || 'NexusMods Bypass').replace(/[\r\n]+/g, ' ').slice(0, 300),
    package: String(packageName || '').slice(0, 150),
    source: JDOWNLOADER_SOURCE,
    autostart: autostart ? '1' : '0'
  };
  const body = Object.entries(fields).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), JDOWNLOADER_TIMEOUT_MS);
  try {
    const response = await fetch(JDOWNLOADER_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch (cause) {
    throw new Error('jdownloader_unreachable', { cause });
  } finally {
    clearTimeout(timer);
  }
}

// Starts a planned download: resolves with its id, or rejects with what the browser said.
function startPlannedDownload(plan, onStarted = () => {}) {
  const { url, filename } = plan.request;
  if (plan.browserNamed) expectDownloadName(url, { folder: plan.folder });
  else if (filename) expectDownloadName(url, { filename });
  return new Promise((resolve, reject) => {
    chrome.downloads.download(plan.request, (id) => {
      const error = getRuntimeError();
      if (error || id === undefined) {
        forgetDownloadName(url);
        return reject(new Error(error || 'download_not_started'));
      }
      onStarted(id);
      resolve(id);
    });
  });
}

const RETIRED_STORAGE_KEYS = [
  'nxtk_managed_downloads', 'nxtk_download_ui_default_reset',
  // Counts and dates for the questions about a rating or a star, which are no longer asked.
  'nxtk_rating_state', 'nxtk_rating_prompted', 'nxtk_runs_finished'
];

// One user action, one file on disk. Every browser download a page asks for is checked here, in the
// one place every tab and every (possibly orphaned) content script shares: the same game+file within
// the window, or a download the browser already has for the same file (Nexus's own native download
// started in parallel included), is not started again.
const DOWNLOAD_DEDUPE_WINDOW_MS = 60 * 1000;
const recentDownloadStarts = new Map();

function downloadFileKey(payload) {
  const fileId = String(payload?.fileId || '').trim();
  if (!/^\d{1,12}$/.test(fileId)) return '';
  const gameId = String(payload?.gameId || '').trim();
  return `${/^\d{1,12}$/.test(gameId) ? gameId : '?'}:${fileId}`;
}

function urlPathKey(value) {
  try {
    const parsed = new URL(String(value || ''));
    return `${parsed.host}${decodeURIComponent(parsed.pathname)}`.toLowerCase();
  } catch (_) {
    return '';
  }
}

function downloadBaseName(value) {
  const name = String(value || '').split(/[\\/]/).pop() || '';
  // "file (1).zip" is the browser's rename of a second copy of "file.zip".
  return name.replace(/ \(\d+\)(?=\.[^.]+$)/, '').toLowerCase();
}

// The browser's own download that is the same file, if one is in progress or started in the window.
function findDuplicateDownload(items, { url, filename, now = Date.now(), windowMs = DOWNLOAD_DEDUPE_WINDOW_MS }) {
  const wantedPath = urlPathKey(url);
  const wantedName = downloadBaseName(filename);
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || item.state === 'interrupted' || item.error || (item.state === 'complete' && item.exists === false)) continue;
    const started = Date.parse(item.startTime || '') || 0;
    const recent = item.state === 'in_progress' || (started && now - started <= windowMs);
    if (!recent) continue;
    const samePath = wantedPath && [item.url, item.finalUrl].some((u) => urlPathKey(u) === wantedPath);
    const sameName = wantedName && wantedName.length > 4 && downloadBaseName(item.filename) === wantedName;
    if (samePath || sameName) return item;
  }
  return null;
}

async function searchRecentDownloads(now) {
  const search = (query) => new Promise((resolve) => {
    try {
      chrome.downloads.search(query, (items) => {
        resolve(getRuntimeError() ? [] : (items || []));
      });
    } catch (_) {
      resolve([]);
    }
  });
  // Large mods can be in progress long after the repeat-click window. Include those files too,
  // even when a worker restart has forgotten the extension's own recent starts.
  const results = await Promise.all([
    search({ startedAfter: new Date(now - DOWNLOAD_DEDUPE_WINDOW_MS).toISOString() }),
    search({ state: 'in_progress' })
  ]);
  return results.flat();
}

const TAB_EDIT_IN_PROGRESS = /^Tabs cannot be edited right now\b/i;

async function createBrowserTab(properties) {
  const create = () => new Promise((resolve, reject) => {
    chrome.tabs.create(properties, (tab) => {
      const error = getRuntimeError();
      if (error) reject(new Error(error));
      else resolve(tab || null);
    });
  });
  // Chromium temporarily rejects tab creation while a tab is being dragged.
  for (const delay of [150, 350, 750]) {
    try {
      return await create();
    } catch (error) {
      if (!TAB_EDIT_IN_PROGRESS.test(error.message)) throw error;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  return create();
}

// A tab opened for the person, beside the one that asked for it.
function openTabBeside(url, sender) {
  const opener = sender?.tab;
  const properties = { url, active: true };
  // In the opener's window: an index alone would place it in whichever window has the focus.
  if (Number.isInteger(opener?.windowId) && opener.windowId >= 0) properties.windowId = opener.windowId;
  if (Number.isInteger(opener?.index) && opener.index >= 0) properties.index = opener.index + 1;
  if (Number.isInteger(opener?.id) && opener.id >= 0) properties.openerTabId = opener.id;
  // The opener's window or place can be gone by now (closed, or the tab moved): a plain new tab then.
  return createBrowserTab(properties).catch((error) => {
    if (TAB_EDIT_IN_PROGRESS.test(error.message)) throw error;
    return createBrowserTab({ url, active: true });
  });
}

const DOWNLOAD_HANDLERS = {
  // Firefox's file-name permission (CDN_NAME_ORIGINS). The page that asks reports its answer, so a download
  // waiting for it goes on at once.
  async CDN_NAME_ANSWER() {
    cdnNameAnswer?.finish(await hasCdnNameAccess());
    return true;
  },

  // For the report and the settings: whether this browser needs it, has it, and when it was asked.
  async CDN_NAME_STATUS() {
    const needed = !chrome.downloads?.onDeterminingFilename?.addListener;
    if (!needed) return { needed: false, granted: false, askedAt: 0 };
    return { needed, granted: await hasCdnNameAccess(), askedAt: Number(await storageGetLocal(CDN_NAME_ASKED_KEY, 0)) || 0 };
  },

  // From the settings or a reminder: the person asked, so the page opens even if it was shown before.
  async OPEN_CDN_NAME_ACCESS(_payload, sender) {
    return !!(await offerCdnNameAccess(sender, { force: true }));
  },

  // CloudflareFallback, on by default: a collection run that Nexus stopped for its browser check opens a
  // Nexus page (NXTK.checkPageUrl) in a tab of its own, where the person completes the check; Start then
  // carries on from the same file. Only a Nexus page is opened, and not at all with the setting off.
  async OPEN_CHECK_PAGE(payload, sender) {
    const url = NXTK.checkPageUrl(payload?.url);
    if (!url) throw new Error('unsafe-check-page');
    const settings = await storageGetLocal(NXTK.SETTINGS_KEY, null);
    if (settings?.CloudflareFallback === false) return { opened: false };
    const tab = await openTabBeside(url, sender);
    return { opened: true, tabId: Number.isInteger(tab?.id) ? tab.id : null };
  },

  async DOWNLOAD_START(payload, sender) {
    if (!hasDownloadsApi()) throw new Error('no-permission');
    const url = String(payload?.url || '');
    const verdict = NXTK.validateDownloadTarget(url, { method: 1 });
    if (!verdict.ok) throw new Error(`unsafe-target:${verdict.detail}`);

    // The name in the link, if it has one; one without is named by the browser (downloadPlan).
    const urlName = NXTK.downloadNameFromUrl(verdict.url);
    const now = Date.now();
    for (const [key, entry] of recentDownloadStarts) {
      if (now - entry.at > DOWNLOAD_DEDUPE_WINDOW_MS) recentDownloadStarts.delete(key);
    }
    const fileKey = downloadFileKey(payload);
    const previous = fileKey ? recentDownloadStarts.get(fileKey) : null;
    const entry = { at: now, result: null };
    // Chain and register before awaiting either the old start or its browser record. Concurrent
    // retries then share one replacement when the old transfer was canceled or its file deleted.
    const result = (async () => {
      const settings = await storageGetLocal(NXTK.SETTINGS_KEY, null);
      if (previous) {
        const earlier = await previous.result.catch(() => null);
        if (earlier?.jdownloader && settings?.JDownloaderEnabled === true) {
          entry.at = previous.at;
          return { ...earlier, duplicate: true };
        }
        if (earlier && Number.isInteger(earlier.downloadId)) {
          let reusable = true;
          try {
            const record = await searchDownload(earlier.downloadId, { strict: true });
            reusable = !!record && record.state !== 'interrupted' && !record.error
              && (record.state !== 'complete' || record.exists !== false);
          } catch (_) { /* An unreadable record does not authorize starting a duplicate. */ }
          if (reusable) {
            entry.at = previous.at;
            return { ...earlier, duplicate: true };
          }
        }
      }
      const existing = findDuplicateDownload(await searchRecentDownloads(now), { url: verdict.url, filename: urlName, now });
      if (existing) return { downloadId: existing.id, filename: existing.filename || urlName, duplicate: true };
      if (settings?.JDownloaderEnabled === true) {
        await sendToJDownloader({
          url: verdict.url,
          name: payload?.modName || urlName,
          packageName: payload?.modName,
          autostart: settings.JDownloaderAutostart !== false,
          opener: sender
        });
        return { downloadId: null, jdownloader: true, filename: urlName };
      }
      const plan = await namedDownloadPlan(verdict.url, payload?.folder, {
        writeMo2Meta: settings?.WriteMo2Meta === true, modName: payload?.modName, fileId: payload?.fileId,
        archiveBase: typeof payload?.archiveBase === 'string' ? payload.archiveBase : '',
        opener: sender
      });
      let remembered = () => {};
      const downloadId = await startPlannedDownload(plan, (id) => {
        // Before anything else runs: the file can be complete before what is remembered of it is saved.
        pendingSingleDownloads.set(id, new Promise((done) => { remembered = done; }));
      });
      // A .meta for Mod Organizer 2 is a convenience: if it cannot be set up, the download goes on.
      try {
        await rememberSingleMo2Meta(downloadId, payload, sender, plan.folder).catch((cause) => recordBackgroundError('MO2 meta', cause));
        await rememberSingleDownload(downloadId, payload, sender).catch((cause) => recordBackgroundError('single download', cause));
      } finally {
        pendingSingleDownloads.delete(downloadId);
        remembered();
      }
      const remindFileNames = await shouldRemindCdnNames(plan).catch(() => false);
      return { downloadId, filename: plan.request.filename || urlName, ...(remindFileNames ? { remindFileNames: true } : {}) };
    })();
    if (fileKey) {
      entry.result = result;
      recentDownloadStarts.set(fileKey, entry);
      result.catch(() => {
        if (recentDownloadStarts.get(fileKey) === entry) recentDownloadStarts.delete(fileKey);
      });
    }
    return result;
  }
};

const NDC_JOBS_KEY = 'nxtk_background_ndc_jobs';
const NDC_RATE_LIMIT_KEY = 'nxtk_ndc_rate_limit';
const NDC_ALARM_PREFIX = 'nxtk-ndc-job:';
// Matches the importer's own ceiling so nothing it can read is refused here.
// A queue this size costs about 2 MB of the 10 MB storage quota.
const MAX_NDC_JOB_ITEMS = 10000;
const MAX_NDC_JOB_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_NDC_ACTIVE_JOB_AGE_MS = 7 * 24 * 60 * 60 * 1000;
// One promise per job, rather than only a boolean, lets Restart wait until an old in-flight
// downloads.download callback has been observed and canceled before the replacement can start.
const ndcProcessingJobs = new Map();
const ndcDownloadJobs = new Map();

function makeNdcJobId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function ndcScopeKey(type, items) {
  const ids = items.map((item) => `${item.gameId}:${item.fileId}`).sort();
  const text = `${type ?? 'null'}|${ids.join(',')}`;
  let hash = 5381;
  for (let index = 0; index < text.length; index += 1) {
    hash = (((hash << 5) + hash) ^ text.charCodeAt(index)) >>> 0;
  }
  return `${type ?? 'null'}:${ids.length}:${hash.toString(36)}`;
}

function sanitizeNdcJobItem(raw) {
  const fileId = raw?.fileId;
  const historyId = raw?.historyId ?? fileId;
  const gameId = String(raw?.gameId ?? '').trim();
  const name = String(raw?.name || '').trim().slice(0, 300);
  const modName = String(raw?.modName || '').trim().slice(0, 300);
  const modId = /^\d{1,12}$/.test(String(raw?.modId ?? '')) ? String(raw.modId) : '';
  const version = String(raw?.version ?? '').trim().slice(0, 40);
  const pageUrl = String(raw?.pageUrl || '').trim();
  const rawSize = Number(raw?.sizeKb);
  const sizeKb = Number.isFinite(rawSize) && rawSize > 0 && rawSize < 1e9 ? Math.round(rawSize) : 0;
  // The upload time: in Firefox, the last part of Nexus's classic name for the file (NXTK.nexusArchiveBase).
  const rawDate = Number(raw?.date);
  const date = Number.isSafeInteger(rawDate) && rawDate > 0 ? rawDate : 0;
  if (!isValidFileId(fileId) || !isValidHistoryId(historyId)
    || !/^\d{1,12}$/.test(gameId) || !name || !pageUrl) return null;

  let domain = '';
  try {
    const parsed = new URL(pageUrl);
    const host = String(parsed.hostname || '').toLowerCase().replace(/\.$/, '');
    if (parsed.protocol !== 'https:' || (host !== 'nexusmods.com' && host !== 'www.nexusmods.com')) return null;
    if (!/^\/[^/]+\/mods\/\d+$/i.test(parsed.pathname)) return null;
    domain = parsed.pathname.split('/')[1];
  } catch (_) {
    return null;
  }

  return { fileId, historyId, gameId, name, modName, modId, version, date, domain, pageUrl, sizeKb, optional: raw?.optional === true };
}

const SHORT_TRANSFER_RATIO = 0.5;
const MIN_EXPECTED_BYTES_FOR_RATIO = 64 * 1024;

function downloadFolderOf(filename) {
  const full = String(filename || '').trim();
  const cut = Math.max(full.lastIndexOf('\\'), full.lastIndexOf('/'));
  return cut > 0 ? full.slice(0, cut) : '';
}

const DOCUMENT_MIME_PATTERN = /^(?:text\/|application\/(?:json|xml|xhtml))/i;
const SETTLE_ATTEMPTS = 6;
const SETTLE_DELAY_MS = 120;
const INTERRUPTED_RECHECK_MS = 30000;
const INTERRUPTED_CONFIRMATIONS_BEFORE_FAILURE = 2;

const waitMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The record behind a just-fired 'complete' can still carry mid-transfer counters, so it is
// re-read until it stops looking in flight. Judging a finished file on that first snapshot is
// how a complete download gets reported as truncated.
function recordLooksSettled(record) {
  if (!record) return false;
  if (record.state && record.state !== 'complete') return false;
  if (Number(record.fileSize) > 0) return true;
  const declared = Number(record.totalBytes);
  const received = Number(record.bytesReceived) || 0;
  if (declared > 0) return received >= declared;
  // A just-fired complete event can briefly expose zero/unknown counters. A real empty file
  // stays that way and is rejected after the bounded settle loop.
  return received > 0;
}

async function settledDownloadRecord(downloadId) {
  let record = await searchDownload(downloadId);
  for (let attempt = 1; attempt < SETTLE_ATTEMPTS && !recordLooksSettled(record); attempt += 1) {
    await waitMs(SETTLE_DELAY_MS);
    record = await searchDownload(downloadId);
  }
  return record;
}

// The 'interrupted' delta is no more trustworthy than the 'complete' one was. Firefox fires it for a
// transfer it goes on to resume and finish by itself; acting on that first snapshot retries a file
// that was never lost, and the abandoned attempt then completes beside the retry under a uniquified
// name. A record that is paused, or that the browser says it can resume, has not settled yet.
async function settledInterruptedState(downloadId) {
  let record = await searchDownload(downloadId);
  // The delta and the first search result can disagree in either direction. Give every
  // interrupted snapshot the same bounded grace period instead of trusting canResume, which
  // Firefox may update separately from state.
  for (let attempt = 1;
    attempt < SETTLE_ATTEMPTS && (!record || record.state === 'interrupted');
    attempt += 1) {
    await waitMs(SETTLE_DELAY_MS);
    record = await searchDownload(downloadId);
  }
  if (!record) return { state: 'interrupted', record: null };
  if (record.state === 'complete') return { state: 'complete', record };
  if (record.paused === true) return { state: 'paused', record };
  if (record.state === 'in_progress') return { state: 'in_progress', record };
  if (record.canResume === true) return { state: 'resumable', record };
  return { state: 'interrupted', record };
}

async function verifyTransferSize(downloadId, item, confirmedRecord = null) {
  const record = confirmedRecord || await settledDownloadRecord(downloadId);
  if (!record) return { suspicious: false, actualBytes: null, expectedBytes: 0 };

  const onDisk = Number(record.fileSize);
  const actualBytes = onDisk > 0 ? onDisk : Number(record.bytesReceived) || 0;
  const declaredBytes = Number(record.totalBytes) || 0;
  const expectedBytes = Number(item?.sizeKb) > 0 ? Math.round(Number(item.sizeKb) * 1024) : 0;
  const folder = downloadFolderOf(record.filename);
  const detail = `got ${actualBytes}`
    + (declaredBytes ? ` of ${declaredBytes} declared` : ', nothing declared')
    + (expectedBytes ? `, Nexus listed ${expectedBytes}` : '')
    + (record.mime ? `, ${String(record.mime).slice(0, 40)}` : '');

  if (actualBytes === 0) {
    return { suspicious: true, code: 'empty_file', actualBytes, expectedBytes, folder, detail };
  }
  if (declaredBytes > 0 && actualBytes < declaredBytes) {
    return { suspicious: true, code: 'short_file', actualBytes, expectedBytes, folder, detail };
  }
  if (expectedBytes >= MIN_EXPECTED_BYTES_FOR_RATIO
    && actualBytes < expectedBytes * SHORT_TRANSFER_RATIO
    && DOCUMENT_MIME_PATTERN.test(String(record.mime || ''))) {
    return { suspicious: true, code: 'not_a_file', actualBytes, expectedBytes, folder, detail };
  }
  // A web page saved in place of a small file: a link the browser followed itself (the generator's,
  // handed over in resolveNdcBrowserUrl) can end at one. Nexus lists no mod as a page twice its size.
  if (expectedBytes > 0 && actualBytes > expectedBytes * 2 && /^text\/html|^application\/xhtml/i.test(String(record.mime || ''))) {
    return { suspicious: true, code: 'not_a_file', actualBytes, expectedBytes, folder, detail };
  }
  return { suspicious: false, actualBytes, expectedBytes, folder, detail };
}

const NDC_ITEMS_KEY_PREFIX = 'nxtk_ndc_items:';
const ndcItemsCache = new Map();

function ndcItemsKey(jobId) {
  return `${NDC_ITEMS_KEY_PREFIX}${jobId}`;
}

function ndcJobItemCount(job) {
  const count = Number(job?.itemCount);
  if (Number.isInteger(count) && count > 0) return count;
  return Array.isArray(job?.items) ? job.items.length : 0;
}

async function readNdcJobItems(job) {
  if (!job) return [];
  if (Array.isArray(job.items) && job.items.length) return job.items;
  const cached = ndcItemsCache.get(job.id);
  if (cached) return cached;
  const stored = await storageGetLocal(ndcItemsKey(job.id), null);
  const items = Array.isArray(stored) ? stored : [];
  if (items.length) ndcItemsCache.set(job.id, items);
  return items;
}

async function writeNdcJobItems(jobId, items) {
  ndcItemsCache.set(jobId, items);
  await enqueueStorageTask(ndcItemsKey(jobId), () => storageSetLocal(ndcItemsKey(jobId), items));
}

function dropNdcJobItems(jobId) {
  ndcItemsCache.delete(jobId);
  try {
    chrome.storage.local.remove(ndcItemsKey(jobId), () => void getRuntimeError());
  } catch (_) { }
}

function cleanNdcJobs(stored) {
  const jobs = Object.create(null);
  const now = Date.now();
  if (!stored || typeof stored !== 'object') return jobs;
  for (const [jobId, job] of Object.entries(stored)) {
    if (!/^[a-z0-9-]{8,80}$/i.test(jobId) || !job || typeof job !== 'object') continue;
    if (!ndcJobItemCount(job)) continue;
    const touchedAt = Number(job.updatedAt || job.createdAt);
    if (!Number.isFinite(touchedAt)) continue;
    const maxAge = ndcJobIsActive(job) ? MAX_NDC_ACTIVE_JOB_AGE_MS : MAX_NDC_JOB_AGE_MS;
    if (now - touchedAt > maxAge) continue;
    jobs[jobId] = job;
  }
  return jobs;
}

async function readNdcJobs({ strict = false } = {}) {
  return cleanNdcJobs(await storageGetLocal(NDC_JOBS_KEY, Object.create(null), { strict }));
}

async function readNdcJob(jobId) {
  const jobs = await readNdcJobs();
  return jobs[jobId] || null;
}

function bumpNdcControl(job) {
  job.controlVersion = Number(job.controlVersion || 0) + 1;
  return job;
}

async function saveNdcJob(job) {
  job.updatedAt = Date.now();
  await enqueueStorageTask(NDC_JOBS_KEY, async () => {
    const jobs = await readNdcJobs({ strict: true });
    const stored = jobs[job.id];
    if (stored && Number(stored.controlVersion || 0) > Number(job.controlVersion || 0)) {
      job.status = stored.status;
      job.controlVersion = stored.controlVersion;
    }
    jobs[job.id] = job;
    await storageSetLocal(NDC_JOBS_KEY, jobs);
  });
  
  try {
    if (job.status === 'running' && chrome.alarms?.create) {
      chrome.alarms.create('nxtk-reconcile', { delayInMinutes: 5 });
    } else if (job.status !== 'running') {
      reconcileNdcJobs().catch((cause) => recordBackgroundError('collection queue reconcile', cause));
    }
  } catch (_) { }

  return job;
}

async function mutateNdcJobIf(jobId, guard, mutate) {
  let result = { applied: false, job: null };
  await enqueueStorageTask(NDC_JOBS_KEY, async () => {
    const jobs = await readNdcJobs({ strict: true });
    const job = jobs[jobId];
    if (!job) return;
    if (!guard(job)) {
      result = { applied: false, job };
      return;
    }
    mutate(job);
    job.updatedAt = Date.now();
    jobs[jobId] = job;
    await storageSetLocal(NDC_JOBS_KEY, jobs);
    result = { applied: true, job };
  });
  return result;
}

async function mutateNdcJob(jobId, mutate) {
  const result = await mutateNdcJobIf(jobId, () => true, mutate);
  return result.job;
}

function ndcJobIsActive(job) {
  return !!job && (job.status === 'running' || job.status === 'paused');
}

async function findActiveNdcJobForCollection(gameId, collectionId) {
  const jobs = await readNdcJobs();
  return Object.values(jobs).find(
    (job) => ndcJobIsActive(job) && job.gameId === gameId && job.collectionId === collectionId
  ) || null;
}

async function findNdcJobByDownloadId(downloadId) {
  const cachedJobId = ndcDownloadJobs.get(downloadId);
  if (cachedJobId) {
    const cachedJob = await readNdcJob(cachedJobId);
    if (cachedJob?.activeDownloadId === downloadId) return cachedJob;
  }
  const jobs = await readNdcJobs();
  return Object.values(jobs).find((job) => job?.activeDownloadId === downloadId) || null;
}

function tabExists(tabId) {
  return new Promise((resolve) => {
    if (!Number.isInteger(tabId) || tabId < 0) return resolve(false);
    try {
      chrome.tabs.get(tabId, (tab) => resolve(!getRuntimeError() && !!tab));
    } catch (_) {
      resolve(false);
    }
  });
}

// The tab a run belongs to, -1 for none. Firefox numbers its tabs from 1 again each time it opens, so the number
// saved with a run that went on after that is another page's: the collection's own page got no progress, and
// closing the other page stopped the run.
async function ndcOwnerTab(job) {
  return job.tabSession && job.tabSession !== await browserSession() ? -1 : job.tabId;
}

async function setNdcOwnerTab(job, tabId) {
  const tabSession = await browserSession();
  return (await mutateNdcJob(job.id, (current) => { Object.assign(current, { tabId, tabSession }); })) || job;
}

async function claimNdcJobOwnership(job, tabId) {
  const owner = await ndcOwnerTab(job);
  return owner === tabId || await tabExists(owner) ? job : setNdcOwnerTab(job, tabId);
}

// Why the run paused itself, for the deck and the popup; '' when it runs or the person paused it.
const pausedReasonOf = (job) => (job?.status === 'paused' ? String(job.pausedFor || '') : '');

// What a run leaves in the debug log, while debug logs are on: one line for a file that went through, and every
// step of one that did not. A file's steps wait here until it is known which of the two it is.
const MAX_NDC_FILE_STEPS = 12;
const ndcFileSteps = new Map();

const ndcLogLine = (job, stage, text, { level = 'info', ms } = {}) => ({ at: Date.now(), level, page: 'collection',
  run: job.run, stage, ms, dest: job.jd === true ? 'jdownloader' : 'browser', text });

function noteNdcStep(job, fileId, stage, text, details) {
  const steps = ndcFileSteps.get(job.id) || [];
  steps.push(ndcLogLine(job, stage, `file ${fileId}: ${text}`, details));
  ndcFileSteps.set(job.id, steps.slice(-MAX_NDC_FILE_STEPS));
}

function takeNdcSteps(job) {
  const steps = ndcFileSteps.get(job.id) || [];
  ndcFileSteps.delete(job.id);
  return steps;
}

async function writeNdcLog(entries) {
  if ((await storageGetLocal(NXTK.SETTINGS_KEY, null))?.DebugLogs !== true) return;
  await STORAGE_HANDLERS.DEBUG_LOG_APPEND({ entries });
}

// A failed file is written by recordQueueItemFailure, before its entry in the error log.
function logNdcEvent(job, type, { fileId = '?', itemState = '', error = '', outcome = '', reason = '', until = 0 }) {
  const lines = [];
  const say = (stage, text, details) => lines.push(ndcLogLine(job, stage, text, details));
  const total = ndcJobItemCount(job);
  if (type === 'NXT_NDC_STATE') {
    const why = pausedReasonOf(job);
    say('run', job.status === 'paused' ? `run paused${why ? ` (${why})` : ''}` : 'run goes on', { level: why ? 'warn' : 'info' });
  } else if (type === 'NXT_NDC_WAITING') {
    // The pause between files is the person's own setting, and comes after every one of them.
    if (reason === 'pacing') return;
    say('wait', `${reason === 'network' ? 'no answer from Nexus' : 'Nexus asked to slow down'}, going on in ${Math.max(0, Math.round((until - Date.now()) / 1000))} s`, { level: 'warn' });
  } else if (type === 'NXT_NDC_DONE') {
    const steps = takeNdcSteps(job);
    if (error || !['finished', 'partial', 'stopped'].includes(outcome)) lines.push(...steps);
    say('run', `run ended: ${[outcome, error].filter(Boolean).join(', ')}; ${Number(job.completed) || 0} of ${total} downloaded, ${jobFailureCount(job)} failed, ${jobSkipCount(job)} skipped`,
      { level: outcome === 'finished' || outcome === 'stopped' ? 'info' : 'warn' });
  } else if (itemState === 'started') {
    noteNdcStep(job, fileId, 'start', 'given to the browser');
  } else if (itemState === 'retrying') {
    noteNdcStep(job, fileId, 'transfer', `${error}, trying again`, { level: 'warn' });
  } else if (['complete', 'sent', 'skipped'].includes(itemState)) {
    const startedAt = takeNdcSteps(job)[0]?.at;
    const [stage, what] = { complete: ['done', 'downloaded'], sent: ['done', 'handed to JDownloader'], skipped: ['skipped', `skipped (${error})`] }[itemState];
    say(stage, `file ${fileId} ${what}, ${Number(job.index) || 0} of ${total}`,
      { level: itemState === 'skipped' ? 'warn' : 'info', ms: startedAt ? Date.now() - startedAt : undefined });
  }
  if (lines.length) writeNdcLog(lines).catch((cause) => recordBackgroundError('collection log', cause));
}

function notifyNdcJob(job, type, extra = {}, alsoTabIds = []) {
  logNdcEvent(job, type, extra);
  // Progress only needs the debounced check; a finished, stopped or failed job gives the popup back now.
  syncDownloadUi({ immediate: type === 'NXT_NDC_DONE' });
  const targets = new Set();
  if (Number.isInteger(job?.tabId) && job.tabId >= 0) targets.add(job.tabId);
  for (const tabId of alsoTabIds) {
    if (Number.isInteger(tabId) && tabId >= 0) targets.add(tabId);
  }
  if (!targets.size) return;

  const message = {
    type,
    jobId: job.id,
    startId: job.startId || null,
    gameId: job.gameId,
    collectionId: job.collectionId,
    status: job.status,
    pausedFor: pausedReasonOf(job),
    index: job.index,
    total: ndcJobItemCount(job),
    completed: job.completed,
    ...(job.jd === true ? { jdownloader: true } : {}),
    failedCount: jobFailureCount(job),
    skippedCount: jobSkipCount(job),
    ...extra
  };
  for (const tabId of targets) {
    try {
      chrome.tabs.sendMessage(tabId, message, () => void getRuntimeError());
    } catch (_) { }
  }
}

function classifyNexusResponse(response, text) {
  return RESPONSE_CLASSIFIER.classify({
    text,
    status: response?.status || 0,
    finalUrl: response?.url || '',
    cfMitigated: response?.cfMitigated || '',
    contentType: response?.contentType || ''
  });
}

const KEEP_AWAKE_MS = 20000;

async function fetchNdcResponse(url, options, timeoutMs, { probeDownload = false } = {}) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timeout = NXTK.normalizeSetting('RequestTimeout', Number(timeoutMs) || NXTK.DEFAULTS.RequestTimeout);
  let timedOut = false;
  const timer = controller ? setTimeout(() => { timedOut = true; controller.abort(); }, timeout) : null;
  // Chromium stops a worker that has done nothing but wait for an answer for 30 seconds, and drops the request
  // with it: a file Nexus took 45 seconds to answer for was asked again every minute, and never came (checked in
  // Chromium on 2026-12-27; RequestTimeout goes up to 120 s). Any call of the browser's own API starts those 30
  // seconds again, in Firefox too.
  const keepAwake = setInterval(() => chrome.runtime.getPlatformInfo?.(() => void getRuntimeError()), KEEP_AWAKE_MS);
  const startedAt = Date.now();
  try {
    const response = await fetch(url, { ...options, signal: controller?.signal || options?.signal });
    const result = {
      ok: response.ok,
      status: response.status || 0,
      url: response.url || url,
      retryAfter: response.headers?.get?.('Retry-After') || '',
      cfMitigated: response.headers?.get?.('Cf-Mitigated') || '',
      contentType: response.headers?.get?.('Content-Type') || ''
    };
    if (probeDownload) {
      const isDocument = DOCUMENT_MIME_PATTERN.test(result.contentType);
      const fileUrl = ndcBrowserFileUrl(result.url, { served: result.ok && !!result.contentType && !isDocument });
      // Following the route may already have reached the archive. Inspect headers, then cancel
      // this probe instead of buffering a mod into worker memory before downloading it again.
      if (!NXTK.validateDownloadTarget(result.url, { method: 1 }).ok
        || (result.contentType && !isDocument) || (result.ok && fileUrl && !isDocument)) {
        void response.body?.cancel().catch(() => undefined);
        return { ...result, text: '', fileUrl: result.ok && !isDocument ? fileUrl : '' };
      }
    }
    return { ...result, text: await response.text() };
  } catch (cause) {
    return {
      ok: false,
      status: 0,
      text: '',
      url,
      error: timedOut ? 'timed out' : String(cause?.message || cause),
      elapsedMs: Date.now() - startedAt
    };
  } finally {
    if (timer) clearTimeout(timer);
    clearInterval(keepAwake);
  }
}

// No HTTP answer at all: the request timer cut it off, or the connection failed.
function connectionFailureCode(response) {
  return response?.error === 'timed out' ? 'timeout' : 'network_error';
}

// Gateway and Cloudflare origin errors: Nexus (or the way to it) is down, not this one file (shared.js).
const NEXUS_OUTAGE_STATUSES = NXTK.NEXUS_OUTAGE_STATUSES;
// Failures a run waits out on the same file (waitForNdcConnection) instead of moving on.
const NDC_CONNECTION_WAIT_CODES = new Set(['network_error', 'timeout', 'server_error']);

// A request that got no HTTP answer at all, in words a report can carry: what failed, after how long,
// and whether the browser itself knew it was offline.
function connectionFailureDetail(step, response) {
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false ? '; browser offline' : '';
  return `${step}: ${response.error || 'no answer'} after ${Number(response.elapsedMs) || 0}ms${offline}`;
}

const MIN_NDC_ALARM_DELAY_MS = 30000;

function retryAfterMilliseconds(raw, strike = 1, random = Math.random) {
  const seconds = NXTK.parseRetryAfterSeconds(raw);
  if (seconds !== null) return Math.max(MIN_NDC_ALARM_DELAY_MS, seconds * 1000);
  return NXTK.withJitter(NXTK.rateLimitBackoffSeconds(strike) * 1000, random);
}

async function readSharedRateLimitUntil({ strict = false } = {}) {
  const stored = await storageGetLocal(NDC_RATE_LIMIT_KEY, null, { strict });
  const until = Number(stored?.until);
  return Number.isFinite(until) ? until : 0;
}

// A wait a page reports is believed up to an hour; Nexus's own Retry-After and backoff stay well inside it.
const MAX_PAGE_RATE_LIMIT_MS = 60 * 60 * 1000;

async function publishSharedRateLimit(until) {
  if (!Number.isFinite(until) || until <= Date.now()) return;
  await enqueueStorageTask(NDC_RATE_LIMIT_KEY, async () => {
    const current = await readSharedRateLimitUntil({ strict: true });
    if (until <= current) return;
    await storageSetLocal(NDC_RATE_LIMIT_KEY, { until });
  });
}

const pendingTerminalDownloads = new Map();
const MAX_PENDING_TERMINALS = 200;

function rememberEarlyTerminal(downloadId, state, error) {
  pendingTerminalDownloads.set(downloadId, { state, error, at: Date.now() });
  while (pendingTerminalDownloads.size > MAX_PENDING_TERMINALS) {
    const oldest = pendingTerminalDownloads.keys().next().value;
    pendingTerminalDownloads.delete(oldest);
  }
}

function cleanPendingTerminals() {
  const cutoff = Date.now() - 3600000; // 1 hour
  for (const [id, entry] of pendingTerminalDownloads) {
    if (entry.at && entry.at < cutoff) pendingTerminalDownloads.delete(id);
  }
}

// A waiting job wakes on this alarm; if it cannot be set, the 5-minute reconcile alarm still wakes it,
// later, and the failure is recorded.
function scheduleNdcJobAlarm(jobId, when) {
  try {
    chrome.alarms.create(`${NDC_ALARM_PREFIX}${jobId}`, {
      when: Math.max(Number(when) || 0, Date.now() + MIN_NDC_ALARM_DELAY_MS)
    });
  } catch (cause) {
    recordBackgroundError('collection queue alarm', cause);
  }
}

function clearNdcJobAlarm(jobId) {
  try {
    chrome.alarms.clear(`${NDC_ALARM_PREFIX}${jobId}`, () => void getRuntimeError());
  } catch (_) { }
}

function ndcResolveFailure(code, response) {
  return {
    ok: false,
    code,
    status: response?.status || 0,
    retryAfter: response?.retryAfter || ''
  };
}

// An answer that settles it: a sign-in page, a browser check, a file or mod that is gone. A 401 asks for a
// sign-in whatever page comes with it, and the whole run stops for that instead of trying every file.
function ndcAnswerFailure(response) {
  const code = classifyNexusResponse(response, response.text)?.code || (response.status === 401 ? 'requires_login' : '');
  return code ? ndcResolveFailure(code, response) : null;
}

function ndcOutageFailure(response, step) {
  if (!NEXUS_OUTAGE_STATUSES.has(response.status)) return null;
  return { ...ndcResolveFailure('server_error', response), detail: `${step} HTTP ${response.status}` };
}

// Browser downloads need a file, rather than an otherwise trusted Nexus page or resolver route. A link
// the queue has asked and seen answer with a file (served) needs no name: newer files have none in
// their address. A download route or a file page is never taken for the file itself.
function ndcBrowserFileUrl(url, { served = false } = {}) {
  const verdict = NXTK.validateDownloadTarget(url, { method: 1 });
  if (!verdict.ok) return '';
  const parsed = new URL(verdict.url);
  if (/(^|\.)nexus-cdn\.com\.?$/i.test(parsed.hostname)) return verdict.url;
  if (/^\/api\/files\//i.test(parsed.pathname) || parsed.searchParams.has('file_id')) return '';
  return served || NXTK.downloadNameFromUrl(verdict.url) ? verdict.url : '';
}

// sendsCookies: whether what fetches the link is the browser, with its cookies, or JDownloader, without them.
// linkOnly on a failure: Nexus answered the file's page and the generator, and only this file's own link did not.
// onStep: told of each request and what came back, for the debug log.
async function resolveNdcBrowserUrl(item, timeoutMs, { sendsCookies = true, onStep = null } = {}) {
  const ask = async (stage, url, options, extra) => {
    const startedAt = Date.now();
    const response = await fetchNdcResponse(url, options, timeoutMs, extra);
    onStep?.(stage, response.status ? `HTTP ${response.status}` : `no answer (${response.error || 'network error'})`, Date.now() - startedAt);
    return response;
  };
  const page = await ask('page', item.pageUrl, { method: 'GET', credentials: 'include' });
  // No answer at all from the file's page means Nexus cannot be reached, not that this file is bad:
  // advanceNdcJob waits for the connection on this same file instead of failing it.
  if (page.status === 0) return { ...ndcResolveFailure(connectionFailureCode(page), page), detail: connectionFailureDetail('page', page) };
  const pageIssue = ndcAnswerFailure(page);
  if (pageIssue) return pageIssue;
  if (page.status === 404 || page.status === 410) return ndcResolveFailure('mod_unavailable', page);
  // The mod page itself failing with a gateway error is Nexus being down, which is waited out like a
  // lost connection rather than failing every file in turn.
  const pageOutage = ndcOutageFailure(page, 'page');
  if (pageOutage) return pageOutage;
  if (!page.ok) return ndcResolveFailure(page.status === 429 ? 'rate_limited' : 'page_request_failed', page);

  const generated = await ask(
    'link',
    'https://www.nexusmods.com/Core/Libs/Common/Managers/Downloads?GenerateDownloadUrl',
    {
      method: 'POST',
      credentials: 'include',
      headers: {
        'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: `fid=${encodeURIComponent(item.fileId)}&game_id=${encodeURIComponent(item.gameId)}`
    }
  );
  const generatedIssue = ndcAnswerFailure(generated);
  if (generatedIssue) return generatedIssue;
  const generatorOutage = ndcOutageFailure(generated, 'generator');
  if (generatorOutage) return generatorOutage;
  if (generated.status === 404 || generated.status === 410) return ndcResolveFailure('file_not_found', generated);
  if (!generated.ok) {
    const failure = ndcResolveFailure(generated.status === 429 ? 'rate_limited' : 'generate_failed', generated);
    // The page answered a moment ago, so a link request with no answer is that request's own fault
    // (blocked, or cut off), and stays a failure of this file.
    return generated.status === 0 ? { ...failure, detail: connectionFailureDetail('generator', generated) } : failure;
  }

  // Scoped to this file, so a response that lists several files cannot hand back another one's link.
  const options = { mode: 'browser', fileId: item.fileId, gameId: item.gameId, baseUrl: item.pageUrl };
  const found = DOWNLOAD_PARSER.findDownloadLink(generated.text, options);
  const direct = ndcBrowserFileUrl(found?.url)
    || ndcBrowserFileUrl(DOWNLOAD_PARSER.findDownloadLink(page.text, options)?.url);
  if (direct) return { ok: true, url: direct };

  const routeDetails = [];
  let connectionFailure = '';
  // The generator can also answer with a Nexus address that is neither a page the queue knows nor named
  // like a file (3.3.6 and 4.0.0 queue reports: "a usable link was in it (Nexus page)"). A single
  // download hands such a link to the browser, which follows it; the queue never asked it. It is asked
  // now, and kept only when it answers with a file, never with a page.
  if (found?.url && DOWNLOAD_PARSER.linkKind(found.url) === 'Nexus page') {
    const response = await ask('file-link', found.url, { method: 'GET', credentials: 'include' }, { probeDownload: true });
    const sentOn = (answer) => (answer.url && answer.url !== found.url ? `; sent on to ${DOWNLOAD_PARSER.linkKind(answer.url)}` : '');
    if (response.status === 0) {
      routeDetails.push(connectionFailureDetail('generator link', response));
      connectionFailure = connectionFailureCode(response);
      // Issue #41: the browser refuses a request with cookies that is sent on to a host the extension has
      // no permission for and that lets any origin read it (Access-Control-Allow-Origin: *, as the CDN
      // does): it fails as if nothing answered (checked in Chromium on 2026-11-03). The link is signed, as
      // the CDN's are, so a refused one is asked once more without cookies, and only a file counts then: a
      // sign-in page says nothing about a visitor who sent no cookies. A timeout is not asked again.
      if (response.error !== 'timed out') {
        const bare = await ask('file-link', found.url, { method: 'GET', credentials: 'omit' }, { probeDownload: true });
        const bareOutage = ndcOutageFailure(bare, 'generator link without cookies');
        if (bareOutage) return bareOutage;
        if (bare.fileUrl) return { ok: true, url: bare.fileUrl };
        if (bare.status === 429) return ndcResolveFailure('rate_limited', bare);
        if (classifyNexusResponse(bare, bare.text)?.code === 'cloudflare') return ndcResolveFailure('cloudflare', bare);
        connectionFailure = bare.status === 0 ? connectionFailureCode(bare) : '';
        routeDetails.push(bare.status === 0
          ? connectionFailureDetail('generator link retry', bare)
          : `generator link without cookies HTTP ${bare.status}${bare.text ? `: ${DOWNLOAD_PARSER.explainMissingLink(bare.text, { ...options, contentType: bare.contentType })}` : ''}${sentOn(bare)}`);
        // 4.0.2 reports (Chrome, Opera, Edge): refused with cookies, while without them the same address
        // answers with a page. So it is reachable, and it is the cookies' request that is sent on to the
        // file server and refused. The browser's own download sends the cookies, follows the address and
        // is not bound by that rule, as a single download does; verifyTransferSize then catches a page
        // saved in place of the file. 4.1.4 reports (Chrome, diagnostics #7): without cookies the address may
        // not answer at all, for 30 seconds. That says as little about the file, so the browser gets it too.
        const handed = sendsCookies && (bare.ok || bare.status === 0) ? ndcBrowserFileUrl(found.url, { served: true }) : '';
        if (handed) return { ok: true, url: handed };
      }
    } else {
      const issue = ndcAnswerFailure(response);
      if (issue) return issue;
      const linkOutage = ndcOutageFailure(response, 'generator link');
      if (linkOutage) return linkOutage;
      // Throttled here is throttled for the route too: the run waits, as it does for the route's 429.
      if (response.status === 429) return ndcResolveFailure('rate_limited', response);
      if (response.fileUrl) return { ok: true, url: response.fileUrl };
      const fileUrl = response.ok ? ndcBrowserFileUrl(DOWNLOAD_PARSER.findDownloadLink(response.text, options)?.url) : '';
      if (fileUrl) return { ok: true, url: fileUrl };
      routeDetails.push(`generator link HTTP ${response.status}: ${response.text ? DOWNLOAD_PARSER.explainMissingLink(response.text, { ...options, contentType: response.contentType }) : 'no page'}${sentOn(response)}`);
    }
  }

  // Some accounts receive [] from the generator while their page still carries the file's download
  // route. Only a same-file, same-game route from that page/response may be probed, never downloaded
  // as the archive itself. A self-reference or another HTML page cannot start an endless lookup.
  let route = DOWNLOAD_PARSER.findDownloadRoute(generated.text, options)
    || DOWNLOAD_PARSER.findDownloadRoute(page.text, options);
  const visited = new Set();
  for (let step = 0; step < 2 && route && !visited.has(route.url); step += 1) {
    visited.add(route.url);
    const response = await ask('route', route.url, { method: 'GET', credentials: 'include' }, { probeDownload: true });
    if (response.status === 0) {
      routeDetails.push(connectionFailureDetail('route', response));
      if (!connectionFailure || connectionFailureCode(response) === 'timeout') connectionFailure = connectionFailureCode(response);
      break;
    }
    routeDetails.push(`route HTTP ${response.status}: ${DOWNLOAD_PARSER.explainMissingLink(response.text, { ...options, contentType: response.contentType })}`);
    const issue = ndcAnswerFailure(response);
    if (issue) return issue;
    const routeOutage = ndcOutageFailure(response, 'route');
    if (routeOutage) return routeOutage;
    if (response.status === 404 || response.status === 410) return ndcResolveFailure('file_not_found', response);
    if (!response.ok) return ndcResolveFailure(response.status === 429 ? 'rate_limited' : 'generate_failed', response);
    if (response.fileUrl) return { ok: true, url: response.fileUrl };
    const fileUrl = ndcBrowserFileUrl(DOWNLOAD_PARSER.findDownloadLink(response.text, options)?.url);
    if (fileUrl) return { ok: true, url: fileUrl };
    route = DOWNLOAD_PARSER.findDownloadRoute(response.text, options);
  }

  // What both answers looked like, never their content, so a report says why there was no link.
  const shape = (response) => DOWNLOAD_PARSER.explainMissingLink(response.text, { mode: 'browser', fileId: item.fileId,
    contentType: response.contentType });
  // The deck tab writes the ad-timer cookie for the queue only while "Hide ads and Premium panels" is
  // on; without it Nexus can hold the link back, which looks the same as no link (see nnw.js).
  const settings = await storageGetLocal(NXTK.SETTINGS_KEY, null);
  return {
    ok: false,
    code: connectionFailure || 'no_download_url',
    linkOnly: !!connectionFailure,
    detail: [
      `generator HTTP ${generated.status}: ${shape(generated)}`,
      `page HTTP ${page.status}: ${shape(page)}`,
      ...routeDetails,
      settings?.HidePremiumUpsells === false ? 'ad timer cookie off' : ''
    ].filter(Boolean).join(' | ')
  };
}

// The same as a single-mod download's (namedDownloadPlan): the name in the link, else the browser's, or in
// Firefox the extension's. Without an item, for a download the browser already has, nothing is asked.
async function ndcDownloadPlan(job, url, item = null) {
  const settings = await storageGetLocal(NXTK.SETTINGS_KEY, null);
  const writeMo2Meta = settings?.WriteMo2Meta === true;
  return item
    ? namedDownloadPlan(url, job.folder, { writeMo2Meta, modName: item.modName, fileId: item.fileId,
      archiveBase: NXTK.nexusArchiveBase({ name: item.name, modId: item.modId, version: item.version, date: item.date }),
      opener: { tab: { id: job.tabId } } })
    : downloadPlan(url, job.folder, { writeMo2Meta });
}

// Firefox forgets an extension's unfinished download when it closes, and leaves the empty file it had made for
// it in the folder: the file, started again, was saved as "<name>(1)" beside it. A lost download that had just
// the name asked for left that empty file itself, so the new one may take its place. '' for any other name, which
// can be a file that was there before. Chromium removes an unfinished file itself.
async function nameHeldBy(downloadId, plan) {
  const name = plan.request.filename || plan.name;
  if (!name || chrome.downloads?.onDeterminingFilename?.addListener) return '';
  const path = String((await searchDownload(downloadId))?.filename || '').replace(/\\/g, '/');
  return path.endsWith(`/${name}`) ? name : '';
}

// Firefox counts its downloads from 1 again each time it opens, so a new one can have the number of the one
// that was lost when it closed. That number was remembered as dealt with, the new download's end went
// unnoticed, and the collection stood still.
function trackNdcDownload(downloadId, jobId) {
  handledTerminalDownloads.delete(downloadId);
  ndcDownloadJobs.set(downloadId, jobId);
}

async function startNdcDownload(job, item, url) {
  const plan = await ndcDownloadPlan(job, url, item);
  if (job.leftBehind && job.leftBehind === (plan.request.filename || plan.name)) plan.request.conflictAction = 'overwrite';
  const downloadId = await startPlannedDownload(plan, (id) => trackNdcDownload(id, job.id));
  // filename: '' when the browser named the file. folder: where its .meta goes, null for none.
  return { downloadId, filename: plan.request.filename || '', folder: plan.folder, heldName: await nameHeldBy(downloadId, plan) };
}

// A start marker older than this is not trusted: a download that old is no longer this attempt's.
const NDC_START_MARKER_MAX_AGE_MS = 10 * 60 * 1000;

function searchDownloadsStartedAfter(at) {
  return new Promise((resolve, reject) => {
    try {
      chrome.downloads.search({ startedAfter: new Date(at).toISOString() }, (results) => {
        const error = getRuntimeError();
        if (error) return reject(new Error(error));
        resolve(Array.isArray(results) ? results : []);
      });
    } catch (cause) {
      reject(cause);
    }
  });
}

function downloadUrlHost(url) {
  try {
    return new URL(String(url || '')).host.toLowerCase();
  } catch (_) {
    return '';
  }
}

// The download this job asked for: started by this extension (the browser names the extension that
// started a download, and the same file fetched by hand from its Nexus page names none), from the same
// host and path as the link the job resolved. Anything less is left alone and the job starts its own
// copy, which at worst is the duplicate the marker exists to avoid.
function isThisJobsStartedDownload(record, job) {
  return !!record && !!job.startingHost && !!job.startingPath
    && record.byExtensionId === chrome.runtime?.id
    && record.state !== 'interrupted' && !record.error
    && [record.url, record.finalUrl].some((url) => downloadUrlHost(url) === job.startingHost && downloadUrlPath(url) === job.startingPath);
}

function clearNdcStartMarker(current) {
  delete current.startingHost;
  delete current.startingPath;
  delete current.startingAt;
  delete current.startingIndex;
}

// The worker stopped between the browser starting this item's file and the job recording it, so the
// job carries a start marker and no download. The browser's download of that file, if there is one, is
// taken over; otherwise the marker is dropped and the file starts as usual. Returns undefined to carry
// on, null to stop, or a terminal to replay for a download that already finished.
async function adoptStartedNdcDownload(job, item, startIndex) {
  const startedAt = Number(job.startingAt) || 0;
  const fresh = Number(job.startingIndex) === startIndex && startedAt > 0
    && Date.now() - startedAt <= NDC_START_MARKER_MAX_AGE_MS;
  let found = null;
  if (fresh) {
    try {
      found = (await searchDownloadsStartedAfter(startedAt - 5000)).find((record) => isThisJobsStartedDownload(record, job)) || null;
    } catch (_) {
      // An unreadable list is not an empty one. Keep the start marker until recovery can check
      // whether the browser already has this transfer, instead of starting a duplicate beside it.
      scheduleNdcJobAlarm(job.id, Date.now() + INTERRUPTED_RECHECK_MS);
      return null;
    }
  }
  const plan = found ? await ndcDownloadPlan(job, found.url || found.finalUrl) : null;
  const heldName = plan ? await nameHeldBy(found.id, plan) : '';
  const session = await browserSession();
  const transition = await mutateNdcJobIf(job.id, idleOnItem(startIndex), (current) => {
    clearNdcStartMarker(current);
    if (!found) return;
    current.activeDownloadId = found.id;
    current.activeDownloadPath = job.startingPath;
    current.activeFilename = plan?.request.filename || '';
    // A file the browser named was placed by a worker that has since stopped: where is not known.
    current.activeFolder = plan && !plan.browserNamed ? plan.folder : null;
    current.activeHeldName = heldName;
    current.activeSession = session;
    delete current.leftBehind;
    current.rateLimitStrikes = 0;
    current.cloudflareStrikes = 0;
    current.waitingUntil = 0;
    current.resolveAttempts = 0;
    delete current.interruptConfirmations;
  });
  if (!transition.applied) return null;
  if (!found) return undefined;
  trackNdcDownload(found.id, job.id);
  notifyNdcJob(transition.job, 'NXT_NDC_PROGRESS', { itemName: item.name, fileId: item.fileId, itemState: 'started', itemSizeKb: item.sizeKb || 0 });
  return found.state === 'complete' ? { downloadId: found.id, state: 'complete', error: null } : null;
}

// The files of a run are on the disk whatever becomes of the lists that remember them. A write that fails (a full
// store, a list at its limit) ended the whole run as an error; it is recorded instead, and the run goes on.
async function keepNdcHistory(write) {
  try {
    await write();
  } catch (cause) {
    recordBackgroundError('collection history', cause);
  }
}

async function finishNdcJob(job) {
  const eligibility = await mutateNdcJobIf(
    job.id,
    (current) => current.status === 'running'
      && current.activeDownloadId === null
      && Number(current.index || 0) >= ndcJobItemCount(current),
    () => {}
  );
  if (!eligibility.applied) return eligibility.job || job;
  job = eligibility.job;

  // Keep the job discoverable as running until its successful-run history cleanup is complete.
  // A concurrent Restart then stops this job and waits for its processing promise before the new
  // run can add history, instead of letting this late clear erase the new run's entries.
  // A run of only some of the files (Retry failed, Resend missing) leaves the list of the ones already here.
  if (job.jd !== true && job.type && job.partial !== true && !jobFailureCount(job) && !jobSkipCount(job)) {
    await keepNdcHistory(() => STORAGE_HANDLERS.NDC_HISTORY_COMPLETE({
      gameId: job.gameId,
      collectionId: job.collectionId,
      type: job.type,
      method: 'browser',
      count: job.runTotal
    }));
  }

  const transition = await mutateNdcJobIf(
    job.id,
    (current) => current.status === 'running'
      && current.activeDownloadId === null
      && Number(current.index || 0) >= ndcJobItemCount(current),
    (current) => {
      current.status = jobFailureCount(current) || jobSkipCount(current) ? 'partial' : 'finished';
      current.activeDownloadId = null;
      current.finishedAt = Date.now();
      bumpNdcControl(current);
    }
  );
  if (!transition.applied) return transition.job || job;
  job = transition.job;
  clearNdcJobAlarm(job.id);
  notifyNdcJob(job, 'NXT_NDC_DONE', {
    outcome: job.status,
    folder: job.landedIn || '',
    skipped: jobSkippedList(job)
  });
  dropNdcJobItems(job.id);
  return job;
}

const NDC_RESOLVE_RETRY_DELAY_MS = 1500;
const NDC_RESOLVE_RETRY_MAX_MS = 15000;
const NDC_RESOLVE_MAX_ATTEMPTS = 3;
const NDC_TRANSFER_RETRY_BASE_MS = 2000;
const NDC_TRANSFER_RETRY_MAX_MS = 20000;
// Why a file is skipped whose download was canceled in the browser (applyNdcDownloadTerminal).
const CANCELED_IN_BROWSER = 'canceled_in_browser';
const BLOCKING_RESOLVE_CODES = new Set(['requires_login', 'cloudflare', 'account_suspended']);

// Never finish here: that would report success and clear history for files never downloaded.
function ndcJobItemsAreMissing(job, items) {
  return !items.length && ndcJobItemCount(job) > 0;
}

async function abandonNdcJobWithoutItems(job) {
  const expectedDownloadId = job.activeDownloadId;
  const expectedIndex = Number(job.index || 0);
  const transition = await mutateNdcJobIf(
    job.id,
    (current) => ndcJobIsActive(current)
      && current.activeDownloadId === expectedDownloadId
      && Number(current.index || 0) === expectedIndex,
    (current) => {
      current.status = 'error';
      current.lastError = 'queue-items-missing';
      current.activeDownloadId = null;
      delete current.interruptConfirmations;
      bumpNdcControl(current);
    }
  );
  if (!transition.applied) return null;
  job = transition.job;
  clearNdcJobAlarm(job.id);
  notifyNdcJob(job, 'NXT_NDC_DONE', { outcome: 'error', error: 'queue-items-missing' });
  return null;
}

// The compare-and-set guard behind every transition in advanceNdcJob: work that began on an
// earlier item, or before a Stop or a new download, must not move the queue.
function idleOnItem(index) {
  return (current) => current.status === 'running'
    && current.activeDownloadId === null
    && Number(current.index || 0) === index;
}

function moveToNextNdcItem(job) {
  delete job.leftBehind;
  job.index = Number(job.index || 0) + 1;
  const pause = NXTK.normalizeSetting('BrowserQueuePauseSeconds', job.browserQueuePauseSeconds) || 0;
  job.pacingUntil = pause && job.index < ndcJobItemCount(job) ? Date.now() + pause * 1000 : 0;
}

// A run pauses itself, with the reason on the job (pausedReasonOf), when every file ends the same way
// (NXTK.nextFailureStreak) or Nexus answers nothing but "slow down". Resume starts both counts again.
const MAX_RATE_LIMIT_WAITS = 12;

function clearNdcStreaks(job) {
  delete job.pausedFor;
  delete job.failureStreak;
  job.rateLimitStrikes = 0;
}

function pauseNdcJobFor(job, code) {
  clearNdcStreaks(job);
  job.status = 'paused';
  job.pausedFor = code;
  bumpNdcControl(job);
}

// Called once the queue has moved past the failed file: with none left there is nothing to pause for.
function countNdcFailure(job, code) {
  job.failureStreak = NXTK.nextFailureStreak(job.failureStreak, code);
  if (job.failureStreak.count >= NXTK.FAILURE_STREAK_LIMIT && Number(job.index || 0) < ndcJobItemCount(job)) {
    pauseNdcJobFor(job, job.failureStreak.code);
  }
}

// A run that stands still has to say why: the state message carries the reason (pausedReasonOf).
function announceSelfPause(job) {
  clearNdcJobAlarm(job.id);
  notifyNdcJob(job, 'NXT_NDC_STATE');
}

function hasJDownloaderHandoff(index) {
  return (current) => ndcJobIsActive(current) && current.jd === true
    && current.index === index && current.jdHandoffIndex === index;
}

async function stopUnconfirmedJDownloaderHandoff(job, item, detail, code = 'jdownloader_unreachable') {
  const failed = await mutateNdcJobIf(job.id, hasJDownloaderHandoff(job.index), (current) => {
    delete current.jdHandoffIndex;
    recordJobFailure(current, { fileId: item.fileId, code });
    current.status = 'error';
    current.lastError = code;
    bumpNdcControl(current);
  });
  if (!failed.applied) return;
  clearNdcJobAlarm(job.id);
  notifyNdcJob(failed.job, 'NXT_NDC_DONE', { outcome: 'error', error: code, itemName: item.name, skipped: jobSkippedList(failed.job) });
  dropNdcJobItems(job.id);
  await recordQueueItemFailure(job, item, code, detail);
}

// Nexus could not be reached for this file even after the quick retries. Failing it and moving on
// failed every file after it as well, within seconds, so the run waits on this same file instead, with
// growing alarms (NXTK.networkWaitMs). When the waits run out it stops with one error, and starting it
// again carries on from the download history.
async function waitForNdcConnection(job, item, startIndex, resolved) {
  let waitingUntil = 0;
  const transition = await mutateNdcJobIf(
    job.id,
    idleOnItem(startIndex),
    (current) => {
      current.resolveAttempts = 0;
      const strikes = Number(current.networkStrikes || 0) + 1;
      if (strikes > NXTK.NETWORK_WAIT_MAX_STRIKES) {
        current.status = 'error';
        current.lastError = resolved.code;
        current.networkStrikes = 0;
        current.waitingUntil = 0;
        recordJobFailure(current, { fileId: item.fileId, code: resolved.code });
        bumpNdcControl(current);
        return;
      }
      current.networkStrikes = strikes;
      current.waitingUntil = Date.now() + NXTK.networkWaitMs(strikes);
      waitingUntil = current.waitingUntil;
    }
  );
  if (!transition.applied) return null;
  job = transition.job;
  if (!waitingUntil) {
    clearNdcJobAlarm(job.id);
    notifyNdcJob(job, 'NXT_NDC_DONE', {
      outcome: 'error',
      error: resolved.code,
      itemName: item.name,
      skipped: jobSkippedList(job)
    });
    dropNdcJobItems(job.id);
    await recordQueueItemFailure(job, item, resolved.code, resolved.detail, resolved.status);
    return null;
  }
  scheduleNdcJobAlarm(job.id, waitingUntil);
  notifyNdcJob(job, 'NXT_NDC_WAITING', {
    itemName: item.name,
    until: waitingUntil,
    reason: 'network'
  });
  return null;
}

async function advanceNdcJob(jobId) {
  for (;;) {
    if (terminalNdcJobs.has(jobId)) return null;
    let job = await readNdcJob(jobId);
    if (!job || job.status !== 'running' || job.activeDownloadId !== null) return null;
    if (Number.isInteger(job.retiringDownloadId)) {
      if (!await finishNdcRetirement(job.id, job.retiringDownloadId)) {
        scheduleNdcJobAlarm(job.id, Date.now() + INTERRUPTED_RECHECK_MS);
        return null;
      }
      job = await readNdcJob(jobId);
      if (!job || job.status !== 'running' || job.activeDownloadId !== null) return null;
    }
    const items = await readNdcJobItems(job);
    if (ndcJobItemsAreMissing(job, items)) return abandonNdcJobWithoutItems(job);
    if (job.index >= items.length) {
      await finishNdcJob(job);
      return null;
    }
    if (job.jd === true && job.jdHandoffIndex === job.index) {
      await stopUnconfirmedJDownloaderHandoff(job, items[job.index], 'The worker restarted before JDownloader answered');
      return null;
    }

    const sharedUntil = await readSharedRateLimitUntil();
    const pacingUntil = Number(job.pacingUntil) || 0;
    const waitUntil = Math.max(sharedUntil, pacingUntil);
    if (waitUntil > Date.now()) {
      const waitingIndex = Number(job.index || 0);
      const transition = await mutateNdcJobIf(
        job.id,
        idleOnItem(waitingIndex),
        (current) => { current.waitingUntil = waitUntil; }
      );
      if (!transition.applied) return null;
      job = transition.job;
      scheduleNdcJobAlarm(job.id, waitUntil);
      notifyNdcJob(job, 'NXT_NDC_WAITING', {
        itemName: items[waitingIndex]?.name || '',
        until: waitUntil,
        reason: pacingUntil > sharedUntil ? 'pacing' : 'rate_limited'
      });
      return null;
    }

    const startIndex = job.index;
    const item = items[startIndex];
    if (job.startingPath) {
      const adopted = await adoptStartedNdcDownload(job, item, startIndex);
      if (adopted !== undefined) return adopted;
      job = await readNdcJob(jobId);
      if (!job || job.status !== 'running' || job.activeDownloadId !== null) return null;
      if (job.index !== startIndex) continue;
    }
    const asking = job;
    const resolved = await resolveNdcBrowserUrl(item, job.requestTimeout, { sendsCookies: job.jd !== true,
      onStep: (stage, text, ms) => noteNdcStep(asking, item.fileId, stage, text, { ms }) });
    // Only Nexus not answering is waited out. Since 4.1.5 one file's link without an answer was as well: the
    // run waited 17 minutes on that file and then stopped, with every file after it still to come.
    const unreachable = NDC_CONNECTION_WAIT_CODES.has(resolved.code) && !resolved.linkOnly;

    job = await readNdcJob(jobId);
    if (!job || job.status !== 'running' || job.activeDownloadId !== null) return null;
    if (job.index !== startIndex) continue;

    // Any answer from Nexus means the connection is back, so a later drop starts its waits afresh.
    if (!unreachable && Number(job.networkStrikes || 0) > 0) {
      const transition = await mutateNdcJobIf(
        job.id,
        idleOnItem(startIndex),
        (current) => { current.networkStrikes = 0; }
      );
      if (!transition.applied) return null;
      job = transition.job;
    }

    if (!resolved.ok) {
      if (resolved.code === 'rate_limited') {
        let waitingUntil = 0;
        const transition = await mutateNdcJobIf(
          job.id,
          idleOnItem(startIndex),
          (current) => {
            current.rateLimitStrikes = Number(current.rateLimitStrikes || 0) + 1;
            current.waitingUntil = Date.now()
              + retryAfterMilliseconds(resolved.retryAfter, current.rateLimitStrikes);
            waitingUntil = current.waitingUntil;
            if (current.rateLimitStrikes > MAX_RATE_LIMIT_WAITS) pauseNdcJobFor(current, 'rate_limited');
          }
        );
        if (!transition.applied) return null;
        job = transition.job;
        await publishSharedRateLimit(waitingUntil);
        if (job.status === 'paused') {
          announceSelfPause(job);
          await recordQueueItemFailure(job, item, 'rate_limited', `run paused after ${MAX_RATE_LIMIT_WAITS} waits in a row`, resolved.status);
          return null;
        }
        scheduleNdcJobAlarm(job.id, waitingUntil);
        notifyNdcJob(job, 'NXT_NDC_WAITING', {
          itemName: item.name,
          until: waitingUntil,
          reason: 'rate_limited'
        });
        return null;
      }

      // Only a definite unavailable-file verdict is skipped. A Cloudflare response does not prove
      // this file is gone; the current item remains pending until the user can complete the check.
      const skipReason = NXTK.queueSkipReason(resolved.code, job.cloudflareStrikes);
      if (skipReason) {
        const transition = await mutateNdcJobIf(
          job.id,
          idleOnItem(startIndex),
          (current) => {
            recordJobSkip(current, item, skipReason);
            current.cloudflareStrikes = skipReason === 'cloudflare'
              ? Number(current.cloudflareStrikes || 0) + 1
              : 0;
            current.resolveAttempts = 0;
            delete current.failureStreak;
            moveToNextNdcItem(current);
          }
        );
        if (!transition.applied) return null;
        job = transition.job;
        notifyNdcJob(job, 'NXT_NDC_PROGRESS', {
          itemName: item.name, fileId: item.fileId,
          itemState: 'skipped',
          error: skipReason
        });
        await waitMs(NXTK.queueItemGapMs(skipReason));
        continue;
      }

      if (BLOCKING_RESOLVE_CODES.has(resolved.code)) {
        // A challenge can also carry a server-wide cooldown. Keep the verification verdict, but
        // honour Retry-After across replacement runs instead of letting Start probe Nexus again.
        const retryUntil = resolved.code === 'cloudflare'
          && (resolved.status === 429 || NXTK.parseRetryAfterSeconds(resolved.retryAfter) !== null)
          ? Date.now() + retryAfterMilliseconds(resolved.retryAfter) : 0;
        if (retryUntil) await publishSharedRateLimit(retryUntil);
        const transition = await mutateNdcJobIf(
          job.id,
          idleOnItem(startIndex),
          (current) => {
            current.status = resolved.code === 'requires_login' ? 'requires_login' : 'error';
            current.lastError = resolved.code;
            current.waitingUntil = retryUntil;
            // The file a browser check stopped the run on: the page for the check is opened from it.
            current.checkPageUrl = resolved.code === 'cloudflare' ? NXTK.checkPageUrl(item.pageUrl) : '';
            recordJobFailure(current, { fileId: item.fileId, code: resolved.code });
            bumpNdcControl(current);
          }
        );
        if (!transition.applied) return null;
        job = transition.job;
        clearNdcJobAlarm(job.id);
        notifyNdcJob(job, 'NXT_NDC_DONE', {
          outcome: resolved.code,
          itemName: item.name,
          checkPageUrl: job.checkPageUrl || '',
          skipped: jobSkippedList(job)
        });
        dropNdcJobItems(job.id);
        await recordQueueItemFailure(job, item, resolved.code, '', resolved.status);
        return null;
      }
      const attempts = Number(job.resolveAttempts || 0) + 1;
      if (attempts < NDC_RESOLVE_MAX_ATTEMPTS) {
        const transition = await mutateNdcJobIf(
          job.id,
          idleOnItem(startIndex),
          (current) => { current.resolveAttempts = attempts; }
        );
        if (!transition.applied) return null;
        await waitMs(NXTK.retryDelayMs(attempts, NDC_RESOLVE_RETRY_DELAY_MS, NDC_RESOLVE_RETRY_MAX_MS));
        continue;
      }
      if (unreachable) return waitForNdcConnection(job, item, startIndex, resolved);
      const failureCode = resolved.code || 'request_failed';
      const transition = await mutateNdcJobIf(
        job.id,
        idleOnItem(startIndex),
        (current) => {
          recordJobFailure(current, { fileId: item.fileId, code: failureCode });
          current.resolveAttempts = 0;
          current.cloudflareStrikes = 0;
          moveToNextNdcItem(current);
          countNdcFailure(current, failureCode);
        }
      );
      if (!transition.applied) return null;
      job = transition.job;
      notifyNdcJob(job, 'NXT_NDC_PROGRESS', {
        itemName: item.name, fileId: item.fileId,
        itemState: 'failed',
        error: failureCode,
        errorStatus: resolved.status || 0
      });
      if (job.status === 'paused') announceSelfPause(job);
      await recordQueueItemFailure(job, item, failureCode,
        resolved.detail || (resolved.status ? `HTTP ${resolved.status}` : ''), resolved.status);
      if (job.status === 'paused') return null;
      await waitMs(NXTK.queueItemGapMs(failureCode));
      continue;
    }

    // Save the pending handoff before sending. A restarted worker cannot tell whether JDownloader
    // accepted the POST and stops for the user to check its list. A successful handoff advances this
    // job even during Pause, while the downloaded-file history is reserved for verified transfers.
    if (job.jd === true) {
      const pending = await mutateNdcJobIf(job.id, idleOnItem(startIndex), (current) => {
        current.jdHandoffIndex = startIndex;
      });
      if (!pending.applied) return null;
      job = pending.job;
      try {
        await sendToJDownloader({
          url: resolved.url,
          name: item.name,
          packageName: job.jdPackage || job.label || item.modName,
          autostart: job.jdAutostart !== false,
          opener: { tab: { id: job.tabId } }
        });
      } catch (cause) {
        // Without the permission nothing was sent, so the run stops for it and Start picks up the same file.
        const code = cause?.message === 'jdownloader_permission' ? 'jdownloader_permission' : 'jdownloader_unreachable';
        await stopUnconfirmedJDownloaderHandoff(job, item, cause?.cause?.message || cause?.message, code);
        return null;
      }
      const handed = await mutateNdcJobIf(
        job.id,
        hasJDownloaderHandoff(startIndex),
        (current) => {
          delete current.jdHandoffIndex;
          moveToNextNdcItem(current);
          delete current.failureStreak;
          current.rateLimitStrikes = 0;
          current.cloudflareStrikes = 0;
          current.waitingUntil = 0;
          current.resolveAttempts = 0;
          current.transferAttempts = 0;
        }
      );
      if (!handed.applied) return null;
      job = handed.job;
      notifyNdcJob(job, 'NXT_NDC_PROGRESS', {
        itemName: item.name, fileId: item.fileId,
        itemState: 'sent'
      });
      await waitMs(NXTK.queueItemGapMs('jdownloader'));
      continue;
    }

    // One file the browser refuses to start must not take the rest of the queue
    // down with it: record it and move on, the way a failed resolve does.
    // Recorded before the browser is asked, so a worker stopped before the claim below finds this file
    // again when it restarts (adoptStartedNdcDownload) instead of starting it a second time.
    const marked = await mutateNdcJobIf(job.id, idleOnItem(startIndex), (current) => {
      current.startingHost = downloadUrlHost(resolved.url);
      current.startingPath = downloadUrlPath(resolved.url);
      current.startingAt = Date.now();
      current.startingIndex = startIndex;
    });
    if (!marked.applied) return null;
    job = marked.job;
    let started;
    try {
      started = await startNdcDownload(job, item, resolved.url);
    } catch (cause) {
      const transition = await mutateNdcJobIf(
        job.id,
        idleOnItem(startIndex),
        (current) => {
          clearNdcStartMarker(current);
          recordJobFailure(current, { fileId: item.fileId, code: 'download_not_started' });
          current.rateLimitStrikes = 0;
          current.waitingUntil = 0;
          current.resolveAttempts = 0;
          moveToNextNdcItem(current);
          countNdcFailure(current, 'download_not_started');
        }
      );
      if (!transition.applied) return null;
      job = transition.job;
      notifyNdcJob(job, 'NXT_NDC_PROGRESS', {
        itemName: item.name, fileId: item.fileId,
        itemState: 'failed',
        error: 'download_not_started'
      });
      if (job.status === 'paused') announceSelfPause(job);
      await recordQueueItemFailure(job, item, 'download_not_started', cause?.message || cause);
      if (job.status === 'paused') return null;
      await waitMs(NXTK.queueItemGapMs('download_not_started'));
      continue;
    }

    const startedPath = downloadUrlPath(resolved.url);
    const session = await browserSession();
    const claim = await mutateNdcJobIf(
      jobId,
      idleOnItem(startIndex),
      (current) => {
        current.activeDownloadId = started.downloadId;
        current.activeDownloadPath = startedPath;
        current.activeFilename = started.filename;
        current.activeFolder = started.folder;
        current.activeHeldName = started.heldName;
        current.activeSession = session;
        delete current.leftBehind;
        clearNdcStartMarker(current);
        current.rateLimitStrikes = 0;
        current.cloudflareStrikes = 0;
        current.waitingUntil = 0;
        current.resolveAttempts = 0;
        delete current.interruptConfirmations;
      }
    );
    const afterStart = claim.job;
    if (!claim.applied || !afterStart) {
      ndcDownloadJobs.delete(started.downloadId);
      pendingTerminalDownloads.delete(started.downloadId);
      await setNdcRetirement(jobId, started.downloadId, startedPath);
      const retired = await finishNdcRetirement(jobId, started.downloadId);
      if (!retired) {
        recordBackgroundError(
          'collection replacement safety',
          new Error(`download ${started.downloadId} could not be retired`)
        );
      }
      return null;
    }
    notifyNdcJob(afterStart, 'NXT_NDC_PROGRESS', {
      itemName: item.name, fileId: item.fileId,
      itemState: 'started',
      itemSizeKb: item.sizeKb || 0
    });

    const early = pendingTerminalDownloads.get(started.downloadId);
    if (early) {
      pendingTerminalDownloads.delete(started.downloadId);
      return { downloadId: started.downloadId, state: early.state, error: early.error };
    }
    return null;
  }
}

async function failNdcJob(jobId, cause, context = 'background collection queue') {
  let lastError = 'collection queue failed';
  let failedDownloadId = null;
  try {
    lastError = NXTK.sanitizeDiagnosticText(cause?.message || cause, 300);
  } catch (_) { }
  let transition = { applied: false, job: null };
  try {
    transition = await mutateNdcJobIf(
      jobId,
      (current) => ndcJobIsActive(current),
      (current) => {
        failedDownloadId = current.activeDownloadId;
        current.status = 'error';
        current.lastError = lastError;
        current.activeDownloadId = null;
        if (Number.isInteger(failedDownloadId)) retireActiveDownload(current, failedDownloadId);
        delete current.interruptConfirmations;
        bumpNdcControl(current);
      }
    );
  } catch (_) { }
  if (transition.applied) {
    const job = transition.job;
    clearNdcJobAlarm(job.id);
    if (Number.isInteger(failedDownloadId)) {
      ndcDownloadJobs.delete(failedDownloadId);
      pendingTerminalDownloads.delete(failedDownloadId);
      await finishNdcRetirement(job.id, failedDownloadId);
    }
    try {
      notifyNdcJob(job, 'NXT_NDC_DONE', { outcome: 'error', error: job.lastError });
    } catch (_) { }
    dropNdcJobItems(job.id);
  }
  recordBackgroundError(context, cause);
}

function processNdcJob(jobId) {
  const running = ndcProcessingJobs.get(jobId);
  if (running) return running;

  const work = (async () => {
    let currentId = jobId;
    while (currentId) {
      let replay = null;
      try {
        replay = await advanceNdcJob(currentId);
      } catch (cause) {
        await failNdcJob(currentId, cause);
        break;
      }
      if (!replay) break;
      const nextId = await handleNdcDownloadTerminal(replay.downloadId, replay.state, replay.error);
      currentId = nextId === currentId ? currentId : null;
    }
  })();
  const task = work.finally(() => {
    if (ndcProcessingJobs.get(jobId) === task) ndcProcessingJobs.delete(jobId);
  });
  ndcProcessingJobs.set(jobId, task);
  return task;
}

const handledTerminalDownloads = new Set();
const terminalDownloadTasks = new Map();
const terminalNdcJobs = new Map();

function handleNdcDownloadTerminal(downloadId, state, error) {
  const previous = terminalDownloadTasks.get(downloadId) || Promise.resolve(null);
  const task = previous
    .catch(() => null)
    .then(() => handleNdcDownloadTerminalUnlocked(downloadId, state, error));
  terminalDownloadTasks.set(downloadId, task);
  return task.finally(() => {
    if (terminalDownloadTasks.get(downloadId) === task) terminalDownloadTasks.delete(downloadId);
  });
}

// Mod Organizer 2 reads these keys from a mod's meta.ini; its own files use the same names. Its games
// go by their own short names, which are not always Nexus's (newvegas is FalloutNV).
const MO2_GAME_NAMES = {
  skyrimspecialedition: 'SkyrimSE',
  skyrim: 'Skyrim',
  fallout4: 'Fallout4',
  newvegas: 'FalloutNV',
  fallout3: 'Fallout3',
  oblivion: 'Oblivion',
  morrowind: 'Morrowind',
  enderal: 'Enderal',
  enderalspecialedition: 'EnderalSE',
  starfield: 'Starfield'
};
// One line per key: a line break in a mod's name or version would start a key of its own.
const iniValue = (value) => String(value ?? '').replace(/[\r\n]+/g, ' ').trim();

function mo2MetaText({ domain, modId, fileId, modName, version }) {
  return [
    '[General]',
    `gameName=${iniValue(MO2_GAME_NAMES[domain] || domain)}`,
    `modid=${iniValue(modId)}`,
    `fileid=${iniValue(fileId)}`,
    `name=${iniValue(modName)}`,
    `modName=${iniValue(modName)}`,
    `version=${iniValue(version)}`,
    'newestVersion=',
    'repository=Nexus',
    'installed=false',
    'uninstalled=false',
    'paused=false',
    'removed=false',
    ''
  ].join('\n');
}

// A file the extension writes itself is handed to downloads.download by URL. Firefox refuses a data: URL
// there ("Access denied for URL data:…", E-0vikgau: no .meta was ever written in Firefox) and takes a
// blob: URL, which its background page can make. Chromium's service worker has no URL.createObjectURL and
// takes the data: URL. A blob: URL is let go once its download is over (releaseTextDownloadUrl), not
// before: Firefox reads it while it writes the file.
const heldTextDownloadUrls = new Map();

function textDownloadUrl(text) {
  // A text type makes the browser pick its own extension (.txt) over the name the file is given.
  const type = 'application/octet-stream';
  if (typeof Blob === 'function' && typeof URL.createObjectURL === 'function') {
    return URL.createObjectURL(new Blob([text], { type }));
  }
  return `data:${type},${encodeURIComponent(text)}`;
}

function releaseTextDownloadUrl(downloadId) {
  const url = heldTextDownloadUrls.get(downloadId);
  if (!url) return;
  heldTextDownloadUrls.delete(downloadId);
  try { URL.revokeObjectURL(url); } catch (_) { }
}

// Opt-in (WriteMo2Meta). Saved in the file's folder under the name the file has on disk, so a
// uniquified "(1)" copy gets a .meta of its own. folder: where the extension placed the file in the
// download location ('' for the location itself, downloadPlan); null where the browser placed it, as
// a .meta can only be written there.
async function writeMo2Meta(item, folder, archivePath) {
  if (!item.modId || typeof folder !== 'string' || !archivePath) return;
  const settings = await storageGetLocal(NXTK.SETTINGS_KEY, null);
  if (settings?.WriteMo2Meta !== true) return;
  const archiveName = archivePath.split(/[\\/]/).pop();
  const text = mo2MetaText({ domain: item.domain, modId: item.modId, fileId: item.fileId, modName: item.modName, version: item.version });
  const url = textDownloadUrl(text);
  const filename = `${folder ? `${folder}/` : ''}${archiveName}.meta`;
  // Named by the extension also while a placed file's name is pending (see pendingDownloadNames).
  expectDownloadName(url, { filename, conflictAction: 'overwrite' });
  await new Promise((resolve, reject) => {
    chrome.downloads.download({
      url,
      filename,
      conflictAction: 'overwrite',
      saveAs: false
    }, (id) => {
      const error = getRuntimeError();
      if (error || id === undefined) {
        forgetDownloadName(url);
        if (url.startsWith('blob:')) URL.revokeObjectURL(url);
        return reject(new Error(error || 'download_not_started'));
      }
      if (url.startsWith('blob:')) heldTextDownloadUrls.set(id, url);
      resolve(id);
    });
  });
}

// Where a job's current file is in the download location, for its .meta (writeMo2Meta). A job saved by
// an older worker has only the name the extension gave the file, '' where the browser placed it.
function activeMetaFolder(job) {
  if (job.activeFolder !== undefined) return job.activeFolder;
  return job.activeFilename ? downloadFolderOf(job.activeFilename) : null;
}

// E-1u4nb29: a mod saved from its page in the browser and installed with Mod Organizer 2 had no
// description, and MO2's Nexus link did not open its page: MO2 knew neither mod nor game. With
// WriteMo2Meta on it now gets the .meta a collection file gets, once it has finished. What it is for
// waits in session storage, which outlives a worker stopped during a long download.
const SINGLE_MO2_META_PREFIX = 'nxtk_mo2_meta:';
// A single download that stops half-way (a lost connection, a link that ran out) told nobody but the browser's
// own list. The page it was started from is remembered the same way, and told (singleDownloadEnded).
const SINGLE_DOWNLOAD_PREFIX = 'nxtk_single_download:';
const sessionStandIn = new Map();
// A small file can be complete before what is remembered of it is saved. From the moment the browser hands
// back the id until that is saved, its 'complete' (and 'interrupted') wait here.
const pendingSingleDownloads = new Map();

function sessionArea() {
  return chrome.storage?.session || null;
}

function sessionGet(key) {
  const area = sessionArea();
  if (!area) return Promise.resolve(sessionStandIn.get(key) ?? null);
  return new Promise((resolve) => {
    try {
      area.get(key, (result) => resolve(getRuntimeError() ? null : (result?.[key] ?? null)));
    } catch (_) {
      resolve(null);
    }
  });
}

function sessionSet(key, value) {
  const area = sessionArea();
  if (!area) {
    sessionStandIn.set(key, value);
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    try {
      area.set({ [key]: value }, () => resolve(void getRuntimeError()));
    } catch (_) {
      resolve();
    }
  });
}

function sessionRemove(key) {
  const area = sessionArea();
  if (!area) {
    sessionStandIn.delete(key);
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    try {
      area.remove(key, () => resolve(void getRuntimeError()));
    } catch (_) {
      resolve();
    }
  });
}

// Which run of the browser this is: session storage ends with the browser, and so does this number.
const BROWSER_SESSION_KEY = 'nxtk_browser_session';
let browserSessionTask = null;

function browserSession() {
  if (!sessionArea()) return Promise.resolve(0);
  browserSessionTask ||= (async () => {
    const known = await sessionGet(BROWSER_SESSION_KEY);
    if (known) return known;
    const started = Date.now();
    await sessionSet(BROWSER_SESSION_KEY, started);
    return started;
  })();
  return browserSessionTask;
}

// The game and mod a Nexus mod page is for, from its address (/<game>/mods/<id>); null for any other page.
function nexusModPageOf(value) {
  try {
    const url = new URL(String(value || ''));
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    if (url.protocol !== 'https:' || (host !== 'nexusmods.com' && host !== 'www.nexusmods.com')) return null;
    const match = /^\/([a-z0-9_-]{1,80})\/mods\/(\d{1,12})(?:\/|$)/i.exec(url.pathname);
    return match ? { domain: match[1].toLowerCase(), modId: match[2] } : null;
  } catch (_) {
    return null;
  }
}

// Game and mod come from the page that asked, not from the message; the name and version only label it.
// folder: where the file goes in the download location, null where the browser places it (downloadPlan).
async function rememberSingleMo2Meta(downloadId, payload, sender, folder) {
  const settings = await storageGetLocal(NXTK.SETTINGS_KEY, null);
  if (settings?.WriteMo2Meta !== true || typeof folder !== 'string') return;
  const page = nexusModPageOf(sender?.url || sender?.tab?.url);
  const fileId = String(payload?.fileId ?? '');
  if (!page || !/^\d{1,12}$/.test(fileId)) return;
  await sessionSet(`${SINGLE_MO2_META_PREFIX}${downloadId}`, {
    ...page,
    fileId,
    modName: String(payload?.modName || '').trim().slice(0, 300),
    version: String(payload?.version ?? '').trim().slice(0, 40),
    folder
  });
}

async function rememberSingleDownload(downloadId, payload, sender) {
  const tabId = Number(sender?.tab?.id);
  const fileId = String(payload?.fileId ?? '');
  if (!Number.isInteger(tabId) || tabId < 0 || !/^\d{1,12}$/.test(fileId)) return;
  // The file's own page, for a tab that shows something else when it stops.
  const modPage = NXTK.checkPageUrl(sender.url);
  await sessionSet(`${SINGLE_DOWNLOAD_PREFIX}${downloadId}`, { tabId, fileId, at: Date.now(), run: String(payload?.run || ''),
    pageUrl: /\/mods\/\d+$/.test(modPage) ? `${modPage}?tab=files&file_id=${fileId}` : '' });
}

const endingSingleDownloads = new Set();

async function singleDownloadEnded(downloadId, state, reason) {
  if (endingSingleDownloads.has(downloadId)) return;
  endingSingleDownloads.add(downloadId);
  try {
    await pendingSingleDownloads.get(downloadId);
    const key = `${SINGLE_DOWNLOAD_PREFIX}${downloadId}`;
    const entry = await sessionGet(key);
    if (!entry) return;
    let record = null;
    if (state === 'interrupted') {
      const settled = await settledInterruptedState(downloadId);
      // The browser goes on with some of them by itself, and says again how that ended.
      if (settled.state === 'in_progress' || settled.state === 'paused') return;
      if (settled.state === 'complete') state = 'complete';
      record = settled.record;
    }
    await sessionRemove(key);
    // The last line of its attempt in the debug log, which the page began (nnw.js).
    const say = (stage, text, level = 'info') => writeNdcLog([{ at: Date.now(), level, page: 'mod', run: entry.run, stage,
      ms: Date.now() - entry.at, dest: 'browser', text: `file ${entry.fileId} ${text}` }]).catch((cause) => recordBackgroundError('debug log', cause));
    if (state === 'complete') return void await say('done', 'downloaded');
    const why = String(record?.error || reason || 'interrupted');
    const code = NXTK.interruptErrorCode(why) || 'short_file';
    // Canceled by the person, or by a download manager that takes the file itself.
    if (code === 'canceled_in_browser') return void await say('skipped', `skipped (${code})`, 'warn');
    const got = `${Number(record?.bytesReceived) || 0}${Number(record?.totalBytes) > 0 ? ` of ${record.totalBytes}` : ''} bytes`;
    // Before the entry in the error log: an automatic report takes its lines the moment that is there.
    await say('failed', `failed: ${why}, ${got}`, 'error');
    await appendErrorLogEntry(NXTK.buildErrorEntry({
      code: 'download_stopped',
      causeCode: why,
      context: `Downloading file ${entry.fileId} from its page (${why})`,
      userMessage: 'A file started from its page did not finish downloading.',
      technicalMessage: `${why} | got ${got} | file ${entry.fileId}`
    }));
    const name = String(record?.filename || '').split(/[\\/]/).pop();
    chrome.tabs.sendMessage(entry.tabId, { type: 'NXT_DOWNLOAD_STOPPED', fileId: entry.fileId, code, name, pageUrl: entry.pageUrl }, () => void getRuntimeError());
  } finally {
    endingSingleDownloads.delete(downloadId);
  }
}

// Once per download: the entry is taken before the .meta is written.
async function writeSingleMo2Meta(downloadId) {
  await pendingSingleDownloads.get(downloadId);
  const key = `${SINGLE_MO2_META_PREFIX}${downloadId}`;
  const entry = await sessionGet(key);
  if (!entry) return;
  await sessionRemove(key);
  const record = await searchDownload(downloadId);
  // An entry an older worker saved has the name it gave the file instead of its folder.
  const folder = typeof entry.folder === 'string' ? entry.folder : (entry.relativeName ? downloadFolderOf(entry.relativeName) : null);
  await writeMo2Meta(entry, folder, record?.filename);
}

async function forgetSingleMo2Meta(downloadId) {
  await pendingSingleDownloads.get(downloadId);
  return sessionRemove(`${SINGLE_MO2_META_PREFIX}${downloadId}`);
}

async function handleNdcDownloadTerminalUnlocked(downloadId, state, error) {
  if (handledTerminalDownloads.has(downloadId)) return null;

  const job = await findNdcJobByDownloadId(downloadId);
  if (!job || job.activeDownloadId !== downloadId) {
    if (ndcDownloadJobs.has(downloadId)) rememberEarlyTerminal(downloadId, state, error);
    return null;
  }

  try {
    terminalNdcJobs.set(job.id, downloadId);
    return await applyNdcDownloadTerminal(job, downloadId, state, error);
  } catch (cause) {
    await failNdcJob(job.id, cause, 'collection download terminal');
    return null;
  } finally {
    if (terminalNdcJobs.get(job.id) === downloadId) terminalNdcJobs.delete(job.id);
  }
}

async function waitForNdcTerminalJob(jobId) {
  const downloadId = terminalNdcJobs.get(jobId);
  if (!Number.isInteger(downloadId)) return;
  const task = terminalDownloadTasks.get(downloadId);
  if (task) await task.catch(() => undefined);
}

async function waitForNdcCollectionWork(gameId, collectionId) {
  const jobs = await readNdcJobs();
  for (const job of Object.values(jobs)) {
    if (job.gameId !== gameId || job.collectionId !== collectionId) continue;
    const processing = ndcProcessingJobs.get(job.id);
    if (processing) await processing.catch(() => undefined);
    await waitForNdcTerminalJob(job.id);
  }
}

const MAX_TRACKED_FAILURES = 50;

function recordJobFailure(current, entry) {
  if (!Array.isArray(current.failed)) current.failed = [];
  current.failedTotal = Number(current.failedTotal || current.failed.length || 0) + 1;
  if (current.failed.length < MAX_TRACKED_FAILURES) current.failed.push(entry);
}

// What the UI needs to name a skipped file: its name, its page and why. Bounded like failures.
function recordJobSkip(current, item, reason) {
  if (!Array.isArray(current.skipped)) current.skipped = [];
  current.skippedTotal = Number(current.skippedTotal || current.skipped.length || 0) + 1;
  if (current.skipped.length < NXTK.MAX_TRACKED_SKIPS) {
    current.skipped.push({
      fileId: item.fileId,
      name: String(item.name || '').slice(0, 300),
      pageUrl: String(item.pageUrl || ''),
      reason
    });
  }
}

function jobSkipCount(job) {
  const total = Number(job?.skippedTotal);
  if (Number.isFinite(total) && total >= 0) return total;
  return Array.isArray(job?.skipped) ? job.skipped.length : 0;
}

function jobSkippedList(job) {
  return Array.isArray(job?.skipped) ? job.skipped.slice(0, NXTK.MAX_TRACKED_SKIPS) : [];
}

// The files a job is past (before its index), for a page that attaches to it after a reload: its run
// summary starts from these. A file not among its failures or skips was downloaded. QA on 2026-11-01:
// Pause at 10/53, reload, Resume, Stop at 35/53 ended with "25 downloaded", the first 10 missing.
async function ndcJobOutcomesSoFar(job) {
  const items = (await readNdcJobItems(job)).slice(0, Math.max(0, Number(job.index) || 0));
  const failures = Array.isArray(job.failed) ? job.failed.slice() : [];
  const skips = jobSkippedList(job).map((entry) => String(entry.fileId));
  const sent = [];
  const failed = [];
  for (const item of items) {
    const label = { name: String(item.name || ''), pageUrl: String(item.pageUrl || '') };
    const failure = failures.findIndex((entry) => String(entry.fileId) === String(item.fileId));
    if (failure >= 0) {
      failed.push({ ...label, code: String(failures[failure].code || 'unknown') });
      failures.splice(failure, 1);
      continue;
    }
    const skip = skips.indexOf(String(item.fileId));
    if (skip >= 0) {
      skips.splice(skip, 1);
      continue;
    }
    sent.push(label);
  }
  return { sent, failed };
}

function jobFailureCount(job) {
  const total = Number(job?.failedTotal);
  if (Number.isFinite(total) && total >= 0) return total;
  return Array.isArray(job?.failed) ? job.failed.length : 0;
}

function discardDownloadedFile(downloadId) {
  return new Promise((resolve) => {
    try {
      if (typeof chrome.downloads?.removeFile !== 'function') return resolve(false);
      chrome.downloads.removeFile(downloadId, () => resolve(!getRuntimeError()));
    } catch (_) {
      resolve(false);
    }
  });
}

// Resolves true once the browser confirms the action. Firefox may answer through the returned
// promise rather than the callback, so whichever arrives first decides.
function controlDownload(method, target) {
  return new Promise((resolve) => {
    try {
      if (typeof chrome.downloads?.[method] !== 'function') return resolve(false);
      let finished = false;
      const done = (ok) => {
        if (finished) return;
        finished = true;
        resolve(ok);
      };
      const pending = chrome.downloads[method](target, () => done(!getRuntimeError()));
      if (pending && typeof pending.then === 'function') pending.then(() => done(true), () => done(false));
    } catch (_) {
      resolve(false);
    }
  });
}

function cancelDownload(downloadId) {
  return controlDownload('cancel', downloadId);
}

function resumeDownload(downloadId) {
  return controlDownload('resume', downloadId);
}

function isResumableInterrupt(record) {
  return record?.state === 'interrupted' && record.canResume === true && record.paused !== true;
}

// Firefox's cancel discards an interrupted download's partial data. Chrome's only acts on a download
// in progress: an interrupted one is left resumable, and the callback reports success all the same,
// so the user could still resume it from the downloads page beside a retry. Erasing it is what Chrome
// honours there: the partial file is discarded and the record is gone, so nothing can resume it.
// True only once the record is confirmed gone.
async function eraseResumableDownload(downloadId, record) {
  if (!isResumableInterrupt(record) || !downloadWasStartedHere(record)) return false;
  if (!await controlDownload('erase', { id: downloadId })) return false;
  return downloadRecordIsGone(downloadId);
}

// Only ever a download this worker started: every id reaching here came out of our own
// chrome.downloads.download call, and where the browser attributes the record we re-check it.
// A record that names another extension is never touched.
function downloadWasStartedHere(record) {
  const owner = String(record?.byExtensionId || '');
  return !owner || owner === chrome.runtime?.id;
}

// What tells a job's own download apart: the path of the link it was started from. Firefox numbers
// downloads afresh in every browser session and gives the ones it reloads no byExtensionId, so after a
// restart the id a job saved can name somebody else's download, which was then counted as this file,
// or cancelled and deleted by Stop. A job saved by an older version has no path, and its id is trusted
// as before.
function downloadUrlPath(url) {
  let path = '';
  try {
    path = new URL(String(url || '')).pathname;
  } catch (_) {
    return '';
  }
  try {
    path = decodeURIComponent(path);
  } catch (_) { }
  return path.toLowerCase();
}

// Explicit browser ownership wins even when another extension downloaded the same Nexus file.
// Otherwise a different link identifies a reused id; a record with neither remains trusted as before.
function isSomeoneElsesDownload(record, expectedPath) {
  if (!downloadWasStartedHere(record)) return true;
  const recordPath = downloadUrlPath(record?.url);
  return !!expectedPath && !!recordPath && recordPath !== expectedPath;
}

// The file the extension is about to stop waiting on. removeFile only acts on a download that
// finished, so a transfer that produced nothing is left alone by the API itself; the record is
// read first so an unfinished one does not even reach it.
async function discardAbandonedDownload(downloadId, record = null) {
  if (!Number.isInteger(downloadId)) return false;
  const item = record || await searchDownload(downloadId);
  if (!item || item.state !== 'complete' || !downloadWasStartedHere(item)) return false;
  if (item.exists === false) return true;
  if (await discardDownloadedFile(downloadId)) return true;
  const refreshed = await searchDownload(downloadId);
  return refreshed?.state === 'complete'
    && refreshed.exists === false
    && downloadWasStartedHere(refreshed);
}

// True only when the browser answers that it has no such download: an unreadable list proves nothing.
async function downloadRecordIsGone(downloadId) {
  try {
    return !await searchDownload(downloadId, { strict: true });
  } catch (_) {
    return false;
  }
}

async function retireNdcDownload(downloadId, expectedPath = '') {
  if (!Number.isInteger(downloadId)) return true;
  // Nothing of this job's is left under that id: it is not cancelled, and its file is not touched.
  if (isSomeoneElsesDownload(await searchDownload(downloadId), expectedPath)) return true;
  const canceled = await cancelDownload(downloadId);
  let record = await searchDownload(downloadId);
  for (let attempt = 1;
    attempt < SETTLE_ATTEMPTS
      && record
      && (record.state === 'in_progress' || record.paused === true || record.canResume === true);
    attempt += 1) {
    await waitMs(SETTLE_DELAY_MS);
    record = await searchDownload(downloadId);
  }
  if (record?.state === 'complete') return discardAbandonedDownload(downloadId, record);
  // No record left means nothing that could still run or resume. Chrome's cancel succeeds for an id it
  // no longer knows; Firefox's fails, once the user has cleared the download from its list or a browser
  // restart has numbered the downloads afresh, so that retirement could never finish, and every later
  // start of the collection was refused with previous_download_not_retired.
  // Chrome's successful cancel can leave a resumable interruption behind. If this lookup failed,
  // only a readable empty result can prove there is nothing left to run or resume.
  if (!record) return downloadRecordIsGone(downloadId);
  // Chrome's cancel left it resumable (see eraseResumableDownload).
  if (isResumableInterrupt(record)) return eraseResumableDownload(downloadId, record);
  if (record.state === 'in_progress' || record.paused === true || record.canResume === true) return false;
  // The bug that motivated this fix reports an interrupted/non-resumable snapshot and then carries
  // on. Only a successful cancel is strong enough to permit a replacement download.
  return canceled;
}

// Inside a job mutation: the download being let go is retired along with the link path it came from.
function retireActiveDownload(current, downloadId) {
  current.retiringDownloadId = downloadId;
  if (current.activeDownloadPath) current.retiringDownloadPath = current.activeDownloadPath;
  else delete current.retiringDownloadPath;
}

async function setNdcRetirement(jobId, downloadId, downloadPath = '') {
  return mutateNdcJobIf(
    jobId,
    (current) => !!current,
    (current) => {
      current.retiringDownloadId = downloadId;
      if (downloadPath) current.retiringDownloadPath = downloadPath;
      else delete current.retiringDownloadPath;
    }
  );
}

async function clearNdcRetirement(jobId, downloadId) {
  return mutateNdcJobIf(
    jobId,
    (current) => current.retiringDownloadId === downloadId,
    (current) => {
      delete current.retiringDownloadId;
      delete current.retiringDownloadPath;
    }
  );
}

async function finishNdcRetirement(jobId, downloadId) {
  if (!Number.isInteger(downloadId)) return true;
  const job = await readNdcJob(jobId);
  const expectedPath = job?.retiringDownloadId === downloadId ? String(job.retiringDownloadPath || '') : '';
  if (!await retireNdcDownload(downloadId, expectedPath)) return false;
  await clearNdcRetirement(jobId, downloadId);
  return true;
}

// The download that still keeps a new run of the collection from starting, described by its state
// for the report (never its file or address), or '' once every earlier download is retired.
async function collectionRetirementBlocker(gameId, collectionId) {
  const jobs = await readNdcJobs();
  for (const job of Object.values(jobs)) {
    if (job.gameId !== gameId || job.collectionId !== collectionId) continue;
    const downloadId = job.retiringDownloadId;
    if (!Number.isInteger(downloadId)) continue;
    if (await finishNdcRetirement(job.id, downloadId)) continue;
    let record = null;
    try {
      record = await searchDownload(downloadId, { strict: true });
    } catch (_) {
      return 'download list unreadable';
    }
    if (!record) return 'no record';
    return [
      record.state || 'unknown state',
      record.error ? `error ${String(record.error).replace(/[^A-Z_]/g, '').slice(0, 40)}` : '',
      record.paused === true ? 'paused' : '',
      record.canResume === true ? 'resumable' : '',
      record.state === 'complete' && record.exists !== false ? 'file still there' : '',
      downloadWasStartedHere(record) ? '' : 'started elsewhere'
    ].filter(Boolean).join(', ');
  }
  return '';
}

// status: the HTTP status Nexus answered, when it did. A report took it only from the message text, so the
// diagnostics Worker could not tell a Nexus 500 (diagnostics #23) from a failure of the extension.
async function recordQueueItemFailure(job, item, code, detail = '', status = 0) {
  const rawCode = String(code || 'request_failed');
  const rootCode = rawCode.split(/[\s(]/, 1)[0] || 'request_failed';
  const fileId = String(item?.fileId ?? '?');
  const gameId = String(job?.gameId ?? '?');
  const runType = String(job?.type || 'selection');
  // Before the entry: an automatic report takes its log lines the moment the entry is there.
  const steps = takeNdcSteps(job);
  await writeNdcLog([...steps, ndcLogLine(job, 'failed', `file ${fileId} failed: ${[rawCode, detail].filter(Boolean).join(': ')}`,
    { level: 'error', ms: steps.length ? Date.now() - steps[0].at : undefined })]).catch((cause) => recordBackgroundError('collection log', cause));
  return appendErrorLogEntry(NXTK.buildErrorEntry({
    code: 'queue_item_failed',
    run: job.run,
    causeCode: rootCode,
    status: Number.isInteger(status) && status >= 100 && status <= 599 ? status : null,
    context: `Downloading queued file ${fileId} for game ${gameId} (${rootCode}, ${runType})`,
    userMessage: 'A file in the collection queue could not be downloaded.',
    technicalMessage: [rawCode, detail, `file ${fileId}`, `game ${gameId}`, runType]
      .filter(Boolean)
      .join(' | ')
  }));
}

function historyTypesFor(job, item) {
  if (job?.type) return [job.type];
  return ['all', item?.optional === true ? 'optional' : 'mandatory'];
}

async function retainUnconfirmedInterrupt(jobId, downloadId) {
  let shouldDefer = true;
  const transition = await mutateNdcJobIf(
    jobId,
    (current) => current.status === 'running' && current.activeDownloadId === downloadId,
    (current) => {
      const confirmations = Number(current.interruptConfirmations || 0) + 1;
      if (confirmations >= INTERRUPTED_CONFIRMATIONS_BEFORE_FAILURE) {
        delete current.interruptConfirmations;
        shouldDefer = false;
      } else {
        current.interruptConfirmations = confirmations;
      }
    }
  );
  if (transition.applied && shouldDefer) {
    scheduleNdcJobAlarm(jobId, Date.now() + INTERRUPTED_RECHECK_MS);
  }
  return !transition.applied || shouldDefer;
}

async function retainLiveDownload(jobId, downloadId, { recheck = false } = {}) {
  const transition = await mutateNdcJobIf(
    jobId,
    (current) => current.status === 'running' && current.activeDownloadId === downloadId,
    (current) => { delete current.interruptConfirmations; }
  );
  if (transition.applied && recheck) scheduleNdcJobAlarm(jobId, Date.now() + INTERRUPTED_RECHECK_MS);
  return transition.applied;
}

async function applyNdcDownloadTerminal(job, downloadId, state, error) {
  // Firefox after a restart: the id names somebody else's download now. That record is never
  // counted, resumed, cancelled or deleted, and this job's own download is treated as lost.
  const reused = isSomeoneElsesDownload(await searchDownload(downloadId), job.activeDownloadPath);
  if (reused) {
    state = 'interrupted';
    error = 'download-record-missing';
  }
  // Confirmed before it is believed, and before the id is marked handled: a download still running
  // is not terminal at all, and marking it handled here is what made the real 'complete' that
  // followed get dropped on the floor while a retry ran beside it.
  let confirmedState = state;
  let confirmedRecord = null;
  let retryAllowed = true;
  let resumeGaveUp = false;
  if (state === 'interrupted' && !reused) {
    let settled = await settledInterruptedState(downloadId);
    if (settled.state === 'in_progress') {
      await retainLiveDownload(job.id, downloadId);
      return null;
    }
    if (settled.state === 'paused') {
      await retainLiveDownload(job.id, downloadId, { recheck: true });
      return null;
    }
    if (settled.state === 'resumable') {
      await resumeDownload(downloadId);
      settled = await settledInterruptedState(downloadId);
      if (settled.state === 'complete') {
        error = null;
      } else if (settled.state === 'in_progress' || settled.state === 'paused') {
        await retainLiveDownload(job.id, downloadId, { recheck: settled.state === 'paused' });
        return null;
      } else if (settled.state === 'resumable') {
        if (await retainUnconfirmedInterrupt(job.id, downloadId)) return null;
        // Repeated resume attempts left the same resumable record behind. It is closed below before
        // any retry, so no second id can ever run beside this one; one that stays resumable fails.
        settled = { state: 'interrupted', record: settled.record };
        resumeGaveUp = true;
      }
    }
    confirmedState = settled.state;
    confirmedRecord = settled.record;
    if (confirmedState === 'complete') error = null;

    // Before retrying, explicitly close the old attempt. The cancel callback only runs once the
    // browser says that id is canceled, complete, interrupted or gone. If it completed in the
    // meantime, accept that exact attempt instead of launching a duplicate.
    if (confirmedState === 'interrupted') {
      let canceled = await cancelDownload(downloadId);
      let afterCancel = await searchDownload(downloadId);
      if (resumeGaveUp && isResumableInterrupt(afterCancel)) {
        // Chrome's cancel left it resumable (see eraseResumableDownload).
        if (await eraseResumableDownload(downloadId, afterCancel)) {
          canceled = true;
          afterCancel = null;
        } else {
          retryAllowed = false;
        }
      }
      if (afterCancel?.state === 'complete') {
        confirmedState = 'complete';
        confirmedRecord = afterCancel;
        error = null;
      } else if (afterCancel?.state === 'in_progress'
        || afterCancel?.paused === true
        || (afterCancel?.canResume === true && retryAllowed)) {
        await retainLiveDownload(job.id, downloadId, { recheck: afterCancel?.state !== 'in_progress' });
        return null;
      } else {
        confirmedRecord = afterCancel || confirmedRecord;
        // Firefox's cancel fails for a download that is no longer in its list. One that is gone from it
        // can neither run nor resume, so there is nothing left to cancel and a new attempt stands alone.
        if (!afterCancel && !canceled) canceled = await downloadRecordIsGone(downloadId);
        if (!canceled && retryAllowed) {
          if (await retainUnconfirmedInterrupt(job.id, downloadId)) return null;
          // Two separated observations make this a real failure, but an unsuccessful cancel
          // still does not authorize a second download. Move on instead of risking two copies.
          retryAllowed = false;
        }
        // Firefox's event for a download somebody cancels gives no reason, as the transfer has not stopped
        // yet. The record gives it a moment later, unless it has been removed from the list by then.
        if (!error) error = confirmedRecord ? confirmedRecord.error || null : 'USER_CANCELED';
      }
    }
  }

  if (confirmedState === 'complete') {
    const completeRecord = await settledDownloadRecord(downloadId);
    // The browser said the file is complete and has no record of it any more: another add-on, or the
    // person, cleared the list. Its size cannot be checked then, and the browser's word stands.
    const cleared = !completeRecord && await downloadRecordIsGone(downloadId);
    if (!cleared && completeRecord?.state !== 'complete') {
      await retainLiveDownload(job.id, downloadId, { recheck: true });
      return null;
    }
    confirmedRecord = completeRecord;
  }

  const latestJob = await readNdcJob(job.id);
  if (!latestJob || !ndcJobIsActive(latestJob) || latestJob.activeDownloadId !== downloadId) return null;
  job = latestJob;

  const items = await readNdcJobItems(job);
  if (ndcJobItemsAreMissing(job, items)) return abandonNdcJobWithoutItems(job);
  const item = items[job.index];
  if (!item) {
    await finishNdcJob(job);
    return null;
  }

  let effectiveState = confirmedState;
  let effectiveError = error;
  let landedIn = '';
  if (confirmedState === 'complete' && confirmedRecord) {
    const check = await verifyTransferSize(downloadId, item, confirmedRecord);
    landedIn = check.folder || '';
    if (check.suspicious) {
      effectiveState = 'interrupted';
      effectiveError = check.detail ? `${check.code} (${check.detail})` : check.code;
    }
  }

  const expectedTransferAttempts = Number(job.transferAttempts || 0);
  // How many fresh attempts a failure earns depends on why it failed: a dropped connection is worth
  // two more tries, a full disk or a browser block none.
  const interrupt = effectiveState === 'complete' ? null : NXTK.classifyDownloadInterrupt(effectiveError);
  // Nothing went wrong with a file the browser was closed on: it is started again however often that happens.
  // Firefox has forgotten its download, and Chromium canceled it on the way out and says the person did.
  const lostWithBrowser = ['download-record-missing', 'USER_CANCELED', 'USER_SHUTDOWN'].includes(effectiveError)
    && !!job.activeSession && job.activeSession !== await browserSession();
  let plannedOutcome = effectiveState === 'complete'
    ? 'complete'
    : (retryAllowed && (lostWithBrowser || expectedTransferAttempts < interrupt.retries) ? 'retrying' : 'failed');
  // Diagnostics #27: a download manager's add-on cancels each download the browser starts, removes it from
  // the list and fetches the file itself. Every file of a collection then ended as failed. Whoever canceled
  // it, the person or an add-on, the file did not fail: it is skipped with that reason.
  if (plannedOutcome === 'failed' && /\bUSER_CANCELED\b/.test(String(effectiveError || ''))) {
    plannedOutcome = 'skipped';
    effectiveError = CANCELED_IN_BROWSER;
  }
  if (plannedOutcome === 'failed' && interrupt && interrupt.kind !== 'unknown' && effectiveError
    && !String(effectiveError).includes(`[${interrupt.kind}]`)) {
    effectiveError = `${effectiveError} [${interrupt.kind}]`;
  }
  // A full disk, or a folder the browser cannot write to, fails every file after this one as well,
  // each after asking Nexus for a link. The run stops on this file instead, so starting it again once
  // there is room picks up here.
  const cannotSave = plannedOutcome === 'failed' && /\bFILE_(?:NO_SPACE|ACCESS_DENIED)\b/i.test(String(effectiveError || ''));

  // A rejected complete file must be gone before activeDownloadId is released; otherwise the
  // retry is forced into a uniquified "(1)" name. The terminalNdcJobs lock around this handler
  // keeps status/restart nudges behind the remaining post-commit history work.
  if (plannedOutcome !== 'complete' && !reused) {
    const discarded = await discardAbandonedDownload(downloadId, confirmedRecord);
    const latestArtifact = discarded ? null : await searchDownload(downloadId);
    const unsafeToReplace = !discarded && (
      (latestArtifact?.state === 'complete' && latestArtifact.exists !== false)
      || latestArtifact?.state === 'in_progress'
      || latestArtifact?.paused === true
      || latestArtifact?.canResume === true
    );
    if (unsafeToReplace) {
      retryAllowed = false;
      plannedOutcome = 'failed';
      effectiveError = `${effectiveError || 'interrupted'} cleanup_failed`;
    }
  }

  const expectedIndex = Number(job.index || 0);
  let outcome = '';
  let firstCanceled = false;
  const transition = await mutateNdcJobIf(
    job.id,
    (current) => ndcJobIsActive(current)
      && current.activeDownloadId === downloadId
      && Number(current.index || 0) === expectedIndex,
    (current) => {
      current.activeDownloadId = null;
      delete current.interruptConfirmations;
      outcome = plannedOutcome;
      if (plannedOutcome === 'complete') {
        current.completed = Number(current.completed || 0) + 1;
        current.transferAttempts = 0;
        delete current.failureStreak;
        moveToNextNdcItem(current);
        if (landedIn) current.landedIn = landedIn;
      } else if (plannedOutcome === 'retrying') {
        if (lostWithBrowser) current.leftBehind = current.activeHeldName || '';
        else current.transferAttempts = Number(current.transferAttempts || 0) + 1;
      } else if (plannedOutcome === 'skipped') {
        recordJobSkip(current, item, effectiveError);
        current.transferAttempts = 0;
        moveToNextNdcItem(current);
        firstCanceled = current.canceledInBrowser !== true;
        current.canceledInBrowser = true;
      } else if (cannotSave) {
        recordJobFailure(current, { fileId: item.fileId, code: effectiveError });
        current.transferAttempts = 0;
        current.status = 'error';
        current.lastError = 'save_failed';
        bumpNdcControl(current);
      } else {
        recordJobFailure(current, { fileId: item.fileId, code: effectiveError || 'interrupted' });
        current.transferAttempts = 0;
        moveToNextNdcItem(current);
        // A run the person has paused stays theirs to resume; its next failure counts from here.
        if (current.status === 'running') countNdcFailure(current, effectiveError || 'interrupted');
      }
    }
  );
  if (!transition.applied || !outcome) return null;
  job = transition.job;
  // A meta file is a convenience: if it cannot be written, the collection still carries on.
  if (outcome === 'complete') {
    await writeMo2Meta(item, activeMetaFolder(job), confirmedRecord?.filename).catch((cause) => recordBackgroundError('MO2 meta', cause));
  }
  if (cannotSave) {
    handledTerminalDownloads.add(downloadId);
    pendingTerminalDownloads.delete(downloadId);
    ndcDownloadJobs.delete(downloadId);
    clearNdcJobAlarm(job.id);
    notifyNdcJob(job, 'NXT_NDC_DONE', {
      outcome: 'error',
      error: 'save_failed',
      itemName: item.name,
      skipped: jobSkippedList(job)
    });
    dropNdcJobItems(job.id);
    await recordQueueItemFailure(job, item, 'save_failed', effectiveError);
    return null;
  }

  handledTerminalDownloads.add(downloadId);
  pendingTerminalDownloads.delete(downloadId);
  if (handledTerminalDownloads.size > 1000) {
    for (const id of handledTerminalDownloads) {
      handledTerminalDownloads.delete(id);
      if (handledTerminalDownloads.size <= 500) break;
    }
  }
  ndcDownloadJobs.delete(downloadId);

  if (outcome === 'complete') {
    for (const historyType of historyTypesFor(job, item)) {
      await keepNdcHistory(() => STORAGE_HANDLERS.NDC_HISTORY_ADD({
        gameId: job.gameId,
        collectionId: job.collectionId,
        type: historyType,
        fileId: item.historyId ?? item.fileId
      }));
    }
    await keepNdcHistory(() => STORAGE_HANDLERS.TOTAL_DOWNLOADS_INCREMENT());
    notifyNdcJob(job, 'NXT_NDC_PROGRESS', {
      itemName: item.name, fileId: item.fileId,
      itemState: 'complete',
      itemSizeKb: item.sizeKb || 0
    });
  } else {
    if (outcome === 'retrying') {
      notifyNdcJob(job, 'NXT_NDC_PROGRESS', {
        itemName: item.name, fileId: item.fileId,
        itemState: 'retrying',
        error: effectiveError || 'interrupted'
      });
      // Back off before asking Nexus for the file again, so a flaky connection is not hammered.
      await waitMs(NXTK.retryDelayMs(Number(job.transferAttempts || 1), NDC_TRANSFER_RETRY_BASE_MS, NDC_TRANSFER_RETRY_MAX_MS));
    } else if (outcome === 'skipped') {
      // One entry for the run, so a report says what became of its files without one for each of them.
      if (firstCanceled) await recordQueueItemFailure(job, item, effectiveError);
      notifyNdcJob(job, 'NXT_NDC_PROGRESS', { itemName: item.name, fileId: item.fileId, itemState: 'skipped', error: effectiveError });
      // A download canceled as soon as it starts takes no time: the next one keeps its distance.
      await waitMs(NXTK.queueItemGapMs(effectiveError));
    } else {
      await recordQueueItemFailure(job, item, effectiveError || 'interrupted');
      notifyNdcJob(job, 'NXT_NDC_PROGRESS', {
        itemName: item.name, fileId: item.fileId,
        itemState: 'failed',
        error: effectiveError || 'interrupted'
      });
      if (job.status === 'paused' && job.pausedFor) announceSelfPause(job);
    }
  }

  const afterEffects = await readNdcJob(job.id);
  return afterEffects?.status === 'running' ? job.id : null;
}

async function haltNdcJob(job, { notify = true, notifyTabIds = [] } = {}) {
  let activeDownloadId = null;
  const transition = await mutateNdcJobIf(
    job.id,
    (current) => ndcJobIsActive(current),
    (current) => {
      activeDownloadId = current.activeDownloadId;
      current.status = 'stopped';
      current.activeDownloadId = null;
      if (Number.isInteger(activeDownloadId)) retireActiveDownload(current, activeDownloadId);
      delete current.interruptConfirmations;
      bumpNdcControl(current);
    }
  );
  job = transition.job || job;
  clearNdcJobAlarm(job.id);
  if (Number.isInteger(activeDownloadId)) {
    ndcDownloadJobs.delete(activeDownloadId);
    pendingTerminalDownloads.delete(activeDownloadId);
    await finishNdcRetirement(job.id, activeDownloadId);
  }
  if (notify) notifyNdcJob(job, 'NXT_NDC_DONE', { outcome: 'stopped', skipped: jobSkippedList(job) }, notifyTabIds);
  dropNdcJobItems(job.id);
  return job;
}

async function stopNdcJobsForTab(tabId) {
  if (!Number.isInteger(tabId) || tabId < 0) return;
  const jobs = await readNdcJobs();
  for (const job of Object.values(jobs)) {
    if (!ndcJobIsActive(job) || await ndcOwnerTab(job) !== tabId) continue;
    await haltNdcJob(job);
  }
}

// Closing the browser closes its windows first, and Firefox still told the extension about each tab: the run was
// stopped, did not go on when the browser opened again, and left the empty file it was on. So a run whose whole
// window closes is stopped a moment later: a browser that is closing is gone by then.
const WINDOW_CLOSE_WAIT_MS = 10000;

if (chrome.tabs?.onRemoved) {
  chrome.tabs.onRemoved.addListener((tabId, removed) => {
    const stop = () => stopNdcJobsForTab(tabId).catch((cause) => recordBackgroundError('owner tab closed', cause));
    if (removed?.isWindowClosing) setTimeout(stop, WINDOW_CLOSE_WAIT_MS);
    else stop();
    releaseNdcClaimsOfTab(tabId).catch((cause) => recordBackgroundError('owner tab closed', cause));
  });
}

const NDC_CLAIM_KEY = 'nxtk_ndc_run_claims';
// The tab renews its claim every 15 s, but a browser lets the timers of a hidden tab run only once a minute
// (Chrome 88, after five minutes). At 45 s the claim of a run left in the background had lapsed for part of
// every minute, and a second tab could start the same collection.
const NDC_CLAIM_TTL_MS = 150000;

async function readNdcClaims(options) {
  return cleanNdcClaims(await storageGetLocal(NDC_CLAIM_KEY, null, options), await browserSession());
}

// The run in a closed tab is over, so another tab may start that collection right away.
function releaseNdcClaimsOfTab(tabId) {
  return enqueueStorageTask(NDC_CLAIM_KEY, async () => {
    const claims = Object.entries(await readNdcClaims({ strict: true }));
    const others = claims.filter(([, claim]) => claim.tabId !== tabId);
    if (others.length === claims.length) return;
    await storageSetLocal(NDC_CLAIM_KEY, Object.fromEntries(others));
    syncDownloadUi({ immediate: true });
  });
}

// Chrome's download bubble opens for every file, which on a long collection run is noise. With
// HideDownloadPopup on, it is switched off while any collection run is active (a page-driven run
// holds a claim; a background queue has a running job) and switched back on as soon as none is.
// Firefox has no downloads.setUiOptions, so this is a no-op there.
function downloadUiShouldBeEnabled({ setting, claims, jobs }) {
  if (!setting) return true;
  // A Vortex run hands nxm:// links to Vortex and downloads nothing in the browser, so it never hides
  // the bubble (that would only hide the user's own unrelated downloads).
  const claimed = Object.values(claims || {}).some((claim) => claim?.method !== 'vortex');
  const running = Object.values(jobs || {}).some((job) => job?.status === 'running');
  return !(claimed || running);
}

const DOWNLOAD_UI_ALARM = 'nxtk-download-ui';
// Our last applied preference, not the global visibility: other extensions may also hide the UI.
let downloadUiEnabled = null;
let downloadUiSync = Promise.resolve();
let downloadUiTimer = null;
// Called on every queue event and claim renewal; one storage pass per half second is plenty.
function syncDownloadUi({ immediate = false } = {}) {
  if (immediate) {
    clearTimeout(downloadUiTimer);
    downloadUiTimer = null;
    return runDownloadUiSync();
  }
  if (downloadUiTimer) return downloadUiSync;
  downloadUiTimer = setTimeout(() => {
    downloadUiTimer = null;
    runDownloadUiSync();
  }, 500);
  return downloadUiSync;
}
function runDownloadUiSync() {
  downloadUiSync = downloadUiSync.then(async () => {
    if (typeof chrome.downloads?.setUiOptions !== 'function') return;
    let enabled = true;
    try {
      const settings = { ...NXTK.DEFAULTS, ...(await storageGetLocal(NXTK.SETTINGS_KEY, null) || {}) };
      enabled = downloadUiShouldBeEnabled({
        setting: !!settings.HideDownloadPopup,
        claims: await readNdcClaims(),
        jobs: await readNdcJobs()
      });
    } catch (_) {
      enabled = true;
    }
    if (enabled === downloadUiEnabled) return;
    try {
      await chrome.downloads.setUiOptions({ enabled });
    } catch (cause) {
      // Chromium releases our restriction before checking whether another extension still hides
      // the UI. That specific enabling rejection means our work is done; it is not a task failure
      // and retrying cannot override the other extension. All other failures remain reportable.
      if (!enabled || String(cause?.message || cause || '') !== 'Another extension has disabled the download UI') {
        recordBackgroundError('download popup toggle', cause);
        return;
      }
    }
    downloadUiEnabled = enabled;
    // While it is off, re-check every minute so a run that ended without a release (a crashed
    // or closed tab, whose claim simply expires) still gives the popup back.
    try {
      if (!enabled) chrome.alarms?.create?.(DOWNLOAD_UI_ALARM, { delayInMinutes: 1 });
      else chrome.alarms?.clear?.(DOWNLOAD_UI_ALARM);
    } catch (_) {
    }
  }).catch(() => undefined);
  return downloadUiSync;
}

// session: which run of the browser this is. A claim from an earlier one is over: closing the browser ended its tab.
function cleanNdcClaims(stored, session = 0) {
  const claims = Object.create(null);
  const now = Date.now();
  if (!stored || typeof stored !== 'object') return claims;
  for (const [key, claim] of Object.entries(stored)) {
    if (typeof key !== 'string' || !key.includes('/') || FORBIDDEN_KEYS.has(key)) continue;
    const tabId = Number(claim?.tabId);
    const at = Number(claim?.at);
    if (!Number.isInteger(tabId) || tabId < 0 || !Number.isFinite(at)) continue;
    if (now - at > NDC_CLAIM_TTL_MS || (session && claim.session && claim.session !== session)) continue;
    claims[key] = { tabId, at, method: claim?.method === 'vortex' ? 'vortex' : 'browser', session: claim.session };
  }
  return claims;
}

async function resolveNdcJob(payload) {
  const jobId = String(payload?.jobId || '');
  if (jobId) {
    const job = await readNdcJob(jobId);
    if (job) return job;
  }
  const gameId = String(payload?.gameId || '');
  const collectionId = String(payload?.collectionId || '');
  if (!isSafeId(gameId) || !isSafeId(collectionId)) return null;
  return findActiveNdcJobForCollection(gameId, collectionId);
}

const pendingNdcStarts = new Map();
const pendingNdcStartsByScope = new Map();
const canceledNdcStarts = new Map();
const ndcStartQueues = new Map();
const NDC_START_INTENT_TTL_MS = 2 * 60 * 1000;

function cleanNdcStartIntents() {
  const cutoff = Date.now() - NDC_START_INTENT_TTL_MS;
  for (const [startId, entry] of canceledNdcStarts) {
    if (Number(entry?.at || 0) < cutoff) canceledNdcStarts.delete(startId);
  }
}

function ndcStartId(payload) {
  const value = String(payload?.startId || '');
  return isSafeId(value) ? value : '';
}

function registerNdcStart(payload, gameId, collectionId) {
  cleanNdcStartIntents();
  const startId = ndcStartId(payload);
  const canceled = startId ? canceledNdcStarts.get(startId) : null;
  const scope = `${gameId}/${collectionId}`;
  const token = {
    id: startId,
    scope,
    gameId,
    collectionId,
    canceled: !!canceled && canceled.gameId === gameId && canceled.collectionId === collectionId
  };
  if (startId) pendingNdcStarts.set(startId, token);
  const scoped = pendingNdcStartsByScope.get(scope) || new Set();
  scoped.add(token);
  pendingNdcStartsByScope.set(scope, scoped);
  return token;
}

function cancelNdcStart(payload) {
  cleanNdcStartIntents();
  const startId = ndcStartId(payload);
  const gameId = String(payload?.gameId || '');
  const collectionId = String(payload?.collectionId || '');
  if (startId) {
    const token = pendingNdcStarts.get(startId);
    if (token && token.gameId === gameId && token.collectionId === collectionId) token.canceled = true;
    canceledNdcStarts.set(startId, { gameId, collectionId, at: Date.now() });
    return true;
  }
  const scoped = pendingNdcStartsByScope.get(`${gameId}/${collectionId}`);
  if (!scoped?.size) return false;
  for (const token of scoped) token.canceled = true;
  return true;
}

function releaseNdcStart(token) {
  if (!token) return;
  if (token.id && pendingNdcStarts.get(token.id) === token) pendingNdcStarts.delete(token.id);
  if (token.id) canceledNdcStarts.delete(token.id);
  const scoped = pendingNdcStartsByScope.get(token.scope);
  if (scoped) {
    scoped.delete(token);
    if (!scoped.size) pendingNdcStartsByScope.delete(token.scope);
  }
}

async function acquireNdcStartLock(scope) {
  const previous = ndcStartQueues.get(scope) || Promise.resolve();
  let releaseHold;
  const hold = new Promise((resolve) => { releaseHold = resolve; });
  const tail = previous.catch(() => undefined).then(() => hold);
  ndcStartQueues.set(scope, tail);
  await previous.catch(() => undefined);
  return () => {
    releaseHold();
    tail.finally(() => {
      if (ndcStartQueues.get(scope) === tail) ndcStartQueues.delete(scope);
    });
  };
}

const NDC_QUEUE_HANDLERS = {
  async NDC_QUEUE_START(payload, sender) {
    const tabId = Number(sender?.tab?.id);
    if (!Number.isInteger(tabId) || tabId < 0) throw new Error('missing-tab');
    const rawItems = Array.isArray(payload?.items) ? payload.items : [];
    if (!rawItems.length || rawItems.length > MAX_NDC_JOB_ITEMS) throw new Error('invalid-job-size');
    const items = rawItems.map(sanitizeNdcJobItem);
    if (items.some((item) => !item)) throw new Error('invalid-job-item');
    const type = payload?.type === null || payload?.type === undefined ? null : payload.type;
    if (type !== null && !HISTORY_TYPES.has(type)) throw new Error('invalid-history-type');
    const gameId = String(payload?.gameId || '');
    const collectionId = String(payload?.collectionId || '');
    if (!isSafeId(gameId) || !isSafeId(collectionId)) throw new Error('invalid-collection-identifier');

    const startToken = registerNdcStart(payload, gameId, collectionId);
    const releaseStartLock = await acquireNdcStartLock(`${gameId}/${collectionId}`);
    try {
      if (startToken?.canceled) return { stopped: true };

    const scopeKey = ndcScopeKey(type, items);
    let existing = await findActiveNdcJobForCollection(gameId, collectionId);
    if (startToken?.canceled) return { stopped: true };
    const isReconnect = !!existing
      && !payload?.restart
      && existing.type === type
      && existing.scopeKey === scopeKey;
    if (isReconnect) {
      existing = await setNdcOwnerTab(existing, tabId);
      if (existing.status === 'running') {
        reconcileNdcJob(existing.id).catch((cause) => recordBackgroundError('resume adopted job', cause));
      }
      return {
        jobId: existing.id,
        total: ndcJobItemCount(existing),
        index: existing.index,
        completed: existing.completed,
        status: existing.status,
        pausedFor: pausedReasonOf(existing),
        ...(existing.jd === true ? { jdownloader: true } : {}),
        adopted: true
      };
    }

    if (existing) {
      // Replaced, not stopped by the reader, so no tab is told the collection stopped. The old
      // worker pass and its terminal work are waited out before the replacement may start.
      await haltNdcJob(existing, { notify: false });
      const oldProcessing = ndcProcessingJobs.get(existing.id);
      if (oldProcessing) await oldProcessing.catch(() => undefined);
      await waitForNdcTerminalJob(existing.id);
    }

    if (startToken?.canceled) return { stopped: true };
    await waitForNdcCollectionWork(gameId, collectionId);
    if (startToken?.canceled) return { stopped: true };
    const retirementBlocker = await collectionRetirementBlocker(gameId, collectionId);
    if (retirementBlocker) {
      throw new Error(`previous_download_not_retired (${retirementBlocker})`);
    }

    const jobSettings = await storageGetLocal(NXTK.SETTINGS_KEY, null);
    const jobId = makeNdcJobId();
    await writeNdcJobItems(jobId, items);
    if (startToken?.canceled) {
      dropNdcJobItems(jobId);
      return { stopped: true };
    }
    const job = {
      id: jobId,
      tabId,
      tabSession: await browserSession(),
      gameId,
      collectionId,
      type,
      scopeKey,
      startId: startToken.id || null,
      // The attempt its page started (NXTK.attemptId), so both sides' log lines and errors can be read together.
      run: NXTK.debugStepFields({ run: payload?.run }).run || NXTK.newAttemptId(),
      label: String(payload?.label || '').replace(/\s+/g, ' ').trim().slice(0, 120),
      // Fixed for this job, including retry, pause/resume, reattach and worker recovery.
      folder: payload?.collectionFolder
        ? collectionDownloadFolder(payload.collectionFolder, collectionId)
        : downloadSubfolder(payload?.folder),
      requestTimeout: NXTK.normalizeSetting('RequestTimeout', Number(payload?.requestTimeout) || NXTK.DEFAULTS.RequestTimeout),
      browserQueuePauseSeconds: NXTK.normalizeSetting('BrowserQueuePauseSeconds', jobSettings?.BrowserQueuePauseSeconds) ?? NXTK.DEFAULTS.BrowserQueuePauseSeconds,
      // Fixed for this job like the folder: links go to JDownloader instead of the browser.
      jd: jobSettings?.JDownloaderEnabled === true,
      // JDownloader package name: the collection's name and revision, as the collection folder is named.
      jdPackage: jdownloaderPackageName(payload?.collectionName, payload?.label, collectionId),
      jdAutostart: jobSettings?.JDownloaderAutostart !== false,
      // How many files the run was started for, those already here included, and whether they are only some of
      // the files of its type (NDC_HISTORY_COMPLETE).
      ...(Number.isInteger(payload?.runTotal) && payload.runTotal >= items.length ? { runTotal: payload.runTotal } : {}),
      ...(payload?.partial === true ? { partial: true } : {}),
      itemCount: items.length,
      index: 0,
      completed: 0,
      failed: [],
      skipped: [],
      status: 'running',
      activeDownloadId: null,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    await saveNdcJob(job);
    if (startToken?.canceled) {
      await haltNdcJob(job, { notifyTabIds: [tabId] });
      return { jobId: job.id, total: items.length, stopped: true };
    }
    writeNdcLog([ndcLogLine(job, 'run', `run started: ${items.length} files (${type || 'selection'})`)])
      .catch((cause) => recordBackgroundError('collection log', cause));
    // Asked before the first file, so a collection's files can keep Nexus's names (issue #62; Firefox only).
    if (!job.jd) offerCdnNameAccess(sender).catch(() => undefined);
    await processNdcJob(job.id);
    return { jobId: job.id, total: items.length, ...(job.jd === true ? { jdownloader: true } : {}) };
    } finally {
      releaseStartLock();
      releaseNdcStart(startToken);
    }
  },

  async NDC_QUEUE_STATUS(payload) {
    const job = await resolveNdcJob(payload);
    if (!job) return null;

    if (job.status === 'running') {
      reconcileNdcJob(job.id).catch((cause) => recordBackgroundError('status nudge', cause));
    }
    return {
      jobId: job.id,
      status: job.status,
      pausedFor: pausedReasonOf(job),
      index: job.index,
      total: ndcJobItemCount(job),
      completed: job.completed,
      ...(job.jd === true ? { jdownloader: true } : {}),
      failedCount: jobFailureCount(job),
      skippedCount: jobSkipCount(job),
      skipped: jobSkippedList(job),
      waitingUntil: Number(job.waitingUntil) || 0,
      pacingUntil: Number(job.pacingUntil) || 0,
      lastError: String(job.lastError || ''),
      checkPageUrl: job.status === 'error' && job.lastError === 'cloudflare' ? String(job.checkPageUrl || '') : ''
    };
  },

  async NDC_QUEUE_ATTACH(payload, sender) {
    const tabId = Number(sender?.tab?.id);
    if (!Number.isInteger(tabId) || tabId < 0) throw new Error('missing-tab');
    const gameId = String(payload?.gameId || '');
    const collectionId = String(payload?.collectionId || '');
    if (!isSafeId(gameId) || !isSafeId(collectionId)) throw new Error('invalid-collection-identifier');

    const found = await findActiveNdcJobForCollection(gameId, collectionId);
    if (!found) return null;

    const job = await claimNdcJobOwnership(found, tabId);

    if (job.status === 'running') {
      reconcileNdcJob(job.id).catch((cause) => recordBackgroundError('attach nudge', cause));
    }

    return {
      jobId: job.id,
      status: job.status,
      pausedFor: pausedReasonOf(job),
      index: job.index,
      total: ndcJobItemCount(job),
      completed: job.completed,
      ...(job.jd === true ? { jdownloader: true } : {}),
      failedCount: jobFailureCount(job),
      type: job.type,
      ...await ndcJobOutcomesSoFar(job)
    };
  },

  // Every run the worker is still holding. A modlist deck cannot be reattached after a reload,
  // so the popup is where such a run can still be seen and stopped.
  async NDC_QUEUE_LIST() {
    const jobs = await readNdcJobs();
    return Object.values(jobs)
      .filter(ndcJobIsActive)
      .sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0))
      .map((job) => ({
        jobId: job.id,
        label: String(job.label || job.collectionId || ''),
        status: job.status,
        pausedFor: pausedReasonOf(job),
        index: Math.max(0, Number(job.index) || 0),
        total: ndcJobItemCount(job),
        completed: Number(job.completed) || 0,
        failedCount: jobFailureCount(job),
        waitingUntil: Number(job.waitingUntil) || 0
      }));
  },

  async NDC_QUEUE_STOP(payload, sender) {
    const canceledPendingStart = cancelNdcStart(payload);
    const job = await resolveNdcJob(payload);
    if (!job) {
      if (canceledPendingStart) return { stopped: true, pending: true };
      throw new Error('job-not-found');
    }
    await haltNdcJob(job, { notifyTabIds: [Number(sender?.tab?.id)] });
    return { stopped: true };
  },

  async NDC_QUEUE_PAUSE(payload) {
    let job = await resolveNdcJob(payload);
    if (!job) throw new Error('job-not-found');
    const transition = await mutateNdcJobIf(
      job.id,
      (current) => current.status === 'running',
      (current) => {
        current.status = 'paused';
        bumpNdcControl(current);
      }
    );
    job = transition.job || job;
    notifyNdcJob(job, 'NXT_NDC_STATE');
    return { paused: job.status === 'paused' };
  },

  async NDC_QUEUE_RESUME(payload) {
    let job = await resolveNdcJob(payload);
    if (!job) throw new Error('job-not-found');
    const transition = await mutateNdcJobIf(
      job.id,
      (current) => current.status === 'paused',
      (current) => {
        current.status = 'running';
        if (current.pausedFor) clearNdcStreaks(current);
        bumpNdcControl(current);
      }
    );
    job = transition.job || job;
    notifyNdcJob(job, 'NXT_NDC_STATE');
    // A paused job can have finished or interrupted while the worker was asleep. Reconcile the
    // browser record first; processNdcJob alone intentionally refuses to touch an active id.
    if (job.status === 'running') await reconcileNdcJob(job.id);
    return { resumed: job.status === 'running' };
  },

  async NDC_RUN_CLAIM(payload, sender) {
    const tabId = Number(sender?.tab?.id);
    if (!Number.isInteger(tabId) || tabId < 0) throw new Error('missing-tab');
    const gameId = String(payload?.gameId || '');
    const collectionId = String(payload?.collectionId || '');
    if (!isSafeId(gameId) || !isSafeId(collectionId)) throw new Error('invalid-collection-identifier');

    const liveJob = await findActiveNdcJobForCollection(gameId, collectionId);
    if (liveJob && liveJob.tabId !== tabId) {
      return { granted: false, heldBy: liveJob.tabId, reason: 'background-job' };
    }

    const session = await browserSession();
    return enqueueStorageTask(NDC_CLAIM_KEY, async () => {
      const claims = await readNdcClaims({ strict: true });
      const key = `${gameId}/${collectionId}`;
      const held = claims[key];
      if (held && held.tabId !== tabId) return { granted: false, heldBy: held.tabId, reason: 'lease' };
      claims[key] = { tabId, at: Date.now(), method: payload?.method === 'vortex' ? 'vortex' : 'browser', session };
      await storageSetLocal(NDC_CLAIM_KEY, claims);
      syncDownloadUi();
      return { granted: true };
    });
  },

  async NDC_RUN_RELEASE(payload, sender) {
    const tabId = Number(sender?.tab?.id);
    const gameId = String(payload?.gameId || '');
    const collectionId = String(payload?.collectionId || '');
    if (!isSafeId(gameId) || !isSafeId(collectionId)) return { released: false };

    return enqueueStorageTask(NDC_CLAIM_KEY, async () => {
      const claims = await readNdcClaims({ strict: true });
      const key = `${gameId}/${collectionId}`;
      if (!claims[key] || claims[key].tabId !== tabId) return { released: false };
      delete claims[key];
      await storageSetLocal(NDC_CLAIM_KEY, claims);
      syncDownloadUi({ immediate: true });
      return { released: true };
    });
  }
};

if (chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes?.[NXTK.SETTINGS_KEY]) {
      syncDownloadUi();
      const { oldValue, newValue } = changes[NXTK.SETTINGS_KEY];
      if (!newValue?.AutoErrorReports || (oldValue?.AutoReportDiagnostics && !newValue?.AutoReportDiagnostics)) {
        autoReports.stop().catch(() => undefined);
        privateDiagnostics.stop().catch(() => undefined);
      }
      if (oldValue?.PrivateDiagnostics && !newValue?.PrivateDiagnostics) privateDiagnostics.stop().catch(() => undefined);
      if (!oldValue?.PrivateDiagnostics && newValue?.PrivateDiagnostics) autoReports.stop().catch(() => undefined);
    }
  });
}

if (chrome.alarms?.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    const name = String(alarm?.name || '');
    if (name === globalThis.NXTKAutoReports.ALARM) {
      autoReports.flush().catch(() => undefined);
      return;
    }
    if (name === globalThis.NXTKAutoReports.DIAGNOSTICS_ALARM) {
      privateDiagnostics.flush().catch(() => undefined);
      return;
    }
    if (name === DOWNLOAD_UI_ALARM) {
      downloadUiEnabled = null;
      syncDownloadUi();
      return;
    }
    if (name === 'nxtk-reconcile') {
      reconcileNdcJobs().catch((cause) => recordBackgroundError('collection queue reconcile', cause));
      // An expired claim (its tab crashed or closed) or a finished job puts the popup back.
      syncDownloadUi();
      cleanPendingTerminals();
      return;
    }
    if (!name.startsWith(NDC_ALARM_PREFIX)) return;
    reconcileNdcJob(name.slice(NDC_ALARM_PREFIX.length))
      .catch((cause) => recordBackgroundError('collection queue alarm', cause));
  });
}

if (chrome.downloads?.onChanged) {
  chrome.downloads.onChanged.addListener((delta) => {
    const downloadId = Number(delta?.id);
    const state = String(delta?.state?.current || '');
    if (!Number.isInteger(downloadId) || !['complete', 'interrupted'].includes(state)) return;

    releaseTextDownloadUrl(downloadId);
    (state === 'complete' ? writeSingleMo2Meta(downloadId) : forgetSingleMo2Meta(downloadId))
      .catch((cause) => recordBackgroundError('MO2 meta', cause));
    singleDownloadEnded(downloadId, state, delta?.error?.current)
      .catch((cause) => recordBackgroundError('single download', cause));
    handleNdcDownloadTerminal(downloadId, state, delta?.error?.current || null)
      .then((nextJobId) => (nextJobId ? processNdcJob(nextJobId) : undefined))
      .catch((cause) => recordBackgroundError('collection download terminal', cause));
  });
}

function searchDownload(downloadId, { strict = false } = {}) {
  return new Promise((resolve, reject) => {
    const failed = (cause) => strict ? reject(new Error(String(cause?.message || cause))) : resolve(null);
    try {
      chrome.downloads.search({ id: downloadId }, (results) => {
        const error = getRuntimeError();
        if (error) return failed(error);
        resolve(Array.isArray(results) && results.length ? results[0] : null);
      });
    } catch (cause) {
      failed(cause);
    }
  });
}

async function reconcileNdcJob(jobId) {
  if (terminalNdcJobs.has(jobId)) return;
  let job = await readNdcJob(jobId);
  if (!job || job.status !== 'running') return;

  if (Number.isInteger(job.retiringDownloadId)) {
    if (!await finishNdcRetirement(job.id, job.retiringDownloadId)) {
      scheduleNdcJobAlarm(job.id, Date.now() + INTERRUPTED_RECHECK_MS);
      return;
    }
    job = await readNdcJob(jobId);
    if (!job || job.status !== 'running') return;
  }

  if (Number.isInteger(job.activeDownloadId)) {
    const record = await searchDownload(job.activeDownloadId);
    // A record that is somebody else's download (Firefox renumbers downloads after a restart) means
    // this job's own download is gone, however that other one is doing.
    if (!record || isSomeoneElsesDownload(record, job.activeDownloadPath)
      || record.state === 'complete' || record.state === 'interrupted') {
      const nextJobId = await handleNdcDownloadTerminal(
        job.activeDownloadId,
        record?.state || 'interrupted',
        record?.error || (record ? null : 'download-record-missing')
      );
      if (nextJobId) await processNdcJob(nextJobId);
    }
    return;
  }

  const waitingUntil = Number(job.waitingUntil) || 0;
  if (waitingUntil > Date.now()) {
    scheduleNdcJobAlarm(job.id, waitingUntil);
    return;
  }
  await processNdcJob(job.id);
}

// One job that fails here must not cost the others their recovery: each is reconciled on its own, and
// the 5-minute alarm is set again whatever happened, because it is the recovery for every stuck job.
async function reconcileNdcJobs() {
  if (!hasDownloadsApi()) return;
  let runningCount = 0;
  try {
    const jobs = await readNdcJobs({ strict: true });
    for (const job of Object.values(jobs)) {
      try {
        if (job.status === 'running') {
          runningCount++;
          await reconcileNdcJob(job.id);
          continue;
        }
        // Keep the global reconciliation alarm alive even for a stopped job: Stop promised not
        // to leave an attempt that can later resume beside a future run.
        if (Number.isInteger(job.retiringDownloadId)
          && !await finishNdcRetirement(job.id, job.retiringDownloadId)) {
          runningCount++;
        }
      } catch (cause) {
        recordBackgroundError('collection queue reconcile', cause);
      }
    }
  } catch (cause) {
    // The jobs could not be read, so whether any is running is unknown: the alarm stays.
    runningCount++;
    recordBackgroundError('collection queue reconcile', cause);
  } finally {
    try {
      if (runningCount === 0 && chrome.alarms?.clear) {
        chrome.alarms.clear('nxtk-reconcile');
      } else if (runningCount > 0 && chrome.alarms?.create) {
        chrome.alarms.create('nxtk-reconcile', { delayInMinutes: 5 });
      }
    } catch (cause) {
      recordBackgroundError('collection queue reconcile alarm', cause);
    }
  }
}

async function migrateNdcJobItems() {
  const stored = await storageGetLocal(NDC_JOBS_KEY, null);
  if (!stored || typeof stored !== 'object') return;
  const legacy = Object.entries(stored).filter(([, job]) => Array.isArray(job?.items) && job.items.length);
  if (!legacy.length) return;

  for (const [jobId, job] of legacy) await writeNdcJobItems(jobId, job.items);

  await enqueueStorageTask(NDC_JOBS_KEY, async () => {
    const current = await storageGetLocal(NDC_JOBS_KEY, null, { strict: true });
    if (!current || typeof current !== 'object') return;
    const next = Object.create(null);
    for (const [jobId, job] of Object.entries(current)) {
      if (!job || typeof job !== 'object') continue;
      if (!Array.isArray(job.items)) {
        next[jobId] = job;
        continue;
      }
      const { items, ...cursor } = job;
      cursor.itemCount = items.length;
      next[jobId] = cursor;
    }
    await storageSetLocal(NDC_JOBS_KEY, next);
  });
}

// The Nexus API answers a page kept for its next visit (content/nexus-api.js). A collection's lasts ten
// minutes, but stayed in storage, up to a few megabytes of it, until a newer one pushed it out. Swept on
// browser startup and on install or update, with the store this pass reads anyway.
const API_CACHE_KEY = 'nxtk_api_cache';

function pruneExpiredApiCache(stored, now = Date.now()) {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return;
  const kept = {};
  let dropped = 0;
  for (const [key, entry] of Object.entries(stored)) {
    const until = typeof entry?.expires === 'number' ? entry.expires : key.startsWith('rev:') ? 0 : Infinity;
    if (until > now && typeof entry?.text === 'string') kept[key] = entry;
    else dropped += 1;
  }
  if (!dropped) return;
  try {
    if (Object.keys(kept).length) chrome.storage.local.set({ [API_CACHE_KEY]: kept }, () => void getRuntimeError());
    else chrome.storage.local.remove(API_CACHE_KEY, () => void getRuntimeError());
  } catch (_) { }
}

async function pruneOrphanedNdcItems() {
  const jobs = await readNdcJobs({ strict: true });
  const all = await new Promise((resolve) => {
    try {
      chrome.storage.local.get(null, (result) => resolve(getRuntimeError() ? null : result));
    } catch (_) {
      resolve(null);
    }
  });
  if (!all) return;
  pruneExpiredApiCache(all[API_CACHE_KEY]);
  const stale = Object.keys(all).filter((key) => (
    key.startsWith(NDC_ITEMS_KEY_PREFIX) && !jobs[key.slice(NDC_ITEMS_KEY_PREFIX.length)]
  ));
  if (!stale.length) return;
  for (const key of stale) ndcItemsCache.delete(key.slice(NDC_ITEMS_KEY_PREFIX.length));
  try {
    chrome.storage.local.remove(stale, () => void getRuntimeError());
  } catch (_) { }
}



// Every worker start migrates and reconciles once. Sweeping item lists whose job is gone reads
// the whole store, so it waits for that pass and only runs on browser startup and on install.
const ndcBoot = migrateNdcJobItems()
  .then(() => reconcileNdcJobs())
  .catch((cause) => recordBackgroundError('reconcile collection jobs', cause));

function pruneAfterBoot(context) {
  ndcBoot
    .then(() => pruneOrphanedNdcItems())
    .catch((cause) => recordBackgroundError(context, cause));
}

autoReports.flush().catch(() => undefined);
privateDiagnostics.flush().catch(() => undefined);
if (typeof globalThis.addEventListener === 'function') {
  globalThis.addEventListener('unhandledrejection', (event) => recordBackgroundError('Unhandled background promise', event.reason));
  globalThis.addEventListener('error', (event) => recordBackgroundError('Uncaught background exception', event.error || event.message));
}

if (chrome.runtime?.onStartup) {
  chrome.runtime.onStartup.addListener(() => { pruneAfterBoot('prune on startup'); syncDownloadUi({ immediate: true }); });
}

const TRUSTED_SENDER_URL = /^https:\/\/(?:[\w-]+\.)*nexusmods\.com\//i;

// Answers, not faults: pausing or stopping when no queue is running is a normal
// thing for a reader to do and must not fill the error log.
// Answers the caller handles itself, not faults: nothing to act on, or a limit the user has reached.
const EXPECTED_HANDLER_OUTCOMES = new Set(['job-not-found', 'history-too-large', 'previous_download_not_retired', 'jdownloader_unreachable', 'jdownloader_permission']);

function isTrustedSender(sender) {
  if (!sender || sender.id !== chrome.runtime.id) return false;
  // A content script always reports the page it runs in. A sender without a URL is accepted only when
  // it is not attached to a tab (the extension's own worker or popup on browsers that omit the URL).
  if (!sender.url) return !sender.tab;
  if (sender.url.startsWith(chrome.runtime.getURL(''))) return true;
  return TRUSTED_SENDER_URL.test(sender.url);
}

// The parts of the page script only some pages use. A Nexus Mods page asks for one the first time it needs
// it (loadBundle in content/ui.js) and gets exactly these packaged files added to the frame that asked —
// never a file the page names itself, and never a page outside nexusmods.com.
const CONTENT_BUNDLES = {
  report: ['lib/report.js'],
  settings: ['content/ui-settings.js'],
  collection: ['content/ndc.js', 'content/ui-collection.js'],
  wabbajack: ['content/zip-reader.js', 'content/wabbajack-importer.js', 'content/ui-wabbajack.js']
};

async function injectContentBundle(name, sender) {
  const files = Object.prototype.hasOwnProperty.call(CONTENT_BUNDLES, name) ? CONTENT_BUNDLES[name] : null;
  if (!files) throw new Error('unknown-bundle');
  if (typeof sender?.tab?.id !== 'number' || !TRUSTED_SENDER_URL.test(String(sender.url || ''))) {
    throw new Error('bundle-needs-a-nexus-page');
  }
  // Addressing the document keeps a tab that navigated meanwhile from receiving files meant for the page it
  // left. Where the browser does not say which document asked, the frame is addressed instead.
  const target = sender.documentId
    ? { tabId: sender.tab.id, documentIds: [sender.documentId] }
    : { tabId: sender.tab.id, frameIds: [Number.isInteger(sender.frameId) ? sender.frameId : 0] };
  // 4.0.2 reports: "Could not load file". Asked once more a moment later, for files being replaced by an
  // update; files that stay unreadable are an install problem the page explains (extension_damaged).
  for (let attempt = 1; ; attempt += 1) {
    try {
      await chrome.scripting.executeScript({ target, files });
      return;
    } catch (cause) {
      if (attempt >= 2 || !BUNDLE_FILE_UNREADABLE.test(String(cause?.message || cause))) throw cause;
      await new Promise((resolve) => setTimeout(resolve, BUNDLE_RETRY_DELAY_MS));
    }
  }
}

const BUNDLE_FILE_UNREADABLE = /could not load file/i;
const BUNDLE_RETRY_DELAY_MS = 1500;

// The page that asked for the bundle was left or reloaded before it arrived. Nobody is waiting for
// it, so this is not a fault worth a line in the bug report.
const BUNDLE_TARGET_GONE = /frame with id \d+ was removed|no (?:frame|document) with id|no tab with id|tab was closed/i;

// Reject untrusted senders before any privileged action.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!isTrustedSender(sender)) return false;

  if (msg?.type === 'LOAD_BUNDLE') {
    injectContentBundle(msg.bundle, sender)
      .then(() => sendResponse({ ok: true }))
      .catch((cause) => {
        const error = String(cause?.message || cause || 'bundle-load-failed');
        // An unreadable packaged file is told to the person on the page that asked (extension_damaged);
        // a background fault for it as well reported the same install problem twice an hour.
        if (!BUNDLE_TARGET_GONE.test(error) && !BUNDLE_FILE_UNREADABLE.test(error)) recordBackgroundError('LOAD_BUNDLE', error);
        sendResponse({ ok: false, error });
      });
    return true;
  }

  if (msg?.type === 'OPEN_REPORT_ISSUE') {
    const url = typeof msg.url === 'string' && msg.url.startsWith(NXTK.ISSUE_NEW_URL)
      ? msg.url
      : NXTK.REPORT_ISSUE_URL;
    createBrowserTab({ url })
      .then((tab) => sendResponse({ ok: true, tabId: tab?.id || null }))
      .catch((error) => {
        recordBackgroundError('OPEN_REPORT_ISSUE', error.message);
        sendResponse({ ok: false, error: error.message });
      });
    return true;
  }

  // The report page: preview, send, copy or open as a GitHub issue. Opened from the popup and from
  // error dialogs on Nexus pages (content scripts cannot open extension pages themselves).
  if (msg?.type === 'OPEN_REPORT_PAGE') {
    const error = msg.error && typeof msg.error === 'object'
      ? NXTK.buildErrorEntry({ ...msg.error, url: sender.tab ? sender.url : msg.error.url }) : null;
    const hash = error ? `#${encodeURIComponent(JSON.stringify(error))}` : '';
    openTabBeside(chrome.runtime.getURL('report-page/report.html') + hash, sender)
      .then((tab) => sendResponse({ ok: !!tab }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  // Whether the window of the page that asks has the focus. A page cannot see that itself, and it is what tells the
  // browser's own question about a nxm:// link from Vortex coming to the front (NXTK.createNxmPromptGate).
  if (msg?.type === 'WINDOW_FOCUSED') {
    const windowId = sender.tab?.windowId;
    if (typeof windowId !== 'number' || !chrome.windows?.get) {
      sendResponse({ ok: false, focused: null });
      return false;
    }
    chrome.windows.get(windowId, (win) => {
      const gone = getRuntimeError();
      sendResponse({ ok: !gone, focused: gone ? null : win?.focused === true });
    });
    return true;
  }

  if (msg?.type === 'CLOSE_TAB') {
    if (!sender.tab?.id) {
      sendResponse({ ok: false, error: 'No tab is available to close.' });
      return false;
    }
    chrome.tabs.remove(sender.tab.id, () => void getRuntimeError());
    sendResponse({ ok: true });
    return false;
  }

  const storageHandler = STORAGE_HANDLERS[msg?.type]
    || DOWNLOAD_HANDLERS[msg?.type]
    || NDC_QUEUE_HANDLERS[msg?.type];
  if (storageHandler) {
    storageHandler(msg.payload, sender)
      .then((value) => sendResponse({ ok: true, value, error: null }))
      .catch((cause) => {
        const message = String(cause?.message || cause || 'storage-mutation-failed');
        // A pending retirement is an intentional safety refusal; its optional state detail is
        // returned to the caller without turning the refusal into a critical extension crash.
        if (!EXPECTED_HANDLER_OUTCOMES.has(message.split(' (', 1)[0])) recordBackgroundError(msg.type, message);
        sendResponse({ ok: false, value: null, error: message });
      });
    return true;
  }

  return false;
});

chrome.runtime.onInstalled.addListener((details) => {
  // An update or reload mid-run restarts the worker with no memory of the download-popup state.
  syncDownloadUi({ immediate: true });
  if (details?.reason === 'update') {
    armAutoReportPrompt().catch(() => undefined);
    cleanStoredLogs().catch((cause) => recordBackgroundError('clean stored logs', cause));
  }
  if (details?.reason === 'install') {
    createBrowserTab({ url: chrome.runtime.getURL('onboarding/welcome.html') })
      .catch((error) => recordBackgroundError('onInstalled welcome', error.message));
  }

  try {
    chrome.storage.local.remove(RETIRED_STORAGE_KEYS, () => void getRuntimeError());
  } catch (_) { }
  pruneAfterBoot('prune on install');

  chrome.storage.local.get(NXTK.SETTINGS_KEY, (result) => {
    const readError = getRuntimeError();
    if (readError) {
      recordBackgroundError('onInstalled read', readError);
      return;
    }

    const stored = result?.[NXTK.SETTINGS_KEY];
    let next;
    if (stored) {
      const hasLegacyKeys = LEGACY_SETTINGS_KEYS.some((key) => key in stored);
      // onInstalled also fires for every update and every browser update. Past the migration,
      // 1.5 MB/s is a speed somebody chose, and it used to be reset each of those times.
      const hasStaleSpeed = details?.reason === 'update'
        && isVersionBefore(details.previousVersion, LEGACY_SPEED_LAST_VERSION)
        && Number(stored.NDC_downloadSpeed) === LEGACY_SPEED_DEFAULT;
      if (!hasLegacyKeys && !hasStaleSpeed) return;
      next = { ...stored };
      LEGACY_SETTINGS_KEYS.forEach((key) => delete next[key]);
      if (hasStaleSpeed) next.NDC_downloadSpeed = NXTK.DEFAULTS.NDC_downloadSpeed;
    } else {
      next = { ...NXTK.DEFAULTS };
    }

    chrome.storage.local.set({ [NXTK.SETTINGS_KEY]: next }, () => {
      const writeError = getRuntimeError();
      if (writeError) recordBackgroundError('onInstalled write', writeError);
    });
  });
});
