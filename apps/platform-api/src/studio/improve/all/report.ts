/**
 * What became of the findings, month by month, for a head (EVA-8, docs/agents/improve.md#report): how many were found and repaired, how long that took, what the looks have cost, and about
 * how many runs would have gone wrong without the repairs. Only of projects that the reader sees.
 *
 * About how many: of each repair, the share of the runs that went wrong before it, times the runs since then until the mistake came back, without those that went wrong all the same. It is
 * a guess out of counted numbers, and the page says "about".
 */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_OPEN_FINDINGS, type StudioFindingsReport, type StudioFindingsReportQuery } from '@nexgile/platform-client'
import { csvFile, csvNumber, type CsvSeparator } from '@nexgile/shared/audit/csv'
import { englishWords, type Words } from '../../../specs/work-items/export-csv.ts'
import { textList } from '../../lists.ts'
import { todayOf } from '../days.ts'

/** Projects that the reader wants to hear of. */
const ofReader = (tx: OrgTx, { unitId = null, projectId = null }: { unitId?: string | null | undefined; projectId?: string | null | undefined }) => tx.fragment`
  select p.id from studio_projects p where p.org_id = ${tx.orgId} and p.deleted_at is null and (${projectId}::uuid is null or coalesce(p.branch_of, p.id) = ${projectId}::uuid)
    and (${unitId}::uuid is null or exists (select 1 from org_units u where u.org_id = p.org_id and u.id = p.unit_id and ${unitId}::uuid = any(u.path)))`

interface Month {
  month: string
  found: number
  critical: number
  repaired: number
  back: number
  /** Of all repairs together. */
  days: number | null
  usd: string
  avoided: number
  avoidedUsd: string | null
}

function monthsOf(tx: OrgTx, query: Pick<StudioFindingsReportQuery, 'unitId' | 'projectId'>, from: string, to: string, today: string): Promise<Month[]> {
  return tx.named('studio.findings.report')<Month>`
    with projects as materialized (${ofReader(tx, query)}),
    months as (select m::date as month from generate_series(${`${from}-01`}::date, ${`${to}-01`}::date, interval '1 month') m),
    these as materialized (select f.* from studio_findings f where f.org_id = ${tx.orgId} and f.joined_into is null and f.project_id in (select id from projects)),
    -- a repair, and a finding that is there or back again
    turns as materialized (
      select e.finding_id, e.at, e.what, e.what in ('taken', 'arrived') or (e.what = 'state' and e.details->>'state' = 'repaired') as is_repair from studio_finding_events e
      -- what went into another branch is a repair when that one arrives
      where e.org_id = ${tx.orgId} and e.project_id in (select id from projects) and (e.what in ('opened', 'back', 'arrived') or (e.what = 'taken' and not e.details ? 'branchId') or (e.what = 'state' and e.details->>'state' = 'repaired'))
    ), spans as materialized (
      select t.finding_id, t.at, (select max(b.at) from turns b where b.finding_id = t.finding_id and not b.is_repair and b.at <= t.at) as since, (select min(b.at) from turns b where b.finding_id = t.finding_id and not b.is_repair and b.at > t.at) as until
      from turns t where t.is_repair
        -- said twice: the first one counts
        and not exists (select 1 from turns r where r.finding_id = t.finding_id and r.is_repair and r.at < t.at and not exists (select 1 from turns b where b.finding_id = t.finding_id and not b.is_repair and b.at > r.at and b.at < t.at))
    ), before as (
      select s.finding_id, s.at, s.until, f.project_id, f.runtime_id, f.area, f.agent,
        (select sum(d.cases) from studio_finding_days d where d.org_id = ${tx.orgId} and d.finding_id = f.id and d.day <= (s.at at time zone 'UTC')::date and d.day >= least((s.since at time zone 'UTC')::date, (f.first_at at time zone 'UTC')::date))::numeric as cases,
        (select sum(n.runs) from studio_finding_runs n where n.org_id = f.org_id and n.project_id = f.project_id and n.runtime_id = f.runtime_id and n.area = f.area and n.agent = f.agent
          and n.day <= (s.at at time zone 'UTC')::date and n.day >= (f.first_at at time zone 'UTC')::date)::numeric as runs
      from spans s join these f on f.id = s.finding_id where f.agent is not null
    ), after_it as (
      select b.*, m.month,
        (select sum(n.runs) from studio_finding_runs n where n.org_id = ${tx.orgId} and n.project_id = b.project_id and n.runtime_id = b.runtime_id and n.area = b.area and n.agent = b.agent
          and n.day > (b.at at time zone 'UTC')::date and n.day < coalesce((b.until at time zone 'UTC')::date, ${today}::date + 1) and n.day >= m.month and n.day < m.month + interval '1 month')::numeric as later,
        (select coalesce(sum(d.cases), 0) from studio_finding_days d where d.org_id = ${tx.orgId} and d.finding_id = b.finding_id
          and d.day > (b.at at time zone 'UTC')::date and d.day < coalesce((b.until at time zone 'UTC')::date, ${today}::date + 1) and d.day >= m.month and d.day < m.month + interval '1 month')::numeric as wrong
      from before b cross join months m where b.runs > 0 and m.month + interval '1 month' > b.at and (b.until is null or m.month <= b.until)
    ), avoided as (
      select a.month, sum(greatest(0, least(1, a.cases / a.runs) * a.later - a.wrong)) as runs, sum(greatest(0, least(1, a.cases / a.runs) * a.later - a.wrong) * c.usd) as usd
      from after_it a left join lateral (
        -- the mean of what a run of this agent cost in that month, whatever its package was called then
        select sum(n.cost_usd) / nullif(sum(n.runs), 0) as usd from studio_runtime_agent_numbers n where n.org_id = ${tx.orgId} and n.runtime_id = a.runtime_id and n.area = a.area and n.agent = a.agent and n.day >= a.month and n.day < a.month + interval '1 month') c on true
      where a.later > 0 group by a.month
    ), paid as (
      select month, sum(usd) as usd from (
        select w.month, w.usd from studio_watch_months w where w.org_id = ${tx.orgId} and w.project_id in (select id from projects)
        union all select l.month, l.usd from studio_look_costs l where l.org_id = ${tx.orgId} and l.project_id in (select id from projects)
        union all select date_trunc('month', o.created_at at time zone 'UTC')::date, x.cost_usd from (
          select org_id, id, project_id, cost_usd from studio_wrong_looks where org_id = ${tx.orgId} and not is_counted union all select org_id, id, project_id, cost_usd from studio_improvements where org_id = ${tx.orgId} and not is_counted) x
          join studio_runtime_orders o on o.org_id = x.org_id and o.id = x.id where x.project_id in (select id from projects)) p group by month)
    select to_char(m.month, 'YYYY-MM') as month,
      (select count(*)::int from these f where f.opened_at at time zone 'UTC' >= m.month and f.opened_at at time zone 'UTC' < m.month + interval '1 month') as found,
      (select count(*)::int from these f where f.severity = 'critical' and f.opened_at at time zone 'UTC' >= m.month and f.opened_at at time zone 'UTC' < m.month + interval '1 month') as critical,
      s.repaired, s.days, (select count(*)::int from turns t where t.what = 'back' and t.at at time zone 'UTC' >= m.month and t.at at time zone 'UTC' < m.month + interval '1 month') as back,
      trim_scale(coalesce((select usd from paid where paid.month = m.month), 0))::text as usd, coalesce((select round(a.runs) from avoided a where a.month = m.month), 0)::int as avoided,
      (select trim_scale(round(a.usd, 6))::text from avoided a where a.month = m.month) as "avoidedUsd"
    from months m cross join lateral (
      select count(*)::int as repaired, (sum(extract(epoch from s.at - s.since)) / 86400)::float8 as days from spans s where s.at at time zone 'UTC' >= m.month and s.at at time zone 'UTC' < m.month + interval '1 month') s
    order by m.month`
}

const oneDigit = (days: number): number => Math.round(days * 10) / 10
const sumUsd = (amounts: ReadonlyArray<string>): string => amounts.reduce((sum, one) => sum + Number(one), 0).toFixed(6).replace(/\.?0+$/, '')

export async function reportOf(env: { now(): number }, tx: OrgTx, { months, timeZone, ...query }: StudioFindingsReportQuery): Promise<StudioFindingsReport> {
  const today = todayOf(env, timeZone)
  // Everything is counted by the day in UTC, where it can be a day later already than where the reader is: in the evening of 31 January in
  // California what was found an hour ago stands in February. So the months go on to the later of the two.
  const inUtc = todayOf(env, 'UTC')
  const last = today > inUtc ? today : inUtc
  const to = last.slice(0, 7)
  const from = new Date(Date.UTC(Number(to.slice(0, 4)), Number(to.slice(5)) - months, 1)).toISOString().slice(0, 7)
  const rows = await monthsOf(tx, query, from, to, last)
  const [now] = await tx.named('studio.findings.report_now')<{ critical: number; high: number; medium: number; low: number; late: number }>`
    select (count(*) filter (where severity = 'critical'))::int as critical, (count(*) filter (where severity = 'high'))::int as high, (count(*) filter (where severity = 'medium'))::int as medium, (count(*) filter (where severity = 'low'))::int as low,
      (count(*) filter (where until < ${today}::date))::int as late
    from studio_findings where org_id = ${tx.orgId} and joined_into is null and state = any(${textList(tx, STUDIO_OPEN_FINDINGS)}) and project_id in (${ofReader(tx, query)})`
  const { late, ...open } = now!
  const sum = (of: (row: Month) => number): number => rows.reduce((n, row) => n + of(row), 0)
  const repaired = sum((row) => row.repaired)
  const priced = rows.flatMap(({ avoidedUsd }) => avoidedUsd ?? [])
  return {
    from, to, open, late,
    months: rows.map(({ days, usd: lookUsd, ...row }) => ({ ...row, lookUsd, days: row.repaired === 0 || days === null ? null : oneDigit(days / row.repaired) })),
    sums: {
      found: sum((row) => row.found), critical: sum((row) => row.critical), repaired, back: sum((row) => row.back), days: repaired === 0 ? null : oneDigit(sum((row) => row.days ?? 0) / repaired),
      lookUsd: sumUsd(rows.map(({ usd }) => usd)), avoided: sum((row) => row.avoided), avoidedUsd: priced.length === 0 ? null : sumUsd(priced),
    },
  }
}

const COLUMNS = ['month', 'found', 'critical', 'repaired', 'back', 'days', 'lookUsd', 'avoided', 'avoidedUsd'] as const
export function reportCsv({ months, sums }: StudioFindingsReport, separator?: CsvSeparator, words: Words = englishWords): string {
  const number = (value: number | string | null): string => (value === null ? '' : csvNumber(value, separator))
  const cells = (month: string, row: StudioFindingsReport['sums']): string[] => [month, ...COLUMNS.slice(1).map((column) => number(row[column as Exclude<(typeof COLUMNS)[number], 'month'>]))]
  return csvFile([COLUMNS.map((column) => words(`studio.findings.report.csv.${column}`)), ...months.map((row) => cells(row.month, row)), cells(words('studio.findings.report.csv.sum'), sums)], separator)
}
