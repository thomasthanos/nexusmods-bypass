(() => {
  'use strict';

  const MAX_CLASSIFY_CHARS = 200000;
  // Today's pages carry about 150 KB of head and header before their content, so the markup that says
  // whether a mod is there is looked for further in than the prose checks go.
  const MAX_NOTICE_SCAN_CHARS = 1024 * 1024;

  const MARKERS = Object.freeze({
    signedIn: /\/auth\/sign_out|data-testid=["']profile-image["']|id=["']profile-menu["']|"(?:is)?_?logged_?in"\s*:\s*true/i,
    fileOffer: /data-download-url\s*=|id=["']dl_link["']|(?:[?&]|&amp;)nmm=1/i,
    apiUnauthenticated: /"code"\s*:\s*"unauthenticated"/i,
    loginButton: /<button\b[^>]*>\s*(?:<[^>]+>\s*)*(?:log|sign)\s*in\b/i,
    loginLink: /<a\b[^>]*>\s*(?:<[^>]+>\s*)*(?:log|sign)\s*in\b/i,
    loginForm: /<form\b[^>]*action=["'][^"']*\/auth\/sign_in/i,
    newUserForm: /<form\b[^>]*id=["']new_user["']/i,
    loginField: /name=["']user\[login\]["']/i,
    passwordField: /name=["']user\[password\]["']/i,
    loginHeading: /<h1\b[^>]*>[\s\S]{0,200}?(?:log|sign)\s*in(?:\s+to)?[\s\S]{0,100}?nexus\s*mods/i,
    loginSubmit: /<input\b[^>]*(?:\btype=["']submit["'][^>]*\bvalue=["'](?:log|sign)\s*in["']|\bvalue=["'](?:log|sign)\s*in["'][^>]*\btype=["']submit["'])/i,
    loggedOutText: /authentication required|not logged in|sign in to nexus mods/i,
    accountSuspendedStrong: /(?:your\s+)?account(?:\s+has\s+been|\s+is)?\s+temporarily suspended/i,
    accountSuspended: /temporarily suspended/i,
    rateLimitedStrong: /too many requests from (?:your|this) account/i,
    rateLimited: /too many requests/i
  });

  // A Cloudflare check, by what Cloudflare itself puts in the page: the script that runs it (.../orchestrate/...),
  // the settings that script reads (_cf_chl_opt), or an id of its older pages. Its words follow the reader's
  // language, and the English ones ("Just a moment") also name mods. Not a check: the passive
  // .../scripts/jsd/main.js on ordinary pages (#10), and the __cf_chl_tk in the address of a page opened after one.
  const CHALLENGE = Object.freeze({
    script: /\/cdn-cgi\/challenge-platform\/h\/[\w-]+\/orchestrate\//i,
    settings: /\b_cf_chl_opt\s*=/,
    element: /<[a-z]+\b[^>]*\s(?:id=["'](?:challenge-form|cf-browser-verification)["']|class=["'][^"']*\bcf-chl-interstitial\b)/i,
    // The whole title, for a page with nothing else left in it: a mod's title goes on with " at … Nexus".
    title: /^\s*(?:just a moment\s*(?:\.{3}|…)|attention required!?\s*\|\s*cloudflare)\s*$/i
  });
  const PAGE_TITLE = /<title\b[^>]*>([^<]*)<\/title>/i;

  function isChallengeText(rawContent) {
    if (MOD_PAGE_SECTION.test(rawContent.slice(0, MAX_NOTICE_SCAN_CHARS))) return false;
    const content = rawContent.slice(0, MAX_CLASSIFY_CHARS);
    return CHALLENGE.script.test(content) || CHALLENGE.settings.test(content) || CHALLENGE.element.test(content)
      || CHALLENGE.title.test(PAGE_TITLE.exec(content)?.[1] || '');
  }

  // The same for the page on screen (nnw.js, page-check.js). One with Nexus's own parts in it is no check.
  function isChallengeDocument(doc) {
    try {
      if (doc.querySelector('#section, #mainContent, mod-file-download')) return false;
      return CHALLENGE.title.test(doc.title || '')
        || !!doc.querySelector('script[src*="/cdn-cgi/challenge-platform/h/"][src*="/orchestrate/"], #challenge-form, #cf-browser-verification, .cf-chl-interstitial')
        || Array.from(doc.scripts || []).some((script) => CHALLENGE.settings.test(script.text));
    } catch (_) {
      return false;
    }
  }

  function redirectedToLogin(finalUrl) {
    try {
      const parsed = new URL(String(finalUrl || ''));
      const host = String(parsed.hostname || '').toLowerCase().replace(/\.$/, '');
      return host === 'users.nexusmods.com' && /^\/auth\/sign_in(?:\/|$)/.test(parsed.pathname);
    } catch (_) {
      return false;
    }
  }

  function unavailablePhrase(content) {
    return [
      ['"this mod has been set to hidden"', content.includes('this mod has been set to hidden')],
      ['"the author has hidden this mod"', content.includes('the author has hidden this mod')],
      ['"this mod has been removed"', content.includes('this mod has been removed')],
      ['"this file has been removed"', content.includes('this file has been removed')],
      ['"no longer available"', /\bmod\b[^.]{0,40}\bno longer available\b/i.test(content)],
      ['"this mod … hidden/archived/taken down"', /\bthis mod\b[^.]{0,60}\b(?:hidden|archived|taken down)\b/i.test(content)]
    ].find(([, hit]) => hit)?.[0] || '';
  }

  // Nexus serves a mod it will not show as one site notice where the mod page would be:
  // <h3 id="Notice1234-title">Removed by author</h3>. It is read by that markup, which a mod description
  // cannot produce. "Adult content disabled" is left out: that mod is there for anyone who allows it.
  const UNAVAILABLE_NOTICE_TITLES = Object.freeze([
    'removed by author', 'removed by staff', 'hidden mod', 'not published', 'not found'
  ]);
  const NOTICE_TITLE = /<h3\b[^>]*\bid=["']Notice\d+-title["'][^>]*>([^<]{1,80})<\/h3>/gi;
  const MOD_PAGE_SECTION = /<section\b[^>]*\bid=["']section["']/i;

  // What a file page's own download card says, as Nexus served it on 2026-11-01. A signed-in visitor's
  // <mod-file-download> carries user-is-logged-in="true"; anyone else's carries the account gate
  // (dl-gate-variant) instead. Both must agree before the card is read as signed out, so a rename of
  // either attribute stops this check rather than refusing a signed-in download. The page around the card
  // has a sign-out path in its scripts and the main file's ?nmm=1 route in its download dialog, which the
  // markers above read as a session and a file offer (E-0jjutro, E-1bwikgk: "no link" for a sign-in).
  const DOWNLOAD_CARD = /<mod-file-download\b[^>]*>/i;
  function downloadCardSession(rawContent) {
    const card = DOWNLOAD_CARD.exec(rawContent.slice(0, MAX_NOTICE_SCAN_CHARS))?.[0];
    if (!card) return '';
    if (/\suser-is-logged-in\s*=\s*["']?true\b/i.test(card)) return 'signed-in';
    return /\sdl-gate-variant\s*=/i.test(card) ? 'signed-out' : '';
  }

  // A file the mod no longer has (deleted, or a link to another mod's file): the mod's page with an
  // "Error" notice reading "Object not found." where the download card would be.
  const OBJECT_NOT_FOUND = /<h3\b[^>]*\bid=["']Notice\d+-title["'][^>]*>\s*Error\s*<\/h3>\s*(?:<[^>]+>\s*)*Object not found\b/i;
  // A file Nexus is holding for moderation, by the notice's title.
  const MODERATION_TITLE = /moderat|under review|pending review/i;
  // A notice where the card would be, by its kind: the kinds and their order are download-url-parser.js's
  // NOTICE_KINDS up to the last one acted on here, so a notice is read as the report named it. Diagnostics
  // #4, #5 and #7 (4.0 to 4.1.1) reported a "file-safety notice" (the file's virus scan) and a
  // "removed-or-hidden notice" as "no link". An adult-content notice ("This page is hidden because adult
  // content is turned off") is a preference, and comes first, as it does there.
  const NOTICE_KINDS = Object.freeze([
    [/adult content/i, 'adult-content notice'],
    [/removed|hidden|not published|not found/i, 'removed-or-hidden notice'],
    [/log ?in|sign ?in|logged/i, 'sign-in notice'],
    [/moderat|under review|pending/i, 'moderation notice'],
    [/archiv/i, 'archived-file notice'],
    [/premium|supporter|membership/i, 'premium notice'],
    [/virus|malware|quarantin|suspicious|unsafe/i, 'file-safety notice']
  ]);
  const NOTICE_VERDICTS = Object.freeze({
    'removed-or-hidden notice': 'file_not_found',
    'file-safety notice': 'file_flagged'
  });
  // The title decides when it names a kind; otherwise the sentence does, as in download-url-parser.js.
  const noticeKind = ({ title, sentence }) => NOTICE_KINDS.find(([pattern]) => pattern.test(title))?.[1]
    || NOTICE_KINDS.find(([pattern]) => pattern.test(sentence))?.[1] || '';

  // Each notice's title and the sentence under it (the text up to the end of its box), as
  // download-url-parser.js reads them.
  function noticesIn(content) {
    const notices = [];
    for (const match of content.matchAll(NOTICE_TITLE)) {
      const after = content.slice(match.index + match[0].length, match.index + match[0].length + 400);
      const end = after.search(/<\/div>/i);
      notices.push({
        title: match[1],
        sentence: (end >= 0 ? after.slice(0, end) : after).replace(/<[^>]*>/g, ' ')
      });
    }
    return notices;
  }

  // A notice's kind decides only for an answer that was asked for one file (file_id in its address): a mod
  // page has no download card at all, and a site notice above a rendered mod stops nothing.
  const ASKED_FOR_A_FILE = /[?&]file_id=\d/i;

  function fileNotice(rawContent, finalUrl = '') {
    const content = rawContent.slice(0, MAX_NOTICE_SCAN_CHARS);
    if (DOWNLOAD_CARD.test(content)) return null;
    if (OBJECT_NOT_FOUND.test(content)) return { code: 'file_not_found', reason: '"Error: Object not found." notice where the download card would be' };
    const askedForAFile = ASKED_FOR_A_FILE.test(String(finalUrl || ''));
    for (const notice of noticesIn(content)) {
      if (MODERATION_TITLE.test(notice.title)) return { code: 'moderation_hold', reason: 'moderation notice where the download card would be' };
      if (!askedForAFile) continue;
      const kind = noticeKind(notice);
      if (NOTICE_VERDICTS[kind] === 'file_flagged') return { code: 'file_flagged', reason: 'virus-scan notice where the download card would be' };
      if (NOTICE_VERDICTS[kind] === 'file_not_found') return { code: 'file_not_found', reason: 'removed-or-hidden notice where the download card would be' };
    }
    return null;
  }

  function unavailableNotice(content) {
    for (const match of String(content || '').slice(0, MAX_NOTICE_SCAN_CHARS).matchAll(NOTICE_TITLE)) {
      const title = match[1].replace(/\s+/g, ' ').trim();
      if (UNAVAILABLE_NOTICE_TITLES.includes(title.toLowerCase())) return `"${title}" notice`;
    }
    return '';
  }

  // A page that still renders a mod is not a gone one, whatever a notice above it or its description says.
  function unavailablePage(rawContent, content) {
    if (MOD_PAGE_SECTION.test(rawContent.slice(0, MAX_NOTICE_SCAN_CHARS))) return '';
    return unavailableNotice(rawContent) || unavailablePhrase(content.toLowerCase());
  }

  function parseJsonResponse(content, contentType) {
    const trimmed = content.trimStart();
    const claimsJson = /(?:^|\/)json(?:\s*;|$)|\+json(?:\s*;|$)/i.test(String(contentType || ''));
    if (!claimsJson && !/^(?:\{|\[)/.test(trimmed)) return null;
    try {
      return { parsed: JSON.parse(content) };
    } catch (_) {
      // Mislabelled challenge/error pages do exist; if JSON parsing fails, let the HTML/text
      // checks below inspect the response instead of treating the header as proof of success.
      return null;
    }
  }

  function jsonErrorVerdict(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const envelopes = [];
    if (value.error && typeof value.error === 'object') envelopes.push(value.error);
    if (Array.isArray(value.errors)) envelopes.push(...value.errors.filter((entry) => entry && typeof entry === 'object'));
    // A small number of Nexus endpoints return the error itself at the top level.
    if (!('data' in value) && ('code' in value || 'message' in value)) envelopes.push(value);

    for (const entry of envelopes) {
      const rawCode = String(entry?.extensions?.code || entry?.code || '').trim().toLowerCase();
      const message = String(entry?.message || entry?.error || '').trim();
      if (rawCode === 'unauthenticated' || rawCode === 'authentication_required') {
        return { code: 'requires_login', reason: `API error code: ${rawCode}` };
      }
      if (rawCode === 'rate_limited' || rawCode === 'too_many_requests') {
        return { code: 'rate_limited', reason: `API error code: ${rawCode}` };
      }
      if (rawCode === 'account_suspended') {
        return { code: 'account_suspended', reason: 'API error code: account_suspended' };
      }
      if (MARKERS.loggedOutText.test(message)) {
        return { code: 'requires_login', reason: 'sign-in API error' };
      }
      if (MARKERS.accountSuspendedStrong.test(message)) {
        return { code: 'account_suspended', reason: 'account suspension API error' };
      }
      if (MARKERS.rateLimitedStrong.test(message) || MARKERS.rateLimited.test(message)) {
        return { code: 'rate_limited', reason: 'rate-limit API error' };
      }
      const unavailable = unavailablePhrase(message.toLowerCase());
      if (unavailable) {
        return { code: 'mod_unavailable', reason: `unavailable-mod API error: ${unavailable}` };
      }
    }
    return null;
  }

  function classify({
    text = '',
    status = 0,
    finalUrl = '',
    cfMitigated = '',
    contentType = '',
    liveSignedIn = false
  } = {}) {
    const rawContent = String(text || '');
    const content = rawContent.slice(0, MAX_CLASSIFY_CHARS);
    const offersAFile = MARKERS.fileOffer.test(content);
    const responseSignedIn = MARKERS.signedIn.test(content);
    const sessionIsKnown = liveSignedIn === true || responseSignedIn || offersAFile;
    const looksLikeNexusPage = responseSignedIn || offersAFile;

    if (String(cfMitigated || '').trim().toLowerCase() === 'challenge') {
      return { code: 'cloudflare', reason: 'cloudflare challenge markup' };
    }

    if (redirectedToLogin(finalUrl)) {
      return { code: 'requires_login', reason: 'redirected to the Nexus Mods sign-in page' };
    }

    // Never scan successful JSON payload data as page prose: collection changelogs and filenames
    // are user-authored and may legitimately contain words such as "just a moment" or "removed".
    // Only explicit API error envelopes are authoritative.
    const jsonResponse = parseJsonResponse(rawContent, contentType);
    if (jsonResponse) return jsonErrorVerdict(jsonResponse.parsed);

    if (isChallengeText(rawContent)) {
      return { code: 'cloudflare', reason: 'cloudflare challenge markup' };
    }

    // A removed mod's page may echo the requested ?nmm=1 URL in canonical/share/sign-in links.
    // That is not a download offer: honour Nexus's explicit replacement notice before the broad
    // offer markers, or the caller asks the generator about a mod already known to be gone.
    const notice = MOD_PAGE_SECTION.test(rawContent.slice(0, MAX_NOTICE_SCAN_CHARS))
      ? '' : unavailableNotice(rawContent);
    if (notice) {
      return { code: 'mod_unavailable', reason: `hidden/removed mod page markup: ${notice}` };
    }

    // The download card's own answer comes before the page-wide markers below (see downloadCardSession).
    if (downloadCardSession(rawContent) === 'signed-out') {
      return { code: 'requires_login', reason: 'download card for a signed-out visitor (account gate, no user-is-logged-in)' };
    }
    const missingFile = fileNotice(rawContent, finalUrl);
    if (missingFile) return missingFile;

    // A concrete download offer is stronger evidence than generic page chrome or prose. This also
    // prevents a harmless sign-in button in a signed-in layout from hiding a valid file link.
    if (offersAFile) return null;

    if (MARKERS.apiUnauthenticated.test(content)) {
      return { code: 'requires_login', reason: 'login signal: API "code":"unauthenticated"' };
    }

    if (MARKERS.accountSuspendedStrong.test(content)) {
      return { code: 'account_suspended', reason: 'account suspension notice' };
    }
    if (MARKERS.rateLimitedStrong.test(content)) {
      return { code: 'rate_limited', reason: 'account-scoped rate-limit notice' };
    }

    // An error page carries the site's header with its "Log in" button, for everyone: its status says what it is.
    const statusSaysWhy = status === 404 || status === 410 || status === 429 || status >= 500;
    if (!sessionIsKnown && !statusSaysWhy) {
      const loginForm = MARKERS.loginForm.test(content)
        || (MARKERS.newUserForm.test(content)
          && MARKERS.loginField.test(content)
          && MARKERS.passwordField.test(content));
      const reasons = [];
      if (MARKERS.loginButton.test(content)) reasons.push('"Log in" button');
      if (MARKERS.loginLink.test(content)) reasons.push('"Log in" link');
      if (loginForm) reasons.push('sign-in form');
      if (MARKERS.loginHeading.test(content)) reasons.push('"Sign in to Nexus Mods" heading');
      if (MARKERS.loginSubmit.test(content)) reasons.push('sign-in submit input');
      if (MARKERS.loggedOutText.test(content)) reasons.push('sign-in text');
      if (reasons.length) {
        return { code: 'requires_login', reason: `login signal: ${reasons.join(', ')}` };
      }
    }

    const unavailable = unavailablePage(rawContent, content);
    if (unavailable && !offersAFile) {
      return { code: 'mod_unavailable', reason: `hidden/removed mod page markup: ${unavailable}` };
    }

    if (MARKERS.accountSuspended.test(content) && !looksLikeNexusPage) {
      return { code: 'account_suspended', reason: '"temporarily suspended" text' };
    }
    if (MARKERS.rateLimited.test(content) && !looksLikeNexusPage) {
      return { code: 'rate_limited', reason: '"too many requests" text' };
    }
    return null;
  }

  globalThis.NXTKResponseClassifier = Object.freeze({ classify, isChallengeDocument, unavailableNotice, MAX_CLASSIFY_CHARS });
})();
