/**
 * Usage metering, plans and quotas (PLT-11, docs/cloud/usage-and-quotas.md): what `createDeps` builds and hands to
 * the modules that measure or enforce.
 *
 * - `recorder.record(tx, input)`: one measured fact (record.ts);
 * - `quotas.check` / `quotas.enforce`: the plan's limits (quotas.ts); `runnerQuota` for PLT-07's create and start,
 *   `quotas.storagePolicy` for PLT-17's uploads, `seatsHook` for PLT-04's members;
 * - `aiUse.record(tx, use)`: use of a model, the meters and the money (ai-use.ts); `budgets`: budgets in money (CTL-1, budgets.ts);
 * - `runnerEventSink`: PLT-15's `usage.ai_tokens` events; `storageSink`: PLT-17's daily `storage.usage`.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { PlatformConfig } from '../../config.ts'
import type { RateLimitStore } from '../../http/middleware/rate-limit.ts'
import type { Notifier } from '../../notifications/notify.ts'
import type { Logger } from '../../observability/logger.ts'
import type { MetricsRegistry } from '../../observability/metrics.ts'
import { seatsUsed, type SeatsHook } from '../orgs/hooks.ts'
import type { RunnerEventSink } from '../runners/event-sinks.ts'
import type { RunnerQuota } from '../runners/quota.ts'
import { OBJECT_CLASSES, type ObjectClassRegistry } from '../storage/classes.ts'
import type { StorageUsageSink } from '../storage/lifecycle.ts'
import { createAiUseRecorder, type AiUseRecorder } from './ai-use.ts'
import { createBudgetService, type BudgetService } from './budgets.ts'
import type { DeploymentDefaults } from './limits.ts'
import { createUsageMetrics, type UsageMetrics } from './metrics.ts'
import { createQuotaService, type QuotaService } from './quotas.ts'
import { createUsageRecorder, type UsageRecorder } from './record.ts'
import { planRunnerQuota } from './runner-quota.ts'
import { ownUseRunnerEventSink, storageUsageSink, usageRunnerEventSink } from './sinks.ts'
import { runSpendMinute } from './spend-minute.ts'
import { evaluateLimits, type WarningDeps } from './warnings.ts'

export interface UsageServices {
  recorder: UsageRecorder
  aiUse: AiUseRecorder
  budgets: BudgetService
  /** What the budgets of groups and the requests for more need once a minute (spend-minute.ts). */
  spendMinute: () => ReturnType<typeof runSpendMinute>
  quotas: QuotaService
  metrics: UsageMetrics
  runnerQuota: RunnerQuota
  runnerEventSink: RunnerEventSink
  storageSink: StorageUsageSink
  seatsHook: SeatsHook
  /** What the warnings and stops need (warnings.ts). */
  warningDeps: WarningDeps
}

export interface UsageServicesOptions {
  config: PlatformConfig
  db: Db
  auditSink: AuditSink
  rateLimitStore: RateLimitStore
  registry: MetricsRegistry
  logger: Logger
  notifier: Notifier
  now: () => number
  /** Whether an organisation has budgets in money (`cloud.person_budgets`). Left out: none has. */
  budgetsOn?: (orgId: string) => boolean
  classes?: ObjectClassRegistry
}

/** What the deployment's settings give the `default` plan (PLATFORM_DEFAULT_*). */
export function deploymentDefaults(config: PlatformConfig): DeploymentDefaults {
  return {
    membersMax: config.orgs.defaultMaxMembers,
    workspacesMax: config.runners.maxWorkspaces,
    runningMax: config.runners.maxRunning,
    storageBytesMax: config.storage.defaultBytesMax,
  }
}

export function createUsageServices(o: UsageServicesOptions): UsageServices {
  const now = () => new Date(o.now())
  const metrics = createUsageMetrics(o.registry)
  const classes = o.classes ?? OBJECT_CLASSES
  const recorder = createUsageRecorder({ log: o.logger, metrics })
  const quotas = createQuotaService({
    defaults: deploymentDefaults(o.config),
    classes,
    auditSink: o.auditSink,
    rateLimitStore: o.rateLimitStore,
    log: o.logger,
    metrics,
    now,
  })
  const budgets = createBudgetService({ db: o.db, on: o.budgetsOn ?? (() => false), notifier: o.notifier, auditSink: o.auditSink, log: o.logger, metrics, now })
  const aiUse = createAiUseRecorder({ recorder, budgets, now })
  // After AI usage on a platform connection, the AI spending limit is compared at once (byok is never limited).
  const usedModels = usageRunnerEventSink(
    recorder,
    async (tx: OrgTx, kind) => {
      if (kind === 'platform') await evaluateLimits(warningDeps, tx)
    },
    aiUse,
  )
  const endedTurns = ownUseRunnerEventSink(budgets)
  const warningDeps: WarningDeps = { db: o.db, quotas, notifier: o.notifier, log: o.logger, metrics, stops: o.config.usage.quotaStops, now }
  return {
    recorder,
    aiUse,
    budgets,
    spendMinute: () => runSpendMinute({ db: o.db, on: o.budgetsOn ?? (() => false), notifier: o.notifier, now }),
    quotas,
    metrics,
    runnerQuota: planRunnerQuota(quotas),
    runnerEventSink: async (event, ctx) => {
      await usedModels(event, ctx)
      await endedTurns(event, ctx)
    },
    storageSink: storageUsageSink({ db: o.db, recorder, classes, now }),
    // PLT-04 counts members plus open invitations, without the one being accepted or replaced (its SeatCheck), and
    // answers a refusal with its own 402 (`details.limit: 'members'`, which the invite page reads); the metric, the
    // `quota_refused` line and the hourly `quota.exceeded` row are recorded here like every other limit's.
    seatsHook: async (check) => {
      const plan = await quotas.planOf(check.tx, { lock: true })
      const limit = plan.limits['members.max']
      if (limit === null) return null
      const used = await seatsUsed(check)
      if (used < limit) return null
      await quotas.refusal(check.tx, 'members.max', { allowed: false, limit, used, remaining: 0, resetsAt: null })
      return { max: limit }
    },
    warningDeps,
  }
}
