import type { D1Database } from '@cloudflare/workers-types';
import type { ErrorReport } from '../schemas/ingest.ts';
import { countedInstall } from '../utils/installs.ts';
import { classifyReport, UPSTREAM_BREAKING_CHANGE_ACTION } from './classify.ts';
import type { RuleEvaluation } from './classify.ts';

export * from './classify.ts';

/**
 * Call after storing the report, using the same server receipt timestamp as
 * reports.created_at. The current stored report participates in the count.
 * This function only reads D1: report snapshots and issue updates belong to
 * ingestion, and lifetime issue_installs membership is not a canary window.
 */
export async function evaluateRules(
  db: D1Database,
  report: ErrorReport,
  options: { issueId: number; now: number; windowMs?: number; distinctInstallThreshold?: number },
): Promise<RuleEvaluation> {
  const { issueId, now, windowMs = 15 * 60 * 1000, distinctInstallThreshold = 3 } = options;
  if (!Number.isSafeInteger(issueId) || issueId < 1) throw new RangeError('issueId must be a positive safe integer');
  if (!Number.isSafeInteger(now) || now < 0 || now > 253_402_300_799_999) throw new RangeError('now must be a valid server epoch millisecond timestamp');
  if (!Number.isSafeInteger(windowMs) || windowMs < 1) throw new RangeError('windowMs must be a positive safe integer');
  if (!Number.isSafeInteger(distinctInstallThreshold) || distinctInstallThreshold < 1) throw new RangeError('distinctInstallThreshold must be a positive safe integer');

  const result = classifyReport(report);
  if (result.structural_category === null) return result;

  const count = await db.prepare(`
    SELECT COUNT(DISTINCT ${countedInstall('install_id')}) AS distinct_installs
    FROM reports
    WHERE issue_id = ?1 AND created_at >= ?2 AND created_at <= ?3
  `).bind(issueId, Math.max(0, now - windowMs), now).first<{ distinct_installs: number }>();
  if ((count?.distinct_installs ?? 0) < distinctInstallThreshold) return result;

  return {
    ...result,
    category: 'UPSTREAM_BREAKING_CHANGE',
    fault_origin: 'upstream_site',
    suggested_action: UPSTREAM_BREAKING_CHANGE_ACTION,
    upstream_breaking_change: true,
  };
}
