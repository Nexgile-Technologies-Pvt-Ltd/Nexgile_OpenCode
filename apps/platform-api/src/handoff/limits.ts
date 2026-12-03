/**
 * The limits of cloud runs (HND-02 step 10), checked in the transaction that inserts the run, under the organisation's
 * hand-off lock (`lockOrgHandoff`: `pg_advisory_xact_lock(hashtext('handoff:' || org_id))`), so two requests cannot
 * both take the last slot or the last dollar:
 *
 * - per person (`HND_CLOUD_RUNS_PER_PERSON_PER_HOUR`, runs with `source = 'person'` in the last hour): 429
 *   `rate_limited` with `Retry-After`;
 * - active runs per organisation (`HND_CLOUD_RUNS_ACTIVE_PER_ORG`, every run not final, SAG-04's too): 402
 *   `quota_exceeded` with `details.limitKey: 'handoff.cloud_run.active_runs'`;
 * - per organisation and UTC day (`HND_CLOUD_RUN_ORG_DAILY_BUDGET_USD`): `runSpendToday` (what the runs that finished
 *   that day spent, plus the whole budget of every run not final yet, a reservation) plus the new run's budget must stay
 *   within it, else 402 `quota_exceeded` with `details.limitKey: 'handoff.cloud_run.daily_budget'`.
 *
 * The decisions are SAG-01's pure functions (`personRateDecision`, `dailyCostDecision`), unit-tested there.
 */
import type { OrgTx } from '@nexgile/db'
import { HOUR_MS, toCents4, utcDay } from '../specs/agent-jobs/limits.ts'

export { dailyCostDecision, personRateDecision, type CostDecision, type RateDecision } from '../specs/agent-jobs/limits.ts'

/** The limit labels of `handoff_budget_refusals_total{limit}`. */
export type HandoffLimit = 'person_rate' | 'active_runs' | 'daily_budget'

/** Serializes the run decisions of one organisation until the transaction ends. */
export async function lockOrgHandoff(tx: OrgTx): Promise<void> {
  await tx.named('handoff.org_lock')`select pg_advisory_xact_lock(hashtext(${`handoff:${tx.orgId}`}))`
}

/**
 * What the organisation's cloud runs count against the UTC day of `nowMs`, in US dollars: what the runs that finished
 * that day spent (nothing for one that never started), plus the budget of every run not final yet.
 */
export async function runSpendToday(tx: OrgTx, nowMs: number): Promise<number> {
  const { start, end } = utcDay(nowMs)
  const rows = await tx.named('handoff.spend_today')<{ finished: string | null; reserved: string | null }>`
    select
      (select coalesce(sum(coalesce(spent_usd, 0)), 0)::text from work_item_runs
        where org_id = ${tx.orgId} and finished_at >= ${start} and finished_at < ${end}) as finished,
      (select coalesce(sum(budget_usd), 0)::text from work_item_runs
        where org_id = ${tx.orgId} and status in ('queued', 'starting', 'running', 'needs_you')) as reserved`
  const row = rows[0]
  return (toCents4(Number(row?.finished ?? 0)) + toCents4(Number(row?.reserved ?? 0))) / 10_000
}

/** The creation times of the runs `userId` started (`source = 'person'`) in the hour before `nowMs`. */
export async function personRunsLastHour(tx: OrgTx, userId: string, nowMs: number): Promise<Date[]> {
  const rows = await tx.named('handoff.person_hour')<{ createdAt: Date }>`
    select created_at as "createdAt" from work_item_runs
    where org_id = ${tx.orgId} and requested_by = ${userId} and source = 'person' and created_at > ${new Date(nowMs - HOUR_MS)}`
  return rows.map((r) => r.createdAt)
}

/** The organisation's runs that are not final. */
export async function activeRuns(tx: OrgTx): Promise<number> {
  const rows = await tx.named('handoff.active_count')<{ n: number }>`
    select count(*)::int as n from work_item_runs where org_id = ${tx.orgId} and status in ('queued', 'starting', 'running', 'needs_you')`
  return rows[0]?.n ?? 0
}
