/**
 * What agents remember from one case for the next one (#1773). An entry has a number in its memory and a version, and nothing is written over:
 * what is new is the next version. An entry whose newest version is past its time is not read any more, also before it is deleted.
 */
import { all, one, pageSize, sqlOf, type AreaTx } from './internal.ts'

/** Whose memory it is. `subject`: the first one is written, and each of them finds it. */
export interface MemoryOwner {
  package: string
  agent: string
  /** The field of the input. Null: one memory for all cases of the area. */
  field: string | null
  subjects: readonly string[]
  /** The case of a try, which has a memory of its own. */
  tryCase: string | null
}

export interface MemoryRow {
  id: string
  package: string
  agent: string
  field: string | null
  subject: string
}

export interface MemoryEntryRow {
  number: number
  version: number
  text: string
  person: string | null
  reason: string | null
  runId: string | null
  at: Date
  until: Date
}

export interface NewMemoryEntry {
  text: string
  by: { person: string; reason: string } | { runId: string; requestKey: string }
  at: Date
  until: Date
}

/** The memory, held until the end of the transaction: two runs that write do it one after the other. Without `id`, one that is not there is not made. */
export async function holdMemory(tx: AreaTx, owner: MemoryOwner, id: string | null): Promise<{ id: string; lastNumber: number } | null> {
  const sql = sqlOf(tx)
  const { package: name, agent, field, subjects, tryCase } = owner
  const [first] = subjects
  const find = async () =>
    one(await sql<{ id: string; subject: string; lastNumber: number }>`
      select id, subject, last_number as "lastNumber" from agent_memories
      where area_id = ${tx.area} and package = ${name} and agent = ${agent} and try_case = ${tryCase ?? ''} and field = ${field ?? ''}
        and subject in (select jsonb_array_elements_text(${JSON.stringify(subjects)}::text::jsonb))
      order by subject = ${first!} desc limit 1 for update`)
  let found = await find()
  if (!found && id !== null) {
    await sql`
      insert into agent_memories (area_id, id, package, agent, field, subject, try_case) values (${tx.area}, ${id}, ${name}, ${agent}, ${field ?? ''}, ${first!}, ${tryCase ?? ''})
      on conflict (area_id, package, agent, try_case, field, subject) do nothing`
    found = await find()
  }
  if (!found) return null
  // it was found by the digest of an older key, which can leave the settings one day
  if (found.subject !== first) await sql`update agent_memories set subject = ${first!} where area_id = ${tx.area} and id = ${found.id}`
  return { id: found.id, lastNumber: found.lastNumber }
}

/** The newest version of each entry that still holds, the newest first. */
export async function listMemoryEntries(tx: AreaTx, memoryId: string, now: Date): Promise<MemoryEntryRow[]> {
  return all(await sqlOf(tx)<MemoryEntryRow>`
    select number, version, text, person, reason, "runId", at, until from (
      select distinct on (number) number, version, text, person, reason, run_id as "runId", written_at as at, until from agent_memory_entries
      where area_id = ${tx.area} and memory_id = ${memoryId} order by number, version desc
    ) newest where until > ${now} order by at desc, number desc`)
}

/** Every version of these entries, or of one, the newest first. */
export async function listMemoryVersions(tx: AreaTx, memoryId: string, number: number | null = null): Promise<MemoryEntryRow[]> {
  return all(await sqlOf(tx)<MemoryEntryRow>`
    select number, version, text, person, reason, run_id as "runId", written_at as at, until from agent_memory_entries
    where area_id = ${tx.area} and memory_id = ${memoryId} and (${number}::int is null or number = ${number}) order by number, version desc`)
}

/** What this call has written before, when it comes again. */
export async function findMemoryEntryOfCall(tx: AreaTx, runId: string, requestKey: string): Promise<{ memoryId: string; number: number; version: number } | null> {
  return one(await sqlOf(tx)<{ memoryId: string; number: number; version: number }>`
    select memory_id as "memoryId", number, version from agent_memory_entries where area_id = ${tx.area} and run_id = ${runId} and request_key = ${requestKey}`)
}

/** The memory has to be held. Without `after`, a new entry; with it, the next version of that one. */
export async function addMemoryEntry(tx: AreaTx, memoryId: string, { text, by, at, until }: NewMemoryEntry, after: { number: number; version: number } | null): Promise<{ number: number; version: number }> {
  const sql = sqlOf(tx)
  const place = after
    ? { number: after.number, version: after.version + 1 }
    : { number: one(await sql<{ number: number }>`update agent_memories set last_number = last_number + 1 where area_id = ${tx.area} and id = ${memoryId} returning last_number as number`)!.number, version: 1 }
  const { person, reason, runId, requestKey } = { person: null, reason: null, runId: null, requestKey: null, ...by }
  await sql`
    insert into agent_memory_entries (area_id, memory_id, number, version, text, person, reason, run_id, request_key, written_at, until)
    values (${tx.area}, ${memoryId}, ${place.number}, ${place.version}, ${text}, ${person}, ${reason}, ${runId}, ${requestKey}, ${at}, ${until})`
  return place
}

export async function getMemory(tx: AreaTx, id: string): Promise<MemoryRow | null> {
  return one(await sqlOf(tx)<MemoryRow>`
    select id, package, agent, nullif(field, '') as field, subject from agent_memories where area_id = ${tx.area} and id = ${id} and try_case = '' for update`)
}

export interface MemoryListed extends MemoryRow {
  entries: number
  changedAt: Date
}

export interface MemorySearch {
  /** Words that stand in an entry or in the name of the subject, in this order. */
  text?: string | null
  /** The subject itself, as whoever knows it writes it: the digests of a hidden one too. */
  subjects?: readonly string[]
  package?: string | null
  agent?: string | null
  /** After the last one of the page before. */
  after?: { changedAt: Date; id: string } | null
  limit?: number
}

const pattern = (text: string): string => `%${text.replace(/[\\%_]/g, (sign) => `\\${sign}`)}%`

/** The memories with something in them, without those of tries, the one that changed last first. */
export async function listMemories(tx: AreaTx, now: Date, { text = null, subjects = [], package: name = null, agent = null, after = null, limit }: MemorySearch = {}): Promise<MemoryListed[]> {
  const like = text === null || text === '' ? null : pattern(text)
  return all(await sqlOf(tx)<MemoryListed>`
    select id, package, agent, field, subject, entries, "changedAt" from (
      select m.id, m.package, m.agent, nullif(m.field, '') as field, m.subject, count(*)::int as entries, max(e.written_at) as "changedAt"
      from agent_memories m join lateral (
        select distinct on (number) number, text, written_at, until from agent_memory_entries where area_id = m.area_id and memory_id = m.id order by number, version desc
      ) e on e.until > ${now}
      where m.area_id = ${tx.area} and m.try_case = '' and (${name}::text is null or m.package = ${name}) and (${agent}::text is null or m.agent = ${agent})
      group by m.id, m.package, m.agent, m.field, m.subject
      having ${like}::text is null or (m.subject ilike ${like} and m.subject !~ '^(hidden|sha256):') or m.subject in (select jsonb_array_elements_text(${JSON.stringify(subjects)}::text::jsonb)) or bool_or(e.text ilike ${like})
    ) found
    where ${after?.id ?? null}::text is null or ("changedAt", id) < (${after?.changedAt ?? null}::timestamptz, ${after?.id ?? null}::text)
    order by "changedAt" desc, id desc limit ${pageSize(limit)}`)
}

/** The fields of inputs that a memory of this area is about. */
export async function listMemoryFields(tx: AreaTx): Promise<string[]> {
  return all(await sqlOf(tx)<{ field: string }>`select distinct field from agent_memories where area_id = ${tx.area} and try_case = '' and field <> '' order by field`).map(({ field }) => field)
}

/** Which agents of the area remember something. */
export async function listAgentsWithMemory(tx: AreaTx): Promise<Array<{ package: string; agent: string }>> {
  return all(await sqlOf(tx)<{ package: string; agent: string }>`select distinct package, agent from agent_memories where area_id = ${tx.area} and try_case = '' order by 1, 2`)
}

/** An entry with its history. False: it was not there. */
export async function deleteMemoryEntry(tx: AreaTx, memoryId: string, number: number): Promise<boolean> {
  return (await sqlOf(tx)`delete from agent_memory_entries where area_id = ${tx.area} and memory_id = ${memoryId} and number = ${number} returning version`).length > 0
}

/** The whole memory. Gives how many entries it had. */
export async function deleteMemory(tx: AreaTx, memoryId: string): Promise<number> {
  const sql = sqlOf(tx)
  const row = one(await sql<{ count: number }>`select count(distinct number)::int as count from agent_memory_entries where area_id = ${tx.area} and memory_id = ${memoryId}`)
  await sql`delete from agent_memories where area_id = ${tx.area} and id = ${memoryId}`
  return row!.count
}

/** Entries that are past their time, with their history, and memories without an entry. Gives how many entries. */
export async function deleteOldMemory(tx: AreaTx, now: Date): Promise<number> {
  const sql = sqlOf(tx)
  const gone = await sql<{ isFirst: boolean }>`
    delete from agent_memory_entries e using (
      select distinct on (memory_id, number) memory_id, number, until from agent_memory_entries where area_id = ${tx.area} order by memory_id, number, version desc
    ) newest where e.area_id = ${tx.area} and e.memory_id = newest.memory_id and e.number = newest.number and newest.until <= ${now} returning (e.version = 1) as "isFirst"`
  await sql`delete from agent_memories m where m.area_id = ${tx.area} and not exists (select from agent_memory_entries e where e.area_id = m.area_id and e.memory_id = m.id)`
  return all(gone).filter(({ isFirst }) => isFirst).length
}

/**
 * The personal data of a case goes, and with it what agents have kept from it: an entry whose newest version is from one of these runs, with its
 * history, because an older version would be wrong now, and older versions of others. A try has its memory with its case.
 */
export async function forgetMemoryOf(tx: AreaTx, caseId: string, runIds: readonly string[]): Promise<void> {
  const sql = sqlOf(tx)
  const runs = JSON.stringify(runIds)
  await sql`delete from agent_memories where area_id = ${tx.area} and try_case = ${caseId}`
  await sql`
    delete from agent_memory_entries e using (
      select distinct on (memory_id, number) memory_id, number, run_id from agent_memory_entries where area_id = ${tx.area}
        and (memory_id, number) in (select memory_id, number from agent_memory_entries where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${runs}::text::jsonb)))
      order by memory_id, number, version desc
    ) newest
    where e.area_id = ${tx.area} and e.memory_id = newest.memory_id and e.number = newest.number
      and (e.run_id in (select jsonb_array_elements_text(${runs}::text::jsonb)) or newest.run_id in (select jsonb_array_elements_text(${runs}::text::jsonb)))`
}

/**
 * Whether what a run knows can come from the own access of a person: with one of `reads`, which use such an access. Of its own reads those in
 * `observationIds` count, and of the other runs of the case all, because no run says which of them its input rests on.
 */
export async function restsOnPerson(tx: AreaTx, { runId, caseId }: { runId: string; caseId: string }, reads: readonly string[], observationIds: readonly string[]): Promise<boolean> {
  if (reads.length === 0) return false
  const rows = await sqlOf(tx)`
    select 1 from observations o join runs r on r.area_id = o.area_id and r.id = o.run_id
    where o.area_id = ${tx.area} and r.case_id = ${caseId} and o.for_person is not null and o.tool_kind = 'read'
      and o.tool in (select jsonb_array_elements_text(${JSON.stringify(reads)}::text::jsonb))
      and (o.run_id <> ${runId} or o.id in (select jsonb_array_elements_text(${JSON.stringify(observationIds)}::text::jsonb))) limit 1`
  return rows.length > 0
}
