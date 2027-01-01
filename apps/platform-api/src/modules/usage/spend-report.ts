/**
 * What an organisation spent in a month and in the one before it, by group, person, repository, model or kind of work (CTL-2, docs/cloud/budgets.md, "The
 * report"). Every report is made of the same rows that the budgets count, so each of them adds up to what the organisation used.
 *
 * Use is recorded for the group that somebody counted in, and for the repositories that a workspace had, at that moment: who changes a group, and a workspace
 * that is deleted, change nothing of what was.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { GROUP_BUDGET_LIMITS as L, SPEND_WORKS, type BudgetReport, type BudgetReportBy, type BudgetReportKind, type BudgetReportLine } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { showsPeople } from '../../studio/builders/store.ts'
import { toUsd } from './budget-rules.ts'
import { spendTimeZone } from './budgets.ts'
import { localDayOf, spanOf, startOfDay, type Span } from './local-days.ts'
import { ENTRY_DAYS, UNREPORTED } from './spend.ts'

const DAY_MS = 86_400_000

interface Months {
  timeZone: string
  month: string
  before: string
  span: Span
  beforeSpan: Span
  goesOn: boolean
}

const monthText = (at: Date, timeZone: string): string => {
  const { year, month } = localDayOf(at, timeZone)
  return `${year}-${String(month).padStart(2, '0')}`
}

/** The month that is asked for (none: the one that goes on), and the one before it. */
export async function monthsOf(tx: OrgTx, asked: string | undefined, now: Date): Promise<Months> {
  const timeZone = await spendTimeZone(tx)
  const [year, month] = (asked ?? monthText(now, timeZone)).split('-').map(Number)
  const span = spanOf('month', new Date(startOfDay({ year: year!, month: month!, day: 1 }, timeZone).getTime() + DAY_MS), timeZone)
  const refuse = (message: string) => new ApiError('validation_failed', undefined, { details: [{ path: 'query.month', message }] })
  if (span.start > now) throw refuse('is not here yet')
  if (span.end.getTime() < now.getTime() - ENTRY_DAYS * DAY_MS) throw refuse(`is longer ago than ${ENTRY_DAYS} days, and what was used is not kept longer`)
  const beforeSpan = spanOf('month', new Date(span.start.getTime() - DAY_MS), timeZone)
  return { timeZone, month: monthText(span.start, timeZone), before: monthText(beforeSpan.start, timeZone), span, beforeSpan, goesOn: span.end > now }
}

interface Line {
  key: string
  kind: BudgetReportKind
  name: string | null
  isGone: boolean
  used: number
  before: number
}

/** What a line of `spend_entries e` is counted under; null: under none. */
function keyOf(tx: OrgTx, by: BudgetReportBy): SqlFragment {
  if (by === 'group') return tx.fragment`e.group_id::text`
  if (by === 'person') return tx.fragment`e.user_id::text`
  if (by === 'model') return tx.fragment`e.model`
  if (by === 'work') return tx.fragment`e.work`
  // What was recorded before repositories were is read from the workspace, as long as it is there
  return tx.fragment`coalesce(e.repositories, r.names)`
}

const repositoriesNow = (tx: OrgTx): SqlFragment => tx.fragment`
  left join lateral (
    select left(string_agg(re.full_name, ', ' order by lower(re.full_name)), 1000) as names
    from workspaces w join workspace_repositories wr on wr.org_id = w.org_id and wr.workspace_id = case when w.thread_of is null then w.id else w.thread_of end join repositories re on re.org_id = w.org_id and re.id = wr.repository_id
    where e.repositories is null and w.org_id = ${tx.orgId} and w.id = e.workspace_id
  ) r on true`

/** What people of the organisation used and is on the way, by the same names. */
async function onTheWayBy(tx: OrgTx, by: BudgetReportBy): Promise<Array<{ key: string | null; microusd: number }>> {
  const key =
    by === 'group' ? tx.fragment`p.group_id::text` : by === 'person' ? tx.fragment`p.user_id::text` : by === 'work' ? tx.fragment`p.work` : by === 'model' ? tx.fragment`null::text`
    : tx.fragment`(select left(string_agg(re.full_name, ', ' order by lower(re.full_name)), 1000) from workspaces w join workspace_repositories wr on wr.org_id = w.org_id and wr.workspace_id = case when w.thread_of is null then w.id else w.thread_of end
        join repositories re on re.org_id = w.org_id and re.id = wr.repository_id where w.org_id = p.org_id and w.id = p.workspace_id)`
  return tx.named('spend_report.on_the_way')<{ key: string | null; microusd: number }>`
    select k.key, sum(k.microusd)::float8 as microusd from (
      select ${key} as key, greatest(0, p.told_microusd + p.measured_microusd - p.recorded_microusd - p.gap_microusd) as microusd from spend_purses p where p.org_id = ${tx.orgId} and p.settled_at is null
    ) k where k.microusd > 0 group by 1`
}

interface Named {
  name: string
  isGone: boolean
}

/** The groups of the organisation, also those that are gone and had something counted for them. */
export async function groupNames(tx: OrgTx): Promise<Map<string, Named>> {
  const rows = await tx.named('spend_report.groups')<Named & { id: string }>`
    select id::text as id, name::text as name, false as "isGone" from org_groups where org_id = ${tx.orgId}
    union all select id::text, display_name::text, false from org_directory_groups where org_id = ${tx.orgId}
    union all select n.id::text, n.name, true from spend_groups n where n.org_id = ${tx.orgId}
      and not exists (select 1 from org_groups g where g.org_id = n.org_id and g.id = n.id) and not exists (select 1 from org_directory_groups d where d.org_id = n.org_id and d.id = n.id)`
  return new Map(rows.map(({ id, ...n }) => [id, n]))
}

/** The people behind these ids, also those who left. */
export async function peopleNames(tx: OrgTx, ids: readonly string[]): Promise<Map<string, Named>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('spend_report.people')<Named & { id: string }>`
    select u.id::text as id, left(coalesce(nullif(u.display_name, ''), u.primary_email, ''), 200) as name,
      not (exists (select 1 from memberships m where m.org_id = ${tx.orgId} and m.user_id = u.id) or exists (select 1 from org_guests g where g.org_id = ${tx.orgId} and g.user_id = u.id and g.ended_at is null)) as "isGone"
    from users u where u.id = any(${`{${ids.join(',')}}`}::uuid[])`
  return new Map(rows.map(({ id, ...n }) => [id, n]))
}

/** Every line, the largest of the month first; and what all of them come to. */
export async function reportLines(tx: OrgTx, by: BudgetReportBy, months: Months): Promise<{ lines: Line[]; used: number; before: number }> {
  const { span, beforeSpan, goesOn } = months
  const rows = await tx.named('spend_report.sums')<{ key: string | null; used: number; before: number }>`
    select ${keyOf(tx, by)} as key, coalesce(sum(e.microusd) filter (where e.at >= ${span.start}), 0)::float8 as used, coalesce(sum(e.microusd) filter (where e.at < ${span.start}), 0)::float8 as before
    from spend_entries e ${by === 'repository' ? repositoriesNow(tx) : tx.fragment``}
    where e.org_id = ${tx.orgId} and e.at >= ${beforeSpan.start} and e.at < ${span.end} and e.microusd > 0
    group by 1`
  const sums = new Map<string | null, { used: number; before: number }>(rows.map((r) => [r.key, { used: r.used, before: r.before }]))
  let running = 0
  for (const way of goesOn ? await onTheWayBy(tx, by) : []) {
    // A workspace says which model it uses only when it reports
    if (by === 'model') running += way.microusd
    else sums.set(way.key, { used: (sums.get(way.key)?.used ?? 0) + way.microusd, before: sums.get(way.key)?.before ?? 0 })
  }
  const keys = [...sums.keys()].filter((key) => key !== null)
  const names = by === 'group' ? await groupNames(tx) : by === 'person' ? await peopleNames(tx, keys) : null
  const lines = [...sums].map(([key, sum]): Line => {
    if (key === null) return { key: ':none', kind: 'none', name: null, isGone: false, ...sum }
    if (by === 'model' && key === UNREPORTED) return { key: ':not_reported', kind: 'not_reported', name: null, isGone: false, ...sum }
    const named = names?.get(key)
    return { key, kind: 'named', name: names ? (named?.name ?? null) : key, isGone: names ? (named?.isGone ?? true) : false, ...sum }
  })
  if (running > 0) lines.push({ key: ':running', kind: 'running', name: null, isGone: false, used: running, before: 0 })
  lines.sort((a, b) => b.used - a.used || b.before - a.before || (by === 'work' ? SPEND_WORKS.indexOf(a.key as never) - SPEND_WORKS.indexOf(b.key as never) : a.key < b.key ? -1 : 1))
  return { lines, used: lines.reduce((n, l) => n + l.used, 0), before: lines.reduce((n, l) => n + l.before, 0) }
}

const lineJson = ({ used, before, ...line }: Line): BudgetReportLine => ({ ...line, usedUsd: toUsd(used), beforeUsd: toUsd(before) })

/** `offset` of the cursor: the lines are read whole each time, because their order is that of sums. */
export async function report(tx: OrgTx, asked: { by: BudgetReportBy; month?: string | undefined; q?: string | undefined; cursor?: string | undefined }, now: Date): Promise<BudgetReport> {
  const months = await monthsOf(tx, asked.month, now)
  const { lines, used, before } = await reportLines(tx, asked.by, months)
  const shown = asked.by !== 'person' || (await showsPeople(tx))
  const q = asked.q?.trim().toLowerCase() ?? ''
  const found = !shown ? [] : q === '' ? lines : lines.filter((l) => l.name?.toLowerCase().includes(q))
  const from = offsetOf(asked.cursor)
  return {
    by: asked.by,
    month: months.month,
    before: months.before,
    goesOn: months.goesOn,
    items: found.slice(from, from + L.page).map(lineJson),
    nextCursor: found.length > from + L.page ? Buffer.from(String(from + L.page), 'utf8').toString('base64url') : null,
    totalUsd: toUsd(used),
    totalBeforeUsd: toUsd(before),
    shown,
    asOf: now.toISOString(),
    timeZone: months.timeZone,
  }
}

function offsetOf(cursor: string | undefined): number {
  if (cursor === undefined) return 0
  const text = Buffer.from(cursor, 'base64url').toString('utf8')
  if (!/^\d{1,9}$/.test(text)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
  return Number(text)
}
