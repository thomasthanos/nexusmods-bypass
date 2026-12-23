import type { D1Database } from '@cloudflare/workers-types';
import { ENVIRONMENT_CATEGORIES } from './ruleEngine.ts';

// What an issue looked like when it was last seen: one that comes back after a fix is news again.
const SEEN_KEY = `CASE WHEN i.status='regressed' THEN 'regressed|'||COALESCE(i.fixed_in_version,'') ELSE 'open' END`;
/** SQL condition: a problem the owner has not opened the list on yet, and that a release could fix. */
export const UNSEEN_ISSUE = `i.status IN ('new','investigating','regressed') AND i.muted=0
  AND i.category NOT IN (${ENVIRONMENT_CATEGORIES.map((category) => `'${category}'`).join(',')})
  AND NOT EXISTS (SELECT 1 FROM issue_views v WHERE v.issue_id=i.id AND v.seen_key=${SEEN_KEY})`;

/** The number on the app's icon: problems, reviews and GitHub messages the owner has not seen yet. */
export async function appBadgeCount(db: D1Database): Promise<number> {
  const row = await db.prepare(`SELECT (SELECT COUNT(*) FROM store_reviews WHERE acknowledged_at IS NULL)
    +(SELECT COUNT(*) FROM github_activity WHERE read_at IS NULL)
    +(SELECT COUNT(*) FROM issues i WHERE ${UNSEEN_ISSUE}) AS count`)
    .first<{ count: number }>();
  return Math.min(9999, row?.count ?? 0);
}

/** The owner has the list of problems in front of them. */
export async function markIssuesSeen(db: D1Database, ids: number[], now: number): Promise<void> {
  await db.prepare(`INSERT INTO issue_views (issue_id,seen_key,seen_at)
    SELECT i.id,${SEEN_KEY},? FROM issues i WHERE i.id IN (SELECT value FROM json_each(?))
    ON CONFLICT (issue_id) DO UPDATE SET seen_key=excluded.seen_key,seen_at=excluded.seen_at`)
    .bind(now, JSON.stringify([...new Set(ids)])).run();
}
