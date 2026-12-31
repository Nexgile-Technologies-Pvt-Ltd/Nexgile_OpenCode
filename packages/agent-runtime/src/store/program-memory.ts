/**
 * What programs keep in the memory of agents (REM-4, #2168, docs/agents/memory.md). It belongs to a person, a customer, a case or the area, and to no
 * single agent. A program has a key of its own for each entry, so that the same thing sent twice is one entry; `agent_memory_sent` has that, and
 * also what somebody has deleted, so that it does not come back with the next sending (migration `program_memory`).
 */
import { type MemoryOrigin, originColumns, type MemoryRow } from './agent-memory.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import { ofKind } from './memory-search.ts'
import type { MemoryAbout, MemoryEntryKey, MemoryEntryListed } from './memory-seen.ts'

/** What the access key of a program may do with what is remembered, by the kinds of owners, such as `customer`. */
export interface KeyMemory {
  read: string[]
  write: string[]
}

/** The field of a memory that programs have written: `@customer`. The field of an input begins with a letter, so none has this name. */
export const ownerField = (kind: string): string => `@${kind}`
/** `customer` of `@customer`. Null: the field of an input. */
export const ownerOfField = (field: string): string | null => (field.startsWith('@') ? field.slice(1) : null)

/** Whoever sends something of these sources waits for the others who do, until the end of the transaction. */
export async function lockSources(tx: AreaTx, sources: readonly string[]): Promise<void> {
  // one after the other in one order, so that nobody waits for whoever waits for them
  for (const source of [...new Set(sources)].sort()) await sqlOf(tx)`select pg_advisory_xact_lock(hashtextextended(${`memory of ${tx.area} from ${source}`}, 0))`
}

/** What a program has sent before under one of its keys. */
export interface SentBefore {
  digest: string
  said: string
  until: Date
  /** The entry as it stands now. Null: somebody has deleted it, or is deleting it. */
  entry: (MemoryEntryKey & { version: number; until: Date }) | null
}

export async function readSent(tx: AreaTx, digests: readonly string[]): Promise<Map<string, SentBefore>> {
  const rows = all(await sqlOf(tx)<Omit<SentBefore, 'entry'> & { memory: string | null; number: number; version: number; ends: Date }>`
    select t.key_digest as digest, t.said, t.until, s.memory_id as memory, s.number, s.version, s.until as ends
    from agent_memory_sent t left join agent_memory_state s on s.area_id = t.area_id and s.memory_id = t.memory_id and s.number = t.number and s.deletion_id is null
    where t.area_id = ${tx.area} and t.key_digest = any(array(select jsonb_array_elements_text(${JSON.stringify(digests)}::text::jsonb)))`)
  return new Map(rows.map(({ digest, said, until, memory, ends, ...entry }) => [digest, { digest, said, until, entry: memory === null ? null : { memory, ...entry, until: ends } }]))
}

/** What stands in these versions. */
export async function readVersions(tx: AreaTx, entries: ReadonlyArray<MemoryEntryKey & { version: number }>): Promise<Array<MemoryEntryKey & { text: string; kind: string | null; saidAt: Date | null }>> {
  if (entries.length === 0) return []
  return all(await sqlOf(tx)<MemoryEntryKey & { text: string; kind: string | null; saidAt: Date | null }>`
    select e.memory_id as memory, e.number, e.text, e.kind, e.said_at as "saidAt" from jsonb_to_recordset(${JSON.stringify(entries)}::text::jsonb) as k(memory text, number int, version int)
      join agent_memory_entries e on e.area_id = ${tx.area} and e.memory_id = k.memory and e.number = k.number and e.version = k.version`)
}

/** Whom a memory of programs is about. `subjects`: the first one is written, and each of them finds it. */
export interface ProgramOwnerRow {
  field: string
  subjects: readonly string[]
  /** The same owner in the fields of inputs, when the area hides the value. */
  sameAs: ReadonlyArray<{ field: string; subject: string }> | null
}

export interface ProgramMemory {
  id: string
  field: string
  subject: string
  /** How many entries agents read there, and how many new ones of programs wait. What waits as the next version of an entry needs no place. */
  entries: number
  waiting: number
}

/** The memories of these owners, held until the end of the transaction. One that is not there is made, with an id of `newId`. In the order of `owners`. */
export async function holdProgramMemories(tx: AreaTx, owners: readonly ProgramOwnerRow[], newId: () => string, now: Date): Promise<ProgramMemory[]> {
  const sql = sqlOf(tx)
  const asked = JSON.stringify(owners.flatMap(({ field, subjects }, at) => subjects.map((subject, place) => ({ at, place, field, subject }))))
  type Found = { at: number; place: number; id: string }
  const find = async (): Promise<Map<number, Found>> => {
    const rows = all(await sql<Found>`
      select a.at, a.place, m.id from jsonb_to_recordset(${asked}::text::jsonb) as a(at int, place int, field text, subject text)
        join agent_memories m on m.area_id = ${tx.area} and m.package = '' and m.agent = '' and m.try_case = '' and m.field = a.field and m.subject = a.subject order by a.at, a.place desc`)
    // the first subject wins
    return new Map(rows.map((row) => [row.at, row]))
  }
  let found = await find()
  const missing = owners.flatMap((owner, at) => (found.has(at) ? [] : [{ id: newId(), field: owner.field, subject: owner.subjects[0]!, same: owner.sameAs }]))
  if (missing.length > 0) {
    // new ones first and in one order, and only then those that are there: two that write at once do not wait for each other
    await sql`
      insert into agent_memories (area_id, id, package, agent, field, subject, same_as)
      select ${tx.area}, id, '', '', field, subject, same from jsonb_to_recordset(${JSON.stringify(missing)}::text::jsonb) as n(id text, field text, subject text, same jsonb) order by field, subject
      on conflict (area_id, package, agent, try_case, field, subject) do nothing`
    found = await find()
  }
  const ids = JSON.stringify([...new Set([...found.values()].map(({ id }) => id))])
  await sql`select id from agent_memories where area_id = ${tx.area} and id in (select jsonb_array_elements_text(${ids}::text::jsonb)) order by id for update`
  // one that was found by the digest of an older key, which can leave the settings one day
  const older = [...found.values()].filter(({ place }) => place > 0).map(({ at, id }) => ({ id, subject: owners[at]!.subjects[0]!, same: owners[at]!.sameAs }))
  if (older.length > 0) await sql`update agent_memories m set subject = o.subject, same_as = o.same from jsonb_to_recordset(${JSON.stringify(older)}::text::jsonb) as o(id text, subject text, same jsonb) where m.area_id = ${tx.area} and m.id = o.id`
  const rows = new Map(all(await sql<ProgramMemory>`
    select m.id, m.field, m.subject, (select count(*)::int from agent_memory_state s where s.area_id = m.area_id and s.memory_id = m.id and s.until > ${now} and s.deletion_id is null) as entries,
      (select count(*)::int from agent_memory_proposals p where p.area_id = m.area_id and p.memory_id = m.id and p.decision is null and p.against_number is null and p.expires_at > ${now}) as waiting
    from agent_memories m where m.area_id = ${tx.area} and m.id in (select jsonb_array_elements_text(${ids}::text::jsonb))`).map((row) => [row.id, row]))
  // somebody can have deleted a memory between two looks: then it is made anew
  if (rows.size < new Set([...found.values()].map(({ id }) => id)).size || found.size < owners.length) return holdProgramMemories(tx, owners, newId, now)
  return owners.map((_, at) => rows.get(found.get(at)!.id)!)
}

export interface NewProgramEntry {
  memory: string
  /** The entry that this is the next version of. Null: a new one. */
  after: { number: number; version: number } | null
  text: string
  kind: string
  source: string
  saidAt: Date
  accessKey: string
  at: Date
  until: Date
}

/** The memories have to be held. In the order of `entries`: where each one stands. */
export async function addProgramEntries(tx: AreaTx, entries: readonly NewProgramEntry[]): Promise<Array<{ number: number; version: number }>> {
  if (entries.length === 0) return []
  const sql = sqlOf(tx)
  const counts = Map.groupBy(entries.filter(({ after }) => after === null), ({ memory }) => memory)
  const last = counts.size === 0 ? [] : all(await sql<{ id: string; last: number }>`
    update agent_memories m set last_number = m.last_number + n.count from jsonb_to_recordset(${JSON.stringify([...counts].map(([id, { length: count }]) => ({ id, count })))}::text::jsonb) as n(id text, count int)
    where m.area_id = ${tx.area} and m.id = n.id returning m.id, m.last_number as last`)
  const next = new Map(last.map(({ id, last: number }) => [id, number - counts.get(id)!.length]))
  const places = entries.map(({ memory, after }) => {
    if (after) return { number: after.number, version: after.version + 1 }
    const number = next.get(memory)! + 1
    next.set(memory, number)
    return { number, version: 1 }
  })
  const rows = JSON.stringify(entries.map(({ after: _, ...entry }, at) => ({ ...entry, ...places[at] })))
  await sql`
    insert into agent_memory_entries (area_id, memory_id, number, version, text, access_key, written_at, until, source, said_at, kind)
    select ${tx.area}, memory, number, version, text, "accessKey", at, until, source, "saidAt", kind
    from jsonb_to_recordset(${rows}::text::jsonb) as e(memory text, number int, version int, text text, "accessKey" text, at timestamptz, until timestamptz, source text, "saidAt" timestamptz, kind text) order by memory, number`
  return places
}

export interface SentNow extends MemoryEntryKey {
  digest: string
  source: string
  key: string
  said: string
  until: Date
}

/** Notes which entry stands for which key of the program, and what the program has sent last. */
export async function noteSent(tx: AreaTx, sent: readonly SentNow[]): Promise<void> {
  if (sent.length === 0) return
  await sqlOf(tx)`
    insert into agent_memory_sent as t (area_id, key_digest, source, program_key, memory_id, number, said, until)
    select ${tx.area}, digest, source, key, memory, number, said, until from jsonb_to_recordset(${JSON.stringify(sent)}::text::jsonb) as n(digest text, source text, key text, memory text, number int, said text, until timestamptz) order by digest
    on conflict (area_id, key_digest) do update set source = excluded.source, program_key = excluded.program_key, memory_id = excluded.memory_id, number = excluded.number, said = excluded.said, until = excluded.until`
}

/** The program itself has deleted these entries, so it may send the same again. */
export async function forgetSent(tx: AreaTx, digests: readonly string[]): Promise<void> {
  await sqlOf(tx)`delete from agent_memory_sent where area_id = ${tx.area} and memory_id is null and key_digest in (select jsonb_array_elements_text(${JSON.stringify(digests)}::text::jsonb))`
}

/** Under which keys of programs this entry was sent, and by the digest of each. */
export async function sentAs(tx: AreaTx, { memory, number }: MemoryEntryKey): Promise<{ digest: string; source: string; key: string } | null> {
  return one(await sqlOf(tx)<{ digest: string; source: string; key: string }>`select key_digest as digest, source, program_key as key from agent_memory_sent where area_id = ${tx.area} and memory_id = ${memory} and number = ${number}`)
}

/** Under which keys programs have sent these entries, by `memory` and `number`. One that an agent has written is not among them. */
export async function sentKeys(tx: AreaTx, entries: readonly MemoryEntryKey[]): Promise<Map<string, string>> {
  const rows = await sqlOf(tx)<MemoryEntryKey & { key: string }>`
    select t.memory_id as memory, t.number, t.program_key as key
    from jsonb_to_recordset(${JSON.stringify(entries.map(({ memory, number }) => ({ memory, number })))}::text::jsonb) as w(memory text, number int)
      join agent_memory_sent t on t.area_id = ${tx.area} and t.memory_id = w.memory and t.number = w.number`
  return new Map(all(rows).map(({ memory, number, key }) => [`${memory} ${number}`, key]))
}

/** The memories of programs about one of these owners, for whoever reads. */
export async function findProgramMemories(tx: AreaTx, owners: ReadonlyArray<Pick<ProgramOwnerRow, 'field' | 'subjects'>>): Promise<MemoryRow[]> {
  const asked = JSON.stringify(owners.flatMap(({ field, subjects }) => subjects.map((subject) => ({ field, subject }))))
  return all(await sqlOf(tx)<MemoryRow>`
    select distinct m.id, m.package, m.agent, m.field, m.subject from jsonb_to_recordset(${asked}::text::jsonb) as a(field text, subject text)
      join agent_memories m on m.area_id = ${tx.area} and m.package = '' and m.agent = '' and m.try_case = '' and m.field = a.field and m.subject = a.subject
    where m.changed_at is not null order by m.id`)
}

/** The memories about the same owner as this one, itself among them, where the area hides the value: only what programs have written knows its digests in the other fields. */
export async function sameHiddenOwner(tx: AreaTx, { id, field, subject }: Pick<MemoryRow, 'id' | 'field' | 'subject'>): Promise<MemoryRow[]> {
  return all(await sqlOf(tx)<MemoryRow>`
    with p as (
      select id, same_as from agent_memories where area_id = ${tx.area} and id = ${id}
      union select id, same_as from agent_memories where area_id = ${tx.area} and package = '' and same_as is not null and same_as @> ${JSON.stringify([{ field, subject }])}::text::jsonb
    )
    select m.id, m.package, m.agent, nullif(m.field, '') as field, m.subject from agent_memories m where m.area_id = ${tx.area} and m.try_case = ''
      and (m.id in (select id from p) or (m.field, m.subject) in (select s.field, s.subject from p cross join lateral jsonb_to_recordset(p.same_as) as s(field text, subject text) union all select ${field}, ${subject}))
    order by m.package, m.agent, m.id`)
}

// ── what waits for a person ──────────────────────────────────────────────────

export interface ProgramProposal {
  id: string
  digest: string
  said: string
  /** Null: it still waits. */
  decision: string | null
}

/** What waits under these keys of programs, and to what somebody has said no. */
export async function readProgramProposals(tx: AreaTx, digests: readonly string[], now: Date): Promise<ProgramProposal[]> {
  return all(await sqlOf(tx)<ProgramProposal>`
    select id, key_digest as digest, said, decision from agent_memory_proposals
    where area_id = ${tx.area} and access_key is not null and expires_at > ${now} and (decision is null or decision = 'refused') and key_digest in (select jsonb_array_elements_text(${JSON.stringify(digests)}::text::jsonb)) order by at, id`)
}

export interface NewProgramProposal extends Omit<NewProgramEntry, 'after'> {
  id: string
  digest: string
  key: string
  said: string
  keepMs: number
  overAt: Date | null
  against: { number: number; version: number } | null
  expiresAt: Date
}

/** The memories have to be held. What waited under the same key goes: the program says something else now. */
export async function addProgramProposals(tx: AreaTx, proposals: readonly NewProgramProposal[]): Promise<void> {
  if (proposals.length === 0) return
  const sql = sqlOf(tx)
  await sql`
    delete from agent_memory_proposals where area_id = ${tx.area} and access_key is not null and decision is null
      and key_digest in (select jsonb_array_elements_text(${JSON.stringify(proposals.map(({ digest }) => digest))}::text::jsonb))`
  const rows = JSON.stringify(proposals.map(({ against, ...one }) => ({ ...one, againstNumber: against?.number ?? null, againstVersion: against?.version ?? null })))
  await sql`
    insert into agent_memory_proposals (area_id, id, memory_id, package, agent, request_key, access_key, source, said_at, key_digest, kind, text, place, said, keep_ms, over_at, against_number, against_version, at, expires_at)
    select ${tx.area}, id, memory, '', '', key, "accessKey", source, "saidAt", digest, kind, text, '', said, "keepMs", "overAt", "againstNumber", "againstVersion", at, "expiresAt"
    from jsonb_to_recordset(${rows}::text::jsonb) as p(id text, memory text, key text, "accessKey" text, source text, "saidAt" timestamptz, digest text, kind text, text text, said text, "keepMs" bigint, "overAt" timestamptz, "againstNumber" int, "againstVersion" int, at timestamptz, "expiresAt" timestamptz)`
}

// ── what programs see ────────────────────────────────────────────────────────

/** `programs`: what programs have written. `agents`: what agents remember by themselves. */
export type MemoryWriters = 'programs' | 'agents'

export interface MemoryEntriesQuestion {
  /** Only of memories about one of these fields. Empty text: those of all cases of the area. */
  fields?: readonly string[] | null
  /** Only of these memories. */
  memories?: readonly string[] | null
  from?: MemoryWriters | null
  /** Of this agent, or of all agents of this package. */
  package?: string | null
  agent?: string | null
  /** Such as agreement. Empty text: those of which nobody has said the kind. */
  kind?: string | null
  /** Of these kinds none. */
  without?: readonly string[]
  source?: string | null
  /** The key of the program. */
  key?: string | null
  /** The last entry of the page before. */
  after?: ({ at: Date } & MemoryEntryKey) | null
  limit: number
}

export interface MemoryEntryOfProgram extends MemoryEntryListed {
  /** The key that the program has for it. Null: an agent remembers it by itself. */
  key: string | null
}

/** Entries of many memories, what was written last first. Without those of tries. */
export async function listMemoryEntriesFor(tx: AreaTx, { fields = null, memories = null, from = null, package: name = null, agent = null, kind = null, without = [], source = null, key = null, after = null, limit }: MemoryEntriesQuestion, now: Date): Promise<MemoryEntryOfProgram[]> {
  const part = partOf(tx)
  const [some, these] = [fields && JSON.stringify(fields), memories && JSON.stringify(memories)]
  return all(await sqlOf(tx)<MemoryEntryOfProgram>`
    select m.id, m.package, m.agent, nullif(m.field, '') as field, m.subject, s.number, s.version, e.text, e.person, e.run_id as "runId", c.key as "caseKey",
      s.changed_at as at, s.until, s.idle_since as "idleSince", memory_is_held(s.area_id, s.memory_id, s.number) as "isHeld", ${originColumns(tx)}, t.program_key as key
    from agent_memory_state s join agent_memories m on m.area_id = s.area_id and m.id = s.memory_id
      join agent_memory_entries e on e.area_id = s.area_id and e.memory_id = s.memory_id and e.number = s.number and e.version = s.version
      left join agent_memory_sent t on t.area_id = s.area_id and t.memory_id = s.memory_id and t.number = s.number
      left join runs r on r.area_id = e.area_id and r.id = e.run_id left join cases c on c.area_id = r.area_id and c.id = r.case_id
    where s.area_id = ${tx.area} and s.until > ${now} and s.deletion_id is null
      and (${these}::text is null or s.memory_id in (select jsonb_array_elements_text(${these}::text::jsonb)))
      and (${some}::text is null or m.field in (select jsonb_array_elements_text(${some}::text::jsonb)))
      ${from === null ? part`` : from === 'programs' ? part`and s.package = ''` : part`and s.package <> ''`}
      and (${name}::text is null or s.package = ${name}) and (${agent}::text is null or s.agent = ${agent})
      ${ofKind(tx, { kind, without })} and (${source}::text is null or e.source = ${source}) and (${key}::text is null or t.program_key = ${key})
      and (${after?.memory ?? null}::text is null or (s.changed_at, s.memory_id, s.number) < (${after?.at ?? null}::timestamptz, ${after?.memory ?? null}::text, ${after?.number ?? null}::int))
    order by s.changed_at desc, s.memory_id desc, s.number desc limit ${limit}`)
}

/** How many entries there are of each kind. Null: nobody has said one. */
export async function countMemoryKinds(tx: AreaTx, { from = null, package: name = null, agent = null, source = null, without = [] }: Pick<MemoryEntriesQuestion, 'from' | 'package' | 'agent' | 'source' | 'without'>, now: Date): Promise<Array<{ kind: string | null; entries: number }>> {
  const part = partOf(tx)
  return all(await sqlOf(tx)<{ kind: string | null; entries: number }>`
    select s.kind, count(*)::int as entries from agent_memory_state s
      ${source === null ? part`` : part`join agent_memory_entries e on e.area_id = s.area_id and e.memory_id = s.memory_id and e.number = s.number and e.version = s.version and e.source = ${source}`}
    where s.area_id = ${tx.area} and s.until > ${now} and s.deletion_id is null ${from === null ? part`` : from === 'programs' ? part`and s.package = ''` : part`and s.package <> ''`}
      and (${name}::text is null or s.package = ${name}) and (${agent}::text is null or s.agent = ${agent}) ${ofKind(tx, { without })} group by s.kind order by 2 desc, 1`)
}

/** What a person says about one entry. What is not there stays as it is. */
export interface MemorySet {
  /** Null: none of the kinds of the area. */
  kind?: string | null
  /** Null: as the settings of the area say for its kind. */
  importance?: MemoryOrigin['importance']
  fades?: MemoryOrigin['fades']
}

/** The memory has to be held. */
export async function setMemoryEntry(tx: AreaTx, { memory, number }: MemoryEntryKey, set: MemorySet): Promise<void> {
  await sqlOf(tx)`
    update agent_memory_state set
      kind = case when ${set.kind !== undefined} then ${set.kind ?? null}::text else kind end, kind_by = case when ${set.kind !== undefined} then 'person' else kind_by end,
      importance = case when ${set.importance !== undefined} then ${set.importance ?? null}::text else importance end, fades = case when ${set.fades !== undefined} then ${set.fades ?? null}::text else fades end
    where area_id = ${tx.area} and memory_id = ${memory} and number = ${number}`
}

/** The sources that programs of the area have named, by letters. */
export async function listMemorySources(tx: AreaTx): Promise<string[]> {
  // from one source to the next: a program may have sent a hundred thousand entries, and there are a handful of sources
  return all(await sqlOf(tx)<{ source: string }>`
    with recursive found as (
      (select source from agent_memory_sent where area_id = ${tx.area} and source is not null order by source limit 1)
      union all
      select (select s.source from agent_memory_sent s where s.area_id = ${tx.area} and s.source > f.source order by s.source limit 1) from found f where f.source is not null
    ) select source from found where source is not null limit 200`).map(({ source }) => source)
}

// ── whoever does not want it ─────────────────────────────────────────────────

/** Since when this person wants nothing more remembered about them. Null: they have not said so. */
export async function getObjection(tx: AreaTx, person: string): Promise<{ at: Date; values: Array<{ field: string; subject: string }> } | null> {
  const rows = all(await sqlOf(tx)<{ field: string; subject: string; at: Date }>`select field, subject, at from memory_objections where area_id = ${tx.area} and person_id = ${person} order by at, field, subject`)
  return rows.length === 0 ? null : { at: rows[0]!.at, values: rows.map(({ field, subject }) => ({ field, subject })) }
}

/** Notes by what this person is found, and gives how many of these are new. What was noted before stays: whoever gets another address has objected under the old one too. */
export async function putObjection(tx: AreaTx, person: string, about: readonly MemoryAbout[], at: Date): Promise<number> {
  return (await sqlOf(tx)`
    insert into memory_objections (area_id, person_id, field, subject, any_case, at)
    select ${tx.area}, ${person}, field, subject, "anyCase", ${at} from jsonb_to_recordset(${JSON.stringify(about)}::text::jsonb) as a(field text, subject text, "anyCase" boolean)
    on conflict (area_id, person_id, field, subject) do nothing returning field`).length
}

/** False: there was none. */
export async function endObjection(tx: AreaTx, person: string): Promise<boolean> {
  return (await sqlOf(tx)`delete from memory_objections where area_id = ${tx.area} and person_id = ${person} returning field`).length > 0
}

/** Which of these owners have objected, by their place in the list. */
export async function objectedAmong(tx: AreaTx, owners: ReadonlyArray<{ field: string; subjects: readonly string[] }>): Promise<Set<number>> {
  if (owners.length === 0) return new Set()
  const asked = JSON.stringify(owners.flatMap(({ field, subjects }, at) => subjects.map((subject) => ({ at, field, subject }))))
  return new Set(all(await sqlOf(tx)<{ at: number }>`
    select distinct a.at from jsonb_to_recordset(${asked}::text::jsonb) as a(at int, field text, subject text)
      join memory_objections o on o.area_id = ${tx.area} and o.field = a.field and lower(o.subject collate "C") = lower(a.subject collate "C") and (o.any_case or o.subject = a.subject)`).map(({ at }) => at))
}
