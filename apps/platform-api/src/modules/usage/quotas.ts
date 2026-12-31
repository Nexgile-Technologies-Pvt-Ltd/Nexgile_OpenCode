/**
 * `quotas.check(tx, orgId, limitKey, { adding })` (PLT-11 step 8): whether `adding` more fit the organisation's plan.
 *
 * It locks the organisation's `org_plans` row (creating it on the `default` plan when missing) for the rest of the
 * transaction, so two requests cannot both take the last unit, and counts what is used in the same transaction:
 *
 * | Limit | Used |
 * |---|---|
 * | `members.max` | members plus open invitations (PLT-04's `seatsUsed`) |
 * | `guests.max` | guests plus addresses with an open invitation (SGN-2, `specs/guests/routes.ts`) |
 * | `workspaces.max` | workspaces not deleted |
 * | `runners.running.max` | workspaces running or about to |
 * | `runner.resource_classes` | (an allowed list: `adding` is the class asked for) |
 * | `runner.seconds.monthly` | recorded seconds of the period, plus the open part of running instances not recorded yet |
 * | `ai.cost_estimate_microusd.monthly` | the period's cost of `connectionKind = platform` |
 * | `specs.agent_jobs.daily` | today's jobs (SAG-01 records them) |
 * | `storage.bytes.max` | PLT-17's counted bytes |
 * | `api_tokens.service.max` | a counter PLT-14 registers (`registerQuotaCounter`) |
 * | `code_index.repositories.max` | repositories that have an index on the platform (WIS-1, `code-index/hosted/routes.ts`) |
 *
 * A refusal is 402 `quota_exceeded` with `details: { limitKey, limit, used, resetsAt }`, counted in
 * `quota_refusals_total{limit}` and audited `quota.exceeded` at most once an hour per organisation and limit.
 */
import type { OrgTx } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { Logger } from '../../observability/logger.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitStore } from '../../http/middleware/rate-limit.ts'
import { seatsUsed } from '../orgs/hooks.ts'
import { countRunning, countWorkspaces } from '../runners/store.ts'
import type { ObjectClassRegistry } from '../storage/classes.ts'
import { countedBytes, usedForCheck, type StorageQuotaPolicy } from '../storage/quota.ts'
import {
  dailyPeriod,
  effectiveLimits,
  isoDay,
  monthlyPeriod,
  PERIOD_LIMITS,
  planHasSize,
  RESOURCE_CLASSES,
  type DeploymentDefaults,
  type LimitKey,
  type Limits,
  type Period,
  type PeriodLimitKey,
  type PlanFeatures,
} from './limits.ts'
import type { UsageMetrics } from './metrics.ts'
import { HOUR_MS, hourStartOf, runnerSecondsKey, secondsBetween } from './runner-seconds.ts'

export interface PlanState {
  planId: string
  planName: string
  features: PlanFeatures
  limits: Limits
  anchorDay: number
  /** The monthly period that contains now. */
  period: Period
}

export interface QuotaResult {
  allowed: boolean
  /** Null: no limit. A list for `runner.resource_classes`. */
  limit: number | readonly string[] | null
  used: number
  /** Null when there is no limit. */
  remaining: number | null
  /** When a period limit resets (ISO), null for the others. */
  resetsAt: string | null
}

/** Counts what an organisation uses of a limit, inside its transaction. */
export type QuotaCounter = (tx: OrgTx, ctx: { plan: PlanState; now: Date; except?: string }) => Promise<number>

const extraCounters = new Map<LimitKey, QuotaCounter>()

/** Later issues count their own limits (PLT-14: active service tokens). Returns a function that removes it (tests). */
export function registerQuotaCounter(key: LimitKey, counter: QuotaCounter): () => void {
  extraCounters.set(key, counter)
  return () => {
    if (extraCounters.get(key) === counter) extraCounters.delete(key)
  }
}

export interface CheckOptions {
  /** How much more (1 by default; bytes for storage). */
  adding?: number
  /** `runner.resource_classes`: the class asked for. */
  resourceClass?: string
  /** `runners.running.max`: a workspace that does not count (the one being started). */
  except?: string
}

export interface QuotaService {
  /** The organisation's plan and effective limits; `lock` holds its `org_plans` row until the transaction ends. */
  planOf(tx: OrgTx, opts?: { lock?: boolean }): Promise<PlanState>
  check(tx: OrgTx, key: LimitKey, opts?: CheckOptions): Promise<QuotaResult>
  /** What the organisation uses of a limit now (period limits: of the current period). */
  used(tx: OrgTx, key: LimitKey, plan: PlanState, opts?: { except?: string }): Promise<number>
  /** 402 for a refused check (metric, and the throttled audit row). */
  refusal(tx: OrgTx, key: LimitKey, result: QuotaResult, request?: { requestId?: string | null }): Promise<ApiError>
  /** `check`, then the refusal thrown when it is not allowed. */
  enforce(tx: OrgTx, key: LimitKey, opts?: CheckOptions): Promise<QuotaResult>
  /** PLT-17's policy with the plan's `storage.bytes.max`. */
  storagePolicy(classes: ObjectClassRegistry): StorageQuotaPolicy
}

interface PlanRow {
  plan_id: string
  name: string
  limits: unknown
  features: PlanFeatures | null
  overrides: unknown
  period_anchor_day: number
}

export interface QuotaServiceDeps {
  defaults: DeploymentDefaults
  classes: ObjectClassRegistry
  auditSink: AuditSink
  /** For the once-an-hour `quota.exceeded` audit row (shared across instances with the postgres store). */
  rateLimitStore: RateLimitStore
  metrics?: UsageMetrics
  /** `quota_refused` lines (organisation, limit, used). */
  log?: Logger
  now(): Date
}

export function createQuotaService(deps: QuotaServiceDeps): QuotaService {
  async function planOf(tx: OrgTx, opts: { lock?: boolean } = {}): Promise<PlanState> {
    if (opts.lock) {
      await tx.named('usage.org_plan_default')`
        insert into org_plans (org_id, plan_id, assigned_by) values (${tx.orgId}, 'default', 'system') on conflict (org_id) do nothing`
    }
    const rows = opts.lock
      ? await tx.named('usage.org_plan_lock')<PlanRow>`
          select op.plan_id, p.name, p.limits, p.features, op.overrides, op.period_anchor_day
          from org_plans op join plans p on p.id = op.plan_id where op.org_id = ${tx.orgId} for update of op`
      : await tx.named('usage.org_plan')<PlanRow>`
          select op.plan_id, p.name, p.limits, p.features, op.overrides, op.period_anchor_day
          from org_plans op join plans p on p.id = op.plan_id where op.org_id = ${tx.orgId}`
    let row = rows[0]
    if (!row) {
      const [p] = await tx.named('usage.default_plan')<{ name: string; limits: unknown; features: PlanFeatures | null }>`select name, limits, features from plans where id = 'default'`
      row = { plan_id: 'default', name: p?.name ?? 'Default', limits: p?.limits ?? {}, features: p?.features ?? {}, overrides: {}, period_anchor_day: 1 }
    }
    const now = deps.now()
    return {
      planId: row.plan_id,
      planName: row.name,
      features: row.features ?? {},
      limits: effectiveLimits(row.plan_id, row.limits, row.overrides, deps.defaults),
      anchorDay: row.period_anchor_day,
      period: monthlyPeriod(now, row.period_anchor_day),
    }
  }

  /** Recorded use of a period limit from the rollups. */
  async function periodUsed(tx: OrgTx, key: PeriodLimitKey, plan: PlanState, now: Date): Promise<number> {
    const spec = PERIOD_LIMITS[key]
    const p = spec.period === 'day' ? dailyPeriod(now) : plan.period
    const [r] = await tx.named('usage.period_used')<{ n: string }>`
      select coalesce(sum(quantity), 0)::text as n from usage_daily
      where org_id = ${tx.orgId} and meter = ${spec.meter} and dimension_key = ${spec.dimension}
        and day >= ${isoDay(p.start)}::date and day < ${isoDay(p.end)}::date`
    return Number(r?.n ?? 0)
  }

  /**
   * Runner seconds not recorded yet: the current hour of every instance, and the previous hour of the ones whose
   * hour the job has not recorded (it runs at minute 5).
   */
  async function openRunnerSeconds(tx: OrgTx, plan: PlanState, now: Date): Promise<number> {
    const current = hourStartOf(now)
    const previous = new Date(current.getTime() - HOUR_MS)
    const from = previous < plan.period.start ? plan.period.start : previous
    const rows = await tx.named('usage.open_instances')<{ id: string; started_at: Date | null; stopped_at: Date | null; last_heartbeat_at: Date | null }>`
      select id, started_at, stopped_at, last_heartbeat_at from runner_instances
      where org_id = ${tx.orgId} and started_at is not null and started_at < ${now} and (stopped_at is null or stopped_at > ${from})`
    if (rows.length === 0) return 0
    const recorded = new Set(
      (
        await tx.named('usage.open_recorded')<{ idempotency_key: string }>`
          select idempotency_key from usage_events
          where org_id = ${tx.orgId} and meter = 'runner.seconds' and occurred_at = ${previous}`
      ).map((r) => r.idempotency_key),
    )
    let open = 0
    for (const r of rows) {
      const times = { startedAt: r.started_at, stoppedAt: r.stopped_at, lastHeartbeatAt: r.last_heartbeat_at }
      open += secondsBetween(times, current < plan.period.start ? plan.period.start : current, now, now)
      if (previous >= plan.period.start && !recorded.has(runnerSecondsKey(r.id, previous))) open += secondsBetween(times, previous, current, now)
    }
    return open
  }

  async function used(tx: OrgTx, key: LimitKey, plan: PlanState, opts: { except?: string } = {}): Promise<number> {
    const now = deps.now()
    switch (key) {
      case 'members.max':
        return seatsUsed({ tx, orgId: tx.orgId, now })
      case 'workspaces.max':
        return countWorkspaces(tx)
      case 'runners.running.max':
        return countRunning(tx, opts.except ?? null)
      case 'runner.seconds.monthly':
        return (await periodUsed(tx, key, plan, now)) + (await openRunnerSeconds(tx, plan, now))
      case 'ai.cost_estimate_microusd.monthly':
      case 'specs.agent_jobs.daily':
        return periodUsed(tx, key, plan, now)
      case 'storage.bytes.max':
        return countedBytes(tx, tx.orgId, deps.classes)
      case 'runner.resource_classes':
      case 'quota.grace_percent':
        return 0
      default: {
        const counter = extraCounters.get(key)
        return counter ? counter(tx, { plan, now, ...(opts.except ? { except: opts.except } : {}) }) : 0
      }
    }
  }

  function resetsAt(key: LimitKey, plan: PlanState): string | null {
    if (!(key in PERIOD_LIMITS)) return null
    return (PERIOD_LIMITS[key as PeriodLimitKey].period === 'day' ? dailyPeriod(deps.now()) : plan.period).end.toISOString()
  }

  async function check(tx: OrgTx, key: LimitKey, opts: CheckOptions = {}): Promise<QuotaResult> {
    const plan = await planOf(tx, { lock: true })
    if (key === 'runner.resource_classes') {
      const allowedList = plan.limits['runner.resource_classes']
      return { allowed: planHasSize(allowedList, opts.resourceClass ?? ''), limit: allowedList ?? null, used: 0, remaining: null, resetsAt: null }
    }
    const limit = plan.limits[key] as number | null
    const adding = opts.adding ?? 1
    const u = key === 'storage.bytes.max' ? await usedForCheck(tx, tx.orgId, adding, limit, deps.classes) : await used(tx, key, plan, opts.except ? { except: opts.except } : {})
    if (limit === null) return { allowed: true, limit: null, used: u, remaining: null, resetsAt: resetsAt(key, plan) }
    return { allowed: u + adding <= limit, limit, used: u, remaining: Math.max(0, limit - u), resetsAt: resetsAt(key, plan) }
  }

  async function refusal(tx: OrgTx, key: LimitKey, result: QuotaResult, request: { requestId?: string | null } = {}): Promise<ApiError> {
    deps.metrics?.quotaRefusals.inc({ limit: key })
    deps.log?.info('Quota refused', { event: 'quota_refused', org_id: tx.orgId, limit_name: key, used: result.used, limit: typeof result.limit === 'number' ? result.limit : null })
    // One key per organisation, limit and clock hour (the stores' windows slide, which would stretch "once an hour").
    const hour = Math.floor(deps.now().getTime() / 3_600_000)
    const first = await deps.rateLimitStore.hit(`quota.exceeded|${tx.orgId}|${key}|${hour}`, 1, 3600).catch(() => ({ allowed: false }))
    if (first.allowed) {
      await deps.auditSink.record(
        {
          action: 'quota.exceeded',
          orgId: tx.orgId,
          actor: { type: 'system', id: null },
          target: { type: 'organization', id: tx.orgId },
          outcome: 'denied',
          details: { limit_name: key, limit: typeof result.limit === 'number' ? result.limit : null, used: result.used },
          requestId: request.requestId ?? null,
        },
        // Not in `tx`: the refusal fails the caller's request, and its transaction rolls back with the row in it.
      )
    }
    return quotaError(key, result)
  }

  return {
    planOf,
    check,
    used,
    refusal,
    async enforce(tx, key, opts) {
      const r = await check(tx, key, opts)
      if (!r.allowed) throw await refusal(tx, key, r)
      return r
    },
    storagePolicy(classes) {
      return {
        async check(tx, orgId, addingBytes) {
          if (orgId !== tx.orgId) throw new TypeError('storage quota: the transaction is of another organisation')
          const r = await check(tx, 'storage.bytes.max', { adding: addingBytes })
          if (!r.allowed) await refusal(tx, 'storage.bytes.max', r)
          return { allowed: r.allowed, limit: typeof r.limit === 'number' ? r.limit : null, used: r.used }
        },
        async limit(tx) {
          void classes
          return (await planOf(tx)).limits['storage.bytes.max']
        },
      }
    },
  }
}

/** The 402 of a refused limit. */
export function quotaError(key: LimitKey, r: QuotaResult): ApiError {
  const message =
    key === 'runner.resource_classes'
      ? "The organisation's plan does not include this resource class."
      : `The organisation reached its plan's limit (${key}).${r.resetsAt ? ' It resets at the start of the next period.' : ''}`
  return new ApiError('quota_exceeded', message, { details: { limitKey: key, limit: r.limit, used: r.used, resetsAt: r.resetsAt } })
}

export { RESOURCE_CLASSES }
