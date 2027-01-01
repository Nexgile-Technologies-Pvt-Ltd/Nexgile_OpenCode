/**
 * The index over what agents remember (#2081, docs/agents/memory.md): the words of the newest version of each entry, and its vector by the model of
 * the area. `read_by` in `agent_memory_state` says how far an entry is. What an agent does not read any more is in no answer, also while its rows
 * are still there. What of it answers a question is decided in `../agent-memory`.
 */
import { holdMemories, originColumns } from './agent-memory.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import type { MemoryEntryKey, MemoryEntryListed } from './memory-seen.ts'
import { byTheIndex, COMPARED_ONE_BY_ONE, comparedWith, numbersOf, sized, TAKEN_AT_LEAST } from './vectors.ts'

/** An entry that is still to be read, as its newest version stands. */
export interface MemoryToRead extends MemoryEntryKey {
  version: number
  text: string
  /** Null: a person or a program has written it. */
  runId: string | null
}

/** Of which agent. Null: of every one. Both empty: what programs have written. */
export interface MemoryOfAgent {
  package: string | null
  agent: string | null
  /** Only of memories about one of these fields. Empty text: those of all cases of the area. */
  fields?: readonly string[] | null
  /** Only of these memories. */
  memories?: readonly string[] | null
  /** Without what programs have written. */
  isOfAgents?: boolean
  /** Such as agreement. Empty text: those of which nobody has said the kind. */
  kind?: string | null
  /** Of these kinds none. */
  without?: readonly string[]
  /** Where a program has it from, such as CRM. */
  source?: string | null
}

/** For the kind of an entry in `agent_memory_state`. `kind`: such as agreement, or an empty text for those of which nobody has said one. `without`: of these kinds none. */
export const ofKind = (tx: AreaTx, { kind = null, without = [] }: Pick<MemoryOfAgent, 'kind' | 'without'>, state: 's' | 'n' = 's') => {
  const part = partOf(tx)
  const column = state === 's' ? part`s.kind` : part`n.kind`
  return part`${kind === null ? part`` : kind === '' ? part`and ${column} is null` : part`and ${column} = ${kind}`}
    ${without.length === 0 ? part`` : part`and (${column} is null or ${column} not in (select jsonb_array_elements_text(${JSON.stringify(without)}::text::jsonb)))`}`
}

/** For an `s` with the area, the memory and the number of an entry. */
const ofOwners = (tx: AreaTx, { fields = null, memories = null, isOfAgents = false, kind = null, without = [], source = null }: Omit<MemoryOfAgent, 'package' | 'agent'>) => {
  const [some, these] = [fields && JSON.stringify(fields), memories && JSON.stringify(memories)]
  const part = partOf(tx)
  return part`
    ${isOfAgents ? part`and exists (select from agent_memories a where a.area_id = s.area_id and a.id = s.memory_id and a.package <> '')` : part``}
    ${kind === null && source === null && without.length === 0 ? part`` : part`and exists (select from agent_memory_state n where n.area_id = s.area_id and n.memory_id = s.memory_id and n.number = s.number ${ofKind(tx, { kind, without }, 'n')}
      and (${source}::text is null or exists (select from agent_memory_entries w where w.area_id = n.area_id and w.memory_id = n.memory_id and w.number = n.number and w.version = n.version and w.source = ${source})))`}
    and (${these}::text is null or s.memory_id in (select jsonb_array_elements_text(${these}::text::jsonb)))
    and (${some}::text is null or exists (select from agent_memories o where o.area_id = s.area_id and o.id = s.memory_id and o.field in (select jsonb_array_elements_text(${some}::text::jsonb))))`
}

/** The area as a word: each search for a word names it too. No text gets it, because the program cuts words at signs. */
const areaWord = (area: string): string => `:${area}`
const quoted = (word: string): string => `'${word.replaceAll("'", "''")}'`

/** The words by which these entries are found. A version that is not the newest one any more is left out. */
export async function addMemoryWords(tx: AreaTx, entries: ReadonlyArray<MemoryEntryKey & { version: number; words: readonly string[] }>): Promise<void> {
  if (entries.length === 0) return
  const rows = JSON.stringify(entries.map(({ memory, number, version, words }) => ({ memory, number, version, words: [...words, areaWord(tx.area)] })))
  await sqlOf(tx)`
    with newest as (
      update agent_memory_state s set read_by = '', reading_until = null from jsonb_to_recordset(${rows}::text::jsonb) as r (memory text, number int, version int, words jsonb)
      where s.area_id = ${tx.area} and s.memory_id = r.memory and s.number = r.number and s.version = r.version returning s.memory_id, s.number, s.version, r.words
    )
    insert into agent_memory_search as m (area_id, memory_id, number, version, words)
    select ${tx.area}, memory_id, number, version, array_to_tsvector(array(select distinct jsonb_array_elements_text(words))) from newest
    on conflict (area_id, memory_id, number) do update set version = excluded.version, words = excluded.words, model = null, embedding = null`
}

/** Entries whose words nobody has written down: from before there was a search, or by a program that knows nothing of it. They are held with their memories, so of two programs each gets others. */
export async function takeMemoryWithoutWords(tx: AreaTx, most: number): Promise<MemoryToRead[]> {
  return all(await sqlOf(tx)<MemoryToRead>`
    select s.memory_id as memory, s.number, s.version, e.text, e.run_id as "runId"
    from agent_memory_state s join agent_memory_entries e on e.area_id = s.area_id and e.memory_id = s.memory_id and e.number = s.number and e.version = s.version
      join agent_memories m on m.area_id = s.area_id and m.id = s.memory_id
    where s.area_id = ${tx.area} and s.read_by is null and s.deletion_id is null order by s.memory_id, s.number limit ${most} for no key update of m skip locked for update of s skip locked`)
}

/** Entries that need a vector of this model. Until then no other program gets them. */
export async function takeMemoryWithoutVector(tx: AreaTx, model: string, { most, now, until }: { most: number; now: Date; until: Date }): Promise<MemoryToRead[]> {
  return all(await sqlOf(tx)<MemoryToRead>`
    with taken as (
      select memory_id, number from agent_memory_state where area_id = ${tx.area} and (read_by < ${model} or read_by > ${model}) and deletion_id is null and until > ${now}
        and (reading_until is null or reading_until < ${now}) order by read_by, memory_id, number limit ${most} for update skip locked
    )
    update agent_memory_state s set reading_until = ${until} from taken t join agent_memory_entries e on e.area_id = ${tx.area} and e.memory_id = t.memory_id and e.number = t.number
    where s.area_id = ${tx.area} and s.memory_id = t.memory_id and s.number = t.number and e.version = s.version returning s.memory_id as memory, s.number, s.version, e.text, e.run_id as "runId"`)
}

/** Null in the place of a vector: this model has none for the text. An entry that is another one by now, or gone, is left out. */
export async function addMemoryVectors(tx: AreaTx, model: string, vectors: ReadonlyArray<MemoryEntryKey & { version: number; vector: ArrayLike<number> | null }>): Promise<void> {
  if (vectors.length === 0) return
  const rows = JSON.stringify(vectors.map(({ memory, number, version, vector }) => ({ memory, number, version, embedding: vector && `{${sized(vector)}}` })))
  await holdMemories(tx, vectors.map(({ memory }) => memory))
  await sqlOf(tx)`
    with newest as (
      update agent_memory_state s set read_by = ${model}, reading_until = null from jsonb_to_recordset(${rows}::text::jsonb) as r (memory text, number int, version int, embedding text)
      where s.area_id = ${tx.area} and s.memory_id = r.memory and s.number = r.number and s.version = r.version and s.read_by is not null returning s.memory_id, s.number, s.version, r.embedding
    )
    update agent_memory_search m set model = ${model}, embedding = n.embedding::real[] from newest n
    where m.area_id = ${tx.area} and m.memory_id = n.memory_id and m.number = n.number and m.version = n.version`
}

/** Others may read these again: the model did not answer, or the program ends. */
export async function letGoMemory(tx: AreaTx, entries: readonly MemoryEntryKey[]): Promise<void> {
  if (entries.length === 0) return
  await holdMemories(tx, entries.map(({ memory }) => memory))
  await sqlOf(tx)`
    update agent_memory_state s set reading_until = null from jsonb_to_recordset(${JSON.stringify(entries)}::text::jsonb) as r (memory text, number int)
    where s.area_id = ${tx.area} and s.memory_id = r.memory and s.number = r.number and s.reading_until is not null`
}

/** The vectors of one memory by this model, by the number of the entry. Only of what an agent still reads: the subject of the memory stands in the question itself. */
export async function vectorsOfMemory(tx: AreaTx, memoryId: string, model: string): Promise<Array<{ number: number; embedding: Float32Array }>> {
  const rows = await sqlOf(tx)<{ number: number; embedding: Uint8Array }>`
    select v.number, array_send(v.embedding) as embedding from agent_memory_search v
      join agent_memory_state s on s.area_id = v.area_id and s.memory_id = v.memory_id and s.number = v.number and s.version = v.version
    where v.area_id = ${tx.area} and v.memory_id = ${memoryId} and v.model = ${model} and v.embedding is not null and s.deletion_id is null order by v.number`
  return all(rows).map(({ number, embedding }) => ({ number, embedding: numbersOf(embedding) }))
}

/** How many entries agents still read, of all or of one agent, and how many of them have a vector of this model or will never have one. */
export async function countMemoryRead(tx: AreaTx, model: string | null, { package: name, agent, ...owners }: MemoryOfAgent, now: Date): Promise<{ entries: number; read: number }> {
  return one(await sqlOf(tx)<{ entries: number; read: number }>`
    select count(*)::int as entries, (count(*) filter (where read_by = ${model}))::int as read from agent_memory_state s
    where s.area_id = ${tx.area} and s.until > ${now} and s.deletion_id is null and (${name}::text is null or s.package = ${name}) and (${agent}::text is null or s.agent = ${agent}) ${ofOwners(tx, owners)}`)!
}

export interface NearMemory extends MemoryEntryKey {
  /** The cosine: 1 is the same direction. */
  likeness: number
}

/** `entries`: how many there are to compare, as `countMemoryRead` has counted them. Only with pgvector; without it, `readMemoryVectors` gives them all. */
export async function nearestMemory(tx: AreaTx, { model, vector, most, entries, now, package: name, agent, ...owners }: MemoryOfAgent & { model: string; vector: ArrayLike<number>; most: number; entries: number; now: Date }): Promise<NearMemory[]> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const { distance, isOfSize } = comparedWith(tx, vector)
  const from = part`
    from agent_memory_search v join agent_memory_state s on s.area_id = v.area_id and s.memory_id = v.memory_id and s.number = v.number and s.version = v.version
    where v.area_id = ${tx.area} and v.model = ${model} and ${isOfSize} and s.deletion_id is null and s.until > ${now} and (${name}::text is null or s.package = ${name}) and (${agent}::text is null or s.agent = ${agent}) ${ofOwners(tx, owners)}`
  if (entries <= COMPARED_ONE_BY_ONE)
    return all(await sql<NearMemory>`
      with near as materialized (select v.memory_id, v.number, ${distance} as distance ${from})
      select memory_id as memory, number, (1 - distance)::float8 as likeness from near order by distance, memory_id, number limit ${most}`)
  await byTheIndex(tx)
  const near = all(await sql<NearMemory>`select v.memory_id as memory, v.number, (1 - (${distance}))::float8 as likeness ${from} order by ${distance} limit ${Math.max(TAKEN_AT_LEAST, most)}`)
  return near.sort((a, b) => b.likeness - a.likeness || (a.memory < b.memory ? -1 : a.memory > b.memory ? 1 : a.number - b.number)).slice(0, most)
}

/** The vectors of the area by this model, for a program that compares them itself: `most` after `after`. */
export async function readMemoryVectors(tx: AreaTx, { model, after, most, now, package: name, agent, ...owners }: MemoryOfAgent & { model: string; after: MemoryEntryKey | null; most: number; now: Date }): Promise<Array<MemoryEntryKey & { embedding: Float32Array }>> {
  const rows = await sqlOf(tx)<MemoryEntryKey & { embedding: Uint8Array }>`
    select v.memory_id as memory, v.number, array_send(v.embedding) as embedding
    from agent_memory_search v join agent_memory_state s on s.area_id = v.area_id and s.memory_id = v.memory_id and s.number = v.number and s.version = v.version
    where v.area_id = ${tx.area} and v.model = ${model} and v.embedding is not null and s.deletion_id is null and s.until > ${now}
      and (${name}::text is null or s.package = ${name}) and (${agent}::text is null or s.agent = ${agent}) ${ofOwners(tx, owners)}
      and (${after?.memory ?? null}::text is null or (v.memory_id, v.number) > (${after?.memory ?? null}::text, ${after?.number ?? 0}::int))
    order by v.memory_id, v.number limit ${most}`
  return all(rows).map(({ embedding, ...key }) => ({ ...key, embedding: numbersOf(embedding) }))
}

/** `asked`: searches for the index of words, each for one word or for several together. At most `most` entries for each. `number` counts them from 1. */
export async function memoryWithWords(tx: AreaTx, { asked, most, now, package: name, agent, ...owners }: MemoryOfAgent & { asked: readonly string[]; most: number; now: Date }): Promise<Array<MemoryEntryKey & { asked: number }>> {
  const words = JSON.stringify(asked.map((one) => `${quoted(areaWord(tx.area))} & (${one})`))
  return all(await sqlOf(tx)<MemoryEntryKey & { asked: number }>`
    select s.asked, s.memory_id as memory, s.number from (select ${tx.area}::text as area_id, w.* from memory_with_words(array(select jsonb_array_elements_text(${words}::text::jsonb)), ${most}::int, ${now}::timestamptz, ${name}::text, ${agent}::text) w) s
    where true ${ofOwners(tx, owners)}`)
}

/** These entries as people see them, in any order. What agents do not read any more is not among them. */
export async function readMemoryEntries(tx: AreaTx, keys: readonly MemoryEntryKey[], now: Date): Promise<MemoryEntryListed[]> {
  if (keys.length === 0) return []
  return all(await sqlOf(tx)<MemoryEntryListed>`
    select m.id, m.package, m.agent, nullif(m.field, '') as field, m.subject, s.number, s.version, e.text, e.person, e.run_id as "runId", c.key as "caseKey",
      s.changed_at as at, s.until, s.idle_since as "idleSince", memory_is_held(s.area_id, s.memory_id, s.number) as "isHeld", ${originColumns(tx)}
    from (select distinct memory, number from jsonb_to_recordset(${JSON.stringify(keys)}::text::jsonb) as k (memory text, number int)) k
      join agent_memory_state s on s.area_id = ${tx.area} and s.memory_id = k.memory and s.number = k.number
      join agent_memories m on m.area_id = s.area_id and m.id = s.memory_id
      join agent_memory_entries e on e.area_id = s.area_id and e.memory_id = s.memory_id and e.number = s.number and e.version = s.version
      left join runs r on r.area_id = e.area_id and r.id = e.run_id left join cases c on c.area_id = r.area_id and c.id = r.case_id
    where s.until > ${now} and s.deletion_id is null`)
}
