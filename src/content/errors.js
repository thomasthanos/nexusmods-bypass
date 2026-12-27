window.NexusExt = window.NexusExt || {};

(function () {
  'use strict';

  const REPORT_ISSUE_URL = NXTK.REPORT_ISSUE_URL;
  const DEFAULT_TIMEOUT_MS = 30000;

  // A tab that is closed or navigated drops its requests with the TypeError a dead connection gives
  // ("Failed to fetch"). That is the page going away, so a request that fails after pagehide is a cancel:
  // it was reported as a network fault, mostly from tabs in the background.
  let pageLeaving = false;
  try {
    globalThis.addEventListener?.('pagehide', () => { pageLeaving = true; });
    globalThis.addEventListener?.('pageshow', () => { pageLeaving = false; });
  } catch (_) { }

  const DEFINITIONS = {
    missing_file: {
      userMessage: 'This download link does not include a file identifier.',
      recovery: 'Open the file page and try again.',
      retryable: false
    },
    timeout: {
      userMessage: 'Nexus Mods took too long to respond.',
      recovery: 'Check your connection, then retry.',
      retryable: true
    },
    offline: {
      userMessage: 'You appear to be offline.',
      recovery: 'Reconnect to the internet, then retry.',
      retryable: true
    },
    network_error: {
      userMessage: 'Could not reach Nexus Mods.',
      recovery: 'Check your internet connection, then try again.',
      retryable: true
    },
    requires_login: {
      userMessage: 'You are not signed in to Nexus Mods.',
      recovery: 'Sign in, return to this page, then retry the download.',
      retryable: true,
      blocking: true
    },
    cloudflare: {
      userMessage: 'Nexus Mods needs a browser verification before continuing.',
      recovery: 'Complete the verification on the file page, then retry. If it keeps coming back, turn off your VPN or proxy.',
      retryable: true,
      blocking: true
    },
    rate_limited: {
      userMessage: 'Nexus Mods is limiting downloads for a moment.',
      recovery: 'Too many requests in a short time. Wait a few minutes, then try again.',
      retryable: true,
      blocking: true
    },
    account_suspended: {
      userMessage: 'Nexus Mods has paused your downloads for a while.',
      recovery: 'Too many downloads in a short time. Wait before trying again: trying sooner makes the pause longer.',
      retryable: false,
      blocking: true
    },
    access_denied: {
      userMessage: 'Nexus Mods denied access to this download.',
      recovery: 'Check your account permissions and the file page, then retry.',
      retryable: true
    },
    file_not_found: {
      userMessage: 'The requested file was not found on Nexus Mods.',
      recovery: 'The file may have been removed or the link is outdated.',
      retryable: false
    },
    moderation_hold: {
      userMessage: 'This file is under moderation review.',
      recovery: 'Wait for Nexus Mods to approve the file before downloading.',
      retryable: false
    },
    // A virus-scan notice where the file's download card would be (diagnostics #4, #5, #7).
    file_flagged: {
      userMessage: 'Nexus Mods is not offering this file: its virus scan flagged it or has not finished.',
      recovery: 'Read the notice on the file page. Try again later, or pick another file.',
      retryable: false
    },
    mod_unavailable: {
      userMessage: 'This mod has been hidden or removed.',
      recovery: 'The mod is no longer available on Nexus Mods. Check for an alternative or contact the mod author.',
      retryable: false
    },
    collection_unavailable: {
      userMessage: 'Nexus Mods is not showing this collection: it is under moderation review, hidden or removed.',
      recovery: 'Check the collection page. A collection under review can be downloaded once Nexus Mods approves it.',
      retryable: false
    },
    nexus_page_changed: {
      userMessage: 'This Nexus Mods page no longer looks the way the extension expects.',
      recovery: 'Nexus Mods may have updated its site. Send a bug report so the extension can be updated.',
      retryable: false
    },
    nexus_api_changed: {
      userMessage: 'Nexus Mods changed how it answers collection requests.',
      recovery: 'The extension needs an update for this. Send a bug report so it can be fixed.',
      retryable: false
    },
    server_error: {
      userMessage: 'Nexus Mods is having problems right now.',
      recovery: "This is on Nexus's side. Wait a few minutes, then try again.",
      retryable: true
    },
    invalid_response: {
      userMessage: 'Nexus Mods returned an unexpected response.',
      recovery: 'Refresh the file page and retry.',
      retryable: true
    },
    short_file: {
      userMessage: 'The download stopped before the whole file arrived.',
      recovery: 'Retry it. If it keeps stopping, download that one from its file page.',
      retryable: true
    },
    empty_file: {
      userMessage: 'The download produced an empty file.',
      recovery: 'Retry it. If it stays empty, download that one from its file page.',
      retryable: true
    },
    not_a_file: {
      userMessage: 'Nexus Mods sent a page instead of the file.',
      recovery: 'Open the file page, check that you are signed in, then retry.',
      retryable: true
    },
    download_not_started: {
      userMessage: 'The browser refused to start this download.',
      recovery: 'Check the download folder in settings, and that downloads are not blocked.',
      retryable: true
    },
    no_download_url: {
      userMessage: 'Nexus Mods did not give a download link for this file.',
      recovery: 'Open the file page, check that you are signed in, then retry.',
      retryable: true
    },
    no_nmm_link: {
      userMessage: 'Nexus Mods did not give a Vortex link for this file.',
      recovery: 'Open the file page and try again, or switch to Browser Download.',
      retryable: true
    },
    aborted: {
      userMessage: 'The request was canceled.',
      recovery: '',
      retryable: false
    },
    unsafe_download_url: {
      userMessage: 'The download link Nexus Mods returned was not a recognised download target.',
      recovery: 'Open the file page and download manually. If this keeps happening, report the issue.',
      retryable: false
    },
    context_invalid: {
      userMessage: 'The extension was updated or reloaded while this page was open.',
      recovery: 'Refresh this Nexus Mods page, then retry.',
      retryable: false
    },
    // 4.0.2 reports: "Could not load file: 'content/ndc.js'". The browser could not read one of the
    // extension's own files: an install from a folder that changed or went away, or damaged files.
    // 4.0.2 reports: "Failed to fetch after 1ms/3ms" while online. Nothing travels the network that fast:
    // the browser stopped the request itself, for another extension (an ad or tracker blocker) or a
    // privacy setting. That is the person's to allow, not a fault to report (auto-reports LOCAL_ONLY).
    request_blocked: {
      userMessage: 'The browser stopped the request to Nexus Mods before it was sent.',
      recovery: 'Another extension (such as an ad or tracker blocker) or a privacy setting usually does this. Allow nexusmods.com and api.nexusmods.com there, then retry.',
      retryable: true
    },
    extension_damaged: {
      userMessage: 'Part of the extension could not be loaded: its files on this computer are missing or damaged.',
      recovery: "Reinstall the extension from its store page (or, if you installed it from a folder, load that folder again in your browser's extensions page), then reload this page.",
      retryable: false
    },
    request_failed: {
      userMessage: 'The download request failed.',
      recovery: 'Retry the download. If it keeps happening, report the issue.',
      retryable: true
    },
    previous_download_not_retired: {
      userMessage: 'A previous download is still preventing this collection from starting.',
      recovery: "Check your browser's Downloads list, stop any previous transfer, then retry this collection.",
      retryable: true
    },
    jdownloader_unreachable: {
      userMessage: 'The extension could not confirm that JDownloader accepted the link.',
      recovery: "Make sure JDownloader is open and its External Interface is on. Before trying again, look in JDownloader's LinkGrabber: the link may already be there.",
      retryable: true
    },
    // The optional permission to reach JDownloader on 127.0.0.1 is not granted (issue #56). Nothing was sent.
    jdownloader_permission: {
      userMessage: 'NexusMods Bypass needs your permission to send links to JDownloader. Nothing was sent.',
      recovery: 'Choose Allow on the page that opened, then try again. Or turn off "Send browser downloads to JDownloader" in Settings.',
      retryable: true
    },
    save_failed: {
      userMessage: 'The browser could not save the file: the disk may be full, or the download folder cannot be written to.',
      recovery: 'Free up disk space or pick another download folder in settings, then start the download again. Files already downloaded are kept.',
      retryable: false
    },
    file_blocked: {
      userMessage: 'The browser or your antivirus blocked this file.',
      recovery: "Look at it in the browser's Downloads list. Keep it only if you trust the mod.",
      retryable: false
    },
    // Why the queue skips a file whose download was canceled in the browser (diagnostics #27). A download
    // manager's extension does that to every download, and fetches the file itself.
    canceled_in_browser: {
      userMessage: 'The download was canceled in the browser, by you or by another extension such as a download manager.',
      recovery: 'If a download manager took the file, look for it there. To download with the browser instead, turn that extension off for Nexus Mods.',
      retryable: true
    }
  };

  function buildError(code, overrides = {}) {
    const safeCode = DEFINITIONS[code] ? code : 'request_failed';
    const definition = DEFINITIONS[safeCode];
    return {
      code: safeCode,
      status: Number.isInteger(overrides.status) ? overrides.status : null,
      context: String(overrides.context || ''),
      userMessage: String(overrides.userMessage || definition.userMessage),
      recovery: String(overrides.recovery || definition.recovery),
      retryable: overrides.retryable ?? !!definition.retryable,
      blocking: overrides.blocking ?? !!definition.blocking,
      technicalMessage: String(overrides.technicalMessage || ''),
      stack: String(overrides.stack || '').slice(0, 1500),
      ...(overrides.fileIdentity && NXTK.reportFileIdentity(overrides.fileIdentity) ? { fileIdentity: NXTK.reportFileIdentity(overrides.fileIdentity) } : {}),
      // What Nexus shows on the file's page in place of a link (NXTKDownloadParser.noticeHeadlines), for the
      // dialog only: NXTK.buildErrorEntry, and so the log and every report, never takes it.
      ...(Array.isArray(overrides.pageNotices) && overrides.pageNotices.length
        ? { pageNotices: overrides.pageNotices.slice(0, 3).map((line) => String(line).slice(0, 200)) } : {}),
      // Carried on the error so a Retry-After survives callers that pass only the error along.
      retryAfterSeconds: Number.isFinite(Number(overrides.retryAfterSeconds)) && Number(overrides.retryAfterSeconds) > 0
        ? Number(overrides.retryAfterSeconds)
        : null
    };
  }

  // `record: false` builds the error without writing it to the error log: used for an attempt whose
  // outcome is not final yet (a request that has a fallback), so only real failures are logged.
  // A connection failure is recorded a moment later, and not at all once the page is being left.
  // Firefox cancels a page's requests as soon as a navigation starts, well before pagehide, so a request
  // that had only just begun failed "after 0ms" and was reported as a network fault.
  const CONNECTION_CODES = new Set(['network_error', 'timeout', 'offline', 'request_blocked']);
  // A failed fetch quicker than this never left the browser (request_blocked).
  const BLOCKED_REQUEST_MS = 20;
  const CONNECTION_RECORD_DELAY_MS = 1500;

  function deliver(error) {
    if (!CONNECTION_CODES.has(error.code)) {
      NXTK.recordError(error);
      return;
    }
    setTimeout(() => {
      if (pageLeaving) return;
      try { NXTK.recordError(error); } catch (_) { }
    }, CONNECTION_RECORD_DELAY_MS);
  }

  function create(code, overrides = {}) {
    const error = buildError(code, overrides);
    if (overrides.record !== false) deliver(error);
    return error;
  }

  function record(error) {
    if (error && typeof error === 'object' && error.code) deliver(error);
    return error;
  }

  function normalize(input, fallbackCode = 'request_failed') {
    if (input && typeof input === 'object' && input.code) {
      return buildError(input.code, input);
    }
    if (typeof input === 'string' && input.trim()) {
      return buildError(fallbackCode, { technicalMessage: input.trim() });
    }
    return buildError(fallbackCode);
  }

  function safeUrl(url) {
    return NXTK.sanitizeUrlForReport(url);
  }

  function describeResponse(finalUrl, status, text) {
    const length = text ? text.length : 0;
    const hasNxm = /nxm:\/\//i.test(text || '');
    return `resp HTTP ${status || 0}, ${length}B, ${hasNxm ? 'nxm-link present' : 'no nxm-link'}, final=${safeUrl(finalUrl)}`;
  }

  function isLiveDocumentSignedIn() {
    try {
      if (typeof document === 'undefined') return false;
      if (window.NexusExt?.Auth?.isSignedIn) return window.NexusExt.Auth.isSignedIn(document);
      return !!document.querySelector(
        '#profile-menu, [data-testid="profile-image"], a[href*="/auth/sign_out"]'
      );
    } catch (_) {
      return false;
    }
  }

  function classifyContent(text, {
    status = null,
    context = '',
    extra = '',
    finalUrl = '',
    cfMitigated = '',
    contentType = '',
    record = true
  } = {}) {
    const detail = (reason) => ({ status, context, record, technicalMessage: [reason, extra].filter(Boolean).join(' | ') });
    const verdict = globalThis.NXTKResponseClassifier?.classify({
      text,
      status: status || 0,
      finalUrl,
      cfMitigated,
      contentType,
      liveSignedIn: isLiveDocumentSignedIn()
    });
    return verdict ? create(verdict.code, detail(verdict.reason)) : null;
  }

  function fromResponse({ status = 0, text = '', context = '', extra = '', classified = false, record = true } = {}) {
    const contentError = classified ? null : classifyContent(text, { status, context, extra, record });
    if (contentError) return contentError;
    const detail = (reason) => ({ status, context, record, technicalMessage: [reason, extra].filter(Boolean).join(' | ') });
    if (status === 401) return create('requires_login', detail('HTTP 401'));
    if (status === 404 || status === 410) return create('file_not_found', detail(`HTTP ${status}`));
    // A file under review is known by Nexus's own notice, which classifyContent reads. The word alone is in the
    // footer of every page ("Moderation policy"), and made a collection skip each file it was refused.
    if (status === 403) return create('access_denied', detail('HTTP 403'));
    if (status === 429) return create('rate_limited', detail('HTTP 429'));
    if (status >= 500) return create('server_error', detail(`HTTP ${status}`));
    if (!status) return create('network_error', detail('no HTTP status (network failure)'));
    return create('invalid_response', detail(`HTTP ${status}`));
  }

  // A fetch that got no answer at all rejects with a TypeError in the browser's own words: "Failed to
  // fetch" (Chromium), "NetworkError when attempting to fetch resource." (Firefox), "Load failed" or
  // "The network connection was lost." (Safari).
  const FETCH_FAILURE = /failed to fetch|networkerror|load failed|network connection was lost/i;

  // `network: true` says the cause is a request of ours that got no answer (Errors.request passes it).
  // Anything else is classified by what it is: a TypeError from a bug in the extension used to come out
  // as "check your connection", so it was triaged as a network fault, and a collection run would wait
  // it out as an outage; an abort nobody timed is a cancel, not "took too long".
  function fromException(cause, { context = '', record = true, extra = '', status = null, network = false } = {}) {
    const message = String(cause?.message || cause || '');
    const technicalMessage = [message, extra].filter(Boolean).join(' | ');
    const stack = String(cause?.stack || '');
    const name = String(cause?.name || '');
    const details = { context, technicalMessage, stack, record, status };
    if (name === 'TimeoutError' || /timed?\s*out/i.test(technicalMessage)) return create('timeout', details);
    if (/extension context invalidated|message port closed/i.test(technicalMessage)) return create('context_invalid', details);
    if (/could not load file: '[^']+\.(?:js|css)'/i.test(technicalMessage)) return create('extension_damaged', details);
    if (!network) {
      if (name === 'AbortError') return create('aborted', details);
      if (!FETCH_FAILURE.test(message)) return create('request_failed', details);
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return create('offline', details);
    return create('network_error', details);
  }

  // A fetch that failed before the network could have answered, while the browser says it is online.
  function blockedRequest(cause, elapsedMs) {
    if (!FETCH_FAILURE.test(String(cause?.message || '')) || !(elapsedMs < BLOCKED_REQUEST_MS)) return false;
    return !(typeof navigator !== 'undefined' && navigator.onLine === false);
  }

  function normalizeTimeout(value) {
    const timeout = Number(value);
    if (!Number.isFinite(timeout) || timeout <= 0) return DEFAULT_TIMEOUT_MS;
    return NXTK.normalizeSetting?.('RequestTimeout', timeout) ?? DEFAULT_TIMEOUT_MS;
  }

  function readRateLimitHeaders(response) {
    try {
      const seconds = NXTK.parseRetryAfterSeconds?.(response?.headers?.get?.('Retry-After'));
      return { retryAfterSeconds: Number.isFinite(seconds) ? seconds : null };
    } catch (_) {
      return { retryAfterSeconds: null };
    }
  }

  // Fixed route categories give a failed fetch useful context without logging signed links,
  // query strings, file identifiers, cookies or arbitrary hostnames.
  function requestDiagnostic(url, options, phase, status = 0) {
    let route = 'external request';
    try {
      const parsed = new URL(url, typeof location === 'undefined' ? undefined : location.href);
      if (/(^|\.)nexusmods\.com$/i.test(parsed.hostname)) {
        route = parsed.pathname.startsWith('/api/files/') ? 'Nexus API download endpoint'
          : parsed.searchParams.has('GenerateDownloadUrl') ? 'Nexus download generator'
            : /\/mods\/\d+/.test(parsed.pathname) ? 'Nexus download page' : 'Nexus request';
      }
    } catch (_) { }
    const method = String(options.method || 'GET').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 12);
    const online = typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'not known to be offline';
    const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden' ? '; page hidden' : '';
    return `${phase}: ${method} ${route}; ${status ? `HTTP ${status}` : 'no readable HTTP response'}; ${online}${hidden}`;
  }

  async function request(url, options = {}, { timeoutMs = DEFAULT_TIMEOUT_MS, context = 'Nexus request', signal = null, record = true } = {}) {
    if (signal?.aborted) {
      return { ok: false, status: 0, text: '', finalUrl: String(url), error: normalize({ code: 'aborted', context }) };
    }
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    // How long a failed request took tells its causes apart: a request another extension or the
    // browser refuses fails within milliseconds, a dropped connection after seconds.
    const startedAt = Date.now();
    let timedOut = false;
    const timer = controller
      ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, normalizeTimeout(timeoutMs))
      : null;
    let onExternalAbort = null;
    if (controller && signal) {
      if (signal.aborted) {
        controller.abort();
      } else {
        onExternalAbort = () => controller.abort();
        signal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    try {
      const response = await fetch(url, { ...options, signal: controller?.signal || options.signal });
      let text = '';
      try {
        text = await response.text();
      } catch (cause) {
        return {
          ok: false,
          status: response.status || 0,
          text: '',
          finalUrl: response.url || String(url),
          error: !timedOut && (signal?.aborted || pageLeaving)
            ? normalize({ code: 'aborted', context })
            : timedOut
              ? create('timeout', { context, record, status: response.status || null,
                technicalMessage: [String(cause?.message || ''), requestDiagnostic(url, options, `reading response timed out after ${Date.now() - startedAt}ms`, response.status)].join(' | ') })
              : fromException(cause, { context, record, network: true, status: response.status || null,
                extra: requestDiagnostic(url, options, 'reading response', response.status) })
        };
      }

      const finalUrl = response.url || String(url);
      const rateLimit = readRateLimitHeaders(response);
      const respInfo = describeResponse(finalUrl, response.status, text);
      const cloudflareMitigation = String(response.headers?.get?.('Cf-Mitigated') || '').trim().toLowerCase();
      const contentType = String(response.headers?.get?.('Content-Type') || '').trim().toLowerCase();
      const semanticError = classifyContent(text, {
        status: response.status || null,
        context,
        extra: respInfo,
        finalUrl,
        cfMitigated: cloudflareMitigation,
        contentType,
        record
      });
      const withRetryAfter = (error) => {
        if (error && rateLimit?.retryAfterSeconds > 0 && !error.retryAfterSeconds) error.retryAfterSeconds = rateLimit.retryAfterSeconds;
        return error;
      };
      if (semanticError) {
        withRetryAfter(semanticError);
        return {
          ok: false,
          status: response.status || 0,
          text,
          finalUrl,
          contentType,
          rateLimit,
          error: semanticError
        };
      }

      if (!response.ok) {
        return {
          ok: false,
          status: response.status || 0,
          text,
          finalUrl,
          contentType,
          rateLimit,
          error: withRetryAfter(fromResponse({ status: response.status, text, context, extra: respInfo, classified: true, record }))
        };
      }

      return {
        ok: true,
        status: response.status || 200,
        text,
        finalUrl,
        contentType,
        rateLimit,
        serverTime: Date.parse(response.headers?.get?.('Date') || '') || 0,
        error: null
      };
    } catch (cause) {
      if (!timedOut && (signal?.aborted || pageLeaving)) {
        return {
          ok: false,
          status: 0,
          text: '',
          finalUrl: String(url),
          error: normalize({ code: 'aborted', context })
        };
      }
      return {
        ok: false,
        status: 0,
        text: '',
        finalUrl: String(url),
        error: timedOut
          ? create('timeout', { context, technicalMessage: [String(cause?.message || ''), requestDiagnostic(url, options, `request timed out after ${Date.now() - startedAt}ms`)].join(' | '), record })
          : blockedRequest(cause, Date.now() - startedAt)
            ? create('request_blocked', { context, record, technicalMessage: [String(cause?.message || ''), requestDiagnostic(url, options, `fetch failed after ${Date.now() - startedAt}ms`)].join(' | ') })
            : fromException(cause, { context, record, network: true, extra: requestDiagnostic(url, options, `fetch failed after ${Date.now() - startedAt}ms`) })
      };
    } finally {
      if (timer) clearTimeout(timer);
      if (onExternalAbort) signal.removeEventListener('abort', onExternalAbort);
    }
  }

  function isBlocking(error) {
    return !!normalize(error).blocking;
  }

  function messageKeyFor(code, suffix) {
    const camel = String(code || 'request_failed')
      .split('_')
      .map((part, index) => (index === 0 ? part : part.charAt(0).toUpperCase() + part.slice(1)))
      .join('');
    return `err${camel.charAt(0).toUpperCase()}${camel.slice(1)}${suffix}`;
  }

  function displayText(error) {
    const normalized = normalize(error);
    const translate = globalThis.NXTK?.t;
    if (typeof translate !== 'function') {
      return { message: normalized.userMessage, recovery: normalized.recovery };
    }
    return {
      message: translate(messageKeyFor(normalized.code, 'Msg'), null, normalized.userMessage),
      recovery: normalized.recovery
        ? translate(messageKeyFor(normalized.code, 'Fix'), null, normalized.recovery)
        : ''
    };
  }

  // The text of a code as it stands in the queue and in the error log, null for one without any: also of the
  // worker's own two for a request Nexus refused, whose status says more, and of the browser's word for a
  // download that ended ("NETWORK_FAILED [transient]").
  const REFUSED_REQUESTS = { page_request_failed: 'invalid_response', generate_failed: 'no_download_url' };
  function textOfCode(value, status = 0) {
    const refused = REFUSED_REQUESTS[NXTK.failureRoot(value)];
    const code = refused && status === 403 ? 'access_denied'
      : refused && status >= 500 ? 'server_error'
        : refused || NXTK.interruptErrorCode(value) || NXTK.failureRoot(value);
    return Object.hasOwn(DEFINITIONS, code) ? displayText({ code }) : null;
  }

  function toLogMessage(error) {
    const { message, recovery } = displayText(error);
    return `${message} ${recovery}`.trim();
  }

  function openReportIssue(url = REPORT_ISSUE_URL) {
    let fallbackUsed = false;
    const fallback = () => {
      if (fallbackUsed) return;
      fallbackUsed = true;
      try {
        window.open(url, '_blank', 'noopener,noreferrer');
      } catch (_) {
      }
    };
    try {
      if (!chrome.runtime?.id) {
        fallback();
        return;
      }
      chrome.runtime.sendMessage({ type: 'OPEN_REPORT_ISSUE', url }, (reply) => {
        if (chrome.runtime.lastError || !reply?.ok) fallback();
      });
    } catch (_) {
      fallback();
    }
  }

  window.NexusExt.Errors = {
    DEFAULT_TIMEOUT_MS,
    create,
    record,
    normalize,
    classifyContent,
    fromException,
    request,
    isBlocking,
    toLogMessage,
    displayText,
    textOfCode,
    openReportIssue
  };
})();
