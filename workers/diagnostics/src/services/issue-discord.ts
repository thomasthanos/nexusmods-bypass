import type { D1Database } from '@cloudflare/workers-types';
import { compare, validate } from 'compare-versions';
import { failureCount, relayedReportCount } from '../utils/installs.ts';
import { sendDiscordMessage } from './delivery.ts';
import { problemMessage } from './issue-message.ts';
import { plainIssue } from './plain.ts';

// One Discord message per problem. The first report posts it, and every later one edits it with the new
// count, so the channel says how often a problem failed instead of repeating it. It turns into "solved"
// when the issue is fixed; a problem that comes back after that gets a new message, and so does one whose
// message was deleted. Two reports at once cannot both post: whoever holds the row's lease does.
export type DiscordConfiguration = { webhookUrl: string; dashboardOrigin: string };
export type DiscordSync = 'posted' | 'edited' | 'current' | 'later' | 'skipped' | 'failed';
export type DiscordSyncOptions = {
  now?: number;
  timeoutMs?: number;
  // The owner changed the issue: show it now, whatever was sent a moment ago.
  force?: boolean;
  // Someone else posts when this cannot (the relay), so an unposted message is not kept for a later pass.
  fallback?: boolean;
};

// Discord allows a webhook a few requests a second for all problems together. A pass every 15 minutes
// (syncStaleDiscord) shows what this left out.
export const EDIT_INTERVAL_MS = 60_000;
const LEASE_MS = 20_000;
const MAX_STALE = 5;

type State = {
  id: number; status: string; fixed_in_version: string | null; category: string; fault_origin: string;
  error_code: string; error_category: string; destination: string; last_seen_at: number; affected_installs_count: number;
  failures: number; relayed_report_count: number; versions_json: string; browsers_json: string;
  message_id: string | null; shown_status: string | null; shown_version: string | null; shown_failures: number | null; sent_at: number | null;
};

const STATE = `SELECT i.id,i.status,i.fixed_in_version,i.category,i.fault_origin,i.error_code,i.error_category,i.destination,
  i.last_seen_at,i.affected_installs_count,${failureCount('i')} AS failures,${relayedReportCount('i')},
  (SELECT json_group_array(version) FROM (SELECT DISTINCT version FROM reports WHERE issue_id=i.id LIMIT 100)) AS versions_json,
  (SELECT json_group_array(browser) FROM (SELECT DISTINCT browser FROM reports WHERE issue_id=i.id ORDER BY browser)) AS browsers_json,
  d.message_id,d.shown_status,d.shown_version,d.shown_failures,d.sent_at
  FROM issues i LEFT JOIN issue_discord_messages d ON d.issue_id=i.id`;

function shows(state: State): boolean {
  return state.shown_status === state.status && state.shown_version === state.fixed_in_version
    // An ignored problem keeps failing without anyone needing to hear of it.
    && (state.status === 'ignored' || state.shown_failures === state.failures);
}

function versionsOf(state: State): string[] {
  const versions = JSON.parse(state.versions_json) as string[];
  return versions.filter((version) => validate(version)).sort((a, b) => compare(a, b, '>') ? -1 : 1).slice(0, 3);
}

function embedOf(state: State, origin: string) {
  const url = new URL('/', origin);
  url.searchParams.set('issue', String(state.id));
  const relayed = state.relayed_report_count > 0;
  return problemMessage({
    plain: plainIssue(state), failures: state.failures,
    // Issue membership counts the placeholder of relayed reports once; it is not an installation.
    users: Math.max(0, state.affected_installs_count - (relayed ? 1 : 0)), moreUsers: relayed,
    lastSeenAt: state.last_seen_at, versions: versionsOf(state), browsers: JSON.parse(state.browsers_json) as string[],
    status: state.status, fixedIn: state.fixed_in_version, url: url.href
  });
}

async function sync(db: D1Database, state: State, config: DiscordConfiguration, options: DiscordSyncOptions): Promise<DiscordSync> {
  const now = options.now ?? Date.now();
  // Solved or ignored before anything was posted: nothing to announce.
  if (state.message_id === null && (state.status === 'fixed' || state.status === 'ignored')) return 'skipped';
  if (state.shown_status !== null && shows(state)) return 'current';
  if (!options.force && state.sent_at !== null && state.sent_at > now - EDIT_INTERVAL_MS && state.shown_status === state.status) return 'later';

  const token = crypto.randomUUID();
  const claim = await db.prepare(`INSERT INTO issue_discord_messages (issue_id,lease_token,lease_expires_at) VALUES (?,?,?)
    ON CONFLICT (issue_id) DO UPDATE SET lease_token=excluded.lease_token,lease_expires_at=excluded.lease_expires_at
      WHERE lease_expires_at IS NULL OR lease_expires_at<=?
    RETURNING message_id,shown_status`).bind(state.id, token, now + LEASE_MS, now).first<{ message_id: string | null; shown_status: string | null }>();
  if (!claim) return 'later';

  let messageId = claim.message_id;
  // Back after it was solved: the solved message stays as it is, and this one is news.
  if (claim.shown_status === 'fixed' && state.status === 'regressed') messageId = null;
  const embed = embedOf(state, config.dashboardOrigin);
  const send = (id: string | null) => sendDiscordMessage(config.webhookUrl, id, embed, { now, ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }) });
  let edited = messageId !== null;
  let result = await send(messageId);
  if (messageId !== null && result.status === 404) {
    // The message was deleted in Discord.
    edited = false;
    result = await send(null);
  }
  if (!result.ok) {
    const release = options.fallback && claim.message_id === null
      ? db.prepare('DELETE FROM issue_discord_messages WHERE issue_id=? AND lease_token=?')
      : db.prepare('UPDATE issue_discord_messages SET lease_token=NULL,lease_expires_at=NULL WHERE issue_id=? AND lease_token=?');
    await release.bind(state.id, token).run();
    return 'failed';
  }
  await db.prepare(`UPDATE issue_discord_messages SET message_id=?,shown_status=?,shown_version=?,shown_failures=?,sent_at=?,
      lease_token=NULL,lease_expires_at=NULL WHERE issue_id=? AND lease_token=?`)
    .bind(edited ? messageId : result.message_id, state.status, state.fixed_in_version, state.failures, now, state.id, token).run();
  return edited ? 'edited' : 'posted';
}

/** Shows an issue's current state in its Discord message. */
export async function syncIssueDiscord(db: D1Database, issueId: number, config: DiscordConfiguration, options: DiscordSyncOptions = {}): Promise<DiscordSync> {
  const state = await db.prepare(`${STATE} WHERE i.id=?`).bind(issueId).first<State>();
  return state ? sync(db, state, config, options) : 'skipped';
}

/** The messages that fell behind: held back by the interval, or by Discord not answering. */
export async function syncStaleDiscord(db: D1Database, config: DiscordConfiguration, now = Date.now()): Promise<{ sent: number; failed: number }> {
  const summary = { sent: 0, failed: 0 };
  const stale = (await db.prepare(`SELECT * FROM (${STATE} WHERE d.issue_id IS NOT NULL AND (d.lease_expires_at IS NULL OR d.lease_expires_at<=?))
    WHERE CASE WHEN message_id IS NULL THEN shown_status IS NULL AND status NOT IN ('fixed','ignored')
      ELSE shown_status IS NOT status OR shown_version IS NOT fixed_in_version OR (status<>'ignored' AND shown_failures<>failures) END
    ORDER BY last_seen_at DESC LIMIT ?`).bind(now, MAX_STALE).all<State>()).results;
  for (const state of stale) {
    const result = await sync(db, state, config, { now, force: true });
    if (result === 'posted' || result === 'edited') summary.sent += 1;
    if (result === 'failed') {
      // Down or asking for a pause, and every other message would meet the same.
      summary.failed += 1;
      break;
    }
  }
  return summary;
}
