/**
 * The memory of an area in a service of another company (#2083, docs/agents/memory.md): how far each entry is on its way there or back. A trigger
 * writes down what is to be sent, corrected or deleted, whoever changes an entry (migration `memory_service`).
 */
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import type { MemoryRow } from './agent-memory.ts'
import type { MemoryOfAgent } from './memory-search.ts'
import type { MemoryEntryKey } from './memory-seen.ts'
import { leaveTalksOutside, type TalksState } from './talks-outside.ts'

/** `moving`: the entries go there, and agents read from this database. `used`: they read from the service. `leaving`: from this database again, and the service deletes. */
export type MemoryServiceState = 'moving' | 'used' | 'leaving' | 'over'

export interface MemoryServiceRow {
  id: string
  /** The key of the setting. */
  kind: string
  /** The number of the change that says where the service is. */
  setting: number
  space: string
  state: MemoryServiceState
  beganAt: Date
  usedAt: Date | null
  leavingAt: Date | null
  overAt: Date | null
  /** How many there were when all had moved. */
  entries: number
  /** How many the service has deleted, and not shown when it was asked again. */
  deleted: number
  /** So many stand there still, and somebody has said that nobody asks any more. */
  givenUp: number | null
  awaySince: Date | null
  awayWhy: string | null
  /** Whether the conversations of the area are kept there too (`talks-outside.ts`). Null: none is. */
  talks: TalksState | null
  talksSince: Date | null
  /** Those of before were looked for. */
  talksFound: boolean
  /** This database came back from a backup, and nobody has looked yet whether the service has some that no row names. */
  talksLost: boolean
  /** It takes no conversations at this moment. Its entries can go there nevertheless. */
  talksAwaySince: Date | null
  talksAwayWhy: string | null
  /** When somebody has tried it the last time, and what came out. Null: nobody has. */
  triedAt: Date | null
  tried: MemoryServiceTried | null
}
/** What a trial of the service has shown. Not a word of what the service has answered stands in `lines`. */
export interface MemoryServiceTried {
  /** Null: it does what it should. */
  problem: string | null
  message: string | null
  /** What was looked at one by one, where the kind has that (`MEMORY_CHECKS` of `@nexgile/agent-spec/memory-service`). */
  lines: Array<{ id: string; is: 'ok' | 'wrong' | 'missing' | 'not_looked'; problem: string | null }> | null
  slowestMs: number | null
  /** After so long a new entry was found by a question. */
  foundAfterMs: number | null
}

/** The service that the area uses. When it uses none, the one that it moves to, or one that it leaves, or else the last one that it has left. */
export async function getMemoryService(tx: AreaTx): Promise<MemoryServiceRow | null> {
  return one(await sqlOf(tx)<MemoryServiceRow>`
    select id, kind, setting, space, state, began_at as "beganAt", used_at as "usedAt", leaving_at as "leavingAt", over_at as "overAt", entries, deleted, given_up as "givenUp", away_since as "awaySince", away_why as "awayWhy",
      talks, talks_since as "talksSince", talks_found as "talksFound", talks_lost as "talksLost", talks_away_since as "talksAwaySince", talks_away_why as "talksAwayWhy", tried_at as "triedAt", tried
    from memory_services where area_id = ${tx.area} order by case state when 'used' then 0 when 'moving' then 1 when 'leaving' then 2 else 3 end, over_at desc, began_at desc limit 1`)
}

/** All of them that are not over: the one that agents read from, then the one that the entries go to, then those that delete what stood there. */
export async function getMemoryServices(tx: AreaTx): Promise<MemoryServiceRow[]> {
  return all(await sqlOf(tx)<MemoryServiceRow>`
    select id, kind, setting, space, state, began_at as "beganAt", used_at as "usedAt", leaving_at as "leavingAt", over_at as "overAt", entries, deleted, given_up as "givenUp", away_since as "awaySince", away_why as "awayWhy",
      talks, talks_since as "talksSince", talks_found as "talksFound", talks_lost as "talksLost", talks_away_since as "talksAwaySince", talks_away_why as "talksAwayWhy", tried_at as "triedAt", tried
    from memory_services where area_id = ${tx.area} and state <> 'over' order by case state when 'used' then 0 when 'moving' then 1 when 'leaving' then 2 else 3 end, began_at`)
}

/** Waits for the entries that somebody is writing at this moment, and lets nobody write one until the transaction is over (trigger `memory_service_told`). */
const holdMemoryWriters = async (tx: AreaTx): Promise<void> => void (await sqlOf(tx)`select pg_advisory_xact_lock(hashtextextended(${`memory_service:${tx.area}`}, 0))`)

export async function beginMemoryService(tx: AreaTx, { id, kind, setting, space, at }: Pick<MemoryServiceRow, 'id' | 'kind' | 'setting' | 'space'> & { at: Date }): Promise<void> {
  await holdMemoryWriters(tx)
  await sqlOf(tx)`insert into memory_services (area_id, id, kind, setting, space, state, began_at) values (${tx.area}, ${id}, ${kind}, ${setting}, ${space}, 'moving', ${at})`
}

/** Another change says where its key lies. The address is the same. */
export async function setMemoryService(tx: AreaTx, kind: string, setting: number): Promise<void> {
  await sqlOf(tx)`update memory_services set setting = ${setting} where area_id = ${tx.area} and kind = ${kind} and state in ('moving', 'used')`
}

/** What came out when somebody has tried it. False: the area does not use it any more. */
export async function noteMemoryServiceTried(tx: AreaTx, kind: string, { at, ...tried }: MemoryServiceTried & { at: Date }): Promise<boolean> {
  return all(await sqlOf(tx)`update memory_services set tried_at = ${at}, tried = ${JSON.stringify(tried)}::text::jsonb where area_id = ${tx.area} and kind = ${kind} and state in ('moving', 'used') returning id`).length > 0
}

/** Agents read from this database again, from this moment on. A service that is away stays so until it answers. */
export async function leaveMemoryService(tx: AreaTx, kind: string, at: Date): Promise<void> {
  await holdMemoryWriters(tx)
  await leaveTalksOutside(tx, kind)
  await sqlOf(tx)`update memory_services set state = 'leaving', leaving_at = ${at} where area_id = ${tx.area} and kind = ${kind} and state in ('moving', 'used')`
}

/** The service that agents read from until everything had moved to this one. Null: this one came after none, or the entries are still on their way. */
export async function replacedMemoryService(tx: AreaTx, kind: string): Promise<string | null> {
  return one(await sqlOf(tx)<{ kind: string }>`
    select before.kind from memory_services now join memory_services before on before.area_id = now.area_id and before.id <> now.id and before.leaving_at between now.began_at and now.used_at
    where now.area_id = ${tx.area} and now.kind = ${kind} and now.state = 'used' and before.used_at < now.used_at
    order by before.leaving_at desc limit 1`)?.kind ?? null
}

/** Puts entries that nobody has sent yet on their way. Gives how many it has found: fewer than `most`, and there are no others, also when another program does the same. */
export async function fillMemoryOutside(tx: AreaTx, service: string, { now, most }: { now: Date; most: number }): Promise<number> {
  return one(await sqlOf(tx)<{ count: number }>`
    with due as (
      select s.area_id, s.memory_id, s.number, memory_about(m.field, m.subject) as about
      from agent_memory_state s join agent_memories m on m.area_id = s.area_id and m.id = s.memory_id
      where s.area_id = ${tx.area} and s.until > ${now} and s.deletion_id is null
        and not exists (select from memory_outside o where o.area_id = s.area_id and o.service = ${service} and o.memory_id = s.memory_id and o.number = s.number)
      order by s.memory_id, s.number limit ${most}
    ), put as (
      insert into memory_outside (area_id, service, memory_id, number, about, state) select area_id, ${service}, memory_id, number, about, 'waits' from due on conflict do nothing
    ) select count(*)::int as count from due`)!.count
}

/** Whether nothing is on its way there any more. */
export async function isMemoryMoved(tx: AreaTx, service: string): Promise<boolean> {
  return one(await sqlOf(tx)<{ is: boolean }>`
    select exists (select from memory_services m where m.area_id = ${tx.area} and m.id = ${service} and m.state = 'moving') and not exists (select from memory_outside o where o.area_id = ${tx.area} and o.service = ${service} and o.state in ('waits', 'doubt')) as is`)!.is
}

/** Agents read from the service from now on, if nothing is on its way any more. False: something is, or somebody has left it meanwhile. */
export async function useMemoryService(tx: AreaTx, service: string, at: Date): Promise<{ entries: number } | null> {
  return one(await sqlOf(tx)<{ entries: number }>`
    update memory_services m set state = 'used', used_at = ${at}, entries = (select count(*)::int from memory_outside o where o.area_id = m.area_id and o.service = m.id)
    where m.area_id = ${tx.area} and m.id = ${service} and m.state = 'moving' and not exists (select from memory_outside o where o.area_id = m.area_id and o.service = m.id and o.state in ('waits', 'doubt'))
    returning entries`)
}

/** Nothing is asked of the service any more. `givenUp`: so many entries stand there still. */
export async function endMemoryService(tx: AreaTx, service: string, { at, deleted, givenUp }: { at: Date; deleted: number; givenUp: number | null }): Promise<boolean> {
  const rows = await sqlOf(tx)`
    update memory_services set state = 'over', over_at = ${at}, deleted = deleted + ${deleted}, given_up = ${givenUp}, away_since = null, away_why = null
    where area_id = ${tx.area} and id = ${service} and state = 'leaving' returning id`
  return rows.length > 0
}

/** Null: it answers. True: that is news. */
export async function noteMemoryServiceAway(tx: AreaTx, service: string, away: { since: Date; why: string } | null): Promise<boolean> {
  const rows = away
    ? await sqlOf(tx)`update memory_services set away_since = coalesce(away_since, ${away.since}), away_why = ${away.why} where area_id = ${tx.area} and id = ${service} and state <> 'over' and away_why is distinct from ${away.why} returning id`
    : await sqlOf(tx)`update memory_services set away_since = null, away_why = null where area_id = ${tx.area} and id = ${service} and away_since is not null returning id`
  return rows.length > 0
}

/** `waits`: to be sent or corrected. `doubt`: it was there, and has to be asked for again. `stays`: the rules of the area keep it here. `differs`, `missing`: somebody has changed or deleted it in the service. `goes`: to be deleted there. */
export type CarriedState = 'waits' | 'there' | 'doubt' | 'stays' | 'differs' | 'missing' | 'goes'

export interface CarriedRow extends MemoryEntryKey {
  about: string
  state: CarriedState
  /** Its id in the service. */
  there: string | null
  /** The version that the service has shown. */
  version: number | null
  /** The one that it has taken and not shown yet. */
  sent: number | null
  /** When somebody began to send it. */
  triedAt: Date | null
  /** When the service has shown it the last time. */
  seenAt: Date | null
  tries: number
}

/** An entry to be sent, corrected or looked at. */
export interface EntryToCarry extends CarriedRow, Pick<MemoryRow, 'package' | 'agent' | 'field' | 'subject'> {
  newest: number
  text: string
  /** Of the newest version. Null: a person or a program has written it. */
  runId: string | null
  at: Date
  until: Date
}

export interface Holding {
  /** The program that works on them, and until when nobody else does. */
  holder: string
  until: Date
  now: Date
}

/** Takes entries that have to be sent, corrected or looked at again. Nobody else gets them until then. */
export async function takeMemoryToCarry(tx: AreaTx, service: string, { holder, until, now, most }: Holding & { most: number }): Promise<EntryToCarry[]> {
  return all(await sqlOf(tx)<EntryToCarry>`
    with due as (
      select o.memory_id, o.number, o.tried_at from memory_outside o join agent_memory_state s on s.area_id = o.area_id and s.memory_id = o.memory_id and s.number = o.number
      where o.area_id = ${tx.area} and o.service = ${service} and o.state in ('waits', 'doubt') and s.deletion_id is null and (o.after is null or o.after <= ${now}) and (o.held_until is null or o.held_until <= ${now})
        and exists (select from memory_services m where m.area_id = o.area_id and m.id = o.service and m.state in ('moving', 'used'))
        -- as long as somebody deletes what is there about a person, nothing new about them goes there: the service may be told to forget all of it at once
        and not exists (select from memory_outside g where g.area_id = o.area_id and g.service = o.service and g.about = o.about and g.state = 'goes' and g.held_until > ${now})
      order by o.after nulls first limit ${most} for update of o skip locked
    ), taken as (
      update memory_outside o set holder = ${holder}, held_until = ${until}, tried_at = case when o.there is null then coalesce(o.tried_at, ${now}::timestamptz) else o.tried_at end from due
      where o.area_id = ${tx.area} and o.service = ${service} and o.memory_id = due.memory_id and o.number = due.number
      returning o.memory_id, o.number, o.about, o.state, o.there, o.version, o.sent, due.tried_at, o.seen_at, o.tries
    )
    select t.memory_id as memory, t.number, t.about, t.state, t.there, t.version, t.sent, t.tried_at as "triedAt", t.seen_at as "seenAt", t.tries, m.package, m.agent, nullif(m.field, '') as field, m.subject,
      s.version as newest, e.text, e.run_id as "runId", e.written_at as at, e.until
    from taken t join agent_memories m on m.area_id = ${tx.area} and m.id = t.memory_id join agent_memory_state s on s.area_id = ${tx.area} and s.memory_id = t.memory_id and s.number = t.number
      join agent_memory_entries e on e.area_id = s.area_id and e.memory_id = s.memory_id and e.number = s.number and e.version = s.version`)
}

/** What is there from cases that have one of these classes by now is looked at once more: it comes back, and the service deletes it. `null`: cases without a class. Gives how many. */
export async function takeMemoryBack(tx: AreaTx, classes: ReadonlyArray<string | null>): Promise<number> {
  return (await sqlOf(tx)`
    update memory_outside o set state = 'waits', tries = 0, after = null
    from agent_memory_state s join agent_memory_entries e on e.area_id = s.area_id and e.memory_id = s.memory_id and e.number = s.number and e.version = s.version
      cross join lateral (select case_id from runs where area_id = e.area_id and id = e.run_id limit 1) r
    where o.area_id = ${tx.area} and o.state in ('there', 'differs') and s.area_id = o.area_id and s.memory_id = o.memory_id and s.number = o.number
      and coalesce((select class from case_classes where area_id = ${tx.area} and case_id = r.case_id), '-') in (select jsonb_array_elements_text(${JSON.stringify(classes.map((one) => one ?? '-'))}::text::jsonb))
    returning o.number`).length
}

/** Takes what the service has to delete about one subject. */
export async function takeMemoryToDelete(tx: AreaTx, service: string, { holder, until, now }: Holding): Promise<{ about: string; rows: CarriedRow[] } | null> {
  const sql = sqlOf(tx)
  const next = one(await sql<{ about: string }>`
    select about from memory_outside where area_id = ${tx.area} and service = ${service} and state = 'goes' and (after is null or after <= ${now}) and (held_until is null or held_until <= ${now})
    order by after nulls first, about limit 1 for update skip locked`)
  if (!next) return null
  // another program can have one of them in its hands at this moment: it does its own, and nobody waits
  const rows = all(await sql<CarriedRow>`
    update memory_outside o set holder = ${holder}, held_until = ${until} from (
      select memory_id, number from memory_outside where area_id = ${tx.area} and service = ${service} and about = ${next.about} and state = 'goes' and (held_until is null or held_until <= ${now})
      order by memory_id, number for update skip locked
    ) due where o.area_id = ${tx.area} and o.service = ${service} and o.memory_id = due.memory_id and o.number = due.number
    returning o.memory_id as memory, o.number, o.about, o.state, o.there, o.version, o.sent, o.tried_at as "triedAt", o.seen_at as "seenAt", o.tries`)
  return { about: next.about, rows }
}

/** Which of these entries are to be in the service. */
export async function livingOutside(tx: AreaTx, service: string, entries: readonly MemoryEntryKey[]): Promise<MemoryEntryKey[]> {
  if (entries.length === 0) return []
  return all(await sqlOf(tx)<MemoryEntryKey>`
    select memory_id as memory, number from memory_outside where area_id = ${tx.area} and service = ${service} and state <> 'goes'
      and (memory_id, number) in (select memory, number from jsonb_to_recordset(${JSON.stringify(entries)}::text::jsonb) as e(memory text, number int))`)
}

/** Whether anything about somebody is to be in the service, or can stand there still. */
export async function isAboutOutside(tx: AreaTx, service: string, about: string): Promise<boolean> {
  return one(await sqlOf(tx)<{ is: boolean }>`select exists (select from memory_outside where area_id = ${tx.area} and service = ${service} and about = ${about} and state <> 'goes') as is`)!.is
}

/** What stands in the service or can stand there, in one order. */
export async function listLeftOutside(tx: AreaTx, service: string, { after, limit }: { after: MemoryEntryKey | null; limit: number }): Promise<CarriedRow[]> {
  return all(await sqlOf(tx)<CarriedRow>`
    select memory_id as memory, number, about, state, there, version, sent, tried_at as "triedAt", seen_at as "seenAt", tries from memory_outside
    where area_id = ${tx.area} and service = ${service} and (there is not null or tried_at is not null)
      and (${after?.memory ?? null}::text is null or (memory_id, number) > (${after?.memory ?? null}::text, ${after?.number ?? null}::int))
    order by memory_id, number limit ${limit}`)
}

/** What has become of an entry that this program holds. */
export interface Carried {
  state?: CarriedState
  /** Of which version of the entry this is said. When there is a newer one by now, that one waits. */
  of?: number
  there?: string | null
  version?: number | null
  sent?: number | null
  /** It is tried once more then. Null: at once. */
  after?: Date | null
  /** It is sent anew from now on. */
  triedAt?: Date
  seenAt?: Date
  /** It was in vain once more. With a state, the next one counts from the beginning. */
  isInVain?: boolean
  /** This program goes on with it. */
  goesOn?: boolean
}

/** False: somebody else has it by now. A state is written only as long as nobody has changed or deleted the entry in the meantime. */
export async function noteCarried(tx: AreaTx, service: string, { memory, number }: MemoryEntryKey, holder: string, { state, of, there, version, sent, after = null, triedAt, seenAt, isInVain = false, goesOn = false }: Carried): Promise<boolean> {
  const sql = sqlOf(tx)
  // held by a statement of its own: one that waited here for a correction would still see the version of before it
  const held = await sql`select from memory_outside where area_id = ${tx.area} and service = ${service} and memory_id = ${memory} and number = ${number} and holder = ${holder} for no key update`
  if (held.length === 0) return false
  const rows = await sql`
    update memory_outside o set
      state = case when ${state ?? null}::text is null or o.state = 'goes' then o.state
        when ${of ?? null}::int is distinct from (select s.version from agent_memory_state s where s.area_id = o.area_id and s.memory_id = o.memory_id and s.number = o.number) then 'waits'
        else ${state ?? null}::text end,
      there = case when ${there !== undefined}::boolean then ${there ?? null}::text else o.there end,
      version = case when ${version !== undefined}::boolean then ${version ?? null}::int else o.version end,
      sent = case when ${sent !== undefined}::boolean then ${sent ?? null}::int else o.sent end,
      tried_at = case when ${there === null}::boolean then null else coalesce(${triedAt ?? null}::timestamptz, o.tried_at) end,
      after = ${after}::timestamptz, seen_at = coalesce(${seenAt ?? null}::timestamptz, o.seen_at),
      tries = case when ${isInVain}::boolean then o.tries + 1 when ${state !== undefined}::boolean then 0 else o.tries end,
      holder = case when ${goesOn}::boolean then o.holder end, held_until = case when ${goesOn}::boolean then o.held_until end
    where o.area_id = ${tx.area} and o.service = ${service} and o.memory_id = ${memory} and o.number = ${number} and o.holder = ${holder} returning o.state`
  return rows.length > 0
}

/** Whether a program is at work on an entry now, or the service was given one since then that it has not shown: something can still appear there. */
export async function isMemoryOnItsWay(tx: AreaTx, service: string, { now, lostSince }: { now: Date; lostSince: Date }): Promise<boolean> {
  return one(await sqlOf(tx)<{ is: boolean }>`
    select exists (select from memory_outside where area_id = ${tx.area} and service = ${service} and state in ('waits', 'doubt', 'goes') and (held_until > ${now} or ((there is null or seen_at is null) and tried_at > ${lostSince}))) as is`)!.is
}

/** The service has deleted these and shows them no more. */
export async function dropMemoryOutside(tx: AreaTx, service: string, holder: string, entries: readonly MemoryEntryKey[]): Promise<number> {
  const rows = await sqlOf(tx)`
    delete from memory_outside where area_id = ${tx.area} and service = ${service} and state = 'goes' and holder = ${holder}
      and (memory_id, number) in (select memory, number from jsonb_to_recordset(${JSON.stringify(entries)}::text::jsonb) as e(memory text, number int)) returning number`
  if (rows.length > 0) await sqlOf(tx)`update memory_services set deleted = deleted + ${rows.length} where area_id = ${tx.area} and id = ${service}`
  return rows.length
}

/** Nothing of it is there any more, or nobody asks for it: `most` of its rows go. Gives how many are left at least. */
export async function clearMemoryOutside(tx: AreaTx, service: string, most: number): Promise<number> {
  const rows = await sqlOf(tx)`
    with gone as materialized (select memory_id, number from memory_outside where area_id = ${tx.area} and service = ${service} order by memory_id, number limit ${most} for update skip locked)
    delete from memory_outside o using gone where o.area_id = ${tx.area} and o.service = ${service} and o.memory_id = gone.memory_id and o.number = gone.number returning o.number`
  return rows.length === most ? 1 : 0
}

/** An entry that stands in the service, by its id there. Null: there is none yet. */
export async function knownMemoryOutside(tx: AreaTx, service: string): Promise<string | null> {
  return one(await sqlOf(tx)<{ there: string }>`select there from memory_outside where area_id = ${tx.area} and service = ${service} and state = 'there' and there is not null order by memory_id, number limit 1`)?.there ?? null
}

export type CarriedCounts = Record<CarriedState, number>
/** How many entries have which state. */
export async function countMemoryOutside(tx: AreaTx, service: string): Promise<CarriedCounts> {
  const rows = all(await sqlOf(tx)<{ state: CarriedState; count: number }>`select state, count(*)::int as count from memory_outside where area_id = ${tx.area} and service = ${service} group by state`)
  const counts: CarriedCounts = { waits: 0, there: 0, doubt: 0, stays: 0, differs: 0, missing: 0, goes: 0 }
  for (const { state, count } of rows) counts[state] = count
  return counts
}

/** So many entries stand in the service, or can stand there: one whose answer was lost, too. */
export async function countLeftOutside(tx: AreaTx, service: string): Promise<number> {
  return one(await sqlOf(tx)<{ count: number }>`select count(*)::int as count from memory_outside where area_id = ${tx.area} and service = ${service} and (there is not null or tried_at is not null)`)!.count
}

/** The ids there of what the service was given or asked for since then: its lists can be behind on these. */
export async function newestOutside(tx: AreaTx, service: string, since: Date): Promise<string[]> {
  return all(await sqlOf(tx)<{ there: string }>`
    select there from memory_outside where area_id = ${tx.area} and service = ${service} and there is not null and tried_at > ${since} order by tried_at desc`).map(({ there }) => there)
}

/** How the entries of one memory stand in the service. */
export async function outsideOfMemory(tx: AreaTx, service: string, memoryId: string): Promise<Array<Pick<CarriedRow, 'number' | 'state' | 'there' | 'version'> & { seenAt: Date | null }>> {
  return all(await sqlOf(tx)<Pick<CarriedRow, 'number' | 'state' | 'there' | 'version'> & { seenAt: Date | null }>`
    select number, state, there, version, seen_at as "seenAt" from memory_outside where area_id = ${tx.area} and service = ${service} and memory_id = ${memoryId}`)
}

/** Which entries the service knows by these ids, those alone that agents may read. */
export async function memoryByOutside(tx: AreaTx, service: string, there: readonly string[], { now, package: name = null, agent = null }: Partial<MemoryOfAgent> & { now: Date }): Promise<Array<MemoryEntryKey & { there: string }>> {
  if (there.length === 0) return []
  return all(await sqlOf(tx)<MemoryEntryKey & { there: string }>`
    select o.memory_id as memory, o.number, o.there from memory_outside o join agent_memory_state s on s.area_id = o.area_id and s.memory_id = o.memory_id and s.number = o.number
    where o.area_id = ${tx.area} and o.service = ${service} and o.there in (select jsonb_array_elements_text(${JSON.stringify(there)}::text::jsonb)) and o.state in ('there', 'doubt', 'waits') and s.until > ${now} and s.deletion_id is null
      and (${name}::text is null or s.package = ${name}) and (${agent}::text is null or s.agent = ${agent})`)
}

/** The name by which a service knows whom this memory is about. Null: the area has no such memory. */
export async function aboutOfMemory(tx: AreaTx, memoryId: string): Promise<string | null> {
  return one(await sqlOf(tx)<{ about: string }>`select memory_about(field, subject) as about from agent_memories where area_id = ${tx.area} and id = ${memoryId}`)?.about ?? null
}

/** Somebody has not found these in the service: they are asked for again. */
export async function doubtMemoryOutside(tx: AreaTx, service: string, memoryId: string, numbers: readonly number[]): Promise<void> {
  if (numbers.length === 0) return
  await sqlOf(tx)`
    update memory_outside set state = 'doubt', after = null where area_id = ${tx.area} and service = ${service} and memory_id = ${memoryId} and state = 'there'
      and number in (select jsonb_array_elements_text(${JSON.stringify(numbers)}::text::jsonb)::int)`
}

/** Those that nobody has seen in the service since then are asked for again, at most so many at once. */
export async function doubtUnseenMemory(tx: AreaTx, service: string, { before, most }: { before: Date; most: number }): Promise<number> {
  const rows = await sqlOf(tx)`
    with unseen as materialized (select memory_id, number from memory_outside where area_id = ${tx.area} and service = ${service} and state = 'there' and seen_at < ${before} order by seen_at limit ${most} for update skip locked)
    update memory_outside o set state = 'doubt', after = null from unseen where o.area_id = ${tx.area} and o.service = ${service} and o.memory_id = unseen.memory_id and o.number = unseen.number returning o.number`
  return rows.length
}

/** What has to stay in this database for a legal case is not read any more after its time, so the service has no use of it. */
export async function endMemoryOutside(tx: AreaTx, now: Date): Promise<void> {
  await sqlOf(tx)`
    update memory_outside o set state = 'goes', tries = 0, after = null from agent_memory_state s
    where o.area_id = ${tx.area} and o.state <> 'goes' and s.area_id = o.area_id and s.memory_id = o.memory_id and s.number = o.number and s.until <= ${now}`
}

export interface MemoryDifference extends MemoryEntryKey, Pick<MemoryRow, 'package' | 'agent' | 'field' | 'subject'> {
  state: 'differs' | 'missing'
  text: string
  there: string | null
}
/** What somebody has changed or deleted in the service, and nobody has decided about yet. One more than `limit` when there are more. */
export async function listMemoryDifferences(tx: AreaTx, service: string, { after = null, limit, among }: { after?: MemoryEntryKey | null; limit: number; /** Only of these. */ among?: readonly MemoryEntryKey[] }): Promise<MemoryDifference[]> {
  return all(await sqlOf(tx)<MemoryDifference>`
    select o.memory_id as memory, o.number, o.state, o.there, m.package, m.agent, nullif(m.field, '') as field, m.subject, e.text
    from memory_outside o join agent_memories m on m.area_id = o.area_id and m.id = o.memory_id join agent_memory_state s on s.area_id = o.area_id and s.memory_id = o.memory_id and s.number = o.number
      join agent_memory_entries e on e.area_id = s.area_id and e.memory_id = s.memory_id and e.number = s.number and e.version = s.version
    where o.area_id = ${tx.area} and o.service = ${service} and o.state in ('differs', 'missing') and s.deletion_id is null
      and (${after?.memory ?? null}::text is null or (o.memory_id, o.number) > (${after?.memory ?? null}::text, ${after?.number ?? null}::int))
      ${among ? partOf(tx)`and (o.memory_id, o.number) in (select memory, number from jsonb_to_recordset(${JSON.stringify(among)}::text::jsonb) as e(memory text, number int))` : partOf(tx)``}
    order by o.memory_id, o.number limit ${limit}`)
}

/** What stands in this database is written there once more. Gives the ones for which that is so. */
export async function sendMemoryAgain(tx: AreaTx, service: string, entries: readonly MemoryEntryKey[]): Promise<MemoryEntryKey[]> {
  return all(await sqlOf(tx)<MemoryEntryKey>`
    update memory_outside set state = 'waits', tries = 0, after = null, version = null, sent = null, there = case when state = 'missing' then null else there end, tried_at = case when state = 'missing' then null else tried_at end,
      seen_at = case when state = 'missing' then null else seen_at end
    where area_id = ${tx.area} and service = ${service} and state in ('differs', 'missing')
      and (memory_id, number) in (select memory, number from jsonb_to_recordset(${JSON.stringify(entries)}::text::jsonb) as e(memory text, number int)) returning memory_id as memory, number`)
}

/** How many the service still shows after it was told so often to delete them. */
export async function countKeptOutside(tx: AreaTx, service: string, tries: number): Promise<number> {
  return one(await sqlOf(tx)<{ count: number }>`select count(*)::int as count from memory_outside where area_id = ${tx.area} and service = ${service} and state = 'goes' and tries >= ${tries}`)!.count
}

/** How many entries agents may read. */
export async function countOpenMemory(tx: AreaTx, now: Date): Promise<number> {
  return one(await sqlOf(tx)<{ count: number }>`select count(*)::int as count from agent_memory_state where area_id = ${tx.area} and until > ${now} and deletion_id is null`)!.count
}
