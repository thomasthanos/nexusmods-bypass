window.NexusExt = window.NexusExt || {};

(function () {
  'use strict';

  const SETTINGS_KEY = NXTK.SETTINGS_KEY;
  const NDC_HISTORY_KEY = 'nxtk_ndc_history';
  const NDC_RATE_LIMIT_KEY = 'nxtk_ndc_rate_limit';
  const DEFAULTS = NXTK.DEFAULTS;

  const cache = Object.create(null);

  function isContextValid() {
    try {
      return !!(chrome && chrome.runtime && chrome.runtime.id);
    } catch (_) {
      return false;
    }
  }

  function storageGet(key, fallback) {
    return new Promise((resolve) => {
      if (!isContextValid()) {
        resolve(key in cache ? cache[key] : fallback);
        return;
      }
      try {
        chrome.storage.local.get(key, (result) => {
          if (chrome.runtime.lastError) {
            resolve(key in cache ? cache[key] : fallback);
            return;
          }
          const value = result ? result[key] : undefined;
          if (value !== undefined) cache[key] = value;
          resolve(value !== undefined ? value : fallback);
        });
      } catch (_) {
        resolve(key in cache ? cache[key] : fallback);
      }
    });
  }

  function storageSet(key, value) {
    cache[key] = value;
    return new Promise((resolve) => {
      if (!isContextValid()) {
        resolve(false);
        return;
      }
      try {
        chrome.storage.local.set({ [key]: value }, () => {
          if (chrome.runtime.lastError) {
            resolve(false);
            return;
          }
          resolve(true);
        });
      } catch (_) {
        resolve(false);
      }
    });
  }

  async function getSettings() {
    const stored = await storageGet(SETTINGS_KEY, null);
    return { ...DEFAULTS, ...(stored || {}) };
  }

  async function saveSettings(settings) {
    return storageSet(SETTINGS_KEY, settings);
  }

  async function resetSettings() {
    const reply = await mutateWithRetry('SETTINGS_RESET', {});
    if (reply.ok && reply.value) {
      cache[SETTINGS_KEY] = reply.value;
      return true;
    }
    if (!reply.transport) return false;
    return saveSettings({ ...DEFAULTS });
  }

  // Several settings in one write: a preset saved one setting at a time could be read, or left if the
  // tab closed, half applied.
  async function patchSettings(patch) {
    const reply = await mutateWithRetry('SETTINGS_PATCH', { patch });
    if (reply.ok && reply.value) {
      cache[SETTINGS_KEY] = reply.value;
      return true;
    }
    if (!reply.transport) return false;
    const normalized = {};
    for (const [key, value] of Object.entries(patch || {})) {
      normalized[key] = NXTK.normalizeSetting(key, value);
      if (normalized[key] === undefined) return false;
    }
    const current = await getSettings();
    return saveSettings({ ...current, ...normalized });
  }

  async function patchSetting(key, value) {
    return patchSettings({ [key]: value });
  }

  async function getHistory() {
    return storageGet(NDC_HISTORY_KEY, {});
  }

  async function saveHistory(history) {
    return storageSet(NDC_HISTORY_KEY, history);
  }

  const MUTATION_RETRY_DELAYS = [150, 400, 1000];

  function sendMutation(type, payload) {
    return new Promise((resolve) => {
      if (!isContextValid()) return resolve({ ok: false, error: 'context-invalid' });
      try {
        chrome.runtime.sendMessage({ type, payload }, (reply) => {
          if (chrome.runtime.lastError) {
            return resolve({ ok: false, error: chrome.runtime.lastError.message });
          }
          resolve(reply || { ok: false, error: 'empty-reply' });
        });
      } catch (cause) {
        resolve({ ok: false, error: String(cause?.message || cause) });
      }
    });
  }

  const TRANSPORT_ERROR = /could not establish|receiving end|message port closed|context invalidated|context-invalid|empty-reply/i;

  // Retry transport failures only; logical failures must surface immediately. Only a reply marked
  // `transport` never reached the worker, so only then may a caller fall back to a local write —
  // after a rejection that write would bypass the worker's validation and its write queue.
  async function mutateWithRetry(type, payload) {
    for (let attempt = 0; attempt <= MUTATION_RETRY_DELAYS.length; attempt += 1) {
      const reply = await sendMutation(type, payload);
      if (reply.ok) return reply;
      if (reply.error && !TRANSPORT_ERROR.test(reply.error)) return reply;
      const delay = MUTATION_RETRY_DELAYS[attempt];
      if (delay === undefined) return { ...reply, transport: true };
      await new Promise((r) => setTimeout(r, delay));
    }
    return { ok: false, error: 'retries-exhausted', transport: true };
  }

  async function sendDownloadCommand(type, payload) {
    return sendMutation(type, payload);
  }

  const MAX_LOCAL_HISTORY_IDS = 10000;
  // Serialize fallback history writes to prevent lost updates.
  let localHistoryChain = Promise.resolve();

  function localHistoryMutate(gameId, collectionId, mutate) {
    const run = async () => {
      const history = await getHistory();
      history[gameId] = history[gameId] || {};
      history[gameId][collectionId] = history[gameId][collectionId] || {};
      const collection = history[gameId][collectionId];
      mutate(collection);
      for (const type of ['all', 'mandatory', 'optional']) {
        if (Array.isArray(collection[type]) && collection[type].length > MAX_LOCAL_HISTORY_IDS) {
          collection[type] = collection[type].slice(-MAX_LOCAL_HISTORY_IDS);
        }
      }
      await saveHistory(history);
      return history;
    };
    const next = localHistoryChain.then(run, run);
    localHistoryChain = next.then(() => undefined, () => undefined);
    return next;
  }

  function applyHistoryBranch(value) {
    const { gameId, collectionId, collection } = value || {};
    const cached = cache[NDC_HISTORY_KEY];
    const root = cached && typeof cached === 'object' ? cached : {};
    if (gameId && collectionId) {
      if (!root[gameId] || typeof root[gameId] !== 'object') root[gameId] = {};
      root[gameId][collectionId] = collection || {};
    }
    cache[NDC_HISTORY_KEY] = root;
    return root;
  }

  async function addHistoryEntry({ gameId, collectionId, type, fileId }) {
    const reply = await mutateWithRetry('NDC_HISTORY_ADD', { gameId, collectionId, type, fileId });
    if (reply.ok) return applyHistoryBranch(reply.value);
    if (!reply.transport) return getHistory();
    return localHistoryMutate(gameId, collectionId, (collection) => {
      const list = Array.isArray(collection[type]) ? collection[type] : [];
      collection[type] = [...new Set([...list, fileId])];
    });
  }

  async function clearHistoryType({ gameId, collectionId, type }) {
    const reply = await mutateWithRetry('NDC_HISTORY_CLEAR_TYPE', { gameId, collectionId, type });
    if (reply.ok) return applyHistoryBranch(reply.value);
    if (!reply.transport) return getHistory();
    return localHistoryMutate(gameId, collectionId, (collection) => {
      collection[type] = [];
    });
  }

  // A run got every one of its `count` files: its lists are emptied, and the run is remembered as the last
  // complete one (NXTK.lastCompleteRun).
  async function completeHistoryType({ gameId, collectionId, type, method, count }) {
    const reply = await mutateWithRetry('NDC_HISTORY_COMPLETE', { gameId, collectionId, type, method, count });
    if (reply.ok) return applyHistoryBranch(reply.value);
    if (!reply.transport) return getHistory();
    return localHistoryMutate(gameId, collectionId, (collection) => {
      collection[type] = [];
      if (method === 'vortex') collection[NXTK.vortexSentType(type)] = [];
      collection.lastComplete = NXTK.lastCompleteRun({ lastComplete: { at: Date.now(), type, method, count } }) || collection.lastComplete;
    });
  }

  // Forgets everything about one collection. { history, cleared }: `cleared` is what it was, to be given to
  // mergeCollectionHistory as its lists when the person takes it back; null when nothing was cleared.
  async function clearCollectionHistory({ gameId, collectionId }) {
    const reply = await mutateWithRetry('NDC_HISTORY_CLEAR_COLLECTION', { gameId, collectionId });
    if (reply.ok) return { history: applyHistoryBranch(reply.value), cleared: reply.value?.cleared || null };
    if (!reply.transport) return { history: await getHistory(), cleared: null };
    let cleared = null;
    const history = await localHistoryMutate(gameId, collectionId, (collection) => {
      cleared = { ...collection };
      for (const key of Object.keys(collection)) delete collection[key];
    });
    return { history, cleared };
  }

  // Adds imported ids to a collection's history, or puts a cleared one back. The worker merges them with what
  // is stored at that moment, so an id a running queue adds meanwhile is kept.
  async function mergeCollectionHistory({ gameId, collectionId, lists }) {
    const reply = await mutateWithRetry('NDC_HISTORY_MERGE', { gameId, collectionId, lists });
    if (reply.ok) return applyHistoryBranch(reply.value);
    if (!reply.transport) return getHistory();
    return localHistoryMutate(gameId, collectionId, (collection) => {
      const types = ['all', 'mandatory', 'optional'];
      for (const key of [...types, ...types.map(NXTK.vortexSentType)]) {
        const added = Array.isArray(lists?.[key]) ? lists[key] : [];
        if (added.length) collection[key] = [...new Set([...(Array.isArray(collection[key]) ? collection[key] : []), ...added])];
      }
      collection.lastComplete = NXTK.lastCompleteRun(collection) || NXTK.lastCompleteRun(lists) || undefined;
    });
  }

  async function getRateLimit() {
    return storageGet(NDC_RATE_LIMIT_KEY, { until: 0 });
  }

  // The worker keeps the later of its own wait and this one, inside the same write queue as its own
  // writes; reading here and writing could replace its longer wait with this shorter one.
  async function saveRateLimit(state) {
    const until = Number(state?.until) || 0;
    const reply = await mutateWithRetry('NDC_RATE_LIMIT_PUBLISH', { until });
    if (reply.ok) return true;
    if (!reply.transport) return false;
    const current = Number((await getRateLimit())?.until) || 0;
    if (until <= current) return true;
    return storageSet(NDC_RATE_LIMIT_KEY, { until });
  }

  window.NexusExt.Storage = {
    DEFAULTS,
    isContextValid,
    getSettings,
    patchSetting,
    patchSettings,
    resetSettings,
    getHistory,
    addHistoryEntry,
    clearHistoryType,
    completeHistoryType,
    clearCollectionHistory,
    mergeCollectionHistory,
    sendDownloadCommand,
    getRateLimit,
    saveRateLimit
  };

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      for (const key of Object.keys(changes)) {
        if (!(key in cache)) continue;
        if (changes[key].newValue === undefined) delete cache[key];
        else cache[key] = changes[key].newValue;
      }
    });
  } catch (_) {
  }
})();
