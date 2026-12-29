/**
 * LRN-1: what a project's automations did (docs/specs/automations.md, "The numbers of the month"): the figures of this month beside those
 * of the month before, the facts of each automation, and the runs behind a figure. Everything is counted in the database, one
 * query for each part.
 *
 * - A month is a calendar month in UTC, as the limits of a day and of a month count. A run belongs to the month it was made in.
 * - A skipped run did nothing: no figure counts it. A Test is a run that costs money: every figure counts it.
 * - **Waited** counts the runs with a call that waited for a person, decided since or not: its rows stay as long as the run.
 * - **Cost** is what the runs said. One that ended without saying it is `unknown`; a webhook costs nothing.
 *
 * `figureFilter` is the one place that says which runs a figure counts: the figures and the list behind them both use it.
 */
import type { OrgTx } from '@nexgile/db'
import {
  AUTOMATION_BAR_DAYS,
  AUTOMATION_FAILING_FROM,
  AUTOMATION_MONTHS,
  type AutomationFacts,
  type AutomationFigures,
  type AutomationRunsOf,
  type AutomationSkipReason,
} from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../http/errors.ts'
import { monthRoom, startOfUtcMonth } from './rules.ts'
import { decodeRunCursor, encodeRunCursor, peopleNames, runsWithNames, uuidArray, type AutomationRow, type RunRow } from './store.ts'

const DAY_MS = 86_400_000

export interface Months {
  /** `YYYY-MM` of this month and of the one before it. */
  month: string
  before: string
  start: Date
  startBefore: Date
  /** The first moment of the next month. */
  next: Date
}

const monthName = (start: Date): string => start.toISOString().slice(0, 7)

/** The month of `nowMs` and the one before it. Pure. */
export function monthsOf(nowMs: number): Months {
  const now = new Date(nowMs)
  const [startBefore, start, next] = [startOfUtcMonth(now, -1), startOfUtcMonth(now), startOfUtcMonth(now, 1)]
  return { month: monthName(start), before: monthName(startBefore), start, startBefore, next }
}

/** The month a list of runs is asked for: this one, or one of the twelve before it; 400 for any other. Pure. */
export function askedMonth(month: string | undefined, nowMs: number): { month: string; start: Date; end: Date } {
  const now = new Date(nowMs)
  const start = month === undefined ? startOfUtcMonth(now) : new Date(`${month}-01T00:00:00.000Z`)
  if (start > now || start < startOfUtcMonth(now, 1 - AUTOMATION_MONTHS)) {
    throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.month', message: `must be this month or one of the ${AUTOMATION_MONTHS - 1} before it` }] })
  }
  return { month: monthName(start), start, end: startOfUtcMonth(start, 1) }
}

/** The first day (UTC) of the small bars, whose last is today. Pure. */
export const firstBarDay = (nowMs: number): Date => new Date((Math.floor(nowMs / DAY_MS) - (AUTOMATION_BAR_DAYS - 1)) * DAY_MS)

/**
 * Whether a run (`r`) waits for a person now: for the decision on a call, or in the cloud, where the coding agent asks something or
 * stopped without a result (the run itself reads "running" then). The few cloud runs that wait are read once, over their index.
 */
const waitsNow = (tx: OrgTx) => tx.fragment`(r.status = 'waiting' or (r.status = 'running' and r.id = any(array(
  select c.automation_run_id from work_item_runs c where c.org_id = ${tx.orgId} and c.status = 'needs_you' and c.automation_run_id is not null))))`

/** Which runs (`r`) a figure counts. */
function figureFilter(tx: OrgTx, of: AutomationRunsOf) {
  if (of === 'ended_well') return tx.fragment`r.status = 'succeeded'`
  if (of === 'waited') return tx.fragment`(r.status <> 'skipped' and (exists (select 1 from automation_pending_calls c where c.org_id = r.org_id and c.run_id = r.id) or ${waitsNow(tx)}))`
  if (of === 'cost') return tx.fragment`(r.status <> 'skipped' and r.cost_usd > 0)`
  return tx.fragment`r.status <> 'skipped'`
}

/** Runs that ended without saying what they cost: no amount at all, or 0 for one that ended well (nobody entered a price for its model). */
const costNotKnown = (tx: OrgTx) => tx.fragment`(r.status in ('succeeded', 'failed', 'canceled') and (r.cost_usd is null or (r.cost_usd = 0 and r.status = 'succeeded')) and r.started_at is not null and r.webhook_status is null
        and not exists (select 1 from automations w where w.org_id = r.org_id and w.id = r.automation_id and w.action ->> 'type' = 'webhook'))`

/** The runs of a project's automations. */
const ofProject = (tx: OrgTx, projectId: string) => tx.fragment`r.org_id = ${tx.orgId} and r.automation_id = any(array(select a.id from automations a where a.org_id = ${tx.orgId} and a.project_id = ${projectId}))`

/** The figures of this month and of the one before. */
export async function automationFigures(
  tx: OrgTx,
  projectId: string,
  m: Months,
  rows: ReadonlyArray<Pick<AutomationRow, 'enabled' | 'action' | 'acceptedRestrictions'>>,
  opts: { differences: boolean } = { differences: true },
): Promise<AutomationFigures> {
  const [counted] = await tx.named('automations.figures')<{ runs: number; runsBefore: number; well: number; wellBefore: number; usd: number; usdBefore: number; unknown: number }>`
    select count(*) filter (where r.created_at >= ${m.start} and ${figureFilter(tx, 'runs')})::int as runs,
      count(*) filter (where r.created_at < ${m.start} and ${figureFilter(tx, 'runs')})::int as "runsBefore",
      count(*) filter (where r.created_at >= ${m.start} and ${figureFilter(tx, 'ended_well')})::int as well,
      count(*) filter (where r.created_at < ${m.start} and ${figureFilter(tx, 'ended_well')})::int as "wellBefore",
      coalesce(sum(r.cost_usd) filter (where r.created_at >= ${m.start} and ${figureFilter(tx, 'cost')}), 0)::float8 as usd,
      coalesce(sum(r.cost_usd) filter (where r.created_at < ${m.start} and ${figureFilter(tx, 'cost')}), 0)::float8 as "usdBefore",
      count(*) filter (where r.created_at >= ${m.start} and ${costNotKnown(tx)})::int as unknown
    from automation_runs r
    where ${ofProject(tx, projectId)} and r.created_at >= ${m.startBefore} and r.created_at < ${m.next}`
  const [waited] = await tx.named('automations.figures_waited')<{ now: number; before: number; open: number }>`
    select count(*) filter (where r.created_at >= ${m.start} and r.created_at < ${m.next})::int as now,
      count(*) filter (where r.created_at >= ${m.startBefore} and r.created_at < ${m.start})::int as before,
      count(*) filter (where ${waitsNow(tx)})::int as open
    from automation_runs r
    where ${ofProject(tx, projectId)} and (r.created_at >= ${m.startBefore} or ${waitsNow(tx)}) and ${figureFilter(tx, 'waited')}`
  const [found] = opts.differences
    ? await tx.named('automations.figures_found')<{ any: number; now: number; before: number }>`
        select count(*)::int as "any", count(*) filter (where d.created_at >= ${m.start} and d.created_at < ${m.next})::int as now,
          count(*) filter (where d.created_at >= ${m.startBefore} and d.created_at < ${m.start})::int as before
        from drift_differences d
        where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.ended_why is distinct from 'same'
          and exists (select 1 from drift_difference_findings f where f.org_id = d.org_id and f.difference_id = d.id and f.found_by in ('automation', 'pull_request'))`
    : []
  // what the automations that are on may cost together, when each of them has a limit
  const spending = rows.filter((a) => a.enabled && a.action.type !== 'webhook').map((a) => a.acceptedRestrictions.maxCostUsdPerMonth)
  const limits = spending.filter((usd) => usd !== undefined)
  return {
    runs: { now: counted?.runs ?? 0, before: counted?.runsBefore ?? 0 },
    endedWell: { now: counted?.well ?? 0, before: counted?.wellBefore ?? 0 },
    waited: { now: waited?.now ?? 0, before: waited?.before ?? 0, open: waited?.open ?? 0 },
    cost: {
      now: usd(counted?.usd ?? 0),
      before: usd(counted?.usdBefore ?? 0),
      unknown: counted?.unknown ?? 0,
      limitUsd: limits.length > 0 && limits.length === spending.length ? usd(limits.reduce((sum, l) => sum + l, 0)) : null,
    },
    found: found && found.any > 0 ? { now: found.now, before: found.before } : null,
  }
}

/** Dollars with the four decimals the runs keep. */
const usd = (n: number): number => Math.round(n * 10_000) / 10_000

interface CountedFacts {
  automationId: string
  runs: number
  waiting: number
  usd: number
  /** Runs of today that count towards `maxRunsPerDay`. */
  today: number
  /** `{ "0": 3, "13": 1 }`: runs by the number of the day in the bars. */
  days: Record<string, number>
}

/** What each automation of `rows` (one project's) did. */
export async function automationFacts(tx: OrgTx, rows: readonly AutomationRow[], m: Months, nowMs: number): Promise<Array<z.input<typeof AutomationFacts>>> {
  if (rows.length === 0) return []
  const firstDay = firstBarDay(nowMs)
  const today = new Date(Math.floor(nowMs / DAY_MS) * DAY_MS)
  const since = firstDay < m.start ? firstDay : m.start
  const ids = uuidArray(rows.map((r) => r.id))
  const counted = await tx.named('automations.facts')<CountedFacts>`
    with r as (
      select r.automation_id, r.cost_usd, r.test, r.created_at, ${waitsNow(tx)} as waits, floor(extract(epoch from (r.created_at - ${firstDay}::timestamptz)) / 86400)::int as day
      from automation_runs r
      where r.org_id = ${tx.orgId} and r.automation_id = any(${ids}::uuid[]) and r.status <> 'skipped' and (r.created_at >= ${since} or ${waitsNow(tx)})
    ), days as (
      select automation_id, jsonb_object_agg(day::text, n) as days
      from (select automation_id, day, count(*)::int as n from r where day between 0 and ${AUTOMATION_BAR_DAYS - 1} group by 1, 2) d group by 1
    )
    select r.automation_id as "automationId", count(*) filter (where created_at >= ${m.start})::int as runs, count(*) filter (where waits)::int as waiting,
      coalesce(sum(cost_usd) filter (where created_at >= ${m.start}), 0)::float8 as usd,
      count(*) filter (where created_at >= ${today} and not test)::int as today, coalesce((array_agg(d.days))[1], '{}') as days
    from r left join days d on d.automation_id = r.automation_id group by r.automation_id`
  const by = new Map(counted.map((c) => [c.automationId, c]))
  const building = rows.filter((r) => r.action.type === 'cloud_task').map((r) => r.id)
  const opened = building.length === 0 ? [] : await tx.named('automations.pull_requests')<{ automationId: string; n: number }>`
    select r.automation_id as "automationId", count(*)::int as n
    from automation_runs r join work_item_runs w on w.org_id = r.org_id and w.automation_run_id = r.id and w.pr_url is not null
    where r.org_id = ${tx.orgId} and r.automation_id = any(${uuidArray(building)}::uuid[]) and r.created_at >= ${m.start}
    group by r.automation_id`
  const pullRequests = new Map(opened.map((o) => [o.automationId, o.n]))
  const failing = await lastProblems(tx, rows.filter((r) => r.failureStreak >= AUTOMATION_FAILING_FROM).map((r) => r.id))
  const names = await peopleNames(tx, rows.map((r) => r.switchedBy))
  return rows.map((row) => {
    const c = by.get(row.id)
    const problem = failing.get(row.id)
    const spent = usd(c?.usd ?? 0)
    const { maxCostUsdPerMonth: limit, maxCostUsdPerRun, maxRunsPerDay } = row.acceptedRestrictions
    const spends = row.action.type !== 'webhook'
    const waitsUntil =
      spends && limit !== undefined && monthRoom(limit, spent, maxCostUsdPerRun) === null
        ? { at: m.next.toISOString(), limit: 'month' as const }
        : (c?.today ?? 0) >= maxRunsPerDay
          ? { at: new Date(today.getTime() + DAY_MS).toISOString(), limit: 'day' as const }
          : null
    return {
      automationId: row.id,
      runs: c?.runs ?? 0,
      waiting: c?.waiting ?? 0,
      pullRequests: pullRequests.get(row.id) ?? 0,
      costUsd: spent,
      limitUsd: spends ? (limit ?? null) : null,
      days: Array.from({ length: AUTOMATION_BAR_DAYS }, (_, day) => c?.days[String(day)] ?? 0),
      failing: problem ? { times: row.failureStreak, runId: problem.id, errorCode: problem.errorCode, skippedReason: problem.skippedReason } : null,
      waitsUntil,
      switched: row.switchedAt ? { by: row.switchedBy ? { userId: row.switchedBy, name: names.get(row.switchedBy)?.name ?? null } : null, at: row.switchedAt.toISOString() } : null,
    }
  })
}

type Problem = Pick<RunRow, 'id' | 'errorCode' | 'skippedReason'>

/** The newest run of each automation that failed or was refused: what its row names as the reason. */
async function lastProblems(tx: OrgTx, automationIds: readonly string[]): Promise<Map<string, Problem>> {
  if (automationIds.length === 0) return new Map()
  const refusals: AutomationSkipReason[] = ['quota_exceeded', 'not_permitted', 'no_workspace']
  const rows = await tx.named('automations.last_problems')<Problem & { automationId: string }>`
    select a.id as "automationId", r.id, r.error_code as "errorCode", r.skipped_reason as "skippedReason"
    from unnest(${uuidArray(automationIds)}::uuid[]) as a(id)
    cross join lateral (
      select id, error_code, skipped_reason from automation_runs
      where org_id = ${tx.orgId} and automation_id = a.id and (status = 'failed' or (status = 'skipped' and skipped_reason = any(${`{${refusals.join(',')}}`}::text[])))
      order by created_at desc, id desc limit 1
    ) r`
  return new Map(rows.map((r) => [r.automationId, r]))
}

/** The runs behind a figure of a month, newest first, with how many there are and what they cost together. */
export async function listProjectRuns(
  tx: OrgTx,
  projectId: string,
  q: { start: Date; end: Date; of: AutomationRunsOf; automationId?: string | undefined; limit: number; cursor?: string | undefined },
): Promise<{ items: Array<{ run: RunRow & { automationName: string }; waits: boolean }>; nextCursor: string | null; total: number; costUsd: number; costUnknown: number }> {
  const after = decodeRunCursor(q.cursor)
  const which = () => tx.fragment`${ofProject(tx, projectId)} and r.created_at >= ${q.start} and r.created_at < ${q.end} and ${figureFilter(tx, q.of)}
    and (${q.automationId ?? null}::uuid is null or r.automation_id = ${q.automationId ?? null}::uuid)`
  const [all] = await tx.named('automations.project_runs_total')<{ total: number; usd: number; unknown: number }>`
    select count(*)::int as total, coalesce(sum(r.cost_usd), 0)::float8 as usd, count(*) filter (where ${costNotKnown(tx)})::int as unknown
    from automation_runs r where ${which()}`
  const rows = await tx.named('automations.project_runs')<{ id: string; us: string; waits: boolean }>`
    select r.id, ${waitsNow(tx)} as waits, (extract(epoch from r.created_at) * 1000000)::bigint::text as us
    from automation_runs r
    where ${which()}
      and (${after?.us ?? null}::bigint is null
           or (r.created_at, r.id) < (to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid))
    order by r.created_at desc, r.id desc limit ${q.limit + 1}`
  const page = rows.slice(0, q.limit)
  const last = page[page.length - 1]
  const runs = await runsWithNames(tx, page.map((r) => r.id))
  return {
    items: page.flatMap(({ id, waits }) => {
      const run = runs.get(id)
      return run ? [{ run, waits }] : []
    }),
    nextCursor: rows.length > q.limit && last ? encodeRunCursor(last.us, last.id) : null,
    total: all?.total ?? 0,
    costUsd: usd(all?.usd ?? 0),
    costUnknown: all?.unknown ?? 0,
  }
}
