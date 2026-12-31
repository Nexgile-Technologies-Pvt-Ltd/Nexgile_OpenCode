/**
 * What was done with the memory of an area lately (REM-3, #2167, docs/agents/memory.md): one row for each call of an agent or a program, for each deed of a
 * person, and for what the Runtime deletes by itself. No text stands there: `readEntriesOfCalls` gives those of the entries that are still there.
 */
import { all, type AreaTx, sqlOf } from './internal.ts'
import type { MemoryRow } from './agent-memory.ts'
import type { MemoryEntryKey } from './memory-seen.ts'

/** What the page counts. */
export const MEMORY_COUNTED = ['kept', 'read', 'changed', 'deleted', 'refused'] as const
/** `known`: it stood there already. `waits`: a person has to say yes. */
export const MEMORY_DID = [...MEMORY_COUNTED, 'known', 'waits'] as const
export type MemoryDid = (typeof MEMORY_DID)[number]
export const MEMORY_CALLERS = ['agent', 'program', 'person', 'runtime'] as const
export type MemoryCaller = (typeof MEMORY_CALLERS)[number]
export type MemoryEntryVersion = MemoryEntryKey & { version: number }

export interface NewMemoryCall {
  by: MemoryCaller
  /** The access key of a program, or the person. */
  who?: string | null
  /** Whose memory it is. Both empty: programs have written it. */
  package: string
  agent: string
  run?: { id: string; requestKey: string | null } | null
  /** Null: several, or none. */
  memory?: string | null
  did: MemoryDid
  why?: string
  count: number
  entries?: readonly MemoryEntryVersion[]
}

/** So many entries of one call are named. An agent gets no more in one look. */
const MOST_NAMED = 20

/** Of two at the same moment, the later one is the larger one. */
const newId = (): string => `memory-call-${Bun.randomUUIDv7()}`

/** The same call of a run counts once, however often it comes. */
export async function noteMemoryCalls(tx: AreaTx, calls: readonly NewMemoryCall[], at: Date): Promise<void> {
  if (calls.length === 0) return
  const rows = calls.map(({ by, who = null, package: name, agent, run = null, memory = null, did, why = '', count, entries = [] }) =>
    ({ id: newId(), by, who, package: name, agent, run: run?.id ?? null, key: run?.requestKey ?? null, memory, did, why, count, entries: entries.slice(0, MOST_NAMED).map((one) => [one.memory, one.number, one.version]) }))
  await sqlOf(tx)`
    insert into agent_memory_calls (area_id, id, at, by, who, package, agent, run_id, request_key, memory_id, did, why, count, entries)
    select ${tx.area}, c.id, ${at}, c.by, c.who, c.package, c.agent, c.run, c.key, c.memory, c.did, c.why, c.count, c.entries
    from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as c(id text, by text, who text, package text, agent text, run text, key text, memory text, did text, why text, count int, entries jsonb)
    on conflict do nothing`
}

/** A word or a model has said what these entries are. It is one line for each agent, however long the work of this number takes, and it counts along. */
export async function noteKindsGiven(tx: AreaTx, { job, package: name, agent, entries }: { job: number; package: string; agent: string; entries: readonly MemoryEntryVersion[] }, at: Date): Promise<void> {
  const named = JSON.stringify(entries.slice(0, MOST_NAMED).map((one) => [one.memory, one.number, one.version]))
  await sqlOf(tx)`
    insert into agent_memory_calls as c (area_id, id, at, by, package, agent, did, why, count, entries)
    values (${tx.area}, ${`memory-kinds-${job}-${name}/${agent}`}, ${at}, 'runtime', ${name}, ${agent}, 'changed', 'kinds', ${entries.length}, ${named}::text::jsonb)
    on conflict (area_id, id) do update set at = excluded.at, count = c.count + excluded.count`
}

/** What people have just begun to delete together, for each agent by itself. */
export async function noteMemoryDeletion(tx: AreaTx, { id, what, person, at }: { id: string; what: string; person: string; at: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into agent_memory_calls (area_id, id, at, by, who, package, agent, did, why, count)
    select ${tx.area}, ${newId()} || '-' || row_number() over (order by package, agent), ${at}, 'person', ${person}, package, agent, 'deleted', ${what}, count(*)::int from agent_memory_state where area_id = ${tx.area} and deletion_id = ${id} group by package, agent`
}

export interface MemoryCallCount {
  /** Which of the asked times it was after: 0 is before the first one. Null: over all of them. */
  after: number | null
  package: string | null
  agent: string | null
  did: MemoryDid
  /** How often it was done. */
  calls: number
  /** With how many entries. */
  entries: number
}

/** What was done since the first of these times, for each time and for each agent. */
export async function countMemoryCalls(tx: AreaTx, { times, now }: { times: readonly Date[]; now: Date }): Promise<MemoryCallCount[]> {
  return all(await sqlOf(tx)<MemoryCallCount>`
    with done as (
      select width_bucket(at, array(select jsonb_array_elements_text(${JSON.stringify(times)}::text::jsonb)::timestamptz)) as after, package, agent, did, count from agent_memory_calls
      where area_id = ${tx.area} and at >= ${times[0]!} and at <= ${now} and did in (select jsonb_array_elements_text(${JSON.stringify(MEMORY_COUNTED)}::text::jsonb))
    )
    select after, package, agent, did, count(*)::int as calls, sum(count)::int as entries from done group by grouping sets ((after, did), (package, agent, did)) order by after, package, agent, did`)
}

export interface MemoryCall {
  id: string
  at: Date
  by: MemoryCaller
  who: string | null
  /** The name of the access key. */
  keyName: string | null
  package: string
  agent: string
  runId: string | null
  /** The key of its case, such as the number of a letter. */
  caseKey: string | null
  memory: string | null
  did: MemoryDid
  why: string
  count: number
  entries: Array<[memory: string, number: number, version: number]>
}

export interface MemoryCallsOf {
  did?: MemoryDid | null
  by?: MemoryCaller | null
  package?: string | null
  agent?: string | null
}

/** The last calls, the newest first. */
export async function listMemoryCalls(tx: AreaTx, { did = null, by = null, package: name = null, agent = null }: MemoryCallsOf, { since, after, limit }: { since: Date; after: { at: Date; id: string } | null; limit: number }): Promise<MemoryCall[]> {
  return all(await sqlOf(tx)<MemoryCall>`
    select a.id, a.at, a.by, a.who, k.name as "keyName", a.package, a.agent, r.id as "runId", c.key as "caseKey", a.memory_id as memory, a.did, a.why, a.count, a.entries
    from agent_memory_calls a left join access_keys k on a.by = 'program' and k.area_id = a.area_id and k.id = a.who
      left join runs r on r.area_id = a.area_id and r.id = a.run_id left join cases c on c.area_id = r.area_id and c.id = r.case_id
    where a.area_id = ${tx.area} and a.at >= ${since} and (${did}::text is null or a.did = ${did}) and (${by}::text is null or a.by = ${by}) and (${name}::text is null or a.package = ${name}) and (${agent}::text is null or a.agent = ${agent})
      and (${after?.id ?? null}::text is null or (a.at, a.id) < (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::text))
    order by a.at desc, a.id desc limit ${limit}`)
}

export interface EntryOfCall extends MemoryRow {
  number: number
  version: number
  text: string
  kind: string | null
}

/** These entries as they stood in the call. One that is deleted since is left out. */
export async function readEntriesOfCalls(tx: AreaTx, entries: ReadonlyArray<MemoryCall['entries'][number]>, now: Date): Promise<EntryOfCall[]> {
  if (entries.length === 0) return []
  return all(await sqlOf(tx)<EntryOfCall>`
    select distinct m.id, m.package, m.agent, nullif(m.field, '') as field, m.subject, e.number, e.version, e.text, s.kind
    from (select one ->> 0 as memory, (one ->> 1)::int as number, (one ->> 2)::int as version from jsonb_array_elements(${JSON.stringify(entries)}::text::jsonb) one) w
      join agent_memories m on m.area_id = ${tx.area} and m.id = w.memory join agent_memory_state s on s.area_id = m.area_id and s.memory_id = m.id and s.number = w.number and s.until > ${now} and s.deletion_id is null
      join agent_memory_entries e on e.area_id = m.area_id and e.memory_id = m.id and e.number = w.number and e.version = w.version`)
}

export async function deleteOldMemoryCalls(tx: AreaTx, before: Date): Promise<void> {
  await sqlOf(tx)`delete from agent_memory_calls where area_id = ${tx.area} and at < ${before}`
}

/** The data of a case is deleted: nothing leads from here to these runs any more. What was done still counts. */
export async function forgetRunsOfCalls(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  await sqlOf(tx)`update agent_memory_calls set run_id = null, request_key = null where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))`
}
