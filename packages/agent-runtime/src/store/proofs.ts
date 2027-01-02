/**
 * What the record of an area holds that proves the rules of the ready sets for standards (GRD-1, docs/agents/rules-for-laws.md): how many events of a kind
 * there were in a time, which of them were an exception, and how the people and the keys of the area stand now. Numbers and days are for Studio; the list
 * of the exceptions with their runs is for the Console alone.
 */
import { type AreaFactId, hasExceptions, PROOF_IDS, PROOFS, type ProofId, type ProofWithExceptions, type RequestsOfDay } from '@nexgile/agent-spec/content-rules'
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import type { Json } from '../contracts/index.ts'
import { all, type AreaTx, one, pageSize, partOf, sqlOf } from './internal.ts'
import { requestsOfDay } from './person-requests.ts'

/** From the first moment of a time to the first moment after it. */
export interface Span {
  from: Date
  to: Date
}

/**
 * The events that are an exception, as `kind, at, run_id, number, about`: something did not work as the rule says. `number`: of the event, in the record of its
 * run or, without a run, in that of the area.
 */
function exceptionsIn(tx: AreaTx, { from, to }: Span): Readonly<Record<ProofWithExceptions, SqlFragment>> {
  const part = partOf(tx)
  const inTime = (at: SqlFragment): SqlFragment => part`${at} >= ${from} and ${at} < ${to}`
  const events = (type: string): SqlFragment => part`run_events e where e.area_id = ${tx.area} and e.type = ${type} and ${inTime(part`e.at`)}`
  const ofArea = (type: string): SqlFragment => part`area_events e where e.area_id = ${tx.area} and e.type = ${type} and ${inTime(part`e.at`)}`
  return {
    // what could not be looked at went on all the same
    texts: part`select 'texts' as kind, e.at, e.run_id, e.number, e.details -> 'gaps' as about from ${events('content.checked')}
      and e.details ->> 'verdict' <> 'refuse' and jsonb_typeof(e.details -> 'gaps') = 'array' and e.details -> 'gaps' <> '[]'`,
    // a person was asked, and it was done without their yes. The table finds the few actions that somebody was asked about, and the record says what happened
    approvals: part`select 'approvals' as kind, e.at, e.run_id, e.number, e.details -> 'requestKey' as about from ${events('action.done')}
      and exists (select from approvals a where a.area_id = e.area_id and a.run_id = e.run_id and a.request_key = e.details ->> 'requestKey')
      and not exists (select from run_events y where y.area_id = e.area_id and y.run_id = e.run_id and y.type = 'approval.decided' and y.details ->> 'requestKey' = e.details ->> 'requestKey' and y.details ->> 'result' = 'given' and y.number < e.number)`,
    // nobody knew whether it has happened
    faults: part`select 'faults' as kind, e.at, e.run_id, e.number, e.details -> 'requestKey' as about from ${events('action.unknown')}`,
    // without tests that say yes to it here
    releases: part`select 'releases' as kind, e.at, null::text as run_id, e.number, jsonb_build_object('package', e.details -> 'package', 'version', e.details -> 'version', 'tests', e.details -> 'tests') as about
      from ${ofArea('release.activated')} and e.details ? 'tests'`,
    // no person stands beside it
    settings: part`select 'settings' as kind, e.at, null::text as run_id, e.number, e.details -> 'changed' as about from ${ofArea('settings_file.changed')}`,
    lists: part`select 'lists' as kind, t.last_at as at, t.about ->> 'run' as run_id, (t.about ->> 'number')::int as number, t.about -> 'problem' as about from troubles t
      where t.area_id = ${tx.area} and t.code = 'record.wrong' and ${inTime(part`t.last_at`)}`,
    sign_ins: part`select 'sign_ins' as kind, s.started_at as at, null::text as run_id, null::int as number, to_jsonb(shown_name(p)) as about from sign_ins s join people p on p.id = s.person_id
      where ${inTime(part`s.started_at`)} and p.deactivated_at <= s.started_at and exists (select from area_roles r where r.area_id = ${tx.area} and r.person_id = s.person_id)`,
  }
}

/** How many there were, and how many of them were an exception. Null: nothing in the record could be one. */
export type ProofCount = [count: number, exceptions: number | null]
export type ProofCounts = Partial<Record<ProofId, ProofCount>>

/** Counts what the record holds of a time. It reads the indexes of the times alone, however old the record is. */
export async function countProofs(tx: AreaTx, span: Span): Promise<ProofCounts> {
  const part = partOf(tx)
  const { from, to } = span
  const exceptions = Object.values(exceptionsIn(tx, span)).reduce((before, one) => part`${before} union all ${one}`)
  const row = one(await sqlOf(tx)<{ found: string }>`
    with kinds as (select k.key as kind, t.type from jsonb_each(${JSON.stringify(PROOFS)}::text::jsonb) k cross join lateral jsonb_array_elements_text(k.value) t(type)),
      counted as (
        select k.kind, sum((select count(*) from run_events e where e.area_id = ${tx.area} and e.type = k.type and e.at >= ${from} and e.at < ${to})
          + (select count(*) from area_events e where e.area_id = ${tx.area} and e.type = k.type and e.at >= ${from} and e.at < ${to})) as n from kinds k group by k.kind
        union all select 'lists', count(*) from record_lists where area_id = ${tx.area} and at >= ${from} and at < ${to}
        union all select 'sign_ins', count(*) from sign_ins s where s.started_at >= ${from} and s.started_at < ${to} and exists (select from area_roles r where r.area_id = ${tx.area} and r.person_id = s.person_id)
      ), wrong as (select x.kind, count(*) as n from (${exceptions}) x group by x.kind)
    select json_object_agg(c.kind, json_build_array(c.n, coalesce(w.n, 0)))::text as found from counted c left join wrong w on w.kind = c.kind`)!
  const found = JSON.parse(row.found) as Record<ProofId, [number, number]>
  return Object.fromEntries(PROOF_IDS.map((kind) => [kind, [found[kind][0], hasExceptions(kind) ? found[kind][1] : null]])) as ProofCounts
}

export interface ProofException {
  kind: ProofWithExceptions
  at: Date
  runId: string | null
  /** Of the event, in the record of the run, or in that of the area. */
  number: number | null
  /** Names, ids and kinds, never a text of a case. */
  about: Json
}

/** The exceptions of a time, the newest first. `before`: go on behind this one. */
export async function listExceptions(tx: AreaTx, span: Span, { kind, before, limit }: { kind?: ProofWithExceptions; before?: Pick<ProofException, 'at' | 'kind' | 'runId' | 'number'>; limit?: number } = {}): Promise<ProofException[]> {
  const part = partOf(tx)
  const kinds = exceptionsIn(tx, span)
  const from = kind === undefined ? Object.values(kinds).reduce((all, one) => part`${all} union all ${one}`) : kinds[kind]
  const place = (one: Pick<ProofException, 'at' | 'kind' | 'runId' | 'number'>): SqlFragment => part`(${one.at}::timestamptz, ${one.kind}::text, ${one.runId ?? ''}::text, ${one.number ?? 0}::int)`
  const rows = all(await sqlOf(tx)<{ kind: ProofWithExceptions; at: Date; runId: string | null; number: number | null; about: string | null }>`
    select x.kind, x.at, x.run_id as "runId", x.number, x.about::text as about from (${from}) x
    ${before === undefined ? part`` : part`where (x.at, x.kind, coalesce(x.run_id, ''), coalesce(x.number, 0)) < ${place(before)}`}
    order by x.at desc, x.kind desc, coalesce(x.run_id, '') desc, coalesce(x.number, 0) desc limit ${pageSize(limit, 1000)}`)
  return rows.map(({ about, ...row }) => ({ ...row, about: about === null ? null : (JSON.parse(about) as Json) }))
}

/** What stands in the record of the area itself and says who changed what. */
export interface AreaChange {
  number: number
  at: Date
  type: string
  actor: { kind: 'person' | 'access_key' | 'system'; id: string | null }
  /** Of the person or the access key. Null: nobody here has this name any more, or the program did it. */
  actorName: string | null
  details: { [name: string]: Json }
  /** The person or the access key that the details name by an id. */
  aboutName: string | null
}

/** The changes of these types in a time, the newest first. `before`: go on behind this one. Each type reads its own index, so the age of the time does not matter. */
export async function listAreaChanges(tx: AreaTx, { from, to }: Span, { types, before, limit }: { types: readonly string[]; before?: Pick<AreaChange, 'at' | 'number'>; limit?: number }): Promise<AreaChange[]> {
  const part = partOf(tx)
  const most = pageSize(limit, 1000)
  const behind = before === undefined ? part`` : part`and (e.at, e.number) < (${before.at}::timestamptz, ${before.number}::int)`
  const rows = all(await sqlOf(tx)<Omit<AreaChange, 'actor' | 'details'> & { kind: AreaChange['actor']['kind']; id: string | null; details: string }>`
    with found as (
      select x.* from jsonb_array_elements_text(${JSON.stringify(types)}::text::jsonb) t(type) cross join lateral (
        select e.number, e.at, e.type, e.actor_kind, e.actor_id, e.details from area_events e
        where e.area_id = ${tx.area} and e.type = t.type and e.at >= ${from} and e.at < ${to} ${behind} order by e.at desc, e.number desc limit ${most}) x
      order by x.at desc, x.number desc limit ${most}
    )
    select f.number, f.at, f.type, f.actor_kind as kind, f.actor_id as id, f.details::text as details,
      case f.actor_kind when 'person' then (select nullif(shown_name(p), '') from people p where p.id = f.actor_id) when 'access_key' then (select k.name from access_keys k where k.area_id = ${tx.area} and k.id = f.actor_id) end as "actorName",
      case when f.type like 'role.%' or f.type like 'person.%' then (select nullif(shown_name(p), '') from people p where p.id = f.details ->> 'person') when f.type like 'key.%' then (select k.name from access_keys k where k.area_id = ${tx.area} and k.id = f.details ->> 'id') end as "aboutName"
    from found f order by f.at desc, f.number desc`)
  return rows.map(({ kind, id, details, ...row }) => ({ ...row, actor: { kind, id }, details: JSON.parse(details) as AreaChange['details'] }))
}

/** The numbers of an area that its database knows. The settings know the others. */
export type StoredFacts = Record<Extract<AreaFactId, 'record_days' | 'key_age_days' | 'secret_age_days' | 'access_key_days' | 'unused_keys' | 'unused_people' | 'people_away_days' | 'administrators' | 'mixed_duties' | 'clock_off_seconds' | 'requests_late'>, number | null>

/** `record_days`: as the settings say it, also in the week in which the longer time of before still holds. `keyName`: the key that encrypts now. `unusedDays`: without a visit for so long, a role or a key counts as one that nobody uses. */
export async function readAreaFacts(tx: AreaTx, { now, keyName, unusedDays }: { now: Date; keyName: string; unusedDays: number }): Promise<StoredFacts> {
  const part = partOf(tx)
  const daysSince = (at: SqlFragment): SqlFragment => part`greatest(floor(extract(epoch from (${now}::timestamptz - ${at})) / 86400), 0)`
  const isUnused = (at: SqlFragment): SqlFragment => part`${at} < ${now}::timestamptz - make_interval(days => ${unusedDays})`
  const row = one(await sqlOf(tx)<{ facts: string }>`
    with here as (select r.person_id, array_agg(distinct r.role) as roles, min(r.given_at) as since, max(coalesce(p.last_seen_at, p.created_at)) as seen
        from area_roles r join people p on p.id = r.person_id where r.area_id = ${tx.area} and p.deactivated_at is null group by r.person_id),
      keys as (select created_at, ends_at, last_used_at from access_keys where area_id = ${tx.area} and revoked_at is null and ends_at > ${now} and client_id is null)
    select json_build_object(
      'record_days', (select (details ->> 'days')::int from area_events where area_id = ${tx.area} and type = 'records.days_set' order by number desc limit 1),
      'key_age_days', (select ${daysSince(part`coalesce(in_use_since, known_since)`)} from encryption_keys where name = ${keyName}),
      'secret_age_days', (select coalesce(max(${daysSince(part`changed_at`)}), 0) from (select changed_at from secrets where area_id = ${tx.area} and source = 'stored' union all select changed_at from channel_secrets where area_id = ${tx.area}) s),
      'access_key_days', (select coalesce(max(floor(extract(epoch from (ends_at - created_at)) / 86400)), 0) from keys),
      'unused_keys', (select count(*) from keys where ${isUnused(part`coalesce(last_used_at, created_at)`)}),
      'unused_people', (select count(*) from here where ${isUnused(part`seen`)} and ${isUnused(part`since`)}),
      'people_away_days', (select coalesce(max(${daysSince(part`greatest(seen, since)`)}), 0) from here),
      'administrators', (select count(*) from here where 'administrator' = any(roles)),
      'mixed_duties', (select count(*) from here where 'auditor' = any(roles) and roles && array['administrator', 'operator', 'builder']),
      'requests_late', (select count(*) from person_requests r join areas a on a.id = r.area_id where r.area_id = ${tx.area} and r.state = 'open' and r.due_on < (${now}::timestamptz at time zone a.time_zone)::date),
      'clock_off_seconds', floor(abs(extract(epoch from (clock_timestamp() - ${now}::timestamptz))))
    )::text as facts`)!
  const facts = JSON.parse(row.facts) as StoredFacts
  // a key that no program has noted yet began to encrypt a moment ago
  return { ...facts, key_age_days: facts.key_age_days ?? 0 }
}

export interface LastChange {
  number: number
  at: Date
  type: string
  actor: { kind: 'person' | 'access_key' | 'system'; id: string | null }
  /** The name of the person. Null: it was no person, or their name is not known. */
  name: string | null
}
/** The newest event of the area that changed something of a group. `settings`: also the changes of settings on a page with one of these names, or whose names begin with one of them. */
export async function lastChanges(tx: AreaTx, groups: Readonly<Record<string, { types: readonly string[]; settings?: readonly string[] }>>): Promise<Map<string, LastChange>> {
  const rows = all(await sqlOf(tx)<{ key: string; number: number; at: Date; type: string; kind: LastChange['actor']['kind']; id: string | null; name: string | null }>`
    select g.key, e.number, e.at, e.type, e.actor_kind as kind, e.actor_id as id, (select nullif(shown_name(p), '') from people p where e.actor_kind = 'person' and p.id = e.actor_id) as name
    from jsonb_each(${JSON.stringify(groups)}::text::jsonb) g cross join lateral (
      select x.* from (
        (select a.* from jsonb_array_elements_text(g.value -> 'types') t(type) cross join lateral (
          select number, at, type, actor_kind, actor_id from area_events where area_id = ${tx.area} and type = t.type order by at desc, number desc limit 1) a)
        union all
        (select number, at, type, actor_kind, actor_id from area_events where area_id = ${tx.area} and type = 'setting.changed'
          and exists (select from jsonb_array_elements_text(g.value -> 'settings') s(name) where s.name in (details ->> 'name', split_part(details ->> 'name', '.', 1))) order by at desc, number desc limit 1)
      ) x order by x.number desc limit 1
    ) e`)
  return new Map(rows.map(({ key, kind, id, ...row }) => [key, { ...row, actor: { kind, id } }]))
}

/** The least and the most of a day. Null in it: without end, such as a record that stays for ever. */
export type FactRange = [least: number | null, most: number | null]
/** `rules_version`: which version of the rules of the organisation held. */
export type DayFact = AreaFactId | 'rules_version'
export type FactsOfDay = Partial<Record<DayFact, FactRange>>
const lesser = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : Math.min(a, b))
const greater = (a: number | null, b: number | null): number | null => (a === null || b === null ? null : Math.max(a, b))
/** What a day has seen of each number when it sees one more. */
function withFacts(day: FactsOfDay, now: Readonly<Partial<Record<DayFact, number | null>>>): FactsOfDay {
  const seen = Object.entries(now) as Array<[DayFact, number | null]>
  return { ...day, ...Object.fromEntries(seen.map(([fact, value]) => [fact, day[fact] ? [lesser(day[fact][0], value), greater(day[fact][1], value)] : [value, value]])) }
}

export interface ProofDay {
  area: string
  /** `2027-01-31` in the time zone of the area. */
  day: string
  /** Null: not counted yet. */
  counts: ProofCounts | null
  /** Null: no program looked on this day. */
  facts: FactsOfDay | null
  /** What people asked about their own data, and what came of it. Null: nobody noted or answered a request on this day. */
  requests: RequestsOfDay | null
  isWhole: boolean
  /** Of this row: which one was told. */
  version: number
}

/** Adds how the numbers stand to the day that it is now in the area. Twice the same changes nothing. */
export async function noteFactsOfDay(tx: AreaTx, now: Date, facts: Readonly<Partial<Record<DayFact, number | null>>>): Promise<void> {
  const sql = sqlOf(tx)
  await sql`insert into proof_days (area_id, day) select id, (${now}::timestamptz at time zone time_zone)::date from areas where id = ${tx.area} on conflict (area_id, day) do nothing`
  const row = one(await sql<{ day: string; facts: string | null }>`
    select to_char(d.day, 'YYYY-MM-DD') as day, d.facts::text as facts from proof_days d join areas a on a.id = d.area_id
    where d.area_id = ${tx.area} and d.day = (${now}::timestamptz at time zone a.time_zone)::date for no key update of d`)
  if (!row) return
  const text = JSON.stringify(withFacts(row.facts === null ? {} : (JSON.parse(row.facts) as FactsOfDay), facts))
  await sql`update proof_days set facts = ${text}::text::jsonb, version = version + 1 where area_id = ${tx.area} and day = ${row.day}::text::date and facts is distinct from ${text}::text::jsonb`
}

/** So many days a program that was away for long counts at once. The others come with the next look. */
const DAYS_AT_ONCE = 40
/** Whoever writes an event may take a moment to store it: a day is over for good only after this time. */
const DAY_ENDS_MINUTES = 10

/**
 * Counts the days that are not over for good, from the first one that somebody noted, today with them: also those on which no program worked. A count takes the
 * place of the one before, so nothing is counted twice. Gives how many days were counted, and whether more wait.
 */
export async function countOpenDays(tx: AreaTx, now: Date): Promise<{ days: number; isMore: boolean }> {
  const sql = sqlOf(tx)
  const days = all(await sql<{ day: string; from: Date; to: Date; isOver: boolean }>`
    with a as (select id, time_zone, (${now}::timestamptz at time zone time_zone)::date as today from areas where id = ${tx.area}),
      first as (select min(day) as day from proof_days where area_id = ${tx.area})
    select to_char(g.day, 'YYYY-MM-DD') as day, g.day::timestamp at time zone a.time_zone as "from", (g.day + 1)::timestamp at time zone a.time_zone as "to",
      (g.day + 1)::timestamp at time zone a.time_zone < ${now}::timestamptz - make_interval(mins => ${DAY_ENDS_MINUTES}) as "isOver"
    from a cross join first cross join lateral (select generate_series(first.day::timestamp, a.today::timestamp, interval '1 day')::date as day) g
    where not exists (select from proof_days d where d.area_id = a.id and d.day = g.day and d.is_whole) order by g.day limit ${DAYS_AT_ONCE + 1}`)
  for (const { day, from, to, isOver } of days.slice(0, DAYS_AT_ONCE)) {
    const counts = JSON.stringify(await countProofs(tx, { from, to }))
    const requests = await requestsOfDay(tx, { from, to })
    const told = requests && JSON.stringify(requests)
    await sql`
      insert into proof_days as d (area_id, day, counts, requests, is_whole) values (${tx.area}, ${day}::text::date, ${counts}::text::jsonb, ${told}::text::jsonb, ${isOver})
      on conflict (area_id, day) do update set counts = excluded.counts, requests = excluded.requests, is_whole = excluded.is_whole, version = d.version + 1
      where d.counts is distinct from excluded.counts or d.requests is distinct from excluded.requests or d.is_whole <> excluded.is_whole`
  }
  return { days: Math.min(days.length, DAYS_AT_ONCE), isMore: days.length > DAYS_AT_ONCE }
}

/** The days of a time that somebody noted, the first one first. `to`: the last one. */
export async function listProofDays(tx: AreaTx, { from, to }: { from: string; to: string }): Promise<Array<Omit<ProofDay, 'area' | 'version' | 'requests'>>> {
  const rows = all(await sqlOf(tx)<{ day: string; counts: string | null; facts: string | null; isWhole: boolean }>`
    select to_char(day, 'YYYY-MM-DD') as day, counts::text as counts, facts::text as facts, is_whole as "isWhole" from proof_days
    where area_id = ${tx.area} and day between ${from}::text::date and ${to}::text::date order by day`)
  return rows.map(({ counts, facts, ...row }) => ({ ...row, counts: counts === null ? null : (JSON.parse(counts) as ProofCounts), facts: facts === null ? null : (JSON.parse(facts) as FactsOfDay) }))
}

/**
 * How many of each kind there were from one day to another, both with it, in the time zone of the area. A day that is over keeps the numbers that it had, also
 * when the runs of it are deleted since: Studio has the same ones. The days that nobody has counted yet are counted now.
 */
export async function countProofDays(tx: AreaTx, { from, to }: { from: string; to: string }): Promise<ProofCounts> {
  const row = one(await sqlOf(tx)<{ sums: string | null; open: string }>`
    with d as (
      select g.day::date as day, p.counts from generate_series(${from}::text::date::timestamp, ${to}::text::date::timestamp, interval '1 day') g(day)
        left join proof_days p on p.area_id = ${tx.area} and p.day = g.day::date and p.is_whole),
      sums as (select c.key, sum((c.value ->> 0)::bigint) as n, sum((c.value ->> 1)::bigint) as wrong from d cross join lateral jsonb_each(d.counts) c where d.counts is not null group by c.key),
      -- days one after the other are one time
      open as (select day, day - (row_number() over (order by day))::int as island from d where counts is null),
      spans as (select min(day) as first, max(day) as last from open group by island)
    select (select json_object_agg(key, json_build_array(n, coalesce(wrong, 0)))::text from sums) as sums,
      (select coalesce(json_agg(json_build_array(first::timestamp at time zone a.time_zone, (last + 1)::timestamp at time zone a.time_zone) order by first), '[]')::text from spans, areas a where a.id = ${tx.area}) as open`)!
  const sums = JSON.parse(row.sums ?? '{}') as Partial<Record<ProofId, [number, number]>>
  const now: ProofCounts[] = []
  for (const [first, last] of JSON.parse(row.open) as Array<[string, string]>) now.push(await countProofs(tx, { from: new Date(first), to: new Date(last) }))
  const sumOf = (kind: ProofId, at: 0 | 1): number => now.reduce((sum, counts) => sum + (counts[kind]?.[at] ?? 0), sums[kind]?.[at] ?? 0)
  return Object.fromEntries(PROOF_IDS.map((kind) => [kind, [sumOf(kind, 0), hasExceptions(kind) ? sumOf(kind, 1) : null]])) as ProofCounts
}

export interface SettingsFileNote {
  /** The SHA-256 of the file as the program has read it. */
  digest: string
  /** What the file says of the numbers that a rule of a ready set can ask for. */
  numbers: Readonly<Partial<Record<AreaFactId, number | null>>>
}
/** Notes with which settings file the program begins in this area. Gives the one before when it was another. Null: it is the same, or the first that anybody has noted. */
export async function noteSettingsFile(tx: AreaTx, note: SettingsFileNote): Promise<SettingsFileNote | null> {
  const row = one(await sqlOf(tx)<{ before: string | null }>`
    with was as (select settings_file as before from areas where id = ${tx.area} for no key update)
    update areas set settings_file = ${JSON.stringify(note)}::text::jsonb from was where id = ${tx.area} and was.before ->> 'digest' is distinct from ${note.digest} returning was.before::text as before`)
  return row?.before ? (JSON.parse(row.before) as SettingsFileNote) : null
}
