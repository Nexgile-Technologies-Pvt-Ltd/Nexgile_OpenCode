/**
 * What Settings, Benefit shows (CTL-11, docs/cloud/benefit.md), and what its file and the API give: all of it is read from the sums that `count.ts` wrote.
 *
 * Two rules hold for every number here. The pull requests of people and of other programs count only in repositories in which agents opened or had merged one in
 * the same time. And a group has no number of a month in which it had under five people, and neither has one that would tell the numbers of such a group
 * (`hidden.ts`): these months are left out, and the answer says how many.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { csvName } from '@nexgile/shared/audit/csv'
import { BENEFIT_LIMITS as L, BENEFIT_WORKS, type BenefitAgentNumbers, type BenefitBy, type BenefitFilters, type BenefitLine, type BenefitLineKind, type BenefitLines, type BenefitNumbers, type BenefitReport, type BenefitShare, type BenefitUsed } from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import { uuidArray } from '../specs/work-items/rules.ts'
import { showsPeople } from '../studio/builders/store.ts'
import { toUsd } from '../modules/usage/budget-rules.ts'
import { spendTimeZone } from '../modules/usage/budgets.ts'
import { dayText, localDayOf } from '../modules/usage/local-days.ts'
import { groupNames, peopleNames } from '../modules/usage/spend-report.ts'
import { NO_REPOSITORY, daysLater, firstOfMonth, mondayOf, monthsLater, partsOf } from './count.ts'
import { NO_GROUP, shownPlaces, type Shown } from './hidden.ts'
import { settingsOf } from './settings.ts'
import { readOrg, type OrgRow } from './store.ts'

/** So many repositories that were not read are named. */
const NOT_READ_NAMED = 20
/** Months that a question without a time holds. */
const MONTHS_ASKED = 3
const later = (a: string, b: string): string => (a > b ? a : b)
const earlier = (a: string, b: string): string => (a < b ? a : b)
const monthOf = (day: string): string => day.slice(0, 7)

// ── which time ──────────────────────────────────────────────────────────────

export interface Asked {
  org: OrgRow
  timeZone: string
  from: string
  to: string
  /** The days of it that are known; none when `first` is after `last`. */
  first: string
  last: string
  /** Until this day everything had 14 days in which somebody could take it back. */
  backUntil: string
  filters: BenefitFilters
}

const refused = (path: string, message: string): ApiError => new ApiError('validation_failed', undefined, { details: [{ path: `query.${path}`, message }] })

export async function askedFor(tx: OrgTx, filters: BenefitFilters, now: Date): Promise<Asked> {
  const org = await readOrg(tx)
  const timeZone = await spendTimeZone(tx)
  const today = dayText(localDayOf(now, timeZone))
  // On the first day of a month nothing of it is known yet
  const to = filters.to ?? (filters.from && filters.from > monthOf(org.countedUntil ?? today) ? monthOf(today) : monthOf(org.countedUntil ?? today))
  if (to > monthOf(today)) throw refused('to', 'is not here yet')
  const from = filters.from ?? monthOf(monthsLater(`${to}-01`, 1 - MONTHS_ASKED))
  if (from > to) throw refused('from', 'is after the last month')
  if (from < monthOf(monthsLater(`${to}-01`, 1 - L.months))) throw refused('from', `is more than ${L.months} months before the last month`)
  const known = org.beganOn && org.countedUntil && org.countedUntil >= org.beganOn ? { began: org.beganOn, until: org.countedUntil } : null
  return {
    org, timeZone, from, to, filters,
    first: known ? later(`${from}-01`, known.began) : `${from}-01`,
    last: known ? earlier(daysLater(monthsLater(`${to}-01`, 1), -1), known.until) : daysLater(`${from}-01`, -1),
    backUntil: daysLater(org.countedUntil ?? today, -L.backDays),
  }
}

const monthsIn = (a: Asked): string[] => {
  const months: string[] = []
  for (let day = firstOfMonth(a.first); day <= a.last; day = monthsLater(day, 1)) months.push(monthOf(day))
  return months
}

// ── which groups have numbers ───────────────────────────────────────────────

/** Of each month: every group that has something in it, and whether it is shown. */
type Months = Map<string, Map<string, Shown>>

async function placesIn(tx: OrgTx, a: Asked): Promise<Months> {
  const rows = await tx.named('benefit.places')<{ month: string; place: string; people: number }>`
    select x.month, x.place, max(x.people)::int as people from (
      select to_char(starts_on, 'YYYY-MM') as month, place, of_people as people from benefit_people where org_id = ${tx.orgId} and span = 'month' and place <> 'all' and starts_on >= ${firstOfMonth(a.first)}::date and starts_on <= ${a.last}::date
      union all select distinct to_char(day, 'YYYY-MM'), place, 0 from benefit_sums where org_id = ${tx.orgId} and day >= ${firstOfMonth(a.first)}::date and day <= ${a.last}::date
    ) x group by 1, 2`
  const sizes = new Map<string, Array<{ place: string; people: number }>>()
  for (const { month, place, people } of rows) sizes.set(month, [...(sizes.get(month) ?? []), { place, people }])
  return new Map([...sizes].map(([month, list]) => [month, shownPlaces(list)]))
}

interface PlaceShown {
  kind: BenefitLineKind
  /** The months that have numbers. */
  months: string[]
  leftOut: number
}

function placeIn(months: Months, place: string): PlaceShown {
  const there = [...months].sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([month, places]) => (places.has(place) ? [{ month, is: places.get(place)! }] : []))
  const shown = there.filter((m) => m.is === 'shown').map((m) => m.month)
  const last = there.at(-1)
  const kind = shown.length > 0 || !last || last.is === 'shown' ? (place === NO_GROUP ? 'none' : 'named') : last.is
  return { kind, months: shown, leftOut: there.length - shown.length }
}

const shownPairs = (months: Months): Array<{ place: string; month: string }> => [...months].flatMap(([month, places]) => [...places].flatMap(([place, is]) => (is === 'shown' ? [{ place, month }] : [])))

// ── adding up ───────────────────────────────────────────────────────────────

interface Sum {
  key: string | null
  madeBy: 'agent' | 'person' | 'program'
  opened: number
  merged: number
  changed: number
  changedOf: number
  back: number
  backOf: number
  microusd: number
  costOf: number
  finished: number
  middle: number | null
}

/** Which of the sums a question is about; `s` is a line of `benefit_sums`. */
interface Scope {
  where: SqlFragment
  /** The repositories in which agents worked: without the ones that only finished threads name. */
  repositories: readonly string[]
}

function filtered(tx: OrgTx, a: Asked, pairs: ReadonlyArray<{ place: string; month: string }> | null): SqlFragment {
  const { group, repository, work } = a.filters
  return tx.fragment`s.day >= ${a.first}::date and s.day <= ${a.last}::date
    and (${group ?? null}::text is null or s.place = ${group ?? null}::text) and (${repository ?? null}::uuid is null or s.repository_id = ${repository ?? null}::uuid) and (${work ?? null}::text is null or s.made_by <> 'agent' or s.work = ${work ?? null}::text)
    ${pairs ? tx.fragment`and (s.place, to_char(s.day, 'YYYY-MM')) in (select m.place, m.month from jsonb_to_recordset(${JSON.stringify(pairs)}::text::jsonb) as m(place text, month text))` : tx.fragment``}`
}

async function scopeOf(tx: OrgTx, a: Asked, pairs: ReadonlyArray<{ place: string; month: string }> | null): Promise<Scope> {
  const where = filtered(tx, a, pairs)
  const rows = await tx.named('benefit.repositories_of_agents')<{ id: string }>`
    select distinct s.repository_id::text as id from benefit_sums s where s.org_id = ${tx.orgId} and s.made_by = 'agent' and (s.opened > 0 or s.merged > 0) and s.repository_id <> ${NO_REPOSITORY}::uuid and ${where}`
  const repositories = rows.map((r) => r.id)
  return { repositories, where: tx.fragment`${where} and (s.made_by = 'agent' or s.repository_id = any(${uuidArray(repositories)}::uuid[]))` }
}

async function sumsBy(tx: OrgTx, a: Asked, scope: Scope, key: SqlFragment, source: SqlFragment): Promise<Sum[]> {
  const rows = await tx.named('benefit.sums_by')<Sum>`
    with s as materialized (select ${key} as key, s.* from ${source} s where ${scope.where}),
    -- the minutes stand below the sums, so that each group is gone through once
    n as (
      select key, made_by, day, opened, merged, changed, changed_of, taken_back, cost_microusd, cost_of, finished, null::integer as minutes from s
      union all select s.key, s.made_by, s.day, 0, 0, 0, 0, 0, 0, 0, 0, m from s cross join lateral unnest(s.merge_minutes) m)
    select key, made_by as "madeBy", sum(opened)::int as opened, sum(merged)::int as merged, sum(changed)::int as changed, sum(changed_of)::int as "changedOf",
      coalesce(sum(taken_back) filter (where day <= ${a.backUntil}::date), 0)::int as back, coalesce(sum(merged) filter (where day <= ${a.backUntil}::date), 0)::int as "backOf",
      sum(cost_microusd)::float8 as microusd, sum(cost_of)::int as "costOf", sum(finished)::int as finished, percentile_cont(0.5) within group (order by minutes)::float8 as middle
    from n group by 1, 2`
  return rows.map((r) => ({ ...r }))
}
const kept = (tx: OrgTx): SqlFragment => tx.fragment`(select * from benefit_sums where org_id = ${tx.orgId})`

const share = (n: number, of: number): BenefitShare => ({ n, of })
const numbers = (s: Sum | undefined): BenefitNumbers => ({
  opened: s?.opened ?? 0, merged: s?.merged ?? 0, minutesToMerge: s?.middle ?? null, changed: share(s?.changed ?? 0, s?.changedOf ?? 0), takenBack: share(s?.back ?? 0, s?.backOf ?? 0),
})
const agentNumbers = (s: Sum | undefined): BenefitAgentNumbers => ({ ...numbers(s), usd: toUsd(s?.microusd ?? 0), usdForEach: s && s.costOf > 0 ? toUsd(Math.round(s.microusd / s.costOf)) : null, finished: s?.finished ?? 0 })
const nameOrder = (a: { name: string | null }, b: { name: string | null }): number => (a.name ?? '').localeCompare(b.name ?? '')

// ── how many people ─────────────────────────────────────────────────────────

interface People {
  span: 'day' | 'week' | 'month'
  startsOn: string
  place: string
  n: number
  of: number
}

async function peopleOf(tx: OrgTx, a: Asked, place: string | null, spans: readonly People['span'][]): Promise<People[]> {
  return (await tx.named('benefit.people_of')<People>`
    select span, starts_on::text as "startsOn", place, used as n, of_people as of from benefit_people
    where org_id = ${tx.orgId} and span = any(${`{${spans.join(',')}}`}::text[]) and (${place}::text is null or place = ${place}::text) and starts_on <= ${a.last}::date
      and starts_on >= case span when 'day' then ${a.first}::date when 'week' then ${mondayOf(a.first)}::date else ${firstOfMonth(a.first)}::date end
    order by span, starts_on`).map((r) => ({ ...r }))
}

/** Of a group, days and weeks on which nobody used one are not kept: they are filled in with how many people the group had in this month. */
function usedBy(a: Asked, rows: readonly People[], months: readonly string[]): BenefitReport['used'] {
  const isShown = (day: string) => months.includes(monthOf(day))
  const of = (span: People['span']) => new Map(rows.filter((r) => r.span === span).map((r) => [r.startsOn, r]))
  const [days, weeks, all] = [of('day'), of('week'), of('month')]
  const people = (day: string) => all.get(firstOfMonth(day))?.of ?? 0
  const line = (at: string, there: Map<string, People>): BenefitUsed => ({ startsOn: at, n: there.get(at)?.n ?? 0, of: there.get(at)?.of ?? people(at) })
  const out: BenefitReport['used'] = { days: [], weeks: [], months: [] }
  for (let day = a.first; day <= a.last; day = daysLater(day, 1)) if (isShown(day)) out.days.push(line(day, days))
  for (let day = mondayOf(a.first); day <= a.last; day = daysLater(day, 7)) if (isShown(later(day, a.first)) && isShown(earlier(daysLater(day, 6), a.last))) out.weeks.push(line(day, weeks))
  for (const month of months) out.months.push(line(`${month}-01`, all))
  return out
}

/** The number of a week in its year: the one with the first Thursday is the first. */
export function weekNumber(monday: string): number {
  const thursday = daysLater(monday, 3)
  return 1 + Math.round((Date.parse(mondayOf(thursday)) - Date.parse(mondayOf(`${thursday.slice(0, 4)}-01-04`))) / (7 * 86_400_000))
}

// ── the page ────────────────────────────────────────────────────────────────

async function repositoryNames(tx: OrgTx, ids: readonly string[]): Promise<Map<string, { name: string; isGone: boolean }>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('benefit.repository_names')<{ id: string; name: string; isGone: boolean }>`
    select id::text as id, full_name as name, removed_at is not null as "isGone" from repositories where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
  return new Map(rows.map(({ id, ...n }) => [id, n]))
}

export async function report(tx: OrgTx, filters: BenefitFilters, now: Date): Promise<BenefitReport> {
  const a = await askedFor(tx, filters, now)
  const places = await placesIn(tx, a)
  const group = filters.group === undefined ? null : placeIn(places, filters.group)
  const names = await groupNames(tx)
  if (group && filters.group !== NO_GROUP && !names.has(filters.group!) && ![...places.values()].some((m) => m.has(filters.group!))) throw refused('group', 'is no group of this organisation')
  if (filters.repository && !(await repositoryNames(tx, [filters.repository])).has(filters.repository)) throw refused('repository', 'is no repository of this organisation')
  const isHidden = group !== null && group.months.length === 0 && group.leftOut > 0
  const pairs = group ? group.months.map((month) => ({ place: filters.group!, month })) : null
  const scope = await scopeOf(tx, a, pairs)
  const total = await sumsBy(tx, a, scope, tx.fragment`null::text`, kept(tx))
  const of = (madeBy: Sum['madeBy']) => total.find((s) => s.madeBy === madeBy)

  const merged = new Map((await tx.named('benefit.weeks')<{ startsOn: string; agents: number; people: number }>`
    select date_trunc('week', s.day)::date::text as "startsOn", coalesce(sum(s.merged) filter (where s.made_by = 'agent'), 0)::int as agents, coalesce(sum(s.merged) filter (where s.made_by = 'person'), 0)::int as people
    from benefit_sums s where s.org_id = ${tx.orgId} and ${scope.where} group by 1`).map((r) => [r.startsOn, r]))
  const weeks: BenefitReport['weeks'] = []
  if (!isHidden) for (let day = mondayOf(a.first); day <= a.last; day = daysLater(day, 7)) weeks.push({ startsOn: day, week: weekNumber(day), agents: merged.get(day)?.agents ?? 0, people: merged.get(day)?.people ?? 0 })

  const people = await peopleOf(tx, a, filters.group ?? 'all', ['day', 'week', 'month'])
  const choices = await tx.named('benefit.choices')<{ kind: 'group' | 'repository'; id: string; merged: number }>`
    select 'group' as kind, s.place as id, sum(s.merged)::int as merged from benefit_sums s where s.org_id = ${tx.orgId} and s.made_by = 'agent' group by 2
    union all select 'repository', s.repository_id::text, sum(s.merged)::int from benefit_sums s where s.org_id = ${tx.orgId} and s.made_by = 'agent' and s.repository_id <> ${NO_REPOSITORY}::uuid group by 2`
  const mostMerged = [...choices].sort((x, y) => y.merged - x.merged || (x.id < y.id ? -1 : 1))
  const ofAgents = new Set(mostMerged.filter((c) => c.kind === 'group').map((c) => c.id))
  const groupIds = [...new Set([...ofAgents, ...[...names].filter(([, n]) => !n.isGone).map(([id]) => id)])].filter((id) => names.has(id)).slice(0, L.choices)
  const repositoryIds = mostMerged.filter((c) => c.kind === 'repository').map((c) => c.id).slice(0, L.choices)
  const repositories = await repositoryNames(tx, [...new Set([...repositoryIds, ...(filters.repository ? [filters.repository] : [])])])

  const notRead = await tx.named('benefit.not_read')<{ name: string; problem: BenefitReport['notRead'][number]['problem']; since: Date | null; all: number }>`
    select r.full_name as name, b.problem, b.looked_at as since, count(*) over ()::int as all from benefit_repositories b join repositories r on r.org_id = b.org_id and r.id = b.repository_id
    where b.org_id = ${tx.orgId} and b.problem is not null and r.removed_at is null order by lower(r.full_name), r.id limit ${NOT_READ_NAMED}`
  const { org } = a
  return {
    from: a.from, to: a.to,
    firstMonth: org.beganOn && org.countedUntil && org.countedUntil >= org.beganOn ? monthOf(org.beganOn) : null,
    countedUntil: org.countedUntil && org.beganOn && org.countedUntil >= org.beganOn ? org.countedUntil : null,
    countedAt: org.countedAt?.toISOString() ?? null,
    isCounting: org.countedAt === null || org.askedAt !== null,
    timeZone: a.timeZone,
    group: group ? { id: filters.group!, kind: group.kind, name: filters.group === NO_GROUP ? null : (names.get(filters.group!)?.name ?? null), monthsLeftOut: group.leftOut } : null,
    repositories: scope.repositories.length,
    agents: isHidden ? null : agentNumbers(of('agent')),
    people: isHidden ? null : numbers(of('person')),
    programsMerged: isHidden ? null : (of('program')?.merged ?? 0),
    weeks,
    used: usedBy(a, people, group ? group.months : monthsIn(a)),
    settings: settingsOf(org),
    mayShowPeople: await showsPeople(tx),
    groups: groupIds.map((id) => ({ id, name: names.get(id)!.name })).sort(nameOrder),
    repositoryChoices: [...repositories].map(([id, { name }]) => ({ id, name })).sort(nameOrder),
    notRead: notRead.map(({ name, problem, since }) => ({ name, problem, since: since?.toISOString() ?? null })),
    notReadCount: notRead[0]?.all ?? 0,
  }
}

// ── the table ───────────────────────────────────────────────────────────────

const byMerged = (a: BenefitLine, b: BenefitLine): number =>
  Number(a.agents === null) - Number(b.agents === null) || (b.agents?.merged ?? 0) - (a.agents?.merged ?? 0) || (b.people?.merged ?? 0) - (a.people?.merged ?? 0) || (b.agents?.finished ?? 0) - (a.agents?.finished ?? 0) || nameOrder(a, b) || (a.key < b.key ? -1 : 1)

/** Every line. `shown` false: a list of single people that the organisation does not show. */
export async function lines(tx: OrgTx, by: BenefitBy, a: Asked): Promise<{ lines: BenefitLine[]; shown: boolean }> {
  if (by === 'person' && !(a.org.peopleShown && (await showsPeople(tx)))) return { lines: [], shown: false }
  const places = await placesIn(tx, a)
  const pairs = by === 'group' ? shownPairs(places) : a.filters.group === undefined ? null : placeIn(places, a.filters.group).months.map((month) => ({ place: a.filters.group!, month }))
  // The repositories are those of the whole question, so that the lines add up to it
  const scope = await scopeOf(tx, a, a.filters.group === undefined ? null : pairs)
  const where = by === 'group' ? { ...scope, where: tx.fragment`${filtered(tx, a, pairs)} and ${scope.where}` } : scope
  const key = {
    group: tx.fragment`s.place`, month: tx.fragment`to_char(s.day, 'YYYY-MM')`, repository: tx.fragment`s.repository_id::text`, work: tx.fragment`case when s.made_by = 'agent' then s.work end`, person: tx.fragment`s.user_id::text`,
  }[by]
  const sums = await sumsBy(tx, a, where, key, by === 'person' ? partsOf(tx, a.timeZone) : kept(tx))
  const all = new Map<string | null, Partial<Record<Sum['madeBy'], Sum>>>()
  for (const s of sums) all.set(s.key, { ...all.get(s.key), [s.madeBy]: s })
  const line = (id: string | null, o: Pick<BenefitLine, 'key' | 'kind' | 'name'> & Partial<BenefitLine>): BenefitLine => {
    const s = all.get(id)
    return { isGone: false, monthsLeftOut: 0, used: null, agents: agentNumbers(s?.agent), people: numbers(s?.person), programsMerged: s?.program?.merged ?? 0, ...o }
  }

  if (by === 'work') return { shown: true, lines: BENEFIT_WORKS.filter((w) => all.has(w)).map((w) => line(w, { key: w, kind: 'named', name: null, people: null, programsMerged: null })).sort(byMerged) }
  if (by === 'person') {
    const names = await peopleNames(tx, [...all.keys()].flatMap((id) => id ?? []))
    return {
      shown: true,
      lines: [...all.keys()].map((id) => (id === null ? line(null, { key: NO_GROUP, kind: 'none', name: null }) : line(id, { key: id, kind: 'named', name: names.get(id)?.name ?? null, isGone: names.get(id)?.isGone ?? true }))).sort(byMerged),
    }
  }
  if (by === 'repository') {
    const names = await repositoryNames(tx, [...all.keys()].flatMap((id) => (id && id !== NO_REPOSITORY ? [id] : [])))
    return {
      shown: true,
      lines: [...all.keys()].map((id) => (id === NO_REPOSITORY ? line(id, { key: NO_GROUP, kind: 'none', name: null }) : line(id, { key: id!, kind: 'named', name: names.get(id!)?.name ?? null, isGone: names.get(id!)?.isGone ?? true }))).sort(byMerged),
    }
  }
  const spans = await peopleOf(tx, a, by === 'month' ? (a.filters.group ?? 'all') : null, ['month'])
  // How many people used one is not known for a repository or a kind of work
  const isOfAll = a.filters.repository === undefined && a.filters.work === undefined
  const used = (place: string, month: string): BenefitShare | null => {
    const found = isOfAll ? spans.find((p) => p.place === place && monthOf(p.startsOn) === month) : undefined
    return found ? share(found.n, found.of) : null
  }
  if (by === 'month') {
    const of = a.filters.group ?? null
    const hidden = (month: string): Shown => (of === null ? 'shown' : (places.get(month)?.get(of) ?? 'shown'))
    return {
      shown: true,
      lines: monthsIn(a).reverse().map((month) => {
        const is = hidden(month)
        return is === 'shown' ? line(month, { key: month, kind: 'named', name: null, used: used(of ?? 'all', month) }) : { key: month, kind: is, name: null, isGone: false, monthsLeftOut: 1, used: null, agents: null, people: null, programsMerged: null }
      }),
    }
  }
  const names = await groupNames(tx)
  const every = [...new Set([...places.values()].flatMap((m) => [...m.keys()]))].filter((place) => a.filters.group === undefined || place === a.filters.group)
  return {
    shown: true,
    lines: every.flatMap((place) => {
      const { kind, months, leftOut } = placeIn(places, place)
      const named = { key: place, kind, name: place === NO_GROUP ? null : (names.get(place)?.name ?? null), isGone: place !== NO_GROUP && (names.get(place)?.isGone ?? true), monthsLeftOut: leftOut }
      if (months.length === 0) return [{ ...named, used: null, agents: null, people: null, programsMerged: null }]
      const isEmpty = !all.has(place) && !spans.some((p) => p.place === place && p.n > 0)
      return isEmpty && (named.isGone || place === NO_GROUP) ? [] : [line(place, { ...named, used: used(place, months.at(-1)!) })]
    }).sort(byMerged),
  }
}

export async function linesPage(tx: OrgTx, asked: BenefitFilters & { by: BenefitBy; q?: string | undefined; cursor?: string | undefined }, now: Date): Promise<BenefitLines> {
  const { by, q, cursor, ...filters } = asked
  const a = await askedFor(tx, filters, now)
  const all = await lines(tx, by, a)
  const words = q?.trim().toLowerCase() ?? ''
  const found = words === '' ? all.lines : all.lines.filter((l) => `${l.name ?? ''} ${by === 'month' || by === 'work' ? l.key : ''}`.toLowerCase().includes(words))
  const from = offsetOf(cursor)
  return {
    by, from: a.from, to: a.to, countedUntil: a.org.countedUntil, shown: all.shown,
    items: found.slice(from, from + L.page),
    nextCursor: found.length > from + L.page ? Buffer.from(String(from + L.page), 'utf8').toString('base64url') : null,
  }
}

function offsetOf(cursor: string | undefined): number {
  if (cursor === undefined) return 0
  const text = Buffer.from(cursor, 'base64url').toString('utf8')
  if (!/^\d{1,9}$/.test(text)) throw refused('cursor', 'is not a cursor of this list')
  return Number(text)
}

/** The table as a file: one line for each, without a number for a group that has none, and the words of the API for why. */
export function fileRows(by: BenefitBy, all: readonly BenefitLine[]): unknown[][] {
  const hours = (n: BenefitNumbers | null) => (n?.minutesToMerge == null ? '' : Math.round((n.minutesToMerge / 60) * 100) / 100)
  const five = (who: string) => [`${who}_opened`, `${who}_merged`, `${who}_hours_until_merged`, `${who}_changed_afterwards`, `${who}_changed_known_of`, `${who}_taken_back_in_${L.backDays}_days`, `${who}_taken_back_known_of`]
  const cells = (n: BenefitNumbers | null) => (n ? [n.opened, n.merged, hours(n), n.changed.n, n.changed.of, n.takenBack.n, n.takenBack.of] : Array.from({ length: 7 }, () => ''))
  return [
    [by, 'kind', 'months_left_out', 'people_who_used_it', 'of_people', ...five('agents'), 'agents_usd', 'agents_usd_for_each_merged', 'agents_threads_finished', ...five('people'), 'programs_merged'],
    ...all.map((l) => [
      l.name !== null ? csvName(l.name) : (l.kind === 'none' ? '' : by === 'person' ? '' : l.key), l.kind, l.monthsLeftOut, l.used?.n ?? '', l.used?.of ?? '',
      ...cells(l.agents), l.agents?.usd ?? '', l.agents?.usdForEach ?? '', l.agents?.finished ?? '', ...cells(l.people), l.programsMerged ?? '',
    ]),
  ]
}
