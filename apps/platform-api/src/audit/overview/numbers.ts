/**
 * The numbers above the list of the audit log (SEE-6): each is the number of rows of the list with the same filters.
 *
 * Whole days of UTC come from the counts of the days (counting.ts), and everything else from the log itself: the parts of a day at the ends of the time, the days
 * whose counts the retention has touched, and what is not counted yet. For the chart, the hours of a day of UTC that belong to another day of whoever asks are read
 * from the log and moved. Which event is where, one statement decides with one look at the database, so an event that is counted or sealed meanwhile is neither
 * missed nor counted twice.
 *
 * A filter by the target reads the log alone, because the counts do not know it: an index has the events of one target together.
 */
import type { OrgTx } from '@nexgile/db'
import { AUDIT_KINDS, AUDIT_OVERVIEW_LIMITS, type AuditKind, type AuditOverview, type AuditOverviewSums } from '@nexgile/platform-client'
import { kindOf } from '../kinds.ts'
import { type AuditFilters, matching, planWithValues } from '../search.ts'
import { countedUpTo } from './counting.ts'
import { type AskedTime, askedTime, type Pieces, piecesOf, type Span, timeBefore } from './time.ts'

interface Row {
  what: 'step' | 'action' | 'target' | 'outcome' | 'actors'
  step: number | null
  /** The action, the type of the target, the outcome, or `people` and `programs`. */
  name: string | null
  events: string
  not_well: string
}

/** Everything that is asked about a time, in one statement. */
async function count(tx: OrgTx, f: AuditFilters, { days, parts, moved }: Pieces, isAll: boolean): Promise<Row[]> {
  const known = await countedUpTo(tx)
  const all = { from: `${days[0]?.day ?? '1970-01-01'}T00:00:00Z`, to: days.length > 0 ? new Date(Date.parse(days.at(-1)!.day) + 86_400_000).toISOString() : '1970-01-01T00:00:00Z' }
  const whole = { days: days.map(({ day }) => day), steps: days.map(({ step }) => step) }
  const spans = (all: ReadonlyArray<Span & { step: number; not?: number }>) => all.map(({ from, to, step, not }) => ({ from, to, step, not }))
  return tx.named('audit.overview')<Row>`
    with place as materialized (
      select coalesce((select seq from audit_counted where org_id = ${tx.orgId}), 0) as seq,
        coalesce((select kept_from from audit_counted where org_id = ${tx.orgId}), '-infinity'::date) as kept_from
    ), whole as materialized (
      select d.day::date as day, s.step::int as step
      from jsonb_array_elements_text((${{ whole }}::jsonb)->'whole'->'days') with ordinality as d(day, n)
      join jsonb_array_elements_text((${{ whole }}::jsonb)->'whole'->'steps') with ordinality as s(step, n) using (n)
    ), counted_days as materialized (select w.day, w.step from whole w, place where w.day >= place.kept_from),
    parts as materialized (
      select p."from" as from_at, p."to" as to_at, p.step from jsonb_to_recordset((${{ parts: spans(parts) }}::jsonb)->'parts') as p("from" timestamptz, "to" timestamptz, step int)
      -- days that the retention has touched
      union all select w.day::timestamp at time zone 'UTC', (w.day + 1)::timestamp at time zone 'UTC', w.step from whole w, place where w.day < place.kept_from
    ),
    -- what the counts do not have: these parts, and what is not counted yet, sealed or not
    rest as materialized (
      select r.step, r.actor_type, r.actor_id, r.action, r.target_type, r.outcome, count(*) as events from (
        select p.step, e.actor_type, e.actor_id, e.action, coalesce(e.target_type, '') as target_type, e.outcome
        from parts p join audit_events e on e.org_id = ${tx.orgId} and e.occurred_at >= p.from_at and e.occurred_at < p.to_at
        where ${matching(tx, f)}
        union all
        select w.step, e.actor_type, e.actor_id, e.action, coalesce(e.target_type, ''), e.outcome
        from audit_events e join counted_days w on w.day = (e.occurred_at at time zone 'UTC')::date
        where e.chain_id = ${tx.orgId} and e.org_id = ${tx.orgId} and e.seq is not null and e.seq > ${known}::bigint and e.seq > (select seq from place)
          and e.occurred_at >= ${all.from}::timestamptz and e.occurred_at < ${all.to}::timestamptz and ${matching(tx, f)}
        union all
        select w.step, e.actor_type, e.actor_id, e.action, coalesce(e.target_type, ''), e.outcome
        from audit_events e join counted_days w on w.day = (e.occurred_at at time zone 'UTC')::date
        where e.chain_id = ${tx.orgId} and e.org_id = ${tx.orgId} and e.seq is null and ${matching(tx, f)}
      ) r group by 1, 2, 3, 4, 5, 6
    ), sums as materialized (
      select grouping(x.step) as no_step, grouping(x.action) as no_action, grouping(x.target_type) as no_target, grouping(x.outcome) as no_outcome,
        x.step, x.action, x.target_type, x.outcome, sum(x.events) as events, coalesce(sum(x.events) filter (where x.outcome <> 'success'), 0) as not_well
      from (
        select step, action, target_type, outcome, events from rest
        union all
        select w.step, e.action, e.target_type, e.outcome, e.events
        from counted_days w join (select d.*, null::text as actor_id, null::text as target_id from audit_day_counts d) e on e.org_id = ${tx.orgId} and e.day = w.day
        where ${f.actorId === null}::boolean and ${matching(tx, { ...f, actorId: null })}
        union all
        select w.step, e.action, e.target_type, e.outcome, e.events
        from counted_days w join (select d.*, null::text as target_id from audit_day_actors d) e on e.org_id = ${tx.orgId} and e.day = w.day and e.actor_id = ${f.actorId}::text
        where ${f.actorId !== null}::boolean and ${matching(tx, f)}
      ) x
      group by grouping sets ((x.outcome), (x.step), (x.action), (x.target_type))
    ),
    -- who: of whole months from the counts of the months, which say no more than that somebody did it
    months as materialized (
      select date_trunc('month', day)::date as month from counted_days group by 1 having count(*) = extract(day from date_trunc('month', min(day)) + interval '1 month' - interval '1 day')
    ), actors as (
      select actor_type, actor_id from rest
      union
      select e.actor_type, e.actor_id from months m join (select d.*, null::text as target_id from audit_month_actors d) e on e.org_id = ${tx.orgId} and e.month = m.month where ${matching(tx, f)}
      union
      select e.actor_type, e.actor_id from counted_days w join (select d.*, null::text as target_id from audit_day_actors d) e on e.org_id = ${tx.orgId} and e.day = w.day
      where date_trunc('month', w.day)::date not in (select month from months) and ${matching(tx, f)}
    ),
    -- whom a workspace names for what happened there (isPerson of search.ts) is a person, and the same one as at the pages
    named as materialized (
      select u.id::text as id from users u where u.id = any (array(select a.actor_id::uuid from actors a where a.actor_type = 'runner' and a.actor_id ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'))
    ),
    -- hours of a day of UTC that are another day for whoever asks: taken from the one step, given to the other
    moved as materialized (
      select m.step, m.not_step, count(*) as events, count(*) filter (where e.outcome <> 'success') as not_well
      from jsonb_to_recordset((${{ moved: spans(isAll ? moved : []) }}::jsonb)->'moved') as p("from" timestamptz, "to" timestamptz, step int, "not" int)
      cross join lateral (select p.step, p."not" as not_step) m
      join audit_events e on e.org_id = ${tx.orgId} and e.occurred_at >= p."from" and e.occurred_at < p."to"
      where ${matching(tx, f)} group by 1, 2
    )
    select 'outcome' as what, null::int as step, outcome as name, events::text as events, not_well::text as not_well from sums where no_outcome = 0
    union all
    select 'actors', null, case when actor_type = 'user' or named.id is not null then 'people' else 'programs' end, count(distinct lower(actor_id))::text, '0'
    from actors left join named on actor_type = 'runner' and named.id = lower(actor_id)
    where coalesce(actor_id, '') <> '' and actor_type in ('user', 'api_token', 'runner', 'webhook') group by 3
    union all select 'step', step, null, events::text, not_well::text from sums where no_step = 0 and ${isAll}::boolean
    union all select 'step', step, null, events::text, not_well::text from moved
    union all select 'step', not_step, null, (-events)::text, (-not_well)::text from moved
    union all select 'action', null, action, events::text, not_well::text from sums where no_action = 0 and ${isAll}::boolean
    union all select 'target', null, nullif(target_type, ''), events::text, not_well::text from sums where no_target = 0 and ${isAll}::boolean`
}

const sumOf = (rows: readonly Row[], what: Row['what'], name?: string): number =>
  rows.reduce((sum, row) => (row.what === what && (name === undefined || row.name === name) ? sum + Number(row.events) : sum), 0)

const sums = (rows: readonly Row[]): AuditOverviewSums => ({
  events: sumOf(rows, 'outcome'), denied: sumOf(rows, 'outcome', 'denied'), failed: sumOf(rows, 'outcome', 'failure'),
  people: sumOf(rows, 'actors', 'people'), programs: sumOf(rows, 'actors', 'programs'),
})

/** The counts of the days know no target: with one in the filters, the whole time comes from the log. */
const pieces = (f: AuditFilters, steps: readonly Span[]): Pieces => (f.targetId === null ? piecesOf(steps) : { days: [], parts: steps.map((span, step) => ({ ...span, step })), moved: [] })

const largestFirst = (a: { events: number }, b: { events: number }): number => b.events - a.events

export interface Asked {
  filters: AuditFilters & { to: string }
  timeZone: string
  now: Date
  /** For how many days events are kept. */
  keptDays: number
}

/** The time before, or null: the organisation is younger than that, or its events of then are not kept any more. */
async function comparable(tx: OrgTx, time: AskedTime, { now, keptDays }: Asked): Promise<Span | null> {
  const before = timeBefore(time, time.timeZone, now)
  if (before.from.getTime() < now.getTime() - keptDays * 86_400_000) return null
  const [org] = await tx.named('audit.overview_org')<{ made: Date }>`select created_at as made from organizations where id = ${tx.orgId}`
  return org && org.made <= before.from ? before : null
}

export async function readOverview(tx: OrgTx, asked: Asked): Promise<AuditOverview> {
  const { filters: f, timeZone } = asked
  await planWithValues(tx)
  const time = askedTime({ from: new Date(f.from), to: new Date(f.to) }, timeZone)
  const rows = await count(tx, f, pieces(f, time.steps), true)
  const span = await comparable(tx, time, asked)
  const before = span && { from: span.from.toISOString(), to: span.to.toISOString(), sums: sums(await count(tx, f, pieces(f, [span]), false)) }

  const kinds = new Map<AuditKind, number>()
  for (const { what, name, events } of rows) if (what === 'action') kinds.set(kindOf(name!), (kinds.get(kindOf(name!)) ?? 0) + Number(events))
  const targets = rows.flatMap(({ what, name, events }) => (what === 'target' ? [{ type: name, events: Number(events) }] : [])).sort((a, b) => largestFirst(a, b) || (a.type ?? '').localeCompare(b.type ?? ''))
  // one that is left over gets the last line, and no line "1 other"
  const shown = targets.length > AUDIT_OVERVIEW_LIMITS.targets ? targets.slice(0, AUDIT_OVERVIEW_LIMITS.targets - 1) : targets
  const others = targets.slice(shown.length)
  const steps = time.steps.map(() => ({ events: 0, notWell: 0 }))
  for (const { what, step, events, not_well } of rows) {
    if (what !== 'step') continue
    steps[step!]!.events += Number(events)
    steps[step!]!.notWell += Number(not_well)
  }
  return {
    from: time.from.toISOString(), to: time.to.toISOString(), timeZone, sums: sums(rows), before, step: time.step,
    times: time.steps.map(({ from, to }, step) => ({ from: from.toISOString(), to: to.toISOString(), ...steps[step]! })),
    kinds: AUDIT_KINDS.flatMap((kind) => (kinds.has(kind) ? [{ kind, events: kinds.get(kind)! }] : [])).sort(largestFirst),
    targets: shown, otherTargets: { types: others.length, events: others.reduce((sum, { events }) => sum + events, 0) },
  }
}
