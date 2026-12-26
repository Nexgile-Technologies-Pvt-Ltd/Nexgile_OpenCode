/**
 * Warnings and stops of the monthly limits (PLT-11 step 9).
 *
 * After AI usage is recorded and every 5 minutes, each monthly limit with a value is compared with what is used:
 * - at 80% and at 100%, `quota.warning` (PLT-12) goes to the organisation's owners and admins, once per period, limit
 *   and threshold (a `quota_notices` row; two instances crossing at once send one). Use that passes several at once is
 *   told once, with the last of them;
 * - above 100%, no workspace starts or wakes (runner-quota.ts);
 * - at 100% plus `quota.grace_percent`, a final notice says when running workspaces stop, and 10 minutes later the
 *   check stops them with reason `quota` (PLT-07), unless use fell back under the grace meanwhile (a raised limit).
 *   `PLATFORM_QUOTA_STOPS=off` keeps the warnings and the start refusals but never stops a running workspace.
 * Nothing is ever deleted because of a quota. Each stop logs `quota_stop` with the organisation, limit and workspaces.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { Notifier } from '../../notifications/notify.ts'
import type { Logger } from '../../observability/logger.ts'
import type { RunnerServices } from '../runners/index.ts'
import type { WorkspaceRow } from '../runners/store.ts'
import { getWorkspace } from '../runners/store.ts'
import { isoDay, MONTHLY_LIMITS } from './limits.ts'
import type { UsageMetrics } from './metrics.ts'
import type { PlanState, QuotaService } from './quotas.ts'

export const STOP_DELAY_MS = 10 * 60_000

export interface WarningDeps {
  db: Db
  quotas: QuotaService
  notifier: Notifier
  log: Logger
  metrics?: UsageMetrics
  /** PLATFORM_QUOTA_STOPS. */
  stops: boolean
  now(): Date
}

export interface Evaluation {
  notices: number
  stopsScheduled: number
  stopsCancelled: number
}

/** Owners and admins of the transaction's organisation now. */
async function admins(tx: OrgTx): Promise<string[]> {
  const rows = await tx.named('usage.admins')<{ user_id: string }>`select user_id from memberships where org_id = ${tx.orgId} and role in ('owner', 'admin')`
  return rows.map((r) => r.user_id)
}

const percentOf = (used: number, limit: number): number => (limit === 0 ? (used > 0 ? 100_000 : 0) : Math.min(100_000, Math.floor((used * 100) / limit)))

/** Compares the organisation's monthly limits with its use, in its transaction (the AI sink's, or the check job's). */
export async function evaluateLimits(deps: WarningDeps, tx: OrgTx, plan?: PlanState): Promise<Evaluation> {
  const out: Evaluation = { notices: 0, stopsScheduled: 0, stopsCancelled: 0 }
  const p = plan ?? (await deps.quotas.planOf(tx))
  const now = deps.now()
  const periodStart = isoDay(p.period.start)
  const grace = p.limits['quota.grace_percent']
  for (const key of MONTHLY_LIMITS) {
    const limit = p.limits[key]
    if (limit === null) continue
    const used = await deps.quotas.used(tx, key, p)
    const percent = percentOf(used, limit)
    const notify = async (threshold: '80' | '100' | 'grace', stopsAt: Date | null) => {
      const recipients = await admins(tx)
      if (recipients.length === 0) return
      await deps.notifier.notify(tx, {
        type: 'quota.warning',
        orgId: tx.orgId,
        recipients,
        payload: { limitKey: key, threshold, percent, resetsAt: p.period.end.toISOString(), stopsAt: stopsAt ? stopsAt.toISOString() : null },
        // Each stop is announced, also a second one of the same month: the row below keeps two instances to one notice
        dedupeKey: `quota.warning:${key}:${periodStart}:${threshold}${stopsAt ? `:${stopsAt.toISOString()}` : ''}`,
      })
      out.notices += 1
    }
    const crossed: Array<'80' | '100'> = []
    for (const threshold of [80, 100] as const) {
      if (percent < threshold) continue
      const inserted = await tx.named('usage.quota_notice')`
        insert into quota_notices (org_id, period_start, limit_key, threshold, sent_at) values (${tx.orgId}, ${periodStart}::date, ${key}, ${threshold}, ${now})
        on conflict do nothing returning threshold`
      if (inserted.length > 0) crossed.push(String(threshold) as '80' | '100')
    }
    if (percent >= 100 + grace) {
      const stopAt = new Date(now.getTime() + STOP_DELAY_MS)
      const scheduled = await tx.named('usage.quota_grace')`
        update quota_notices set grace_notice_at = ${now}, stop_after = ${stopAt}
        where org_id = ${tx.orgId} and period_start = ${periodStart}::date and limit_key = ${key} and threshold = 100 and grace_notice_at is null
        returning threshold`
      if (scheduled.length > 0) {
        out.stopsScheduled += 1
        await notify('grace', stopAt)
        continue
      }
    } else {
      // Back under the grace (the limit was raised): a pending stop is called off, and a later crossing warns and stops
      // again, also after a stop that was carried out.
      const cancelled = await tx.named('usage.quota_cancel')<{ pending: boolean }>`
        update quota_notices n set grace_notice_at = null, stop_after = null from quota_notices was
        where n.org_id = ${tx.orgId} and n.period_start = ${periodStart}::date and n.limit_key = ${key} and n.threshold = 100 and n.grace_notice_at is not null
          and was.org_id = n.org_id and was.period_start = n.period_start and was.limit_key = n.limit_key and was.threshold = n.threshold
        returning was.stop_after is not null as pending`
      out.stopsCancelled += cancelled.filter((r) => r.pending).length
    }
    // Use that passes 80% and 100% at once (a limit that was lowered) is one thing to tell, not two
    const last = crossed.at(-1)
    if (last) await notify(last, null)
  }
  return out
}

/** Every organisation with a monthly limit (on its plan or in its overrides). */
export async function orgsWithMonthlyLimits(db: Db): Promise<string[]> {
  const rows = await db.system('usage.meter', (tx) =>
    tx.named('usage.orgs_monthly')<{ org_id: string }>`
      select op.org_id from org_plans op join plans p on p.id = op.plan_id join organizations o on o.id = op.org_id
      where o.deleted_at is null and (
        coalesce(op.overrides->'runner.seconds.monthly', p.limits->'runner.seconds.monthly', 'null'::jsonb) <> 'null'::jsonb
        or coalesce(op.overrides->'ai.cost_estimate_microusd.monthly', p.limits->'ai.cost_estimate_microusd.monthly', 'null'::jsonb) <> 'null'::jsonb)`,
  )
  return rows.map((r) => r.org_id)
}

/** The stops whose 10 minutes are over: still past the grace → stop every running workspace of the organisation. */
export async function runDueStops(deps: WarningDeps & { runners: Pick<RunnerServices, 'requestStop' | 'kick'> }): Promise<number> {
  const now = deps.now()
  const due = await deps.db.system('usage.meter', (tx) =>
    tx.named('usage.quota_stops_due')<{ org_id: string; limit_key: string; period_start: string }>`
      select org_id, limit_key, period_start::text as period_start from quota_notices where stop_after is not null and stop_after <= ${now}`,
  )
  let stopped = 0
  for (const d of due) {
    const kicks: string[] = []
    await deps.db.withOrg(
      d.org_id,
      async (tx) => {
        const plan = await deps.quotas.planOf(tx)
        const key = d.limit_key as (typeof MONTHLY_LIMITS)[number]
        const limit = plan.limits[key]
        const still = limit !== null && percentOf(await deps.quotas.used(tx, key, plan), limit) >= 100 + plan.limits['quota.grace_percent']
        if (!still || isoDay(plan.period.start) !== d.period_start) {
          await tx.named('usage.quota_stop_off')`
            update quota_notices set stop_after = null where org_id = ${tx.orgId} and limit_key = ${d.limit_key} and period_start = ${d.period_start}::date and threshold = 100`
          return
        }
        if (!deps.stops) {
          deps.log.warn('A workspace stop for a quota is due, and PLATFORM_QUOTA_STOPS is off: nothing stopped', { event: 'quota_stop_skipped', org_id: tx.orgId, limit_name: key })
          return
        }
        const running = await tx.named('usage.quota_running')<{ id: string }>`
          select id from workspaces where org_id = ${tx.orgId} and desired_state = 'running' and state not in ('deleting', 'deleted')`
        for (const r of running) {
          const ws = (await getWorkspace(tx, r.id)) as WorkspaceRow | null
          if (ws && (await deps.runners.requestStop(tx, ws, 'quota'))) kicks.push(ws.id)
        }
        await tx.named('usage.quota_stop_done')`
          update quota_notices set stop_after = null where org_id = ${tx.orgId} and limit_key = ${d.limit_key} and period_start = ${d.period_start}::date and threshold = 100`
        deps.log.warn('Workspaces stopped: the organisation passed a monthly limit and its grace', { event: 'quota_stop', org_id: tx.orgId, limit_name: key, workspace_ids: kicks })
      },
      { name: 'usage.quota_stop' },
    )
    for (const id of kicks) await deps.runners.kick(d.org_id, id)
    stopped += kicks.length
    if (kicks.length > 0) deps.metrics?.quotaStops.inc(undefined, kicks.length)
  }
  return stopped
}
