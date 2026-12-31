/**
 * What the reviews of a repository may still cost (PRQ-2): for one pull request, for a UTC day and for a UTC month, in US dollars.
 *
 * Asked under `lockOrgAgentJobs`, one after the other. A review that runs holds the most that it may cost, so that twenty that begin at once cannot pass a limit
 * together. What was spent is what the reviews say, or what the usage of their workspaces says (`usage_daily`, the numbers of Usage and plan), whichever is more:
 * the one knows a question the moment it ends, the other also one whose answer was lost.
 */
import type { OrgTx } from '@nexgile/db'
import { toCents4, utcDay } from '../specs/agent-jobs/limits.ts'
import type { ReviewRepositoryRow, ReviewRow } from './store.ts'

export type LimitedBy = 'pull_request' | 'day' | 'month'

/** Below this a review does not begin: it could not read anything for it. */
export const LEAST_ROOM_USD = 0.05
/** An agent is stopped once it costs what it may, and the answer that it was writing then still counts: so much is kept back for that. */
export const lastAnswerUsd = (roomUsd: number): number => Math.min(0.2, roomUsd * 0.15)

/** What a pull request may cost where nobody set a limit is the service's own (`ReviewLimits.maxCostUsd`). */
export const pullRequestLimit = (repository: Pick<ReviewRepositoryRow, 'limitPrUsd'>, usual: number): number => repository.limitPrUsd ?? usual

export function utcMonth(nowMs: number): { start: Date; end: Date } {
  const at = new Date(nowMs)
  return { start: new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1)), end: new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1)) }
}

export interface Spent {
  /** What this repository's reviews cost in the day and the month of now. */
  dayUsd: number
  monthUsd: number
  /** All reviews of the one pull request. */
  prUsd: number
  /** What other reviews of the repository that run now may still use. */
  heldUsd: number
}

export const isoDay = (at: Date): string => at.toISOString().slice(0, 10)

export async function spentOf(tx: OrgTx, which: { repositoryId: string; prNumber: number | null; reviewId: string | null }, nowMs: number): Promise<Spent> {
  const [day, month] = [utcDay(nowMs), utcMonth(nowMs)]
  const [row] = await tx.named('review.spent')<{ day: number; month: number; pr: number; held: number; usedDay: number; usedMonth: number }>`
    select r.day, r.month, r.pr, r.held, u.day as "usedDay", u.month as "usedMonth"
    from (
      select coalesce(sum(cost_usd) filter (where finished_at is null or finished_at >= ${day.start}), 0)::float8 as day, coalesce(sum(cost_usd) filter (where finished_at is null or finished_at >= ${month.start}), 0)::float8 as month,
        coalesce(sum(cost_usd) filter (where pr_number = ${which.prNumber}), 0)::float8 as pr,
        coalesce(sum(greatest(max_cost_usd - cost_usd, 0)) filter (where status = 'running' and id is distinct from ${which.reviewId}::uuid), 0)::float8 as held
      from pull_request_reviews where org_id = ${tx.orgId} and repository_id = ${which.repositoryId} and (finished_at is null or finished_at >= ${month.start} or pr_number = ${which.prNumber})) r,
      (select coalesce(sum(d.quantity) filter (where d.day >= ${isoDay(day.start)}::date), 0)::float8 / 1e6 as day, coalesce(sum(d.quantity), 0)::float8 / 1e6 as month
      from review_workspaces w join usage_daily d on d.org_id = w.org_id and d.meter = 'ai.cost_estimate_microusd' and d.dimension_key = 'workspaceId=' || w.workspace_id
      where w.org_id = ${tx.orgId} and w.repository_id = ${which.repositoryId} and d.day >= ${isoDay(month.start)}::date and d.day < ${isoDay(month.end)}::date) u`
  const s = row!
  return { dayUsd: Math.max(s.day, s.usedDay), monthUsd: Math.max(s.month, s.usedMonth), prUsd: s.pr, heldUsd: s.held }
}

export interface Room {
  /** What the review may cost from now on, all its questions together. */
  usd: number
  /** Which limit leaves it no more than that. */
  by: LimitedBy
}

/** The smallest of what the three limits leave. */
export function roomIn(limits: Pick<ReviewRepositoryRow, 'limitPrUsd' | 'limitDayUsd' | 'limitMonthUsd'>, usualPrUsd: number, spent: Spent): Room {
  const left = (limit: number, used: number, held: number) => (toCents4(limit) - toCents4(used) - toCents4(held)) / 10_000
  const all: Room[] = [{ usd: left(pullRequestLimit(limits, usualPrUsd), spent.prUsd, 0), by: 'pull_request' }]
  if (limits.limitDayUsd !== null) all.push({ usd: left(limits.limitDayUsd, spent.dayUsd, spent.heldUsd), by: 'day' })
  if (limits.limitMonthUsd !== null) all.push({ usd: left(limits.limitMonthUsd, spent.monthUsd, spent.heldUsd), by: 'month' })
  // of two that leave the same, the one that lasts longer is the one to name
  return all.sort((a, b) => a.usd - b.usd || all.indexOf(b) - all.indexOf(a))[0]!
}

/**
 * Whether a review may begin with what the limits leave: `room`, or `isFull` when a limit is used up, or `null` when it has to wait: other reviews hold a
 * part of the limit and may give it back.
 */
export function mayCost(limits: Parameters<typeof roomIn>[0], usualPrUsd: number, spent: Spent): { room: Room; isFull: boolean } | null {
  const without = roomIn(limits, usualPrUsd, { ...spent, heldUsd: 0 })
  if (without.usd < LEAST_ROOM_USD) return { room: without, isFull: true }
  const room = roomIn(limits, usualPrUsd, spent)
  return room.usd < LEAST_ROOM_USD ? null : { room, isFull: false }
}
