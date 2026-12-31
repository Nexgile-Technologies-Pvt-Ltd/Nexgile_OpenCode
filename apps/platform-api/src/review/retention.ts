/**
 * `review.retention` (PRQ-1, daily): the reviews of a pull request and what they found go one year after its last review, and a workspace that no review
 * used for two weeks goes too.
 */
import type { JobRegistry } from '../jobs/registry.ts'
import { REVIEW_WORKSPACE_KEPT_DAYS } from '../modules/runners/review-workspace.ts'
import type { ReviewEnv } from './env.ts'

export const RETENTION_JOB = 'review.retention'
const KEPT_DAYS = 365
const DAY_MS = 86_400_000

export async function forgetOldReviews(env: Pick<ReviewEnv, 'db'>, now: number): Promise<number> {
  const before = new Date(now - KEPT_DAYS * DAY_MS)
  return env.db.system(
    'retention.sweep',
    async (tx) => {
      // findings go with their review
      const rows = await tx.named('review.forget_old')<{ n: number }>`
        with old as (
          select org_id, repository_id, pr_number from pull_request_reviews group by org_id, repository_id, pr_number having max(coalesce(finished_at, 'infinity')) < ${before} limit 5000
        ), gone as (
          delete from pull_request_reviews r using old o where r.org_id = o.org_id and r.repository_id = o.repository_id and r.pr_number = o.pr_number returning 1
        ) select count(*)::int as n from gone`
      return rows[0]?.n ?? 0
    },
    { name: 'review.forget_old' },
  )
}

export function registerRetentionJob(registry: JobRegistry, envOf: () => ReviewEnv | null): void {
  registry.register(RETENTION_JOB, {
    maxAttempts: 3,
    samplePayload: {},
    schedule: { everySeconds: 86_400 },
    async handler(_payload, ctx) {
      const env = envOf()
      if (!env) return
      const reviews = await forgetOldReviews(env, env.now())
      const workspaces = await env.runners.retireUnusedReviewWorkspaces(new Date(env.now() - REVIEW_WORKSPACE_KEPT_DAYS * DAY_MS))
      if (reviews + workspaces > 0) ctx.log.info('Old reviews were deleted', { event: 'review.retention', reviews, workspaces })
    },
  })
}
