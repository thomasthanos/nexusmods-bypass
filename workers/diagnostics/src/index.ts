import { Hono } from 'hono';
import type { Context } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { errorReportSchema, heartbeatSchema, relayedReportSchema, storedRelayedReport } from './schemas/ingest.ts';
import type { ErrorReport } from './schemas/ingest.ts';
import { acceptErrorReport, acceptHeartbeat, IngestionConflict } from './services/ingestion.ts';
import { sendIssueNotifications } from './services/notifications.ts';
import adminRoutes from './routes/admin.ts';
import growthRoutes from './routes/growth.ts';
import appRoutes from './routes/app.ts';
import { syncStore, dispatchReviewPush } from './services/store-monitor.ts';
import { autoFixIssues } from './services/auto-fix.ts';
import { syncIssueDiscord, syncStaleDiscord } from './services/issue-discord.ts';
import type { DiscordSync } from './services/issue-discord.ts';
import { notifyGithubActivity, syncGithubActivity } from './services/github-activity.ts';
import { ingestionOptions, notificationConfiguration } from './http/config.ts';
import {
  boundedJson, limitAdminPushTest, limitPublicInstall, limitPublicIp,
  publicCors, requireAccess, requireSameOrigin
} from './http/security.ts';
import type { AppEnv } from './http/types.ts';

const app = new Hono<AppEnv>();
const publicPaths = new Set(['/api/ingest', '/api/ingest/automatic', '/api/heartbeat']);

const DASHBOARD_ORIGIN = 'https://diagnostics.thomast.uk';
// The relay waits for the answer to a copied report before it answers the extension, so Discord gets
// less time there than in the background.
const RELAYED_DISCORD_TIMEOUT_MS = 3000;

type ScheduledStage = 'store_sync' | 'review_dispatch' | 'auto_fix' | 'discord_messages' | 'github_activity';

function scheduledErrorKind(error: unknown) {
  if (!(error instanceof Error)) return 'unknown';
  if (/^D1_[A-Z_]+:/.test(error.message)) return 'd1';
  if (/^too many subrequests\b/i.test(error.message)) return 'subrequest_limit';
  if (error.name === 'AbortError' || error.name === 'TimeoutError') return 'timeout';
  return 'unknown';
}

// No untrusted payload, JWT, provider body, SQL error or request URL enters logs.
function logFailure(event: string, requestId: string, scheduled?: {
  stage: ScheduledStage;
  scheduled_at: number;
  error_kind: ReturnType<typeof scheduledErrorKind>;
}): void {
  console.error(JSON.stringify({ event, request_id: requestId, ...scheduled }));
}

app.use('*', async (c, next) => {
  c.set('serverNow', Date.now());
  c.set('requestId', crypto.randomUUID());
  await next();
  c.header('Cache-Control', 'no-store');
  c.header('Pragma', 'no-cache');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Frame-Options', 'DENY');
  c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  c.header('Cross-Origin-Resource-Policy', 'same-origin');
  if (new URL(c.req.url).protocol === 'https:') c.header('Strict-Transport-Security', 'max-age=31536000');
  if (c.req.path === '/api' || c.req.path.startsWith('/api/')) {
    c.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  } else {
    c.header('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    if (c.req.path === '/sw.js') c.header('Service-Worker-Allowed', '/');
  }
});

app.use('*', async (c, next) => {
  if (publicPaths.has(c.req.path)) return publicCors(c, next);
  return requireAccess(c, next);
});
app.use('*', async (c, next) => {
  if (publicPaths.has(c.req.path)) return next();
  return requireSameOrigin(c, next);
});

async function ingestReport(c: Context<AppEnv>, report: ErrorReport, relayed: boolean): Promise<Response> {
  // Validate settings before committing, so a bad numeric deployment setting
  // cannot leave a stored report whose background dispatch was never scheduled.
  const config = notificationConfiguration(c.env, new URL(c.req.url).origin);
  const now = c.get('serverNow');
  const result = await acceptErrorReport(c.env.DB, report, now, ingestionOptions(c.env));
  const requestId = c.get('requestId');
  if (result.accepted) {
    c.executionCtx.waitUntil(sendIssueNotifications(c.env.DB, {
      issueId: result.issueId,
      report: result.report,
      rule: result.rule,
      isNewIssue: result.isNewIssue,
      ...(result.regressionEventId === undefined ? {} : { regressionEventId: result.regressionEventId }),
      now
    }, config).then((push) => {
      if (push.state === 'failed' || push.state === 'partial') logFailure('diagnostics_push_delivery_failed', requestId);
    }).catch(() => logFailure('diagnostics_background_delivery_failed', requestId)));
  }
  // A repeated report can still have raised the count, and the first one's message may not have gone out.
  const discord = syncIssueDiscord(c.env.DB, result.issueId, { webhookUrl: config.discordWebhookUrl, dashboardOrigin: config.dashboardOrigin },
    relayed ? { now, fallback: true, timeoutMs: RELAYED_DISCORD_TIMEOUT_MS } : { now }).catch((): DiscordSync => 'failed').then((state) => {
    if (state === 'failed') logFailure('diagnostics_discord_delivery_failed', requestId);
    return state;
  });
  const answer = { ok: true, report_id: result.reportId, duplicate: !result.accepted };
  const status = result.accepted ? 202 : 200;
  if (!relayed) {
    c.executionCtx.waitUntil(discord);
    return c.json(answer, status);
  }
  // The relay posts the report itself when this could not show it.
  return c.json({ ...answer, discord: await discord !== 'failed' }, status);
}

app.post('/api/ingest', limitPublicIp, boundedJson, limitPublicInstall,
  zValidator('json', errorReportSchema, (result, c) => {
    if (!result.success) return c.json({ error: 'Invalid report' }, 400);
  }), (c) => ingestReport(c, c.req.valid('json'), false));

// Automatic reports the relay copies from the extension's Discord path. They have no installation
// identifier, so only the per-address limit applies; the relay already limits them per address and hour.
app.post('/api/ingest/automatic', limitPublicIp, boundedJson,
  zValidator('json', relayedReportSchema, (result, c) => {
    if (!result.success) return c.json({ error: 'Invalid report' }, 400);
  }), (c) => ingestReport(c, storedRelayedReport(c.req.valid('json')), true));

app.post('/api/heartbeat', limitPublicIp, boundedJson, limitPublicInstall,
  zValidator('json', heartbeatSchema, (result, c) => {
    if (!result.success) return c.json({ error: 'Invalid heartbeat' }, 400);
  }), async (c) => {
    const result = await acceptHeartbeat(c.env.DB, c.req.valid('json'), c.get('serverNow'));
    return c.json({ ok: true, heartbeat_id: result.heartbeatId, duplicate: !result.accepted }, result.accepted ? 202 : 200);
  });

app.use('/api/admin/push/test', limitAdminPushTest);
app.route('/api/admin', adminRoutes);
app.route('/api/admin', growthRoutes);
app.route('/api/admin', appRoutes);

// API typos never fall through to a static application's SPA fallback.
app.all('/api', (c) => c.json({ error: 'Not found' }, 404));
app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));
app.get('*', async (c) => {
  if (!c.env.ASSETS) return c.json({ error: 'Assets unavailable' }, 503);
  const response = await c.env.ASSETS.fetch(c.req.raw);
  return new Response(response.body, response);
});
app.notFound((c) => c.json({ error: 'Not found' }, 404));
app.onError((error, c) => {
  if (error instanceof IngestionConflict) return c.json({ error: 'Request identity conflict', code: error.code }, 409);
  logFailure('diagnostics_request_failed', c.get('requestId'));
  return c.json({ error: 'Service unavailable' }, 503);
});

export { app };
export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledController, env: AppEnv['Bindings'], context: ExecutionContext) {
    const requestId = crypto.randomUUID();
    const logScheduledFailure = (name: string, stage: ScheduledStage, error: unknown) => logFailure(name, requestId, {
      stage, scheduled_at: event.scheduledTime, error_kind: scheduledErrorKind(error)
    });
    context.waitUntil((async () => {
      let stage: ScheduledStage = 'store_sync';
      try {
        await syncStore(env.DB);
        stage = 'review_dispatch';
        await dispatchReviewPush(env.DB, env, DASHBOARD_ORIGIN);
      } catch (error) {
        logScheduledFailure('diagnostics_store_monitor_failed', stage, error);
      }
    })());
    context.waitUntil((async () => {
      try {
        // GITHUB_TOKEN is an optional secret, so the generated bindings type does not declare it.
        const activity = await syncGithubActivity(env.DB, { token: (env as { GITHUB_TOKEN?: unknown }).GITHUB_TOKEN });
        if (activity.state === 'failed') logFailure('diagnostics_github_unavailable', requestId);
        await notifyGithubActivity(env.DB, notificationConfiguration(env, DASHBOARD_ORIGIN));
      } catch (error) {
        logScheduledFailure('diagnostics_github_activity_failed', 'github_activity', error);
      }
    })());
    context.waitUntil((async () => {
      // Issues that stopped happening are marked fixed (services/auto-fix.ts). Its decision takes days of
      // evidence, so the first run of each hour is enough.
      if (new Date(event.scheduledTime).getUTCMinutes() < 15) {
        await autoFixIssues(env.DB).catch((error) => logScheduledFailure('diagnostics_auto_fix_failed', 'auto_fix', error));
      }
      try {
        const messages = await syncStaleDiscord(env.DB, { webhookUrl: env.DISCORD_WEBHOOK_URL, dashboardOrigin: DASHBOARD_ORIGIN });
        if (messages.failed) logFailure('diagnostics_discord_delivery_failed', requestId);
      } catch (error) {
        logScheduledFailure('diagnostics_discord_messages_failed', 'discord_messages', error);
      }
    })());
  }
};
