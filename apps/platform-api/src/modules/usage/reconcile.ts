/**
 * `usage.reconcile` and retention (PLT-11 steps 6 and 12).
 *
 * Reconcile, daily: recomputes the `usage_daily` rows of the last 3 days from `usage_events` (each event names the
 * keys it was rolled into, `rollup_keys`), corrects every difference, counts it in `usage_rollup_drift_total{meter}`
 * and logs it at `warn` with the organisation and meter. Retention, daily: `usage_events` after 400 days,
 * `usage_daily` and `workspace_container_days` after 25 months, `quota_notices` after 13 months, in batches of 5000.
 */
import type { Db } from '@nexgile/db'
import type { Logger } from '../../observability/logger.ts'
import { PURSE_KEPT_DAYS } from './budgets.ts'
import { ENTRY_DAYS } from './spend.ts'
import type { UsageMetrics } from './metrics.ts'

export const RECONCILE_DAYS = 3
const DAY = 86_400_000
const BATCH = 5000

export interface Drift {
  orgId: string
  day: string
  meter: string
  dimensionKey: string
  stored: number
  computed: number
}

/** Corrects the rollups of the last `days` days (UTC, today included); returns what differed. */
export async function reconcileRollups(deps: { db: Db; log: Logger; metrics?: UsageMetrics }, now: Date, days = RECONCILE_DAYS): Promise<Drift[]> {
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - (days - 1) * DAY).toISOString().slice(0, 10)
  const drift = await deps.db.system('usage.meter', async (tx) => {
    const rows = await tx.named('usage.reconcile_diff')<{ org_id: string; day: string; meter: string; dimension_key: string; stored: string | null; computed: string | null }>`
      with computed as (
        select e.org_id, (e.occurred_at at time zone 'UTC')::date as day, e.meter, k.key as dimension_key, sum(e.quantity) as quantity
        from usage_events e cross join lateral unnest(e.rollup_keys) as k(key)
        where e.occurred_at >= ${from}::date and e.quantity > 0
        group by 1, 2, 3, 4
      )
      select coalesce(c.org_id, d.org_id) as org_id, coalesce(c.day, d.day)::text as day, coalesce(c.meter, d.meter) as meter,
        coalesce(c.dimension_key, d.dimension_key) as dimension_key, d.quantity::text as stored, c.quantity::text as computed
      from computed c full join (
        select org_id, day, meter, dimension_key, sum(quantity) as quantity from usage_daily where day >= ${from}::date group by 1, 2, 3, 4
      ) d
        on d.org_id = c.org_id and d.day = c.day and d.meter = c.meter and d.dimension_key = c.dimension_key
      where coalesce(d.quantity, -1) is distinct from coalesce(c.quantity, -1)`
    const out: Drift[] = []
    for (const r of rows) {
      const computed = Number(r.computed ?? 0)
      // Every slot of the key goes; the computed value is written to slot 0.
      await tx.named('usage.reconcile_delete')`delete from usage_daily where org_id = ${r.org_id} and day = ${r.day}::date and meter = ${r.meter} and dimension_key = ${r.dimension_key}`
      if (r.computed !== null) {
        await tx.named('usage.reconcile_fix')`
          insert into usage_daily (org_id, day, meter, dimension_key, slot, quantity, updated_at) values (${r.org_id}, ${r.day}::date, ${r.meter}, ${r.dimension_key}, 0, ${computed}, now())`
      }
      out.push({ orgId: r.org_id, day: r.day, meter: r.meter, dimensionKey: r.dimension_key, stored: Number(r.stored ?? 0), computed })
    }
    return out
  })
  for (const d of drift) {
    deps.metrics?.drift.inc({ meter: d.meter })
    deps.log.warn('Usage rollup corrected', { event: 'usage_rollup_drift', org_id: d.orgId, meter: d.meter, day: d.day, stored: d.stored, computed: d.computed })
  }
  return drift
}

export interface UsageRetention {
  events: number
  daily: number
  /** Of Docker in workspaces (MCH-5). */
  containers: number
  notices: number
  /** Of budgets in money (CTL-1): entries, sums, purses and notices. */
  spend: number
}

export async function runUsageRetention(db: Db, now: Date): Promise<UsageRetention> {
  const before = (ms: number) => new Date(now.getTime() - ms)
  const out: UsageRetention = { events: 0, daily: 0, containers: 0, notices: 0, spend: 0 }
  const loop = async (fn: () => Promise<number>): Promise<number> => {
    let total = 0
    for (;;) {
      const n = await fn()
      total += n
      if (n < BATCH) return total
    }
  }
  out.events = await loop(async () =>
    (await db.system('retention.sweep', (tx) => tx.named('usage.retention_events')`
      delete from usage_events where id in (select id from usage_events where occurred_at < ${before(400 * DAY)} limit ${BATCH}) returning 1`)).length,
  )
  const monthsAgo = (m: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - m, now.getUTCDate())).toISOString().slice(0, 10)
  out.daily = await loop(async () =>
    (await db.system('retention.sweep', (tx) => tx.named('usage.retention_daily')`
      delete from usage_daily where ctid in (select ctid from usage_daily where day < ${monthsAgo(25)}::date limit ${BATCH}) returning 1`)).length,
  )
  out.containers = await loop(async () =>
    (await db.system('retention.sweep', (tx) => tx.named('usage.retention_containers')`
      delete from workspace_container_days where ctid in (select ctid from workspace_container_days where day < ${monthsAgo(25)}::date limit ${BATCH}) returning 1`)).length,
  )
  // CTL-1: the entries as long as the events they come from, the sums as long as the rollups, settled purses for a month
  out.spend = await loop(async () =>
    (await db.system('retention.sweep', (tx) => tx.named('spend.retention_entries')`
      delete from spend_entries where ctid in (select ctid from spend_entries where at < ${before(ENTRY_DAYS * DAY)} limit ${BATCH}) returning 1`)).length,
  )
  out.spend += await loop(async () =>
    (await db.system('retention.sweep', (tx) => tx.named('spend.retention_places')`
      delete from spend_places where ctid in (select ctid from spend_places where at < ${before(ENTRY_DAYS * DAY)} limit ${BATCH}) returning 1`)).length,
  )
  out.spend += await loop(async () =>
    (await db.system('retention.sweep', (tx) => tx.named('spend.retention_buckets')`
      delete from spend_buckets where ctid in (select ctid from spend_buckets where at < ${new Date(monthsAgo(25))} limit ${BATCH}) returning 1`)).length,
  )
  out.spend += await loop(async () =>
    (await db.system('retention.sweep', (tx) => tx.named('spend.retention_purses')`
      delete from spend_purses where ctid in (select ctid from spend_purses where settled_at < ${before(PURSE_KEPT_DAYS * DAY)} limit ${BATCH}) returning 1`)).length,
  )
  out.spend += await loop(async () =>
    (await db.system('retention.sweep', (tx) => tx.named('spend.retention_notices')`
      delete from spend_notices where ctid in (select ctid from spend_notices where sent_at < ${new Date(monthsAgo(13))} limit ${BATCH}) returning 1`)).length,
  )
  // CTL-2: the same for the budgets of groups; requests as long as the notices; the name of a group that is gone as long as something of its use is there
  out.spend += await loop(async () =>
    (await db.system('retention.sweep', (tx) => tx.named('spend.retention_group_notices')`
      delete from spend_group_notices where ctid in (select ctid from spend_group_notices where sent_at < ${new Date(monthsAgo(13))} limit ${BATCH}) returning 1`)).length,
  )
  out.spend += await loop(async () =>
    (await db.system('retention.sweep', (tx) => tx.named('spend.retention_requests')`
      delete from spend_requests where ctid in (select ctid from spend_requests where until_at < ${new Date(monthsAgo(13))} limit ${BATCH}) returning 1`)).length,
  )
  out.spend += await loop(async () =>
    (await db.system('retention.sweep', (tx) => tx.named('spend.retention_group_names')`
      delete from spend_groups where ctid in (select n.ctid from spend_groups n
        where not exists (select 1 from org_groups g where g.org_id = n.org_id and g.id = n.id) and not exists (select 1 from org_directory_groups d where d.org_id = n.org_id and d.id = n.id)
          and not exists (select 1 from spend_buckets b where b.org_id = n.org_id and b.subject = 'group:' || n.id::text) limit ${BATCH}) returning 1`)).length,
  )
  out.notices = await loop(async () =>
    (await db.system('retention.sweep', (tx) => tx.named('usage.retention_notices')`
      delete from quota_notices where ctid in (select ctid from quota_notices where sent_at < ${new Date(monthsAgo(13))} limit ${BATCH}) returning 1`)).length,
  )
  return out
}
