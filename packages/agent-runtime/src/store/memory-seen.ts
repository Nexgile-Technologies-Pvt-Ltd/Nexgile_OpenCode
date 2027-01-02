/**
 * What people see of the memory of agents (#2082, docs/agents/memory.md): how it grows, what nobody has used for a year, what is kept about one
 * person, what people delete together, and what has to stay for a legal case. Triggers keep `agent_memory_state` (migration `memory_seen`).
 */
import { all, one, sqlOf, type AreaTx } from './internal.ts'
import { type MemoryEntryRow, type MemoryRow, originColumns } from './agent-memory.ts'
import { ofKind } from './memory-search.ts'

const DAY_MS = 86_400_000

/** An entry, as it is named among all of the area. */
export interface MemoryEntryKey {
  memory: string
  number: number
}

/** An agent has just read these. The day is enough, so an entry that is read a hundred times a day is written once. */
export async function noteMemoryUse(tx: AreaTx, memoryId: string, numbers: readonly number[], now: Date): Promise<void> {
  if (numbers.length === 0) return
  // whoever deletes one of them at this moment goes first, and nobody waits for a note
  await sqlOf(tx)`
    update agent_memory_state s set used_at = ${now}, idle_since = greatest(s.idle_since, ${now}) from (
      select number from agent_memory_state where area_id = ${tx.area} and memory_id = ${memoryId} and number in (select jsonb_array_elements_text(${JSON.stringify(numbers)}::text::jsonb)::int)
        and (used_at is null or used_at < ${new Date(now.getTime() - DAY_MS)}) order by number for update skip locked
    ) read where s.area_id = ${tx.area} and s.memory_id = ${memoryId} and s.number = read.number`
}

export interface MemoryMonth {
  package: string
  agent: string
  /** Which of the asked times it was written after: 0 is before the first one. */
  after: number
  entries: number
  /** Those of them that an agent has read at least once. */
  used: number
}

/** How many entries there are, by agent and by the time at which they were written first. `idle`: nobody has read or written them since `idleSince`. `without`: entries of these kinds do not count. */
export async function countMemory(tx: AreaTx, { times, idleSince, now, without = [] }: { times: readonly Date[]; idleSince: Date; now: Date; without?: readonly string[] }): Promise<{ months: MemoryMonth[]; idle: number }> {
  const sql = sqlOf(tx)
  const months = all(await sql<MemoryMonth>`
    select package, agent, width_bucket(first_at, array(select jsonb_array_elements_text(${JSON.stringify(times)}::text::jsonb)::timestamptz)) as after, count(*)::int as entries, count(used_at)::int as used
    from agent_memory_state s where area_id = ${tx.area} and until > ${now} and deletion_id is null ${ofKind(tx, { without })} group by 1, 2, 3 order by 1, 2, 3`)
  const idle = one(await sql<{ count: number }>`select count(*)::int as count from agent_memory_state s where area_id = ${tx.area} and idle_since < ${idleSince} and until > ${now} and deletion_id is null ${ofKind(tx, { without })}`)
  return { months, idle: idle!.count }
}

/** An entry in a list of several memories, as its newest version stands. */
export interface MemoryEntryListed extends MemoryRow, Omit<MemoryEntryRow, 'reason' | 'agreedBy'> {
  /** The key of the case in which it was written, such as the number of a letter. Null: a person wrote it, or the record of the run is deleted. */
  caseKey: string | null
  idleSince: Date
  isHeld: boolean
}

/** Entries that nobody has read or written since then, those that lie there the longest first. */
export async function listIdleMemory(tx: AreaTx, { before, now, after = null, without = [], limit }: { before: Date; now: Date; after?: ({ since: Date } & MemoryEntryKey) | null; without?: readonly string[]; limit: number }): Promise<MemoryEntryListed[]> {
  return all(await sqlOf(tx)<MemoryEntryListed>`
    select m.id, m.package, m.agent, nullif(m.field, '') as field, m.subject, s.number, s.version, e.text, e.person, e.run_id as "runId", c.key as "caseKey",
      s.changed_at as at, s.until, s.idle_since as "idleSince", memory_is_held(s.area_id, s.memory_id, s.number) as "isHeld", ${originColumns(tx)}
    from agent_memory_state s join agent_memories m on m.area_id = s.area_id and m.id = s.memory_id
      join agent_memory_entries e on e.area_id = s.area_id and e.memory_id = s.memory_id and e.number = s.number and e.version = s.version
      left join runs r on r.area_id = e.area_id and r.id = e.run_id left join cases c on c.area_id = r.area_id and c.id = r.case_id
    where s.area_id = ${tx.area} and s.idle_since < ${before} and s.until > ${now} and s.deletion_id is null ${ofKind(tx, { without })}
      and (${after?.memory ?? null}::text is null or (s.idle_since, s.memory_id, s.number) > (${after?.since ?? null}::timestamptz, ${after?.memory ?? null}::text, ${after?.number ?? null}::int))
    order by s.idle_since, s.memory_id, s.number limit ${limit}`)
}

/** Whom memories are about: the field of the input with one of its values, as it stands there. `anyCase`: capital letters from A to Z make no difference, as in an email address. Of other letters they do, because some of them have the small letter of another one. */
export interface MemoryAbout {
  field: string
  subject: string
  anyCase: boolean
}

/** The memories about one of these, in every package and of every agent. */
export async function listMemoriesAbout(tx: AreaTx, about: readonly MemoryAbout[]): Promise<MemoryRow[]> {
  if (about.length === 0) return []
  return all(await sqlOf(tx)<MemoryRow>`
    with a as (select * from jsonb_to_recordset(${JSON.stringify(about)}::text::jsonb) as a(field text, subject text, "anyCase" boolean)),
    found as (
      select m.id, m.package, m.agent, m.field, m.subject from a
        cross join lateral memories_with_subjects(array[a.subject]) as there (id)
        join agent_memories m on m.area_id = ${tx.area} and m.id = there.id and m.field = a.field and (a."anyCase" or m.subject = a.subject)
      union
      select m.id, m.package, m.agent, m.field, m.subject from (select distinct memory_id from agent_memory_proposals where area_id = ${tx.area} and decision is null) p
        join agent_memories m on m.area_id = ${tx.area} and m.id = p.memory_id
        join a on m.field = a.field and lower(m.subject collate "C") = lower(a.subject collate "C") and (a."anyCase" or m.subject = a.subject)
    )
    select id, package, agent, nullif(field, '') as field, subject from found order by package, agent, id`)
}

/** What stands in these memories, what was written last first, each entry with its newest version. What has to stay is in it also after its time: no agent reads it, and it is kept. */
export async function listEntriesOf(tx: AreaTx, memoryIds: readonly string[], { now, after = null, limit }: { now: Date; after?: ({ at: Date } & MemoryEntryKey) | null; limit: number }): Promise<MemoryEntryListed[]> {
  if (memoryIds.length === 0) return []
  return all(await sqlOf(tx)<MemoryEntryListed>`
    select m.id, m.package, m.agent, nullif(m.field, '') as field, m.subject, s.number, s.version, e.text, e.person, e.run_id as "runId", c.key as "caseKey",
      s.changed_at as at, s.until, s.idle_since as "idleSince", memory_is_held(s.area_id, s.memory_id, s.number) as "isHeld", ${originColumns(tx)}
    from agent_memory_state s join agent_memories m on m.area_id = s.area_id and m.id = s.memory_id
      join agent_memory_entries e on e.area_id = s.area_id and e.memory_id = s.memory_id and e.number = s.number and e.version = s.version
      left join runs r on r.area_id = e.area_id and r.id = e.run_id left join cases c on c.area_id = r.area_id and c.id = r.case_id
    where s.area_id = ${tx.area} and s.memory_id in (select jsonb_array_elements_text(${JSON.stringify(memoryIds)}::text::jsonb)) and (s.until > ${now} or memory_is_held(s.area_id, s.memory_id, s.number)) and s.deletion_id is null
      and (${after?.memory ?? null}::text is null or (s.changed_at, s.memory_id, s.number) < (${after?.at ?? null}::timestamptz, ${after?.memory ?? null}::text, ${after?.number ?? null}::int))
    order by s.changed_at desc, s.memory_id desc, s.number desc limit ${limit}`)
}

/** How many entries stand in each of these memories, and how many of them have to stay, also after their time. `without`: entries of these kinds do not count. */
export async function countEntriesOf(tx: AreaTx, memoryIds: readonly string[], now: Date, without: readonly string[] = []): Promise<Array<{ id: string; entries: number; held: number }>> {
  if (memoryIds.length === 0) return []
  return all(await sqlOf(tx)<{ id: string; entries: number; held: number }>`
    select memory_id as id, count(*)::int as entries, (count(*) filter (where memory_is_held(area_id, memory_id, number)))::int as held from agent_memory_state s
    where area_id = ${tx.area} and memory_id in (select jsonb_array_elements_text(${JSON.stringify(memoryIds)}::text::jsonb)) and (until > ${now} or memory_is_held(area_id, memory_id, number)) and deletion_id is null
      ${ofKind(tx, { without })} group by memory_id`)
}

/** What stood in these entries before, the newest first. */
export async function listOlderVersions(tx: AreaTx, entries: readonly MemoryEntryKey[]): Promise<Array<MemoryEntryRow & { memory: string; caseKey: string | null }>> {
  if (entries.length === 0) return []
  return all(await sqlOf(tx)<MemoryEntryRow & { memory: string; caseKey: string | null }>`
    select e.memory_id as memory, e.number, e.version, e.text, e.person, e.reason, e.run_id as "runId", e.agreed_by as "agreedBy", c.key as "caseKey", e.written_at as at, e.until, ${originColumns(tx)}
    from jsonb_to_recordset(${JSON.stringify(entries)}::text::jsonb) as k(memory text, number int)
      join agent_memory_state s on s.area_id = ${tx.area} and s.memory_id = k.memory and s.number = k.number
      join agent_memory_entries e on e.area_id = s.area_id and e.memory_id = s.memory_id and e.number = s.number and e.version < s.version
      left join runs r on r.area_id = e.area_id and r.id = e.run_id left join cases c on c.area_id = r.area_id and c.id = r.case_id
    order by e.memory_id, e.number, e.version desc`)
}

// ── what has to stay for a legal case ────────────────────────────────────────

export interface LegalHold {
  id: string
  /** `memory`: everything that an agent remembers about one subject. `case`: what comes out of one case. */
  kind: 'memory' | 'case'
  target: string
  reason: string
  person: string
  at: Date
}

/** Entries that wait for their deletion under this stay after all. False: there is a hold on it already. */
export async function putLegalHold(tx: AreaTx, hold: LegalHold): Promise<boolean> {
  const sql = sqlOf(tx)
  const rows = await sql`
    insert into legal_holds (area_id, id, kind, target, reason, person, at) values (${tx.area}, ${hold.id}, ${hold.kind}, ${hold.target}, ${hold.reason}, ${hold.person}, ${hold.at})
    on conflict (area_id, kind, target) where ended_at is null do nothing returning id`
  if (rows.length === 0) return false
  await sql`update agent_memory_state set deletion_id = null where area_id = ${tx.area} and deletion_id is not null and memory_is_held(area_id, memory_id, number)`
  return true
}

/** The hold that stands on it now. */
export async function getLegalHold(tx: AreaTx, { kind, target }: Pick<LegalHold, 'kind' | 'target'>): Promise<LegalHold | null> {
  return one(await sqlOf(tx)<LegalHold>`select id, kind, target, reason, person, at from legal_holds where area_id = ${tx.area} and kind = ${kind} and target = ${target} and ended_at is null`)
}

/** False: it has ended already. */
export async function endLegalHold(tx: AreaTx, id: string, end: { person: string; reason: string; at: Date }): Promise<boolean> {
  return (await sqlOf(tx)`update legal_holds set ended_at = ${end.at}, ended_by = ${end.person}, ended_reason = ${end.reason} where area_id = ${tx.area} and id = ${id} and ended_at is null returning id`).length > 0
}

/** Which entries of a memory have to stay. */
export async function listHeldMemory(tx: AreaTx, memoryId: string): Promise<number[]> {
  return all(await sqlOf(tx)<{ number: number }>`select number from agent_memory_state where area_id = ${tx.area} and memory_id = ${memoryId} and memory_is_held(area_id, memory_id, number) order by number`).map(({ number }) => number)
}

// ── what people delete together ──────────────────────────────────────────────

export interface MemoryDeletion {
  id: string
  /** `unused`: what nobody has used. `subject`: everything about one subject. `own`: a person said it of what is kept about them. `found`: what the nightly look has found. */
  what: 'unused' | 'subject' | 'own' | 'found'
  person: string
  reason: string
  entries: number
  at: Date
}

/** The most that people delete with one press of what nobody uses. */
export const MOST_DELETED = 10_000

/**
 * Which entries: what was idle, without those that somebody took out, what stands in these memories, or what the nightly look has found and nobody has
 * answered. `withoutKinds`: whoever deletes does not see entries of these, so they stay.
 */
export type DeletedMemory = { idleBefore: Date; without: readonly MemoryEntryKey[]; withoutKinds?: readonly string[] } | { memories: readonly string[] } | { found: 'old' | 'no_source' | 'left'; withoutKinds?: readonly string[] }

/** From this moment on nobody gets these entries any more, and `deleteSomeMemory` deletes them. What has to stay is left out. Gives how many there are, and writes nothing when there is none. */
export async function beginMemoryDeletion(tx: AreaTx, which: DeletedMemory, deletion: Omit<MemoryDeletion, 'entries'>, now: Date): Promise<number> {
  const sql = sqlOf(tx)
  const idleBefore = 'idleBefore' in which ? which.idleBefore : null
  const without = JSON.stringify('without' in which ? which.without : [])
  const kinds = JSON.stringify('withoutKinds' in which ? (which.withoutKinds ?? []) : [])
  const memories = JSON.stringify('memories' in which ? which.memories : [])
  const found = 'found' in which ? which.found : null
  const rows = await sql`
    with going as materialized (
      select memory_id, number from agent_memory_state where area_id = ${tx.area} and until > ${now} and deletion_id is null
        and (${idleBefore}::timestamptz is null or idle_since < ${idleBefore}::timestamptz)
        and (${idleBefore}::timestamptz is not null or ${found}::text is not null or memory_id in (select jsonb_array_elements_text(${memories}::text::jsonb)))
        and (${found}::text is null or (${found}::text <> 'old' or used_at is null) and (memory_id, number, version) in (select memory_id, number, version from agent_memory_findings where area_id = ${tx.area} and what = ${found} and state = 'open'))
        and (memory_id, number) not in (select memory, number from jsonb_to_recordset(${without}::text::jsonb) as w(memory text, number int))
        and (kind is null or kind not in (select jsonb_array_elements_text(${kinds}::text::jsonb))) and not memory_is_held(area_id, memory_id, number)
      order by idle_since, memory_id, number limit ${'memories' in which ? null : MOST_DELETED}::bigint for update
    )
    update agent_memory_state s set deletion_id = ${deletion.id} from going where s.area_id = ${tx.area} and s.memory_id = going.memory_id and s.number = going.number returning s.number`
  if (rows.length === 0) return 0
  await sql`
    insert into agent_memory_deletions (area_id, id, what, person, reason, entries, at)
    values (${tx.area}, ${deletion.id}, ${deletion.what}, ${deletion.person}, ${deletion.reason}, ${rows.length}, ${deletion.at})`
  return rows.length
}

/** The deletions of the area that are not over, the oldest first, with how many entries are left, here or in the memory service of the area. */
export async function listOpenMemoryDeletions(tx: AreaTx): Promise<Array<MemoryDeletion & { left: number }>> {
  return all(await sqlOf(tx)<MemoryDeletion & { left: number }>`
    select d.id, d.what, d.person, d.reason, d.entries, d.at, (select count(*)::int from agent_memory_state s where s.area_id = d.area_id and s.deletion_id = d.id)
      + (select count(*)::int from memory_outside o where o.area_id = d.area_id and o.deletion_id = d.id) as left
    from agent_memory_deletions d where d.area_id = ${tx.area} and d.done_at is null order by d.at, d.id`)
}

/** Deletes some of them, with everything that stood there before. Gives how many are left here; with none here and in the memory service, the deletion is over. Several programs may do it at the same time. */
export async function deleteSomeMemory(tx: AreaTx, deletionId: string, { most, now }: { most: number; now: Date }): Promise<number> {
  const sql = sqlOf(tx)
  const found = all(await sql<{ id: string; number: number; isHeld: boolean }>`
    select id, number, memory_is_held(${tx.area}, id, number) as "isHeld"
    from (select memory_id as id, number from agent_memory_state where area_id = ${tx.area} and deletion_id = ${deletionId} order by memory_id, number limit ${most}) picked`)
  const [picked, held] = [JSON.stringify(found), JSON.stringify(found.filter(({ isHeld }) => isHeld))]
  // in one order, as everybody who deletes in several memories
  await sql`select id from agent_memories where area_id = ${tx.area} and id in (select id from jsonb_to_recordset(${picked}::text::jsonb) as p(id text)) order by id for update`
  await sql`
    delete from agent_memory_entries e using jsonb_to_recordset(${picked}::text::jsonb) as p(id text, number int) join agent_memory_state s on s.area_id = ${tx.area} and s.memory_id = p.id and s.number = p.number
    where s.deletion_id = ${deletionId} and e.area_id = ${tx.area} and e.memory_id = p.id and e.number = p.number`
  // what a hold has kept meanwhile is there again. One that came just now has kept its rows too: they are held at the next look
  if (held !== '[]') await sql`
    update agent_memory_state s set deletion_id = null from jsonb_to_recordset(${held}::text::jsonb) as p(id text, number int) where s.area_id = ${tx.area} and s.memory_id = p.id and s.number = p.number and s.deletion_id = ${deletionId}`
  await sql`
    delete from agent_memories m where m.area_id = ${tx.area} and m.id in (select id from jsonb_to_recordset(${picked}::text::jsonb) as p(id text))
      and not exists (select from agent_memory_entries e where e.area_id = m.area_id and e.memory_id = m.id)`
  const left = one(await sql<{ count: number }>`select count(*)::int as count from agent_memory_state where area_id = ${tx.area} and deletion_id = ${deletionId}`)!.count
  // one that a memory service has to do as well is over when it has shown that nothing is there
  if (left === 0) await sql`
    update agent_memory_deletions set done_at = ${now} where area_id = ${tx.area} and id = ${deletionId} and done_at is null and not exists (select from memory_outside where area_id = ${tx.area} and deletion_id = ${deletionId})`
  return left
}

/** Deletions that were over before then. What the record of the area says about them stays. */
export async function deleteOldMemoryDeletions(tx: AreaTx, before: Date): Promise<void> {
  await sqlOf(tx)`delete from agent_memory_deletions where area_id = ${tx.area} and done_at < ${before}`
}
