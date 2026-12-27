/*
 * Download-flow component for NexusMods Bypass.
 *
 * Based on Nexus No Wait ++ by Torkelicious and upstream contributors:
 * https://github.com/torkelicious/nexus-no-wait-pp
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 * Modifications Copyright (C) 2026 Thomas Thanos.
 * Copyright in the upstream portions remains with its respective holders.
 *
 * This file is distributed under the GNU General Public License, version 3
 * or (at your option) any later version. See ../LICENSE-GPL-3.0-or-later.txt.
 * This notice and license apply to this file; see the repository LICENSE for
 * the terms that cover the rest of NexusMods Bypass.
 */

window.NexusExt = window.NexusExt || {};

(function () {
  'use strict';

  let cfg = {};
  let listenersAttached = false;
  let domEnhancementRun = 0;
  let premiumObserver = null;
  let premiumObserverTimer = null;
  let closeTabTimer = null;
  let closeTabToast = null;
  let fallbackWatchdogTimer = null;
  let fallbackWatchdogDeadline = 0;
  let downloadAttemptSequence = 0;
  let downloadNavigationSequence = 0;
  let modPageSequence = 0;
  let shownModPage = '';
  let nativeFallbackKey = '';
  let nativeFallbackIsNMM = null;
  let nativeFallbackAutoStartPending = false;
  let nativeFallbackAutoStarted = false;
  const Errors = NexusExt.Errors;
  const Auth = NexusExt.Auth;

  const CLOUDFLARE_FALLBACK_KEY = 'nxtk_cloudflare_native_fallback';
  const CLOUDFLARE_FALLBACK_TTL_MS = 5 * 60 * 1000;
  const FALLBACK_WATCHDOG_MS = 12000;
  const FALLBACK_WATCHDOG_MAX_MS = 3 * 60 * 1000;
  const NATIVE_VORTEX_ATTEMPT_KEY = 'nxtk_native_vortex_attempt';
  const NATIVE_VORTEX_ATTEMPT_TTL_MS = 5 * 60 * 1000;

  const LOG_BADGE = 'background:#d98f40;color:#191106;font-weight:700;padding:1px 6px;border-radius:3px';
  const LOG_STYLES = {
    debug: 'color:#8a8f98',
    info: 'color:#4da3ff',
    warn: 'color:#e8b339;font-weight:600',
    error: 'color:#ff6b6b;font-weight:600'
  };

  function emitLog(level, args) {
    const fn = level === 'error' ? console.error
      : level === 'warn' ? console.warn
        : level === 'info' ? console.info
          : console.debug;
    fn('%cNexusMods Bypass%c ', LOG_BADGE, LOG_STYLES[level], ...args);
  }

  // Recorded for the bug report either way; printed only when something is wrong,
  // so a working page stays quiet.
  const Logger = {
    debug: (...args) => { NXTK.noteDebug?.(args); if (cfg.DebugLogs) emitLog('debug', args); },
    info: (...args) => { NXTK.noteActivity?.('info', args); if (cfg.DebugLogs) emitLog('info', args); },
    warn: (...args) => { NXTK.noteActivity?.('warn', args); emitLog('warn', args); },
    error: (...args) => { NXTK.noteActivity?.('error', args); emitLog('error', args); }
  };

  function safeSendMessage(message) {
    try {
      if (!chrome.runtime?.id) return;
      const result = chrome.runtime.sendMessage(message);
      if (result && typeof result.catch === 'function') result.catch(() => undefined);
    } catch (_) {
    }
  }

  const gameIdCache = new Map();
  const NUMERIC_GAME_ID_PATTERN = /^\d{1,12}$/;
  const GAME_PAGE_PATTERN = /^\/([a-z0-9][a-z0-9-]{0,63})\/mods\/\d+(?:\/|$)/i;

  function normalizeGameId(value) {
    const id = String(value ?? '').trim();
    return NUMERIC_GAME_ID_PATTERN.test(id) && Number(id) > 0 ? id : '';
  }

  // Numeric game ids from the official API (game(domainName)), cached for the page's lifetime. The
  // DOM and response sniffing below stay as the fallback, and as the only source when the API is off.
  const apiGameIds = new Map();

  function officialApi() {
    return cfg.UseOfficialApi !== false ? NexusExt.NexusApi?.shared?.() || null : null;
  }

  function prefetchGameIdFromApi(url = location.href) {
    const api = officialApi();
    const domain = getGameDomainFromUrl(url);
    if (!api || !domain) return Promise.resolve('');
    if (apiGameIds.has(domain)) return Promise.resolve(apiGameIds.get(domain));
    return api.gameId(domain).then((id) => {
      const normalized = normalizeGameId(id);
      if (normalized) {
        apiGameIds.set(domain, normalized);
        gameIdCache.set(domain, normalized);
      }
      return normalized;
    }).catch(() => '');
  }

  function getGameDomainFromUrl(url = location.href) {
    try {
      const parsed = new URL(url, location.href);
      const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
      if (host !== 'nexusmods.com' && !host.endsWith('.nexusmods.com')) return '';
      return parsed.pathname.match(GAME_PAGE_PATTERN)?.[1]?.toLowerCase() || '';
    } catch (_) {
      return '';
    }
  }

  function collectGameIdsFromText(text) {
    const ids = new Set();
    if (!text) return ids;
    const inputText = String(text).slice(0, 2 * 1024 * 1024);
    const patterns = [
      /data-game-id=["'](\d{1,12})["']/gi,
      /["']game[_-]?id["']\s*:\s*["']?(\d{1,12})["']?/gi,
      /\bgameId["']?\s*[:=]\s*["']?(\d{1,12})["']?/gi
    ];
    for (const pattern of patterns) {
      for (const match of inputText.matchAll(pattern)) {
        const id = normalizeGameId(match[1]);
        if (id) ids.add(id);
      }
    }
    return ids;
  }

  function extractGameIdFromText(text) {
    const ids = collectGameIdsFromText(text);
    return ids.size === 1 ? ids.values().next().value : '';
  }

  function getGameId(url = location.href) {
  const requestedDomain = getGameDomainFromUrl(url);
  const documentDomain = getGameDomainFromUrl(location.href);
  const domain = requestedDomain || documentDomain;

  if (cfg.UseOfficialApi !== false && domain && apiGameIds.has(domain)) {
    return apiGameIds.get(domain);
  }

  if (requestedDomain && requestedDomain !== documentDomain) {
    return gameIdCache.get(requestedDomain) || '';
  }

  const sectionId = normalizeGameId(
    document.getElementById('section')?.dataset?.gameId
  );

  if (sectionId) {
    if (domain) gameIdCache.set(domain, sectionId);
    return sectionId;
  }

  const nodeIds = new Set(
    Array.from(document.querySelectorAll('[data-game-id], [game-id]'))
      .map((node) => normalizeGameId(
        node.dataset?.gameId || node.getAttribute('game-id')
      ))
      .filter(Boolean)
  );

  if (nodeIds.size === 1) {
    const nodeId = nodeIds.values().next().value;
    if (domain) gameIdCache.set(domain, nodeId);
    return nodeId;
  }

  if (nodeIds.size > 1) return '';

  if (domain && gameIdCache.has(domain)) {
    return gameIdCache.get(domain);
  }

  // legacy pages expose the numeric ID in inline state
  const scriptIds = new Set();

  for (const script of Array.from(document.querySelectorAll('script')).slice(0, 128)) {
    for (const id of collectGameIdsFromText(script.textContent || '')) {
      scriptIds.add(id);
    }

    if (scriptIds.size > 1) return '';
  }

  const scriptId = scriptIds.values().next().value || '';

  if (scriptId && domain) {
    gameIdCache.set(domain, scriptId);
  }

  return scriptId;
}  function rememberGameId(gameId, url = location.href) {
    const domain = getGameDomainFromUrl(url);
    const id = normalizeGameId(gameId);
    if (domain && id) gameIdCache.set(domain, id);
  }

  const MOD_PAGE_PATTERN = /\/mods\/\d+$/;

  function normalizeModPathname(value) {
    return String(value || '').replace(/\/+$/, '');
  }

  function isModPage() {
    return MOD_PAGE_PATTERN.test(normalizeModPathname(location.pathname));
  }

  function getModPagePath(value = location.href) {
    try {
      const parsed = new URL(value, location.href);
      const pathname = normalizeModPathname(parsed.pathname);
      if (!MOD_PAGE_PATTERN.test(pathname)) return '';
      return `${parsed.origin}${pathname}`;
    } catch (_) {
      return '';
    }
  }

  // Whether a link leads to the page of the mod shown here, on any of its tabs. Nexus writes the same address
  // with and without /games in front.
  function isThisModPage(href) {
    const page = (value) => getModPagePath(value).toLowerCase().replace(/^(https:\/\/[^/]+)\/games\//, '$1/');
    return !!page() && page(href) === page();
  }

  // Whether a link asks for a file of the mod shown here: on the mod's own page, or by one of Nexus's download
  // routes that names no other game. A click on any other link is the browser's. Descriptions link to files of
  // other mods, games and sites, and those were asked for under this page's game number: a Fallout 4 file's link
  // on a Skyrim page downloaded the Skyrim file with that number, and a link to another site never opened.
  const DOWNLOAD_ROUTE = /^\/(?:Core\/Libs\/Common\/(?:Widgets\/(?:ModRequirementsPopUp|DownloadPopUp)|Managers\/Downloads)|api\/files\/(\d{1,16})(?:\/download)?)\/?$/i;
  function isOwnDownloadLink(href) {
    try {
      const url = new URL(href, location.href);
      if (url.origin !== location.origin) return false;
      const route = DOWNLOAD_ROUTE.exec(url.pathname);
      if (!route) return url.searchParams.has('file_id') && isThisModPage(url.href);
      const itsGame = String(Math.floor(Number(route[1] || 0) / 2 ** 32) || '')
        || url.searchParams.get('game_id') || url.searchParams.get('game');
      const gameId = getGameId();
      return !itsGame || !gameId || itsGame === gameId;
    } catch (_) {
      return false;
    }
  }

  // nmm=1 asks for the mod-manager link; anything else (nmm=0, nmmx=1) does not.
  function hrefWantsNmm(href) {
    try {
      return new URL(String(href || ''), location.href).searchParams.get('nmm') === '1';
    } catch (_) {
      return false;
    }
  }

  function controlLabel(node) {
    return normalizeText([
      node?.textContent,
      node?.getAttribute?.('aria-label'),
      node?.getAttribute?.('title')
    ].filter(Boolean).join(' '));
  }

  function matchesAny(node, key) {
    const list = globalThis.NexusSelectors?.SELECTORS?.[key] || [];
    for (const selector of list) {
      try {
        if (node?.matches?.(selector) || node?.closest?.(selector)) return true;
      } catch (_) {
      }
    }
    return false;
  }

  function textIs(value, key, fallback) {
    const Sel = globalThis.NexusSelectors;
    return Sel ? Sel.textMatches(value, key) : fallback.some((phrase) => normalizeText(value).includes(phrase));
  }

  // The file id a value names: a file id as it is, or the file id inside a Nexus file uid (game id *
  // 2^32 + file id), which the modal JSON and /api/files/<uid>/download carry. '' for anything else.
  const toFileId = (value) => globalThis.NXTKDownloadParser.normalizeFileId(value);

  // Nexus's download web components carry the file as JSON, not as a file-id attribute:
  // <mod-file-download file='{"id":…}' game-id>, <mod-download-buttons main-file='{"id":…}'> (header
  // Vortex/Manual buttons) and <mod-download-modal file='{"uid":…,"downloadUrl":…,"vortexDownloadUrl":…}'>.
  const DOWNLOAD_MODAL_TAGS = new Set(['DOWNLOAD-MODAL', 'MOD-DOWNLOAD-MODAL']);
  const DOWNLOAD_HOST_TAGS = new Set(['MOD-FILE-DOWNLOAD', 'MOD-DOWNLOAD-BUTTONS', 'MOD-DOWNLOAD-MODAL', 'DOWNLOAD-MODAL']);
  function fileJsonOf(node) {
    for (const name of ['file', 'main-file']) {
      const raw = node?.getAttribute?.(name);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      } catch (_) {
      }
    }
    return null;
  }
  function fileIdFromNode(node) {
    if (!node || node.nodeType !== 1) return '';
    const json = fileJsonOf(node);
    const legacyCard = node.tagName === 'DT' || node.tagName === 'DD' || /^file-expander/.test(String(node.id || ''));
    // The first that names a file: an "id" can also be a GraphQL global id, which names none.
    const candidates = [node.getAttribute?.('file-id'), node.getAttribute?.('data-file-id'), node.dataset?.fileId,
      json?.fileId, json?.id, json?.file_id, json?.uid,
      legacyCard ? node.getAttribute?.('data-id') || (node.tagName === 'DD' ? node.previousElementSibling?.getAttribute?.('data-id') : '') : '',
      String(node.id || '').match(/^file-expander-header-(\d+)$/)?.[1]];
    for (const candidate of candidates) {
      const id = toFileId(candidate);
      if (id) return id;
    }
    return '';
  }
  // The modal element a click belongs to: on the path, or held by the clicked button's host component.
  function downloadModalFor(path) {
    const direct = path.find((node) => DOWNLOAD_MODAL_TAGS.has(node?.tagName));
    if (direct) return direct;
    const host = path.find((node) => DOWNLOAD_HOST_TAGS.has(node?.tagName));
    return host?.querySelector?.('mod-download-modal, download-modal')
      || host?.shadowRoot?.querySelector?.('mod-download-modal, download-modal')
      || null;
  }

  // A control that closes or cancels a dialog. The extension never takes these clicks.
  function isDismissControl(node) {
    if (!node) return false;
    if (node.hasAttribute?.('data-close') || node.hasAttribute?.('data-dismiss') || node.hasAttribute?.('data-bs-dismiss')) return true;
    if (/(^|[-_\s])close([-_\s]|$)/i.test(String(node.className?.baseVal ?? node.className ?? ''))) return true;
    const label = controlLabel(node);
    if (/^[×✕✖x]$/i.test(label)) return true;
    return textIs(label, 'dismissAction', ['close', 'cancel']);
  }

  // Which kind of download a control without its own href asks for: 'nmm', 'manual' or '' (not one).
  function classifyDownloadControl(node) {
    if (!node || isDismissControl(node)) return '';
    if (matchesAny(node, 'modManagerControl')) return 'nmm';
    const label = controlLabel(node);
    if (textIs(label, 'modManagerDownload', ['mod manager', 'vortex'])) return 'nmm';
    if (textIs(label, 'manualDownload', ['manual download'])) return 'manual';
    return '';
  }

  // Nexus's resumable downloads (beta). For a file over 500 MB, in a browser that can write to a file it
  // picks (showSaveFilePicker), "Slow download" asks "Standard download" or "Resumable download" instead
  // of starting. These are the checks Nexus's mod-file-download makes before it asks.
  const RESUMABLE_MIN_BYTES = 524288000;
  function offersResumableChoice(host) {
    if (host?.tagName !== 'MOD-FILE-DOWNLOAD') return false;
    if (host.getAttribute('is-managed-download-enabled') !== 'true'
      || host.getAttribute('is-nmm-download') === 'true'
      || host.getAttribute('user-is-logged-in') !== 'true') return false;
    return Number(host.getAttribute('filesize-bytes')) > RESUMABLE_MIN_BYTES && 'showSaveFilePicker' in window;
  }

  const CHOOSER_DIALOG_SELECTOR = '[role="dialog"], .nxm-modal-content';

  // The answer a button in that chooser gives: 'standard', 'resumable' or '' (not one of its answers).
  function largeFileChoiceOf(control) {
    if (control?.tagName !== 'BUTTON') return '';
    const dialog = control.closest?.(CHOOSER_DIALOG_SELECTOR);
    if (!dialog || !textIs(controlLabel(dialog), 'largeFileChooser', ['resumable download'])) return '';
    const label = controlLabel(control);
    if (textIs(label, 'resumableDownload', ['resumable download'])) return 'resumable';
    if (textIs(label, 'standardDownload', ['standard download'])) return 'standard';
    return '';
  }

  // "Prefer a direct download instead?" under a resumable download's progress.
  function isDirectDownloadControl(control) {
    return control?.tagName === 'BUTTON' && !control.closest?.(CHOOSER_DIALOG_SELECTOR)
      && textIs(controlLabel(control), 'directDownload', ['direct download']);
  }

  // The extension's own panel, drawn in the card in place of Nexus's (see syncResumableCards). Everything
  // the extension draws in a card (the panel, the file's line, the question) carries RD_UI_ATTR.
  const RD_CARD_CLASS = 'nxtk-rd';
  const RD_UI_ATTR = 'data-nxtk-ui';

  // The shadow roots Nexus may draw a card's parts in: the card's own, and its page-wide one, where it may
  // portal a dialog out of the card.
  function cardRoots(host) {
    return [host?.shadowRoot, document.getElementById('next-shadow-root')?.shadowRoot].filter(Boolean);
  }

  // Nexus's buttons on a card, the extension's own left out.
  function cardButtons(host) {
    return cardRoots(host).flatMap((root) => Array.from(root.querySelectorAll('button')))
      .filter((button) => !button.closest(`[${RD_UI_ATTR}]`));
  }

  function nexusCardButton(host, key) {
    return cardButtons(host).find((button) => !button.disabled && !button.closest(CHOOSER_DIALOG_SELECTOR)
      && textIs(controlLabel(button), key, []));
  }

  // The panel Nexus draws in place of the Free/Premium cards once a download is under way: the part of
  // #download-section that is not the file's name, a sign-in banner or the cards.
  const PANEL_STATES = [
    ['error', 'panelError'], ['other-tab', 'panelOtherTab'], ['earlier', 'panelEarlier'], ['starting', 'panelStarting'],
    ['finalising', 'panelFinalising'], ['complete', 'panelComplete'], ['standard', 'panelStandard'],
    ['reconnecting', 'panelReconnecting'], ['pausing', 'panelPausing'], ['paused', 'panelPaused'],
    ['downloading', 'panelDownloading']
  ];
  function readNexusPanel(element) {
    const text = normalizeText(element?.textContent);
    const state = text ? PANEL_STATES.find(([, key]) => textIs(text, key, []))?.[0] || '' : '';
    return { state, percent: text.match(/(\d{1,3}(?:\.\d+)?)\s*%/)?.[1] || '' };
  }
  function nexusPanelOf(host) {
    const section = host?.shadowRoot?.querySelector('#download-section');
    const fileRow = section && nexusFileRowOf(host);
    for (const child of section?.children || []) {
      if (child === fileRow || child.hasAttribute(RD_UI_ATTR)) continue;
      const read = readNexusPanel(child);
      if (read.state) return { panel: child, ...read };
    }
    return null;
  }

  // Nexus's own download is under way, about to start, paused, or left from an earlier visit to resume.
  const NEXUS_BUSY_STATES = new Set(['other-tab', 'earlier', 'starting', 'finalising', 'reconnecting', 'pausing', 'paused', 'downloading']);
  function nexusResumableShown(host) {
    return NEXUS_BUSY_STATES.has(nexusPanelOf(host)?.state)
      || cardButtons(host).some((button) => isDirectDownloadControl(button)
        || textIs(controlLabel(button), 'resumableInProgress', ['pause', 'pausing', 'resume download']));
  }

  // The extension took the chooser's answer before Nexus saw it, so Nexus would leave the dialog open.
  function closeLargeFileChooser(control) {
    const dialog = control?.closest?.(CHOOSER_DIALOG_SELECTOR);
    const close = Array.from(dialog?.querySelectorAll?.('.nxm-modal-close-button, button[aria-label="Close"]') || [])
      .find((button) => !button.closest(`[${RD_UI_ATTR}]`));
    if (close) close.click();
    else dialog?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }));
  }

  // Paused, not cancelled: the file does not come down twice at once, and Resume picks it up again.
  function pauseNexusResumable(host) {
    const pause = nexusCardButton(host, 'pauseDownload');
    pause?.click();
    return !!pause;
  }

  // "direct download" asks for the plain download the slow-download button gives.
  function startDirectInstead(host, fileId) {
    if (pauseNexusResumable(host)) Logger.info(`File ${fileId}: paused Nexus's resumable download for a direct download.`);
    return runDownload({ button: null, fileId, isNMM: false, href: location.href })
      .catch((cause) => handleError(null, Errors.fromException(cause, { context: 'Starting direct download' })));
  }

  // Nexus waits timeout-seconds before a free download starts. The extension starts its own downloads
  // without that wait, and a resumable one goes the same way. The card reads its attributes only when it
  // draws, so a change of one it watches (eligible-for-free-trial) makes it draw again, ending as it was.
  function skipNexusCountdown(host) {
    if (host.getAttribute('timeout-seconds') === '0') return;
    host.setAttribute('timeout-seconds', '0');
    const trial = host.getAttribute('eligible-for-free-trial');
    host.setAttribute('eligible-for-free-trial', trial === 'true' ? 'false' : 'true');
    if (trial === null) host.removeAttribute('eligible-for-free-trial');
    else host.setAttribute('eligible-for-free-trial', trial);
    Logger.info('Large file: skipping Nexus\'s countdown before its download starts.');
  }

  // The Cloudflare fallback clicks "Slow download" itself; on a large file Nexus then asks. A run that met
  // Cloudflare wants the file as that click always gave it, so the fallback answers Standard download.
  function answerLargeFileChooser(host, deadline = Date.now() + 3000) {
    const standard = cardButtons(host).find((button) => largeFileChoiceOf(button) === 'standard');
    if (standard) {
      Logger.info('Large file: choosing Standard download for the native fallback.');
      standard.click();
      return;
    }
    if (Date.now() < deadline) setTimeout(() => answerLargeFileChooser(host, deadline), 100);
  }

  // The extension starts before the page has loaded, and Nexus draws a large file's card only once it has
  // looked for a resumable download of it: an automatic start beside one would fetch the whole file a
  // second time. The card itself is waited for, a bounded time, not the page's load event, which ads can
  // hold back for minutes (QA 2026-11-01, Fallout 4 mod 318: still "interactive" after two minutes, with
  // only the file's name on screen). 'resumable' when Nexus shows its own resumable download of the file,
  // 'ready' once its Slow download is drawn, '' when neither came in time.
  const LARGE_FILE_CARD_WAIT_MS = 15000;
  async function largeFileCardState(host, timeoutMs = LARGE_FILE_CARD_WAIT_MS) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (nexusResumableShown(host)) return 'resumable';
      if (host.shadowRoot && findSlowDownloadButtons(host.shadowRoot, { includeBound: true }).length) return 'ready';
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return '';
  }

  // Whether a large file's download is resumable is the user's answer to Nexus's question, so a start the
  // user did not click on the card (an automatic one, or a link elsewhere on the mod page) presses the card's
  // "Slow download", which opens the question (the click is left to Nexus, see attachClickInterceptor).
  async function openLargeFileChooser(fileId, timeoutMs = 3000) {
    const host = getCurrentNativeDownloadHost(fileId, false);
    if (!offersResumableChoice(host) || !host.shadowRoot) return false;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const slow = findSlowDownloadButtons(host.shadowRoot, { includeBound: true }).find((button) => !button.disabled);
      if (slow) {
        slow.click();
        return true;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return false;
  }

  // A large file's link elsewhere on the mod page (the Files tab's "Manual download", its requirements
  // window) would start a standard download before Nexus could ask. The click goes to the file's page
  // instead, and the question opens there once (see autoStartDownload). Its size is the one Nexus lists:
  // the card's filesize-bytes, or the Files tab header's data-size, in KiB.
  const LARGE_FILE_CHOICE_KEY = 'nxtk_large_file_choice';
  const LARGE_FILE_CHOICE_TTL_MS = 2 * 60 * 1000;

  function listedFileBytes(fileId) {
    for (const root of getSearchRoots(document)) {
      const card = root.querySelector(`mod-file-download[file-id="${fileId}"][filesize-bytes]`);
      if (card) return Number(card.getAttribute('filesize-bytes')) || 0;
    }
    const header = document.querySelector(`dt.file-expander-header[data-id="${fileId}"][data-size]`);
    return (Number(header?.dataset.size) || 0) * 1024;
  }

  // The checks of offersResumableChoice that can be made before the file's page is open.
  function sendToLargeFileChoice(fileId) {
    const id = toFileId(fileId);
    if (!id || !('showSaveFilePicker' in window) || !Auth?.isSignedIn?.(document)) return false;
    if (!(listedFileBytes(id) > RESUMABLE_MIN_BYTES)) return false;
    const modPage = getModPagePath();
    const target = modPage && `${modPage}?tab=files&file_id=${id}`;
    if (!target || !NXTK.isSafeNexusPageUrl(target)) return false;
    try {
      sessionStorage.setItem(LARGE_FILE_CHOICE_KEY, JSON.stringify({ modPage, fileId: id, expiresAt: Date.now() + LARGE_FILE_CHOICE_TTL_MS }));
    } catch (_) {
      return false;
    }
    Logger.info(`Large file ${id}: opening its page, where Nexus asks standard or resumable.`);
    location.assign(target);
    return true;
  }

  // Whether a large file's link sent the user to this file's page; a marker is read once.
  function takeLargeFileChoice(fileId) {
    try {
      const marker = JSON.parse(sessionStorage.getItem(LARGE_FILE_CHOICE_KEY) || 'null');
      if (!marker) return false;
      sessionStorage.removeItem(LARGE_FILE_CHOICE_KEY);
      return marker.fileId === String(fileId) && marker.modPage === getModPagePath() && marker.expiresAt > Date.now();
    } catch (_) {
      return false;
    }
  }

  function getCurrentFileId() {
    try {
      const fileId = new URLSearchParams(location.search).get('file_id') || '';
      return /^\d{1,12}$/.test(fileId) ? fileId : '';
    } catch (_) {
      return '';
    }
  }

  // Issue #45: "Close the extra Nexus tab" closed a collection's own tab. The tab had become a file's
  // Vortex page (most likely Vortex sent a "manual download only" file's page to the browser, and Opera GX
  // opened it in that tab), Auto-start sent the file and the tab closed, with the collection run in it.
  // The first Nexus page a tab showed is kept for the tab (sessionStorage lasts as long as the tab), and
  // only a tab opened afresh on this very file counts as an extra tab to close. Any other tab stays open.
  const TAB_FIRST_PAGE_KEY = 'nxtk_tab_first_page';
  function filePageKey(url) {
    try {
      const parsed = new URL(url, location.href);
      return `${parsed.pathname.replace(/\/+$/, '')}#${parsed.searchParams.get('file_id') || ''}`;
    } catch (_) {
      return '';
    }
  }
  function rememberTabFirstPage() {
    try {
      if (sessionStorage.getItem(TAB_FIRST_PAGE_KEY)) return;
      sessionStorage.setItem(TAB_FIRST_PAGE_KEY, JSON.stringify({ page: filePageKey(location.href), fresh: history.length <= 1 }));
    } catch (_) { }
  }
  rememberTabFirstPage();
  function isExtraTabForThisFile() {
    try {
      const first = JSON.parse(sessionStorage.getItem(TAB_FIRST_PAGE_KEY) || 'null');
      return !!first?.fresh && !!getCurrentFileId() && first.page === filePageKey(location.href);
    } catch (_) {
      return false;
    }
  }

  function getCurrentFileKey() {
    const modPage = getModPagePath();
    const fileId = getCurrentFileId();
    return modPage && fileId ? `${modPage}?file_id=${fileId}` : '';
  }

  function isCloudflareChallengeDocument() {
    return globalThis.NXTKResponseClassifier?.isChallengeDocument(document) === true;
  }

  // A mod Nexus will not show (removed, hidden, unpublished, missing) is served as a notice where the mod
  // page would be. The page says so already, and no request can return a file for it. On a page the browser
  // has translated the title no longer matches; the download then stops on the same check of Nexus's answer.
  function unavailableModNotice() {
    try {
      if (document.getElementById('section')) return '';
      const titles = Array.from(document.querySelectorAll('h3[id^="Notice"][id$="-title"]'), (title) => title.outerHTML);
      if (!titles.length) return '';
      return globalThis.NXTKResponseClassifier?.unavailableNotice?.(titles.join('')) || '';
    } catch (_) {
      return '';
    }
  }

  function clearStoredCloudflareFallback() {
    try {
      sessionStorage.removeItem(CLOUDFLARE_FALLBACK_KEY);
    } catch (_) {
    }
  }

  function readStoredCloudflareFallback() {
    try {
      const parsed = JSON.parse(sessionStorage.getItem(CLOUDFLARE_FALLBACK_KEY) || 'null');
      if (!parsed || parsed.expiresAt < Date.now() || !parsed.modPage) {
        clearStoredCloudflareFallback();
        return null;
      }
      return parsed;
    } catch (_) {
      clearStoredCloudflareFallback();
      return null;
    }
  }

  function rememberCloudflareFallback(targetUrl, fileId, isNMM, autoStartPending = cfg.AutoStartDownload) {
    try {
      const target = new URL(targetUrl, location.href);
      const modPage = getModPagePath(target.href) || getModPagePath(location.href);
      if (!modPage) return;
      const targetFileId = target.searchParams.get('file_id');
      const expectedFileId = /^\d{1,12}$/.test(targetFileId || '')
        ? targetFileId
        : getModPagePath(target.href) && /^\d{1,12}$/.test(String(fileId || ''))
          ? String(fileId)
          : '';
      sessionStorage.setItem(CLOUDFLARE_FALLBACK_KEY, JSON.stringify({
        modPage,
        fileId: expectedFileId,
        isNMM: !!isNMM,
        autoStartPending: !!autoStartPending,
        expiresAt: Date.now() + CLOUDFLARE_FALLBACK_TTL_MS
      }));
    } catch (_) {
    }
  }

  function setStoredCloudflareAutoStartPending(pending) {
    nativeFallbackAutoStartPending = !!pending;
    try {
      const marker = readStoredCloudflareFallback();
      if (!marker) return;
      marker.autoStartPending = !!pending;
      sessionStorage.setItem(CLOUDFLARE_FALLBACK_KEY, JSON.stringify(marker));
    } catch (_) {
    }
  }

  function syncNativeFallbackState() {
    const currentKey = getCurrentFileKey();
    if (nativeFallbackKey && nativeFallbackKey === currentKey) return true;

    cancelFallbackWatchdog();
    nativeFallbackKey = '';
    nativeFallbackIsNMM = null;
    nativeFallbackAutoStartPending = false;
    nativeFallbackAutoStarted = false;
    const marker = readStoredCloudflareFallback();
    if (!marker || !currentKey) return false;

    const modPage = getModPagePath();
    const fileId = getCurrentFileId();
    if (marker.modPage !== modPage || (marker.fileId && marker.fileId !== fileId)) {
      clearStoredCloudflareFallback();
      return false;
    }

    nativeFallbackKey = currentKey;
    nativeFallbackIsNMM = typeof marker.isNMM === 'boolean' ? marker.isNMM : null;
    nativeFallbackAutoStartPending = marker.autoStartPending !== false;
    armFallbackWatchdog();
    return true;
  }

  function isNativeFallbackActive() {
    const currentKey = getCurrentFileKey();
    return !!currentKey && nativeFallbackKey === currentKey;
  }

  function cancelScheduledTabClose() {
    if (closeTabToast) {
      try { closeTabToast(); } catch (_) { }
      closeTabToast = null;
    }
    if (closeTabTimer === null) return;
    clearTimeout(closeTabTimer);
    closeTabTimer = null;
  }

  function cancelFallbackWatchdog() {
    fallbackWatchdogDeadline = 0;
    if (fallbackWatchdogTimer === null) return;
    clearTimeout(fallbackWatchdogTimer);
    fallbackWatchdogTimer = null;
  }

  function clearNativeFallbackState() {
    cancelFallbackWatchdog();
    clearStoredCloudflareFallback();
    nativeFallbackKey = '';
    nativeFallbackIsNMM = null;
    nativeFallbackAutoStartPending = false;
    nativeFallbackAutoStarted = false;
  }

  function abandonNativeFallback(reason) {
    if (!isNativeFallbackActive()) {
      cancelFallbackWatchdog();
      return;
    }
    const wasNMM = nativeFallbackIsNMM;
    clearNativeFallbackState();
    Logger.warn('Cloudflare fallback gave up:', reason);

    try {
      setupSlowDownloadIntercept();
    } catch (cause) {
      Logger.warn('Could not restore the download interceptors:', cause);
    }

    NXTK.setActivity?.({ trigger: 'fallback', method: 'native', fallbackActive: true });
    handleError(null, Errors.create('cloudflare', {
      context: 'Cloudflare fallback',
      technicalMessage: `native download control unavailable after ${FALLBACK_WATCHDOG_MS}ms | ${reason} | method=${wasNMM ? 'vortex' : 'browser'}`
    }));
  }

  function armFallbackWatchdog({ extend = false } = {}) {
    const deadline = extend && fallbackWatchdogDeadline
      ? fallbackWatchdogDeadline
      : Date.now() + FALLBACK_WATCHDOG_MAX_MS;
    cancelFallbackWatchdog();
    if (!nativeFallbackAutoStartPending) return;
    fallbackWatchdogDeadline = deadline;

    fallbackWatchdogTimer = setTimeout(() => {
      fallbackWatchdogTimer = null;
      if (!isNativeFallbackActive() || nativeFallbackAutoStarted) return;
      if (!nativeFallbackAutoStartPending) return;

      if (isCloudflareChallengeDocument() && Date.now() < fallbackWatchdogDeadline) {
        Logger.info('Cloudflare verification still on screen; waiting for you to complete it.');
        armFallbackWatchdog({ extend: true });
        return;
      }
      abandonNativeFallback(isCloudflareChallengeDocument()
        ? 'Cloudflare verification was never completed'
        : 'native download control was never found');
    }, FALLBACK_WATCHDOG_MS);
  }

  function beginDownloadAttempt() {
    cancelScheduledTabClose();
    downloadAttemptSequence += 1;
    return downloadAttemptSequence;
  }

  // Ends the lookups that belonged to what was left: an automatic start's with any change of address, a click's
  // only with its mod. The file someone clicked was dropped without a word when they looked at another tab of
  // the mod meanwhile.
  function invalidateDownloadAttempts({ sameMod = false } = {}) {
    cancelScheduledTabClose();
    downloadNavigationSequence += 1;
    if (sameMod) return;
    downloadAttemptSequence += 1;
    modPageSequence += 1;
  }

  globalThis.addEventListener?.('pagehide', invalidateDownloadAttempts);

  function waitForDomSettled({ root = document.getElementById('mainContent') || document.body, quietMs = 500, timeoutMs = 4000 } = {}) {
    return new Promise((resolve) => {
      if (!root) {
        resolve();
        return;
      }

      let done = false;
      let quietTimer = null;
      let timeoutTimer = null;

      const finish = () => {
        if (done) return;
        done = true;
        observer.disconnect();
        clearTimeout(quietTimer);
        clearTimeout(timeoutTimer);
        resolve();
      };

      const armQuietTimer = () => {
        clearTimeout(quietTimer);
        quietTimer = setTimeout(finish, quietMs);
      };

      const observer = new MutationObserver(() => {
        armQuietTimer();
      });

      observer.observe(root, { childList: true, subtree: true, characterData: true });
      armQuietTimer();
      timeoutTimer = setTimeout(finish, timeoutMs);
    });
  }

  // Ads and Premium panels are hidden at once, beside what the stylesheet hid before the page was drawn. The
  // rest writes into the page's own content, so it waits for the page to settle.
  function scheduleDomEnhancements() {
    const runId = ++domEnhancementRun;
    upsellBlocker();
    waitForDomSettled().then(() => {
      if (runId !== domEnhancementRun) return;
      // Again, for what Nexus has drawn since in places the page-wide observer cannot see.
      upsellBlocker();
      archivedFileHandler();
      expandRequirementsSection();
      dressPageSignInBox();
      if (apiFileListWanted()) loadApiFileList();
    }).catch((cause) => Logger.warn('Could not apply page enhancements:', cause));
  }

  // Issue #29: the description tab's Requirements section, which Nexus shows collapsed, starts open.
  // Nexus's accordion keeps its state in the DOM (an open item is dt.accopen + dd.open shown as a
  // block), and its toggle listens for a "tap" a scripted click does not make, so the section is opened
  // the way Nexus opens one it marks expand-default; its own toggle then closes it as usual. Each
  // section is opened once: one the user closed stays closed, and only a re-rendered tab opens again.
  const openedRequirementSections = new WeakSet();
  function expandRequirementsSection() {
    if (!cfg.ExpandRequirements || !isModPage()) return;
    const headers = new Set(document.querySelectorAll('.accordionitems dl.accordion > dt[data-accordion-track="file_requirements"]'));
    for (const body of document.querySelectorAll('.accordionitems dl.accordion > dd')) {
      if (body.querySelector('main-file-requirements') && body.previousElementSibling?.tagName === 'DT') headers.add(body.previousElementSibling);
    }
    for (const header of headers) {
      const body = header.nextElementSibling;
      if (openedRequirementSections.has(header) || body?.tagName !== 'DD') continue;
      openedRequirementSections.add(header);
      if (body.classList.contains('open')) continue;
      body.style.display = 'block';
      body.classList.add('open');
      header.classList.add('accopen');
    }
  }

  // Reading the download link out of a Nexus response is done by download-url-parser.js, which the
  // background queue loads as well, so a download started here and a queued one read it the same way.
  const DownloadParser = globalThis.NXTKDownloadParser;
  const decodeDownloadUrlValue = (value) => DownloadParser.decodeLinkText(value);
  // Scoped to the file asked for: Vortex only hands a link to the download waiting for that file.
  const parseNxmDownloadLink = (text, fileId = '') => DownloadParser.findSignedNxmLink(text, { fileId });
  const isValidNxmUrl = (url) => DownloadParser.isSignedNxmLink(url);

  function parseDownloadURLFromResponse(text, options = false) {
    const given = options && typeof options === 'object' ? options : { isNMM: options === true };
    return DownloadParser.findDownloadLink(text, { ...given, baseUrl: location.href });
  }

  // The verdicts a file page gives by a notice of its own in place of the file's card (response-classifier.js).
  const NOTICE_VERDICT_CODES = new Set(['file_not_found', 'moderation_hold', 'file_flagged', 'mod_unavailable']);

  // A download that ends with no link, or with a failure no fallback got around, carries what each step
  // was answered: its status and the shape of the answer, never a link, key or page text. Without it a
  // report said "no Vortex link" and nothing about which request gave what.
  const TRAILED_CODES = new Set(['no_download_url', 'no_nmm_link', 'network_error', 'request_blocked', 'timeout', 'server_error', 'invalid_response']);

  function withTrail(error, trail, isNMM) {
    if (!error || !TRAILED_CODES.has(error.code) || !trail.length) return error;
    // With "Hide ads and Premium panels" off the extension does not write the ad-timer cookie, and Nexus
    // can then hold a link back until its own countdown has run: an answer with no link in it either way.
    // A report says which it was, so the generator's empty answers can be told apart.
    const timer = cfg.HidePremiumUpsells === false ? 'ad timer cookie off' : '';
    return {
      ...error,
      context: error.context || (isNMM ? 'Finding the Vortex link' : 'Finding the download link'),
      technicalMessage: [error.technicalMessage, `steps: ${trail.slice(-4).join(' | ')}`, timer].filter(Boolean).join(' | ')
    };
  }

  function fileIdFromHref(href) {
    try {
      const url = new URL(href, location.href);
      const apiMatch = url.pathname.match(/\/api\/files\/(\d+)/);
      return toFileId(apiMatch ? apiMatch[1] : url.searchParams.get('file_id') || url.searchParams.get('id')) || null;
    } catch (_) {
      return null;
    }
  }

  // What the official API's list of the mod's files says of one Nexus offers no download for (NexusApi
  // fileStanding). The mod is the one in the file's own address, else the page's: a collection's files are
  // other mods' files. Asked only after a failure, and never waited for long.
  const FILE_STANDING_TIMEOUT_MS = 8000;
  async function fileStanding({ fileId, href, gameId, signal } = {}) {
    const unknown = { code: '', listed: '' };
    const api = officialApi();
    const page = getModPagePath(href) || getModPagePath();
    const modId = /\/mods\/(\d+)$/.exec(page)?.[1];
    const id = toFileId(fileId) || fileIdFromHref(href);
    if (!api || !modId || !id) return unknown;
    try {
      const game = normalizeGameId(gameId) || await prefetchGameIdFromApi(page) || getGameId(page);
      const files = await api.modFiles({ modId, gameId: game, signal, timeoutMs: FILE_STANDING_TIMEOUT_MS });
      return NexusExt.NexusApi.fileStanding(files, id);
    } catch (_) {
      return unknown;
    }
  }

  // No link, and no word from Nexus as to why (diagnostics #5: an empty answer from the generator and a file
  // page without the file's card). A removed file, or one its virus scan still holds, is called that: the
  // person is told, and a collection goes on without it. Otherwise the report says how Nexus lists the file.
  async function withFileStanding(error, { fileId, href, gameId, signal }) {
    if (!['no_download_url', 'no_nmm_link'].includes(error.code) || signal?.aborted) return error;
    const { code, listed } = await fileStanding({ fileId, href, gameId, signal });
    if (!listed) return error;
    const technicalMessage = [`Nexus lists it as ${listed}`, error.technicalMessage].filter(Boolean).join(' | ');
    return code
      ? Errors.create(code, { context: error.context, technicalMessage, pageNotices: error.pageNotices, record: false })
      : { ...error, technicalMessage };
  }

  // For the debug log, also of a collection's Vortex run (ndc.js): what came back from a request, and why a file
  // failed, with no more of an address than its path.
  function answerText(response) {
    const code = response?.error?.code;
    return `${response?.status ? `HTTP ${response.status}` : 'no answer'}${code ? ` (${code})` : ''}`;
  }

  function failureText(error) {
    return [error?.code, error?.technicalMessage || error?.context].filter(Boolean).join(': ').replace(/(https?:\/\/[^\s?#]+)[?#]\S*/g, '$1');
  }

  // Only the final outcome is an error. A failed route answered by a fallback must not trigger
  // a user error report (or consume the automatic reporting allowance).
  async function getDownloadUrl(options = {}) {
    const trail = [];
    const result = await resolveDownloadUrl({ ...options, trail });
    if (result?.error) {
      result.error = withTrail(await withFileStanding(result.error, options), trail, options.isNMM === true);
      // A cancel (Stop, or the page going away) is not a failure, as in nexus-api.js. A caller that
      // retries or waits (the collection run) passes record: false and records only how it ends.
      if (result.error.code !== 'aborted' && options.record !== false) Errors.record?.(result.error);
    }
    return result;
  }

  async function resolveDownloadUrl({
    fileId,
    gameId,
    isNMM,
    href,
    prefetchedText = null,
    prefetchedFinalUrl = null,
    prefetchedStatus = 0,
    prefetchedError = null,
    signal = null,
    // The caller may permit native route navigation for a click or a guarded single-file automatic
    // start. A collection never grants it, since navigation would leave its queue behind.
    canOpenRoute = false,
    // Told of each request and what came back, for the debug log.
    onStep = null,
    trail = []
  } = {}) {
    fileId = toFileId(fileId);
    if (!fileId && !href) return { url: null, error: Errors.create('missing_file', { record: false }) };
    // What a step was answered when it gave no link (getDownloadUrl puts this in the final error).
    const noteFailure = (step, response) => {
      trail.push(`${step} ${response?.error?.code || 'failed'}${response?.status ? ` HTTP ${response.status}` : ''}`);
    };
    const noteAnswer = (step, response, nmm, askedUrl = '') => {
      const shape = DownloadParser.explainMissingLink(response?.text, { mode: nmm ? 'vortex' : 'browser', fileId, baseUrl: location.href,
        contentType: response?.contentType });
      // A download route that answers from another address was sent on: where to, by kind only.
      const sentOn = askedUrl && response?.finalUrl && response.finalUrl !== askedUrl
        ? `; sent on to ${DownloadParser.linkKind(response.finalUrl)}`
        : '';
      trail.push(`${step} HTTP ${response?.status || 200}: ${shape}${sentOn}`);
    };
    // Another readable Nexus response makes native navigation worth trying for a click. It does not
    // establish why the route's fetch failed: a redirect or a transient connection fault can do that.
    let nexusAnswered = false;
    // A Vortex download's API route that a fetch could not read at all (see resolveApiFileUrl).
    let unreadableRoute = null;
    // Firefox can read the route as HTML while the page still carries only the same native route.
    let readableRoute = null;

    let isApiFileHref = false;
    try {
      const link = href ? new URL(href, location.href) : null;
      isApiFileHref = !!link?.pathname.startsWith('/api/files/');
      if (isApiFileHref) fileId ||= toFileId(link.pathname.match(/^\/api\/files\/(\d+)(?:\/|$)/)?.[1]);
    } catch (_) {
      return { url: null, error: Errors.create('invalid_response', { context: 'Reading download link', record: false }) };
    }
    const canonicalFilePage = `${location.origin}${location.pathname}?tab=files&file_id=${encodeURIComponent(fileId || '')}`;
    const vortexFilePage = `${canonicalFilePage}&nmm=1`;
    const filePageUrl = isApiFileHref ? canonicalFilePage : (href || canonicalFilePage);
    let resolvedGameId = normalizeGameId(gameId) || getGameId(filePageUrl);
    // Response metadata can help the generator, but cannot change which game's native route may open.
    const routeGameId = resolvedGameId;
    refreshAdTimerCookie();
    const endpoint = new URL('/Core/Libs/Common/Managers/Downloads?GenerateDownloadUrl', filePageUrl).href;
    const headers = {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-Requested-With': 'XMLHttpRequest'
    };
    const requestOptions = (context) => ({
      timeoutMs: cfg.RequestTimeout || Errors.DEFAULT_TIMEOUT_MS,
      context,
      signal,
      record: false
    });
    const ask = async (stage, url, init, context) => {
      const startedAt = Date.now();
      const response = await Errors.request(url, init, requestOptions(context));
      nexusAnswered ||= response.ok;
      onStep?.(stage, answerText(response), Date.now() - startedAt);
      return response;
    };
    // A terminal answer is stronger evidence than another request succeeding. Do not navigate the
    // route or replace its denial/missing-file result with an apparent successful Vortex hand-off.
    const isTerminalVortexError = (error) => !!error && (Errors.isBlocking(error)
      || ['access_denied', 'file_not_found', 'mod_unavailable', 'moderation_hold', 'file_flagged', 'missing_file', 'aborted'].includes(error.code));
    // A file page that answered with Nexus's own notice in place of the card ends with that notice, so the
    // dialog shows the person what Nexus says; reports carry the notice's kind only.
    const withPageNotices = (error, response) => {
      if (!error || !response?.text || !NOTICE_VERDICT_CODES.has(error.code)) return error;
      const notices = DownloadParser.noticeHeadlines?.(response.text) || [];
      return notices.length ? { ...error, pageNotices: notices } : error;
    };

    let pendingPrefetch = (prefetchedText === null && !prefetchedError) ? null : {
      ok: !prefetchedError && prefetchedStatus >= 200 && prefetchedStatus < 400,
      status: prefetchedStatus || 0,
      text: prefetchedText || '',
      finalUrl: prefetchedFinalUrl || href || '',
      error: prefetchedError || null
    };
    let prefetchHref = '';
    try {
      prefetchHref = href ? new URL(href, location.href).href : '';
    } catch (_) {
      pendingPrefetch = null;
    }

    const takePrefetch = (absoluteUrl) => {
      if (!pendingPrefetch || absoluteUrl !== prefetchHref) return null;
      const response = pendingPrefetch;
      pendingPrefetch = null;
      return response;
    };

    const fetchText = async (url, { ajax = true, context = 'Loading Nexus download page', stage = 'page' } = {}) => {
      if (signal?.aborted) return { ok: false, error: Errors.create('aborted', { record: false }) };
      const absoluteUrl = new URL(url, location.href).href;
      const reused = takePrefetch(absoluteUrl);
      if (reused) {
        Logger.debug('Reusing prefetched response for', context);
        nexusAnswered ||= reused.ok;
        return reused;
      }
      return ask(stage, absoluteUrl, {
        credentials: 'include',
        headers: ajax ? { 'X-Requested-With': 'XMLHttpRequest' } : {}
      }, context);
    };

    const NO_GAME_NUMBER = 'generator not asked: no game number';
    // A browser download's link. Vortex links come from the file page only (see the isNMM path below).
    // The generator takes the game's number only: checked on 2026-11-01, it answers [] to a game named by
    // its domain, as it does a signed-out visitor, so the domain is never sent. With no number known, the
    // official API is asked for one; failing that the generator waits until the file page has given one.
    const fetchGeneratedDownloadUrl = async () => {
      if (!fileId) return { url: null, text: '', error: Errors.create('missing_file', { record: false }) };
      if (signal?.aborted) return { url: null, error: Errors.create('aborted', { record: false }) };
      if (!resolvedGameId) resolvedGameId = normalizeGameId(await prefetchGameIdFromApi(filePageUrl));
      if (!resolvedGameId) {
        if (!trail.includes(NO_GAME_NUMBER)) trail.push(NO_GAME_NUMBER);
        return { url: null, text: '', error: null, needsGameId: true };
      }

      const body = `fid=${encodeURIComponent(fileId)}&game_id=${encodeURIComponent(resolvedGameId)}`;
      const response = await ask('link', endpoint, {
        method: 'POST',
        credentials: 'include',
        headers,
        body
      }, 'Generating download link');

      if (!response.ok) {
        Logger.warn('GenerateDownloadUrl failed:', response.error);
        noteFailure('generator', response);
        return { url: null, text: response.text, error: response.error };
      }

      const responseGameId = extractGameIdFromText(response.text);
      if (responseGameId) {
        resolvedGameId = responseGameId;
        rememberGameId(responseGameId, filePageUrl);
      }

      const extracted = parseDownloadURLFromResponse(response.text, { mode: 'browser', fileId });
      if (!extracted?.url) noteAnswer('generator', response, false);
      if (extracted?.url) return { url: extracted.url, text: response.text, error: null };
      return { url: null, text: response.text, error: null };
    };

    const resolveApiFileUrl = async (url) => {
      const parsedApiUrl = new URL(url, location.href);
      if (isNMM) parsedApiUrl.searchParams.set('nmm', '1');
      const apiUrl = parsedApiUrl.href;
      if (isNMM && !DownloadParser.downloadRouteFor(apiUrl, {
        fileId, gameId: routeGameId, mode: 'vortex', baseUrl: location.href
      })) {
        return { url: null, error: Errors.create('no_nmm_link', { context: 'Checking the Nexus download route', record: false }) };
      }
      // The file page links to the route that was clicked: asked again, it fails the same way.
      if (unreadableRoute && new URL(apiUrl).pathname === new URL(unreadableRoute.url).pathname) {
        return { url: null, error: unreadableRoute.error };
      }

      // Loaded as a click loads it: the route redirects to the file page, and a redirect keeps the
      // X-Requested-With header, which makes Nexus answer with the tab fragment and no link.
      const response = await fetchText(apiUrl, { ajax: false, context: 'Resolving Nexus API download link', stage: 'route' });
      if (!response.ok) {
        noteFailure('API route', response);
        // Issue #30: no answer at all, while Nexus answers the generator and the page. A click on the
        // route is sent on where a fetch cannot follow (to the nxm:// link itself, or through another
        // site), and a fetch that cannot follow a redirect fails the way a lost connection does.
        if (isNMM && !response.status && ['network_error', 'request_blocked'].includes(response.error?.code)) unreadableRoute ||= { url: apiUrl, error: response.error };
        return { url: null, error: response.error };
      }

      if (isNMM) {
        const fromFinalUrl = parseNxmDownloadLink(response.finalUrl, fileId);
        if (fromFinalUrl) return { url: fromFinalUrl };
      }
      if (!isNMM && response.finalUrl && response.finalUrl !== apiUrl && !response.finalUrl.includes('/api/files/')) {
        return { url: response.finalUrl };
      }

      if (isNMM) {
        const fromBodyNxm = parseNxmDownloadLink(response.text, fileId);
        if (fromBodyNxm) return { url: fromBodyNxm };
      }

      const extracted = parseDownloadURLFromResponse(response.text, {
        mode: isNMM ? 'vortex' : 'browser',
        fileId
      });
      if (extracted?.url) {
        const nxmUrl = parseNxmDownloadLink(extracted.url, fileId);
        if (isNMM && nxmUrl) return { url: nxmUrl };
        if (!isNMM) return { url: extracted.url };
      }
      const native = isNMM && DownloadParser.findDownloadRoute(response.text, {
        fileId, gameId: routeGameId, mode: 'vortex', baseUrl: location.href
      });
      if (native && /<[A-Za-z!][^>]*>/.test(response.text || '') && fileRouteFor(native.url, fileId, routeGameId)) {
        readableRoute ||= { url: apiUrl };
      }

      noteAnswer('API route', response, isNMM, apiUrl);
      return { url: null, error: Errors.create(isNMM ? 'no_nmm_link' : 'no_download_url', { record: false }) };
    };

    // A verified native route can still be useful when fetch reads only a page pointing back to it,
    // or cannot read it while another Nexus request succeeds. Only the caller may permit navigation.
    // An unreadable route becomes "no Vortex link" for a collection rather than a connection retry.
    const routeOutcome = () => {
      const nativeRoute = unreadableRoute || readableRoute;
      if (!nativeRoute || !nexusAnswered || signal?.aborted) return null;
      if (canOpenRoute) {
        const trusted = fileRouteFor(nativeRoute.url, fileId, routeGameId);
        if (!trusted) return null;
        NXTK.queueDebugEntry?.('debug', 'No signed Vortex link resolved; opening the verified download route as the click would have.');
        return { url: trusted, viaRoute: true };
      }
      if (!unreadableRoute) return null;
      return {
        url: null,
        error: Errors.create('no_nmm_link', {
          context: 'Resolving Nexus API download link',
          technicalMessage: 'the download route could not be fetched while another Nexus request succeeded; no Vortex link resolved',
          record: false
        })
      };
    };

    let apiTimeout = null;
    if (isApiFileHref) {
      const result = await resolveApiFileUrl(href);
      if (result.url) return result;
      // A redirecting API route may be unreadable to fetch, even when the same-origin generator
      // works. Never fall back around authentication, verification, rate limits or cancellation.
      const recoverable = ['network_error', 'request_blocked', 'timeout', 'server_error', 'invalid_response', 'no_download_url', 'no_nmm_link'];
      if (!fileId || signal?.aborted || !recoverable.includes(result.error?.code)) return result;
      if (isNMM && result.error.code === 'timeout') apiTimeout = result.error;
      NXTK.queueDebugEntry?.('debug', `Download API route failed (${result.error.code}); ${isNMM ? 'reading the file page' : 'trying the download generator'}.`);
      href = isNMM ? vortexFilePage : filePageUrl;
    }

    if (isNMM) {
      // The Vortex link is on the file page only: Nexus's own Vortex button reads it from the page's
      // <mod-file-download download-url> and never asks the generator. Checked on 2026-11-01, the generator
      // answers nmm=1 with [] for a signed-out visitor and with a browser link for a signed-in one, never
      // an nxm:// link, so asking it first cost a request per file and drew a browser link Nexus counts.
      const vortexPage = href || vortexFilePage;
      // A permitted native route that another Nexus answer already proved can open without the page.
      const opened = canOpenRoute ? routeOutcome() : null;
      if (opened) return opened;

      // Asked with X-Requested-With, Nexus answers a mod page with the tab fragment, which has no nxm
      // link. The download page a click opens carries it in <mod-file-download download-url>.
      const firstResponse = await fetchText(vortexPage, { ajax: false, context: 'Loading Vortex download page' });
      let latestError = firstResponse.error;
      Logger.info('Fetching NMM download URL');
      if (!firstResponse.ok) noteFailure('page', firstResponse);
      if (isTerminalVortexError(firstResponse.error)) return { url: null, error: withPageNotices(firstResponse.error, firstResponse) };

      if (firstResponse.ok) {
        const firstResponseGameId = extractGameIdFromText(firstResponse.text);
        if (firstResponseGameId) {
          resolvedGameId = firstResponseGameId;
          rememberGameId(firstResponseGameId, filePageUrl);
        }
        const link = parseNxmDownloadLink(firstResponse.finalUrl, fileId) || parseNxmDownloadLink(firstResponse.text, fileId);
        if (link) return { url: link };
        noteAnswer('page', firstResponse, true);

        const extracted = DownloadParser.findDownloadRoute(firstResponse.text, {
          mode: 'vortex', fileId, gameId: routeGameId, baseUrl: location.href
        }) || parseDownloadURLFromResponse(firstResponse.text, { mode: 'vortex', fileId });
        if (extracted?.url) {
          const nxmUrl = parseNxmDownloadLink(extracted.url, fileId);
          if (nxmUrl) return { url: nxmUrl };
          if (extracted.url.includes('/api/files/')) {
            const result = await resolveApiFileUrl(extracted.url);
            if (result.url) return result;
            if (isTerminalVortexError(result.error)) return result;
            latestError = result.error || latestError;
          }
        }

        if (/ModRequirementsPopUp/.test(vortexPage)) {
          const downloadHrefMatch = firstResponse.text.match(/href=["']([^"']*?(?:file_id|\/api\/files\/)[^"']*?)["']/i);
          if (downloadHrefMatch) {
            const downloadPageUrl = new URL(decodeDownloadUrlValue(downloadHrefMatch[1]), location.href).href;
            if (downloadPageUrl.includes('/api/files/')) {
              const result = await resolveApiFileUrl(downloadPageUrl);
              if (result.url) return result;
              if (isTerminalVortexError(result.error)) return result;
              latestError = result.error || latestError;
            }
            const downloadPageResponse = await fetchText(downloadPageUrl, { ajax: false, context: 'Loading requirement download page' });
            if (downloadPageResponse.ok) {
              const link2 = parseNxmDownloadLink(downloadPageResponse.finalUrl, fileId) || parseNxmDownloadLink(downloadPageResponse.text, fileId);
              if (link2) return { url: link2 };
              noteAnswer('requirements page', downloadPageResponse, true);
            } else {
              noteFailure('requirements page', downloadPageResponse);
              latestError = downloadPageResponse.error || latestError;
            }
          }
        }
      }

      if (isTerminalVortexError(latestError)) return { url: null, error: latestError };
      // A fallback page without a download link leaves the route's timeout unresolved.
      const outcome = routeOutcome() || { url: null, error: latestError || apiTimeout || Errors.create('no_nmm_link', { record: false }) };
      // Diagnostics issue #4: a file page with a notice of its own in place of the file's card, on Opera
      // above all. The dialog shows the person what the notice says; reports keep only its kind.
      const notices = !outcome.url && outcome.error && firstResponse.ok ? DownloadParser.noticeHeadlines?.(firstResponse.text) || [] : [];
      return notices.length ? { ...outcome, error: { ...outcome.error, pageNotices: notices } } : outcome;
    }

    const fetchFilePageFallback = async () => {
      const pageResponse = await fetchText(filePageUrl, {
        ajax: false,
        context: 'Loading manual download page'
      });
      if (!pageResponse.ok) {
        noteFailure('page', pageResponse);
        return { url: null, error: withPageNotices(pageResponse.error, pageResponse) };
      }

      const pageGameId = extractGameIdFromText(pageResponse.text);
      if (pageGameId) {
        resolvedGameId = pageGameId;
        rememberGameId(pageGameId, filePageUrl);
      }
      const extracted = parseDownloadURLFromResponse(pageResponse.text, {
        mode: isNMM ? 'vortex' : 'browser',
        fileId
      });
      if (extracted) {
        Logger.info('Manual download URL found from file page:', extracted.source);
        return { url: extracted.url };
      }
      noteAnswer('page', pageResponse, false);
      return { url: null, error: Errors.create('no_download_url', { context: 'Reading manual download page', record: false,
        pageNotices: DownloadParser.noticeHeadlines?.(pageResponse.text) || [] }) };
    };

    const attemptFetch = async (attempt, didPageFallback = false, lastError = null) => {
      if (signal?.aborted) return { url: null, error: Errors.create('aborted', { record: false }) };
      const generated = await fetchGeneratedDownloadUrl();
      if (generated?.url) {
        Logger.info('Manual download URL found from GenerateDownloadUrl');
        return { url: generated.url };
      }

      let latestError = generated?.error || lastError;
      if (latestError && Errors.isBlocking(latestError)) return { url: null, error: latestError };

      if (!didPageFallback) {
        const fallbackResult = await fetchFilePageFallback();
        if (fallbackResult.url) return fallbackResult;
        latestError = fallbackResult.error || latestError;
        if (latestError && Errors.isBlocking(latestError)) return { url: null, error: latestError };
        // The page gave the game's number the generator was waiting for.
        if (generated?.needsGameId && resolvedGameId) return attemptFetch(attempt + 1, true, latestError);
      }

      if (attempt < 2 && (!latestError || latestError.retryable)) {
        await new Promise(resolve => setTimeout(resolve, 500));
        return attemptFetch(attempt + 1, true, latestError);
      }

      return { url: null, error: latestError || Errors.create('no_download_url', { record: false }) };
    };
    return attemptFetch(1);
  }

  // Bound recursive URL resolution and reject invalid Vortex links.
  async function normalizeDownloadUrl(url, isNMM, depth = 0) {
    if (!url) return null;
    const decodedUrl = decodeDownloadUrlValue(url);

    try {
      const parsed = new URL(decodedUrl, location.href);
      const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
      const isNexusHost = host === 'nexusmods.com' || host.endsWith('.nexusmods.com');
      if (depth < 3 && isNexusHost && (parsed.searchParams.has('file_id') || parsed.pathname.includes('/api/files/'))) {
        const fileId = parsed.searchParams.get('file_id') || parsed.searchParams.get('id') || parsed.pathname.match(/\/api\/files\/(\d+)/)?.[1];
        const resolved = await getDownloadUrl({
          fileId,
          gameId: getGameId(parsed.href),
          isNMM,
          href: parsed.href
        });
        if (resolved?.url && resolved.url !== decodedUrl) {
          return normalizeDownloadUrl(resolved.url, isNMM, depth + 1);
        }
      }
    } catch (_) {}

    if (isNMM && !isValidNxmUrl(decodedUrl)) return null;
    return decodedUrl;
  }

  // A download route a click loads (/api/files/<uid>/download on this site) when it names this file,
  // else null. Opened, the browser follows it to Vortex as it does for Nexus's own button.
  function fileRouteFor(url, fileId, gameId = getGameId()) {
    const expectedGame = normalizeGameId(gameId);
    return expectedGame
      ? DownloadParser.downloadRouteFor(url, { fileId, gameId: expectedGame, mode: 'vortex', baseUrl: location.href })
      : null;
  }

  // This survives a native route returning to the same page. It carries only public file identity,
  // never the signed route, and a storage failure disables automatic route navigation.
  function nativeVortexAttempt(fileId) {
    try {
      const domain = getGameDomainFromUrl();
      const id = toFileId(fileId);
      if (!domain || !id) return { available: false, attempted: false };
      const key = `${domain}:${id}`;
      const storageKey = `${NATIVE_VORTEX_ATTEMPT_KEY}:${key}`;
      const saved = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
      const age = Date.now() - Number(saved?.at);
      return { available: true, key, storageKey, attempted: saved?.key === key && age >= 0 && age < NATIVE_VORTEX_ATTEMPT_TTL_MS };
    } catch (_) {
      return { available: false, attempted: false };
    }
  }

  function rememberNativeVortexAttempt(fileId) {
    const state = nativeVortexAttempt(fileId);
    if (!state.available || state.attempted) return false;
    try {
      const marker = JSON.stringify({ key: state.key, at: Date.now() });
      sessionStorage.setItem(state.storageKey, marker);
      return sessionStorage.getItem(state.storageKey) === marker;
    } catch (_) {
      return false;
    }
  }

  // The text node that carries a control's visible label. Nexus's controls put an icon wrapper (a
  // <span> around an <svg>) before the label, keep the label as a bare text node, or render it inside
  // the element's own shadow root, so "the first span" was the wrong target on the real page and the
  // state text never showed. The longest non-blank text node, outside svg/style/script, is the label.
  function findButtonLabelNode(button) {
    let best = null;
    const visit = (root, depth) => {
      if (!root || depth > 4) return;
      for (const node of root.childNodes || []) {
        if (node.nodeType === 3) {
          const text = node.nodeValue.trim();
          if (text && (!best || text.length > best.nodeValue.trim().length)) best = node;
        } else if (node.nodeType === 1 && !/^(svg|style|script|template)$/i.test(node.tagName)) {
          if (node.getAttribute?.('aria-hidden') === 'true' && !node.textContent.trim()) continue;
          visit(node, depth + 1);
          if (node.shadowRoot) visit(node.shadowRoot, depth + 1);
        }
      }
    };
    visit(button, 0);
    if (button?.shadowRoot) visit(button.shadowRoot, 0);
    return best;
  }

  // Puts our text over the button's label and remembers the label, also one Nexus has drawn anew meanwhile. A
  // button with no text of its own is an icon and stays one: its colour and spoken name say what goes on.
  function applyButtonLabel(button, text) {
    const original = button._nxtkOriginalButtonState;
    const node = original.labelNode?.isConnected ? original.labelNode : findButtonLabelNode(button);
    original.labelNode = node;
    if (node && node.nodeValue !== original.stateText) original.text = node.nodeValue;
    original.stateText = text;
    if (node && node.nodeValue !== text) node.nodeValue = text;
    button.setAttribute?.('aria-label', text);
  }

  function setButtonState(button, state, message) {
    if (!button._nxtkOriginalButtonState) {
      button._nxtkOriginalButtonState = {
        ariaLabel: button.getAttribute?.('aria-label') ?? null,
        styled: button.hasAttribute?.('style') === true,
        color: button.style.color
      };
    }
    const stateConfig = {
      waiting: { text: message || NXTK.t('btnStatePleaseWait', null, 'Please Wait...'), color: 'orange' },
      downloading: { text: NXTK.t('btnStateDownloading', null, 'Downloading!'), color: '#3dbb5e' },
      sent: { text: NXTK.t('toastSentToVortex', null, 'Sent to Vortex'), color: '#3dbb5e' },
      error: { text: message || NXTK.t('btnStateError', null, 'Error'), color: '#e04040' }
    };
    const config = stateConfig[state] || stateConfig.error;
    const original = button._nxtkOriginalButtonState;
    applyButtonLabel(button, config.text);
    button.style.color = config.color;
    clearTimeout(original.timer);
    if (state !== 'waiting') {
      original.timer = setTimeout(() => restoreButtonState(button), state === 'error' ? ERROR_STATE_MS : SENT_STATE_MS);
    }
    // A framework re-render puts its own label back; keep ours until the state is restored.
    if (!original.observer && typeof MutationObserver === 'function') {
      original.observer = new MutationObserver(() => {
        const current = button._nxtkOriginalButtonState;
        if (!current) return;
        const node = current.labelNode;
        if (!node || !node.isConnected || node.nodeValue !== current.stateText) {
          applyButtonLabel(button, current.stateText);
        }
      });
      const options = { childList: true, subtree: true, characterData: true };
      original.observer.observe(button, options);
      if (button.shadowRoot) original.observer.observe(button.shadowRoot, options);
    }
  }

  function restoreButtonState(button) {
    const original = button?._nxtkOriginalButtonState;
    if (!original) return;
    clearTimeout(original.timer);
    original.observer?.disconnect();
    if (original.labelNode?.nodeValue === original.stateText) original.labelNode.nodeValue = original.text;
    if (original.ariaLabel === null) button.removeAttribute?.('aria-label');
    else button.setAttribute?.('aria-label', original.ariaLabel);
    button.style.color = original.color;
    if (!original.styled && !button.getAttribute?.('style')) button.removeAttribute?.('style');
    delete button._nxtkOriginalButtonState;
  }

  // The mod's name, for the Mod Organizer 2 .meta a browser download can get: the page heading, else the
  // title up to " at <game> Nexus" (classic) or " at Nexus Mods".
  function currentModName() {
    const heading = String((document.querySelector('#pagetitle h1') || document.querySelector('h1'))?.textContent || '').replace(/\s+/g, ' ').trim();
    const name = heading || String(document.title || '').split(/\s+(?:at|on)\s+(?:.*?\s)?Nexus\b/i)[0].replace(/\s+/g, ' ').trim();
    return name.slice(0, 300);
  }

  // { started } and, when it did not, the worker's answer: diagnostics #24 said only that the browser did
  // not start the file, since that answer went to the console alone.
  // Firefox saved this file under a built name, as it lacks the permission to read Nexus's own one (issue
  // #62). The worker decides when (at most once a day); the button opens the page that asks for it.
  function remindFileNames() {
    try {
      NexusExt.UI?.showNotice?.({
        id: 'nxtk-file-names-notice',
        title: NXTK.t('noticeFileNamesTitle', null, 'Saved under a built name'),
        detail: NXTK.t('noticeFileNamesDetail', null,
          'Firefox can save Nexus files under the name Nexus gives them, as mod managers and collections expect. Allow it once, and your next downloads keep that name.'),
        actions: [{
          label: NXTK.t('setFileNamesAllow', null, 'Allow'),
          onClick: () => { NexusExt.Storage.sendDownloadCommand('OPEN_CDN_NAME_ACCESS', {}).catch?.(() => undefined); }
        }]
      });
    } catch (_) {
    }
  }

  const IS_FIREFOX = typeof navigator !== 'undefined' && /\bFirefox\//.test(String(navigator.userAgent || ''));
  const CLOSED_CHANNEL = /message channel closed|message port closed|receiving end does not exist|could not establish connection/i;

  async function startManagedFileDownload(url, fileId, isCurrentPage = () => true, run = '') {
    try {
      const settings = await NexusExt.Storage.getSettings();
      if (!isCurrentPage()) return { started: false, reason: 'page changed' };
      // The .meta's version. The API's file list is asked for once the page has settled, and a file page's
      // start can come first: an archived file's page lists its version nowhere else (QA 2026-11-01, file
      // 826486's .meta had none; the API says "1.0").
      let version = fileVersionOf(fileId);
      if (!version && settings.WriteMo2Meta && !settings.JDownloaderEnabled) {
        await loadApiFileList().catch((cause) => Logger.warn('Could not read the mod\'s file list:', cause));
        if (!isCurrentPage()) return { started: false, reason: 'page changed' };
        version = fileVersionOf(fileId);
      }
      // Firefox names a download by its link alone, and a newer file's link has no name: the worker then names
      // it. Nexus's classic name, from the API's entry for the file, is what mod managers recognise (Firefox
      // report E-19dstk5: "<mod name>-<file id>" was not recognised by Amethyst).
      let archiveBase = '';
      if (IS_FIREFOX && !NXTK.downloadNameFromUrl(url) && !settings.JDownloaderEnabled) {
        if (!apiFileEntry(fileId)) {
          await loadApiFileList().catch((cause) => Logger.warn('Could not read the mod\'s file list:', cause));
          if (!isCurrentPage()) return { started: false, reason: 'page changed' };
        }
        const entry = apiFileEntry(fileId);
        archiveBase = NXTK.nexusArchiveBase({ name: entry?.name, modId: currentModId(), version: entry?.version, date: entry?.date });
      }
      const command = {
        url,
        // The worker names the file as its link does, or leaves the name to the browser (downloadPlan).
        folder: settings.DownloadFolder ?? '',
        // The worker de-duplicates by game+file across every tab and content-script copy.
        fileId: String(fileId || ''),
        gameId: String(getGameId() || ''),
        // The attempt, for the worker's line about how the transfer ended.
        run,
        // Labels for the Mod Organizer 2 .meta (WriteMo2Meta); the worker takes game and mod from this page.
        modName: currentModName(),
        version,
        archiveBase
      };
      let reply = await NexusExt.Storage.sendDownloadCommand('DOWNLOAD_START', command);
      // Diagnostics #24 (4.1.4, Chrome): "the message channel closed before a response was received". The
      // worker went away while it answered, so whether it started the file is unknown. Asked once more, it
      // finds a transfer it did start (recent starts, then the browser's own list) and does not start a second.
      if (!reply?.ok && CLOSED_CHANNEL.test(String(reply?.error || '')) && isCurrentPage()) {
        // JDownloader's queue is outside the browser's download history. A lost reply leaves
        // its handoff unconfirmed, so automatically sending it again could add a duplicate.
        if (settings.JDownloaderEnabled) return { started: false, reason: 'jdownloader_unreachable' };
        Logger.info(`The worker did not answer for file ${fileId}; asking again.`);
        reply = await NexusExt.Storage.sendDownloadCommand('DOWNLOAD_START', command);
      }
      if (reply?.ok && reply.value?.duplicate) Logger.info(`File ${fileId} is already downloading; not starting a second copy.`);
      if (reply?.ok) {
        return { started: true, jdownloader: reply.value?.jdownloader === true, remindFileNames: reply.value?.remindFileNames === true };
      }
      if (reply?.error) Logger.warn('Managed download failed:', reply.error);
      return { started: false, reason: String(reply?.error || 'no answer') };
    } catch (cause) {
      Logger.warn('Managed download failed:', cause);
      return { started: false, reason: String(cause?.message || cause || 'failed') };
    }
  }

  const NATIVE_PASSTHROUGH_TTL_MS = 5 * 60 * 1000;
  const MAX_NATIVE_PASSTHROUGH_FILES = 64;
  const nativePassthroughFiles = new Map();

  // Keyed by method as well: a file whose Vortex link could not be found still gets its Manual
  // download from the extension, and the other way round.
  const passthroughKey = (fileId, isNMM) => (fileId ? `${isNMM ? 'nmm' : 'browser'}:${fileId}` : '');

  function allowNativeDownload(fileId, isNMM) {
    const key = passthroughKey(fileId, isNMM);
    if (!key) return;
    nativePassthroughFiles.delete(key);
    nativePassthroughFiles.set(key, Date.now() + NATIVE_PASSTHROUGH_TTL_MS);
    while (nativePassthroughFiles.size > MAX_NATIVE_PASSTHROUGH_FILES) {
      nativePassthroughFiles.delete(nativePassthroughFiles.keys().next().value);
    }
  }

  function shouldPassThroughToNative(fileId, isNMM) {
    const key = passthroughKey(fileId, isNMM);
    const expiresAt = nativePassthroughFiles.get(key);
    if (!expiresAt) return false;
    if (expiresAt > Date.now()) return true;
    nativePassthroughFiles.delete(key);
    return false;
  }

  function clearNativeDownloadPassthrough() {
    nativePassthroughFiles.clear();
  }

  // file_flagged went this way while it ended as "no link": Nexus's own controls may still offer it.
  const NATIVE_HANDOFF_CODES = new Set(['no_download_url', 'no_nmm_link', 'unsafe_download_url', 'mod_unavailable', 'file_flagged']);

  // Release unresolved files to Nexus instead of trapping the click.
  function releaseToNativeControl(button, fileId, error, isNMM) {
    if (!NATIVE_HANDOFF_CODES.has(error?.code)) return false;
    allowNativeDownload(fileId, isNMM);
    restoreButtonState(button);
    Logger.info('Handing this file back to the native Nexus controls; the extension cannot resolve it.');
    return true;
  }

  function isDifferentPage(href) {
    try {
      return new URL(href, location.href).href !== location.href;
    } catch (_) {
      return false;
    }
  }

  function getCurrentNativeDownloadHost(fileId = getCurrentFileId(), isNMM = null) {
    const expectedFileId = String(fileId || '');
    const hosts = getSearchRoots(document)
      .flatMap((root) => Array.from(root.querySelectorAll('mod-file-download[file-id]')))
      .filter((element) => element.getAttribute('file-id') === expectedFileId);
    if (typeof isNMM !== 'boolean') return hosts[0] || null;
    return hosts.find((element) => element.getAttribute('is-nmm-download') === String(isNMM))
      || hosts[0]
      || null;
  }

  function currentNativeMethodMatches(isNMM, fileId) {
    const host = getCurrentNativeDownloadHost(fileId, !!isNMM);
    const method = host?.getAttribute('is-nmm-download');
    if (method === 'true' || method === 'false') return (method === 'true') === !!isNMM;
    try {
      return new URLSearchParams(location.search).has('nmm') === !!isNMM;
    } catch (_) {
      return false;
    }
  }

  function enableNativeFallbackForCurrentFile(fileId, isNMM, button = null) {
    const currentFileId = getCurrentFileId();
    const currentKey = getCurrentFileKey();
    if (!currentKey || (fileId && String(fileId) !== currentFileId)
      || !currentNativeMethodMatches(isNMM, currentFileId)) return false;

    cancelScheduledTabClose();
    const shouldAutoStart = !!button || !!cfg.AutoStartDownload;
    rememberCloudflareFallback(location.href, currentFileId, isNMM, shouldAutoStart);
    nativeFallbackKey = currentKey;
    nativeFallbackIsNMM = !!isNMM;
    nativeFallbackAutoStartPending = shouldAutoStart;
    nativeFallbackAutoStarted = false;
    restoreButtonState(button);
    Logger.warn('Cloudflare blocked the extension request; using the native Nexus download control.');
    armFallbackWatchdog();
    syncSlowDownloadIntercept();
    return true;
  }

  function activateCloudflareFallback({ button = null, fileId, isNMM, href } = {}) {

    if (cfg.CloudflareFallback === false) {
      Logger.info('Cloudflare fallback is turned off; reporting the block instead of opening the page.');
      return false;
    }

    let target;
    try {
      target = new URL(href || location.href, location.href);
      if (isNMM) target.searchParams.set('nmm', '1');
    } catch (_) {
      return false;
    }

    if (!NXTK.isSafeNexusPageUrl(target.href) || target.hostname !== location.hostname
      || !getModPagePath(target.href)) return false;

    const currentModPage = getModPagePath(location.href);
    const targetModPage = getModPagePath(target.href);
    const targetFileId = target.searchParams.get('file_id') || '';
    const currentFileId = getCurrentFileId();
    if (currentModPage && targetModPage === currentModPage && currentFileId
      && (!targetFileId || targetFileId === currentFileId)
      && enableNativeFallbackForCurrentFile(fileId || currentFileId, isNMM, button)) {
      return true;
    }

    rememberCloudflareFallback(target.href, fileId, isNMM, !!button || !!cfg.AutoStartDownload);
    invalidateDownloadAttempts();
    if (button) {
      setButtonState(button, 'waiting', NXTK.t('btnStateOpeningPage', null, 'Opening file page...'));
    }
    Logger.warn('Cloudflare blocked the extension request; opening the Nexus page for verification.');
    location.assign(target.href);
    return true;
  }

  function handleError(btn, error, { onRetry = null } = {}) {
    activeStatusToast?.dismiss();
    activeStatusToast = null;
    btn?._nxtkStatusToast?.dismiss();
    if (btn) delete btn._nxtkStatusToast;
    const normalized = Errors.normalize(error);
    const shown = Errors.displayText ? Errors.displayText(normalized) : {
      message: normalized.userMessage,
      recovery: normalized.recovery
    };
    if (btn) setButtonState(btn, 'error', shown.message);
    Logger.error(`[${normalized.code}] ${normalized.userMessage}`, normalized.technicalMessage || normalized.context);
    if (!cfg.ShowAlertsOnError) return normalized;

    if (NexusExt.UI?.showError) {
      // The run this button started, not whichever started last: two overlapping runs used to point
      // the dialog at the other file's page and method.
      const runContext = btn?._nxtkRunContext || lastRunContext;
      NexusExt.UI.showError(normalized, {
        onRetry,
        filePageUrl: runContext.filePageUrl,
        method: runContext.method
      });
    } else {
      NexusExt.UI?.nxtkAlert?.(`${shown.message}\n${shown.recovery}`.trim());
    }
    return normalized;
  }

  // One file must never start two browser downloads at once: an automatic start, the slow-download
  // button listener and the page-wide click interceptor can all react to the same file page. A start
  // for a file that is already in flight, or that started moments ago, is dropped.
  const DOWNLOAD_DEDUPE_WINDOW_MS = 15000;
  const activeDownloads = new Map();

  function claimDownload(fileId, isNMM) {
    if (!fileId) return true;
    const key = `${isNMM ? 'nmm' : 'browser'}:${fileId}`;
    const now = Date.now();
    const previous = activeDownloads.get(key);
    if (previous && (previous.inFlight || now - previous.at < DOWNLOAD_DEDUPE_WINDOW_MS)) return null;
    // A content script orphaned by an extension reload or update keeps its listeners in the page. The
    // DOM is the one thing both copies share, so the claim is also written there.
    const attr = `data-nxtk-claim-${key.replace(/[^a-z0-9]/gi, '-')}`;
    const rootEl = document.documentElement;
    const domAt = Number(rootEl?.getAttribute(attr) || 0);
    if (domAt && now - domAt < DOWNLOAD_DEDUPE_WINDOW_MS) return null;
    rootEl?.setAttribute(attr, String(now));
    const entry = { inFlight: true, at: now };
    activeDownloads.set(key, entry);
    return {
      done(started) {
        entry.inFlight = false;
        entry.at = Date.now();
        if (started) {
          rootEl?.setAttribute(attr, String(entry.at));
        } else {
          activeDownloads.delete(key);
          rootEl?.removeAttribute(attr);
        }
      },
      // The "Vortex didn't open?" hint says to click again: that click must not be dropped as a
      // duplicate of the hand-off that just showed no sign of Vortex. A newer claim is left alone.
      release() {
        if (entry.inFlight || activeDownloads.get(key) !== entry) return;
        activeDownloads.delete(key);
        if (rootEl?.getAttribute(attr) === String(entry.at)) rootEl.removeAttribute(attr);
      }
    };
  }

  let activeStatusToast = null;
  // What the error dialog's "Open file page" and "Use browser download" refer to.
  let lastRunContext = { filePageUrl: '', method: '' };

  // A single file is not worth a question, but when the hand-off shows no sign of reaching Vortex
  // (the browser prompt cancelled or dismissed, nothing took focus), say what to check.
  let singleHandoffSequence = 0;

  // promptGate watches for the browser's own question about this link (NXTK.createNxmPromptGate). The tab must not
  // close, nor Vortex count as opened, while that question may be open: closing the tab took the link with it.
  function watchSingleHandoff(promptGate = null) {
    const wait = NXTK.waitForProtocolHandoff;
    if (typeof wait !== 'function') return Promise.resolve(true);
    let asked = false;
    const asking = {
      onWait: (why) => {
        asked = why === 'asking';
        Logger.info(`Vortex hand-off: ${asked ? 'the browser asks whether to open the link' : 'the page was not in front to see whether the browser asks'}; this tab stays open until that is answered`);
        return () => Logger.info('Vortex hand-off: going on');
      }
    };
    // Discussion #44: another mod manager opens the link without looking like Vortex to the page.
    if (cfg.CheckVortexOpens === false) {
      Logger.info('Vortex hand-off: not checking whether Vortex opened (setting off); the link counts as picked up');
      return Promise.resolve(promptGate?.settled(asking)).then(() => true);
    }
    const sequence = ++singleHandoffSequence;
    let reason = '';
    Logger.info('Vortex hand-off: watching whether Vortex opens');
    const look = () => wait({ timeoutMs: SINGLE_HANDOFF_TIMEOUT_MS, maxMs: SINGLE_HANDOFF_MAX_MS, onResult: (r) => { reason = r; } });
    return (promptGate ? promptGate.opened(look, asking) : look()).then((opened) => {
      if (opened) {
        Logger.info(`Vortex hand-off: Vortex opened (${reason || 'page left'})`);
        NXTK.recordVortexOpenEvent?.('opened');
        return true;
      }
      // A newer hand-off has its own watch. ("Keep open" on the close countdown is not a newer one.)
      if (sequence !== singleHandoffSequence) return false;
      Logger.info(`Vortex hand-off: no sign Vortex opened (${reason || 'no-signal'}); showing the hint`);
      // Keep the tab: closing it would take the hint (and the way to retry) with it.
      cancelScheduledTabClose();
      // Silence is not a failure: Vortex takes no focus when its "Bring Vortex to foreground" setting
      // is off, or when the browser opens nxm:// links without asking, and a page in the background
      // sees nothing at all. Counting those offered a switch to browser downloads while every file
      // was reaching Vortex. Only focus coming back after the prompt, or the user, says it failed.
      const silent = !asked && (!reason || reason === 'no-signal' || reason === 'started-hidden');
      if (!silent) {
        Promise.resolve(NXTK.recordVortexOpenEvent?.('notDetected')).then((next) => {
          if (next && NXTK.shouldOfferBrowserSwitch?.(next)) {
            Logger.info('Vortex hand-off: two in a row with no sign of Vortex; offering browser downloads');
            NexusExt.UI?.offerBrowserSwitch?.();
          }
        }).catch(() => undefined);
      }
      NexusExt.UI?.showNotice?.({
        title: NXTK.t('noticeVortexNotOpenedTitle', null, "Vortex didn't open?"),
        detail: NXTK.t('noticeVortexNotOpenedDetail', null, 'If nothing happened, check that Vortex is installed, set to handle nxm:// links and signed in to the same Nexus account as this browser (and allow the browser prompt), then click the button again.'),
        ms: 12000
      });
      return false;
    });
  }

  const SINGLE_HANDOFF_TIMEOUT_MS = 4000;
  // A blur only counts as "Vortex opened" when focus has not come back for this long: Chrome's own
  // "Open Vortex?" dialog can stay up well past 8 s before it is cancelled.
  const SINGLE_HANDOFF_MAX_MS = NXTK.PROTOCOL_BLUR_OPENED_MS ?? 20000;

  // How long "Sent to Vortex" stays on the button and in the status toast, and "Downloading!" on the button. The
  // reason of a failure stays longer, to be read.
  const SENT_STATE_MS = 2500;
  const ERROR_STATE_MS = 10000;

  // Files this page gave to the browser, to start one again when the browser stops it (showStoppedDownload).
  const startedFiles = new Map();
  let stoppedDialog = Promise.resolve();

  // The worker says when a file started from this tab stops before its end (singleDownloadEnded). The tab can show
  // another mod by then, whose game and mod are not the file's: it is started again only from its own mod's page.
  function showStoppedDownload({ fileId, code, name = '', pageUrl = '' }) {
    const started = startedFiles.get(String(fileId));
    startedFiles.delete(String(fileId));
    started?.claim?.release?.();
    const error = Errors.create(code, { record: false });
    const title = name ? NXTK.t('dlgDownloadStopped', [name], `${name} did not finish downloading`) : '';
    if (!cfg.ShowAlertsOnError) {
      NexusExt.UI?.showStatusToast?.([title, Errors.displayText(error).message].filter(Boolean).join('. '));
      return;
    }
    const onRetry = started && started.modPage === getModPagePath() ? () => runDownload(started.options) : null;
    // A lost connection stops several files: the next one is told when this one's dialog is closed.
    stoppedDialog = stoppedDialog.then(() => NexusExt.UI?.showError?.(error, { title, onRetry, filePageUrl: pageUrl, method: 'browser' })).catch(() => undefined);
  }

  function watchStoppedDownloads() {
    try {
      chrome.runtime.onMessage.addListener((message) => {
        if (message?.type === 'NXT_DOWNLOAD_STOPPED') showStoppedDownload(message);
        return false;
      });
    } catch (_) {
    }
  }

  async function runDownload(given) {
    // Every start goes by the file id: a uid from the modal or the API route is the same file, and was
    // compared with the nxm link's file id as though it were another one.
    const options = { ...given, fileId: toFileId(given?.fileId) };
    const claim = claimDownload(options.fileId, options.isNMM);
    if (!claim) {
      Logger.info(`Ignored a duplicate start for file ${options?.fileId}.`);
      return false;
    }
    let started = false;
    try {
      started = await runDownloadOnce({ ...options, claim });
      if (started && !options.isNMM) startedFiles.set(String(options.fileId), { options, claim, modPage: getModPagePath() });
      return started;
    } finally {
      // claimDownload answers a bare `true` for a start with no file id, which has nothing to settle.
      claim.done?.(started);
    }
  }

  async function runDownloadOnce(options) {
    let handoffVerdict = Promise.resolve(true);
    const {
      button = null,
      fileId,
      isNMM,
      href,
      openFilePageOnNoUrl = false,
      closeTabAfterStart = false
    } = options;
    const automaticRoute = isNMM && !button && closeTabAfterStart;
    const attemptId = beginDownloadAttempt();
    // Separate the page lifetime from individual clicks: different files may be requested together,
    // while every pending lookup from a page that was left must stop before handing its link off.
    const navigationId = downloadNavigationSequence;
    const navigationKey = location.origin + location.pathname + location.search;
    const modPageId = modPageSequence;
    const modPage = getModPagePath();
    const isCurrentPage = button
      ? () => modPageId === modPageSequence && modPage === getModPagePath()
      : () => navigationId === downloadNavigationSequence
        && navigationKey === location.origin + location.pathname + location.search;
    try {
      const page = new URL(href || location.href, location.href);
      lastRunContext = { filePageUrl: NXTK.isSafeNexusPageUrl(page.href) ? page.href : '', method: isNMM ? 'vortex' : 'browser' };
    } catch (_) {
      lastRunContext = { filePageUrl: '', method: isNMM ? 'vortex' : 'browser' };
    }
    if (button) button._nxtkRunContext = lastRunContext;

    NXTK.setActivity?.({
      trigger: button ? 'manual' : 'automatic',
      method: isNMM ? 'vortex' : 'browser',
      fileId: String(fileId || ''),
      autoClose: !!(closeTabAfterStart && cfg.AutoCloseTab && isNMM),
      fallbackActive: isNativeFallbackActive()
    });

    // The attempt's stages in the debug log: one line for each that ends, with the time since the click. Its own id:
    // another file can be asked for before this one is done.
    const clickedAt = Date.now();
    const run = NXTK.attemptId?.();
    const step = (stage, text, more = {}) => NXTK.noteStep?.({ run, stage, ms: Date.now() - clickedAt, dest: isNMM ? 'vortex' : 'browser',
      text: `file ${fileId || '?'}${text}`, ...more });
    const fail = (cause, { retry = true } = {}) => {
      const failure = Errors.normalize(cause);
      step('failed', ` failed: ${failureText(failure)}`, { level: 'error' });
      handleError(button, failure, retry ? { onRetry: () => runDownload(options) } : {});
      return false;
    };

    const loginError = Auth?.getDocumentLoginError?.(document, 'Starting download');
    if (loginError) return fail(loginError);

    // Feedback on the click itself: the hand-off needs one request before Vortex can be asked.
    if (button) setButtonState(button, 'waiting', isNMM ? NXTK.t('btnStateSendingVortex', null, 'Sending to Vortex…') : '');
    Logger.debug('fileId', fileId, 'isNMM', isNMM);
    // Also announced in a status toast: visible (and read out) even where the control's own label
    // cannot be changed.
    // Every Vortex hand-off gets it, including the single-file page's auto-start ("Auto NMM"), which
    // has no button to label: a click that lands on ?file_id=…&nmm=1 runs that path.
    const statusToast = isNMM
      ? NexusExt.UI?.showStatusToast?.(NXTK.t('btnStateSendingVortex', null, 'Sending to Vortex…'))
      : null;
    if (statusToast) {
      activeStatusToast = statusToast;
      if (button) button._nxtkStatusToast = statusToast;
    }
    if (isNMM) {
      Logger.info(`Vortex hand-off: showing "Sending to Vortex…" (${[button ? 'button' : '', statusToast ? 'toast' : ''].filter(Boolean).join(' + ') || 'nothing to show it on'})`);
    }

    // The page this file was asked for on is gone: the attempt ends here, with nothing said on the next page.
    const pageLeft = () => {
      if (isCurrentPage()) return false;
      step('left', ': the page was left, nothing was started', { level: 'warn' });
      statusToast?.dismiss();
      restoreButtonState(button);
      return true;
    };

    let result;
    try {
      // Automatic starts may try the native route once per file in this tab. The durable marker is
      // written before navigating, so a route returning here cannot start another automatic loop.
      const autoRoute = automaticRoute ? nativeVortexAttempt(fileId) : null;
      result = await getDownloadUrl({ fileId, gameId: getGameId(), isNMM, href,
        onStep: (stage, text, ms) => step(stage, `: ${text}`, { ms }),
        canOpenRoute: isNMM && (!!button || (autoRoute?.available && !autoRoute.attempted)) });
    } catch (cause) {
      result = { url: null, error: Errors.fromException(cause, { context: 'Resolving download link' }) };
    }
    if (pageLeft()) return false;
    let error = result?.error || (!result?.url ? Errors.create(isNMM ? 'no_nmm_link' : 'no_download_url') : null);
    if (error) {
      error = Errors.normalize(error);
      if (error.code === 'cloudflare') {
        if (attemptId !== downloadAttemptSequence) {
          step('left', ': a browser check, and a newer download took over', { level: 'warn' });
          restoreButtonState(button);
          return false;
        }
        if (activateCloudflareFallback({ button, fileId, isNMM, href })) {
          step('challenge', ': a browser check, left to the person on Nexus\'s page', { level: 'warn' });
          return false;
        }
      }
      const shouldOpenFilePage = openFilePageOnNoUrl && !isNMM && href
        && error.code === 'no_download_url' && isDifferentPage(href)
        && !!getModPagePath(href);
      if (shouldOpenFilePage) {
        if (!NXTK.isSafeNexusPageUrl(new URL(href, location.href).href)) {
          return fail(Errors.create('unsafe_download_url', {
            context: 'Opening file page',
            technicalMessage: 'rejected: not a Nexus Mods page URL'
          }), { retry: false });
        }
        step('page', ': no link, its page is opened instead', { level: 'warn' });
        if (button) setButtonState(button, 'waiting', NXTK.t('btnStateOpeningPage', null, 'Opening file page...'));
        location.assign(href);
        return false;
      }
      fail(error);
      releaseToNativeControl(button, fileId, error, isNMM);
      return false;
    }
    if (result.viaRoute && attemptId !== downloadAttemptSequence) {
      step('left', ': a newer download took over, its download route was not opened', { level: 'warn' });
      statusToast?.dismiss();
      restoreButtonState(button);
      return false;
    }

    if (button) setButtonState(button, isNMM ? 'waiting' : 'downloading', isNMM ? NXTK.t('btnStateSendingVortex', null, 'Sending to Vortex…') : '');
    let finalUrl = null;
    try {
      finalUrl = result.viaRoute ? fileRouteFor(result.url, fileId) : await normalizeDownloadUrl(result.url, isNMM);
    } catch (cause) {
      return pageLeft() ? false : fail(Errors.fromException(cause, { context: 'Validating download link' }));
    }
    if (pageLeft()) return false;
    if (!finalUrl) {
      const missing = Errors.create(isNMM ? 'no_nmm_link' : 'no_download_url');
      fail(missing);
      releaseToNativeControl(button, fileId, missing, isNMM);
      return false;
    }

    // A route is not a Vortex link: fileRouteFor has checked it is this file's, on this Nexus site.
    const verdict = result.viaRoute ? { ok: true } : NXTK.validateDownloadTarget(finalUrl, { method: isNMM ? 0 : 1 });
    if (!verdict.ok) {
      const unsafe = Errors.create('unsafe_download_url', {
        context: 'Validating download target',
        technicalMessage: `rejected: ${verdict.detail} | method=${isNMM ? 'vortex' : 'browser'}`
      });
      fail(unsafe, { retry: false });
      releaseToNativeControl(button, fileId, unsafe, isNMM);
      return false;
    }
    // Vortex hands a link only to the download waiting for that file: a link for another file would
    // start a separate download there and leave that one waiting.
    if (isNMM && fileId && !result.viaRoute && DownloadParser.nxmFileId(finalUrl) !== toFileId(fileId)) {
      const wrongFile = Errors.create('no_nmm_link', {
        context: 'Checking the Vortex link',
        technicalMessage: 'the nxm link names another file',
        fileIdentity: { expectedId: toFileId(fileId), receivedId: DownloadParser.nxmFileId(finalUrl) }
      });
      fail(wrongFile);
      releaseToNativeControl(button, fileId, wrongFile, isNMM);
      return false;
    }
    if (isNMM) {
      if (result.viaRoute) Logger.info('Vortex hand-off: opening the download route as the click would have; Nexus sends it on to Vortex');
      if (result.viaRoute && automaticRoute && !rememberNativeVortexAttempt(fileId)) {
        step('skipped', ': its download route opens by itself only once in a tab', { level: 'warn' });
        allowNativeDownload(fileId, true);
        statusToast?.dismiss();
        return false;
      }
      const promptGate = NXTK.createNxmPromptGate?.();
      try {
        promptGate?.sent();
        location.assign(finalUrl);
      } catch (cause) {
        return fail(Errors.fromException(cause, { context: 'Sending link to Vortex' }));
      }
      step('hand-off', result.viaRoute ? ': Nexus\'s download route opened' : ': link sent to Vortex');
      statusToast?.update(NXTK.t('toastSentToVortex', null, 'Sent to Vortex'), SENT_STATE_MS);
      Logger.info('Vortex hand-off: link sent, showing "Sent to Vortex"');
      handoffVerdict = watchSingleHandoff(promptGate);
      handoffVerdict.then((opened) => { if (!opened) options.claim?.release?.(); }, () => undefined);
      if (button) setButtonState(button, 'sent');
    } else {
      const managed = await startManagedFileDownload(finalUrl, fileId, isCurrentPage, run);
      if (!managed.started) {
        if (pageLeft()) return false;
        const jdFailure = ['jdownloader_unreachable', 'jdownloader_permission'].includes(managed.reason);
        return fail(Errors.create(jdFailure ? managed.reason : 'request_failed', {
          context: jdFailure ? 'Sending link to JDownloader' : 'Starting browser download',
          technicalMessage: jdFailure ? '' : `chrome.downloads did not start the resolved file | worker: ${managed.reason}`
        }));
      }
      step('start', managed.jdownloader ? ': given to JDownloader' : ': given to the browser', managed.jdownloader ? { dest: 'jdownloader' } : {});
      if (managed.jdownloader) {
        restoreButtonState(button);
        if (isCurrentPage()) NexusExt.UI?.showStatusToast?.(NXTK.t('toastSentToJDownloader', null, 'Sent to JDownloader'));
        return true;
      }
      if (managed.remindFileNames && isCurrentPage()) remindFileNames();
    }
    globalThis.NXTK?.bumpTotalDownloads?.();
    if (closeTabAfterStart && cfg.AutoCloseTab && isNMM && attemptId === downloadAttemptSequence
      && !isExtraTabForThisFile()) {
      Logger.info('Not closing this tab: it showed another page before this file (issue #45).');
    } else if (closeTabAfterStart && cfg.AutoCloseTab && isNMM && attemptId === downloadAttemptSequence) {
      const closeDelay = NXTK.normalizeSetting('CloseTabDelay', Number(cfg.CloseTabDelay))
        ?? NXTK.DEFAULTS.CloseTabDelay;
      // The tab closes only once the watch says Vortex opened: closing earlier would take the
      // "Vortex didn't open?" hint (and its debug line) with it.
      const closeNow = async () => {
        closeTabTimer = null;
        closeTabToast = null;
        const stillHere = () => attemptId === downloadAttemptSequence && isCurrentPage();
        if (!stillHere()) return;
        const opened = await handoffVerdict;
        if (!opened || !stillHere()) return;
        NXTK.flushDebugLog?.();
        safeSendMessage({ type: 'CLOSE_TAB' });
      };

      if (NexusExt.UI?.showCloseCountdown && closeDelay >= 1000) {
        statusToast?.dismiss();
        closeTabToast = NexusExt.UI.showCloseCountdown({
          ms: closeDelay,
          onDone: closeNow,
          onCancel: () => {
            closeTabToast = null;
            invalidateDownloadAttempts();
            Logger.info('Tab close cancelled — leaving this page open.');
          }
        });
      } else {
        closeTabTimer = setTimeout(closeNow, closeDelay);
      }
    }
    return true;
  }

  function attachClickInterceptor() {
    async function handleDownload(btn, fileId, isNMM, href) {
      if (!isNMM && sendToLargeFileChoice(fileId)) return;
      return runDownload({
        button: btn,
        fileId,
        isNMM,
        href,
        openFilePageOnNoUrl: true
      });
    }

    const OWN_UI_SELECTOR = `.nxtk-close-toast, .nxtk-modal-backdrop, .nxtk-modal, #nxtk-extension-root, #nxtk-dropdown-portal, #nxtk-settings-fab, [${RD_UI_ATTR}]`;
    const IGNORE_ANCESTORS = 'nav, .nav, .pagination, .comment-container, .comment-content, .forum-post, .header-nav, .search-results, .nxtk-deck';

    // Registered on window in the capture phase: it runs before any handler Nexus puts on the page,
    // its shadow roots or the button itself, so when the extension takes a click Nexus never sees it
    // (one owner per click: no native download racing the extension's).
    window.addEventListener('click', async function (event) {
      if (!isModPage()) return;
      if (isNativeFallbackActive()) return;
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
      // The extension's own UI (toasts with "Keep open", dialogs, the deck) is never a Nexus download.
      if (path.some((node) => node?.closest && node.matches?.(OWN_UI_SELECTOR))) return;
      noteFileClick(path);
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;

      if (cfg.SkipRequirements && path.length) {
        const modal = path.find((node) => DOWNLOAD_MODAL_TAGS.has(node?.tagName));
        if (modal) {
          const modalButton = path.find(node => node && (node.tagName === 'BUTTON' || node.tagName === 'A'));
          // Only the modal's download buttons are taken. Close, Cancel and anything else is left to Nexus,
          // which used to be swallowed here and started a download instead of closing the dialog.
          if (modalButton && isModalDownloadAction(modalButton)) {
            const isNMMModal = classifyDownloadControl(modalButton) === 'nmm'
              || hrefWantsNmm(modalButton.href || modalButton.getAttribute?.('href'));
            const modalHref = resolveModalHref(modal, modalButton, isNMMModal);

            if (modalHref && !shouldPassThroughToNative(fileIdFromHref(modalHref), isNMMModal)) {
              event.preventDefault();
              event.stopImmediatePropagation();
              handleDownload(modalButton, fileIdFromHref(modalHref), isNMMModal, modalHref)
                .catch((cause) => handleError(
                  modalButton,
                  Errors.fromException(cause, { context: 'Starting modal download' })
                ));
              return;
            }
          }
        }
      }

      // The first link or button on the click's path, shadow DOM included (event.target is retargeted
      // to the shadow host, which hid links inside Nexus's file cards from this check).
      const element = path.find((node) => node?.tagName === 'A' || node?.tagName === 'BUTTON')
        || event.target?.closest?.('a,button');
      if (!element) return;
      if (element.closest(IGNORE_ANCESTORS)) return;
      const linkHref = element.href || element.getAttribute('href') || '';
      if (!linkHref) {
        // Nexus's newer file cards render "Mod manager download" / "Manual download" as plain buttons
        // that open the requirements modal in script. With Skip requirement screens on, those are taken
        // the same way a link is, so the requirements step is skipped for Vortex as well as manual.
        const synthesized = cfg.SkipRequirements ? hrefForHreflessControl(element, path) : null;
        if (!synthesized || shouldPassThroughToNative(synthesized.fileId, synthesized.isNMM)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        handleDownload(element, synthesized.fileId, synthesized.isNMM, synthesized.href)
          .catch((cause) => handleError(
            element,
            Errors.fromException(cause, { context: 'Starting download' })
          ));
        return;
      }
      if (!isOwnDownloadLink(linkHref)) return;
      const fileId = fileIdFromHref(linkHref);
      if (!fileId) return;
      const isNMM = hrefWantsNmm(linkHref) || matchesAny(element, 'modManagerControl');
      if (shouldPassThroughToNative(fileId, isNMM)) return;
      const hasRequirements = linkHref.includes('ModRequirementsPopUp') || linkHref.includes('tab=requirements');
      if (hasRequirements && !cfg.SkipRequirements) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      handleDownload(element, fileId, isNMM, linkHref)
        .catch((cause) => handleError(
          element,
          Errors.fromException(cause, { context: 'Starting download' })
        ));
    }, true);

    // The card whose Slow download last opened Nexus's standard-or-resumable question. Nexus draws the
    // question in the card or, live on 2026-11-01, in the page's own #next-shadow-root, outside every card:
    // there a click on its Standard download has no card on its path, and went past the extension to
    // Nexus's own download (the browser's folder, no .meta). Its answers belong to the card that asked.
    let questionCard = null;
    function cardOfQuestion(path) {
      const card = path.find((node) => node?.tagName === 'MOD-FILE-DOWNLOAD');
      if (card) return card;
      const portal = document.getElementById('next-shadow-root');
      if (!portal || !path.includes(portal)) return null;
      return questionCard?.isConnected ? questionCard : getCurrentNativeDownloadHost(getCurrentFileId(), false);
    }

    // The slow-download button, taken the same way: before Nexus's own listener on it can start the
    // native download alongside the extension's.
    window.addEventListener('click', (event) => {
      if (!isFilePage() || isNativeFallbackActive()) return;
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
      const slowButton = path.find((node) => node?.tagName === 'BUTTON'
        && (boundSlowButtons.has(node) || node.id === 'slowDownloadButton'));
      if (!slowButton) return;
      // On a large file this button opens Nexus's standard-or-resumable chooser; its answer is taken below.
      const host = path.find((node) => node?.tagName === 'MOD-FILE-DOWNLOAD');
      if (offersResumableChoice(host)) {
        questionCard = host;
        Logger.info('Large file: leaving the standard-or-resumable choice to Nexus.');
        watchForLargeFileChooser(host);
        return;
      }
      handleSlowDownloadClick(slowButton, event)
        .catch((cause) => handleError(
          slowButton,
          Errors.fromException(cause, { context: 'Starting slow download' })
        ));
    }, true);

    // The chooser's Standard download, and "direct download" under a resumable download's progress, ask
    // for the plain download the slow-download button gives, so the extension starts it the same way.
    // Resumable download, Pause, Resume and Cancel stay with Nexus.
    window.addEventListener('click', (event) => {
      if (!isFilePage() || isNativeFallbackActive()) return;
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
      // The extension's own panel and question handle their buttons themselves.
      if (path.some((node) => node?.hasAttribute?.(RD_UI_ATTR))) return;
      const host = cardOfQuestion(path);
      const control = host && path.find((node) => node?.tagName === 'BUTTON');
      const choice = largeFileChoiceOf(control) || (isDirectDownloadControl(control) ? 'direct' : '');
      if (!choice) return;
      const fileId = fileIdFromNode(host) || getCurrentFileId();
      if (choice === 'resumable') {
        Logger.info(`File ${fileId}: resumable download chosen; Nexus downloads it in this tab.`);
        return;
      }
      if (!fileId || shouldPassThroughToNative(fileId, false)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (choice === 'direct') {
        startDirectInstead(host, fileId);
        return;
      }
      closeLargeFileChooser(control);
      // The card's own button shows the progress, as it does for a small file.
      const button = host.shadowRoot ? findSlowDownloadButtons(host.shadowRoot, { includeBound: true })[0] || null : null;
      runDownload({ button, fileId, isNMM: false, href: location.href })
        .catch((cause) => handleError(
          button,
          Errors.fromException(cause, { context: 'Starting standard download' })
        ));
    }, true);

    // Which file the user last clicked a control for. The requirements modal that click opens is for
    // that file, so the modal may only ever download that file id.
    let lastFileClick = { id: '', at: 0 };
    function noteFileClick(path) {
      // A click inside the modal is the modal's own button; it must not replace the file it is for.
      if (path.some((node) => DOWNLOAD_MODAL_TAGS.has(node?.tagName))) return;
      for (const node of path) {
        const href = node?.tagName === 'A' ? node.href || node.getAttribute?.('href') || '' : '';
        const id = fileIdFromNode(node) || (href && isOwnDownloadLink(href) ? fileIdFromHref(href) : '');
        if (/^\d{1,12}$/.test(String(id || ''))) {
          lastFileClick = { id: String(id), at: Date.now() };
          return;
        }
      }
    }
    function recentlyClickedFileId() {
      return Date.now() - lastFileClick.at < FILE_CLICK_MEMORY_MS ? lastFileClick.id : '';
    }
    function isModalDownloadAction(button) {
      if (isDismissControl(button)) return false;
      const href = button.href || button.getAttribute?.('href') || '';
      if (href && isOwnDownloadLink(href)) return true;
      // The window also lists the mods the file needs: their links open those mods, whatever they are called.
      if (/^https?:/i.test(href) && !isThisModPage(href)) return false;
      if (classifyDownloadControl(button)) return true;
      return textIs(controlLabel(button), 'downloadWord', ['download']);
    }

    // A file id for a control with no href: from its host element, or from the page's own file_id.
    function hrefForHreflessControl(element, path) {
      const kind = classifyDownloadControl(element);
      if (!kind) return null;
      let fileId = '';
      for (const node of path) {
        fileId = fileIdFromNode(node);
        if (fileId) break;
      }
      // The component's modal names the file too, and its own signed API link when there is one.
      const modal = downloadModalFor(path);
      if (!fileId) fileId = fileIdFromNode(modal);
      if (!fileId) fileId = String(new URLSearchParams(location.search).get('file_id') || '');
      if (!/^\d{1,12}$/.test(fileId)) return null;
      const page = getModPagePath();
      if (!page) return null;
      const isNMM = kind === 'nmm';
      const modalFile = fileJsonOf(modal);
      const picked = modalFile ? pickModalHref({ modalFileId: fileId, linksJson: JSON.stringify(modalFile), isNMM, base: page }) : '';
      return { fileId, isNMM, href: picked || `${page}?tab=files&file_id=${fileId}${isNMM ? '&nmm=1' : ''}` };
    }

    function resolveModalHref(modal, modalButton, isNMMModal) {
      return pickModalHref({
        modalFileId: fileIdFromNode(modal) || recentlyClickedFileId(),
        buttonHref: modalButton.href || modalButton.getAttribute?.('href') || '',
        linksJson: modal.getAttribute('download-links') || modal.getAttribute('file'),
        isNMM: isNMMModal
      });
    }
  }

  const FILE_CLICK_MEMORY_MS = 2 * 60 * 1000;

  // The link a requirements-modal button may follow. Only a link for the file the modal is about is
  // accepted: the modal's download-links can name another file of the mod (its main file), which made
  // "Download mod file" fetch the main file instead of the one clicked. When the file cannot be pinned
  // down the click is left to Nexus (empty result), never guessed.
  function pickModalHref({ modalFileId = '', buttonHref = '', linksJson = '', isNMM = false, base = '' }) {
    const expected = toFileId(modalFileId);
    let links = null;
    if (linksJson) {
      try {
        links = JSON.parse(decodeDownloadUrlValue(linksJson));
      } catch (err) {
        Logger.warn('Failed to parse download modal links:', err);
      }
    }
    const candidates = (isNMM
      ? [links?.vortexDownloadUrl, links?.nmmDownloadUrl, links?.downloadUrl, buttonHref]
      : [links?.downloadUrl, buttonHref]).filter(Boolean).map(String);
    for (const candidate of candidates) {
      let id = '';
      try {
        const url = new URL(candidate, location.href);
        id = toFileId(url.pathname.match(/\/api\/files\/(\d+)/)?.[1] || url.searchParams.get('file_id') || url.searchParams.get('id'));
      } catch (_) {
        id = '';
      }
      if (expected ? id === expected : !!id) return candidate;
    }
    if (!expected) return '';
    const page = base || getModPagePath() || `${location.origin}${normalizeModPathname(location.pathname)}`;
    return `${page}?tab=files&file_id=${expected}${isNMM ? '&nmm=1' : ''}`;
  }

  function normalizeText(value) {
    return String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  const SHADOW_HOST_SELECTOR = 'mod-file-download, mod-download-buttons, mod-download-modal, download-modal';

  function getSearchRoots(root = document) {
    const roots = [root];
    if (typeof root.querySelectorAll !== 'function') return roots;
    const seen = new Set(roots);
    const queue = [root];

    while (queue.length) {
      const currentRoot = queue.shift();
      if (typeof currentRoot.querySelectorAll !== 'function') continue;
      for (const host of currentRoot.querySelectorAll(SHADOW_HOST_SELECTOR)) {
        const shadowRoot = host.shadowRoot;
        if (!shadowRoot || seen.has(shadowRoot)) continue;
        seen.add(shadowRoot);
        roots.push(shadowRoot);
        queue.push(shadowRoot);
      }
    }

    return roots;
  }

  function findSlowDownloadButtons(root, { includeBound = false } = {}) {
    // Nexus relabels the same button, so anything not yet bound has to be re-read each pass.
    const selector = includeBound ? 'button' : 'button:not([data-nxtk-slow-bound])';
    const buttons = Array.from(root.querySelectorAll(selector));
    return buttons.filter((button) => {
      const Sel = globalThis.NexusSelectors;
      const buttonText = normalizeText(button.textContent);
      // Nexus's id says what the button is in any language. A label with a number in it still counts down.
      if (button.id === 'slowDownloadButton' && buttonText && !/\p{N}/u.test(buttonText)) return true;
      const isSlow = Sel ? Sel.textMatches(buttonText, 'slowDownload') : buttonText.includes('slow download');
      if (!isSlow) return false;
      if (button.id === 'slowDownloadButton') return true;

      const cardText = normalizeText(button.closest('div,section,article')?.textContent);
      return Sel
        ? Sel.textMatches(cardText, 'slowCardHint')
        : (cardText.includes('wait more')
          || cardText.includes('delay before each download')
          || cardText.includes('throttled downloads'));
    });
  }

  function startNativeFallbackIfReady() {
    if (!isNativeFallbackActive() || !nativeFallbackAutoStartPending
      || nativeFallbackAutoStarted) return;
    if (isCloudflareChallengeDocument()) return;

    const fileId = getCurrentFileId();
    if (typeof nativeFallbackIsNMM === 'boolean'
      && !currentNativeMethodMatches(nativeFallbackIsNMM, fileId)) return;

    const host = getCurrentNativeDownloadHost(fileId, nativeFallbackIsNMM);
    const roots = host?.shadowRoot ? getSearchRoots(host.shadowRoot) : getSearchRoots(document);
    const button = host?.shadowRoot?.querySelector('#slowDownloadButton')
      || roots.flatMap((root) => Array.from(root.querySelectorAll(
        '#slowDownloadButton, button[data-nxtk-slow-bound]'
      )))[0]
      || roots
        .flatMap((root) => findSlowDownloadButtons(root, { includeBound: true }))[0];
    if (!button || button.disabled) return;

    nativeFallbackAutoStarted = true;
    cancelFallbackWatchdog();
    setStoredCloudflareAutoStartPending(false);
    restoreButtonState(button);
    NXTK.setActivity?.({
      trigger: 'fallback',
      method: 'native',
      fileId: String(fileId || ''),
      fallbackActive: true
    });
    Logger.info('Starting the native Nexus download after the Cloudflare fallback.');
    Promise.resolve().then(() => {
      if (!isNativeFallbackActive() || !button.isConnected) {

        nativeFallbackAutoStarted = false;
        setStoredCloudflareAutoStartPending(true);
        armFallbackWatchdog();
        return;
      }
      button.click();
      const card = button.getRootNode?.()?.host || host;
      if (offersResumableChoice(card)) answerLargeFileChooser(card);
    }).catch((cause) => {
      nativeFallbackAutoStarted = false;
      setStoredCloudflareAutoStartPending(true);
      armFallbackWatchdog();
      Logger.warn('Could not start the native Nexus download:', cause);
    });
  }

  async function handleSlowDownloadClick(button, event) {
    const params = new URLSearchParams(location.search);
    const fileId = params.get('file_id');

    const isNMM = wantsVortexHandoff(params);
    if (!fileId || shouldPassThroughToNative(fileId, isNMM)) return;

    event.preventDefault();
    event.stopImmediatePropagation();

    return runDownload({ button, fileId, isNMM, href: location.href });
  }

  function wantsVortexHandoff(params) {
    return params.get('nmm') === '1';
  }

  function isFilePage() {
    return isModPage() && location.search.includes('file_id');
  }

  // Nexus re-renders the card and can drop the data attribute while keeping the same element; the
  // WeakSet makes sure one button never gets a second listener (which started the file twice).
  const boundSlowButtons = new WeakSet();

  function setupSlowDownloadIntercept() {
    syncResumableCards();
    if (isNativeFallbackActive()) {
      startNativeFallbackIfReady();
      return;
    }

    const roots = getSearchRoots(document);
    for (const root of roots) {
      const slowDownloadButtons = findSlowDownloadButtons(root);
      for (const slowDownloadBtn of slowDownloadButtons) {
        // Marked only; the click itself is taken by the window capture listener in
        // attachClickInterceptor, ahead of Nexus's own listener on the button.
        slowDownloadBtn.dataset.nxtkSlowBound = '1';
        boundSlowButtons.add(slowDownloadBtn);
      }
    }
  }

  // Nexus's resumable downloads, in the extension's look. On a large file's card Nexus's panel (progress,
  // Pause/Resume/Cancel, "direct download") is hidden and the extension's panel stands in its place; its
  // buttons press Nexus's, which keeps the download Nexus's own. A state the extension does not draw (an
  // error, with Recover and Restart) shows Nexus's panel again. Every card also gets the file's line in the
  // extension's look, and a large file's card its standard-or-resumable question. Each card's shadow root is
  // watched by its own observer: the page-wide one cannot see inside it.
  const resumableCards = new WeakMap();

  function syncResumableCards() {
    dressPageSignInBox();
    for (const root of getSearchRoots(document)) {
      for (const host of root.querySelectorAll('mod-file-download')) {
        if (resumableCards.has(host) || !host.shadowRoot) continue;
        const entry = { card: null, parts: null, key: '', autoResumed: false, scheduled: false, fileRow: null };
        resumableCards.set(host, entry);
        hideCardUpsells(host);
        if (typeof MutationObserver === 'function') {
          new MutationObserver(() => {
            if (entry.scheduled) return;
            entry.scheduled = true;
            setTimeout(() => renderCard(host, entry), 30);
          }).observe(host.shadowRoot, { childList: true, subtree: true, characterData: true });
        }
        renderCard(host, entry);
      }
    }
  }

  function renderCard(host, entry) {
    entry.scheduled = false;
    ensureRdStyle(host.shadowRoot);
    renderFileRow(host, entry);
    const panel = nexusPanelOf(host)?.panel;
    // Nexus's panel is one box in a wrapper.
    dressNexusBoxes(host.shadowRoot, 'nxtk-nexus-panel', [panel?.children.length === 1 ? panel.firstElementChild : panel]);
    dressNexusBoxes(host.shadowRoot, 'nxtk-nexus-gate', signInBoxesIn(host.shadowRoot));
    if (!offersResumableChoice(host)) return;
    skipNexusCountdown(host);
    renderLargeFileChooser(host);
    renderResumableCard(host, entry);
  }

  // What the extension draws in a card is styled from one sheet in each shadow root it is drawn in; the
  // page's extension stylesheet does not reach inside.
  function ensureRdStyle(root) {
    if (!root || root.querySelector('style[data-nxtk-rd]')) return;
    const style = document.createElement('style');
    style.dataset.nxtkRd = '1';
    style.textContent = RD_CARD_CSS;
    (root.head || root).append(style);
  }

  // Two boxes of Nexus's own get the extension's look: the panel of a download under way, and the sign-in box a
  // signed-out visitor gets. Each is told by what is in it and marked with a class of ours, and the mark goes
  // when the box says something else. Rules on Nexus's utility classes also caught its other boxes: requirements,
  // permissions, notices.
  function dressNexusBoxes(root, mark, boxes) {
    for (const box of root.querySelectorAll(`.${mark}`)) if (!boxes.includes(box)) box.classList.remove(mark);
    for (const box of boxes) {
      if (box?.tagName !== 'DIV' || box.classList.contains(mark)) continue;
      ensureRdStyle(root.getRootNode());
      box.classList.add(mark);
    }
  }

  // An icon with a sentence, and under it a link to register.
  function signInBoxesIn(root) {
    return Array.from(root.querySelectorAll('a[href^="https://users.nexusmods.com/register"]'), (link) => link.parentElement?.parentElement)
      .filter((box) => Array.from(box?.children || []).some((row) => Array.from(row.children).some((part) => part.matches('svg + p'))));
  }

  function dressPageSignInBox() {
    const section = document.getElementById('section');
    if (section) dressNexusBoxes(section, 'nxtk-nexus-gate', signInBoxesIn(section));
  }

  function rdEl(tag, className, text = '') {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function rdFileIcon() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4');
    svg.append(path);
    return svg;
  }

  // The file's name and its size as Nexus writes it ("753.6MB" reads "753.6 MB"), from the card's attributes.
  function buildFileLine(host, className) {
    const line = rdEl('div', className);
    const icon = rdEl('span', 'nxtk-rd-file-icon');
    icon.append(rdFileIcon());
    // A long name is cut short to fit; the whole of it shows on hover.
    const name = rdEl('span', 'nxtk-rd-file-name', host.getAttribute('filename') || '');
    name.title = name.textContent;
    line.append(icon, name);
    const size = String(host.getAttribute('filesize') || '').trim().replace(/^([\d.,]+)\s*([KMGT]?B)$/i, '$1 $2');
    if (size) line.append(rdEl('span', 'nxtk-rd-file-size', size));
    return line;
  }

  // Nexus's line above the download options names the file: the part of #download-section whose text
  // starts with the card's filename. It is hidden, not removed, so React keeps its own.
  function nexusFileRowOf(host) {
    const name = normalizeText(host.getAttribute('filename'));
    if (!name) return null;
    for (const child of host.shadowRoot?.querySelector('#download-section')?.children || []) {
      if (child.hasAttribute(RD_UI_ATTR) || child.id === 'upsell-cards') continue;
      if (normalizeText(child.textContent).startsWith(name)) return child;
    }
    return null;
  }

  // With "Hide ads and Premium panels" on, Nexus's Slow download, a free account's only button, is in the
  // Free/Premium cards the extension hides (SHADOW_UPSELL_CSS): the file's page showed no way to download
  // when nothing started by itself (QA 2026-11-01). The file line gets a Download button in its place that
  // presses Nexus's, so a large file still gets Nexus's question and any other file the extension's start.
  function hiddenSlowDownloadOf(host) {
    if (!cfg.HidePremiumUpsells || !host.shadowRoot) return null;
    return findSlowDownloadButtons(host.shadowRoot, { includeBound: true })
      .find((button) => button.closest('#upsell-cards')) || null;
  }

  function syncFileRowDownload(host, line) {
    const shown = line.querySelector('.nxtk-rd-file-download');
    if (!hiddenSlowDownloadOf(host)) {
      shown?.remove();
      return;
    }
    if (shown) return;
    const button = rdEl('button', 'nxtk-rd-file-download', NXTK.t('rdBtnDownload', null, 'Download'));
    button.type = 'button';
    // Nexus's button as it is at the click: React may have drawn it again since.
    button.addEventListener('click', () => hiddenSlowDownloadOf(host)?.click());
    line.append(button);
  }

  function renderFileRow(host, entry) {
    const row = host.isConnected ? nexusFileRowOf(host) : null;
    if (!row) {
      entry.fileRow?.remove();
      return;
    }
    ensureRdStyle(host.shadowRoot);
    if (!entry.fileRow) {
      entry.fileRow = buildFileLine(host, 'nxtk-rd-file');
      entry.fileRow.setAttribute(RD_UI_ATTR, '');
    }
    syncFileRowDownload(host, entry.fileRow);
    if (entry.fileRow.nextElementSibling !== row) row.before(entry.fileRow);
    if (row.style.display !== 'none') row.style.display = 'none';
  }

  // Nexus's standard-or-resumable question, in the extension's look. The extension's panel is drawn inside
  // Nexus's dialog, beside Nexus's hidden panel, so the dialog keeps its focus trap and Escape. Each answer
  // presses Nexus's own button in the same click, which keeps the gesture Nexus's file picker needs.
  const RESUMABLE_HELP_URL = 'https://help.nexusmods.com/article/170-resumable-downloads';

  function nexusChooserOf(host) {
    for (const root of cardRoots(host)) {
      for (const content of root.querySelectorAll('.nxm-modal-content')) {
        if (!content.closest(`[${RD_UI_ATTR}]`) && textIs(controlLabel(content), 'largeFileChooser', ['resumable download'])) return content;
      }
    }
    return null;
  }

  function renderLargeFileChooser(host) {
    const content = nexusChooserOf(host);
    const dialog = content?.parentElement;
    if (!dialog) return;
    if (content.style.display !== 'none') content.style.display = 'none';
    if (Array.from(dialog.children).some((child) => child.classList.contains('nxtk-rd-ask'))) return;
    ensureRdStyle(dialog.getRootNode());
    dialog.setAttribute('data-nxtk-ask', '');
    const { ask, first } = buildLargeFileChooser(host);
    content.after(ask);
    first.focus({ preventScroll: true });
  }

  // The question may be drawn outside the card (see cardRoots), where the card's observer does not see it.
  function watchForLargeFileChooser(host) {
    for (const delay of [0, 80, 250, 600]) setTimeout(() => renderLargeFileChooser(host), delay);
  }

  function buildLargeFileChooser(host) {
    // Nexus's dialog as it is at the click: React may have drawn its panel again since.
    const press = (find, what) => {
      const content = nexusChooserOf(host);
      const target = content && find(content);
      if (target) target.click();
      else Logger.warn(`Large file: Nexus's question shows no ${what} button any more.`);
    };
    const answer = (choice) => press((content) => Array.from(content.querySelectorAll('button'))
      .find((button) => largeFileChoiceOf(button) === choice), choice);
    const title = NXTK.t('rdAskTitle', null, 'Download this large file');
    const ask = rdEl('div', 'nxtk-rd-ask');
    ask.setAttribute(RD_UI_ATTR, '');
    ask.setAttribute('role', 'group');
    ask.setAttribute('aria-label', title);
    const head = rdEl('div', 'nxtk-rd-head');
    const heading = rdEl('div', 'nxtk-rd-ask-heading');
    heading.append(rdEl('strong', 'nxtk-rd-ask-title', title), rdEl('span', 'nxtk-rd-brand', NXTK.t('appName', null, 'NexusMods Bypass')));
    const close = rdEl('button', 'nxtk-rd-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', NXTK.t('ariaClose', null, 'Close'));
    close.addEventListener('click', () => press((content) => content.querySelector('.nxm-modal-close-button, button[aria-label="Close"]'), 'close'));
    head.append(heading, close);
    const option = (choice, label, hint, className) => {
      const button = rdEl('button', className);
      button.type = 'button';
      const name = rdEl('span', 'nxtk-rd-option-title', label);
      if (choice === 'resumable') name.append(rdEl('span', 'nxtk-rd-pill', NXTK.t('rdAskBeta', null, 'Beta')));
      button.append(name, rdEl('span', 'nxtk-rd-option-hint', hint));
      button.addEventListener('click', () => {
        // Nexus asks where to save next: the file's extension is looked up meanwhile (answerSaveName).
        if (choice === 'resumable') prefetchSaveExtension(host);
        answer(choice);
      });
      return button;
    };
    const resumable = option('resumable', NXTK.t('rdTitle', null, 'Resumable download'),
      NXTK.t('rdAskResumableHint', null, 'Choose where to save it. You can pause it, and a lost connection picks up where it stopped. Keep this tab open while it downloads.'),
      'nxtk-rd-option is-primary');
    const standard = option('standard', NXTK.t('rdAskStandard', null, 'Standard download'),
      NXTK.t('rdAskStandardHint', null, 'Your browser downloads it like any other file, with no more steps. A lost connection can mean starting again.'),
      'nxtk-rd-option');
    const options = rdEl('div', 'nxtk-rd-options');
    options.append(resumable, standard);
    const more = rdEl('a', 'nxtk-rd-ask-more', NXTK.t('rdAskLearnMore', null, 'About resumable downloads'));
    more.href = RESUMABLE_HELP_URL;
    more.target = '_blank';
    more.rel = 'noopener noreferrer';
    ask.append(head, buildFileLine(host, 'nxtk-rd-ask-file'),
      rdEl('p', 'nxtk-rd-ask-lead', NXTK.t('rdAskLead', null, 'This file is over 500 MB. Choose how to download it.')), options, more);
    return { ask, first: resumable };
  }

  const RD_DRAWN_STATES = new Set(['earlier', 'starting', 'downloading', 'reconnecting', 'pausing', 'paused', 'finalising', 'complete', 'other-tab']);
  const RD_HINT_STATES = new Set(['starting', 'downloading', 'reconnecting', 'pausing', 'finalising']);
  const RD_DIRECT_STATES = new Set(['earlier', 'downloading', 'reconnecting', 'paused']);

  function renderResumableCard(host, entry) {
    const found = host.isConnected ? nexusPanelOf(host) : null;
    if (!found || !RD_DRAWN_STATES.has(found.state)) {
      entry.card?.remove();
      entry.key = '';
      if (found?.panel.style.display === 'none') found.panel.style.display = '';
      return;
    }
    const { panel, state } = found;
    // "You have a download in progress from a previous session": with automatic starts on, it goes on.
    if (state === 'earlier' && cfg.AutoStartDownload && !entry.autoResumed) {
      const resume = nexusCardButton(host, 'resumeDownload');
      if (resume) {
        entry.autoResumed = true;
        Logger.info('Large file: resuming the download left from an earlier visit.');
        resume.click();
      }
    }
    ensureRdStyle(host.shadowRoot);
    if (!entry.card) buildResumableCard(host, entry);
    if (entry.card.nextElementSibling !== panel) panel.before(entry.card);
    if (panel.style.display !== 'none') panel.style.display = 'none';
    if (state === 'complete') notifySaveComplete(host, entry);
    else entry.completeSent = false;
    updateResumableCard(host, entry, found);
  }

  function buildResumableCard(host, entry) {
    const el = rdEl;
    const title = NXTK.t('rdTitle', null, 'Resumable download');
    const card = el('div', RD_CARD_CLASS);
    card.setAttribute(RD_UI_ATTR, '');
    card.setAttribute('role', 'group');
    card.setAttribute('aria-label', title);
    const head = el('div', 'nxtk-rd-head');
    head.append(el('strong', 'nxtk-rd-title', title), el('span', 'nxtk-rd-brand', NXTK.t('appName', null, 'NexusMods Bypass')));
    const status = el('div', 'nxtk-rd-status');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    const stateText = el('span', 'nxtk-rd-state');
    const percentText = el('span', 'nxtk-rd-percent');
    status.append(stateText, percentText);
    const bar = el('div', 'nxtk-rd-bar');
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', '100');
    bar.setAttribute('aria-label', title);
    const fill = el('span');
    bar.append(fill);
    const hint = el('p', 'nxtk-rd-hint', NXTK.t('rdHintKeepOpen', null, 'Keep this tab open. Closing it pauses the download.'));
    const note = el('p', 'nxtk-rd-hint nxtk-rd-note');
    const actions = el('div', 'nxtk-rd-actions');
    const button = (act, label, className) => {
      const node = el('button', className, label);
      node.type = 'button';
      node.addEventListener('click', () => onResumableCardAction(host, act));
      return node;
    };
    const buttons = {
      resume: button('resume', NXTK.t('rdBtnResume', null, 'Resume'), 'nxtk-rd-btn is-primary'),
      pause: button('pause', NXTK.t('rdBtnPause', null, 'Pause'), 'nxtk-rd-btn'),
      cancel: button('cancel', NXTK.t('btnCancel', null, 'Cancel'), 'nxtk-rd-btn'),
      direct: button('direct', NXTK.t('rdBtnDirect', null, 'Direct download instead'), 'nxtk-rd-link'),
      rename: button('rename', NXTK.t('rdBtnRename', null, 'Fix the file name'), 'nxtk-rd-btn is-primary')
    };
    actions.append(buttons.rename, buttons.resume, buttons.pause, buttons.cancel, buttons.direct);
    card.append(head, status, bar, hint, note, actions);
    entry.card = card;
    entry.parts = { stateText, percentText, bar, fill, hint, note, actions, buttons };
  }

  function resumableStateLabel(state, entry) {
    switch (state) {
      case 'earlier': return entry.autoResumed
        ? NXTK.t('rdStateResuming', null, 'Resuming your download…')
        : NXTK.t('rdStateEarlier', null, 'Unfinished download from an earlier visit');
      case 'starting': return NXTK.t('rdStateStarting', null, 'Starting…');
      case 'downloading': return NXTK.t('statusDownloading', null, 'Downloading...');
      case 'reconnecting': return NXTK.t('rdStateReconnecting', null, 'Connection lost, reconnecting…');
      case 'pausing': return NXTK.t('rdStatePausing', null, 'Pausing…');
      case 'paused': return NXTK.t('statusPaused', null, 'Paused');
      case 'finalising': return NXTK.t('rdStateFinalising', null, 'Saving the file…');
      case 'complete': return NXTK.t('rdStateComplete', null, 'Download complete');
      default: return NXTK.t('rdStateOtherTab', null, 'Running in another tab. Switch to it to pause or cancel.');
    }
  }

  // Written only when something changed: the card's own writes come back through its observer.
  function updateResumableCard(host, entry, { state, percent }) {
    const shown = percent || (state === 'finalising' || state === 'complete' ? '100' : '');
    const can = {
      resume: !!nexusCardButton(host, 'resumeDownload'),
      pause: !!nexusCardButton(host, 'pauseDownload'),
      cancel: !!nexusCardButton(host, 'cancelDownload'),
      direct: RD_DIRECT_STATES.has(state)
    };
    const renamed = state === 'complete' ? saveRenames.get(fileIdFromNode(host)) : null;
    can.rename = !!renamed && !renamed.done;
    const key = [state, shown, entry.autoResumed, can.resume, can.pause, can.cancel, renamed?.name, renamed?.done].join('|');
    if (key === entry.key) return;
    entry.key = key;
    const { stateText, percentText, bar, fill, hint, note, actions, buttons } = entry.parts;
    note.textContent = !renamed ? ''
      : renamed.done ? NXTK.t('rdNoteRenamed', [renamed.name], `Saved as "${renamed.name}".`)
        : NXTK.t('rdNoteRename', [renamed.name], `Your browser needs one click to name the file "${renamed.name}".`);
    note.hidden = !renamed;
    entry.card.dataset.state = state;
    stateText.textContent = resumableStateLabel(state, entry);
    percentText.textContent = shown ? `${shown}%` : '';
    const value = Math.min(100, Number(shown) || 0);
    fill.style.width = `${value}%`;
    bar.setAttribute('aria-valuenow', String(value));
    // Nexus names no progress before it starts or for a download from an earlier visit.
    bar.hidden = !shown;
    hint.hidden = !RD_HINT_STATES.has(state);
    for (const [act, node] of Object.entries(buttons)) node.hidden = !can[act];
    actions.hidden = !Object.values(can).some(Boolean);
  }

  function onResumableCardAction(host, act) {
    const fileId = fileIdFromNode(host) || getCurrentFileId();
    if (act === 'direct') {
      if (fileId) startDirectInstead(host, fileId);
      return;
    }
    // Sent inside the click: the browser renames a picked file only then (see content/save-picker.js).
    if (act === 'rename') {
      if (fileId) sendSaveEvent(SAVE_RENAME_EVENT, { fileId });
      return;
    }
    const key = { resume: 'resumeDownload', pause: 'pauseDownload', cancel: 'cancelDownload' }[act];
    const target = key && nexusCardButton(host, key);
    if (target) target.click();
    else Logger.warn(`Resumable download: Nexus shows no ${act} button any more.`);
  }

  // Nexus's resumable download asks where to save with the browser's picker, which offered a newer file
  // as "<code>.txt" (its address has only a code): saved as text, the file had to be renamed by hand. The
  // picker is asked from the page's own world (content/save-picker.js), and this answers it with the name
  // Nexus gives such an archive, "<file name>-<mod id>-<file id>", which Import recognizes, and the
  // extension the file's first bytes show. Those are read once the person chooses Resumable download (a
  // standard download needs none of it): a link for the file is asked as Slow download asks it, and only
  // its first bytes are read, without cookies.
  const SAVE_ASK_EVENT = 'nxtk-save-name';
  const SAVE_ANSWER_EVENT = 'nxtk-save-name-answer';
  const SAVE_DONE_EVENT = 'nxtk-save-complete';
  const SAVE_RENAMED_EVENT = 'nxtk-save-renamed';
  const SAVE_RENAME_EVENT = 'nxtk-save-rename';
  const SAVE_SNIFF_TIMEOUT_MS = 8000;
  const SAVE_RETRY_AFTER_MS = 60 * 1000;
  // save-picker.js waits 3 seconds of the 5 the browser allows after a click.
  const SAVE_ANSWER_BUDGET_MS = 2600;
  const SAVE_SIGNATURES = [
    ['zip', [0x50, 0x4b, 0x03, 0x04]],
    ['7z', [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]],
    ['rar', [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07]]
  ];
  // A name the picker can keep: an archive's own, or one with an extension that is not the ".txt" it added.
  const KEEPS_ITS_NAME = /\.(?!txt$)[a-z0-9]{1,5}$/i;
  const saveExtensions = new Map();
  const saveRenames = new Map();

  const saveEventData = (event) => {
    try {
      const value = JSON.parse(String(event?.detail || ''));
      return value && typeof value === 'object' ? value : null;
    } catch (_) {
      return null;
    }
  };
  const sendSaveEvent = (type, detail) => document.dispatchEvent(new CustomEvent(type, { detail: JSON.stringify(detail) }));

  // A name Windows, macOS and Linux all accept, without the characters a file name cannot have.
  function safeSaveName(value) {
    return String(value || '').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ')
      .trim().replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 150).trim();
  }

  function saveCards() {
    const cards = [];
    for (const root of getSearchRoots(document)) cards.push(...root.querySelectorAll('mod-file-download'));
    return cards;
  }

  // The card the picker is for: the one whose content address is the name Nexus asked with, else the only
  // card that offers a resumable download.
  function saveCardFor(suggestedName) {
    const cards = saveCards();
    const code = String(suggestedName || '').replace(/\.[a-z0-9]{1,5}$/i, '').trim().toLowerCase();
    if (code.length >= 8) {
      const byAddress = cards.find((host) => String(host.getAttribute('file-uri') || '').toLowerCase().includes(code));
      if (byAddress) return byAddress;
    }
    const large = cards.filter(offersResumableChoice);
    return large.length === 1 ? large[0] : null;
  }

  function saveBaseName(host, fileId) {
    const fileName = safeSaveName(host.getAttribute('filename'));
    const modId = currentModId();
    if (fileName && modId) return `${fileName}-${modId}-${fileId}`;
    const modName = safeSaveName(currentModName());
    return modName ? `${modName}-${fileId}` : '';
  }

  function archiveExtensionOf(bytes) {
    return SAVE_SIGNATURES.find(([, signature]) => signature.every((byte, index) => bytes[index] === byte))?.[0] || '';
  }

  // The extension of the file a card is for, '' when it cannot be told. Asked once per file and page.
  function sniffSaveExtension(host) {
    const fileId = fileIdFromNode(host);
    if (!fileId) return Promise.resolve('');
    if (!saveExtensions.has(fileId)) {
      const found = (async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), SAVE_SNIFF_TIMEOUT_MS);
        try {
          const gameId = normalizeGameId(host.getAttribute('game-id')) || getGameId(location.href);
          if (!gameId) return '';
          const generated = await fetch(new URL('/Core/Libs/Common/Managers/Downloads?GenerateDownloadUrl', location.href).href, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' },
            body: `fid=${encodeURIComponent(fileId)}&game_id=${encodeURIComponent(gameId)}`,
            priority: 'low',
            signal: controller.signal
          });
          if (!generated.ok) return '';
          const link = DownloadParser.findDownloadLink(await generated.text(), { mode: 'browser', fileId, gameId, baseUrl: location.href })?.url;
          const target = link ? new URL(link, location.href) : null;
          if (!target || target.protocol !== 'https:' || !/(^|\.)nexus-cdn\.com\.?$/i.test(target.hostname)) return '';
          const response = await fetch(target.href, { credentials: 'omit', cache: 'no-store', priority: 'low', signal: controller.signal });
          if (!response.ok || !response.body?.getReader) return '';
          const reader = response.body.getReader();
          const head = [];
          while (head.length < 8) {
            const { value, done } = await reader.read();
            if (done || !value?.length) break;
            head.push(...value.subarray(0, 8 - head.length));
          }
          return archiveExtensionOf(head);
        } catch (_) {
          return '';
        } finally {
          clearTimeout(timer);
          controller.abort();
        }
      })();
      saveExtensions.set(fileId, found);
      // A look-up that told nothing is asked again only after a while, never once per ask.
      found.then((extension) => {
        if (!extension) setTimeout(() => { if (saveExtensions.get(fileId) === found) saveExtensions.delete(fileId); }, SAVE_RETRY_AFTER_MS);
      });
    }
    return saveExtensions.get(fileId);
  }

  // Only for a file whose address has no name: an older file's has its own, which Nexus offers as it is.
  function prefetchSaveExtension(host) {
    const address = String(host?.getAttribute('file-uri') || '').split(/[?#]/)[0].split('/').pop();
    if (KEEPS_ITS_NAME.test(address) || /\.(?:zip|7z|rar)$/i.test(String(host?.getAttribute('filename') || ''))) return;
    sniffSaveExtension(host);
  }

  async function answerSaveName(request) {
    const suggestedName = String(request?.suggestedName || '').slice(0, 300);
    if (KEEPS_ITS_NAME.test(suggestedName)) return null;
    const host = saveCardFor(suggestedName);
    const fileId = host ? fileIdFromNode(host) : '';
    if (!fileId) return null;
    const ownName = safeSaveName(host.getAttribute('filename'));
    if (/\.(?:zip|7z|rar)$/i.test(ownName)) return { name: ownName, base: '', fileId };
    const base = saveBaseName(host, fileId);
    if (!base) return null;
    const extension = await Promise.race([
      sniffSaveExtension(host),
      new Promise((resolve) => setTimeout(() => resolve(''), SAVE_ANSWER_BUDGET_MS))
    ]);
    Logger.info(`Large file ${fileId}: saving it as "${base}${extension ? `.${extension}` : ''}" instead of Nexus's "${suggestedName || 'unnamed'}".`);
    return { name: extension ? `${base}.${extension}` : base, base, fileId };
  }

  function onSaveNameAsked(event) {
    const request = saveEventData(event);
    const id = String(request?.id || '');
    if (!id || id.length > 64) return;
    // The browser opens its picker only right after a click, and save-picker.js asks only then. An ask
    // at any other time is no picker's, so it gets no look-up (each is a request to Nexus).
    if (navigator.userActivation && !navigator.userActivation.isActive) {
      sendSaveEvent(SAVE_ANSWER_EVENT, { id });
      return;
    }
    answerSaveName(request)
      .catch(() => null)
      .then((answer) => sendSaveEvent(SAVE_ANSWER_EVENT, { id, ...(answer || {}) }));
  }

  // Once the download is complete, a file saved without its extension is named after its first bytes. The
  // browser renames a picked file only right after a click, so when it refuses, the card offers the click.
  function onSaveRenamed(event) {
    const result = saveEventData(event);
    const fileId = toFileId(result?.fileId);
    const name = safeSaveName(result?.name);
    if (!fileId || !name) return;
    if (result.ok) {
      saveRenames.set(fileId, { name, done: true });
      Logger.info(`Large file ${fileId}: named "${name}" after its contents.`);
    } else if (result.needsClick) {
      saveRenames.set(fileId, { name, done: false });
      Logger.info(`Large file ${fileId}: the browser renames the file only after a click; the card offers it.`);
    } else {
      saveRenames.delete(fileId);
      Logger.warn(`Large file ${fileId}: this browser cannot rename the saved file (${String(result.reason || 'unknown').slice(0, 40)}).`);
    }
    for (const host of saveCards()) {
      const entry = resumableCards.get(host);
      if (entry && fileIdFromNode(host) === fileId) renderResumableCard(host, entry);
    }
  }

  function notifySaveComplete(host, entry) {
    const fileId = fileIdFromNode(host);
    if (!fileId || entry.completeSent) return;
    entry.completeSent = true;
    sendSaveEvent(SAVE_DONE_EVENT, { fileId });
  }

  let saveEventsAttached = false;
  function attachSaveNameEvents() {
    if (saveEventsAttached) return;
    saveEventsAttached = true;
    document.addEventListener(SAVE_ASK_EVENT, onSaveNameAsked);
    document.addEventListener(SAVE_RENAMED_EVENT, onSaveRenamed);
  }

  // Inside the card's shadow root, where the page's extension stylesheet does not reach. The --nxtk-*
  // colours are set on the page's :root and carry into the shadow root. Of Nexus's own boxes it styles only
  // those marked nxtk-nexus-* (dressNexusBoxes).
  const RD_CARD_CSS = `
div.nxtk-nexus-gate{box-sizing:border-box;width:100%;display:flex;flex-direction:column;align-items:stretch;gap:18px;padding:20px 22px;border:1px solid var(--nxtk-accent-border,rgba(217,143,64,.45));border-radius:var(--nxtk-radius-md,16px);background:linear-gradient(180deg,rgba(255,255,255,.05),rgba(255,255,255,.01)),var(--nxtk-glass-tint-deep,rgba(10,12,22,.92));box-shadow:0 18px 44px rgba(0,0,0,.35);color:var(--nxtk-text,#eceaf2);font:400 14px/1.45 "Inter",system-ui,sans-serif}
.nxtk-nexus-gate > div{display:flex;align-items:center;gap:12px;min-width:0;flex-wrap:wrap}
.nxtk-nexus-gate > div > svg{flex-shrink:0;color:var(--nxtk-accent-hover,#ecaa5a)}
.nxtk-nexus-gate p{flex:1;min-width:0;margin:0;color:var(--nxtk-text-bright,#f8f8fc);font:700 15px/1.5 "Inter",system-ui,sans-serif;overflow-wrap:anywhere}
.nxtk-nexus-gate :is(button,a){box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;flex:1 1 120px;min-height:42px;max-width:100%;padding:10px 18px;border:1px solid var(--nxtk-accent-border,rgba(217,143,64,.45));border-radius:var(--nxtk-radius-sm,12px);background:var(--nxtk-glass-tint-soft,rgba(28,30,44,.7));color:var(--nxtk-text-bright,#f8f8fc);font:600 14px/1.4 "Inter",system-ui,sans-serif;text-decoration:none;white-space:normal;overflow-wrap:anywhere;cursor:pointer}
.nxtk-nexus-gate button{background:linear-gradient(135deg,var(--nxtk-accent,#d98f40),var(--nxtk-accent-dim,#b87a30));color:#1d1409}
.nxtk-nexus-gate :is(button,a):hover{border-color:var(--nxtk-accent-hover,#ecaa5a);box-shadow:var(--nxtk-accent-glow,0 0 20px rgba(217,143,64,.24))}
.nxtk-nexus-gate :is(button,a):focus-visible{outline:2px solid var(--nxtk-accent-hover,#ecaa5a);outline-offset:3px}
.${RD_CARD_CLASS}{display:flex;flex-direction:column;gap:12px;padding:20px 22px;border:1px solid var(--nxtk-accent-border,rgba(217,143,64,.45));border-radius:var(--nxtk-radius-md,16px);background:linear-gradient(180deg,rgba(255,255,255,.05),rgba(255,255,255,.01)),var(--nxtk-glass-tint-deep,rgba(10,12,22,.92));box-shadow:0 18px 44px rgba(0,0,0,.35),var(--nxtk-accent-glow,0 0 24px rgba(217,143,64,.35));color:var(--nxtk-text,#eceaf2);font:400 14px/1.45 "Inter",system-ui,sans-serif;text-align:left}
.nxtk-rd-head,.nxtk-rd-status{display:flex;align-items:center;justify-content:space-between;gap:12px}
.nxtk-rd-title{color:var(--nxtk-text-bright,#f8f8fc);font-size:15px;font-weight:700}
.nxtk-rd-brand{padding:3px 10px;border:1px solid var(--nxtk-accent-border,rgba(217,143,64,.45));border-radius:999px;background:var(--nxtk-accent-soft,rgba(217,143,64,.18));color:var(--nxtk-accent-hover,#ecaa5a);font-size:11px;font-weight:600;letter-spacing:.3px;white-space:nowrap}
.nxtk-rd-status{align-items:baseline}
.nxtk-rd-percent{color:var(--nxtk-accent-hover,#ecaa5a);font-size:20px;font-weight:700;font-variant-numeric:tabular-nums}
.nxtk-rd-bar{height:8px;overflow:hidden;border-radius:999px;background:rgba(255,255,255,.08)}
.nxtk-rd-bar>span{display:block;width:0;height:100%;border-radius:inherit;background:linear-gradient(90deg,var(--nxtk-accent-dim,#b87a30),var(--nxtk-accent-hover,#ecaa5a));box-shadow:var(--nxtk-accent-glow,0 0 24px rgba(217,143,64,.35));transition:width .4s var(--nxtk-ease,ease)}
.${RD_CARD_CLASS}:is([data-state=paused],[data-state=pausing],[data-state=reconnecting]) .nxtk-rd-bar>span{background:rgba(255,255,255,.3);box-shadow:none}
.${RD_CARD_CLASS}[data-state=complete] .nxtk-rd-bar>span{background:var(--nxtk-success,#45d672);box-shadow:none}
.nxtk-rd-hint{margin:0;color:var(--nxtk-text-muted,rgba(236,234,242,.62));font-size:12.5px}
.nxtk-rd-actions{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
.nxtk-rd-btn{min-height:36px;padding:9px 16px;border:1px solid var(--nxtk-border,rgba(255,255,255,.1));border-radius:var(--nxtk-radius-sm,12px);background:linear-gradient(180deg,rgba(255,255,255,.08),rgba(255,255,255,.02)),var(--nxtk-glass-tint-soft,rgba(28,30,44,.7));color:var(--nxtk-text-bright,#f8f8fc);font:600 13px/1 "Inter",system-ui,sans-serif;cursor:pointer;transition:transform .18s,border-color .18s}
.nxtk-rd-btn:hover{transform:translateY(-1px);border-color:var(--nxtk-border-strong,rgba(255,255,255,.18))}
.nxtk-rd-btn.is-primary{border-color:var(--nxtk-accent-border,rgba(217,143,64,.45));background:linear-gradient(180deg,rgba(255,255,255,.18),rgba(255,255,255,.02)),linear-gradient(135deg,var(--nxtk-accent,#d98f40),var(--nxtk-accent-dim,#b87a30));color:#1d1409}
.nxtk-rd-link{margin-left:auto;padding:0;border:0;background:none;color:var(--nxtk-text-muted,rgba(236,234,242,.62));font:inherit;font-size:13px;text-decoration:underline;cursor:pointer}
.nxtk-rd-link:hover{color:var(--nxtk-accent-hover,#ecaa5a)}
.nxtk-rd-btn:focus-visible,.nxtk-rd-link:focus-visible,.nxtk-rd-file-download:focus-visible{outline:2px solid var(--nxtk-accent-hover,#ecaa5a);outline-offset:2px}
.${RD_CARD_CLASS} [hidden]{display:none!important}
.nxtk-rd-file,.nxtk-rd-ask-file{display:flex;align-items:center;gap:12px;box-sizing:border-box;color:var(--nxtk-text,#eceaf2);font:400 14px/1.4 "Inter",system-ui,sans-serif;text-align:left}
.nxtk-rd-file{width:100%;padding:12px 16px;border:1px solid var(--nxtk-border,rgba(255,255,255,.1));border-radius:var(--nxtk-radius-md,16px);background:linear-gradient(180deg,rgba(255,255,255,.05),rgba(255,255,255,.01)),var(--nxtk-glass-tint-deep,rgba(10,12,22,.92));box-shadow:0 12px 32px rgba(0,0,0,.28)}
.nxtk-rd-ask-file{padding:12px 14px;border:1px solid var(--nxtk-border,rgba(255,255,255,.1));border-radius:var(--nxtk-radius-sm,12px);background:rgba(0,0,0,.28)}
.nxtk-rd-file-icon{flex-shrink:0;width:36px;height:36px;display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;border:1px solid var(--nxtk-accent-border,rgba(217,143,64,.45));border-radius:var(--nxtk-radius-sm,12px);background:var(--nxtk-accent-soft,rgba(217,143,64,.18));color:var(--nxtk-accent-hover,#ecaa5a);box-shadow:var(--nxtk-accent-glow,0 0 24px rgba(217,143,64,.35))}
.nxtk-rd-file-icon svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.nxtk-rd-file-name{flex:1;min-width:0;overflow:hidden;color:var(--nxtk-text-bright,#f8f8fc);font-weight:600;text-overflow:ellipsis;white-space:nowrap}
.nxtk-rd-file-size{flex-shrink:0;padding:3px 10px;border:1px solid var(--nxtk-border,rgba(255,255,255,.1));border-radius:999px;background:rgba(255,255,255,.05);color:var(--nxtk-text-muted,rgba(236,234,242,.62));font-size:12px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}
.nxtk-rd-file-download{flex-shrink:0;margin-left:auto;padding:6px 16px;white-space:nowrap;border:1px solid var(--nxtk-accent-border,rgba(217,143,64,.45));border-radius:999px;background:linear-gradient(135deg,var(--nxtk-accent,#d98f40),var(--nxtk-accent-dim,#b87a30));color:#1d1409;font:600 13px/1 "Inter",system-ui,sans-serif;cursor:pointer;transition:transform .18s,box-shadow .18s}
.nxtk-rd-file-download:hover{transform:translateY(-1px);box-shadow:var(--nxtk-accent-glow,0 0 24px rgba(217,143,64,.35))}
.nxtk-rd-file-download:active{transform:translateY(0) scale(.98)}
[data-nxtk-ask]>.nxm-modal-backdrop{background:rgba(8,10,18,.55);-webkit-backdrop-filter:blur(14px) saturate(140%);backdrop-filter:blur(14px) saturate(140%)}
.nxtk-rd-ask{position:relative;width:min(580px,100%);box-sizing:border-box;display:flex;flex-direction:column;gap:16px;padding:24px;border:1px solid var(--nxtk-accent-border,rgba(217,143,64,.45));border-radius:var(--nxtk-radius-xl,28px);background:radial-gradient(circle at 88% -10%,rgba(217,143,64,.22),transparent 38%),radial-gradient(circle at 12% 110%,rgba(74,168,216,.1),transparent 42%),var(--nxtk-glass-tint-strong,rgba(14,16,26,.88));box-shadow:0 32px 80px -16px rgba(0,0,0,.75),var(--nxtk-accent-glow,0 0 24px rgba(217,143,64,.35));-webkit-backdrop-filter:blur(48px) saturate(180%);backdrop-filter:blur(48px) saturate(180%);color:var(--nxtk-text,#eceaf2);font:400 14px/1.5 "Inter",system-ui,sans-serif;text-align:left;animation:nxtk-rd-rise .4s var(--nxtk-ease,ease) both}
@keyframes nxtk-rd-rise{from{opacity:0;transform:translateY(24px) scale(.96)}to{opacity:1;transform:none}}
.nxtk-rd-ask .nxtk-rd-head{align-items:flex-start;padding-bottom:16px;border-bottom:1px solid var(--nxtk-border,rgba(255,255,255,.1))}
.nxtk-rd-ask-heading{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
.nxtk-rd-ask-title{color:var(--nxtk-text-bright,#f8f8fc);font-size:19px;font-weight:700;line-height:1.25;letter-spacing:-.3px}
.nxtk-rd-close{flex-shrink:0;width:34px;height:34px;display:inline-flex;align-items:center;justify-content:center;padding:0;border:1px solid var(--nxtk-border,rgba(255,255,255,.1));border-radius:50%;background:rgba(255,255,255,.04);color:var(--nxtk-text-dim,#8a8a9a);font:700 22px/1 "Inter",system-ui,sans-serif;cursor:pointer;transition:transform .18s,color .18s,background .18s,border-color .18s}
.nxtk-rd-close:hover{transform:rotate(90deg);border-color:var(--nxtk-danger,#ff5560);background:var(--nxtk-danger-soft,rgba(255,85,96,.18));color:var(--nxtk-danger,#ff5560)}
.nxtk-rd-ask-lead{margin:0;color:var(--nxtk-text-muted,rgba(236,234,242,.62))}
.nxtk-rd-options{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.nxtk-rd-option{display:flex;flex-direction:column;gap:6px;padding:16px;border:1px solid var(--nxtk-border,rgba(255,255,255,.1));border-radius:var(--nxtk-radius-md,16px);background:var(--nxtk-glass-tint-soft,rgba(28,30,44,.7));color:var(--nxtk-text,#eceaf2);font:inherit;text-align:left;cursor:pointer;transition:transform .18s,border-color .18s,box-shadow .18s}
.nxtk-rd-option:hover{transform:translateY(-2px);border-color:var(--nxtk-border-strong,rgba(255,255,255,.18));box-shadow:0 10px 24px -8px rgba(0,0,0,.5)}
.nxtk-rd-option.is-primary{border-color:var(--nxtk-accent-border,rgba(217,143,64,.45));background:linear-gradient(135deg,rgba(217,143,64,.2),rgba(217,143,64,.06)),var(--nxtk-glass-tint,rgba(18,20,32,.78))}
.nxtk-rd-option.is-primary:hover{border-color:var(--nxtk-accent,#d98f40);box-shadow:0 10px 24px -8px rgba(0,0,0,.5),var(--nxtk-accent-glow,0 0 24px rgba(217,143,64,.35))}
.nxtk-rd-option-title{display:flex;flex-wrap:wrap;align-items:center;gap:8px;color:var(--nxtk-text-bright,#f8f8fc);font-size:14.5px;font-weight:600}
.nxtk-rd-option-hint{color:var(--nxtk-text-muted,rgba(236,234,242,.62));font-size:12.5px;line-height:1.45}
.nxtk-rd-pill{padding:2px 8px;border:1px solid rgba(92,188,255,.35);border-radius:999px;background:var(--nxtk-info-soft,rgba(92,188,255,.18));color:var(--nxtk-info,#5cbcff);font-size:10.5px;font-weight:700;letter-spacing:.4px;text-transform:uppercase}
.nxtk-rd-ask-more{align-self:flex-start;color:var(--nxtk-text-muted,rgba(236,234,242,.62));font-size:12.5px;text-decoration:underline;text-underline-offset:3px}
.nxtk-rd-ask-more:hover{color:var(--nxtk-accent-hover,#ecaa5a)}
.nxtk-rd-option:focus-visible,.nxtk-rd-close:focus-visible,.nxtk-rd-ask-more:focus-visible{outline:2px solid var(--nxtk-accent-hover,#ecaa5a);outline-offset:2px}
@media (max-width:560px){.nxtk-rd-ask{padding:20px}.nxtk-rd-options{grid-template-columns:1fr}}
@media (prefers-reduced-motion:reduce){.nxtk-rd-bar>span,.nxtk-rd-btn,.nxtk-rd-option,.nxtk-rd-close,.nxtk-rd-file-download{transition:none}.nxtk-rd-ask{animation:none}}
div.nxtk-nexus-panel{position:relative;isolation:isolate;box-sizing:border-box;width:100%;margin-top:14px;padding:22px 26px!important;border:1px solid var(--nxtk-border,rgba(255,255,255,.1))!important;border-radius:var(--nxtk-radius-md,16px)!important;background:radial-gradient(circle at 50% -10%,rgba(217,143,64,.14),transparent 65%),linear-gradient(180deg,rgba(255,255,255,.05),rgba(255,255,255,.01)),var(--nxtk-glass-tint-deep,rgba(10,12,22,.94))!important;box-shadow:inset 0 1px 0 0 rgba(255,255,255,.12),0 16px 40px rgba(0,0,0,.38),var(--nxtk-accent-glow,0 0 24px rgba(217,143,64,.2))!important;-webkit-backdrop-filter:blur(20px) saturate(180%);backdrop-filter:blur(20px) saturate(180%);color:var(--nxtk-text,#eceaf2)!important;font:400 14px/1.5 "Inter",system-ui,sans-serif!important;text-align:center!important;transition:border-color .2s,box-shadow .2s}
.nxtk-nexus-panel:hover{border-color:var(--nxtk-accent-border,rgba(217,143,64,.45))!important;box-shadow:inset 0 1px 0 0 rgba(255,255,255,.16),0 20px 48px rgba(0,0,0,.45),var(--nxtk-accent-glow,0 0 28px rgba(217,143,64,.3))!important}
.nxtk-nexus-panel::after{content:"NexusMods Bypass";position:absolute;top:14px;right:16px;padding:3px 10px;border:1px solid var(--nxtk-accent-border,rgba(217,143,64,.4));border-radius:999px;background:var(--nxtk-accent-soft,rgba(217,143,64,.15));color:var(--nxtk-accent-hover,#ecaa5a);font:600 11px/1 "Inter",system-ui,sans-serif;letter-spacing:.3px;pointer-events:none;opacity:.92}
.nxtk-nexus-panel .font-semibold{display:inline-flex!important;align-items:center!important;justify-content:center!important;gap:8px!important;margin:0 0 8px!important;color:var(--nxtk-text-bright,#f8f8fc)!important;font-size:16px!important;font-weight:700!important;letter-spacing:-.2px!important;line-height:1.35!important}
.nxtk-nexus-panel .font-semibold::before{content:"";display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--nxtk-accent,#d98f40);box-shadow:0 0 10px var(--nxtk-accent,#d98f40),0 0 4px #fff;animation:nxtk-pulse-dot 1.8s ease-in-out infinite}
@keyframes nxtk-pulse-dot{0%,100%{opacity:.45;transform:scale(.85)}50%{opacity:1;transform:scale(1.2);box-shadow:0 0 16px var(--nxtk-accent,#d98f40),0 0 6px #fff}}
.nxtk-nexus-panel p:not(.font-semibold),.nxtk-nexus-panel .text-neutral-moderate{margin:4px 0 0!important;color:var(--nxtk-text-muted,rgba(236,234,242,.7))!important;font-size:13.5px!important;line-height:1.5!important}
.nxtk-nexus-panel a{display:inline-flex!important;align-items:center!important;gap:6px!important;margin-left:8px!important;padding:5px 14px!important;border:1px solid var(--nxtk-accent-border,rgba(217,143,64,.45))!important;border-radius:999px!important;background:var(--nxtk-accent-soft,rgba(217,143,64,.16))!important;color:var(--nxtk-accent-hover,#ecaa5a)!important;font-size:13px!important;font-weight:600!important;text-decoration:none!important;cursor:pointer!important;box-shadow:0 2px 8px rgba(0,0,0,.2)!important;vertical-align:middle!important;transition:all .2s cubic-bezier(.32,.72,0,1)!important}
.nxtk-nexus-panel a:hover{background:rgba(217,143,64,.28)!important;border-color:var(--nxtk-accent,#d98f40)!important;color:#fff!important;box-shadow:0 0 16px rgba(217,143,64,.45),0 4px 12px rgba(0,0,0,.3)!important;transform:translateY(-1px)!important}
.nxtk-nexus-panel a:active{transform:translateY(0) scale(.98)!important}
.nxtk-nexus-panel a:focus-visible{outline:2px solid var(--nxtk-accent-hover,#ecaa5a)!important;outline-offset:2px!important}
.nxtk-nexus-panel button:not(.nxm-link){min-height:34px!important;padding:8px 16px!important;border:1px solid var(--nxtk-border,rgba(255,255,255,.1))!important;border-radius:var(--nxtk-radius-sm,12px)!important;background:var(--nxtk-glass-tint-soft,rgba(28,30,44,.7))!important;color:var(--nxtk-text-bright,#f8f8fc)!important;font:600 13px/1 "Inter",system-ui,sans-serif!important;cursor:pointer!important;transition:transform .18s,border-color .18s!important}
.nxtk-nexus-panel button:not(.nxm-link):hover{transform:translateY(-1px)!important;border-color:var(--nxtk-border-strong,rgba(255,255,255,.18))!important}
.nxtk-nexus-panel .h-4,.nxtk-nexus-panel [role=progressbar]{height:8px!important;overflow:hidden!important;border-radius:999px!important;background:rgba(255,255,255,.08)!important;margin:10px 0!important}
.nxtk-nexus-panel .h-4>div,.nxtk-nexus-panel [role=progressbar]>*{height:100%!important;border-radius:inherit!important;background:linear-gradient(90deg,var(--nxtk-accent-dim,#b87a30),var(--nxtk-accent-hover,#ecaa5a))!important;box-shadow:var(--nxtk-accent-glow,0 0 24px rgba(217,143,64,.35))!important}
@media (max-width:560px){.nxtk-nexus-panel::after{position:static;display:inline-block;margin-bottom:12px}}
`;

  // Nexus builds and relabels the download card after load (and inside shadow roots), so the binding
  // follows DOM changes instead of a one-second poll. The safety tick stays as a slow backstop for
  // shadow-root changes a document observer cannot see, and for the Cloudflare fallback.
  const SLOW_DOWNLOAD_SAFETY_MS = 5000;
  let slowDownloadTimer = null;
  let slowDownloadObserver = null;
  let slowDownloadScheduled = false;

  function scheduleSlowDownloadSetup() {
    if (slowDownloadScheduled) return;
    slowDownloadScheduled = true;
    const run = () => {
      slowDownloadScheduled = false;
      if (!isFilePage()) {
        stopSlowDownloadPolling();
        return;
      }
      if (!document.hidden || isNativeFallbackActive()) setupSlowDownloadIntercept();
    };
    if (typeof requestAnimationFrame === 'function' && !document.hidden) requestAnimationFrame(run);
    else setTimeout(run, 50);
  }

  function syncSlowDownloadIntercept() {
    if (isFilePage()) {
      setupSlowDownloadIntercept();
      if (!slowDownloadObserver && typeof MutationObserver === 'function' && document.body) {
        slowDownloadObserver = new MutationObserver(scheduleSlowDownloadSetup);
        slowDownloadObserver.observe(document.body, { childList: true, subtree: true });
        document.addEventListener('visibilitychange', scheduleSlowDownloadSetup);
      }
      if (slowDownloadTimer === null) {
        slowDownloadTimer = setInterval(scheduleSlowDownloadSetup, SLOW_DOWNLOAD_SAFETY_MS);
      }
      return;
    }
    stopSlowDownloadPolling();
  }

  function stopSlowDownloadPolling() {
    if (slowDownloadObserver) {
      slowDownloadObserver.disconnect();
      slowDownloadObserver = null;
      document.removeEventListener('visibilitychange', scheduleSlowDownloadSetup);
    }
    if (slowDownloadTimer === null) return;
    clearInterval(slowDownloadTimer);
    slowDownloadTimer = null;
  }

  // Listens on the document, not document.body: Firefox can start the content scripts while a page has
  // no body yet, and startup then stopped at "document.body is null" (E-1vrmg48).
  function interceptRequirementsTab() {
    document.addEventListener('click', function (event) {
      if (!event.isTrusted || event.defaultPrevented || !cfg.SkipRequirements) return;
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const linkElement = event.composedPath
        ? event.composedPath().find(node =>
            node?.tagName === 'A' &&
            node.href?.includes('tab=requirements')
          )
        : event.target.closest("a[href*='tab=requirements']");
      if (!linkElement || !isThisModPage(linkElement.href)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const linkHref = linkElement.href || linkElement.getAttribute('href') || '';
      let target;
      try {
        target = new URL(linkHref.replace('tab=requirements', 'tab=files'), location.href).href;
      } catch (_) {
        return;
      }
      if (!NXTK.isSafeNexusPageUrl(target)) {
        Logger.warn('Ignored requirements link with unexpected target.');
        return;
      }
      location.replace(target);
    }, true);
  }

  let lastAutoStartHref = '';

  // True once the tab is shown while it is still on the same address and automatic starts are still on;
  // false if either changed while it waited.
  function waitUntilShown(pageKey) {
    const stillWanted = () => !!cfg.AutoStartDownload
      && location.origin + location.pathname + location.search === pageKey;
    if (!document.hidden) return Promise.resolve(stillWanted());
    return new Promise((resolve) => {
      const onVisibility = () => {
        if (document.hidden) return;
        document.removeEventListener('visibilitychange', onVisibility);
        resolve(stillWanted());
      };
      document.addEventListener('visibilitychange', onVisibility);
    });
  }

  async function autoStartDownload() {
    if (isCloudflareChallengeDocument()) return;
    const params = new URLSearchParams(location.search);
    const fileId = params.get('file_id');
    // A large file's link elsewhere on the mod page sent the user here, to answer Nexus's question.
    const choiceAsked = !!fileId && takeLargeFileChoice(fileId);
    if (!cfg.AutoStartDownload && !choiceAsked) return;
    if (!isModPage()) return;
    if (!fileId) return;
    if (isNativeFallbackActive()) {
      startNativeFallbackIfReady();
      return;
    }
    const autoStartKey = location.origin + location.pathname + location.search;
    if (lastAutoStartHref === autoStartKey) return;
    lastAutoStartHref = autoStartKey;
    const unavailable = unavailableModNotice();
    if (unavailable) {
      Logger.info(`No download started: the page shows only a ${unavailable}.`);
      return;
    }
    const isNMM = wantsVortexHandoff(params);
    if (isNMM && nativeVortexAttempt(fileId).attempted) {
      allowNativeDownload(fileId, true);
      Logger.info('The native Vortex route returned to this file; leaving its controls ready for a manual retry.');
      return;
    }
    // Handing a link to Vortex asks the browser to open another program, then counts down to close this tab
    // behind a "Keep open" button. Neither should happen in a tab nobody is looking at, so it waits to be shown.
    if (isNMM && !await waitUntilShown(autoStartKey)) return;
    // Whether a large file's download is resumable is the user's answer to Nexus's question: no automatic
    // start goes around it, also when the card is not drawn in time (its own button is left to the user).
    const largeCard = isNMM ? null : getCurrentNativeDownloadHost(fileId, false);
    if (offersResumableChoice(largeCard)) {
      const state = await largeFileCardState(largeCard);
      if (state === 'resumable') {
        Logger.info(`No download started: Nexus shows its own resumable download for file ${fileId}.`);
      } else if (state === 'ready' && await openLargeFileChooser(fileId)) {
        Logger.info(`Large file ${fileId}: Nexus asks standard or resumable; the download waits for the answer.`);
      } else {
        Logger.info(`Large file ${fileId}: Nexus drew no download button in time; nothing started, its button waits for the user.`);
      }
      return;
    }
    // A large file's card is looked at once the page has loaded, and the page may have moved on by then.
    if (location.origin + location.pathname + location.search !== autoStartKey) return;
    Logger.debug('Auto-start: fileId', fileId, 'isNMM', isNMM);
    await new Promise(r => setTimeout(r, 200));
    Logger.info(`Auto ${isNMM ? 'NMM' : 'manual'}: starting download`);
    return runDownload({
      fileId,
      isNMM,
      href: location.href,
      closeTabAfterStart: true
    });
  }

  // Ads and Premium panels at fixed places are hidden by the stylesheet before the page is drawn
  // (content-styles.css, under data-nxtk-show-upsells). What is left here needs a look first: a "premium" or
  // "upsell" class on the page's own content, an ad slot's empty wrapper, the download card's shadow root.
  function syncUpsellStylesheet() {
    const root = document.documentElement;
    if (!root) return;
    if (cfg.HidePremiumUpsells) root.removeAttribute('data-nxtk-show-upsells');
    else root.setAttribute('data-nxtk-show-upsells', '');
  }

  const UPSELL_FUZZY_SELECTORS = [
    '[class*="premium"]', '[id*="premium"]', '[class*="upsell"]', '[id*="upsell"]'
  ];
  const UPSELL_FUZZY_SELECTOR = UPSELL_FUZZY_SELECTORS.join(', ');
  const UPSELL_PAGE_CONTENT_SELECTOR = 'h1, #mainContent';

  function looksLikePageContent(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.id === 'mainContent') return true;
    try {
      return !!el.querySelector(UPSELL_PAGE_CONTENT_SELECTOR);
    } catch (_) {
      return false;
    }
  }

  const AD_SLOT_SELECTORS = [
    "[data-testid^=\"ad-\"]",
    "[id^=\"standard_iab_\"]",
    "[id^=\"google_ads_iframe_\"]",
    "[class*=\"pw-standardIAB-tag\"]",
    "[class*=\"pw-tag\"]",
    "#ig-banner-container",
    ".ads-holder",
  ];
  const AD_SLOT_SELECTOR = AD_SLOT_SELECTORS.join(", ");

  const AD_CONTENT_SELECTOR = [
    "a[href]",
    "button",
    "input",
    "select",
    "textarea",
    "form",
    "h1, h2, h3, h4, h5, h6",
    "img",
    "video",
    "[role=\"button\"]",
    "[data-testid]:not([data-testid^=\"ad-\"])",
  ].join(", ");

  const AD_WRAPPER_STOP_TAGS = new Set(["BODY", "HTML", "MAIN", "HEADER", "FOOTER", "NAV"]);
  const AD_WRAPPER_MAX_DEPTH = 4;

  function isAdOnlyContainer(el) {
    if (!el || el.nodeType !== 1) return false;
    if (AD_WRAPPER_STOP_TAGS.has(el.tagName)) return false;
    if (el.id === "mainContent" || el.id === "nxtk-extension-root") return false;
    if (el.closest("[id^=\"nxtk-\"], .nxtk-deck")) return false;
    if (el.textContent && el.textContent.trim()) return false;
    if (el.querySelector(AD_CONTENT_SELECTOR)) return false;
    return !!el.querySelector(AD_SLOT_SELECTOR);
  }

  function findAdSlotWrapper(slot) {
    let wrapper = slot;
    let node = slot.parentElement;
    for (let depth = 0; node && depth < AD_WRAPPER_MAX_DEPTH; depth += 1) {
      if (!isAdOnlyContainer(node)) break;
      wrapper = node;
      node = node.parentElement;
    }
    return wrapper;
  }

  function collectMatches(root, selector) {
    const matches = [];
    try {
      if (root.nodeType === 1 && root.matches(selector)) matches.push(root);
      root.querySelectorAll(selector).forEach((el) => matches.push(el));
    } catch (_) {
    }
    return matches;
  }

  function hideAdSlots(root = document) {
    for (const slot of collectMatches(root, AD_SLOT_SELECTOR)) {
      hideUpsellElement(findAdSlotWrapper(slot), "nxtk-ad-hidden");
    }
  }

  // The ad-blocker notice ("Disable your Adblocker and double your download speed"). The script that draws
  // it names its classes anew, so it is known by its words: a "Continue with adblock" button in a box that
  // also offers "Allow ads". It is answered with that button, which closes it the way the notice expects.
  const ADBLOCK_NOTICE_MAX_DEPTH = 8;
  const answeredAdblockNotices = new WeakSet();

  function isAdblockNoticeAnswer(button) {
    if (!textIs(controlLabel(button), 'adblockNoticeContinue', ['continue with adblock'])) return false;
    let box = button.parentElement;
    for (let depth = 0; box && depth < ADBLOCK_NOTICE_MAX_DEPTH; depth += 1) {
      if (AD_WRAPPER_STOP_TAGS.has(box.tagName) || box.id === 'mainContent') return false;
      if (Array.from(box.querySelectorAll('button'))
        .some((other) => textIs(controlLabel(other), 'adblockNoticeAllowAds', ['allow ads']))) return true;
      box = box.parentElement;
    }
    return false;
  }

  function answerAdblockNotice(root) {
    for (const button of collectMatches(root, 'button')) {
      if (answeredAdblockNotices.has(button) || !isAdblockNoticeAnswer(button)) continue;
      answeredAdblockNotices.add(button);
      Logger.info('Answered the ad-blocker notice with "Continue with adblock".');
      button.click();
    }
  }

  function applyUpsellHiding(root) {
    for (const el of collectMatches(root, UPSELL_FUZZY_SELECTOR)) {
      if (!looksLikePageContent(el)) hideUpsellElement(el);
    }
    hideAdSlots(root);
    answerAdblockNotice(root);
  }

  const SHADOW_UPSELL_CSS = `
        [class*="from-premium"],
        [class*="to-premium"],
        [class*="premium"],
        #upsell-cards,
        #upsell-cards > * {
          display: none !important;
          visibility: hidden !important;
        }
      `;

  // The download card's Free/Premium cards, inside its shadow root, which the stylesheet does not reach.
  // Also called for each card as Nexus draws it (syncResumableCards): that can come after startup.
  function hideCardUpsells(host) {
    const shadowRoot = host?.shadowRoot;
    if (!cfg.HidePremiumUpsells || !shadowRoot || shadowRoot.querySelector('.nxtk-shadow-style')) return;
    const shadowStyle = document.createElement('style');
    shadowStyle.className = 'nxtk-shadow-style';
    shadowStyle.textContent = SHADOW_UPSELL_CSS;
    shadowRoot.appendChild(shadowStyle);
  }

  // Nexus's download windows ("Download mod file" with the file's requirements, from a Manual or Vortex
  // button) are its nxm-modal, drawn in a download component's shadow root or in the page's own
  // #next-shadow-root (seen 2026-11-08), where neither the page's extension stylesheet nor the page-wide
  // observer reaches. Each such root gets the extension's look for the window and, with Hide Premium
  // upsells on, loses the "Go premium" banner inside the requirements list. Nexus's nodes, text, links and
  // handlers stay its own; only a style sheet and a name tag are added, and the banner is hidden, not removed.
  const MODAL_STYLE_ATTR = 'data-nxtk-modal-style';
  const MODAL_CSS = `
.nxm-modal:not([data-nxtk-ask])>.nxm-modal-backdrop{background:rgba(8,10,18,.55);-webkit-backdrop-filter:blur(14px) saturate(140%);backdrop-filter:blur(14px) saturate(140%)}
.nxm-modal-content{border:1px solid var(--nxtk-accent-border,rgba(217,143,64,.45))!important;border-radius:var(--nxtk-radius-md,16px)!important;background:linear-gradient(180deg,rgba(255,255,255,.05),rgba(255,255,255,.01)),var(--nxtk-glass-tint-deep,rgba(10,12,22,.92))!important;box-shadow:0 24px 60px rgba(0,0,0,.45),var(--nxtk-accent-glow,0 0 24px rgba(217,143,64,.35))!important;color:var(--nxtk-text,#eceaf2);font-family:"Inter",system-ui,sans-serif}
.nxm-modal-header{gap:12px;border-color:var(--nxtk-border,rgba(255,255,255,.1))!important}
.nxm-modal-header :is(h1,h2,h3){display:flex;align-items:center;flex-wrap:wrap;gap:10px;color:var(--nxtk-text-bright,#f8f8fc)}
.nxm-modal-close-button{border-radius:var(--nxtk-radius-sm,12px);transition:color .18s,background .18s}
.nxm-modal-close-button:hover{color:var(--nxtk-accent-hover,#ecaa5a);background:var(--nxtk-accent-soft,rgba(217,143,64,.18))}
.nxm-modal-content hr,.nxm-modal-content [class*="border"]{border-color:var(--nxtk-border,rgba(255,255,255,.1))}
.nxm-modal-content .nxm-button{border:1px solid var(--nxtk-accent-border,rgba(217,143,64,.45))!important;border-radius:var(--nxtk-radius-sm,12px)!important;background:linear-gradient(180deg,rgba(255,255,255,.18),rgba(255,255,255,.02)),linear-gradient(135deg,var(--nxtk-accent,#d98f40),var(--nxtk-accent-dim,#b87a30))!important;color:#fff!important;font-weight:600;box-shadow:var(--nxtk-accent-glow,0 0 20px rgba(217,143,64,.24));transition:transform .18s,box-shadow .18s}
.nxm-modal-content .nxm-button:hover{transform:translateY(-1px)}
.nxm-modal-content .nxm-button :is(svg,span){color:inherit!important;fill:currentColor}
.nxm-modal-content :is(button,a):focus-visible{outline:2px solid var(--nxtk-accent-hover,#ecaa5a)!important;outline-offset:2px}
.nxm-modal-content a:not(.nxm-button):hover{color:var(--nxtk-accent-hover,#ecaa5a)}
.nxm-modal-content [class*="bg-surface"]{background-color:rgba(255,255,255,.04)!important;border-color:var(--nxtk-border,rgba(255,255,255,.1))!important}
.nxtk-modal-brand{padding:3px 10px;border:1px solid var(--nxtk-accent-border,rgba(217,143,64,.45));border-radius:999px;background:var(--nxtk-accent-soft,rgba(217,143,64,.18));color:var(--nxtk-accent-hover,#ecaa5a);font:600 11px/1.4 "Inter",system-ui,sans-serif;letter-spacing:.3px;white-space:nowrap}
.nxtk-upsell-hidden{display:none!important}
`;
  const PREMIUM_LINK_DEPTH = 5;
  const modalRootsWatched = new WeakSet();
  let modalSyncTimer = null;

  function downloadModalRoots() {
    const roots = getSearchRoots(document).slice(1);
    const portal = document.getElementById('next-shadow-root')?.shadowRoot;
    if (portal) for (const root of getSearchRoots(portal)) if (!roots.includes(root)) roots.push(root);
    return roots;
  }

  // Nexus's own Premium page, or a control that says "Go premium". A requirement on another site whose
  // address happens to say "premium" is a requirement, and stays.
  function isPremiumLink(node) {
    if (textIs(controlLabel(node), 'goPremium', ['go premium', 'get premium', 'upgrade to premium'])) return true;
    const href = node.getAttribute?.('href');
    if (!href) return false;
    try {
      const url = new URL(href, location.href);
      return /(^|\.)nexusmods\.com$/i.test(url.hostname) && /premium/i.test(url.pathname);
    } catch (_) {
      return false;
    }
  }

  // The banner a "Go premium" link sits in: its ancestors that hold no other link or button, so the
  // requirements around it (their own links) stay.
  function premiumBannerOf(link) {
    let box = link;
    for (let depth = 0; depth < PREMIUM_LINK_DEPTH; depth += 1) {
      const parent = box.parentElement;
      if (!parent || parent.matches('.nxm-modal-content, .nxm-modal-body, [role="dialog"], #download-section')) break;
      if (parent.querySelectorAll('a, button, h1, h2, h3, h4').length > 1) break;
      box = parent;
    }
    return box;
  }

  function themeDownloadModal(root) {
    const modals = root.querySelectorAll('.nxm-modal-content');
    if (!modals.length) return;
    let style = root.querySelector(`style[${MODAL_STYLE_ATTR}]`);
    if (!style) {
      style = document.createElement('style');
      style.setAttribute(MODAL_STYLE_ATTR, '');
      root.append(style);
    }
    const css = MODAL_CSS + (cfg.HidePremiumUpsells ? SHADOW_UPSELL_CSS : '');
    if (style.textContent !== css) style.textContent = css;
    for (const modal of modals) {
      // The extension's own question over a large file's chooser carries its name already.
      if (modal.parentElement?.hasAttribute('data-nxtk-ask')) continue;
      const title = modal.querySelector('.nxm-modal-header :is(h1, h2, h3)');
      if (title && !title.querySelector('.nxtk-modal-brand')) {
        const brand = document.createElement('span');
        brand.className = 'nxtk-modal-brand';
        brand.setAttribute(RD_UI_ATTR, '');
        brand.textContent = NXTK.t('appName', null, 'NexusMods Bypass');
        title.append(brand);
      }
      if (!cfg.HidePremiumUpsells) continue;
      for (const link of modal.querySelectorAll('a, button')) {
        if (!link.closest(`[${RD_UI_ATTR}]`) && isPremiumLink(link)) hideUpsellElement(premiumBannerOf(link));
      }
    }
  }

  function touchesAModal(mutation) {
    if (mutation.target?.closest?.('.nxm-modal-content')) return true;
    for (const node of mutation.addedNodes) {
      if (node.nodeType === 1 && (node.matches('.nxm-modal, .nxm-modal-content') || node.querySelector('.nxm-modal-content'))) return true;
    }
    return false;
  }

  function syncDownloadModals() {
    clearTimeout(modalSyncTimer);
    modalSyncTimer = null;
    for (const root of downloadModalRoots()) {
      themeDownloadModal(root);
      if (modalRootsWatched.has(root) || typeof MutationObserver !== 'function') continue;
      modalRootsWatched.add(root);
      // Only what a window brings: a download's progress changes the card many times a second.
      new MutationObserver((mutations) => {
        if (modalSyncTimer || !mutations.some(touchesAModal)) return;
        modalSyncTimer = setTimeout(syncDownloadModals, 30);
      }).observe(root, { childList: true, subtree: true });
    }
  }

  function upsellBlocker() {
    syncDownloadModals();
    if (!cfg.HidePremiumUpsells) return;
    startPremiumObserver();
    applyUpsellHiding(document);
    document.querySelectorAll('mod-file-download').forEach(hideCardUpsells);
  }

  const UPSELL_FLUSH_DEBOUNCE_MS = 100;
  const UPSELL_FLUSH_MAX_WAIT_MS = 500;
  const UPSELL_FULL_RESCAN_THRESHOLD = 24;

  let pendingUpsellRoots = [];
  let pendingUpsellSince = 0;
  let pendingUpsellNeedsFullScan = false;

  function scheduleUpsellFlush() {
    const now = Date.now();
    if (!pendingUpsellSince) pendingUpsellSince = now;
    if (now - pendingUpsellSince >= UPSELL_FLUSH_MAX_WAIT_MS) {
      flushPendingUpsellRoots();
      return;
    }
    clearTimeout(premiumObserverTimer);
    premiumObserverTimer = setTimeout(flushPendingUpsellRoots, UPSELL_FLUSH_DEBOUNCE_MS);
  }

  function flushPendingUpsellRoots() {
    clearTimeout(premiumObserverTimer);
    premiumObserverTimer = null;
    const connected = pendingUpsellRoots.filter((node) => node.isConnected);
    const needsFullScan = pendingUpsellNeedsFullScan;
    pendingUpsellRoots = [];
    pendingUpsellSince = 0;
    pendingUpsellNeedsFullScan = false;
    if (!cfg.HidePremiumUpsells) return;
    const unique = [...new Set(connected)];
    if (needsFullScan || unique.length > UPSELL_FULL_RESCAN_THRESHOLD) {
      applyUpsellHiding(document);
      return;
    }
    const roots = unique.filter(
      (node) => !unique.some((other) => other !== node && other.contains(node))
    );
    for (const root of roots) {
      applyUpsellHiding(root);
    }
  }

  function startPremiumObserver() {
    if (premiumObserver || !document.body) return;

    premiumObserver = new MutationObserver((mutations) => {
      let queued = false;
      for (const mutation of mutations) {
        let nodes = mutation.addedNodes;
        // Nexus wrote the classes of a hidden element anew and ours went with them: it is looked at again.
        if (mutation.type === 'attributes') {
          if (!mutation.target.dataset.nxtkUpsellHidden || mutation.target.matches('.nxtk-upsell-hidden, .nxtk-ad-hidden')) continue;
          giveBackUpsellElement(mutation.target);
          nodes = [mutation.target];
        }
        for (const node of nodes) {
          if (node.nodeType !== 1) continue;
          if (node.closest && node.closest("[id^=\"nxtk-\"], .nxtk-deck")) continue;

          if (pendingUpsellRoots.length >= UPSELL_FULL_RESCAN_THRESHOLD) pendingUpsellNeedsFullScan = true;
          else pendingUpsellRoots.push(node);
          queued = true;
        }
      }
      if (!queued) return;
      scheduleUpsellFlush();
    });
    premiumObserver.observe(document.body, { childList: true, subtree: true });
  }

  const AD_TIMER_WINDOW_MS = 5 * 60 * 1000;
  const AD_TIMER_REFRESH_MS = 60 * 1000;
  let adTimerWrittenAt = 0;

  function refreshAdTimerCookie() {
    if (!cfg.HidePremiumUpsells) return;
    const now = Date.now();
    if (now - adTimerWrittenAt < AD_TIMER_REFRESH_MS) return;
    try {
      if (typeof document === 'undefined') return;
      if (!/(?:^|\.)nexusmods\.com$/i.test(location.hostname)) return;
      const elapsedAt = Math.round((now + AD_TIMER_WINDOW_MS) / 1000);
      const expires = new Date(now + AD_TIMER_WINDOW_MS).toUTCString();
      document.cookie = `ab=0|${elapsedAt};expires=${expires};domain=nexusmods.com;path=/;SameSite=Lax;Secure`;
      adTimerWrittenAt = now;
    } catch (_) {
    }
  }

  // The marker keeps what the page had, so switching the setting off puts back exactly that: its own
  // aria-hidden (an icon it hides from screen readers, a card it exposes) and no class attribute where
  // it had none.
  function hideUpsellElement(el, className = "nxtk-upsell-hidden") {
    if (!el || !el.dataset || el.dataset.nxtkUpsellHidden) return;
    el.dataset.nxtkUpsellHidden = JSON.stringify({
      ariaHidden: el.getAttribute("aria-hidden"),
      hadClass: el.hasAttribute("class")
    });
    el.classList.add(className);
    el.setAttribute("aria-hidden", "true");
    premiumObserver?.observe(el, { attributes: true, attributeFilter: ['class'] });
  }

  function giveBackUpsellElement(el) {
    let saved = null;
    try { saved = JSON.parse(el.dataset.nxtkUpsellHidden || 'null'); } catch (_) { }
    el.classList.remove('nxtk-upsell-hidden');
    el.classList.remove('nxtk-ad-hidden');
    if (!saved?.hadClass && !el.classList.length) el.removeAttribute('class');
    if (typeof saved?.ariaHidden === 'string') el.setAttribute('aria-hidden', saved.ariaHidden);
    else el.removeAttribute('aria-hidden');
    delete el.dataset.nxtkUpsellHidden;
  }

  function resetUpsellBlocker() {
    if (premiumObserver) {
      premiumObserver.disconnect();
      premiumObserver = null;
    }
    clearTimeout(premiumObserverTimer);
    premiumObserverTimer = null;
    pendingUpsellRoots = [];
    pendingUpsellSince = 0;
    pendingUpsellNeedsFullScan = false;

    const hidden = '.nxtk-upsell-hidden, .nxtk-ad-hidden, [data-nxtk-upsell-hidden]';
    [document, ...downloadModalRoots()].flatMap((root) => [...root.querySelectorAll(hidden)]).forEach(giveBackUpsellElement);

    document.querySelectorAll('mod-file-download').forEach((host) => {
      host.shadowRoot?.querySelectorAll('.nxtk-shadow-style').forEach((style) => {
        style.remove();
      });
    });
  }
  function waitForElement(selector, cb, timeoutMs = 10000) {
    const el = document.querySelector(selector);
    if (el) {
      cb(el);
      return () => undefined;
    }
    const mo = new MutationObserver(() => {
      const found = document.querySelector(selector);
      if (found) { mo.disconnect(); clearTimeout(timer); cb(found); }
    });
    // The whole document: it exists even before the page has a body.
    mo.observe(document, { childList: true, subtree: true });
    const timer = setTimeout(() => mo.disconnect(), timeoutMs);
    return () => {
      mo.disconnect();
      clearTimeout(timer);
    };
  }

  let cancelArchivedFooterWait = null;

  const ARCHIVED_FILE_ID_PATTERN = /^\d{1,12}$/;

  const ARCHIVED_DOWNLOADS_CLASS = 'accordion-downloads';

  // The box of this header's own file. In the classic files tab every file is a dt.file-expander-header
  // with its own dd beside it, all in one dl, and the box is inside that dd; so a box is looked for only
  // up to the next header. Searching the header's parent found the first file's box for every header,
  // and only the first archived file got its buttons (issue #33).
  function findArchivedDownloadBox(header) {
    if (!header) return null;

    for (let node = header.nextElementSibling; node && !node.classList?.contains('file-expander-header'); node = node.nextElementSibling) {
      if (node.classList?.contains(ARCHIVED_DOWNLOADS_CLASS)) return node;
      // Never the box inside an element that holds another file.
      if (node.querySelector?.('.file-expander-header')) continue;
      const inside = node.querySelector?.(`.${ARCHIVED_DOWNLOADS_CLASS}`);
      if (inside) return inside;
    }
    // A header wrapped on its own, together with its box.
    const parent = header.parentElement;
    return parent?.getElementsByClassName('file-expander-header').length === 1
      ? parent.querySelector(`.${ARCHIVED_DOWNLOADS_CLASS}`)
      : null;
  }

  function buildArchivedDownloadLink(href, label) {
    const anchor = document.createElement('a');
    anchor.className = 'btn inline-flex';
    anchor.dataset.nxtkArchive = '1';
    anchor.href = href;
    const span = document.createElement('span');
    span.className = 'flex-label';
    span.textContent = label;
    anchor.appendChild(span);
    return anchor;
  }

  function buildArchivedFilesUrl(value = location.href) {
    try {
      const url = new URL(value, location.href);
      url.searchParams.set('category', 'archived');
      return url.href;
    } catch (_) {
      return '';
    }
  }

  // The mod's file list from the official API (modFiles). The page is still where buttons go; the API
  // supplies the data, so a header Nexus renders without its data-id can still be matched by name.
  let apiFileList = { key: '', files: [] };

  function currentModId() {
    return normalizeModPathname(location.pathname).match(/\/mods\/(\d+)$/)?.[1] || '';
  }

  // The list names an archived file Nexus lists without its id, and gives the version for a Mod Organizer 2
  // .meta (fileVersionOf). Nothing else needs it, so other mod pages do not ask for it.
  function apiFileListWanted() {
    if (cfg.WriteMo2Meta) return true;
    try {
      return !!cfg.HandleArchivedFiles && new URL(location.href).searchParams.get('category') === 'archived';
    } catch (_) {
      return false;
    }
  }

  // One request at a time: a download waiting for a version (startManagedFileDownload) and the page's own
  // pass share it.
  let apiFileListLoad = null;
  function loadApiFileList() {
    apiFileListLoad ||= fetchApiFileList().finally(() => { apiFileListLoad = null; });
    return apiFileListLoad;
  }

  async function fetchApiFileList() {
    const api = officialApi();
    if (!api || !isModPage()) return;
    const modId = currentModId();
    const domain = getGameDomainFromUrl();
    if (!domain || !modId) return;
    // Mod and file ids are scoped to a game; another game's same mod id is a different page.
    const key = `${domain}:${modId}`;
    const prefetchedGameId = await prefetchGameIdFromApi();
    if (`${getGameDomainFromUrl()}:${currentModId()}` !== key) return;
    const gameId = prefetchedGameId || getGameId();
    if (!gameId) return;
    if (apiFileList.key === key) return;
    const files = await api.modFiles({ modId, gameId });
    if (!Array.isArray(files) || `${getGameDomainFromUrl()}:${currentModId()}` !== key) return;
    apiFileList = { key, files };
    // A second pass can now match archived headers that had no id.
    archivedFileHandler();
  }

  function apiFileIdForHeader(header) {
    const modId = currentModId();
    if (!header || apiFileList.key !== `${getGameDomainFromUrl()}:${modId}`) return '';
    const text = String(header.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (!text) return '';
    const matches = apiFileList.files.filter((file) => {
      const name = String(file?.name || '').trim().toLowerCase();
      return name && text.includes(name) && (!file.version || text.includes(String(file.version).toLowerCase()));
    });
    return matches.length === 1 ? String(matches[0].fileId) : '';
  }

  // The version Nexus lists for a file, for the same .meta: the API's file list, else the classic files
  // tab header; '' when neither says.
  // This mod's API entry for a file, while the list loaded is this page's.
  function apiFileEntry(fileId) {
    const id = toFileId(fileId);
    if (!id || apiFileList.key !== `${getGameDomainFromUrl()}:${currentModId()}`) return null;
    return apiFileList.files.find((file) => toFileId(file?.fileId) === id) || null;
  }

  function fileVersionOf(fileId) {
    const id = toFileId(fileId);
    if (!id) return '';
    const listed = apiFileEntry(id)?.version || '';
    const header = document.querySelector(`.file-expander-header[data-id="${id}"]`)?.dataset?.version;
    return String(listed || header || '').trim().slice(0, 40);
  }

  // Nexus can draw the archived list after the page has settled, or draw a file again; the files without
  // buttons then get theirs. Watched only while an archived list is open, as Nexus No Wait ++ does.
  let archivedListObserver = null;
  let archivedPassTimer = null;
  function watchArchivedList(active) {
    if (!active) {
      archivedListObserver?.disconnect();
      archivedListObserver = null;
      clearTimeout(archivedPassTimer);
      return;
    }
    if (archivedListObserver || !document.body) return;
    archivedListObserver = new MutationObserver((mutations) => {
      if (!mutations.some((mutation) => mutation.addedNodes.length)) return;
      clearTimeout(archivedPassTimer);
      archivedPassTimer = setTimeout(archivedFileHandler, 200);
    });
    archivedListObserver.observe(document.body, { childList: true, subtree: true });
  }

  function archivedFileHandler() {
    if (!cfg.HandleArchivedFiles || !isModPage()) {
      watchArchivedList(false);
      return;
    }
    let pageUrl;
    try {
      pageUrl = new URL(location.href);
    } catch (_) {
      watchArchivedList(false);
      return;
    }
    const isArchivedView = pageUrl.searchParams.get('category') === 'archived';
    watchArchivedList(isArchivedView);
    if (pageUrl.searchParams.get('tab') === 'files' && !isArchivedView) {
      const archiveUrl = buildArchivedFilesUrl(pageUrl.href);
      cancelArchivedFooterWait?.();
      cancelArchivedFooterWait = waitForElement('#files-tab-footer', (footer) => {
        if (!cfg.HandleArchivedFiles || !archiveUrl) return;
        const p = footer.querySelector('p');
        if (p) p.dataset.nxtkArchiveHidden = '1';
        const hasArchiveBtn = footer.querySelector('[data-nxtk-archive]');
        if (!hasArchiveBtn) {

          const btn = buildArchivedDownloadLink(
            archiveUrl,
            NXTK.t('btnFileArchive', null, 'File archive')
          );
          btn.classList.add('nxtk-archive-btn');
          footer.appendChild(btn);
        }
      });
    }
    if (!isArchivedView) return;
    const headers = Array.from(document.getElementsByClassName('file-expander-header'));
    const base = getModPagePath() || `${location.origin}${normalizeModPathname(location.pathname)}`;
    const claimed = new Set();
    for (const header of headers) {
      const fileId = String(header?.dataset?.id ?? '')
        || String(header?.id || '').match(/^file-expander-header-(\d+)$/)?.[1]
        || apiFileIdForHeader(header);
      const box = findArchivedDownloadBox(header);
      if (!ARCHIVED_FILE_ID_PATTERN.test(fileId) || !box || box.querySelector('[data-nxtk-archive]')) continue;
      // A notice Nexus put in the box, or a file its virus scan flagged, keeps what Nexus shows: buttons
      // there would only lead to a failed download.
      if (box.querySelector('p') || header.querySelector('.icon-tickunsafe')) continue;

      if (claimed.has(box)) {
        Logger.warn('Archived files: two headers resolved to the same download box; skipping', fileId);
        continue;
      }
      claimed.add(box);
      // Beside Nexus's own parts, which the stylesheet hides in a box with this mark.
      box.dataset.nxtkDone = '1';
      box.append(
        buildArchivedDownloadLink(
          `${base}?tab=files&file_id=${fileId}&nmm=1`,
          NXTK.t('btnModManagerDownload', null, 'Mod manager download')
        ),
        buildArchivedDownloadLink(
          `${base}?tab=files&file_id=${fileId}`,
          NXTK.t('btnManualDownload', null, 'Manual download')
        )
      );
    }
  }

  function resetArchivedFileHandler() {
    watchArchivedList(false);
    document.querySelectorAll('[data-nxtk-archive]').forEach((el) => {
      el.remove();
    });

    document.querySelectorAll('[data-nxtk-archive-hidden]').forEach((el) => {
      delete el.dataset.nxtkArchiveHidden;
    });

    document.querySelectorAll('.accordion-downloads[data-nxtk-done]').forEach((box) => {
      delete box.dataset.nxtkDone;
    });
  }

  function startAutoDownload() {
    autoStartDownload().catch((cause) => handleError(
      null,
      Errors.fromException(cause, { context: 'Starting automatic download' })
    ));
  }

  async function init() {
    cfg = await NexusExt.Storage.getSettings();
    NXTK.setForceEnglish(cfg.ForceEnglish);
    NXTK.setDebugLogging?.(cfg.DebugLogs);
    shownModPage = getModPagePath();
    syncUpsellStylesheet();
    syncNativeFallbackState();
    if (!listenersAttached) {
      attachClickInterceptor();
      interceptRequirementsTab();
      watchStoredSettings();
      watchStoppedDownloads();
      attachSaveNameEvents();
      // A download window opens on a click, in a root that may not have been there before.
      window.addEventListener('click', () => {
        for (const delay of [60, 300, 900]) setTimeout(syncDownloadModals, delay);
      }, true);
      listenersAttached = true;
    }
    if (isCloudflareChallengeDocument()) {
      Logger.info('Cloudflare verification page detected; automatic actions are paused.');
      syncSlowDownloadIntercept();
      return;
    }
    syncSlowDownloadIntercept();
    prefetchGameIdFromApi();
    scheduleDomEnhancements();
    startAutoDownload();
    Logger.debug('NNW module initialized');
  }

  async function onNavigate() {
    const modPage = getModPagePath();
    invalidateDownloadAttempts({ sameMod: !!modPage && modPage === shownModPage });
    shownModPage = modPage;
    clearNativeDownloadPassthrough();
    cfg = await NexusExt.Storage.getSettings();
    syncUpsellStylesheet();
    syncNativeFallbackState();
    cancelArchivedFooterWait?.();
    cancelArchivedFooterWait = null;
    if (isCloudflareChallengeDocument()) {
      syncSlowDownloadIntercept();
      return;
    }
    syncSlowDownloadIntercept();
    prefetchGameIdFromApi();
    scheduleDomEnhancements();
    startAutoDownload();
  }

  function watchStoredSettings() {
    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local' || !changes?.[NXTK.SETTINGS_KEY]) return;
        updateConfig(changes[NXTK.SETTINGS_KEY].newValue);
      });
    } catch (_) {
    }
  }

  function updateConfig(newCfg) {
    const previousCfg = { ...cfg };
    cfg = { ...(NexusExt.Storage?.DEFAULTS || {}), ...(newCfg || {}) };
    NXTK.setForceEnglish(cfg.ForceEnglish);
    NXTK.setDebugLogging?.(cfg.DebugLogs);

    if (!cfg.AutoCloseTab) cancelScheduledTabClose();
    if (isNativeFallbackActive()) startNativeFallbackIfReady();
    syncUpsellStylesheet();

    if (!cfg.HidePremiumUpsells && previousCfg.HidePremiumUpsells) {
      resetUpsellBlocker();
    }

    if (!cfg.HandleArchivedFiles && previousCfg.HandleArchivedFiles) {
      resetArchivedFileHandler();
    }

    scheduleDomEnhancements();
  }

  function isActionablePage() {
    return isModPage() || isNativeFallbackActive();
  }

  window.NexusExt.NNW = {
    hrefWantsNmm,
    fileIdFromNode,
    isDismissControl,
    classifyDownloadControl,
    init,
    onNavigate,
    updateConfig,
    getDownloadUrl,
    answerText,
    failureText,
    fileStanding,
    isActionablePage,
    getGameId,
    getSearchRoots,
    Logger,
    waitForDomSettled,
    parseDownloadURLFromResponse,
    parseNxmDownloadLink,
    refreshAdTimerCookie,
    pickModalHref,
    expandRequirementsSection,
    archivedFileHandler
  };
})();
