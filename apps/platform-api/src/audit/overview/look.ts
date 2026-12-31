/**
 * "Worth a look" (SEE-6): reads what the rules of unusual.ts need, and puts names to what they find. Days and nights are those of the organisation's time zone, so
 * that everybody sees the same, and a finding keeps its id: `<kind>:<subject>:<milliseconds>`.
 */
import type { OrgTx } from '@nexgile/db'
import { AUDIT_OVERVIEW_LIMITS, type AuditActorTypeName, type AuditLook, type AuditLookKind, type AuditLooks, firstLooks } from '@nexgile/platform-client'
import { AUDIT_ACTIONS } from '../catalogue.ts'
import { displayNames, nameOf, planWithValues, tokenNames } from '../search.ts'
import { CHANGE_ACTIONS, countedUpTo, countriesOf } from './counting.ts'
import { givenBy, WIDENING_ACTIONS } from './rights.ts'
import {
  FEWEST_REFUSALS, FIRST_DAYS, givenRights, type GivenRight, newCountries, type PersonDay, type Reader, REFUSALS_ABOVE_USUAL, stoppedReaders, USUAL_DAYS, USUAL_NIGHTS,
} from './unusual.ts'
import type { Span } from './time.ts'

const DAY_MS = 86_400_000
/** The night, by the clock of the organisation: from 23:00 until 5:00. It belongs to the day on which it began. */
const NIGHT = { from: 23, until: 5 } as const

/** Data that leaves the platform as a file. One file of a project that somebody opens is none. */
const EXPORTS: readonly string[] = Object.keys(AUDIT_ACTIONS).filter((action) =>
  /[._]exported$|^specs\.repo\.(combined_)?downloaded$|^privacy\.export_downloaded$|^studio\.(hosted\.(export|keys)_taken|version\.downloaded)$|^studio\.rules\.report_saved$/.test(action))

/** Rights that were given in a time: of more, the page shows the newest anyway. */
const MOST_RIGHTS = 10_000

const list = (values: readonly string[]): string => `{${values.join(',')}}`

/**
 * The days on which a person was refused more often than usual, and the nights in which one changed something who does not usually work then. The four weeks
 * before each day are compared in the database: of a large organisation it would else send every day of everybody. `made`: when the organisation began.
 */
async function unusualDays(tx: OrgTx, { from, to }: Span, timeZone: string, made: Date): Promise<{ refusals: PersonDay[]; nights: PersonDay[] }> {
  const known = await countedUpTo(tx)
  const isNight = (at: ReturnType<typeof tx.fragment>) => tx.fragment`(extract(hour from ${at} at time zone ${timeZone}) >= ${NIGHT.from} or extract(hour from ${at} at time zone ${timeZone}) < ${NIGHT.until})`
  const before = tx.fragment`partition by person_id order by day range between make_interval(days => ${USUAL_DAYS}) preceding and interval '1 day' preceding`
  const rows = await tx.named('audit.look_people')<PersonDay & { what: 'refusals' | 'nights' }>`
    with place as materialized (select coalesce((select seq from audit_counted where org_id = ${tx.orgId}), 0) as seq),
    quarters as materialized (
      select q.person_id, q.at, q.changes, q.refusals from audit_person_quarters q where q.org_id = ${tx.orgId} and q.at >= ${from} and q.at < ${to} and (q.refusals > 0 or ${isNight(tx.fragment`q.at`)})
      union all
      select e.actor_id, date_bin('15 minutes', e.occurred_at, 'epoch'), (e.outcome = 'success')::int, (e.outcome = 'denied')::int
      from audit_events e
      where e.chain_id = ${tx.orgId} and e.org_id = ${tx.orgId} and e.seq is not null and e.seq > ${known}::bigint and e.seq > (select seq from place) and e.occurred_at >= ${from} and e.occurred_at < ${to}
        and e.actor_type = 'user' and e.actor_id is not null and (e.outcome = 'denied' or e.outcome = 'success' and e.action = any(${list(CHANGE_ACTIONS)}::text[]))
      union all
      select e.actor_id, date_bin('15 minutes', e.occurred_at, 'epoch'), (e.outcome = 'success')::int, (e.outcome = 'denied')::int
      from audit_events e
      where e.chain_id = ${tx.orgId} and e.org_id = ${tx.orgId} and e.seq is null and e.occurred_at >= ${from} and e.occurred_at < ${to}
        and e.actor_type = 'user' and e.actor_id is not null and (e.outcome = 'denied' or e.outcome = 'success' and e.action = any(${list(CHANGE_ACTIONS)}::text[]))
    ), local as (select *, at at time zone ${timeZone} as clock, ${isNight(tx.fragment`at`)} as is_night from quarters),
    refused as (select person_id, clock::date as day, sum(refusals)::int as count, min(at) as "from", max(at) + interval '15 minutes' as until from local where refusals > 0 group by 1, 2),
    at_night as (
      select person_id, (clock - make_interval(hours => ${NIGHT.until}))::date as day, sum(changes)::int as count, min(at) as "from", max(at) + interval '15 minutes' as until
      from local where changes > 0 and is_night group by 1, 2
    )
    select 'refusals' as what, person_id as person, to_char(day, 'YYYY-MM-DD') as day, count, "from", until, usual
    from (select *, coalesce(max(count) over (${before}), 0) as usual from refused) r where count >= ${FEWEST_REFUSALS} and count > usual * ${REFUSALS_ABOVE_USUAL}
    union all
    select 'nights', person_id, to_char(day, 'YYYY-MM-DD'), count, "from", until, 0
    from (select *, count(*) over (${before}) as nights from at_night) n where nights < ${USUAL_NIGHTS} and "from" >= ${new Date(made.getTime() + FIRST_DAYS * DAY_MS)}`
  const of = (what: 'refusals' | 'nights') => rows.filter((row) => row.what === what)
  return { refusals: of('refusals'), nights: of('nights') }
}

async function countries(tx: OrgTx) {
  const known = await countedUpTo(tx)
  const counted = await tx.named('audit.look_countries')<{ person: string; country: string; first: Date }>`
    select person_id as person, country, first_at as first from audit_person_countries where org_id = ${tx.orgId}`
  const rest = await tx.named('audit.look_addresses')<{ person: string; address: string; first: Date; last: Date }>`
    with place as materialized (select coalesce((select seq from audit_counted where org_id = ${tx.orgId}), 0) as seq)
    select e.actor_id as person, host(e.ip) as address, min(e.occurred_at) as first, max(e.occurred_at) as last from (
      select actor_id, ip, occurred_at from audit_events
      where chain_id = ${tx.orgId} and org_id = ${tx.orgId} and seq is not null and seq > ${known}::bigint and seq > (select seq from place) and actor_type = 'user' and actor_id is not null and ip is not null
      union all
      select actor_id, ip, occurred_at from audit_events where chain_id = ${tx.orgId} and org_id = ${tx.orgId} and seq is null and actor_type = 'user' and actor_id is not null and ip is not null
    ) e group by 1, 2`
  const all = new Map<string, { person: string; country: string; first: Date }>()
  for (const one of [...counted, ...countriesOf(rest)]) {
    const key = `${one.person} ${one.country}`
    if (!all.has(key) || one.first < all.get(key)!.first) all.set(key, one)
  }
  return [...all.values()]
}

interface Taken {
  type: AuditActorTypeName
  actor: string
  at: Date
  /** `2026-12-31` in the time zone of the organisation. */
  day: string
  /** The first one of that day. */
  action: string
}
/** The days on which somebody took data out who had taken out none in the four weeks before. */
const unusualExports = (tx: OrgTx, { from, to }: Span, timeZone: string) => tx.named('audit.look_exports')<Taken & { count: number }>`
  select type, actor, to_char(day, 'YYYY-MM-DD') as day, count, at, action from (
    select *, lag(day) over (partition by type, actor order by day) as before from (
      select e.actor_type as type, coalesce(e.actor_id, '') as actor, (e.occurred_at at time zone ${timeZone})::date as day, count(*)::int as count,
        min(e.occurred_at) as at, (array_agg(e.action order by e.occurred_at))[1] as action
      from audit_events e
      where e.org_id = ${tx.orgId} and e.action = any(${list(EXPORTS)}::text[]) and e.outcome = 'success' and e.occurred_at >= ${from} and e.occurred_at < ${to}
      group by 1, 2, 3
    ) days
  ) x where before is null or day - before > ${USUAL_DAYS}`

/** The newest events of some actions that went well, in the days of the organisation. */
async function eventsOf(tx: OrgTx, actions: readonly string[], { from, to }: Span, timeZone: string) {
  return tx.named('audit.look_events')<Taken & { id: string; target: string | null; details: Record<string, unknown> | null }>`
    select e.id, e.actor_type as type, coalesce(e.actor_id, '') as actor, e.occurred_at as at, to_char(e.occurred_at at time zone ${timeZone}, 'YYYY-MM-DD') as day,
      e.action, e.target_id as target, e.details
    from audit_events e
    where e.org_id = ${tx.orgId} and e.action = any(${list(actions)}::text[]) and e.outcome = 'success' and e.occurred_at >= ${from} and e.occurred_at < ${to}
    order by e.occurred_at desc limit ${MOST_RIGHTS}`
}

const restedTokens = (tx: OrgTx, { from, to }: Span) => tx.named('audit.look_tokens')<{ id: string; last: Date; until: Date }>`
  select id::text as id, rested_from as last, rested_until as until from api_tokens where org_id = ${tx.orgId} and rested_until >= ${from} and rested_until < ${to}
  union all
  select id::text, rested_from, rested_until from ended_api_tokens where org_id = ${tx.orgId} and rested_until >= ${from} and rested_until < ${to}`

const readers = (tx: OrgTx) => tx.named('audit.look_readers')<Reader>`
  select token_id::text as token, last_at as last, calls::int as calls, usual_seconds as "usualSeconds", away_from as "awayFrom", away_until as "awayUntil" from audit_readers where org_id = ${tx.orgId}`

/** The time zone of the organisation, as in its general settings, and when it was made. */
async function orgOf(tx: OrgTx): Promise<{ timeZone: string; made: Date }> {
  const [org] = await tx.named('audit.look_org')<{ zone: string | null; made: Date }>`select settings->>'timeZone' as zone, created_at as made from organizations where id = ${tx.orgId}`
  return { timeZone: org?.zone ?? 'UTC', made: org?.made ?? new Date(0) }
}

type Who = { type: AuditActorTypeName; id: string }
/** `count`: how much there is of it, which tells whether there is far more than when somebody saw it. */
interface Found {
  id: string
  at: Date
  count: number
  look: (named: (who: Who) => { type: AuditActorTypeName; id: string; name: string | null }) => { kind: AuditLookKind } & Record<string, unknown>
  who: Who[]
}

async function find(tx: OrgTx, time: Span, { timeZone, made }: Awaited<ReturnType<typeof orgOf>>, now: Date): Promise<Found[]> {
  // a day at either end counts as a whole
  const wide = { from: new Date(time.from.getTime() - (USUAL_DAYS + 1) * DAY_MS), to: new Date(time.to.getTime() + DAY_MS) }
  const user = (id: string): Who => ({ type: 'user', id })
  const token = (id: string): Who => ({ type: 'api_token', id })
  const found: Found[] = []
  /** `until`: something that goes on is of the time also when it began before. */
  const add = (kind: AuditLookKind, { subject, at, count }: { subject: string; at: Date; count: number }, who: Who[], look: Found['look'], until = at) => {
    if (until >= time.from && at < time.to) found.push({ id: `${kind}:${subject}:${at.getTime()}`, at, count, who, look })
  }
  const { refusals, nights } = await unusualDays(tx, wide, timeZone, made)
  for (const { person, day, count, from: at, usual } of refusals) add('refusals', { subject: person, at, count }, [user(person)], (named) => ({ kind: 'refusals', who: named(user(person)), day, count, usual }))
  for (const { person, day, count, from: at, until } of nights) {
    add('night', { subject: person, at, count }, [user(person)], (named) => ({ kind: 'night', who: named(user(person)), day, until: until.toISOString(), count }))
  }
  for (const one of newCountries(await countries(tx))) add('country', one, [user(one.subject)], (named) => ({ kind: 'country', who: named(user(one.subject)), ...one.facts }))
  for (const { id, last, until } of await restedTokens(tx, time)) {
    add('token', { subject: id, at: until, count: 1 }, [token(id)], (named) => ({ kind: 'token', who: named(token(id)), last: last.toISOString(), days: Math.floor((until.getTime() - last.getTime()) / DAY_MS) }))
  }
  const given = (await eventsOf(tx, WIDENING_ACTIONS, { from: new Date(time.from.getTime() - DAY_MS), to: wide.to }, timeZone)).flatMap(({ id, type, actor, at, day, action, target, details }): GivenRight[] => {
    const right = givenBy(action, details ?? {}, target)
    return right ? [{ id, at, day, action, ...right, type, actor: actor || null }] : []
  })
  for (const one of givenRights(given)) {
    const { type, actor, to, right, action } = one.facts
    const by = actor === null ? null : { type, id: actor }
    add('rights', one, [...(by ? [by] : []), ...(to ? [user(to)] : [])], (named) => ({
      kind: 'rights', right, to: to === null ? null : { id: to, name: named(user(to)).name }, by: by && named(by), action, count: one.count,
    }))
  }
  for (const { type, actor, at, day, action, count } of await unusualExports(tx, wide, timeZone)) {
    const who: Who = { type, id: actor }
    add('export', { subject: actor || type, at, count }, [who], (named) => ({ kind: 'export', who: named(who), day, action, count }))
  }
  for (const one of stoppedReaders(await readers(tx), now)) {
    add('sending', one, [token(one.subject)], (named) => ({ kind: 'sending', who: named(token(one.subject)), until: one.facts.until?.toISOString() ?? null, usualSeconds: Math.round(one.facts.usualSeconds) }), one.facts.until ?? now)
  }
  return found
}

interface Seen {
  look: string
  note: string
  by: string | null
  at: Date
  count: number
}
/** There is so much more of it since that it is news again: 34 refusals that somebody saw, and 300 now. */
const isStale = (seen: Seen, count: number): boolean => count > seen.count * 2

async function shown(tx: OrgTx, found: readonly Found[]): Promise<AuditLook[]> {
  const seen = new Map((found.length === 0 ? [] : await tx.named('audit.look_seen')<Seen>`
    select look, note, seen_by::text as by, seen_at as at, count from audit_looks_seen
    where org_id = ${tx.orgId} and look = any(array(select jsonb_array_elements_text((${{ looks: found.map(({ id }) => id) }}::jsonb)->'looks')))`).map((one) => [one.look, one]))
  const actors = [...found.flatMap(({ who }) => who), ...[...seen.values()].flatMap(({ by }) => (by === null ? [] : [{ type: 'user' as const, id: by }]))].map(({ type, id }) => ({ actor_type: type, actor_id: id }))
  const [people, tokens] = [await displayNames(tx, actors), await tokenNames(tx, actors)]
  const named = ({ type, id }: Who) => ({ type, id, name: type === 'api_token' ? (tokens.get(id.toLowerCase())?.name ?? null) : nameOf(people, { actor_type: type, actor_id: id }) })
  return found.map(({ id, at, count, look }) => {
    const one = seen.get(id)
    const isSeen = one !== undefined && !isStale(one, count)
    return { id, at: at.toISOString(), seen: isSeen ? { by: one.by === null ? null : { id: one.by, name: named({ type: 'user', id: one.by }).name }, at: one.at.toISOString(), note: one.note } : null, ...look(named) } as AuditLook
  })
}

/** Of each kind the newest, then of each kind the second: a night in which everybody worked hides no refusals. */
export function inTurn(looks: readonly AuditLook[]): AuditLook[] {
  const turns = new Map<string, number>()
  return looks
    .toSorted((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
    .map((look) => {
      const turn = turns.get(look.kind) ?? 0
      turns.set(look.kind, turn + 1)
      return { look, turn }
    })
    .toSorted((a, b) => a.turn - b.turn)
    .map(({ look }) => look)
}

export async function readLooks(tx: OrgTx, asked: Span, now: Date): Promise<AuditLooks> {
  await planWithValues(tx)
  const to = asked.to > now ? now : asked.to
  const earliest = new Date(to.getTime() - AUDIT_OVERVIEW_LIMITS.lookDays * DAY_MS)
  const time = { from: asked.from > earliest ? asked.from : earliest, to: asked.to }
  const org = await orgOf(tx)
  const items = inTurn(await shown(tx, await find(tx, time, org, now)))
  return { timeZone: org.timeZone, from: time.from.toISOString(), to: time.to.toISOString(), items: firstLooks(items, AUDIT_OVERVIEW_LIMITS.looks), more: Math.max(0, items.length - AUDIT_OVERVIEW_LIMITS.looks) }
}

/** One of them, by its id. Null: there is no such thing in the log. */
export async function oneLook(tx: OrgTx, id: string, now: Date): Promise<{ look: AuditLook; at: Date; count: number } | null> {
  const at = Number(/:(\d{1,16})$/.exec(id)?.[1] ?? Number.NaN)
  if (!Number.isFinite(at) || at > now.getTime() + DAY_MS) return null
  await planWithValues(tx)
  const found = (await find(tx, { from: new Date(at), to: new Date(at + 1) }, await orgOf(tx), now)).find((one) => one.id === id)
  return found ? { look: (await shown(tx, [found]))[0]!, at: found.at, count: found.count } : null
}
