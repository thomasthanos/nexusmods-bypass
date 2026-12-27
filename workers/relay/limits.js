// The relay's limits. They are not exported by worker.js: the Workers runtime takes everything the entry module
// exports for a handler, and the local one refuses to start a Worker that exports a number.

export const MAX_BODY_BYTES = 64 * 1024;
export const LIMIT_PER_HOUR = 10;
// All clients together. Each report can ping the owner, so one IP per hour is not enough to stop a spam run.
export const GLOBAL_LIMIT_PER_HOUR = 500;
// The extension stops waiting for the relay after 15 s (automatic) or 20 s (manual), so Discord
// retries have to fit well inside that.
export const DELIVERY_OPTIONS = Object.freeze({ maxAttempts: 3, budgetMs: 9000, timeoutMs: 5000 });
export const DIAGNOSTICS_TIMEOUT_MS = 10000;
// An automatic report waits this long for the dashboard to show it in Discord before the relay posts it
// itself, which has to fit in the same 15 s.
export const DASHBOARD_WAIT_MS = 5000;
// How long a fault stays quiet after a message about it. Old and new clients share these.
export const DEDUPE_WINDOW_MS = 60 * 60 * 1000;
export const NETWORK_WINDOW_MS = 6 * DEDUPE_WINDOW_MS;
