(function () {
  'use strict';

  const SETTINGS_KEY = 'nxtk_settings';
  const ERROR_LOG_KEY = 'nxtk_error_log';
  const MAX_LOGGED_ERRORS = 50;
  const TOTAL_DOWNLOADS_KEY = 'nxtk_total_downloads';
  const RATING_PROMPT_KEY = 'nxtk_rating_prompted';
  const RATING_STATE_KEY = 'nxtk_rating_state';
  const GITHUB_REPO_URL = 'https://github.com/thomasthanos/nexusmods-bypass';
  const ISSUE_NEW_URL = `${GITHUB_REPO_URL}/issues/new`;
  const REPORT_ISSUE_URL = `${GITHUB_REPO_URL}/issues/new/choose`;
  const TROUBLESHOOTING_URL = `${GITHUB_REPO_URL}#troubleshooting`;
  // Ideas and questions go to GitHub Discussions; only a bug is an issue, with its diagnostic report.
  // The categories are GitHub's own defaults, so they exist once Discussions is on for the repository.
  const DISCUSSIONS_URL = `${GITHUB_REPO_URL}/discussions`;
  const DISCUSSION_CATEGORIES = Object.freeze({ idea: 'ideas', question: 'q-a' });
  function newDiscussionUrl(kind) {
    const url = new URL(`${DISCUSSIONS_URL}/new`);
    url.searchParams.set('category', DISCUSSION_CATEGORIES[kind] || DISCUSSION_CATEGORIES.idea);
    return url.href;
  }
  // Each store issues its own extension id, so the id is what says where a copy came from —
  // and that is the only listing where its rating can be left. The browser running it says
  // nothing: Edge installs from the Chrome Web Store just as happily as from its own.
  const STORE_LISTINGS = {
    chrome: {
      id: 'chfghiknjhpcncpcjopglefnckckdlpj',
      name: 'Chrome Web Store',
      reviewUrl: 'https://chromewebstore.google.com/detail/nexusmods-bypass/chfghiknjhpcncpcjopglefnckckdlpj/reviews'
    },
    edge: {
      id: 'hcjpcnajmkanhodhpkoinodjbkeolgaa',
      name: 'Edge Add-ons',
      reviewUrl: 'https://microsoftedge.microsoft.com/addons/detail/hcjpcnajmkanhodhpkoinodjbkeolgaa'
    },
    firefox: {
      id: '',
      name: 'Firefox Add-ons',
      reviewUrl: 'https://addons.mozilla.org/en-US/firefox/addon/nexusmods-bypass/reviews/'
    }
  };

  function getStoreListing() {
    try {
      // The Firefox package is built with this marker; no other package carries it.
      if (chrome.runtime.getManifest().browser_specific_settings?.gecko) return STORE_LISTINGS.firefox;
      const id = chrome.runtime.id;
      for (const listing of Object.values(STORE_LISTINGS)) {
        if (listing.id && listing.id === id) return listing;
      }
    } catch (_) {
    }
    // An unpacked or sideloaded copy has an id of its own, which belongs to no listing.
    return STORE_LISTINGS.chrome;
  }

  function getStoreReviewUrl() {
    return getStoreListing().reviewUrl;
  }

  function jDownloaderPermissionOrigins() {
    // Firefox match patterns cannot specify a port. The handoff still calls only port 9666.
    return [getStoreListing() === STORE_LISTINGS.firefox ? 'http://127.0.0.1/*' : 'http://127.0.0.1:9666/*'];
  }

  // Asked at download milestones rather than once and never again, because someone who has
  // used this a thousand times has more reason to say something than someone who has used it
  // twenty-five times. The gaps widen so it never becomes a nag, a dismissal only clears the
  // milestone it was shown for, and following either link ends it for good.
  const RATING_MILESTONES = [25, 120, 500, 1500];
  const RATING_MIN_GAP_MS = 21 * 24 * 60 * 60 * 1000;

  function readRatingState() {
    return new Promise((resolve) => {
      // Anything unreadable resolves as settled, so a storage fault can never nag.
      const settled = { done: true, cleared: 0, askedAt: 0 };
      try {
        if (!chrome?.runtime?.id) {
          resolve(settled);
          return;
        }
        chrome.storage.local.get([RATING_STATE_KEY, RATING_PROMPT_KEY], (result) => {
          if (chrome.runtime.lastError) {
            resolve(settled);
            return;
          }
          const state = result?.[RATING_STATE_KEY];
          if (state && typeof state === 'object') {
            resolve({
              done: state.done === true,
              cleared: Number(state.cleared) || 0,
              askedAt: Number(state.askedAt) || 0,
              snoozeUntil: Number(state.snoozeUntil) || 0,
              runAsked: state.runAsked === true
            });
            return;
          }
          // Already asked once under the old rule. That counts as the first milestone, and
          // the gap runs from now, so an upgrade never produces an ask straight away.
          if (result?.[RATING_PROMPT_KEY]) {
            resolve({ done: false, cleared: RATING_MILESTONES[0], askedAt: Date.now() });
            return;
          }
          resolve({ done: false, cleared: 0, askedAt: 0 });
        });
      } catch (_) {
        resolve(settled);
      }
    });
  }

  function writeRatingState(state) {
    try {
      if (!chrome?.runtime?.id) return;
      chrome.storage.local.set({ [RATING_STATE_KEY]: state }, () => {
        void chrome.runtime.lastError;
      });
    } catch (_) {
    }
  }

  // The milestone that has come due, or 0 when there is nothing to ask about.
  function ratingMilestoneDue(total, state) {
    if (!state || state.done) return 0;
    if (state.snoozeUntil && Date.now() < state.snoozeUntil) return 0;
    const count = Number(total) || 0;
    let due = 0;
    for (const milestone of RATING_MILESTONES) {
      if (count >= milestone && milestone > state.cleared) due = milestone;
    }
    if (!due) return 0;
    if (state.askedAt && Date.now() - state.askedAt < RATING_MIN_GAP_MS) return 0;
    return due;
  }

  function dueRatingMilestone(total) {
    return readRatingState().then((state) => ratingMilestoneDue(total, state));
  }

  function markRatingAsked(milestone) {
    readRatingState().then((state) => {
      writeRatingState({
        ...state,
        done: state.done,
        cleared: Math.max(state.cleared, Number(milestone) || 0),
        askedAt: Date.now()
      });
    });
  }

  function markRatingSettled() {
    readRatingState().then((state) => {
      writeRatingState({ ...state, done: true, cleared: state.cleared, askedAt: Date.now() });
    });
  }

  // A second, gentler trigger: after a few whole collection runs finish cleanly, ask once. "Later"
  // snoozes every ask for two weeks; closing it or following a link ends the run-based ask for good.
  const RUNS_FINISHED_KEY = 'nxtk_runs_finished';
  const RATING_RUN_THRESHOLD = 5;
  const RATING_SNOOZE_MS = 14 * 24 * 60 * 60 * 1000;

  function readRunsFinished() {
    return new Promise((resolve) => {
      try {
        if (!chrome?.runtime?.id) return resolve(0);
        chrome.storage.local.get(RUNS_FINISHED_KEY, (result) => {
          void chrome.runtime.lastError;
          resolve(Number(result?.[RUNS_FINISHED_KEY]) || 0);
        });
      } catch (_) {
        resolve(0);
      }
    });
  }

  async function recordFinishedRun() {
    const next = (await readRunsFinished()) + 1;
    try {
      if (chrome?.runtime?.id) chrome.storage.local.set({ [RUNS_FINISHED_KEY]: next }, () => void chrome.runtime.lastError);
    } catch (_) {
    }
    return next;
  }

  function runPromptDue(runs, state) {
    if (!state || state.done || state.runAsked) return false;
    if (state.snoozeUntil && Date.now() < state.snoozeUntil) return false;
    return (Number(runs) || 0) >= RATING_RUN_THRESHOLD;
  }

  function snoozeRatingPrompt() {
    readRatingState().then((state) => {
      writeRatingState({ ...state, snoozeUntil: Date.now() + RATING_SNOOZE_MS });
    });
  }

  function markRunPromptAnswered() {
    readRatingState().then((state) => writeRatingState({ ...state, runAsked: true }));
  }

  const RATING_STAR_PATH = 'M12 2.6l2.94 5.96 6.58.96-4.76 4.64 1.12 6.55L12 17.7l-5.88 3.01 '
    + '1.12-6.55L2.48 9.52l6.58-.96z';

  // Decoration only: the caller marks the container aria-hidden, and the link text names the store.
  function ratingStarsMarkup(size) {
    const px = Number(size) > 0 ? Math.round(Number(size)) : 14;
    return Array.from({ length: 5 }, () =>
      `<svg viewBox="0 0 24 24" width="${px}" height="${px}"><path d="${RATING_STAR_PATH}"/></svg>`).join('');
  }

  // The popup and the deck ask in the same words, at the same milestones, for the same listing.
  async function prepareRatingPrompt({ includeRuns = false } = {}) {
    const total = await readTotalDownloads();
    const milestone = await dueRatingMilestone(total);
    const listing = getStoreListing();
    if (!milestone) {
      if (!includeRuns) return null;
      const runs = await readRunsFinished();
      if (!runPromptDue(runs, await readRatingState())) return null;
      return {
        milestone: 0,
        kind: 'runs',
        listing,
        copy: t('ratingPromptRuns', [String(runs)],
          `${runs} collections downloaded. If it saved you time, a short review or a GitHub star helps a lot.`),
        reviewText: t('ratingCta', [listing.name], `Rate on ${listing.name}`),
        starText: t('ratingStarCta', null, 'Star on GitHub'),
        laterText: t('ratingLater', null, 'Later'),
        starUrl: GITHUB_REPO_URL
      };
    }
    return {
      kind: 'downloads',
      laterText: t('ratingLater', null, 'Later'),
      milestone,
      listing,
      copy: t('ratingPromptCount', [String(milestone)],
        `${milestone} files downloaded. A short review helps other modders find this.`),
      reviewText: t('ratingCta', [listing.name], `Rate on ${listing.name}`),
      starText: t('ratingStarCta', null, 'Star on GitHub'),
      starUrl: GITHUB_REPO_URL
    };
  }

  const DEFAULTS = {
    AutoStartDownload: true,
    AutoCloseTab: true,
    // Discussion #44: off for another mod manager that opens nxm:// links but is not seen as Vortex.
    CheckVortexOpens: true,
    SkipRequirements: true,
    ShowAlertsOnError: true,
    HandleArchivedFiles: true,
    CloudflareFallback: true,
    HidePremiumUpsells: true,
    ExpandRequirements: false,
    DebugLogs: false,
    AutoErrorReports: false,
    AutoReportDiagnostics: false,
    PrivateDiagnostics: false,
    // Empty: the browser places each file as it places its own downloads. A named file always goes to
    // the browser's download location, which on Opera is not the folder its own downloads use (#34).
    DownloadFolder: '',
    UseCollectionFolder: false,
    CloseTabDelay: 3000,
    RequestTimeout: 30000,
    NDC_pauseBetweenDownload: 5,
    BrowserQueuePauseSeconds: 0,
    NDC_downloadSpeed: 3.2,
    ForceEnglish: false,
    NDC_downloadMethod: 0,
    NDC_smallestFirst: true,
    HideDownloadPopup: true,
    WabbajackImport: false,
    // Official-API migration flags (docs/nexus-site-map.md). Off restores the pre-2.10 behaviour.
    UseOfficialApi: true,
    FollowUpdatePolicy: false,
    WriteMo2Meta: false,
    ShowModActions: true,
    // Browser downloads go to JDownloader (its local External Interface) instead of the browser's save prompt.
    JDownloaderEnabled: false,
    JDownloaderAutostart: true
  };

  // Bounds every writer applies, so a value typed into a field never reaches storage out of range.
  const SETTING_LIMITS = Object.freeze({
    CloseTabDelay: Object.freeze({ min: 0, max: 60000, integer: true }),
    // Diagnostics issue #2: with 5 seconds, a link Nexus gave after 5.3 s failed the download. Nexus often
    // takes that long, so a wait under 15 s is raised to 15 s, a stored one included (each request is).
    RequestTimeout: Object.freeze({ min: 15000, max: 120000, integer: true }),
    NDC_pauseBetweenDownload: Object.freeze({ min: 0, max: 600, integer: true }),
    BrowserQueuePauseSeconds: Object.freeze({ min: 0, minPositive: 30, max: 600, integer: true }),
    NDC_downloadSpeed: Object.freeze({ min: 0.1, max: 1000 }),
    NDC_downloadMethod: Object.freeze({ min: 0, max: 1, integer: true }),
    DownloadFolder: Object.freeze({ maxLength: 100 })
  });

  // Issue #34: "D:\mods" typed as the download folder became Downloads\D mods. A browser lets an
  // extension save only inside its download location, so the setting names a folder there: a drive,
  // a full or home path, or one through a variable such as %USERPROFILE% is not stored.
  function isFullFolderPath(value) {
    return /^\s*(?:[a-z]:|[\\/]|~[\\/]|%[^%\\/]+%)/i.test(String(value ?? ''));
  }

  // The stored form of a setting, or undefined when the value cannot be stored at all.
  function normalizeSetting(key, value) {
    if (!Object.prototype.hasOwnProperty.call(DEFAULTS, key)) return undefined;
    if (typeof value !== typeof DEFAULTS[key]) return undefined;
    if (key === 'DownloadFolder' && isFullFolderPath(value)) return undefined;
    const limits = SETTING_LIMITS[key];
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return undefined;
      if (!limits) return value;
      const rounded = limits.integer ? Math.round(value) : value;
      const minimum = rounded > 0 ? limits.minPositive ?? limits.min : limits.min;
      return Math.min(Math.max(rounded, minimum), limits.max);
    }
    if (typeof value === 'string' && limits?.maxLength) return value.slice(0, limits.maxLength);
    return value;
  }

  const ARCHIVE_FILE_EXTENSIONS = Object.freeze([
    'zip', '7z', 'rar', '001', 'tar', 'gz', 'tgz', 'bz2', 'tbz2', 'xz', 'txz', 'lzma',
    'exe', 'msi', 'jar', 'fomod', 'omod', 'esp', 'esm', 'esl', 'dll'
  ]);
  const DOWNLOAD_FILE_EXTENSIONS = Object.freeze([
    ...ARCHIVE_FILE_EXTENSIONS,
    'txt', 'pdf', 'json', 'xml', 'ini', 'cfg'
  ]);
  // The file name a Nexus download link carries, when it ends in a known extension; '' otherwise.
  function downloadNameFromUrl(url) {
    let name = '';
    try {
      name = decodeURIComponent(new URL(url).pathname.split('/').pop() || '').trim();
    } catch (_) {}
    return new RegExp(`\\.(?:${DOWNLOAD_FILE_EXTENSIONS.join('|')})$`, 'i').test(name) ? name : '';
  }

  // Nexus's classic archive name, "<file name>-<mod id>-<version>-<upload time>", as an older file's link
  // still carries it ("Bruma Adventurer's Start Addon-145599-1-0-0-1743990939"). A newer file's link has no
  // name, and Firefox names a download by its link alone, so the extension names it; "<mod name>-<file id>"
  // was not recognised by mod managers such as Amethyst (Firefox report E-19dstk5, 2026-12-13). '' when the
  // mod id or the upload time is unknown. The upload time is the API's date, in seconds.
  function nexusArchiveBase({ name = '', modId = '', version = '', date = '' } = {}) {
    const label = String(name || '').replace(/\s+/g, ' ').trim();
    const mod = String(modId ?? '').trim();
    let time = Number(date);
    if (time > 1e12) time = Math.floor(time / 1000);
    if (!label || !/^\d{1,12}$/.test(mod) || !Number.isSafeInteger(time) || time <= 0) return '';
    const ver = String(version || '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    return [label.slice(0, 120), mod, ver, String(time)].filter(Boolean).join('-');
  }

  const RATE_LIMIT_BASE_SECONDS = 30;
  const RATE_LIMIT_MAX_SECONDS = 10 * 60;
  const RATE_LIMIT_MAX_STRIKES = 6;

  // Seconds a Retry-After header asks for, or null when there is no usable header.
  function parseRetryAfterSeconds(raw) {
    const header = String(raw ?? '').trim();
    if (!header) return null;
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds);
    const asDate = Date.parse(header);
    return Number.isNaN(asDate) ? null : Math.max(0, Math.round((asDate - Date.now()) / 1000));
  }

  const MIN_HANDOFF_GAP_SECONDS = 2;
  // The wait after a run's first Vortex hand-off. Only the link that starts Vortex reaches it on the
  // command line; one that arrives while Vortex is still loading its window is dropped.
  const VORTEX_STARTUP_GAP_SECONDS = 20;

  // ---- Friendlier setup (3.1.0) ----

  // Presets set a few behaviour switches at once. They never touch pacing (download speed, pause
  // between mods), timeouts, or the ad/Premium panel setting.
  const SETTING_PRESETS = Object.freeze({
    vortex: Object.freeze({
      NDC_downloadMethod: 0, AutoStartDownload: true, AutoCloseTab: true, SkipRequirements: true, HideDownloadPopup: true
    }),
    browser: Object.freeze({
      NDC_downloadMethod: 1, AutoStartDownload: true, AutoCloseTab: false, SkipRequirements: true, HideDownloadPopup: true
    }),
    minimal: Object.freeze({
      AutoStartDownload: false, AutoCloseTab: false, SkipRequirements: false, HandleArchivedFiles: false,
      ShowModActions: false, WabbajackImport: false
    })
  });
  const PRESET_PROTECTED_KEYS = Object.freeze(['NDC_downloadSpeed', 'NDC_pauseBetweenDownload', 'RequestTimeout', 'CloseTabDelay', 'HidePremiumUpsells']);

  // The settings with a preset's values applied (normalized; unknown names change nothing).
  function applyPreset(settings, name) {
    const preset = SETTING_PRESETS[name];
    const next = { ...(settings || {}) };
    if (!preset) return next;
    for (const [key, value] of Object.entries(preset)) {
      if (PRESET_PROTECTED_KEYS.includes(key)) continue;
      const normalized = normalizeSetting(key, value);
      if (normalized !== undefined) next[key] = normalized;
    }
    return next;
  }

  // The preset the settings currently match exactly, or null ("Custom").
  function matchingPreset(settings) {
    for (const [name, preset] of Object.entries(SETTING_PRESETS)) {
      if (Object.entries(preset).every(([key, value]) => (settings?.[key] ?? DEFAULTS[key]) === value)) return name;
    }
    return null;
  }

  // Technical settings shown only under "Advanced".
  const ADVANCED_SETTING_KEYS = Object.freeze([
    'RequestTimeout', 'UseOfficialApi', 'CloudflareFallback'
  ]);

  // Which action buttons an error dialog offers, from the error and what the caller can do.
  // Returns ids in display order: signIn, retryIn, retry, openFilePage, switchToBrowser.
  const FILE_PAGE_ERROR_CODES = new Set(['no_download_url', 'no_nmm_link', 'unsafe_download_url', 'file_not_found',
    'access_denied', 'moderation_hold', 'file_flagged', 'cloudflare', 'mod_unavailable', 'short_file', 'empty_file', 'not_a_file']);
  function errorActionsFor(error, { canRetry = false, filePageUrl = '', method = '', canSwitchToBrowser = false } = {}) {
    const code = error?.code || '';
    const actions = [];
    if (code === 'requires_login') return ['signIn'];
    const wait = Number(error?.retryAfterSeconds) || 0;
    if (canRetry && code === 'rate_limited' && wait > 0) actions.push('retryIn');
    else if (canRetry) actions.push('retry');
    if (filePageUrl && FILE_PAGE_ERROR_CODES.has(code)) actions.push('openFilePage');
    if (canSwitchToBrowser && method === 'vortex' && code !== 'rate_limited' && code !== 'account_suspended') actions.push('switchToBrowser');
    return actions;
  }

  // "1:05" style countdown text for a number of seconds.
  function formatCountdown(seconds) {
    const total = Math.max(0, Math.ceil(Number(seconds) || 0));
    const m = Math.floor(total / 60);
    const sec = String(total % 60).padStart(2, '0');
    return `${m}:${sec}`;
  }

  // Whether Vortex opens for this browser profile, as far as the extension has seen.
  //   confirmed: the user said "yes" (or Vortex visibly took over) and nothing failed since
  //   failStreak: hand-offs in a row with no sign of Vortex (a "no", or nothing happening)
  //   noPrompt: the browser opens nxm:// links without asking first (createNxmPromptGate)
  const VORTEX_OPEN_KEY = 'nxtk_vortex_open';
  const VORTEX_SWITCH_OFFER_STREAK = 2;
  function vortexOpenNext(state, event) {
    const noPrompt = state?.noPrompt === true && event !== 'prompt' ? { noPrompt: true } : {};
    const current = { confirmed: !!state?.confirmed, failStreak: Math.max(0, Number(state?.failStreak) || 0), ...noPrompt };
    switch (event) {
      case 'opened':
      case 'answeredYes':
        return { ...current, confirmed: true, failStreak: 0 };
      case 'answeredNo':
      case 'notDetected':
        return { ...current, confirmed: false, failStreak: current.failStreak + 1 };
      case 'reset':
        return { ...current, confirmed: false, failStreak: 0 };
      case 'noPrompt':
        return { ...current, noPrompt: true };
      default:
        return current;
    }
  }
  const shouldAskVortexOpened = (state) => !state?.confirmed;
  const shouldOfferBrowserSwitch = (state) => (Number(state?.failStreak) || 0) >= VORTEX_SWITCH_OFFER_STREAK;
  const VORTEX_INSTALL_GUIDE_URL = 'https://www.nexusmods.com/about/vortex/';

  function readVortexOpenState() {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get(VORTEX_OPEN_KEY, (result) => {
          if (chrome.runtime.lastError) return resolve(vortexOpenNext(null));
          resolve(vortexOpenNext(result?.[VORTEX_OPEN_KEY]));
        });
      } catch (_) {
        resolve(vortexOpenNext(null));
      }
    });
  }

  async function recordVortexOpenEvent(event) {
    const next = vortexOpenNext(await readVortexOpenState(), event);
    await new Promise((resolve) => {
      try {
        chrome.storage.local.set({ [VORTEX_OPEN_KEY]: next }, () => { void chrome.runtime.lastError; resolve(); });
      } catch (_) {
        resolve();
      }
    });
    return next;
  }

  // A link Vortex treats as harmless: "re-read the membership". It starts Vortex when it is not
  // running and changes nothing, so it can test the nxm:// handler. A Vortex that is already running
  // takes it without coming to the front, so the test only shows anything on a cold start.
  const VORTEX_TEST_LINK = 'nxm://premium';

  // The collection itself. Such a link needs no key: Vortex asks Nexus for the collection with its own
  // sign-in, takes the files it already has, and installs it even when "Install Mods when downloaded" is off
  // (its nexus_integration/util.ts, read on 2026-12-23).
  function vortexCollectionLink(gameDomain, slug, revision) {
    if (!/^[a-z0-9]{1,80}$/i.test(String(gameDomain || '')) || !/^\w{1,40}$/.test(String(slug || ''))) return '';
    const number = Number(revision);
    return `nxm://${gameDomain}/collections/${slug}/revisions/${Number.isSafeInteger(number) && number > 0 ? number : 'latest'}`;
  }

  // A collection's files that are not on Nexus (the API's externalResources): an asset bundled in the
  // collection itself ("bundle"), or one its author links to elsewhere ("browse", "direct"). No run downloads
  // them, so the end-of-run summary lists them. Only a web page is kept as a link.
  function offNexusResources(resources) {
    const webPage = (value) => {
      try {
        const url = new URL(String(value || ''));
        return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '';
      } catch (_) {
        return '';
      }
    };
    return (Array.isArray(resources) ? resources : [])
      .filter((resource) => resource && typeof resource.name === 'string' && resource.name.trim())
      .map((resource) => resource.resourceType === 'bundle'
        ? { name: resource.name.trim(), kind: 'bundled', url: '' }
        : { name: resource.name.trim(), kind: 'offsite', url: webPage(resource.resourceUrl) });
  }

  // Plain text for "Copy list" on the end-of-run summary. A browser run downloaded its files; a Vortex
  // run sent them.
  function formatRunSummaryText({ method = 'vortex', sent = [], skipped = [], failed = [], offNexus = [], account = '' } = {}, t = (k, f) => f) {
    const lines = [];
    const section = (title, items, render) => {
      if (!items.length) return;
      lines.push(`${title} (${items.length})`);
      for (const item of items) lines.push(`- ${render(item)}`);
      lines.push('');
    };
    section(method === 'browser' ? t('summaryDownloaded', 'Downloaded') : t('summarySent', 'Sent'), sent, (i) => i.name);
    section(t('summarySkipped', 'Skipped'), skipped, (i) => `${i.name} (${i.reason})${i.pageUrl ? ` ${i.pageUrl}` : ''}`);
    section(t('summaryFailed', 'Failed'), failed, (i) => `${i.name} (${i.reason ? `${i.reason} [${i.code}]` : i.code})${i.pageUrl ? ` ${i.pageUrl}` : ''}`);
    section(t('summaryOffNexus', 'Not on Nexus'), offNexus, (i) => (i.kind === 'bundled'
      ? `${i.name} (${t('summaryBundledNote', 'inside the collection itself: Vortex adds it when it installs the collection')})`
      : `${i.name} (${t('summaryOffsiteNote', 'download it from its own site')})${i.url ? ` ${i.url}` : ''}`));
    if (account) lines.push(`${t('summaryAccount', 'Nexus account')}: #${account}`);
    return lines.join('\n').trim();
  }

  // The last run of a collection that got every file it was for: when, which files ('all', 'mandatory' or
  // 'optional'), how, and how many. A run like that empties its lists, so that the next one asks for every file
  // again; without this record the history view then said nothing had ever been downloaded. null when there is none.
  function lastCompleteRun(collection) {
    const { at, type, method, count } = collection?.lastComplete || {};
    if (!(Number(at) > 0) || !Number.isInteger(count) || count < 1
      || !['all', 'mandatory', 'optional'].includes(type)) return null;
    return { at: Number(at), type, method: method === 'vortex' ? 'vortex' : 'browser', count };
  }

  // Runs read their own history type. A whole-collection view can include its subset runs, and, given which
  // files each type has now (idsByType), the last complete run as well: its files count as downloaded, or as sent,
  // while the collection still has as many of them. A new revision usually does not, and nothing is claimed then.
  function summarizeCollectionHistory(collection, type, allIds = [], { includeSubsets = false, idsByType = null } = {}) {
    // History can outlive a revision. Count only files on this screen, while retaining the older
    // entries in storage so returning to that revision still has its progress.
    const current = new Set(allIds);
    const types = includeSubsets && type === 'all' ? ['all', 'mandatory', 'optional'] : [type];
    const lastComplete = lastCompleteRun(collection);
    const ofLastRun = (lastComplete && idsByType?.[lastComplete.type]) || [];
    const covered = ofLastRun.length === lastComplete?.count ? ofLastRun : [];
    const collect = (keys, more) => new Set([...keys.flatMap((key) => {
      const ids = collection?.[key];
      return Array.isArray(ids) ? ids : [];
    }), ...more].filter((id) => current.has(id)));
    const downloaded = collect(types, lastComplete?.method === 'vortex' ? [] : covered);
    const sent = collect(types.map(vortexSentType), lastComplete?.method === 'vortex' ? covered : []);
    for (const id of downloaded) sent.delete(id);
    const missing = allIds.filter((id) => !downloaded.has(id));
    // Missing files that were never handed to Vortex either: the opt-in "skip sent" resend.
    const unsent = missing.filter((id) => !sent.has(id));
    return { downloaded: downloaded.size, sent: sent.size, missing, unsent, total: allIds.length,
      ...(idsByType ? { lastComplete } : {}) };
  }

  // Vortex hand-offs are recorded apart from real downloads: the browser cannot see whether Vortex
  // received a link, so a "sent" file is never skipped on a later run (Vortex itself skips files it
  // already has, so re-sending is harmless). One list per history type.
  const VORTEX_SENT_PREFIX = 'vortexSent_';
  const vortexSentType = (type) => `${VORTEX_SENT_PREFIX}${type}`;

  // An nxm:// link is resolved by Vortex the moment it arrives, so it only has to be valid then.
  // Treat a link as expired a little early so it never dies in transit.
  const NXM_EXPIRY_MARGIN_MS = 30 * 1000;

  // The `expires` (unix seconds) and `user_id` query values of an nxm:// link, split by hand (URL
  // parsing of custom schemes differs across Chromium versions). Missing values come back as null.
  function nxmLinkInfo(link) {
    const match = /^nxm:\/\/[^?#]*\?([^#]*)/i.exec(String(link || ''));
    if (!match) return { expiresAt: null, userId: null };
    const params = new URLSearchParams(match[1]);
    const expires = params.get('expires') || '';
    const userId = params.get('user_id') || '';
    return {
      expiresAt: /^\d+$/.test(expires) ? Number(expires) * 1000 : null,
      userId: /^\d+$/.test(userId) ? userId : null
    };
  }

  function isNxmLinkExpired(link, now = Date.now(), marginMs = NXM_EXPIRY_MARGIN_MS) {
    const { expiresAt } = nxmLinkInfo(link);
    return expiresAt !== null && expiresAt - marginMs <= now;
  }

  // Whether a link was signed for a different Nexus account than the one signed in on the page.
  // Unknown on either side is not a mismatch.
  function isNexusUserMismatch(linkUserId, pageUserId) {
    if (!linkUserId || !pageUserId) return false;
    return String(linkUserId) !== String(pageUserId);
  }

  // Whether the first nxm:// hand-off visibly reached another program. Chrome's own "Open xdg-open?"
  // / "Open Vortex?" prompt also blurs the page, and both answers give the focus back, so a blur alone
  // proves nothing: cancelling the prompt must not read as "Vortex opened".
  //   - the page going hidden (another window took over the screen) -> true
  //   - the page losing focus and staying unfocused for maxMs (Vortex holds the focus) -> true
  //   - focus coming back after a blur (prompt answered either way, or dismissed) -> false
  //   - nothing within timeoutMs -> false
  // false means "unknown", and the caller asks the user once. Targets are injectable for tests.
  // Watches whether a nxm:// navigation handed the page over to another app.
  //   - page hidden                         -> opened
  //   - blur with no focus return for maxMs (20 s) -> opened (another window kept focus)
  //   - blur, then focus back within maxMs  -> NOT opened, even after a long-open browser dialog (Chrome's "Open Vortex?" dialog was
  //     cancelled, or dismissed). Chrome does not always fire window 'focus' when its own
  //     external-protocol dialog closes, so document.hasFocus() is polled too.
  //   - nothing within timeoutMs            -> NOT opened
  // onResult(reason) names which rule decided, for the debug log.
  // Page hidden = opened at once; otherwise focus must stay away this long (no return) to count as opened.
  const PROTOCOL_BLUR_OPENED_MS = 20000;

  function waitForProtocolHandoff({
    win = globalThis.window,
    doc = globalThis.document,
    timeoutMs = 4000,
    maxMs = PROTOCOL_BLUR_OPENED_MS,
    pollMs = 250,
    onResult = null
  } = {}) {
    return new Promise((resolve) => {
      // A page that was already in the background shows nothing either way: it has no focus to lose,
      // and it is hidden already. Reading that as "opened" closed the tab and remembered Vortex as
      // working when nothing was known.
      if (doc?.visibilityState === 'hidden') {
        try { onResult?.('started-hidden'); } catch (_) { }
        resolve(false);
        return;
      }
      let done = false;
      let blurTimer = null;
      let pollTimer = null;
      let blurred = false;
      const finish = (value, reason) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        clearTimeout(blurTimer);
        clearInterval(pollTimer);
        win?.removeEventListener?.('blur', onBlur);
        win?.removeEventListener?.('focus', onFocus);
        doc?.removeEventListener?.('visibilitychange', onVisibility);
        doc?.removeEventListener?.('pointerdown', onInteract, true);
        doc?.removeEventListener?.('keydown', onInteract, true);
        try { onResult?.(reason); } catch (_) { }
        resolve(value);
      };
      const hasFocus = () => {
        try { return typeof doc?.hasFocus === 'function' ? doc.hasFocus() : null; } catch (_) { return null; }
      };
      const onBlur = () => {
        if (blurred) return;
        blurred = true;
        clearTimeout(timer);
        blurTimer = setTimeout(() => finish(true, 'blur-persisted'), Math.max(0, maxMs));
        if (pollMs > 0) {
          pollTimer = setInterval(() => {
            if (doc?.visibilityState === 'hidden') return finish(true, 'hidden');
            if (hasFocus() === true) finish(false, 'focus-returned');
          }, pollMs);
        }
      };
      const onFocus = () => { if (blurred) finish(false, 'focus-returned'); };
      // Clicking or typing in the page after the blur means the user is back here, not in Vortex.
      const onInteract = () => { if (blurred) finish(false, 'user-back'); };
      const onVisibility = () => { if (doc?.visibilityState === 'hidden') finish(true, 'hidden'); };
      const timer = setTimeout(() => finish(false, 'no-signal'), timeoutMs);
      win?.addEventListener?.('blur', onBlur);
      win?.addEventListener?.('focus', onFocus);
      doc?.addEventListener?.('visibilitychange', onVisibility);
      doc?.addEventListener?.('pointerdown', onInteract, true);
      doc?.addEventListener?.('keydown', onInteract, true);
      // A dialog may already have taken focus before the watcher started.
      if (hasFocus() === false) onBlur();
    });
  }

  // Whether the browser's own window has the focus: true, false, or null when that cannot be told.
  function browserWindowFocused() {
    return new Promise((resolve) => {
      const answer = (focused) => {
        void chrome.runtime.lastError;
        resolve(typeof focused === 'boolean' ? focused : null);
      };
      setTimeout(resolve, 3000, null);
      try {
        if (chrome.windows?.getCurrent) chrome.windows.getCurrent((current) => answer(current?.focused));
        else chrome.runtime.sendMessage({ type: 'WINDOW_FOCUSED' }, (reply) => answer(reply?.focused));
      } catch (_) {
        resolve(null);
      }
    });
  }

  // Browsers ask before they open a nxm:// link, for every link until "Always allow" is ticked in that question.
  // Firefox drops a link that comes while it asks: of a collection of six, one file reached Vortex and the run said
  // six. Chrome asks six times in a row. A tab that closes takes its question along, and the file with it. So nothing
  // more is sent, and no tab closes, while the browser may be asking.
  // Seen in Firefox 140 and 162 and in Chrome 158 (2026-12-23): while it asks, the page has no focus and gets no mouse
  // or key events, though the browser's window has the focus. That stays so when the person goes to another program
  // and comes back. With the answer the page has the focus again, for some 50 ms at least, until Vortex comes to the
  // front.
  const NXM_PROMPT_MS = 1500;       // the question is up well within this,
  const NXM_PROMPT_LATE_MS = 4000;  // or within this on a slow computer
  const PAGE_INPUT_EVENTS = ['focus', 'pointermove', 'pointerdown', 'wheel', 'keydown'];

  //   sent()             goes right before the page opens a link.
  //   settled(options)   resolves once no question about that link can be open: true, or false when isStopped() said
  //                      so first. onWait(why) is called when there is something to wait for: 'asking', or 'unseen'
  //                      when the page was not in front to see. It may return what to do when the wait is over.
  //   opened(look, ...)  look() says whether another program came to the front (waitForProtocolHandoff). When the
  //                      browser asked, that only saw the question come and go, so it looks again from the answer on.
  // A browser that opens links without asking is remembered (vortexOpenNext, noPrompt), so there a page in the
  // background does not wait for anybody.
  function createNxmPromptGate({
    win = globalThis.window,
    doc = globalThis.document,
    windowFocused = browserWindowFocused,
    readMemory = readVortexOpenState,
    record = recordVortexOpenEvent,
    promptMs = NXM_PROMPT_MS,
    lateMs = NXM_PROMPT_LATE_MS,
    pollMs = 50
  } = {}) {
    let watch = null;
    let noPrompt = null; // null until the memory has been read
    const shown = () => doc?.visibilityState !== 'hidden';
    const inFront = () => shown() && (typeof doc?.hasFocus !== 'function' || doc.hasFocus());

    async function remember(value) {
      if (noPrompt === value) return;
      noPrompt = value;
      await record(value ? 'noPrompt' : 'prompt');
    }

    // How the link went: 'asking', 'unseen', 'quiet' (no question), or 'unknown'.
    async function watchLink(sentAt) {
      const sawIt = inFront();
      noPrompt ??= (await readMemory())?.noPrompt === true;
      if (!sawIt) return noPrompt ? 'quiet' : 'unseen';
      const until = sentAt + (noPrompt ? promptMs : lateMs);
      let looks = 0;
      while (looks || Date.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, pollMs));
        if (inFront()) {
          looks = 0;
          continue;
        }
        const focused = await windowFocused();
        if (focused === null) return 'unknown';
        if (focused && shown()) {
          looks += 1;
          if (looks < 2) continue;
          await remember(false);
          return 'asking';
        }
        // Another program came to the front, Vortex most likely. Or another tab, or something just when a question
        // may have come up: then nobody can tell.
        if (!noPrompt && (looks || (focused && Date.now() - sentAt < promptMs))) return 'unseen';
        break;
      }
      await remember(true);
      return 'quiet';
    }

    // Resolves once the page has the focus, or the mouse or a key reaches it: no question is open then. 'at once' says
    // that a hidden page had it as soon as it was shown, so there was no question either.
    function pageBack(isStopped) {
      return new Promise((resolve) => {
        let shownAt = 0;
        const finish = (value) => {
          clearInterval(timer);
          for (const type of PAGE_INPUT_EVENTS) win?.removeEventListener?.(type, onInput, true);
          doc?.removeEventListener?.('visibilitychange', onShown);
          resolve(value && Date.now() - shownAt < 300 ? 'at once' : value);
        };
        const onInput = (event) => { if (event.isTrusted && (event.type !== 'focus' || inFront())) finish('back'); };
        const onShown = () => { shownAt = shown() ? Date.now() : 0; };
        const timer = setInterval(() => {
          if (isStopped()) finish('');
          else if (inFront()) finish('back');
        }, pollMs * 4);
        for (const type of PAGE_INPUT_EVENTS) win?.addEventListener?.(type, onInput, true);
        doc?.addEventListener?.('visibilitychange', onShown);
      });
    }

    const gate = {
      sent() {
        watch = watchLink(Date.now());
      },
      async settled({ isStopped = () => false, onWait = null } = {}) {
        const why = await watch;
        if (why !== 'asking' && why !== 'unseen') return !isStopped();
        const over = onWait?.(why);
        const back = await pageBack(isStopped);
        watch = null;
        over?.();
        if (why === 'unseen' && back === 'at once') await remember(true);
        return !!back;
      },
      async opened(look, options) {
        const first = look();
        const asked = await watch === 'asking';
        await gate.settled(options);
        return asked ? look() : first;
      }
    };
    return gate;
  }

  // What a browser-download interrupt reason means for a retry. chrome.downloads names the reason
  // (InterruptReason); Firefox uses the same strings. Transient network/server hiccups are retried
  // (with backoff, one file at a time, through Nexus's normal link); problems a retry cannot fix
  // (disk full, access denied, blocked by the browser, the user cancelling) are not.
  const DOWNLOAD_INTERRUPTS = Object.freeze({
    transient: ['NETWORK_FAILED', 'NETWORK_TIMEOUT', 'NETWORK_DISCONNECTED', 'NETWORK_SERVER_DOWN',
      'NETWORK_INVALID_REQUEST', 'SERVER_FAILED', 'SERVER_NO_RANGE', 'SERVER_CONTENT_LENGTH_MISMATCH',
      'SERVER_CROSS_ORIGIN_REDIRECT', 'FILE_FAILED', 'FILE_TRANSIENT_ERROR', 'FILE_HASH_MISMATCH', 'CRASH'],
    // A signed link that expired or was refused: worth one more try with a freshly requested link.
    link: ['SERVER_FORBIDDEN', 'SERVER_UNAUTHORIZED', 'SERVER_CERT_PROBLEM', 'SERVER_BAD_CONTENT'],
    disk: ['FILE_NO_SPACE', 'FILE_ACCESS_DENIED', 'FILE_NAME_TOO_LONG', 'FILE_TOO_LARGE', 'FILE_TOO_SHORT'],
    blocked: ['FILE_VIRUS_INFECTED', 'FILE_BLOCKED', 'FILE_SECURITY_CHECK_FAILED'],
    user: ['USER_CANCELED', 'USER_SHUTDOWN']
  });
  const DOWNLOAD_RETRY_LIMITS = Object.freeze({ transient: 2, link: 1, unknown: 1, disk: 0, blocked: 0, user: 0, size: 1 });
  const IS_FIREFOX = typeof navigator !== 'undefined' && /\bFirefox\//.test(String(navigator.userAgent || ''));

  // Firefox names "CRASH" every failed download that is neither a network nor a file failure: its own
  // download protection's blocks among them (ext-downloads.js DownloadItem.error, and it reports every
  // download's danger as "safe", so the two cannot be told apart). Retrying one only repeated the block
  // (diagnostics #20). In Chromium the same name means the browser went down mid-transfer.
  function classifyDownloadInterrupt(error, { firefox = IS_FIREFOX } = {}) {
    const text = String(error || '').toUpperCase();
    if (firefox && /\bCRASH\b/.test(text)) return { kind: 'blocked', retries: DOWNLOAD_RETRY_LIMITS.blocked };
    if (/\bEMPTY_FILE|SHORT_FILE|NOT_A_FILE|SIZE_MISMATCH/.test(text)) return { kind: 'size', retries: DOWNLOAD_RETRY_LIMITS.size };
    for (const [kind, reasons] of Object.entries(DOWNLOAD_INTERRUPTS)) {
      if (reasons.some((reason) => text.includes(reason))) return { kind, retries: DOWNLOAD_RETRY_LIMITS[kind] };
    }
    return { kind: 'unknown', retries: DOWNLOAD_RETRY_LIMITS.unknown };
  }

  // The error (errors.js) that says it to the person: "NETWORK_FAILED [transient]" is the browser's word for it,
  // "interrupted" ours when it gave none. '' for anything else.
  const INTERRUPT_ERRORS = Object.freeze({ transient: 'short_file', link: 'short_file', unknown: 'short_file',
    disk: 'save_failed', blocked: 'file_blocked', user: 'canceled_in_browser' });
  function interruptErrorCode(reason, options) {
    const name = /^(?:interrupted|[A-Z]+(?:_[A-Z]+)*)(?=$|\s|\[)/.exec(String(reason || ''))?.[0];
    return name ? INTERRUPT_ERRORS[classifyDownloadInterrupt(name, options).kind] || '' : '';
  }

  // Log lines carry a little markup (links to mods, emphasis). Rather than trust every caller to have
  // escaped its input before innerHTML, the markup is parsed inertly and rebuilt from an allowlist:
  // anything else becomes text, and links must point at http(s).
  const SAFE_TAGS = new Set(['A', 'SPAN', 'STRONG', 'B', 'EM', 'I', 'CODE', 'BR', 'SMALL']);
  const SAFE_ATTRS = new Set(['class', 'title', 'target', 'rel', 'href']);

  function setSafeHtml(target, markup) {
    const doc = target?.ownerDocument;
    if (!doc) return;
    const source = doc.createElement('template');
    source.innerHTML = String(markup ?? '');
    const copy = (node, parent) => {
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === 3) {
          parent.appendChild(doc.createTextNode(child.nodeValue));
        } else if (child.nodeType === 1) {
          if (!SAFE_TAGS.has(child.tagName)) {
            copy(child, parent);
            continue;
          }
          const el = doc.createElement(child.tagName.toLowerCase());
          for (const attr of Array.from(child.attributes)) {
            const name = attr.name.toLowerCase();
            if (!SAFE_ATTRS.has(name)) continue;
            if (name === 'href' && !/^https?:\/\//i.test(attr.value.trim())) continue;
            el.setAttribute(name, attr.value);
          }
          if (el.tagName === 'A') el.setAttribute('rel', 'noopener noreferrer');
          copy(child, el);
          parent.appendChild(el);
        }
      }
    };
    target.replaceChildren();
    copy(source.content, target);
  }

  // Exponential backoff with "equal jitter": half the step is fixed, half is random, so several tabs
  // or a restarted worker that failed together do not retry in lockstep.
  function retryDelayMs(attempt, baseMs = 1500, maxMs = 30000, random = Math.random) {
    const step = Math.max(0, (Number(attempt) || 1) - 1);
    const ceiling = Math.min(baseMs * Math.pow(2, step), maxMs);
    return Math.round(ceiling / 2 + random() * (ceiling / 2));
  }

  // Up to +20% on a computed rate-limit wait; never shortens what Nexus asked for.
  function withJitter(ms, random = Math.random) {
    return Math.round(ms * (1 + 0.2 * random()));
  }

  function rateLimitBackoffSeconds(strike) {
    const step = Math.max(0, (Number(strike) || 1) - 1);
    return Math.min(RATE_LIMIT_BASE_SECONDS * Math.pow(2, step), RATE_LIMIT_MAX_SECONDS);
  }

  // A connection that drops mid-run (Wi-Fi, VPN, a laptop waking up) is waited out on the same file:
  // failing it and moving on failed every file after it too, in seconds. The waits grow 30 s, 1, 2, 4,
  // 5 and 5 minutes, about 17 minutes in all; after the last one the run stops, and starting it again
  // carries on from the download history.
  const CONNECTION_FAILURE_CODES = new Set(['offline', 'network_error', 'timeout']);
  const NETWORK_WAIT_BASE_SECONDS = 30;
  const NETWORK_WAIT_MAX_SECONDS = 5 * 60;
  const NETWORK_WAIT_MAX_STRIKES = 6;

  // The code a failure is known by: "short_file (got 10 of 20)" is short_file.
  const failureRoot = (code) => String(code || '').split(/[\s(]/, 1)[0];

  function isConnectionFailure(code) {
    return CONNECTION_FAILURE_CODES.has(failureRoot(code));
  }

  // One reason failing file after file is about the account, the site or the browser, not about the files:
  // a collection of 1,000 files that Nexus answered 403 made 3,000 to 6,000 requests, every one for nothing.
  // A run that meets this many in a row pauses itself and says why; Resume gives it as many again.
  const FAILURE_STREAK_LIMIT = 8;

  // The streak with one more failed file in it. A file that went through, or that Nexus answered for (a
  // removed one is skipped), ends the streak: the caller drops it.
  function nextFailureStreak(streak, code) {
    const root = failureRoot(code) || 'request_failed';
    return { code: root, count: streak?.code === root ? (Number(streak.count) || 0) + 1 : 1 };
  }

  // Why a run paused itself, for the deck and the popup; '' for a pause the person chose.
  function pausedReasonText(code) {
    if (!code) return '';
    if (code === 'rate_limited') {
      return t('pausedRateLimited', null,
        'Paused: Nexus Mods keeps asking to slow down. Wait about an hour, then press play to continue.');
    }
    return t('pausedRepeatedFailures', [String(FAILURE_STREAK_LIMIT)],
      `Paused: ${FAILURE_STREAK_LIMIT} files in a row failed for the same reason. Check that Nexus Mods opens and that you are signed in, then press play to continue.`);
  }

  // Gateway answers and Cloudflare's origin errors: Nexus, or the way to it, is down, not the one file
  // asked for. A plain 500 can be one page's own fault, so it is not one of them. The worker's queue and
  // the page's Vortex run both read this list; 525 was missing from both copies of it, and on 2026-11-11
  // Cloudflare answered 525 (its SSL handshake with Nexus failed) for hours (diagnostics #22, #23).
  const NEXUS_OUTAGE_STATUSES = new Set([502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 530]);

  function networkWaitMs(strike, random = Math.random) {
    const step = Math.max(0, (Number(strike) || 1) - 1);
    return withJitter(Math.min(NETWORK_WAIT_BASE_SECONDS * Math.pow(2, step), NETWORK_WAIT_MAX_SECONDS) * 1000, random);
  }

  // Only a definitive unavailable-file verdict permits advancing without a download. A Cloudflare
  // challenge says nothing about availability: keep the current file for a retry after verification.
  const QUEUE_UNAVAILABLE_CODES = new Set(['mod_unavailable', 'file_not_found', 'moderation_hold', 'file_flagged']);
  const MAX_TRACKED_SKIPS = 200;

  function queueSkipReason(code) {
    const root = failureRoot(code);
    return QUEUE_UNAVAILABLE_CODES.has(root) ? root : '';
  }

  // Skips and per-file failures still space their requests. A real challenge stops the run instead
  // of waiting briefly and testing the next file; server cooldowns are preserved separately.
  function queueItemGapMs() {
    return MIN_HANDOFF_GAP_SECONDS * 1000;
  }

  // A size in KB as Nexus lists it, or 0 when there is none worth ordering by.
  function queueSizeKb(value) {
    const size = Number(value);
    return Number.isFinite(size) && size > 0 ? size : 0;
  }

  // Smallest first. Files with no known size go last, in the order they came, so an unknown size never
  // lands in front of a small file or scatters through the queue.
  function orderQueueBySize(items, sizeOf) {
    return (Array.isArray(items) ? items : [])
      .map((item, index) => ({ item, index, size: queueSizeKb(sizeOf(item)) }))
      .sort((a, b) => {
        if (!a.size !== !b.size) return a.size ? -1 : 1;
        return (a.size - b.size) || (a.index - b.index);
      })
      .map(({ item }) => item);
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  const REDACTED = '[redacted]';

  // A value is a secret by the name in front of it. The name is read word by word, so one with a prefix is
  // caught ("nexusmods_session", "X-Api-Key", "csrfToken") and "monkey" is not taken for a key.
  const SECRET_LAST_WORDS = new Set(['key', 'apikey', 'token', 'secret', 'password', 'passwd', 'pwd', 'auth',
    'authorization', 'cookie', 'cookies', 'session', 'signature', 'credential', 'credentials', 'clearance', 'expires']);
  const SECRET_WORDS = new Set(['csrf', 'xsrf', 'jwt', 'sid']);
  const PRIVATE_NAME = /(?:(?:user|member|session|sess|keypair)id|username)$/;
  // Ordinary words in a log line ("code: no_download_url"), secrets as a URL parameter or a quoted JSON key.
  const PARAMETER_NAMES = new Set(['code', 'state', 'policy', 'md5', 'rip', 'ip', 'user']);

  function isSecretName(name, asParameter) {
    const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    if (!words.length) return false;
    const whole = words.join('');
    return SECRET_LAST_WORDS.has(words[words.length - 1]) || words.some((word) => SECRET_WORDS.has(word))
      || PRIVATE_NAME.test(whole) || (asParameter && PARAMETER_NAMES.has(whole));
  }

  // A whole name, or one right after a percent-encoded character: "key" in "%3Fkey%3D", not "3Fkey".
  const NAME = '(?:(?<![\\w.-]|%(?=[0-9A-Fa-f]{2}))|(?<=%(?:25)*(?!25)[0-9A-Fa-f]{2}))([\\w.-]+)';
  const SECRET_PAIRS = [
    // name="value", 'name': 'value' and the same inside an escaped string (\"name\":\"value\").
    new RegExp(`(\\\\*["'])?${NAME}\\1([ \\t]*[:=][ \\t]*)(\\\\*["'])((?:(?!\\4)(?:\\\\.|[^\\\\\\r\\n]))*)(?:\\4)?`, 'g'),
    // name=value and name%3Dvalue. The empty groups keep the numbering of the one above.
    new RegExp(`()${NAME}([ \\t]*=(?!=)[ \\t]*|%(?:25)*3[Dd])()(?!\\\\+["'])([^&\\s"'<>]+)`, 'g'),
    // name: value and "name": 123
    new RegExp(`(\\\\*["'])?${NAME}\\1([ \\t]*:[ \\t]*)()(?!\\\\+["'])([^,;}"'<>\\r\\n]+)`, 'g')
  ];
  const NOT_A_SECRET = /^\s*(?:null|undefined|true|false)?\s*$/;

  function redactSensitiveValues(value) {
    let text = String(value ?? '');
    if (!text) return text;
    for (const pattern of SECRET_PAIRS) {
      let out = '';
      let from = 0;
      pattern.lastIndex = 0;
      for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
        const [, nameQuote = '', name, separator, quote, content] = match;
        const parameter = !separator.includes(':') || Boolean(nameQuote && quote);
        // An object or a list is not the secret itself; what it holds is looked at next.
        const container = !quote && /^[[{](?!redacted\]|token\])/.test(content);
        if (!isSecretName(name, parameter) || container || NOT_A_SECRET.test(content)) {
          pattern.lastIndex = match.index + nameQuote.length + name.length;
          continue;
        }
        out += `${text.slice(from, match.index)}${nameQuote}${name}${nameQuote}${separator}${quote}${REDACTED}${quote}`;
        from = pattern.lastIndex;
      }
      text = out + text.slice(from);
    }
    return text;
  }

  const URL_SHAPE = /^[a-z][a-z0-9+.-]*:\/\//i;
  const EXTENSION_ORIGIN_PATTERN = /(?:chrome|moz|safari-web|ms-browser)-extension:\/\/[a-z0-9._-]+\//gi;

  // The game and path of an nxm:// link, without credentials or a port. Read by hand: Chromium before
  // 130 parsed a URL of a scheme it did not know as an opaque path, with an empty hostname.
  const NXM_HOST_AND_PATH = /^nxm:\/\/(?:[^/?#]*@)?([^/?#:]*)(?::[^/?#]*)?([^?#]*)/i;

  function nxmHostAndPath(raw) {
    const parts = NXM_HOST_AND_PATH.exec(raw);
    return parts ? { hostname: normalizeHostname(parts[1]), pathname: parts[2] } : null;
  }

  // A report's url fields are not free text, so the personal-data rules are applied here as well: a
  // profile page (/users/name), a file:// path or a value that is not a URL at all names the user too.
  function sanitizeUrlForReport(url) {
    const raw = String(url ?? '').trim();
    if (!raw) return '';
    const notAUrl = () => redactPersonalData(redactSensitiveValues(raw.split(/[?#]/)[0].replace(/\/\/[^/@\s]*@/, '//')))
      .slice(0, 160);
    if (!URL_SHAPE.test(raw)) return notAUrl();
    try {
      const parsed = new URL(raw);
      // An extension page: its path, never the extension's id (Firefox gives each installation its own).
      if (/^(?:chrome|moz|safari-web|ms-browser)-extension:$/.test(parsed.protocol)) return `ext:/${parsed.pathname}`;
      if (parsed.protocol === 'nxm:') {
        const nxm = nxmHostAndPath(raw) || parsed;
        return redactPersonalData('nxm://' + nxm.hostname + nxm.pathname) + (raw.includes('?') ? ' (query removed)' : '');
      }
      if (parsed.protocol === 'file:') return `file://${LOCAL_PATH_MARK}${fileExtension(parsed.pathname)}`;
      const fileId = parsed.searchParams.get('file_id');
      const base = redactPersonalData(parsed.protocol + '//' + parsed.host + parsed.pathname);
      return base + (fileId && /^\d{1,12}$/.test(fileId) ? '?file_id=' + fileId : '');
    } catch (_) {
      return notAUrl();
    }
  }

  // A folder on this computer names its owner and more ("C:\Users\Maria Papadopoulou\...", "D:\...", a network
  // share, "/media/name/..."), so nothing of the path stays but the kind of the file.
  const LOCAL_PATH_MARK = '[path]';
  const FOLDERS = (slash) => `((?:[^\\\\/:*?"<>|\\r\\n]*[^\\\\/:*?"<>|\\s]${slash}+)*)([^\\\\/:*?"<>|\\r\\n]*)`;
  const LOCAL_PATHS = [
    // C:\..., \\server\share\..., and both with the slashes doubled by JSON
    new RegExp(`(?<![\\w\\\\])(?:[A-Za-z]:\\\\+|\\\\{2,}[\\w.$-]+\\\\+)${FOLDERS('\\\\')}`, 'g'),
    new RegExp(`(?<![\\w/])[A-Za-z]:/+${FOLDERS('/')}`, 'g'),
    new RegExp('(?<![\\w.:/\\]~-])(?:~|/(?:home|Users|Volumes|media|mnt|root|run/media|private|tmp|var/folders|storage|sdcard))/+'
      + FOLDERS('/'), 'g')
  ];

  const OWNER_FOLDER = /^(?:[A-Za-z]:[\\/]+(?:Users|Documents and Settings)|\/home|\/Users)[\\/]+$/i;

  function fileExtension(name) {
    const match = /[^\s\\/.][^\\/]*(\.[A-Za-z0-9]{1,8})$/.exec(name);
    return match && !/^\.\d+$/.test(match[1]) ? match[1].toLowerCase() : '';
  }

  function redactLocalPaths(value) {
    let text = value;
    for (const pattern of LOCAL_PATHS) {
      text = text.replace(pattern, (match, folders, last) => {
        // The last part ends at its extension or at the first space. Right after "C:\Users\" it is the
        // person's own name, which can have spaces, so there it takes the rest of the sentence.
        const owner = OWNER_FOLDER.test(match.slice(0, match.length - last.length));
        const name = (owner ? /^[^,;()]*/ : /^(?:[^,;()]*?\.[A-Za-z0-9]{1,8}(?![\w.])|[^\s,;()]*)/).exec(last)[0];
        return LOCAL_PATH_MARK + (owner ? '' : fileExtension(name)) + last.slice(name.length);
      });
    }
    return text;
  }

  // An address, not a version number: "Chrome/143.0.0.0" and "version 1.6.1.0" stay.
  const IPV4 = /(?<![\w.]|[A-Za-z]\/|version\s)(?:\d{1,3}\.){3}\d{1,3}(?![\w.])/gi;
  const IPV6 = /(?<![\w:])(?:[0-9a-f]{0,4}:){2,}[0-9a-f:.]*(?![\w:])/gi;

  function redactAddresses(value) {
    return value
      .replace(IPV4, (match) => (match.split('.').every((part) => Number(part) <= 255) ? '[ip]' : match))
      .replace(IPV6, (match) => {
        if (!/[0-9a-f]/i.test(match)) return match;
        try {
          new URL(`http://[${match}]/`);
          return '[ip]';
        } catch (_) {
          return match; // a time of day, or a line and column
        }
      });
  }

  // Remove credentials and query secrets before diagnostics are shared.
  // Personal data a log line can carry even after URL and key=value redaction: e-mail addresses, local
  // paths, Nexus profile names, IP addresses, cookies, bearer/JWT tokens and long opaque secrets.
  // Applied to everything that reaches the logs or a report.
  const PERSONAL_PATTERNS = [
    [/(\/(?:users|profile)\/)(?!(?:validate|myaccount|register|sign_in)\b)[^/\s"'<>?#&]+/gi, '$1[user]'],
    [/\b(Cookie|Set-Cookie)\s*:\s*[^\r\n]+/gi, '$1: [redacted]'],
    [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]'],
    [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[jwt]'],
    // A base64 key, which "+", "/" and "=" cut into pieces too short for the two rules below.
    [/(?<![\w+/=-])(?=[\w/-]*[+=])[\w+/=-]{32,}/g,
      (match) => (/\d/.test(match) && /[a-z]/.test(match) && /[A-Z]/.test(match) ? '[token]' : match)],
    [/\b[A-Fa-f0-9]{32,}\b/g, '[token]'],
    [/\b[A-Za-z0-9_-]{40,}\b/g, '[token]']
  ];

  function redactPersonalData(value) {
    let text = String(value ?? '').replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]');
    text = redactLocalPaths(text);
    for (const [pattern, replacement] of PERSONAL_PATTERNS) text = text.replace(pattern, replacement);
    return redactAddresses(text);
  }

  // The signed address of a file is often logged without its host ("/1704/1/a.7z?md5=...&expires=..."). As in a
  // full URL, only the number of a file stays of a query.
  const RELATIVE_QUERY = /(\/[^\s"'<>?#]*)\?([^\s"'<>()[\]{}]+)/g;

  function dropRelativeQueries(text) {
    return text.replace(RELATIVE_QUERY, (_match, path, query) => {
      const fileId = /(?:^|&)file_id=(\d{1,12})(?=&|$)/.exec(query);
      return path + (fileId ? `?file_id=${fileId[1]}` : '');
    });
  }

  // Several of the patterns above backtrack quadratically on a long run without whitespace (100 KB
  // took 15-28 s, blocking the worker or the page), and everything past maxLength is cut anyway. So
  // only a bounded head is scanned. A secret cut at that boundary would no longer match its pattern,
  // so the run the cut lands in is dropped whole instead of being kept half-redacted.
  const SCAN_SLACK_CHARS = 512;
  function boundForScan(text, maxLength) {
    if (!Number.isFinite(maxLength) || maxLength < 0) return text;
    const limit = Math.floor(maxLength) * 2 + SCAN_SLACK_CHARS;
    if (text.length <= limit) return text;
    if (/\s/.test(text.charAt(limit))) return text.slice(0, limit);
    let cut = limit;
    while (cut > 0 && !/\s/.test(text.charAt(cut - 1))) cut -= 1;
    return `${text.slice(0, cut)}…`;
  }

  function sanitizeDiagnosticText(value, maxLength = 1500) {
    // NUL first: a JSON.parse error on a body that starts with one carries it into the message, and the
    // private dashboard refuses any report with a NUL, which made the reporter delete it.
    let text = boundForScan(String(value ?? '').split(String.fromCharCode(0)).join(''), maxLength);
    if (!text) return text;
    text = text.replace(EXTENSION_ORIGIN_PATTERN, 'ext://');
    text = text.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi, (match) => sanitizeUrlForReport(match));
    text = redactSensitiveValues(dropRelativeQueries(text));
    text = redactPersonalData(text);
    return text.slice(0, maxLength);
  }

  // Used by both manual and automatic reports; send only a redacted Nexus path, without queries.
  function reportPagePath(url) {
    try {
      const parsed = new URL(String(url || ''));
      if (!/(^|\.)nexusmods\.com$/i.test(parsed.hostname)) return '';
      return sanitizeDiagnosticText(parsed.pathname, 200).replace(/[?#].*$/, '');
    } catch (_) {
      return '';
    }
  }

  function reportPageType(url) {
    const path = reportPagePath(url);
    if (/\/collections(?:\/|$)/.test(path)) return 'collection';
    if (/\/mods(?:\/|$)/.test(path)) return 'mod';
    return path ? 'nexus' : 'extension';
  }

  // Opera (GX included) lists itself among its brands and keeps "OPR/" in its user agent. Opera saves a
  // file an extension names in the system Downloads folder, not in its own download location (#34).
  function isOperaBrowser(nav = globalThis.navigator) {
    const brands = nav?.userAgentData?.brands;
    if (Array.isArray(brands) && brands.some((entry) => /\bOpera\b/i.test(String(entry?.brand || '')))) return true;
    return /\bOPR\//.test(String(nav?.userAgent || ''));
  }

  function reportBrowserName(value) {
    const ua = String(value || '');
    for (const [pattern, name] of [
      [/\bEdg(?:A|iOS)?\/(\d+)/i, 'Edge'], [/\bOPR\/(\d+)/i, 'Opera'],
      [/\b(?:Firefox|FxiOS)\/(\d+)/i, 'Firefox'], [/\b(?:Chrome|CriOS)\/(\d+)/i, 'Chrome']
    ]) {
      const match = ua.match(pattern);
      if (match) return `${name} ${match[1]}`;
    }
    return 'Unknown browser';
  }

  // The word after "file", "game", "collection" or "mod" is masked: it can be an id, a game domain or
  // a collection slug. The words the extension's own messages put there are kept, or "Loading mod
  // files" and "Loading mod details" both read "Loading mod [id]".
  const NOT_AN_ID = new Set(['files', 'file', 'details', 'revisions', 'revision', 'page', 'pages', 'link', 'links',
    'download', 'downloads', 'list', 'data', 'metadata', 'info', 'requirements', 'queue', 'header', 'name', 'card',
    'tab', 'actions', 'action', 'update', 'updates', 'archive', 'hash', 'search', 'check', 'contents', 'manager',
    'id', 'ids', 'size', 'version', 'versions', 'history', 'is', 'was', 'for', 'from', 'to', 'in', 'on', 'of',
    'with', 'and', 'or', 'not', 'that', 'the', 'a', 'an', 'under', 'being', 'has', 'had', 'names']);
  function autoDiagnosticText(value, limit = 160) {
    return sanitizeDiagnosticText(value, 1500)
      .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi, '[link]')
      .replace(/\b(file|game|collection|mod)\s+([^\s,()|]+)/gi,
        (match, noun, word) => (NOT_AN_ID.has(word.toLowerCase().replace(/[.;:!?]+$/, '')) ? match : `${noun} [id]`))
      // A number can name a file, a mod or an account; an HTTP status names none of them and is what a
      // report about a failed request most needs.
      .replace(/(\bHTTP )?\b\d+\b/g, (match, http) => (http && /^HTTP \d{3}$/.test(match) ? match : `${http || ''}#`))
      .slice(0, limit);
  }

  // The first frame in the extension's own scripts: its function, script, line and column. V8 writes
  // "at Receiver.fn (url:line:col)" (with "async " or "new " before it), SpiderMonkey and JavaScriptCore
  // "fn@url:line:col" (with "async*"); without the receiver and those markers the same function reads the
  // same in every browser. A nested Firefox closure ("outer/<") or Object.<anonymous> has no name.
  // Only a packaged script name leaves here, never a user's extension ID or a Nexus URL.
  const EXTENSION_FRAME = /(?:ext:\/\/|(?:chrome|moz|safari-web|ms-browser)-extension:\/\/[^/]+\/)([\w/.-]+\.js):(\d+):(\d+)/;

  function frameFunctionName(raw) {
    const name = String(raw || '').trim().replace(/^(?:async\*|async\s+|new\s+)+/, '');
    if (!name || /[/<>\s()]/.test(name)) return '';
    const last = name.split('.').pop();
    return /^[A-Za-z_$][\w$]{0,63}$/.test(last) ? last : '';
  }

  function extensionFrame(stack) {
    for (const line of String(stack || '').split('\n')) {
      const at = EXTENSION_FRAME.exec(line);
      if (!at) continue;
      const before = line.slice(0, at.index);
      const v8 = /^\s*at\s+(.*?)\s*\(?\s*$/.exec(before);
      const name = frameFunctionName(v8 ? v8[1] : before.replace(/@\s*$/, ''));
      return { name, file: at[1], line: at[2], column: at[3] };
    }
    return null;
  }

  function errorReference(error) {
    // The column is left out: engines count it differently, and the same fault from Chrome and Firefox
    // must have one reference (the relay de-duplicates Discord messages by it).
    const frame = extensionFrame(error?.stack);
    const signature = [String(error?.code || ''), error?.causeCode || '', error?.status || '',
      autoDiagnosticText(error?.context), frame ? `${frame.file}:${frame.line}` : ''].join('|');
    let hash = 5381;
    for (let i = 0; i < signature.length; i += 1) hash = (((hash << 5) + hash) ^ signature.charCodeAt(i)) >>> 0;
    return `E-${hash.toString(36).padStart(7, '0')}`;
  }

  function autoReportDetails(entry) {
    const frame = extensionFrame(entry.stack);
    return {
      reference: errorReference(entry),
      severity: /uncaught|unhandled|background_error/.test(entry.code) ? 'critical' : 'error',
      page: reportPageType(entry.url),
      error: {
        code: String(entry.code || 'request_failed').slice(0, 80),
        causeCode: String(entry.causeCode || '').slice(0, 80),
        status: Number.isInteger(entry.status) ? entry.status : null,
        context: autoDiagnosticText(entry.context),
        message: autoDiagnosticText(entry.technicalMessage, 300),
        action: autoDiagnosticText(entry.action),
        // "function@script:line:column", so the dashboard can tell two faults in one script apart.
        frame: frame ? `${frame.name ? `${frame.name}@` : ''}${frame.file}:${frame.line}:${frame.column}` : ''
      }
    };
  }

  // These are public file identifiers, not signed URLs or account IDs. They stay local unless
  // reviewed in a manual report or the separate extended-automatic consent is enabled.
  function reportFileIdentity(value) {
    if (!value || typeof value !== 'object') return null;
    const out = {};
    for (const key of ['expectedId', 'receivedId']) {
      const id = String(value[key] ?? '');
      if (/^[1-9]\d{0,15}$/.test(id) && Number.isSafeInteger(Number(id))) out[key] = id;
    }
    return Object.keys(out).length ? out : null;
  }

  function autoReportDiagnostics(entry, log, now = Date.now()) {
    const incidentAt = Number.isFinite(entry.at) && entry.at > 0 ? Math.min(entry.at, now) : now;
    const page = reportPageType(entry.url);
    const file = reportFileIdentity(entry.fileIdentity);
    // The lines of its own attempt belong to it wherever they were written: a collection's come from the worker.
    const ownAttempt = (line) => ATTEMPT_ID.test(String(entry.run || '')) && line.run === entry.run;
    const logs = (Array.isArray(log) ? log : []).slice(-500)
      .filter((line) => Number.isFinite(line?.at) && line.at >= incidentAt - 120000 && line.at <= incidentAt
        && (ownAttempt(line) || String(line.page || '').replace(/^mod-file$/, 'mod') === page))
      .slice(-20).map((line) => ({
        at: new Date(line.at).toISOString(),
        level: ['debug', 'info', 'warn', 'error'].includes(line.level) ? line.level : 'info',
        page,
        text: sanitizeDiagnosticText(debugLineText(line), 400)
      }));
    return { consent: 'extended-v1', ...(file ? { file } : {}), logs };
  }

  // Human-readable durations and sizes for the collection deck. Units come from Intl, so every UI
  // language gets its own short forms ("7d 8h", "7 T. 8 Std.") without extra catalogue strings.
  function uiLocale() {
    try {
      if (forceEnglish) return 'en';
      return chrome?.i18n?.getUILanguage?.() || 'en';
    } catch (_) {
      return 'en';
    }
  }

  function formatUnit(value, unit, locale) {
    try {
      return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'narrow', maximumFractionDigits: 0 }).format(value);
    } catch (_) {
      return `${value}${{ day: 'd', hour: 'h', minute: 'm', second: 's' }[unit]}`;
    }
  }

  // Two largest non-zero units: "7d 8h", "3h 12m", "45m", "30s".
  function formatEta(totalSeconds, locale = uiLocale()) {
    let rest = Math.max(0, Math.round(Number(totalSeconds) || 0));
    const parts = [];
    for (const [unit, size] of [['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]]) {
      const amount = Math.floor(rest / size);
      rest -= amount * size;
      if (amount || (parts.length && parts.length < 2)) parts.push([unit, amount]);
      if (parts.length === 2) break;
    }
    if (!parts.length) parts.push(['second', 0]);
    // "45m 0s" reads as noise; drop a trailing zero.
    if (parts.length === 2 && parts[1][1] === 0) parts.pop();
    return parts.map(([unit, amount]) => formatUnit(amount, unit, locale)).join(' ');
  }

  function formatBytes(bytes, locale = uiLocale()) {
    let value = Math.max(0, Number(bytes) || 0);
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let index = 0;
    while (value >= 1024 && index < units.length - 1) { value /= 1024; index += 1; }
    const digits = index === 0 || value >= 100 ? 0 : 1;
    let number;
    try {
      number = new Intl.NumberFormat(locale, { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(value);
    } catch (_) {
      number = value.toFixed(digits);
    }
    return `${number} ${units[index]}`;
  }

  // Remaining-time estimate for a collection queue. The old figure divided all bytes by all
  // transfer time; with smallest-first ordering the first files are tiny and latency-bound, so the
  // measured "speed" was a fraction of the real one and the estimate ran to years. Here each file
  // costs a fixed latency (measured on small files) plus bytes over a throughput measured only on
  // files large enough to show it, both smoothed (EMA). Until such a file has finished, the
  // configured download speed stands in. Samples across pauses or rate-limit waits are discarded.
  const ETA_LARGE_BYTES = 1024 * 1024;
  function createQueueEta(sizesKb, { fallbackMBps = 3.2, now = () => Date.now(), alpha = 0.25 } = {}) {
    const sizes = (Array.isArray(sizesKb) ? sizesKb : []).map((value) => (Number(value) > 0 ? Number(value) * 1024 : 0));
    const known = sizes.filter((value) => value > 0);
    const averageBytes = known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : 0;
    const sizeOf = (index) => (sizes[index] > 0 ? sizes[index] : averageBytes);
    const ema = (previous, sample) => (previous === null ? sample : previous + alpha * (sample - previous));

    let latency = null;
    let rate = null;
    let gap = null;
    let startedAt = null;
    let completedAt = null;
    let spoiled = false;
    let samples = 0;

    return {
      itemStarted() {
        const at = now();
        if (completedAt !== null && !spoiled) gap = ema(gap, (at - completedAt) / 1000);
        startedAt = at;
        completedAt = null;
        spoiled = false;
      },
      itemCompleted(index) {
        const at = now();
        if (startedAt !== null && !spoiled) {
          const seconds = Math.max(0.001, (at - startedAt) / 1000);
          const size = sizeOf(index);
          if (size >= ETA_LARGE_BYTES) {
            const transfer = Math.max(seconds - (latency || 0), seconds * 0.25);
            rate = ema(rate, size / transfer);
          } else {
            latency = ema(latency, seconds);
          }
          samples += 1;
        }
        startedAt = null;
        completedAt = at;
      },
      spoil() {
        spoiled = true;
      },
      // Zero means there is nothing honest to say yet.
      remainingSeconds(index, total) {
        if (!samples || !known.length) return 0;
        const throughput = rate || Math.max(0.1, Number(fallbackMBps) || 3.2) * 1024 * 1024;
        let seconds = 0;
        for (let cursor = Math.max(0, index); cursor < total; cursor += 1) {
          const size = sizeOf(cursor);
          seconds += (latency || 0) + (size >= ETA_LARGE_BYTES || latency === null ? size / throughput : 0) + (gap || 0);
        }
        return seconds;
      },
      get state() {
        return { latency, rate, gap, samples };
      }
    };
  }

  // Page settings deep link: any Nexus page with this hash opens the in-page settings once it loads.
  const PAGE_SETTINGS_HASH = '#nxtk-settings';
  function isNexusPageUrl(value) {
    try {
      const url = new URL(String(value || ''));
      const host = url.hostname.toLowerCase();
      // The content scripts run on www.nexusmods.com only (manifest content_scripts.matches).
      return url.protocol === 'https:' && host === 'www.nexusmods.com';
    } catch (_) {
      return false;
    }
  }
  function pageSettingsUrl(value) {
    const base = isNexusPageUrl(value) ? new URL(String(value)) : new URL('https://www.nexusmods.com/');
    base.hash = PAGE_SETTINGS_HASH;
    return base.href;
  }

  // The relay allows extension origins through standard CORS. Reporting is opt-in and requires
  // no extra host permission or permission prompt. Secrets stay in the relay.
  const RELAY_ORIGIN = 'https://nexusmods-bypass-relay.mariosthanos3.workers.dev';
  // The deployed Worker is configured and has passed the live health and report-delivery checks.
  // Builds can override this with NXTK_RELAY_CONFIGURED=1/0 (tools/build-zip.mjs). While false,
  // Send shows as unavailable and the report page offers the GitHub issue route instead.
  const RELAY_CONFIGURED = true;
  const RELAY_REPORT_URL = `${RELAY_ORIGIN}/v1/report`;
  const RELAY_HEALTH_URL = `${RELAY_ORIGIN}/v1/health`;
  const REPORT_SCHEMA_VERSION = 1;
  const MAX_REPORT_BYTES = 60 * 1024;

  // Opt-in debug log: when "Debug logs" is on, every Logger line also goes to a ring buffer kept by
  // the background worker (DEBUG_LOG_KEY), so a report can include what led up to a problem across
  // page loads. Off by default; nothing is kept while it is off.
  const DEBUG_LOG_KEY = 'nxtk_debug_log';
  const MAX_DEBUG_ENTRIES = 400;
  let debugPersist = false;
  let debugPending = [];
  let debugFlushTimer = null;

  function setDebugLogging(enabled) {
    debugPersist = !!enabled;
    if (!debugPersist) debugPending = [];
  }

  function debugPageType() {
    try {
      const path = typeof location !== 'undefined' ? location.pathname || '' : '';
      if (/\/collections\//.test(path)) return 'collection';
      if (/\/mods\/\d+/.test(path)) return /file_id=/.test(location.search) ? 'mod-file' : 'mod';
      if (typeof location !== 'undefined' && /^(chrome|moz)-extension:/.test(location.protocol)) return 'extension';
      // Any other Nexus page, named as reportPageType names it, or its lines never reach a report about it.
      return path ? 'nexus' : 'worker';
    } catch (_) {
      return 'unknown';
    }
  }

  function flushDebugLog() {
    clearTimeout(debugFlushTimer);
    debugFlushTimer = null;
    const entries = debugPending;
    debugPending = [];
    try {
      if (!chrome?.runtime?.id || !entries.length) return;
      chrome.runtime.sendMessage({ type: 'DEBUG_LOG_APPEND', payload: { entries } }, () => void chrome.runtime.lastError);
    } catch (_) {
    }
  }

  // What a debug line can carry beside its text: the download attempt it belongs to, the stage that attempt
  // reached, how long the stage took, and where the file goes. Anything else a caller adds is dropped.
  const DEBUG_DESTINATIONS = new Set(['vortex', 'browser', 'jdownloader', 'native']);
  const MAX_STEP_MS = 24 * 60 * 60 * 1000;
  const ATTEMPT_ID = /^A-[2-9A-HJ-NP-Z]{4}$/;

  function debugStepFields(raw) {
    const fields = {};
    if (ATTEMPT_ID.test(String(raw?.run || ''))) fields.run = raw.run;
    if (/^[a-z][a-z-]{1,19}$/.test(String(raw?.stage || ''))) fields.stage = raw.stage;
    if (Number.isFinite(raw?.ms) && raw.ms >= 0 && raw.ms <= MAX_STEP_MS) fields.ms = Math.round(raw.ms);
    if (DEBUG_DESTINATIONS.has(raw?.dest)) fields.dest = raw.dest;
    return fields;
  }

  // A debug line as text, the way a report, a copy and an export carry it: a report's lines have no fields of
  // their own for the attempt and its stage.
  function debugLineText(line) {
    const { run, stage, ms, dest } = debugStepFields(line);
    const step = [run, stage, ms === undefined ? '' : `${ms}ms`, dest].filter(Boolean).join(' ');
    return `${step ? `[${step}] ` : ''}${String(line?.text ?? '')}`;
  }

  // Lines worth not losing to a tab that closes or navigates inside the 2 s batching window.
  const DEBUG_FLUSH_NOW_PATTERN = /^Vortex hand-off/;

  function queueDebugEntry(level, text, step = null) {
    if (!debugPersist || !text) return;
    debugPending.push({ at: Date.now(), level: String(level || 'info'), page: debugPageType(), text,
      ...debugStepFields({ run: attemptId(), ...step }) });
    if (debugPending.length > 100) debugPending.splice(0, debugPending.length - 100);
    if (level === 'error' || DEBUG_FLUSH_NOW_PATTERN.test(text)) return flushDebugLog();
    if (debugFlushTimer) return;
    debugFlushTimer = setTimeout(flushDebugLog, 2000);
  }

  // A closing tab (auto-close after a Vortex send) must not drop the batch.
  try {
    globalThis.addEventListener?.('pagehide', flushDebugLog);
    globalThis.document?.addEventListener?.('visibilitychange', () => {
      if (globalThis.document.visibilityState === 'hidden') flushDebugLog();
    });
  } catch (_) {
  }

  const DOWNLOAD_METHOD_VORTEX = 0;
  const MAX_DOWNLOAD_URL_CHARS = 2048;
  const NEXUS_SITE_HOSTS = ['nexusmods.com'];
  const NEXUS_FILE_HOSTS = ['nexusmods.com', 'nexus-cdn.com'];

  function normalizeHostname(hostname) {
    const host = String(hostname || '').toLowerCase();
    return host.endsWith('.') ? host.slice(0, -1) : host;
  }

  function hostMatches(hostname, apexList) {
    const host = normalizeHostname(hostname);
    return apexList.some((apex) => host === apex || host.endsWith('.' + apex));
  }

  function validateDownloadTarget(url, { method = DOWNLOAD_METHOD_VORTEX } = {}) {
    const raw = String(url ?? '').trim();
    if (!raw) return { ok: false, detail: 'empty' };
    if (raw.length > MAX_DOWNLOAD_URL_CHARS) return { ok: false, detail: 'too-long' };

    let parsed;
    try {
      parsed = new URL(raw);
    } catch (_) {
      return { ok: false, detail: 'not-a-url' };
    }

    if (parsed.username || parsed.password) return { ok: false, detail: 'embedded-credentials' };

    if (method === DOWNLOAD_METHOD_VORTEX) {
      if (parsed.protocol !== 'nxm:') return { ok: false, detail: 'bad-protocol:' + parsed.protocol.replace(':', '') };
      const missing = ['key', 'expires', 'user_id'].filter((name) => !parsed.searchParams.get(name));
      if (missing.length) return { ok: false, detail: 'missing-nxm-params:' + missing.join(',') };
      return { ok: true, url: raw, hostname: normalizeHostname((nxmHostAndPath(raw) || parsed).hostname) };
    }

    if (parsed.protocol !== 'https:') return { ok: false, detail: 'bad-protocol:' + parsed.protocol.replace(':', '') };
    if (!hostMatches(parsed.hostname, NEXUS_FILE_HOSTS)) {
      return { ok: false, detail: 'host-not-allowed:' + normalizeHostname(parsed.hostname) };
    }
    return { ok: true, url: raw, hostname: normalizeHostname(parsed.hostname) };
  }

  function isSafeNexusPageUrl(url) {
    const raw = String(url ?? '').trim();
    if (!raw || raw.length > MAX_DOWNLOAD_URL_CHARS) return false;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== 'https:') return false;
      if (parsed.username || parsed.password) return false;
      return hostMatches(parsed.hostname, NEXUS_SITE_HOSTS);
    } catch (_) {
      return false;
    }
  }

  // Where a collection run Nexus stopped for its browser check (CloudflareFallback) sends the person to
  // complete it: the file's mod page without its file id, so Auto-start cannot start that file beside the
  // run, or else the site's home page. Nexus asks for the same check on every one of its pages.
  function checkPageUrl(url) {
    if (!isSafeNexusPageUrl(url)) return '';
    try {
      const parsed = new URL(String(url).trim());
      const modPage = /^\/[a-z0-9-]{1,80}\/mods\/\d{1,12}(?=\/|$)/i.exec(parsed.pathname)?.[0];
      return `${parsed.origin}${modPage || '/'}`;
    } catch (_) {
      return '';
    }
  }

  const TRIGGER_LABELS = {
    manual: 'manual (you clicked a download button)',
    automatic: 'automatic (started by the extension)',
    collection: 'collection run (queued by the download deck)',
    fallback: 'Cloudflare fallback (handed back to the native Nexus button)',
    popup: 'popup action'
  };

  const METHOD_LABELS = {
    vortex: 'Vortex handoff (nxm:)',
    browser: 'browser download',
    native: 'native Nexus control'
  };

  let activity = {};

  // Each start of a download, one file or a whole collection, is an attempt with a short id of its own, so the
  // lines and errors it leaves in the log can be read together. No 0, 1, I or O: people read them out.
  const ATTEMPT_LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const NEW_ATTEMPT_TRIGGERS = new Set(['manual', 'automatic', 'collection']);
  const ATTEMPT_IDLE_MS = 10 * 60 * 1000;

  function newAttemptId(random = Math.random) {
    return `A-${Array.from({ length: 4 }, () => ATTEMPT_LETTERS[Math.floor(random() * ATTEMPT_LETTERS.length)]).join('')}`;
  }

  // The attempt under way, '' for none. One that has been quiet for ten minutes is over: what the page does
  // after that is not part of it.
  function attemptId() {
    return activity.run && Date.now() - activity.at < ATTEMPT_IDLE_MS ? activity.run : '';
  }

  const MAX_TRAIL_ENTRIES = 8;
  const MAX_TRAIL_CHARS = 90;
  const activityTrail = [];

  function trailText(args) {
    const parts = (Array.isArray(args) ? args : [args]).map((value) => {
      if (typeof value === 'string') return value;
      if (value instanceof Error) return value.message;
      if (value && typeof value === 'object') return String(value.code || value.message || '');
      return String(value ?? '');
    });
    return parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  }

  // A debug-level line: kept in the debug log while debug logs are on (queueDebugEntry drops it
  // otherwise), but never in the short trail a report carries.
  function noteDebug(args) {
    // Kept only with Debug logs on; the line is not even put together otherwise.
    if (!debugPersist) return;
    const text = sanitizeDiagnosticText(trailText(args), 400);
    if (text) queueDebugEntry('debug', text);
  }

  // One step of the attempt under way: { stage, ms, dest, text, level }. Kept in the debug log while debug logs
  // are on, and never in the short trail a report carries.
  function noteStep({ level = 'info', stage = '', text = '', ...step } = {}) {
    if (activity.run) activity.at = Date.now();
    if (!debugPersist) return;
    queueDebugEntry(level, sanitizeDiagnosticText(trailText(text), 400) || stage, { ...step, stage });
  }

  // The console setting never reaches the person reading a report; this does.
  function noteActivity(level, args) {
    const text = sanitizeDiagnosticText(trailText(args), MAX_TRAIL_CHARS);
    if (!text) return;
    queueDebugEntry(level, text);
    activityTrail.push({ at: Date.now(), level: String(level || 'info'), text });
    while (activityTrail.length > MAX_TRAIL_ENTRIES) activityTrail.shift();
  }

  function describeActivityTrail() {
    if (!activityTrail.length) return [];
    const lines = ['──────── Leading up to it ────────'];
    for (const entry of activityTrail) {
      const time = new Date(entry.at).toLocaleTimeString('en-GB');
      lines.push(`${time} ${entry.level.padEnd(5)} ${entry.text}`);
    }
    return lines;
  }

  // A start by hand, by Auto-start or of a collection is a new attempt; a fallback goes on with the one it came from.
  function setActivity(patch) {
    if (!patch || typeof patch !== 'object') return;
    const run = patch.run || (NEW_ATTEMPT_TRIGGERS.has(patch.trigger) ? newAttemptId() : activity.run);
    activity = { ...activity, ...patch, run, at: Date.now() };
  }

  function describeActivity(source = activity) {
    if (!source || !source.trigger) return '';
    const parts = [TRIGGER_LABELS[source.trigger] || String(source.trigger)];
    if (source.method) parts.push(METHOD_LABELS[source.method] || String(source.method));
    if (source.fileId) parts.push('file ' + String(source.fileId).slice(0, 12));
    if (source.attempt) parts.push('attempt ' + source.attempt);
    // Closing the tab is only ever a Vortex step, so reporting its state next to a browser
    // download reads as a setting being off when the setting does not apply at all.
    if (source.method === 'vortex') {
      if (source.autoClose === true) parts.push('tab auto-close armed');
      if (source.autoClose === false) parts.push('tab auto-close off');
    }
    if (source.fallbackActive) parts.push('after a Cloudflare fallback');
    return parts.join(' · ');
  }

  // One shape for every log entry, whichever context writes it, with every free-text field redacted.
  function buildErrorEntry(error, fallbackCode = 'request_failed') {
    const now = Date.now();
    return {
      at: Number.isFinite(error?.at) && error.at > 0 ? Math.min(error.at, now) : now,
      code: String(error?.code || fallbackCode).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80),
      ...(error?.causeCode ? { causeCode: String(error.causeCode).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80) } : {}),
      status: Number.isInteger(error?.status) ? error.status : null,
      context: sanitizeDiagnosticText(error?.context, 300),
      action: sanitizeDiagnosticText(error?.action, 200),
      userMessage: sanitizeDiagnosticText(error?.userMessage, 300),
      technicalMessage: sanitizeDiagnosticText(error?.technicalMessage, 600),
      stack: sanitizeDiagnosticText(error?.stack, 1500),
      url: sanitizeUrlForReport(error?.url),
      ...(ATTEMPT_ID.test(String(error?.run || '')) ? { run: error.run } : {}),
      ...(reportFileIdentity(error?.fileIdentity) ? { fileIdentity: reportFileIdentity(error.fileIdentity) } : {})
    };
  }

  // A fault repeating in a tight loop (a throwing observer callback, a retry storm) would otherwise
  // cost a message, two storage writes and an auto-report check per repetition. One context sends the
  // same fault at most once per repeatMs and at most burstLimit entries a minute; what does arrive is
  // still counted and grouped by the background log.
  // Where in the packaged code an error was thrown (file:line:column), or ''. Every unhandled rejection
  // shares one code and context, so without it two different bugs counted as one and the second was lost.
  function stackFrameOf(entry) {
    const frame = String(entry?.stack || '').match(/(?:ext:\/\/|(?:chrome|moz)-extension:\/\/[^/]+\/)([\w/.-]+\.js):(\d+):(\d+)/);
    return frame ? `${frame[1]}:${frame[2]}:${frame[3]}` : '';
  }

  function createErrorThrottle({ now = () => Date.now(), repeatMs = 2000, burstLimit = 20, windowMs = 60 * 1000 } = {}) {
    const lastSent = new Map();
    let windowStart = -Infinity;
    let sentInWindow = 0;
    return function admit(entry) {
      const at = now();
      if (at - windowStart >= windowMs) {
        windowStart = at;
        sentInWindow = 0;
      }
      const signature = `${entry?.code || ''}|${entry?.context || ''}|${entry?.status ?? ''}|${stackFrameOf(entry)}`;
      const previous = lastSent.get(signature);
      if (previous !== undefined && at - previous < repeatMs) return false;
      if (sentInWindow >= burstLimit) return false;
      sentInWindow += 1;
      lastSent.delete(signature);
      lastSent.set(signature, at);
      if (lastSent.size > 100) lastSent.delete(lastSent.keys().next().value);
      return true;
    };
  }

  const admitRecordedError = createErrorThrottle();

  function recordError(error) {
    const entry = buildErrorEntry({
      ...error,
      action: describeActivity(),
      run: attemptId(),
      url: typeof location !== 'undefined' && location?.href ? location.href : ''
    });
    if (!admitRecordedError(entry)) return;
    try {
      if (!chrome?.runtime?.id) return;
      chrome.runtime.sendMessage({ type: 'ERROR_LOG_APPEND', payload: { entry } }, () => {
        void chrome.runtime.lastError;
      });
    } catch (_) {
    }
  }

  function readTotalDownloads() {
    return new Promise((resolve) => {
      try {
        if (!chrome?.runtime?.id) {
          resolve(null);
          return;
        }
        chrome.storage.local.get(TOTAL_DOWNLOADS_KEY, (result) => {
          if (chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          const value = Number(result?.[TOTAL_DOWNLOADS_KEY]);
          resolve(Number.isFinite(value) ? value : 0);
        });
      } catch (_) {
        resolve(null);
      }
    });
  }

  function bumpTotalDownloads() {
    try {
      if (!chrome?.runtime?.id) return;
      chrome.runtime.sendMessage({ type: 'TOTAL_DOWNLOADS_INCREMENT', payload: {} }, () => {
        void chrome.runtime.lastError;
      });
    } catch (_) { }
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
    }
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      const copied = document.execCommand('copy');
      textarea.remove();
      return copied;
    } catch (_) {
      return false;
    }
  }

  let forceEnglish = false;

  function setForceEnglish(value) {
    forceEnglish = !!value;
  }

  try {
    if (chrome?.runtime?.id) {
      chrome.storage.local.get(SETTINGS_KEY, (result) => {
        if (chrome.runtime.lastError) return;
        const stored = result?.[SETTINGS_KEY];
        if (stored && 'ForceEnglish' in stored) setForceEnglish(stored.ForceEnglish);
      });
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local' || !changes?.[SETTINGS_KEY]) return;
        const next = changes[SETTINGS_KEY].newValue;
        setForceEnglish(next ? next.ForceEnglish : DEFAULTS.ForceEnglish);
      });
    }
  } catch (_) {
  }

  function t(key, substitutions = null, fallback = '') {
    if (forceEnglish) return fallback;
    try {
      const message = chrome.i18n.getMessage(key, substitutions || undefined);
      if (message) return message;
    } catch (_) {
    }
    return fallback;
  }

  function tPlural(baseKey, count, fallback = '', substitutions = null) {
    const n = Number(count) || 0;
    const args = substitutions || [String(n)];
    let category = 'other';
    try {
      const locale = chrome.i18n.getUILanguage ? chrome.i18n.getUILanguage() : 'en';
      category = new Intl.PluralRules(locale).select(n);
    } catch (_) {
      category = 'other';
    }
    return t(`${baseKey}_${category}`, args, '')
      || t(`${baseKey}_other`, args, '')
      || fallback;
  }

  const I18N_ATTRIBUTES = [
    ['[data-i18n-title]', 'i18nTitle', 'title'],
    ['[data-i18n-aria-label]', 'i18nAriaLabel', 'aria-label'],
    ['[data-i18n-placeholder]', 'i18nPlaceholder', 'placeholder']
  ];

  const bakedText = new WeakMap();
  const bakedAttrs = new WeakMap();

  function applyI18nTo(root = document) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    try {
      root.querySelectorAll('[data-i18n]').forEach((el) => {
        if (!bakedText.has(el)) bakedText.set(el, el.textContent);
        if (forceEnglish) {
          el.textContent = bakedText.get(el);
          return;
        }
        const message = t(el.dataset.i18n);
        if (message) el.textContent = message;
      });
      for (const [selector, datasetKey, attribute] of I18N_ATTRIBUTES) {
        root.querySelectorAll(selector).forEach((el) => {
          let saved = bakedAttrs.get(el);
          if (!saved) bakedAttrs.set(el, (saved = {}));
          if (!(attribute in saved)) saved[attribute] = el.getAttribute(attribute);
          if (forceEnglish) {
            if (saved[attribute] != null) el.setAttribute(attribute, saved[attribute]);
            return;
          }
          const message = t(el.dataset[datasetKey]);
          if (message) el.setAttribute(attribute, message);
        });
      }
    } catch (_) {
    }
  }

  // An extension page of its own (debug log, report): in the person's language, or in English when they chose it.
  function localizePage(doc = document) {
    return new Promise((resolve) => {
      const apply = (result) => {
        void chrome.runtime.lastError;
        setForceEnglish((result?.[SETTINGS_KEY] || DEFAULTS).ForceEnglish);
        applyI18nTo(doc);
        doc.documentElement.lang = uiLocale();
        resolve();
      };
      try {
        chrome.storage.local.get(SETTINGS_KEY, apply);
      } catch (_) {
        apply(null);
      }
    });
  }

  globalThis.NXTK = {
    SETTINGS_KEY,
    ERROR_LOG_KEY,
    MAX_LOGGED_ERRORS,
    TOTAL_DOWNLOADS_KEY,
    RATING_PROMPT_KEY,
    GITHUB_REPO_URL,
    ISSUE_NEW_URL,
    REPORT_ISSUE_URL,
    TROUBLESHOOTING_URL,
    DISCUSSIONS_URL,
    newDiscussionUrl,
    getStoreReviewUrl,
    getStoreListing,
    jDownloaderPermissionOrigins,
    dueRatingMilestone,
    ratingMilestoneDue,
    markRatingAsked,
    markRatingSettled,
    RATING_MILESTONES,
    prepareRatingPrompt,
    recordFinishedRun,
    readRunsFinished,
    runPromptDue,
    snoozeRatingPrompt,
    markRunPromptAnswered,
    RATING_RUN_THRESHOLD,
    ratingStarsMarkup,
    DEFAULTS,
    normalizeSetting,
    isFullFolderPath,
    isOperaBrowser,
    ARCHIVE_FILE_EXTENSIONS,
    DOWNLOAD_FILE_EXTENSIONS,
    downloadNameFromUrl,
    nexusArchiveBase,
    RATE_LIMIT_MAX_SECONDS,
    RATE_LIMIT_MAX_STRIKES,
    parseRetryAfterSeconds,
    rateLimitBackoffSeconds,
    NETWORK_WAIT_MAX_STRIKES,
    isConnectionFailure,
    NEXUS_OUTAGE_STATUSES,
    networkWaitMs,
    retryDelayMs,
    withJitter,
    setSafeHtml,
    classifyDownloadInterrupt,
    interruptErrorCode,
    MIN_HANDOFF_GAP_SECONDS,
    VORTEX_STARTUP_GAP_SECONDS,
    SETTING_PRESETS,
    applyPreset,
    matchingPreset,
    ADVANCED_SETTING_KEYS,
    errorActionsFor,
    formatCountdown,
    VORTEX_OPEN_KEY,
    vortexOpenNext,
    shouldAskVortexOpened,
    shouldOfferBrowserSwitch,
    VORTEX_INSTALL_GUIDE_URL,
    readVortexOpenState,
    recordVortexOpenEvent,
    VORTEX_TEST_LINK,
    vortexCollectionLink,
    formatRunSummaryText,
    offNexusResources,
    summarizeCollectionHistory,
    VORTEX_SENT_PREFIX,
    vortexSentType,
    NXM_EXPIRY_MARGIN_MS,
    nxmLinkInfo,
    isNxmLinkExpired,
    isNexusUserMismatch,
    waitForProtocolHandoff,
    createNxmPromptGate,
    MAX_TRACKED_SKIPS,
    queueSkipReason,
    failureRoot,
    FAILURE_STREAK_LIMIT,
    nextFailureStreak,
    pausedReasonText,
    lastCompleteRun,
    queueItemGapMs,
    queueSizeKb,
    orderQueueBySize,
    escapeHtml,
    sanitizeUrlForReport,
    sanitizeDiagnosticText,
    reportPagePath,
    reportPageType,
    reportBrowserName,
    autoReportDetails,
    autoReportDiagnostics,
    reportFileIdentity,
    errorReference,
    formatEta,
    uiLocale,
    PAGE_SETTINGS_HASH,
    isNexusPageUrl,
    pageSettingsUrl,
    formatBytes,
    createQueueEta,
    redactPersonalData,
    RELAY_ORIGIN,
    RELAY_CONFIGURED,
    RELAY_HEALTH_URL,
    RELAY_REPORT_URL,
    REPORT_SCHEMA_VERSION,
    MAX_REPORT_BYTES,
    DEBUG_LOG_KEY,
    MAX_DEBUG_ENTRIES,
    setDebugLogging,
    validateDownloadTarget,
    isSafeNexusPageUrl,
    checkPageUrl,
    buildErrorEntry,
    createErrorThrottle,
    stackFrameOf,
    recordError,
    newAttemptId,
    attemptId,
    setActivity,
    noteStep,
    noteActivity,
    noteDebug,
    debugStepFields,
    debugLineText,
    queueDebugEntry,
    flushDebugLog,
    PROTOCOL_BLUR_OPENED_MS,
    describeActivity,
    describeActivityTrail,
    bumpTotalDownloads,
    readTotalDownloads,
    copyText,
    t,
    tPlural,
    setForceEnglish,
    applyI18nTo,
    localizePage
  };

  // The popup, report, debug-log and setup pages load this file first. Their uncaught errors and unhandled
  // promises are recorded the way content/main.js records them on a Nexus page (the worker has its own),
  // so a fault there reaches the error log and, with consent, an automatic report.
  function watchExtensionPageErrors() {
    let page = '';
    try {
      const base = typeof window !== 'undefined' && typeof location !== 'undefined' ? chrome?.runtime?.getURL?.('') : '';
      if (!base || !String(location.href).startsWith(base)) return;
      page = location.pathname.split('/').filter(Boolean).join('/');
    } catch (_) {
      return;
    }
    window.addEventListener('error', (event) => {
      recordError({
        code: 'uncaught_exception',
        context: `Uncaught on the extension page ${page}`,
        userMessage: 'An unexpected extension error occurred.',
        technicalMessage: String(event.message || ''),
        // A thrown string has no stack; where it was thrown still tells two faults apart.
        stack: String(event.error?.stack || '') || (event.filename ? `    at ${event.filename}:${event.lineno}:${event.colno}` : '')
      });
    });
    window.addEventListener('unhandledrejection', (event) => {
      const reason = event.reason;
      recordError({
        code: 'unhandled_rejection',
        context: `Unhandled promise on the extension page ${page}`,
        userMessage: 'An unexpected extension error occurred.',
        technicalMessage: String(reason?.message || reason || ''),
        stack: String(reason?.stack || '')
      });
    });
  }
  watchExtensionPageErrors();
})();
