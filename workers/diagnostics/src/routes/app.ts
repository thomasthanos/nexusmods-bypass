import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import type { AppEnv } from '../http/types.ts';
import { boundedJson } from '../http/security.ts';
import { appBadgeCount, markIssuesSeen, UNSEEN_ISSUE } from '../services/badge.ts';
import { listGithubActivity, markGithubRead } from '../services/github-activity.ts';
import { notificationSettings, saveNotificationSettings } from '../services/notification-settings.ts';
import { ENVIRONMENT_CATEGORIES } from '../services/ruleEngine.ts';
import { getStoreDashboard } from '../services/store-monitor.ts';
import { badRequest, dayStart, issueCounts, issueValue, query, timezoneSchema } from './admin.ts';
import type { IssueRow } from './admin.ts';

// What the phone app's pages need in one answer each, and what it reports back: seen, read, switched off.
const DAY = 86_400_000;
const CHART_DAYS = 14;
const summarySchema = z.strictObject({ tz: timezoneSchema });
const none = z.strictObject({});
const seenSchema = z.strictObject({ ids: z.array(z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)).min(1).max(100) });
const readSchema = z.strictObject({ ids: z.array(z.string().max(64).regex(/^[a-z_]+:[1-9][0-9]*$/)).min(1).max(100) });
const settingsSchema = z.strictObject({ problems: z.boolean().optional(), reviews: z.boolean().optional(), github: z.boolean().optional() })
  .refine((value) => Object.keys(value).length > 0, 'At least one switch is required');
const OPEN = "status IN ('new','investigating','regressed')";
const OTHER = `category IN (${ENVIRONMENT_CATEGORIES.map((category) => `'${category}'`).join(',')})`;

const appRoutes = new Hono<AppEnv>();

appRoutes.get('/summary', async (c) => {
  const input = query(c, summarySchema);
  if (!input) return badRequest(c);
  const now = c.get('serverNow');
  const db = c.env.DB;
  const first = Math.max(0, dayStart(now, input.tz) - (CHART_DAYS - 1) * DAY);
  const day = (column: string) => `CAST((${column}-${first})/${DAY} AS INTEGER)`;
  const [results, store, badge] = await Promise.all([db.batch([
    db.prepare(`SELECT COALESCE(SUM(${OPEN} AND muted=0 AND NOT ${OTHER}),0) AS own_open,
      COALESCE(SUM(${OPEN} AND ${OTHER}),0) AS other_open,COALESCE(SUM(NOT ${OPEN}),0) AS closed,
      COALESCE(SUM(${OPEN} AND NOT ${OTHER}),0) AS own_listed,COALESCE(SUM(${OPEN} AND muted=1),0) AS muted,
      (SELECT COUNT(*) FROM issues i WHERE ${UNSEEN_ISSUE}) AS own_new,
      MAX(CASE WHEN NOT ${OTHER} AND error_code<>'PIPELINE_TEST' THEN last_seen_at END) AS last_own_at,COUNT(*) AS total FROM issues`),
    // One report can stand for several failures, counted on the day it arrived.
    db.prepare(`SELECT day,SUM(n) AS total,SUM(CASE WHEN ${OTHER} THEN 0 ELSE n END) AS own FROM (
        SELECT ${day('created_at')} AS day,issue_id,COUNT(*) AS n FROM reports WHERE created_at>=? GROUP BY day,issue_id
        UNION ALL SELECT ${day('created_at')} AS day,issue_id,SUM(extra) AS n FROM report_repeats WHERE created_at>=? GROUP BY day,issue_id
      ) failed JOIN issues ON issues.id=failed.issue_id GROUP BY day`).bind(first, first),
    db.prepare(`SELECT *,${issueCounts('issues')} FROM issues WHERE ${OPEN} AND muted=0 AND NOT ${OTHER} ORDER BY last_seen_at DESC,id DESC LIMIT 3`),
    db.prepare(`SELECT DISTINCT version FROM reports WHERE created_at>=? LIMIT 100`).bind(Math.max(0, now - 90 * DAY)),
    db.prepare(`SELECT (SELECT COUNT(*) FROM github_activity WHERE read_at IS NULL) AS unread,
      (SELECT MAX(created_at) FROM github_activity) AS last_at,last_success_at FROM (SELECT 1) LEFT JOIN github_monitor_state ON id=1`)
  ]), getStoreDashboard(db, now), appBadgeCount(db)]);
  const [counts, days, attention, versions, github] = results;
  const { last_own_at, ...problems } = counts?.results[0] as Record<string, number> & { last_own_at: number | null };
  const byDay = new Map((days?.results as { day: number; total: number; own: number }[] ?? []).map((row) => [row.day, row]));
  const chart = Array.from({ length: CHART_DAYS }, (_, index) => ({
    date: new Date(first + index * DAY + input.tz * 60_000).toISOString().slice(0, 10),
    total: byDay.get(index)?.total ?? 0, own: byDay.get(index)?.own ?? 0
  }));
  const snapshot = store.snapshot;
  return c.json({
    problems, last_own_at, chart, attention: (attention?.results as IssueRow[] ?? []).map(issueValue),
    versions: (versions?.results as { version: string }[] ?? []).map(({ version }) => version),
    store: snapshot && { version: snapshot.version, latest_release_version: snapshot.latest_release_version, version_status: snapshot.version_status,
      users: snapshot.users, rating_average: snapshot.rating_average, rating_count: snapshot.rating_count, new_review_count: store.new_review_count },
    github: github?.results[0] ?? { unread: 0, last_at: null, last_success_at: null },
    badge_count: badge
  });
});

appRoutes.post('/issues/seen', boundedJson, zValidator('json', seenSchema, (result, c) => {
  if (!result.success) return c.json({ error: 'Invalid request' }, 400);
}), async (c) => {
  await markIssuesSeen(c.env.DB, c.req.valid('json').ids, c.get('serverNow'));
  return c.json({ ok: true, badge_count: await appBadgeCount(c.env.DB) });
});

appRoutes.get('/github-activity', async (c) => query(c, none) ? c.json(await listGithubActivity(c.env.DB)) : badRequest(c));

appRoutes.post('/github-activity/read', boundedJson, zValidator('json', readSchema, (result, c) => {
  if (!result.success) return c.json({ error: 'Invalid request' }, 400);
}), async (c) => {
  await markGithubRead(c.env.DB, c.req.valid('json').ids, c.get('serverNow'));
  return c.json({ ok: true, badge_count: await appBadgeCount(c.env.DB) });
});

appRoutes.get('/notification-settings', async (c) => query(c, none) ? c.json(await notificationSettings(c.env.DB)) : badRequest(c));

appRoutes.patch('/notification-settings', boundedJson, zValidator('json', settingsSchema, (result, c) => {
  if (!result.success) return c.json({ error: 'Invalid request' }, 400);
}), async (c) => c.json(await saveNotificationSettings(c.env.DB, c.req.valid('json') as { problems?: boolean; reviews?: boolean; github?: boolean }, c.get('serverNow'))));

export default appRoutes;
