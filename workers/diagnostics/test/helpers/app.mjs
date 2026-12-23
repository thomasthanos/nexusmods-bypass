import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { createDashboard } from '../../public/app.js';

const SHELL = readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8').replace(/<script[^>]*><\/script>/g, '');
export const NOW = Date.UTC(2026, 11, 23, 12);
export const reviewId = (n) => `12345678-1234-4234-8234-${String(n).padStart(12, '0')}`;
export const settle = async (turns = 8) => { for (let turn = 0; turn < turns; turn++) await new Promise((resolve) => setImmediate(resolve)); };
export const denied = (status, extra = {}) => Object.assign(new Error('PRIVATE upstream text'), { status, ...extra });

export const plain = (overrides = {}) => ({ title: 'Το Nexus δεν έδωσε link για Vortex', what: 'Δεν βρέθηκε link.', todo: 'Στείλε το στον Claude.', fault: 'check', fault_label: 'Θέλει έλεγχο', ...overrides });
export const issue = (id = 1, overrides = {}) => ({ id, fingerprint: 'a'.repeat(64), category: 'NEXUS_NO_LINK', error_category: 'no_nmm_link', error_code: 'no_nmm_link', fault_origin: 'unknown', suggested_action: 'Look.',
  status: 'new', muted: false, is_new: false, last_browser: 'firefox', failures_count: 14, total_occurrences: 6, affected_installs_count: 5, relayed_report_count: 0, first_seen_at: NOW - 9 * 86_400_000, last_seen_at: NOW - 2 * 3_600_000,
  first_seen_version: '4.1.6', last_seen_version: '4.1.7', fixed_in_version: null, github_issue_url: null, updated_at: NOW, plain: plain(), ...overrides });
export const report = (n = 1, overrides = {}) => ({ id: `report-${n}`, version: '4.1.7', source: 'direct', browser: 'firefox', browser_version: '146', os: 'windows', os_version: '11', destination: 'vortex', download_mode: 'manual', severity: 'error',
  error_message: '<img src=x onerror=alert(1)>', stack_trace: 'TypeError\n at file.js:42', created_at: NOW - n * 60_000, occurred_at: NOW - n * 60_000,
  breadcrumbs: [{ timestamp_offset_ms: 0, stage: 'PRIMARY_API_REQUEST', action: 'GET', status: 'warn', http_status: 429, duration_ms: 310, metadata: { endpoint: 'https://example.org/api' } }, { timestamp_offset_ms: 310, stage: 'DOM', action: 'FIND', status: 'error', duration_ms: 310 }],
  dom_state: null, context: { online: true }, ...overrides });
export const summary = (overrides = {}) => ({ problems: { own_open: 1, other_open: 2, closed: 3, own_listed: 1, muted: 0, own_new: 0, total: 6 }, last_own_at: NOW - 2 * 3_600_000,
  chart: Array.from({ length: 14 }, (_, index) => ({ date: new Date(NOW - (13 - index) * 86_400_000).toISOString().slice(0, 10), total: index, own: index % 3 })),
  attention: [issue()], versions: ['4.1.7', '4.1.10', '4.1.6'], store: { version: '4.1.7', latest_release_version: '4.1.7', version_status: 'up_to_date', users: 4321, rating_average: 4.5, rating_count: 12, new_review_count: 0 },
  github: { unread: 0, last_at: null, last_success_at: null }, badge_count: 0, ...overrides });
export const store = (overrides = {}) => ({ state: 'ready', snapshot: { version: '4.1.7', users: 4321, rating_average: 4.5, rating_count: 12, written_review_count: 0, latest_release_version: '4.1.7',
  latest_release_url: 'https://github.com/thomasthanos/nexusmods-bypass/releases/tag/v4.1.7', version_status: 'up_to_date', fetched_at: NOW, reviews_complete: true }, reviews: [], new_review_count: 0, last_checked_at: NOW, sync_interval_seconds: 900, stale: false, message: null, ...overrides });
export const analytics = (overrides = {}) => ({ state: 'ready', fetched_at: NOW, online_30m: 7, weekly_active: 512, previous_weekly_active: 457, weekly_change_percent: 12.04, history_total_users: 3200, history_start_date: '2026-09-01', time_zone: 'Europe/Athens', quality: {}, message: null, ...overrides });

/** The real page shell in jsdom, with every answer of the server given by the test or by a calm default. */
export function openApp(t, handler, { url = 'https://diagnostics.test/', prepare } = {}) {
  t.mock.method(Date, 'now', () => NOW);
  const dom = new JSDOM(SHELL, { url, pretendToBeVisual: true });
  const { window } = dom; const { document } = window;
  window.scrollTo = () => {};
  Object.assign(window.HTMLDialogElement.prototype, {
    showModal() { this.open = true; },
    close() { this.open = false; this.dispatchEvent(new window.Event('close')); }
  });
  const badges = [];
  window.navigator.setAppBadge = async (value) => { badges.push(value); }; window.navigator.clearAppBadge = async () => { badges.push(0); };
  let tick = null;
  window.setInterval = (task, ms) => { if (ms === 60_000) tick = task; return 1; }; window.clearInterval = () => {};
  prepare?.(window);
  const calls = [];
  const request = async (path, options = {}) => {
    calls.push({ path, method: options.method ?? 'GET', body: options.body, signal: options.signal });
    const given = await handler?.(path, options); if (given !== undefined) return given;
    if (path.startsWith('/summary')) return summary();
    if (path === '/issues/seen' || path === '/github-activity/read') return { ok: true, badge_count: 0 };
    if (path === '/store/reviews/ack' || path === '/health') return { ok: true };
    if (/^\/issues\/\d+\/reports/.test(path)) return { items: [report(1), report(2, { version: '4.1.6', error_message: 'older failure' })], total: 12, page: 1, limit: 10 };
    if (/^\/issues\/\d+$/.test(path)) return { issue: { ...issue(Number(path.split('/')[2])), ...options.body, expected: undefined } };
    if (/^\/issues\/\d+\?/.test(path)) return { issue: issue(Number(/\d+/.exec(path)[0])), latest_report: report(1), report_summary: { retained_report_count: 12, failures_today: 3, browsers: ['firefox', 'chrome'], versions: ['4.1.6', '4.1.7'], operating_systems: ['windows'] } };
    if (path.startsWith('/issues')) return { items: [issue()], total: 1, page: 1, limit: 20 };
    if (path === '/store') return store();
    if (path === '/analytics') return analytics();
    if (path === '/github-activity') return { items: [], unread: 0, last_checked_at: NOW, last_success_at: NOW };
    if (path === '/github-issues' || path === '/github-discussions') return { items: [], total: 0, truncated: false, stale: false };
    if (path === '/notification-settings') return { problems: true, reviews: true, github: true };
    if (path === '/push/config') return { public_key: '' };
    if (path === '/push/subscriptions') return { items: [] };
    throw new Error(`Unexpected request: ${path}`);
  };
  const app = createDashboard({ document, window, request });
  t.after(() => { app.destroy(); window.close(); });
  const one = (selector) => document.querySelector(selector);
  return { app, window, document, calls, badges, one, text: (selector = 'body') => one(selector)?.textContent ?? '',
    all: (selector) => [...document.querySelectorAll(selector)], keyed: (key, within = 'body') => one(`${within} [data-key="${key}"]`),
    refresh: async () => { tick(); await settle(); }, paths: (method = 'GET') => calls.filter((call) => call.method === method).map(({ path }) => path),
    async open(view) { one(`[data-view="${view}"]`).click(); await settle(); },
    async click(target) { (typeof target === 'string' ? one(`[data-key="${target}"]`) : target).click(); await settle(); } };
}
