/**
 * The limits of cloud runs (HND-02 step 10), checked in the transaction that inserts the run, under the organisation's
 * hand-off lock (`lockOrgHandoff`: `pg_advisory_xact_lock(hashtext('handoff:' || org_id))`), so two requests cannot
 * both take the last slot or the last dollar:
 *
 * - per person (`HND_CLOUD_RUNS_PER_PERSON_PER_HOUR`, what they asked for in the last hour with `source = 'person'`; stories
 *   handed over at once are one request): 429 `rate_limited` with `Retry-After`;
 * - active runs per organisation (`HND_CLOUD_RUNS_ACTIVE_PER_ORG`, SAG-04's too): the runs that start or work. One that
 *   asks a person something (`needs_you`), that waits for other work or that is held by a limit takes no place;
 * - per organisation and UTC day (`HND_CLOUD_RUN_ORG_DAILY_BUDGET_USD`): `runSpendToday` (what the runs that finished
 *   that day spent, plus the whole budget of every run that started and is not final yet, a reservation) plus the new
 *   run's budget must stay within it.
 *
 * What a person asks for is not refused for the last two: it is held, and starts when there is room (stories.ts), while no
 * more than `CLOUD_RUN_LIMITS.waitingPerOrg` runs of the organisation wait. An automation's run is refused with 402
 * `quota_exceeded` (`details.limitKey`), since the automation asks again by itself.
 *
 * The threads that somebody starts from outside the app (DOR-1, cowork/threads) share these limits, under the same lock: they
 * take a place and hold their budget as a run does, and a person's hour counts both. One that waits for a person holds its
 * budget for the day on which it began to wait. What a token of the organisation starts is no request of a person.
 *
 * The decisions are SAG-01's pure functions (`personRateDecision`, `dailyCostDecision`), unit-tested there.
 */
import type { OrgTx } from '@nexgile/db'
import type { CloudRunHeldBy } from '@nexgile/platform-client'
import type { HandoffConfig } from '../config.ts'
import { dailyCostDecision, HOUR_MS, toCents4, utcDay } from '../specs/agent-jobs/limits.ts'

export { dailyCostDecision, personRateDecision, type CostDecision, type RateDecision } from '../specs/agent-jobs/limits.ts'

/** The organisation's runs that wait: for other work, or for room; and its threads from outside that wait for room. */
export async function runsWaiting(tx: OrgTx): Promise<number> {
  const rows = await tx.named('handoff.limits.runs_waiting')<{ n: number }>`
    select ((select count(*) from work_item_runs where org_id = ${tx.orgId} and status = 'queued' and (waits_for <> '{}' or held_by is not null))
      + (select count(*) from cowork_threads where org_id = ${tx.orgId} and state = 'queued' and waits_for = 'active_runs'))::int as n`
  return rows[0]!.n
}

/** Which limit of the organisation leaves no room for another run, and how it stands. */
export interface NoRoom {
  heldBy: CloudRunHeldBy
  limit: number
  used: number
  /** When the day's budget is a new one. */
  resetsAt: Date | null
}

/** Whether a run with this budget may start now; null: it may. The caller holds the hand-off lock. */
export async function noRoomFor(config: Pick<HandoffConfig, 'activePerOrg' | 'orgDailyBudgetUsd'>, tx: OrgTx, budgetUsd: number, nowMs: number): Promise<NoRoom | null> {
  const active = await activeRuns(tx)
  if (active >= config.activePerOrg) return { heldBy: 'active_runs', limit: config.activePerOrg, used: active, resetsAt: null }
  const spend = dailyCostDecision(await runSpendToday(tx, nowMs), budgetUsd, config.orgDailyBudgetUsd, nowMs)
  return spend.allowed ? null : { heldBy: 'daily_budget', limit: spend.limitUsd, used: spend.spentUsd, resetsAt: spend.resetsAt }
}

/** The limit labels of `handoff_budget_refusals_total{limit}`. */
export type HandoffLimit = 'person_rate' | 'waiting_runs' | CloudRunHeldBy

/** Serializes the run decisions of one organisation until the transaction ends. */
export async function lockOrgHandoff(tx: OrgTx): Promise<void> {
  await tx.named('handoff.org_lock')`select pg_advisory_xact_lock(hashtext(${`handoff:${tx.orgId}`}))`
}

/**
 * What the organisation's cloud runs count against the UTC day of `nowMs`, in US dollars: what the runs that finished
 * that day spent (nothing for one that never started), plus the budget of every run not final yet, except of those that did
 * not get a dispatch job so far.
 */
export async function runSpendToday(tx: OrgTx, nowMs: number): Promise<number> {
  const { start, end } = utcDay(nowMs)
  const rows = await tx.named('handoff.spend_today')<{ finished: string | null; reserved: string | null; threadsEnded: string | null; threadsHold: string | null }>`
    select
      (select coalesce(sum(coalesce(spent_usd, 0)), 0)::text from work_item_runs
        where org_id = ${tx.orgId} and finished_at >= ${start} and finished_at < ${end}) as finished,
      (select coalesce(sum(budget_usd), 0)::text from work_item_runs
        where org_id = ${tx.orgId} and status in ('queued', 'starting', 'running', 'needs_you') and waits_for = '{}' and held_by is null) as reserved,
      (select coalesce(sum(spent_usd), 0)::text from cowork_threads
        where org_id = ${tx.orgId} and ended_at >= ${start} and ended_at < ${end}) as "threadsEnded",
      (select coalesce(sum(budget_usd), 0)::text from cowork_threads
        where org_id = ${tx.orgId} and ((state in ('queued', 'starting', 'working') and waits_for is distinct from 'active_runs') or (state = 'needs_you' and state_at >= ${start}))) as "threadsHold"`
  const row = rows[0]
  return [row?.finished, row?.reserved, row?.threadsEnded, row?.threadsHold].reduce((sum, usd) => sum + toCents4(Number(usd ?? 0)), 0) / 10_000
}

/** When `userId` asked for runs (`source = 'person'`) in the hour before `nowMs`; what was asked for at once is one. */
export async function personRunsLastHour(tx: OrgTx, userId: string, nowMs: number): Promise<Date[]> {
  const rows = await tx.named('handoff.person_hour')<{ createdAt: Date }>`
    select min(created_at) as "createdAt" from work_item_runs
    where org_id = ${tx.orgId} and requested_by = ${userId} and source = 'person' and created_at > ${new Date(nowMs - HOUR_MS)}
    group by coalesce(request_id, id)
    union all
    select created_at from cowork_threads
    where org_id = ${tx.orgId} and acts_for = ${userId} and not is_service and created_at > ${new Date(nowMs - HOUR_MS)}`
  return rows.map((r) => r.createdAt)
}

/** The organisation's runs and threads from outside that start or work. */
export async function activeRuns(tx: OrgTx): Promise<number> {
  const rows = await tx.named('handoff.active_count')<{ n: number }>`
    select ((select count(*) from work_item_runs
        where org_id = ${tx.orgId} and status in ('queued', 'starting', 'running') and waits_for = '{}' and held_by is null)
      + (select count(*) from cowork_threads
        where org_id = ${tx.orgId} and state in ('queued', 'starting', 'working') and waits_for is distinct from 'active_runs'))::int as n`
  return rows[0]?.n ?? 0
}
