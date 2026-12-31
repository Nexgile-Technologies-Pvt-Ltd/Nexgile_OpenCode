/**
 * What the reviews of an organisation did in a month (PRQ-2): for each repository how many pull requests were read, what was found, what became of it, and
 * what it cost. Months and days are those of UTC, as in Usage and plan.
 *
 * What was found is counted in the month in which it was found; that a commit solved it, or that a person closed it, counts there too, whenever it happened: so
 * of 61 mistakes 54 can be repaired, and never 70. The cost is what the workspaces of the reviews used (`review_workspaces`), read where Usage and plan
 * reads it.
 */
import type { OrgTx } from '@nexgile/db'
import type { ReviewNumbers } from '@nexgile/platform-client'
import { textArray } from '../modules/directory/store.ts'
import { utcDay } from '../specs/agent-jobs/limits.ts'
import { MAKE_UP_REASONS } from './reasons.ts'
import { isoDay, utcMonth, type Spent } from './room.ts'

export const NO_NUMBERS: Readonly<ReviewNumbers> = Object.freeze({ pullRequests: 0, must: 0, should: 0, note: 0, solved: 0, closed: 0, mustSolved: 0, costUsd: 0 })

export interface NumbersRow extends ReviewNumbers {
  /** `2026-12`. */
  month: string
  repositoryId: string
}

/** `2026-12` as the two days that it lies between, the second one not in it. */
export function monthRange(from: string, to: string = from): { start: Date; end: Date } {
  const [y, m] = to.split('-').map(Number) as [number, number]
  return { start: new Date(`${from}-01T00:00:00Z`), end: new Date(Date.UTC(y, m, 1)) }
}
export const monthOf = (at: Date): string => at.toISOString().slice(0, 7)

/** `repositoryIds`: only those; null: all of the organisation. A repository without anything in a month has no row for it. */
export async function numbersOf(tx: OrgTx, range: { start: Date; end: Date }, repositoryIds: readonly string[] | null): Promise<NumbersRow[]> {
  const only = repositoryIds === null ? tx.fragment`true` : tx.fragment`repository_id = any(${textArray([...repositoryIds])}::uuid[])`
  const rows = await tx.named('review.numbers')<NumbersRow>`
    with read as (
      select to_char(finished_at at time zone 'UTC', 'YYYY-MM') as month, repository_id, count(distinct pr_number)::int as prs
      from pull_request_reviews where org_id = ${tx.orgId} and status = 'completed' and finished_at >= ${range.start} and finished_at < ${range.end} and ${only} group by 1, 2
    ), found as (
      select to_char(created_at at time zone 'UTC', 'YYYY-MM') as month, repository_id,
        count(*) filter (where severity = 'must')::int as must, count(*) filter (where severity = 'should')::int as should, count(*) filter (where severity = 'note')::int as note,
        count(*) filter (where status = 'solved')::int as solved, count(*) filter (where status = 'closed')::int as closed, count(*) filter (where severity = 'must' and status = 'solved')::int as must_solved
      from pull_request_review_findings where org_id = ${tx.orgId} and created_at >= ${range.start} and created_at < ${range.end} and (written is not null or status <> 'open') and ${only} group by 1, 2
    ), used as materialized (
      select to_char(day, 'YYYY-MM') as month, dimension_key, sum(quantity) as quantity from usage_daily
      where org_id = ${tx.orgId} and meter = 'ai.cost_estimate_microusd' and dimension_key like 'workspaceId=%' and day >= ${isoDay(range.start)}::date and day < ${isoDay(range.end)}::date group by 1, 2
    ), cost as (
      select u.month, w.repository_id, sum(u.quantity)::float8 / 1e6 as usd from review_workspaces w join used u on u.dimension_key = 'workspaceId=' || w.workspace_id where w.org_id = ${tx.orgId} and ${only} group by 1, 2
    )
    select month, repository_id as "repositoryId", coalesce(prs, 0) as "pullRequests", coalesce(must, 0) as must, coalesce(should, 0) as should, coalesce(note, 0) as note, coalesce(solved, 0) as solved,
      coalesce(closed, 0) as closed, coalesce(must_solved, 0) as "mustSolved", coalesce(usd, 0)::float8 as "costUsd"
    from read full join found using (month, repository_id) full join cost using (month, repository_id) order by month, repository_id`
  return rows.map((r) => ({ ...r }))
}

/** What counts for the limits of each repository now: the same as `spentOf` of room.ts, for all at once. */
export async function spentByRepository(tx: OrgTx, repositoryIds: readonly string[] | null, nowMs: number): Promise<Map<string, Pick<Spent, 'dayUsd' | 'monthUsd'>>> {
  const [day, month] = [utcDay(nowMs), utcMonth(nowMs)]
  const only = repositoryIds === null ? tx.fragment`true` : tx.fragment`repository_id = any(${textArray([...repositoryIds])}::uuid[])`
  const rows = await tx.named('review.spent_all')<{ repositoryId: string; day: number; month: number; usedDay: number; usedMonth: number }>`
    with said as (
      select repository_id, coalesce(sum(cost_usd) filter (where finished_at is null or finished_at >= ${day.start}), 0)::float8 as day, sum(cost_usd)::float8 as month
      from pull_request_reviews where org_id = ${tx.orgId} and (finished_at is null or finished_at >= ${month.start}) and ${only} group by 1
    ), used as materialized (
      select dimension_key, coalesce(sum(quantity) filter (where day >= ${isoDay(day.start)}::date), 0) as day, sum(quantity) as month from usage_daily
      where org_id = ${tx.orgId} and meter = 'ai.cost_estimate_microusd' and dimension_key like 'workspaceId=%' and day >= ${isoDay(month.start)}::date and day < ${isoDay(month.end)}::date group by 1
    ), cost as (
      select w.repository_id, sum(u.day)::float8 / 1e6 as day, sum(u.month)::float8 / 1e6 as month from review_workspaces w join used u on u.dimension_key = 'workspaceId=' || w.workspace_id where w.org_id = ${tx.orgId} and ${only} group by 1
    )
    select repository_id as "repositoryId", coalesce(said.day, 0) as day, coalesce(said.month, 0) as month, coalesce(cost.day, 0) as "usedDay", coalesce(cost.month, 0) as "usedMonth" from said full join cost using (repository_id)`
  return new Map(rows.map((r) => [r.repositoryId, { dayUsd: Math.max(r.day, r.usedDay), monthUsd: Math.max(r.month, r.usedMonth) }]))
}

/** The first month in which something was reviewed. */
export async function firstMonth(tx: OrgTx): Promise<string | null> {
  const [row] = await tx.named('review.first')<{ at: Date | null }>`select min(finished_at) as at from pull_request_reviews where org_id = ${tx.orgId} and finished_at is not null`
  return row?.at ? monthOf(row.at) : null
}

/** So long after it a review is still offered to be made up. */
const MISSED_DAYS = 62

export interface MissedRow {
  repositoryId: string
  prNumber: number
  reason: string
  at: Date
  /** What the reviews of the pull request cost so far. */
  prSpentUsd: number
}

/** Pull requests whose newest review was left out, or ended, for want of money or an AI connection, the newest first. */
export async function missedReviews(tx: OrgTx, repositoryId: string | null, nowMs: number, limit: number): Promise<MissedRow[]> {
  const only = repositoryId === null ? tx.fragment`true` : tx.fragment`r.repository_id = ${repositoryId}`
  return [...(await tx.named('review.missed')<MissedRow>`
    select r.repository_id as "repositoryId", r.pr_number as "prNumber", r.reason, r.finished_at as at,
      (select coalesce(sum(o.cost_usd), 0)::float8 from pull_request_reviews o where o.org_id = r.org_id and o.repository_id = r.repository_id and o.pr_number = r.pr_number) as "prSpentUsd"
    from pull_request_reviews r join repositories p on p.org_id = r.org_id and p.id = r.repository_id and p.removed_at is null
    where r.org_id = ${tx.orgId} and ${only} and r.finished_at >= ${new Date(nowMs - MISSED_DAYS * 86_400_000)} and r.status in ('skipped', 'failed') and r.reason = any(${textArray([...MAKE_UP_REASONS])}::text[]) and not r.is_over
      and not exists (select 1 from pull_request_reviews n where n.org_id = r.org_id and n.repository_id = r.repository_id and n.pr_number = r.pr_number and (n.created_at, n.id) > (r.created_at, r.id))
    order by r.finished_at desc, r.id desc limit ${limit}`)]
}
