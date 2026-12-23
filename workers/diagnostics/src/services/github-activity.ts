import type { D1Database } from '@cloudflare/workers-types';
import { authorization, date, GITHUB_API, readGithub, record, text } from './github.ts';
import { notificationSettings } from './notification-settings.ts';
import { appBadgeCount } from './badge.ts';
import { sendToAllDevices } from './notifications.ts';
import type { NotificationConfiguration, PushSummary } from './notifications.ts';

// New issues, pull requests, discussions and replies in the project, by anyone but its owner and bots.
// GitHub is asked every 15 minutes; what is new is stored, shown in the app and announced once per thread.
type Kind = 'issue' | 'pull' | 'discussion' | 'comment' | 'discussion_comment';
export type GithubActivity = {
  id: string; kind: Kind; number: number; title: string; author: string; excerpt: string; url: string; created_at: number;
};
type Stored = GithubActivity & { read_at: number | null };
type Dependencies = { fetch?: typeof fetch; now?: number; token?: unknown; timeoutMs?: number };
export type GithubActivitySync = { state: 'synced' | 'baseline' | 'busy' | 'failed'; added: number };

const REPOSITORY = 'https://github.com/thomasthanos/nexusmods-bypass/';
const LEASE_MS = 60_000;
const TIMEOUT_MS = 8000;
const MAX_DISCUSSIONS = 3;
const DAY = 24 * 60 * 60_000;
const OPENING: readonly Kind[] = ['issue', 'pull', 'discussion'];

/** What someone wrote, as one line: no quoted reply, picture, link address or hidden comment. */
function excerpt(value: unknown): string {
  if (typeof value !== 'string') return '';
  return text(value.slice(0, 20_000).replace(/<!--[\s\S]*?-->/g, ' ').replace(/^\s*>.*$/gm, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)|<img\b[^>]*>/gi, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*#]+/g, '').replace(/\s+/g, ' '), 300);
}

type Written = { owner: boolean; item: GithubActivity };
function written(value: unknown, kind: Kind, thread: (source: Record<string, unknown>) => { number: number; title: string } | null): Written | null {
  const source = record(value);
  const user = record(source?.user);
  const created = date(source?.created_at);
  if (!source || !user || !created || !Number.isSafeInteger(source.id) || Number(source.id) < 1) return null;
  const author = text(user.login, 100);
  if (!author || user.type === 'Bot' || author.endsWith('[bot]')) return null;
  const about = thread(source);
  const url = source.html_url;
  if (!about || typeof url !== 'string' || url.length > 512 || !url.startsWith(REPOSITORY) || /[\u0000-\u0020\u007f\\]/.test(url)) return null;
  return { owner: source.author_association === 'OWNER', item: { id: `${kind}:${Number(source.id)}`, kind, number: about.number, title: about.title, author,
    excerpt: excerpt(source.body), url, created_at: Date.parse(created) } };
}

const positive = (value: unknown): number | null => Number.isSafeInteger(value) && Number(value) > 0 ? Number(value) : null;
const list = (value: unknown): unknown[] => { if (!Array.isArray(value) || value.length > 100) throw new Error('Invalid GitHub response'); return value; };

async function readActivity(fetcher: typeof fetch, token: unknown, since: number, timeoutMs: number): Promise<Written[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const credentials = authorization(token);
  const read = async (path: string) => list((await readGithub(fetcher, `${GITHUB_API}${path}`, credentials, controller.signal)).value);
  try {
    // A reply moves its issue to the top of this list, so the titles of the replies are in it too.
    const [issues, comments, discussions] = await Promise.all([
      read('/issues?state=all&sort=updated&direction=desc&per_page=50'),
      read('/issues/comments?sort=created&direction=desc&per_page=50'),
      read('/discussions?per_page=100')
    ]);
    const titles = new Map<number, string>();
    const opening = (source: Record<string, unknown>) => {
      const number = positive(source.number); const title = text(source.title, 512);
      if (number === null || !title) return null;
      titles.set(number, title);
      return { number, title };
    };
    const found: (Written | null)[] = issues.map((value) => written(value, Object.hasOwn(record(value) ?? {}, 'pull_request') ? 'pull' : 'issue', opening));
    for (const value of comments) {
      found.push(written(value, 'comment', (source) => {
        const number = positive(Number(/\/issues\/([1-9][0-9]*)$/.exec(String(source.issue_url ?? ''))?.[1]));
        return number === null ? null : { number, title: titles.get(number) ?? `#${number}` };
      }));
    }
    const talks = discussions.map((value) => ({ source: record(value), opened: written(value, 'discussion', opening) }));
    found.push(...talks.map(({ opened }) => opened));
    const moved = talks.flatMap(({ source }) => {
      const number = positive(source?.number); const updated = date(source?.updated_at); const count = Number(source?.comments);
      return number !== null && updated && Date.parse(updated) > since && count > 0 ? [{ number, updated: Date.parse(updated), count }] : [];
    }).sort((a, b) => b.updated - a.updated).slice(0, MAX_DISCUSSIONS);
    // Discussion replies come oldest first, so the newest are on the last page.
    for (const values of await Promise.all(moved.map(async ({ number, count }) => ({ number,
      replies: await read(`/discussions/${number}/comments?per_page=100&page=${Math.ceil(count / 100)}`) })))) {
      found.push(...values.replies.map((value) => written(value, 'discussion_comment', () => ({ number: values.number, title: titles.get(values.number) ?? `#${values.number}` }))));
    }
    return found.filter((value): value is Written => value !== null);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

/** Stores what is new since the last look. The first look only marks where to start. */
export async function syncGithubActivity(db: D1Database, options: Dependencies = {}): Promise<GithubActivitySync> {
  const now = options.now ?? Date.now();
  const token = crypto.randomUUID();
  await db.prepare('INSERT INTO github_monitor_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING').run();
  const state = await db.prepare(`UPDATE github_monitor_state SET lease_token=?,lease_expires_at=?,last_checked_at=?
    WHERE id=1 AND (lease_expires_at IS NULL OR lease_expires_at<=?) RETURNING baseline_at,last_success_at`)
    .bind(token, now + LEASE_MS, now, now).first<{ baseline_at: number | null; last_success_at: number | null }>();
  if (!state) return { state: 'busy', added: 0 };
  const finish = (success: number | null) => db.prepare(`UPDATE github_monitor_state SET baseline_at=COALESCE(baseline_at,?),
    last_success_at=COALESCE(?,last_success_at),lease_token=NULL,lease_expires_at=NULL WHERE id=1 AND lease_token=?`).bind(success, success, token).run();
  if (state.baseline_at === null) {
    await finish(now);
    return { state: 'baseline', added: 0 };
  }
  try {
    const baseline = state.baseline_at;
    const found = await readActivity(options.fetch ?? fetch, options.token, state.last_success_at ?? baseline, options.timeoutMs ?? TIMEOUT_MS);
    const fresh = found.filter(({ owner, item }) => !owner && item.created_at > baseline).map(({ item }) => item);
    const added = await db.prepare(`INSERT INTO github_activity (id,kind,number,title,author,excerpt,url,created_at,first_seen_at)
      SELECT json_extract(value,'$.id'),json_extract(value,'$.kind'),json_extract(value,'$.number'),json_extract(value,'$.title'),
        json_extract(value,'$.author'),json_extract(value,'$.excerpt'),json_extract(value,'$.url'),json_extract(value,'$.created_at'),?
      FROM json_each(?) WHERE 1 ON CONFLICT (id) DO NOTHING RETURNING id`).bind(now, JSON.stringify(fresh)).all<{ id: string }>();
    // The owner has answered there, so they have read what came before.
    const answered = found.filter(({ owner, item }) => owner && item.created_at > baseline).map(({ item }) => [item.number, item.created_at]);
    if (answered.length) await db.prepare(`UPDATE github_activity SET read_at=?,notified_at=COALESCE(notified_at,?)
      WHERE read_at IS NULL AND EXISTS (SELECT 1 FROM json_each(?) reply
        WHERE json_extract(reply.value,'$[0]')=number AND json_extract(reply.value,'$[1]')>created_at)`).bind(now, now, JSON.stringify(answered)).run();
    await finish(now);
    return { state: 'synced', added: added.results.length };
  } catch {
    await finish(null);
    return { state: 'failed', added: 0 };
  }
}

function pushText(items: GithubActivity[]): { title: string; body: string } {
  const opened = items.find(({ kind }) => OPENING.includes(kind));
  const last = items.at(-1)!;
  if (opened) {
    const name = opened.kind === 'issue' ? 'Νέο issue' : opened.kind === 'pull' ? 'Νέο pull request' : 'Νέα συζήτηση';
    return { title: `${name} #${opened.number}`, body: `${opened.author}: ${opened.title}` };
  }
  return { title: items.length === 1 ? `Απάντηση στο #${last.number}` : `${items.length} απαντήσεις στο #${last.number}`, body: `${last.author}: ${last.excerpt || last.title}` };
}

/** Announces what is new, one notification per thread. Claimed first, so two passes cannot both send. */
export async function notifyGithubActivity(db: D1Database, config: NotificationConfiguration, now = Date.now()): Promise<PushSummary[]> {
  const claimed = (await db.prepare(`UPDATE github_activity SET notified_at=? WHERE notified_at IS NULL
    RETURNING id,kind,number,title,author,excerpt,url,created_at,first_seen_at`).bind(now).all<GithubActivity & { first_seen_at: number }>()).results;
  // News for a day; what could not be delivered by then is only in the app.
  const news = claimed.filter((item) => item.first_seen_at > now - DAY);
  if (!news.length || !(await notificationSettings(db)).github) return [];
  const threads = new Map<number, GithubActivity[]>();
  for (const item of news.sort((a, b) => a.created_at - b.created_at)) threads.set(item.number, [...threads.get(item.number) ?? [], item]);
  const badge = await appBadgeCount(db);
  const results: PushSummary[] = [];
  for (const [number, items] of threads) {
    const result = await sendToAllDevices(db, { ...pushText(items), tag: `github:${number}`,
      data: { url: new URL(`/?github=${number}`, config.dashboardOrigin).href, issue_id: null, fingerprint: null, trigger: 'GITHUB_ACTIVITY', github_number: number },
      badge_count: badge }, config, now);
    results.push(result);
    if (result.state === 'failed' && result.retryable) {
      await db.prepare('UPDATE github_activity SET notified_at=NULL WHERE notified_at=? AND id IN (SELECT value FROM json_each(?))')
        .bind(now, JSON.stringify(items.map(({ id }) => id))).run();
    }
  }
  return results;
}

export async function listGithubActivity(db: D1Database): Promise<{ items: (GithubActivity & { is_new: boolean })[]; unread: number; last_checked_at: number | null; last_success_at: number | null }> {
  const [items, state] = await Promise.all([
    db.prepare(`SELECT id,kind,number,title,author,excerpt,url,created_at,read_at,
      (SELECT COUNT(*) FROM github_activity WHERE read_at IS NULL) AS unread FROM github_activity ORDER BY created_at DESC,id LIMIT 50`).all<Stored & { unread: number }>(),
    db.prepare('SELECT last_checked_at,last_success_at FROM github_monitor_state WHERE id=1').first<{ last_checked_at: number | null; last_success_at: number | null }>()
  ]);
  return { items: items.results.map(({ read_at, unread: _unread, ...item }) => ({ ...item, is_new: read_at === null })), unread: items.results[0]?.unread ?? 0,
    last_checked_at: state?.last_checked_at ?? null, last_success_at: state?.last_success_at ?? null };
}

/** The owner has the list in front of them. */
export async function markGithubRead(db: D1Database, ids: string[], now: number): Promise<void> {
  await db.prepare(`UPDATE github_activity SET read_at=?,notified_at=COALESCE(notified_at,?)
    WHERE read_at IS NULL AND id IN (SELECT value FROM json_each(?))`).bind(now, now, JSON.stringify([...new Set(ids)])).run();
}
