/** What the list of the changes has in a time, in numbers, and what the record of the area knows for "Worth a look" (SEE-6, docs/agents/audit-overview.md). */
import { lookedForIn } from '@nexgile/agent-spec/signs'
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import type { Json } from '../contracts/index.ts'
import { isCalled } from './called.ts'
import { all, type AreaTx, one, pageSize, partOf, sqlOf } from './internal.ts'

/**
 * What became of a change that somebody wanted. `new`: another value. `back`: the value of an earlier change again. `file`: what the settings file says holds
 * again. `refused`: another administrator said no. `outdated`: the setting was changed before anybody had decided about it. One that somebody took back
 * themselves, or that still waits, is none of these.
 */
export const CHANGE_RESULTS = ['new', 'back', 'file', 'refused', 'outdated'] as const
export type ChangeResult = (typeof CHANGE_RESULTS)[number]
export const isDone = (result: ChangeResult): boolean => result !== 'refused' && result !== 'outdated'

/** Which changes. Without a time, all that there ever were. */
export interface WhichChanges {
  from?: Date
  to?: Date
  /** A part of the name of a setting, of a reason, or of the name or the address of a person. */
  search?: string
  name?: string
  /** Whoever made it, and whoever agreed to it. */
  person?: string
  result?: ChangeResult
}

/** The changes that are done, as `s`, that this asks for. */
export function changesWhere(tx: AreaTx, { from, to, search, name, person, result }: WhichChanges): SqlFragment {
  const part = partOf(tx)
  const done = result === undefined ? part`` : result === 'back' ? part`and s.back_to > 0` : result === 'file' ? part`and s.value is null` : result === 'new' ? part`and s.value is not null and s.back_to is null` : part`and false`
  return part`s.area_id = ${tx.area} ${from === undefined ? part`` : part`and s.at >= ${from}`} ${to === undefined ? part`` : part`and s.at < ${to}`} ${name === undefined ? part`` : part`and s.name = ${name}`}
    ${person === undefined ? part`` : part`and ${person} in (s.by_id, s.approved_by)`} ${searchWhere(tx, search, { second: part`s.approved_by` })} ${done}`
}

/** Those that were not done, as `s`. */
function endedWhere(tx: AreaTx, { from, to, search, name, person, result }: WhichChanges): SqlFragment {
  const part = partOf(tx)
  const states = result === undefined ? part`s.state in ('refused', 'outdated')` : isDone(result) ? part`false` : part`s.state = ${result}`
  return part`s.area_id = ${tx.area} and ${states} ${from === undefined ? part`` : part`and s.decided_at >= ${from}`} ${to === undefined ? part`` : part`and s.decided_at < ${to}`}
    ${name === undefined ? part`` : part`and s.name = ${name}`} ${person === undefined ? part`` : part`and s.by_id = ${person}`} ${searchWhere(tx, search, { second: part`s.decided_by`, answer: part`s.decided_reason` })}`
}

/** `second`: whoever said yes or no to it. `answer`: what they wrote. */
function searchWhere(tx: AreaTx, search: string | undefined, { second, answer }: { second: SqlFragment; answer?: SqlFragment }): SqlFragment {
  const part = partOf(tx)
  if (search === undefined) return part``
  const pattern = lookedForIn(search)
  return part`and (s.name ~ ${pattern} or s.reason ~ ${pattern} ${answer === undefined ? part`` : part`or ${answer} ~ ${pattern}`}
    or exists (select 1 from people p where p.id in (s.by_id, ${second}) and ${isCalled(tx, search)}))`
}

export interface EndedProposal {
  id: string
  name: string
  result: 'refused' | 'outdated'
  by: string
  /** When it was proposed, and why. */
  at: Date
  reason: string
  /** Null: nobody decided, the change before it did. */
  decidedBy: string | null
  decidedAt: Date
  decidedReason: string | null
}

/** What somebody wanted to change and was not done, the newest decision first. `before`: go on behind this one. */
export async function listEndedProposals(tx: AreaTx, which: WhichChanges, { before, limit }: { before?: { at: Date; id: string }; limit?: number } = {}): Promise<EndedProposal[]> {
  const part = partOf(tx)
  return all(await sqlOf(tx)<EndedProposal>`
    select s.id, s.name, s.state as result, s.by_id as by, s.at, s.reason, s.decided_by as "decidedBy", s.decided_at as "decidedAt", s.decided_reason as "decidedReason"
    from area_setting_proposals s where ${endedWhere(tx, which)} ${before === undefined ? part`` : part`and (s.decided_at, s.id) < (${before.at}::timestamptz, ${before.id}::text)`}
    order by s.decided_at desc, s.id desc limit ${pageSize(limit, 501)}`)
}

export interface ChangeSums {
  /** All that were done and all that were not. */
  all: number
  refused: number
  outdated: number
  /** Whoever wanted one, or agreed to one. */
  people: number
  settings: number
}
export interface ChangeCounts {
  sums: ChangeSums
  /** `2027-01-31` in the time zone of the area. Only days with one. */
  days: Array<{ day: string; all: number; notDone: number }>
  results: Array<{ result: ChangeResult; count: number }>
  /** The most changed first. */
  names: Array<{ name: string; count: number }>
}

const BOTH = (tx: AreaTx, which: WhichChanges): SqlFragment => partOf(tx)`
  select s.at, case when s.back_to > 0 then 'back' when s.value is null then 'file' else 'new' end as result, s.name, s.by_id as person, s.approved_by as second from area_settings s where ${changesWhere(tx, which)}
  union all select s.decided_at, s.state, s.name, s.by_id, null from area_setting_proposals s where ${endedWhere(tx, which)}`
const SUMS = (tx: AreaTx): SqlFragment => partOf(tx)`
  select count(*) as "all", count(*) filter (where result = 'refused') as refused, count(*) filter (where result = 'outdated') as outdated, count(distinct name) as settings,
    (select count(distinct x.id) from (select person as id from found union all select second from found where second is not null) x) as people from found`

/** Each number is the number of lines of the list with the same filters. */
export async function countChanges(tx: AreaTx, which: WhichChanges, timeZone: string): Promise<ChangeCounts> {
  const row = one(await sqlOf(tx)<{ counts: string }>`
    with found as materialized (${BOTH(tx, which)})
    select json_build_object('sums', (select row_to_json(x) from (${SUMS(tx)}) x),
      'days', (select coalesce(json_agg(x order by x.day), '[]') from (select to_char(at at time zone ${timeZone}, 'YYYY-MM-DD') as day, count(*) as "all", count(*) filter (where result in ('refused', 'outdated')) as "notDone" from found group by 1) x),
      'results', (select coalesce(json_agg(x order by x.count desc, x.result), '[]') from (select result, count(*) as count from found group by 1) x),
      'names', (select coalesce(json_agg(x order by x.count desc, x.name), '[]') from (select name, count(*) as count from found group by 1) x))::text as counts`)!
  return JSON.parse(row.counts) as ChangeCounts
}

export async function sumChanges(tx: AreaTx, which: WhichChanges): Promise<ChangeSums> {
  const row = one(await sqlOf(tx)<{ sums: string }>`with found as materialized (${BOTH(tx, which)}) select row_to_json(x)::text as sums from (${SUMS(tx)}) x`)!
  return JSON.parse(row.sums) as ChangeSums
}

export interface RefusedCaller {
  kind: 'person' | 'access_key'
  id: string
}
/** One more request that this caller may not make. What is older than `before` goes when a new day begins for them. */
export async function noteRefusedRequest(tx: AreaTx, { kind, id }: RefusedCaller, { day, at, before }: { day: string; at: Date; before: string }): Promise<void> {
  const row = one(await sqlOf(tx)<{ requests: number }>`
    insert into refused_requests (area_id, day, caller_kind, caller_id, requests, first_at, last_at) values (${tx.area}, ${day}::date, ${kind}, ${id}, 1, ${at}, ${at})
    on conflict (area_id, day, caller_kind, caller_id) do update set requests = refused_requests.requests + 1, last_at = greatest(refused_requests.last_at, excluded.last_at) returning requests`)
  if (row?.requests === 1) await sqlOf(tx)`delete from refused_requests where area_id = ${tx.area} and day < ${before}::date`
}

/** Of one day, by the time zone of the area. */
export interface ActorDay {
  kind: RefusedCaller['kind']
  id: string
  day: string
  count: number
  from: Date
  until: Date
}

/** Requests of people and of programs that were refused, by day. */
export async function listRefusedRequests(tx: AreaTx, { from, to }: { from: string; to: string }): Promise<ActorDay[]> {
  return all(await sqlOf(tx)<ActorDay>`
    select caller_kind as kind, caller_id as id, to_char(day, 'YYYY-MM-DD') as day, requests as count, first_at as "from", last_at as until from refused_requests where area_id = ${tx.area} and day >= ${from}::date and day <= ${to}::date`)
}

/** Changes of people that another administrator refused, by the day of the decision. */
export async function listRefusedDays(tx: AreaTx, { from, to }: { from: Date; to: Date }, timeZone: string): Promise<ActorDay[]> {
  return all(await sqlOf(tx)<ActorDay>`
    select 'person' as kind, by_id as id, to_char(decided_at at time zone ${timeZone}, 'YYYY-MM-DD') as day, count(*)::int as count, min(decided_at) as "from", max(decided_at) as until
    from area_setting_proposals where area_id = ${tx.area} and state = 'refused' and decided_at >= ${from} and decided_at < ${to} group by 2, 3`)
}

/** Nights in which people did something of these types. A night counts for the day on which it began, and `hours` says when it begins and ends. */
export async function listNightWork(tx: AreaTx, { from, to }: { from: Date; to: Date }, types: readonly string[], hours: { from: number; until: number }, timeZone: string): Promise<ActorDay[]> {
  return all(await sqlOf(tx)<ActorDay>`
    select 'person' as kind, e.actor_id as id, to_char((e.at at time zone ${timeZone}) - make_interval(hours => ${hours.until}), 'YYYY-MM-DD') as day, count(*)::int as count, min(e.at) as "from", max(e.at) as until
    from jsonb_array_elements_text(${JSON.stringify(types)}::text::jsonb) t(type) join area_events e on e.area_id = ${tx.area} and e.type = t.type and e.at >= ${from} and e.at < ${to}
    where e.actor_kind = 'person' and (extract(hour from e.at at time zone ${timeZone}) >= ${hours.from} or extract(hour from e.at at time zone ${timeZone}) < ${hours.until})
    group by 2, 3`)
}

/** Since when a system that gets the record of the runs and of the area has not taken what waits for it. Only those with something that is older than `than`. */
export async function listWaitingReceivers(tx: AreaTx, than: Date): Promise<Array<{ receiver: string; since: Date }>> {
  return all(await sqlOf(tx)<{ receiver: string; since: Date }>`
    select r.name as receiver, u.at as since from receivers r cross join lateral (select at from unsent_events u where u.area_id = ${tx.area} and u.receiver = r.name order by u.id limit 1) u
    where u.at < ${than} order by r.name`)
}

export interface PlainEvent {
  number: number
  at: Date
  type: string
  actor: { kind: 'person' | 'access_key' | 'system'; id: string | null }
  details: { [name: string]: Json }
}
/** The events of these types from a moment on, the oldest first, as `listAreaChanges` without the names. */
export async function listEventsFrom(tx: AreaTx, from: Date, types: readonly string[], limit = 5000): Promise<PlainEvent[]> {
  const rows = all(await sqlOf(tx)<Omit<PlainEvent, 'actor' | 'details'> & { kind: PlainEvent['actor']['kind']; id: string | null; details: string }>`
    select e.number, e.at, e.type, e.actor_kind as kind, e.actor_id as id, e.details::text as details
    from jsonb_array_elements_text(${JSON.stringify(types)}::text::jsonb) t(type) join area_events e on e.area_id = ${tx.area} and e.type = t.type and e.at >= ${from} order by e.number desc limit ${limit}`)
  return rows.reverse().map(({ kind, id, details, ...row }) => ({ ...row, actor: { kind, id }, details: JSON.parse(details) as PlainEvent['details'] }))
}

/** The names of people and of access keys, by `person:<id>` and `access_key:<id>`. Whoever is gone is missing. */
export async function namesOfActors(tx: AreaTx, actors: readonly RefusedCaller[]): Promise<Map<string, string>> {
  const idsOf = (kind: RefusedCaller['kind']) => JSON.stringify([...new Set(actors.filter((one) => one.kind === kind).map(({ id }) => id))])
  const rows = await sqlOf(tx)<{ key: string; name: string }>`
    select 'person:' || p.id as key, shown_name(p) as name from people p where p.id = any(array(select jsonb_array_elements_text(${idsOf('person')}::text::jsonb))) and p.name <> ''
    union all select 'access_key:' || k.id, k.name from access_keys k where k.area_id = ${tx.area} and k.id = any(array(select jsonb_array_elements_text(${idsOf('access_key')}::text::jsonb)))`
  return new Map(all(rows).map(({ key, name }) => [key, name]))
}
