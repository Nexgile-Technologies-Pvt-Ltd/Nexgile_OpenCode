/**
 * The usage jobs of the worker role (PLT-11):
 * - `usage.runner_seconds`, hourly: the closed hours of the last 6 (runner-seconds.ts);
 * - `usage.members`, daily: one `members` gauge per organisation;
 * - `usage.quota_check`, every 5 minutes: the monthly limits of every organisation that has one (warnings), and the
 *   stops whose 10 minutes are over (warnings.ts);
 * - `usage.reconcile`, daily: the rollups of the last 3 days (reconcile.ts);
 * - `usage.spend_purses`, every 5 minutes: purses of runners that are gone, or closed for ten minutes, are settled (CTL-1, budgets.ts);
 * - `usage.spend_minute`, every minute: who joined or left a group with a budget, and requests for more that wait or are over (CTL-2, spend-minute.ts);
 * - `usage.retention`, daily: usage events after 400 days, rollups after 25 months, notices after 13 months; the same for budgets in money.
 */
import type { JobRegistry } from '../../jobs/registry.ts'
import type { RunnerServices } from '../runners/index.ts'
import type { UsageServices } from './index.ts'
import { reconcileRollups, runUsageRetention } from './reconcile.ts'
import { recordRunnerSeconds } from './runner-seconds.ts'
import { recordMembers } from './sinks.ts'
import { evaluateLimits, orgsWithMonthlyLimits, runDueStops } from './warnings.ts'

export const USAGE_JOB_PERIODS = {
  'usage.runner_seconds': 3600,
  'usage.members': 86_400,
  'usage.quota_check': 300,
  'usage.spend_purses': 300,
  'usage.spend_minute': 60,
  'usage.reconcile': 86_400,
  'usage.retention': 86_400,
} as const

export function registerUsageJobs(registry: JobRegistry, usage: UsageServices, runners: Pick<RunnerServices, 'requestStop' | 'kick'>): void {
  const reg = (kind: keyof typeof USAGE_JOB_PERIODS, handler: Parameters<JobRegistry['register']>[1]['handler']) => {
    if (!registry.has(kind)) registry.register(kind, { samplePayload: {}, schedule: { everySeconds: USAGE_JOB_PERIODS[kind] }, maxAttempts: 3, handler })
  }
  reg('usage.runner_seconds', async (_p, ctx) => {
    const r = await recordRunnerSeconds({ db: ctx.db, recorder: usage.recorder, log: ctx.log, metrics: usage.metrics }, ctx.now())
    ctx.log.info('Runner time counted', { event: 'usage_runner_seconds', hours: r.hours, instances: r.instances, recorded: r.recorded })
  })
  reg('usage.members', async (_p, ctx) => {
    const n = await recordMembers({ db: ctx.db, recorder: usage.recorder }, ctx.now())
    ctx.log.info('Members counted', { event: 'usage_members', recorded: n })
  })
  reg('usage.quota_check', async (_p, ctx) => {
    const deps = { ...usage.warningDeps, db: ctx.db, now: () => ctx.now() }
    let notices = 0
    for (const orgId of await orgsWithMonthlyLimits(ctx.db)) {
      notices += (await ctx.db.withOrg(orgId, (tx) => evaluateLimits(deps, tx), { name: 'usage.quota_check' })).notices
    }
    const stopped = await runDueStops({ ...deps, runners })
    if (notices > 0 || stopped > 0) ctx.log.info('Quotas checked', { event: 'usage_quota_check', notices, stopped })
  })
  reg('usage.spend_purses', async (_p, ctx) => {
    const { settled, gaps } = await usage.budgets.settle()
    if (settled > 0) ctx.log.info('Purses of runners settled', { event: 'usage_spend_purses', settled, gaps })
  })
  reg('usage.spend_minute', async (_p, ctx) => {
    const r = await usage.spendMinute()
    if (r.moved + r.told + r.over > 0) ctx.log.info('Budgets of groups and requests looked after', { event: 'usage_spend_minute', groups_changed: r.moved, asked_again: r.told, over: r.over })
  })
  reg('usage.reconcile', async (_p, ctx) => {
    const drift = await reconcileRollups({ db: ctx.db, log: ctx.log, metrics: usage.metrics }, ctx.now())
    ctx.log.info('Usage rollups reconciled', { event: 'usage_reconcile', corrected: drift.length })
  })
  reg('usage.retention', async (_p, ctx) => {
    const r = await runUsageRetention(ctx.db, ctx.now())
    ctx.log.info('Usage retention done', { event: 'usage_retention', usage_events_deleted: r.events, usage_daily_deleted: r.daily, container_days_deleted: r.containers, quota_notices_deleted: r.notices, spend_deleted: r.spend })
  })
}
