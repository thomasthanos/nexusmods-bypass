import type { ErrorReport } from '../schemas/ingest.ts';

// Names a report's fault from the report alone. The relay uses it too (workers/relay), so nothing here may
// need a package or a binding.
export type FaultOrigin = 'client_env' | 'upstream_site' | 'rate_limit' | 'extension_bug' | 'unknown';

export interface RuleEvaluation {
  category: string;
  fault_origin: FaultOrigin;
  suggested_action: string;
  upstream_breaking_change: boolean;
  structural_category: 'DOM_SELECTOR_MISSING' | 'API_SCHEMA_MISMATCH' | null;
}

export const SERVER_ERROR_ACTION = 'Έλεγχος αν συμπίπτει με διακοπή του Nexus (5xx από τον server του ή 52x από το Cloudflare που δεν τον φτάνει) πριν χαρακτηριστεί σφάλμα της επέκτασης.';
export const TIMEOUT_ACTION = 'Έλεγχος αν συμπίπτει με αργή απόκριση ή διακοπή του Nexus· χωρίς απάντηση μέσα στο όριο, η καθυστέρηση μπορεί να είναι στο δίκτυο του χρήστη ή στο Nexus.';
export const NO_LINK_ACTION = 'Έλεγχος τι απάντησε το Nexus σε κάθε βήμα (στο μήνυμα): σελίδα με ειδοποίηση ασφαλείας, σύνδεση χρήστη, ή link που η επέκταση δεν αναγνώρισε.';
export const EXTENSION_ERROR_ACTION = 'Διόρθωση στον κώδικα της επέκτασης: το μήνυμα και η θέση στο script δείχνουν πού έσπασε.';
export const BROWSER_STOPPED_ACTION = 'Καταγραφή ως διακοπή από τον browser (στο Firefox και για δικούς του αποκλεισμούς)· δεν διορθώνεται με νέα έκδοση.';

// What a release cannot fix: the network, Nexus Mods' servers and request limit, a browser's or
// antivirus's verdict, another extension, the mod manager. Such an issue stops when they recover.
export const ENVIRONMENT_CATEGORIES: readonly string[] = [
  'NETWORK_UNREACHABLE', 'NETWORK_TIMEOUT', 'UPSTREAM_SERVER_ERROR', 'API_RATE_LIMIT',
  'SECURITY_BLOCK', 'EXTENSION_CONFLICT', 'HANDOFF_FAILURE', 'BROWSER_STOPPED',
];

export const UPSTREAM_BREAKING_CHANGE_ACTION = 'Έλεγχος της δομής HTML/API του Nexus και άμεση προετοιμασία hotfix· το ίδιο δομικό σφάλμα επηρεάζει πολλαπλές εγκαταστάσεις.';

function evaluation(
  category: string,
  fault_origin: FaultOrigin,
  suggested_action: string,
  structural_category: RuleEvaluation['structural_category'] = null,
): RuleEvaluation {
  return { category, fault_origin, suggested_action, upstream_breaking_change: false, structural_category };
}

function apiSchemaMismatch(): RuleEvaluation {
  // One schema mismatch can be a stale response or extension expectation; it
  // does not establish which participant is at fault without the canary.
  return evaluation('API_SCHEMA_MISMATCH', 'unknown', 'Έλεγχος των αναμενόμενων και ληφθέντων πεδίων API και του endpoint πριν χαρακτηριστεί ως αλλαγή στο Nexus.', 'API_SCHEMA_MISMATCH');
}

/** Classifies the current failure, never arbitrary stack text or recovered steps. */
export function classifyReport(report: Omit<ErrorReport, 'consent' | 'install_id' | 'os'>): RuleEvaluation {
  const identities = [report.error_category, report.error_code, report.failure_stage]
    .map((value) => value.toUpperCase().replace(/[.:-]/g, '_'));
  const known = (...values: string[]): boolean => identities.some((value) => values.includes(value));
  const message = report.error_message.trim().replace(/^(?:Error|TypeError|NetworkError|DOMException):\s*/i, '');

  if (
    known('SECURITY_BLOCK', 'FILE_VIRUS_INFECTED', 'FILE_BLOCKED', 'FILE_SECURITY_CHECK_FAILED', 'SAFE_BROWSING_BLOCK', 'SAFEBROWSING_BLOCK', 'ANTIVIRUS_BLOCK', 'DEFENDER_BLOCK')
    || /^FILE_VIRUS_INFECTED\b/i.test(message)
    || /^(?:download|file)\b.{0,80}\bblocked\b.{0,60}\b(?:safe\s*browsing|antivirus|(?:windows\s+)?defender)\b/i.test(message)
    || /^(?:safe\s*browsing|antivirus|(?:windows\s+)?defender)\b.{0,80}\bblocked\b/i.test(message)
  ) {
    return evaluation('SECURITY_BLOCK', 'client_env', 'Καταγραφή ως αποκλεισμός ασφαλείας του browser/antivirus.');
  }

  if (
    known('EXTENSION_CONFLICT', 'DOWNLOAD_UI_CONFLICT', 'CONFLICTING_DOWNLOAD_UI', 'OTHER_EXTENSION_HIJACK', 'DOWNLOAD_UI_HIJACKED', 'CHROME_DOWNLOADS_HIJACKED')
    || /^(?:conflicting download UI|(?:another|other) extension\b.{0,80}\b(?:controls?|controlling|hijack(?:ed|s)?|owns?)\b.{0,80}\b(?:download UI|chrome\.downloads(?: API)?))\b/i.test(message)
  ) {
    return evaluation('EXTENSION_CONFLICT', 'client_env', 'Καταγραφή ως σύγκρουση επεκτάσεων — άλλη επέκταση ελέγχει το download UI ή το chrome.downloads API.');
  }

  if (
    known('HANDOFF', 'HANDOFF_FAILURE', 'HANDOFF_FAILED', 'NXM_TIMEOUT', 'NXM_PROTOCOL_ERROR', 'NO_PROTOCOL_HANDLER', 'PROTOCOL_HANDLER_ERROR', 'PROTOCOL_HANDLER_NOT_REGISTERED')
    || identities.some((value) => /(?:^|_)(?:HANDOFF|NXM|PROTOCOL_HANDLER)(?:_|$)/.test(value) && /(?:^|_)(?:FAILED|FAILURE|TIMEOUT|ERROR|UNREGISTERED)(?:_|$)/.test(value))
    || /^(?:(?:the )?(?:nxm:\/\/|vortex\b|mo2\b).{0,80}\b(?:protocol handler|handoff)\b.{0,80}\b(?:failed|error|timed out|not registered)|no protocol handler\b.{0,80}\bnxm:\/\/|(?:external manager )?handoff (?:failed|failure)\b)/i.test(message)
  ) {
    return evaluation('HANDOFF_FAILURE', 'client_env', 'Έλεγχος αν το Vortex/MO2 τρέχει και αν το nxm:// protocol είναι δηλωμένο στο OS.');
  }

  const lastStep = report.breadcrumbs.at(-1);
  const currentBreadcrumb429 = lastStep?.status === 'error'
    && lastStep.stage === report.failure_stage && lastStep.http_status === 429;
  if (
    report.http_status === 429 || currentBreadcrumb429
    || known('API_RATE_LIMIT', 'RATE_LIMIT', 'RATE_LIMITED', 'HTTP_429', 'TOO_MANY_REQUESTS')
    || /^(?:HTTP(?:\s+status)?\s*[:=]?\s*429\b|429\s+Too Many Requests\b|Too Many Requests(?:\s|$))/i.test(message)
  ) {
    return evaluation('API_RATE_LIMIT', 'rate_limit', 'Αναμονή σύμφωνα με το Retry-After header (καταγραφή τιμής Retry-After και endpoint).');
  }

  // A 5xx answer is the server's own failure: Nexus Mods, or Cloudflare in front of it saying it cannot
  // reach Nexus (520-527, 530). Like a 429 it explains whatever the page then lacked, so it comes before
  // the structural rules: an outage page must not look like a changed site. Only the current failure
  // counts: its status, its failed step, its code, or the status that opens its message
  // ("HTTP 525 | …", "page_request_failed | HTTP 500 | …").
  const isServerError = (status: number | undefined): boolean => status !== undefined && status >= 500 && status <= 599;
  const currentBreadcrumb5xx = lastStep?.status === 'error'
    && lastStep.stage === report.failure_stage && isServerError(lastStep.http_status);
  if (
    isServerError(report.http_status) || currentBreadcrumb5xx
    || known('SERVER_ERROR', 'UPSTREAM_SERVER_ERROR')
    || /^(?:[a-z][a-z0-9_]{0,63}\s*\|\s*)?HTTP(?:\s+status)?\s*[:=]?\s*5\d\d\b/i.test(message)
  ) {
    return evaluation('UPSTREAM_SERVER_ERROR', 'upstream_site', SERVER_ERROR_ACTION);
  }

  if (
    known('API_SCHEMA_MISMATCH', 'API_RESPONSE_SCHEMA_MISMATCH', 'API_SCHEMA_VALIDATION_FAILED', 'NEXUS_API_CHANGED')
    || /^API (?:response )?schema (?:mismatch|validation failed)\b/i.test(message)
  ) {
    return apiSchemaMismatch();
  }

  const dom = report.dom_state;
  const missingDomEvidence = dom !== undefined && (dom.collection_host_present === false
    || dom.selectors.some((selector) => !selector.matched || selector.match_count === 0));
  const domFailureStage = /(?:^|_)(?:DOM|SELECTOR|COLLECTION_HOST)(?:_|$)/.test(identities[2] ?? '')
    && /(?:^|_)(?:FAILED|FAILURE|ERROR|MISSING|NOT_FOUND)(?:_|$)/.test(identities[2] ?? '');
  if (
    known('DOM_SELECTOR_MISSING', 'SELECTOR_NOT_FOUND', 'COLLECTION_HOST_MISSING', 'MISSING_COLLECTION_HOST', 'NEXUS_PAGE_CHANGED')
    || /^(?:missing (?:collection host|DOM selector)|(?:DOM )?selector (?:missing|not found)|collection host (?:missing|not found))\b/i.test(message)
    || (missingDomEvidence && domFailureStage)
  ) {
    return evaluation('DOM_SELECTOR_MISSING', 'client_env', 'Έλεγχος κατάστασης φόρτωσης (document.readyState) και DOM πριν χαρακτηριστεί ως αλλαγή στη σελίδα του Nexus.', 'DOM_SELECTOR_MISSING');
  }

  if (
    known('NETWORK', 'NETWORK_UNREACHABLE', 'NETWORK_ERROR', 'ERR_NETWORK', 'FETCH_FAILED', 'FAILED_TO_FETCH', 'NETWORK_REQUEST_FAILED', 'OFFLINE',
      // How chrome.downloads (and Firefox, for any source failure) ends a download the network dropped.
      'NETWORK_FAILED', 'NETWORK_DISCONNECTED', 'NETWORK_SERVER_DOWN')
    || /^(?:failed to fetch\b|fetch failed\b|network request failed\b|NetworkError when attempting to fetch resource\b)/i.test(message)
  ) {
    return evaluation('NETWORK_UNREACHABLE', 'client_env', 'Έλεγχος διαδρομής/σύνδεσης ή DNS/Firewall χρήστη· η αιτία παραμένει άγνωστη χωρίς επιπλέον στοιχεία δικτύου.');
  }

  // No answer within the time allowed. The user's connection and a slow Nexus look the same from here.
  if (
    known('TIMEOUT', 'TIMED_OUT', 'REQUEST_TIMEOUT', 'NETWORK_TIMEOUT', 'ETIMEDOUT', 'ERR_TIMED_OUT', 'ERR_CONNECTION_TIMED_OUT')
    || /^(?:the )?(?:request|operation|connection) timed out\b/i.test(message)
  ) {
    return evaluation('NETWORK_TIMEOUT', 'unknown', TIMEOUT_ACTION);
  }

  // The browser ended the download with its catch-all reason: Firefox for anything it blocks itself,
  // Chromium when it went down in the middle of a transfer.
  if (known('CRASH')) return evaluation('BROWSER_STOPPED', 'client_env', BROWSER_STOPPED_ACTION);

  // Nexus answered, and no usable link was in the answer. Its page may lack one (a notice, a sign-in), or
  // the extension may have missed it: the message lists what each request answered.
  if (known('NO_NMM_LINK', 'NO_DOWNLOAD_URL')) return evaluation('NEXUS_NO_LINK', 'unknown', NO_LINK_ACTION);

  // The extension's own code failed. Nothing above explained the failure, so no one else is at fault.
  if (known('UNCAUGHT_EXCEPTION', 'UNHANDLED_REJECTION', 'BACKGROUND_ERROR', 'POPUP_ERROR')) {
    return evaluation('EXTENSION_ERROR', 'extension_bug', EXTENSION_ERROR_ACTION);
  }

  // API snapshots can describe an earlier primary response before a fallback
  // failed. Use context only when the current failure is generic or schema
  // validation, after explicit terminal failure evidence has been considered.
  const api = report.dom_state?.api_schema;
  const genericFailureCode = /^(?:REQUEST_FAILED|UNEXPECTED_ERROR|UNKNOWN_ERROR|ERROR|UNKNOWN|UNCLASSIFIED)$/.test(identities[1] ?? '');
  const schemaFailureStage = /(?:^|_)(?:API_SCHEMA|SCHEMA_VALIDATION|SCHEMA_CHECK)(?:_|$)/.test(identities[2] ?? '');
  if (
    (genericFailureCode || schemaFailureStage) && api !== undefined
    && (api.missing_fields.length > 0 || (api.expected !== undefined && api.received !== undefined && api.expected !== api.received))
  ) {
    return apiSchemaMismatch();
  }

  return {
    category: 'UNKNOWN_ERROR',
    fault_origin: 'unknown',
    suggested_action: 'Έλεγχος του μηνύματος σφάλματος και του χρονολογίου εκτέλεσης για επιπλέον στοιχεία.',
    upstream_breaking_change: false,
    structural_category: null,
  };
}
