/**
 * `review.retention` (PRQ-1, daily): the reviews of a pull request and what they found go one year after its last review, and a workspace that no review
 * used for two weeks goes too. The rules of a branch go 90 days after a review read them last (PRQ-2), and which workspace the reviews of a repository had goes
 * with the last of its cost. The record of an approval by a rule goes after a year, and what a rule did not approve after 90 days (PRQ-9).
 */
import type { JobRegistry } from '../jobs/registry.ts'
import { READING_WORKSPACE_KEPT_DAYS } from '../modules/runners/reading-workspace.ts'
import type { ReviewEnv } from './env.ts'

export const RETENTION_JOB = 'review.retention'
const KEPT_DAYS = 365
const RULES_KEPT_DAYS = 90
const NOT_APPROVED_KEPT_DAYS = 90
/** The numbers of a month are those of Usage and plan, which has them for 400 days at most. */
const COST_KEPT_DAYS = 400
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

/** PRQ-2: copies of files that nobody reads any more, and the workspaces whose cost no page shows. */
export async function forgetOldRules(env: Pick<ReviewEnv, 'db'>, now: number): Promise<number> {
  return env.db.system(
    'retention.sweep',
    async (tx) => {
      const [rules] = await tx.named('review.forget_rules')<{ n: number }>`
        with gone as (delete from review_rules where read_at < ${new Date(now - RULES_KEPT_DAYS * DAY_MS)} returning 1) select count(*)::int as n from gone`
      const until = new Date(now - COST_KEPT_DAYS * DAY_MS)
      const [workspaces] = await tx.named('review.forget_workspaces')<{ n: number }>`
        with gone as (
          delete from review_workspaces r where r.created_at < ${until} and not exists (select 1 from workspaces w where w.org_id = r.org_id and w.id = r.workspace_id and w.state <> 'deleted')
            and not exists (select 1 from usage_daily d where d.org_id = r.org_id and d.meter = 'ai.cost_estimate_microusd' and d.dimension_key = 'workspaceId=' || r.workspace_id and d.day >= ${until.toISOString().slice(0, 10)}::date)
          returning 1) select count(*)::int as n from gone`
      return (rules?.n ?? 0) + (workspaces?.n ?? 0)
    },
    { name: 'review.forget_rules' },
  )
}

/** PRQ-9: what no rule approved goes after 90 days, the record of an approval after a year. One that stands at a code host still is kept. */
export async function forgetOldApprovals(env: Pick<ReviewEnv, 'db'>, now: number): Promise<number> {
  return env.db.system(
    'retention.sweep',
    async (tx) => {
      const [row] = await tx.named('review.forget_approvals')<{ n: number }>`
        with old as (
          select org_id, id from review_approvals where created_at < ${new Date(now - KEPT_DAYS * DAY_MS)} and state not in ('approving', 'taking')
          union select org_id, id from review_approvals where created_at < ${new Date(now - NOT_APPROVED_KEPT_DAYS * DAY_MS)} and state in ('no', 'waits') limit 5000
        ), gone as (delete from review_approvals a using old o where a.org_id = o.org_id and a.id = o.id returning 1) select count(*)::int as n from gone`
      return row?.n ?? 0
    },
    { name: 'review.forget_approvals' },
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
      const copies = await forgetOldRules(env, env.now())
      const approvals = await forgetOldApprovals(env, env.now())
      const workspaces = await env.runners.retireUnusedReviewWorkspaces(new Date(env.now() - READING_WORKSPACE_KEPT_DAYS * DAY_MS))
      if (reviews + copies + approvals + workspaces > 0) ctx.log.info('Old reviews were deleted', { event: 'review.retention', reviews, copies, approvals, workspaces })
    },
  })
}
