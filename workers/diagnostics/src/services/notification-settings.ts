import type { D1Database } from '@cloudflare/workers-types';

export type NotificationSettings = { problems: boolean; reviews: boolean; github: boolean };

/** Which kinds of notification are on. Nothing saved yet means all of them. */
export async function notificationSettings(db: D1Database): Promise<NotificationSettings> {
  const row = await db.prepare('SELECT problems,reviews,github FROM notification_settings WHERE id=1')
    .first<{ problems: number; reviews: number; github: number }>();
  return { problems: row?.problems !== 0, reviews: row?.reviews !== 0, github: row?.github !== 0 };
}

export async function saveNotificationSettings(db: D1Database, change: Partial<NotificationSettings>, now: number): Promise<NotificationSettings> {
  const bit = (value: boolean | undefined): number | null => value === undefined ? null : value ? 1 : 0;
  const values = [bit(change.problems), bit(change.reviews), bit(change.github)];
  await db.prepare(`INSERT INTO notification_settings (id,problems,reviews,github,updated_at) VALUES (1,COALESCE(?,1),COALESCE(?,1),COALESCE(?,1),?)
    ON CONFLICT (id) DO UPDATE SET problems=COALESCE(?,problems),reviews=COALESCE(?,reviews),github=COALESCE(?,github),updated_at=excluded.updated_at`)
    .bind(...values, now, ...values).run();
  return notificationSettings(db);
}
