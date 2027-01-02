/**
 * What agents remember from one case for the next one (#1773). An entry has a number in its memory and a version, and nothing is written over:
 * what is new is the next version. An entry whose newest version is past its time is not read any more, also before it is deleted, and neither is
 * one that people are deleting together with others. Triggers keep the row of an entry in `agent_memory_state`, and they pass over an entry that
 * has to stay for a legal case, whoever deletes (migration `memory_seen`). `memory-seen.ts` has what people see of all this.
 */
import { lookedForIn } from '@nexgile/agent-spec/signs'
import { spelled } from '../ledger/key.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import { forgetRunsOfCalls, noteMemoryCalls } from './memory-calls.ts'
import { deleteMemoryProposals } from './memory-proposals.ts'
import { endMemoryOutside } from './memory-service.ts'
import { keepsAllAfterRestore } from './recovery.ts'

/** The field of what programs have written about one case, as `OWNER_FIELD` in `program-memory.ts` makes it. */
const OF_CASE = '@case'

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

/** What a version says about itself beside its text. */
export interface MemoryOrigin {
  /** The access key of the program that wrote it, and its name. Null: an agent or a person wrote it. */
  accessKey: string | null
  keyName: string | null
  /** Where the program has it from, such as CRM, and since when it is so there. Whoever corrects such an entry keeps both. */
  source: string | null
  saidAt: Date | null
  /** Such as agreement: what the entry is now, or what an older version was. Null: nobody has said one. */
  kind: string | null
  /** Who has said so. Null: nobody has looked, or it is an older version. */
  kindBy: 'writer' | 'rule' | 'model' | 'person' | null
  /** What whoever wrote this version has said about its kind, before a person changed it. */
  saidKind: string | null
  /** Set by hand. Null: as the settings of the area say for its kind. */
  importance: 'low' | 'usual' | 'high' | null
  fades: 'never' | 'year' | 'quarter' | 'month' | null
  /** When an agent has read the entry last, to the day. */
  usedAt: Date | null
}
export const NO_ORIGIN: MemoryOrigin = { accessKey: null, keyName: null, source: null, saidAt: null, kind: null, kindBy: null, saidKind: null, importance: null, fades: null, usedAt: null }

/** Of `agent_memory_entries e`, and of `agent_memory_state s`, which knows only the newest version, and nothing of a try. */
export const originColumns = (tx: AreaTx) => partOf(tx)`e.access_key as "accessKey", (select k.name from access_keys k where k.area_id = e.area_id and k.id = e.access_key) as "keyName", e.source, e.said_at as "saidAt",
  case when s.version = e.version then s.kind else e.kind end as kind, case when s.version = e.version then s.kind_by end as "kindBy", e.kind as "saidKind", s.importance, s.fades, s.used_at as "usedAt"`
const stateOfEntry = (tx: AreaTx) => partOf(tx)`left join agent_memory_state s on s.area_id = e.area_id and s.memory_id = e.memory_id and s.number = e.number`

export interface MemoryEntryRow extends MemoryOrigin {
  number: number
  version: number
  text: string
  person: string | null
  reason: string | null
  runId: string | null
  /** Who said yes to it, when a model has found it in a case. */
  agreedBy: string | null
  at: Date
  until: Date
}

export interface NewMemoryEntry {
  text: string
  /** `reason` is null when it is about the person themselves. */
  by: { person: string; reason: string | null } | { runId: string; requestKey: string; agreedBy?: string } | { accessKey: string; agreedBy?: string }
  at: Date
  until: Date
  /** Without one of them, the next version of an entry has that of the one before. */
  source?: string
  saidAt?: Date
  kind?: string
  /** A word in the text has said the kind, and not whoever wrote it. */
  isByRule?: boolean
}

/** Whoever changes something at entries of several memories holds these first, as everybody does who writes or deletes entries. */
export async function holdMemories(tx: AreaTx, ids: readonly string[]): Promise<void> {
  await sqlOf(tx)`select id from agent_memories where area_id = ${tx.area} and id in (select jsonb_array_elements_text(${JSON.stringify([...new Set(ids)])}::text::jsonb)) order by id for no key update`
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
    select e.number, e.version, e.text, e.person, e.reason, e."runId", e."agreedBy", e.at, e.until, e.access_key as "accessKey", (select k.name from access_keys k where k.area_id = ${tx.area} and k.id = e.access_key) as "keyName", e.source, e.said_at as "saidAt",
      case when s.number is null then e.kind else s.kind end as kind, s.kind_by as "kindBy", e.kind as "saidKind", s.importance, s.fades, s.used_at as "usedAt"
    from (
      select distinct on (number) number, version, text, person, reason, run_id as "runId", agreed_by as "agreedBy", written_at as at, until, access_key, source, said_at, kind from agent_memory_entries
      where area_id = ${tx.area} and memory_id = ${memoryId} order by number, version desc
    ) e left join agent_memory_state s on s.area_id = ${tx.area} and s.memory_id = ${memoryId} and s.number = e.number
    where e.until > ${now} and s.deletion_id is null order by at desc, number desc`)
}

/** Every version of these entries, or of one, the newest first. */
export async function listMemoryVersions(tx: AreaTx, memoryId: string, number: number | null = null): Promise<MemoryEntryRow[]> {
  return all(await sqlOf(tx)<MemoryEntryRow>`
    select e.number, e.version, e.text, e.person, e.reason, e.run_id as "runId", e.agreed_by as "agreedBy", e.written_at as at, e.until, ${originColumns(tx)} from agent_memory_entries e ${stateOfEntry(tx)}
    where e.area_id = ${tx.area} and e.memory_id = ${memoryId} and (${number}::int is null or e.number = ${number}) order by e.number, e.version desc`)
}

/** What this call has written before, when it comes again. */
export async function findMemoryEntryOfCall(tx: AreaTx, runId: string, requestKey: string): Promise<{ memoryId: string; number: number; version: number } | null> {
  return one(await sqlOf(tx)<{ memoryId: string; number: number; version: number }>`
    select memory_id as "memoryId", number, version from agent_memory_entries where area_id = ${tx.area} and run_id = ${runId} and request_key = ${requestKey}`)
}

/** The memory has to be held. Without `after`, a new entry; with it, the next version of that one. */
export async function addMemoryEntry(tx: AreaTx, memoryId: string, { text, by, at, until, source, saidAt, kind, isByRule = false }: NewMemoryEntry, after: { number: number; version: number } | null): Promise<{ number: number; version: number }> {
  const sql = sqlOf(tx)
  const place = after
    ? { number: after.number, version: after.version + 1 }
    : { number: one(await sql<{ number: number }>`update agent_memories set last_number = last_number + 1 where area_id = ${tx.area} and id = ${memoryId} returning last_number as number`)!.number, version: 1 }
  const { person, reason, runId, requestKey, agreedBy, accessKey } = { person: null, reason: null, runId: null, requestKey: null, agreedBy: null, accessKey: null, ...by }
  await sql`
    insert into agent_memory_entries (area_id, memory_id, number, version, text, person, reason, run_id, request_key, agreed_by, access_key, written_at, until, source, said_at, kind, kind_by)
    select ${tx.area}, ${memoryId}, ${place.number}, ${place.version}, ${text}, ${person}, ${reason}, ${runId}, ${requestKey}, ${agreedBy}, ${accessKey}, ${at}, ${until},
      coalesce(${source ?? null}, b.source), coalesce(${saidAt ?? null}::timestamptz, b.said_at), coalesce(${kind ?? null}, b.kind), case when ${kind ?? null}::text is null then b.kind_by when ${isByRule} then 'rule' end
    from (select 1) one left join agent_memory_entries b on b.area_id = ${tx.area} and b.memory_id = ${memoryId} and b.number = ${place.number} and b.version = ${place.version - 1}`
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
  /** Looks only at the names of the subjects, and not at what stands in the entries. */
  onlySubjects?: boolean
  /** Looks into no entry of these kinds. */
  without?: readonly string[]
  package?: string | null
  agent?: string | null
  /** After the last one of the page before. */
  after?: { changedAt: Date; id: string } | null
  limit?: number
}

/** The memories with something in them, without those of tries, the one that changed last first. Only those of the page are counted. */
export async function listMemories(tx: AreaTx, now: Date, { text = null, subjects = [], onlySubjects = false, without = [], package: name = null, agent = null, after = null, limit }: MemorySearch = {}): Promise<MemoryListed[]> {
  const looked = text === null || text === '' ? null : lookedForIn(text)
  const asked = JSON.stringify(subjects)
  return all(await sqlOf(tx)<MemoryListed>`
    select m.id, m.package, m.agent, nullif(m.field, '') as field, m.subject, e.entries, m.changed_at as "changedAt"
    from agent_memories m join lateral (
      select count(*)::int as entries from agent_memory_state s where s.area_id = m.area_id and s.memory_id = m.id and (s.until > ${now} or memory_is_held(s.area_id, s.memory_id, s.number)) and s.deletion_id is null
    ) e on e.entries > 0
    where m.area_id = ${tx.area} and m.changed_at is not null and (${name}::text is null or m.package = ${name}) and (${agent}::text is null or m.agent = ${agent})
      and (${looked}::text is null or (m.subject ~ ${looked} and m.subject !~ '^(hidden|sha256):') or m.subject in (select jsonb_array_elements_text(${asked}::text::jsonb))
        or not ${onlySubjects} and exists (select from agent_memory_state s join agent_memory_entries v on v.area_id = s.area_id and v.memory_id = s.memory_id and v.number = s.number and v.version = s.version
          where s.area_id = m.area_id and s.memory_id = m.id and s.until > ${now} and s.deletion_id is null and v.text ~ ${looked} and (s.kind is null or s.kind not in (select jsonb_array_elements_text(${JSON.stringify(without)}::text::jsonb)))))
      and (${after?.id ?? null}::text is null or (m.changed_at, m.id) < (${after?.changedAt ?? null}::timestamptz, ${after?.id ?? null}::text))
    order by m.changed_at desc, m.id desc limit ${pageSize(limit)}`)
}

/** The fields of inputs that a memory of this area is about. */
export async function listMemoryFields(tx: AreaTx): Promise<string[]> {
  return all(await sqlOf(tx)<{ field: string }>`select distinct field from agent_memories where area_id = ${tx.area} and try_case = '' and field <> '' order by field`).map(({ field }) => field)
}

/** Which agents of the area remember something. What programs have written is of no agent. */
export async function listAgentsWithMemory(tx: AreaTx): Promise<Array<{ package: string; agent: string }>> {
  return all(await sqlOf(tx)<{ package: string; agent: string }>`select distinct package, agent from agent_memories where area_id = ${tx.area} and try_case = '' and package <> '' order by 1, 2`)
}

/** An entry with its history. False: it was not there, or it has to stay (`listHeldMemory`). */
export async function deleteMemoryEntry(tx: AreaTx, memoryId: string, number: number): Promise<boolean> {
  await holdMemories(tx, [memoryId])
  return (await sqlOf(tx)`delete from agent_memory_entries where area_id = ${tx.area} and memory_id = ${memoryId} and number = ${number} returning version`).length > 0
}

/** The whole memory, with what waits for an answer there. Gives how many entries went, and how many have to stay for a legal case. */
export async function deleteMemory(tx: AreaTx, memoryId: string): Promise<{ entries: number; held: number }> {
  const sql = sqlOf(tx)
  await sql`select 1 from agent_memories where area_id = ${tx.area} and id = ${memoryId} for update`
  await deleteMemoryProposals(tx, [memoryId])
  const gone = all(await sql<{ number: number }>`delete from agent_memory_entries where area_id = ${tx.area} and memory_id = ${memoryId} returning number`)
  const row = one(await sql<{ held: number }>`select count(distinct number)::int as held from agent_memory_entries where area_id = ${tx.area} and memory_id = ${memoryId}`)
  await sql`delete from agent_memories where area_id = ${tx.area} and id = ${memoryId} and ${row!.held} = 0`
  return { entries: new Set(gone.map(({ number }) => number)).size, held: row!.held }
}

/**
 * Puts what stands in one memory behind what stands in another one: each entry with its history, its times and what people have said about it, so that nobody takes
 * it for new, and what waits for a person with it. What is being deleted, or is past its time, stays behind and goes as it would have gone. Who calls this
 * holds both, and has looked whether something has to stay. The search reads the entries again: `moved` says which ones. Null: one of the two is not there any more.
 */
export async function moveMemory(tx: AreaTx, from: string, to: string, now: Date): Promise<{ moved: Array<{ number: number; version: number; text: string }>; proposals: number } | null> {
  const sql = sqlOf(tx)
  const goes = JSON.stringify(all(await sql<{ number: number }>`
    select number, first_at as "firstAt", used_at as "usedAt", idle_since as "idleSince", kind, kind_by as "kindBy", importance, fades from agent_memory_state
    where area_id = ${tx.area} and memory_id = ${from} and deletion_id is null and until > ${now} order by number for update`))
  const place = one(await sql<{ after: number }>`
    update agent_memories t set last_number = t.last_number + f.last_number from agent_memories f
    where t.area_id = ${tx.area} and t.id = ${to} and f.area_id = ${tx.area} and f.id = ${from} returning t.last_number - f.last_number as after`)
  if (!place) return null
  const { after } = place
  // before the entries go: with them, a program would hear that somebody has deleted what it has sent
  await sql`update agent_memory_sent set memory_id = ${to}, number = number + ${after} where area_id = ${tx.area} and memory_id = ${from} and number in (select g.number from jsonb_to_recordset(${goes}::text::jsonb) as g(number int))`
  const proposals = all(await sql<{ waits: boolean }>`
    update agent_memory_proposals set memory_id = ${to}, against_number = against_number + ${after} where area_id = ${tx.area} and memory_id = ${from} returning decision is null as waits`)
  // in one statement, because the same call of a run stands only once
  await sql`
    with gone as (delete from agent_memory_entries where area_id = ${tx.area} and memory_id = ${from} and number in (select g.number from jsonb_to_recordset(${goes}::text::jsonb) as g(number int))
      returning number, version, text, person, reason, run_id, request_key, written_at, until, agreed_by, access_key, source, said_at, kind, kind_by)
    insert into agent_memory_entries (area_id, memory_id, number, version, text, person, reason, run_id, request_key, written_at, until, agreed_by, access_key, source, said_at, kind, kind_by)
      select ${tx.area}, ${to}, number + ${after}, version, text, person, reason, run_id, request_key, written_at, until, agreed_by, access_key, source, said_at, kind, kind_by from gone order by number, version`
  const moved = all(await sql<{ number: number; version: number; text: string }>`
    with had as (
      update agent_memory_state s set first_at = g."firstAt", used_at = g."usedAt", idle_since = g."idleSince", kind = g.kind, kind_by = g."kindBy", importance = g.importance, fades = g.fades
      from jsonb_to_recordset(${goes}::text::jsonb) as g(number int, "firstAt" timestamptz, "usedAt" timestamptz, "idleSince" timestamptz, kind text, "kindBy" text, importance text, fades text)
      where s.area_id = ${tx.area} and s.memory_id = ${to} and s.number = g.number + ${after} returning s.number, s.version
    )
    select h.number, h.version, e.text from had h join agent_memory_entries e on e.area_id = ${tx.area} and e.memory_id = ${to} and e.number = h.number and e.version = h.version order by h.number`)
  await sql`delete from agent_memories m where area_id = ${tx.area} and id = ${from} and not exists (select from agent_memory_entries e where e.area_id = m.area_id and e.memory_id = m.id)`
  return { moved, proposals: proposals.filter(({ waits }) => waits).length }
}

/** Entries that are past their time, with their history, proposals that nobody has answered in time, and memories in which nothing stands or waits. Gives how many entries. */
export async function deleteOldMemory(tx: AreaTx, now: Date, { isNoted = false }: { isNoted?: boolean } = {}): Promise<number> {
  if (await keepsAllAfterRestore(tx)) return 0
  const sql = sqlOf(tx)
  const old = JSON.stringify(all(await sql<{ id: string; number: number }>`
    select memory_id as id, number from agent_memory_state where area_id = ${tx.area} and until <= ${now}
    union all
    select id, number from (
      select distinct on (e.memory_id, e.number) e.memory_id as id, e.number, e.until from agent_memories m join agent_memory_entries e on e.area_id = m.area_id and e.memory_id = m.id
      where m.area_id = ${tx.area} and m.try_case <> '' order by e.memory_id, e.number, e.version desc
    ) newest where until <= ${now}`))
  // in one order, as everybody who deletes in several memories
  await sql`select id from agent_memories where area_id = ${tx.area} and id in (select id from jsonb_to_recordset(${old}::text::jsonb) as o(id text)) order by id for update`
  const gone = all(await sql<{ memory: string; isFirst: boolean }>`
    delete from agent_memory_entries e using jsonb_to_recordset(${old}::text::jsonb) as o(id text, number int)
    where e.area_id = ${tx.area} and e.memory_id = o.id and e.number = o.number returning e.memory_id as memory, (e.version = 1) as "isFirst"`).filter(({ isFirst }) => isFirst)
  if (isNoted) await noteGone(tx, gone.map(({ memory }) => memory), 'over', now)
  await endMemoryOutside(tx, now)
  await sql`delete from agent_memory_proposals where area_id = ${tx.area} and expires_at <= ${now} and not proposal_is_held(area_id, memory_id, case_id)`
  // what a program has sent and somebody has deleted could come back from now on: it would be over by itself. The row of an entry that is there stays with it
  await sql`delete from agent_memory_sent where area_id = ${tx.area} and until <= ${now} and memory_id is null`
  // held by a statement of its own: one that waits here for somebody who writes an entry down would delete it with the memory. Who is writing in one now is left alone: it is not empty
  const empty = JSON.stringify(all(await sql<{ id: string }>`
    select m.id from agent_memories m where m.area_id = ${tx.area} and not exists (select from agent_memory_entries e where e.area_id = m.area_id and e.memory_id = m.id)
      and not exists (select from agent_memory_proposals p where p.area_id = m.area_id and p.memory_id = m.id) order by m.id for update skip locked`).map(({ id }) => id))
  if (empty !== '[]') await sql`
    delete from agent_memories m where m.area_id = ${tx.area} and m.id in (select jsonb_array_elements_text(${empty}::text::jsonb))
      and not exists (select from agent_memory_entries e where e.area_id = m.area_id and e.memory_id = m.id) and not exists (select from agent_memory_proposals p where p.area_id = m.area_id and p.memory_id = m.id)`
  return gone.length
}

/**
 * The personal data of a case goes, and with it what agents have kept from it: an entry whose newest version is from one of these runs, with its
 * history, because an older version would be wrong now, and older versions of others, and what these runs have proposed. A try has its memory with
 * its case. What programs have written about the case goes too, when all of the case does: `caseKey` was its key. With `at` (now) the list of what was done says how much went.
 */
export async function forgetMemoryOf(tx: AreaTx, caseId: string, runIds: readonly string[], { caseKey = null, at = null }: { caseKey?: string | null; at?: Date | null } = {}): Promise<void> {
  const sql = sqlOf(tx)
  const runs = JSON.stringify(runIds)
  // the memories first, in one order, as everybody who deletes in several of them
  await sql`
    select id from agent_memories where area_id = ${tx.area} and id in (
      select id from agent_memories where area_id = ${tx.area} and try_case = ${caseId}
      union select id from agent_memories where area_id = ${tx.area} and package = '' and agent = '' and try_case = '' and field = ${OF_CASE} and subject = ${caseKey === null ? null : spelled(caseKey)}
      union select memory_id from agent_memory_entries where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${runs}::text::jsonb))
      union select memory_id from agent_memory_proposals where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${runs}::text::jsonb))) order by id for update`
  await sql`delete from agent_memories where area_id = ${tx.area} and try_case = ${caseId}`
  if (caseKey !== null) {
    // the case of another workflow with the same key goes on, and what a program has written is about both
    const [about] = await sql<{ id: string }>`
      select id from agent_memories where area_id = ${tx.area} and package = '' and agent = '' and try_case = '' and field = ${OF_CASE} and subject = ${spelled(caseKey)}
        and not exists (select from cases where area_id = ${tx.area} and key = ${caseKey} and id <> ${caseId} and data_key_destroyed_at is null)`
    const { entries } = about ? await deleteMemory(tx, about.id) : { entries: 0 }
    if (entries > 0 && at) await noteMemoryCalls(tx, [{ by: 'runtime', package: '', agent: '', did: 'deleted', why: 'case', count: entries }], at)
  }
  await sql`delete from agent_memory_proposals where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${runs}::text::jsonb))`
  const gone = all(await sql<{ memory: string; isNewest: boolean }>`
    delete from agent_memory_entries e using (
      select distinct on (memory_id, number) memory_id, number, version, run_id from agent_memory_entries where area_id = ${tx.area}
        and (memory_id, number) in (select memory_id, number from agent_memory_entries where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${runs}::text::jsonb)))
      order by memory_id, number, version desc
    ) newest
    where e.area_id = ${tx.area} and e.memory_id = newest.memory_id and e.number = newest.number
      and (e.run_id in (select jsonb_array_elements_text(${runs}::text::jsonb)) or newest.run_id in (select jsonb_array_elements_text(${runs}::text::jsonb)))
    returning e.memory_id as memory, e.version = newest.version as "isNewest"`)
  if (at) await noteGone(tx, gone.flatMap(({ memory, isNewest }) => (isNewest ? [memory] : [])), 'case', at)
  await forgetRunsOfCalls(tx, runIds)
}

/** Writes down that the Runtime has deleted these entries by itself: one name of a memory for each of them. */
async function noteGone(tx: AreaTx, memories: readonly string[], why: 'over' | 'case', at: Date): Promise<void> {
  if (memories.length === 0) return
  const owners = all(await sqlOf(tx)<Pick<MemoryRow, 'id' | 'package' | 'agent'>>`select id, package, agent from agent_memories where area_id = ${tx.area} and try_case = '' and id in (select jsonb_array_elements_text(${JSON.stringify([...new Set(memories)])}::text::jsonb))`)
  const counts = Map.groupBy(memories, (one) => one)
  const agents = Map.groupBy(owners, (one) => `${one.package}/${one.agent}`)
  await noteMemoryCalls(tx, [...agents.values()].map((some) => ({
    by: 'runtime', package: some[0]!.package, agent: some[0]!.agent, memory: some.length === 1 ? some[0]!.id : null, did: 'deleted', why, count: some.reduce((sum, { id }) => sum + counts.get(id)!.length, 0),
  })), at)
}

/** With these the Runtime itself ended a read, so an agent has heard nothing of the system. */
const ENDED_BY_US = ['approval_refused', 'key_reused', 'needs_proof', 'no_login', 'no_person', 'no_person_access', 'not_approved', 'not_at_this_hour', 'not_named', 'over_limit', 'sign_in_needed', 'stopped', 'unavailable']

/**
 * Whether what a run knows can come from the own access of a person: with one of `reads`, which use such an access. Of its own reads those in
 * `observationIds` count, and of the other runs of the case all, because no run says which of them its input rests on.
 *
 * A system that refuses a read, or breaks, says why, and the agent hears it ("there is no invoice of Mia Berg"). Such a read has no observation, so the
 * step where it happened stands for it: whoever has used what came of this step names everything that it has read. `during`: the key of a call that an
 * agent does just now, whose step is not over yet.
 */
export async function restsOnPerson(
  tx: AreaTx, { runId, caseId }: { runId: string; caseId: string }, reads: readonly string[], observationIds: readonly string[], during: string | null = null,
): Promise<boolean> {
  if (reads.length === 0) return false
  const sql = sqlOf(tx)
  const rows = await sql`
    select 1 from observations o join runs r on r.area_id = o.area_id and r.id = o.run_id
    where o.area_id = ${tx.area} and r.case_id = ${caseId} and o.for_person is not null and o.tool_kind = 'read'
      and o.tool in (select jsonb_array_elements_text(${JSON.stringify(reads)}::text::jsonb))
      and (o.run_id <> ${runId} or o.id in (select jsonb_array_elements_text(${JSON.stringify(observationIds)}::text::jsonb))) limit 1`
  if (rows.length > 0) return true
  const heard = await sql`
    with heard as (
      select a.run_id, a.details->>'step' as step, e.number from runs r
        join run_events a on a.area_id = r.area_id and a.run_id = r.id and a.type = 'action.asked' and a.details->'tool'->>'kind' = 'read'
          and a.details->>'agentId' is not null and a.details->>'forPerson' is not null
          and a.details->'tool'->>'id' in (select jsonb_array_elements_text(${JSON.stringify(reads)}::text::jsonb))
        join run_events e on e.area_id = a.area_id and e.run_id = a.run_id and e.number > a.number and e.type in ('action.refused', 'action.failed')
          and e.details->>'requestKey' = a.details->>'requestKey'
          and e.details->'problem'->>'code' not in (select jsonb_array_elements_text(${JSON.stringify(ENDED_BY_US)}::text::jsonb))
      where r.area_id = ${tx.area} and r.case_id = ${caseId}
    ), ended as (
      select h.step, f.details as how from heard h
        join run_events f on f.area_id = ${tx.area} and f.run_id = h.run_id and f.type = 'step.finished' and f.number > h.number
          and (f.details->>'step' = h.step or starts_with(h.step, (f.details->>'step') || '/'))
      where h.run_id = ${runId}
    )
    select 1 from heard h where h.run_id <> ${runId}
      or exists (
        select 1 from ended f where f.step = h.step and f.how->>'result' = 'done' and not exists (
          select 1 from jsonb_array_elements_text(coalesce(f.how->'observationIds', '[]')) one
            where one not in (select jsonb_array_elements_text(${JSON.stringify(observationIds)}::text::jsonb))))
      or (split_part(h.step, '/', 1) = split_part(${during ?? ''}::text, '/', 1) and not exists (select 1 from ended f where f.step = h.step))
    limit 1`
  return heard.length > 0
}
