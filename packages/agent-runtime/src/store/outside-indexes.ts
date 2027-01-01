/**
 * What the Runtime knows of an index of its own in a vector store of the company (KBS-7): where it is, how far it is, and which documents stand in
 * it. The vectors themselves lie in `search_vectors`, so everything over there can be written again. `search/own-writer.ts` is the only one that
 * changes any of this, one program at a time.
 */
import { all, type AreaTx, one, partOf, sqlOf } from './internal.ts'
import { numbersOf } from './vectors.ts'

/** `begins`: the store is being asked to make it. `fills`: nobody searches in it yet. `goes`: it is to be taken away. `left`: the Runtime cannot reach it any more. */
export type OwnIndexState = 'begins' | 'fills' | 'ready' | 'goes' | 'left'

export interface OwnIndexRow {
  id: string
  base: string
  shelf: string
  connection: string
  place: string
  whose: string
  name: string
  /** The id that the store has given it, where it does not take our name. Null: it is known there by the name, or it is not made yet. */
  there: string | null
  model: string
  size: number
  /** The texts of the parts lie there, too. */
  texts: boolean
  state: OwnIndexState
  /** Of all versions up to this one, everything is in it. */
  wholeTo: number
  /** It was taken away, and nothing of it is over there any more. The row stays until its setting is gone in every program, so that none of them makes another one. */
  isGone: boolean
  madeAt: Date
  changedAt: Date
  failures: number
  nextAt: Date | null
  problem: string | null
}
export type NewOwnIndex = Pick<OwnIndexRow, 'id' | 'base' | 'shelf' | 'connection' | 'place' | 'whose' | 'name' | 'model' | 'size' | 'texts'>

/** As the last version that is whole in it: there is not even an index any more. */
const GONE = -1
/** No version is as high as this one. It is the largest whole number of PostgreSQL, and that of some stores. */
const NO_END = 2_147_483_647

const columns = (tx: AreaTx) => partOf(tx)`
  i.id::text as id, i.base_id as base, i.shelf_id::text as shelf, i.connection, i.place, i.whose, i.name, i.there, i.model, i.size, i.with_texts as texts, i.state, i.whole_to as "wholeTo", i.whole_to = ${GONE} as "isGone", i.made_at as "madeAt", i.changed_at as "changedAt",
  i.failures, i.next_at as "nextAt", i.problem`

/** All of the area, or those of one base. The oldest first. */
export async function listOwnIndexes(tx: AreaTx, base: string | null = null): Promise<OwnIndexRow[]> {
  return all(await sqlOf(tx)<OwnIndexRow>`select ${columns(tx)} from outside_indexes i where i.area_id = ${tx.area} and (${base}::text is null or i.base_id = ${base}) order by i.made_at, i.id`)
}

/** The one that answers questions with vectors of this model. Null: there is none, or not yet. */
export async function readyOwnIndex(tx: AreaTx, { base, shelf, place, model, texts }: Pick<OwnIndexRow, 'base' | 'shelf' | 'place' | 'model' | 'texts'>): Promise<OwnIndexRow | null> {
  return one(await sqlOf(tx)<OwnIndexRow>`
    select ${columns(tx)} from outside_indexes i where i.area_id = ${tx.area} and i.base_id = ${base} and i.shelf_id = ${shelf}::uuid and i.place = ${place} and i.model = ${model} and i.with_texts = ${texts} and i.state = 'ready' order by i.made_at desc limit 1`)
}

/** Written down before the store hears of it, so that nothing is over there that nobody here knows. The program that writes it holds it. */
export async function addOwnIndex(tx: AreaTx, { id, base, shelf, connection, place, whose, name, model, size, texts }: NewOwnIndex, held: { holder: string; at: Date; until: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into outside_indexes (area_id, id, base_id, shelf_id, connection, place, whose, name, model, size, with_texts, state, made_at, changed_at, held_by, held_until)
    values (${tx.area}, ${id}::uuid, ${base}, ${shelf}::uuid, ${connection}, ${place}, ${whose}, ${name}, ${model}, ${size}, ${texts}, 'begins', ${held.at}, ${held.at}, ${held.holder}, ${held.until})`
}

/** So that two programs do not make the first index of a base at the same moment. Until the end of the transaction. */
export async function lockOwnIndexesOf(tx: AreaTx, base: string): Promise<void> {
  await sqlOf(tx)`select pg_advisory_xact_lock(hashtextextended(${`outside_indexes/${tx.area}/${base}`}, 0))`
}

/** Null: another program has it now, or it is not its time yet. */
export async function takeOwnIndex(tx: AreaTx, id: string, held: { holder: string; at: Date; until: Date }): Promise<OwnIndexRow | null> {
  return one(await sqlOf(tx)<OwnIndexRow>`
    update outside_indexes i set held_by = ${held.holder}, held_until = ${held.until}
    where i.area_id = ${tx.area} and i.id = ${id}::uuid and (i.held_until is null or i.held_until <= ${held.at} or i.held_by = ${held.holder}) and (i.next_at is null or i.next_at <= ${held.at}) returning ${columns(tx)}`)
}
/** False: another program has it now, or it is gone. Then nothing of what was done may be written down. */
export async function holdOwnIndex(tx: AreaTx, id: string, holder: string, until: Date): Promise<boolean> {
  return (await sqlOf(tx)`update outside_indexes set held_until = ${until} where area_id = ${tx.area} and id = ${id}::uuid and held_by = ${holder} returning id`).length > 0
}
/** Those that this program holds: one of them, or all. */
export async function letGoOwnIndexes(tx: AreaTx, holder: string, id: string | null = null): Promise<void> {
  await sqlOf(tx)`update outside_indexes set held_by = null, held_until = null where area_id = ${tx.area} and held_by = ${holder} and (${id}::uuid is null or id = ${id}::uuid)`
}

export async function setOwnIndexState(tx: AreaTx, id: string, state: OwnIndexState, at: Date): Promise<void> {
  await sqlOf(tx)`update outside_indexes set state = ${state}, changed_at = ${at}, next_at = null where area_id = ${tx.area} and id = ${id}::uuid and state <> ${state}`
}
/** It is made now. `there`: the id that the store has given it. */
export async function ownIndexIsMade(tx: AreaTx, id: string, there: string | null, at: Date): Promise<void> {
  await sqlOf(tx)`update outside_indexes set there = ${there} where area_id = ${tx.area} and id = ${id}::uuid`
  await setOwnIndexState(tx, id, 'fills', at)
}
/** Null: it is gone. */
export async function stateOfOwnIndex(tx: AreaTx, id: string): Promise<OwnIndexState | null> {
  return one(await sqlOf(tx)<{ state: OwnIndexState }>`select state from outside_indexes where area_id = ${tx.area} and id = ${id}::uuid`)?.state ?? null
}
/** Nothing is over there any more: it has to be made, and all has to be written, once more. */
export async function startOwnIndexAnew(tx: AreaTx, id: string, at: Date): Promise<void> {
  // the index before its documents, as whoever deletes it
  await sqlOf(tx)`update outside_indexes set state = 'begins', there = null, whole_to = 0, changed_at = ${at} where area_id = ${tx.area} and id = ${id}::uuid and state in ('fills', 'ready')`
  await sqlOf(tx)`delete from outside_documents where area_id = ${tx.area} and index_id = ${id}::uuid`
}
/** Who may read a document of this shelf has changed, or one is gone, and no version says so: an index of the shelf is to be looked through once more. */
export async function ownIndexesAreBehind(tx: AreaTx, shelf: string): Promise<void> {
  const sql = sqlOf(tx)
  // held also where it is not whole yet: who finds that it is (`ownIndexIsWhole`) waits here, and sees what has changed
  await sql`select from outside_indexes where area_id = ${tx.area} and shelf_id = ${shelf}::uuid order by id for no key update`
  await sql`update outside_indexes set whole_to = 0 where area_id = ${tx.area} and shelf_id = ${shelf}::uuid and whole_to > 0`
}
/** `null`: it has worked. `isUsual`: waiting for it is no failure. */
export async function sayHowOwnIndexIs(tx: AreaTx, id: string, now: { problem: string; nextAt: Date; isUsual?: boolean } | null): Promise<void> {
  await sqlOf(tx)`
    update outside_indexes set failures = case when ${now === null}::boolean then 0 when ${now?.isUsual === true}::boolean then failures else failures + 1 end, problem = ${now?.problem ?? null}, next_at = ${now?.nextAt ?? null}
    where area_id = ${tx.area} and id = ${id}::uuid and (${now !== null}::boolean or failures > 0 or problem is not null)`
}
/** Somebody has put something right: nobody waits any longer, and the next failure is a first one again. */
export async function hurryOwnIndexes(tx: AreaTx, base: string): Promise<void> {
  await sqlOf(tx)`update outside_indexes set next_at = null, failures = 0 where area_id = ${tx.area} and base_id = ${base} and next_at is not null`
}

/** Nothing of it is over there any more, and its setting still is here. */
export async function ownIndexIsGone(tx: AreaTx, id: string, at: Date): Promise<void> {
  // the index before its documents, as whoever deletes it
  await sqlOf(tx)`update outside_indexes set whole_to = ${GONE}, changed_at = ${at}, failures = 0, problem = null, next_at = null where area_id = ${tx.area} and id = ${id}::uuid and state = 'goes'`
  await sqlOf(tx)`delete from outside_documents where area_id = ${tx.area} and index_id = ${id}::uuid`
}
/** With what was known of its documents. */
export async function deleteOwnIndex(tx: AreaTx, id: string): Promise<void> {
  await sqlOf(tx)`delete from outside_indexes where area_id = ${tx.area} and id = ${id}::uuid`
}

/** The versions in which a document of the base is found. One that somebody has gone back to can have a gap in them, and the store does not know of it: the search asks here once more. */
const first = (tx: AreaTx) => partOf(tx)`lower(d.editions)`
const end = (tx: AreaTx) => partOf(tx)`coalesce(upper(d.editions), ${NO_END}::int)`
const mayRead = (tx: AreaTx) => partOf(tx)`md5(coalesce(to_jsonb(d.readers)::text, '*'))`
/** Of the documents `d`: all the vectors of this model are there that there will ever be. */
const isMade = (tx: AreaTx, model: string) => partOf(tx)`not exists (select 1 from search_work w where w.area_id = d.area_id and w.document_id = d.id and w.model = ${model} and not w.gave_up)`
const isAsWritten = (tx: AreaTx) => partOf(tx)`(o.document_id is not null and o.since = ${first(tx)} and o.until = ${end(tx)} and o.readers = ${mayRead(tx)})`
/** Of an index with texts: a part can have stayed here, because its text may not leave. */
const isAllThere = (tx: AreaTx, texts: boolean) => partOf(tx)`(not ${texts}::boolean or cardinality(o.numbers) >= d.parts)`
const withWritten = (tx: AreaTx, index: string) => partOf(tx)`search_documents d left join outside_documents o on o.area_id = d.area_id and o.index_id = ${index}::uuid and o.document_id = d.id`

export interface ToWrite {
  document: string
  parts: number
  since: number
  until: number
  /** Null: everybody who may search in the base. */
  readers: string[] | null
  /** As it is written down once it is over there. */
  readersDigest: string
  /** Of its parts, those that are over there already, in other versions or for other readers. */
  numbers: number[]
  /** In a store that keeps whole files: the ids of its files there. */
  files: string[]
}
export type Written = Pick<ToWrite, 'document' | 'since' | 'until' | 'readersDigest' | 'numbers'> & { files?: readonly string[] }
export type ToRemove = Pick<ToWrite, 'document' | 'numbers' | 'files'>

/** Documents that have to be written over there: they are not there yet, or stand in other versions now, or others may read them. Those that answer now come first. */
export async function documentsToWrite(tx: AreaTx, { id, shelf, model }: Pick<OwnIndexRow, 'id' | 'shelf' | 'model'>, most: number): Promise<ToWrite[]> {
  const rows = await sqlOf(tx)<Omit<ToWrite, 'readers' | 'numbers' | 'files'> & { readers: string | null; numbers: string; files: string }>`
    select d.id::text as document, d.parts, ${first(tx)} as since, ${end(tx)} as until, to_jsonb(d.readers)::text as readers, ${mayRead(tx)} as "readersDigest", coalesce(to_jsonb(o.numbers), '[]')::text as numbers, coalesce(to_jsonb(o.files), '[]')::text as files from ${withWritten(tx, id)}
    where d.area_id = ${tx.area} and d.shelf_id = ${shelf}::uuid and d.parts > 0 and not isempty(d.editions) and not ${isAsWritten(tx)} and ${isMade(tx, model)}
    order by upper_inf(d.editions) desc, d.id limit ${most}`
  return all(rows).map((row) => ({ ...row, readers: row.readers === null ? null : (JSON.parse(row.readers) as string[]), numbers: JSON.parse(row.numbers) as number[], files: JSON.parse(row.files) as string[] }))
}

/** They are over there now. */
export async function documentsAreWritten(tx: AreaTx, index: string, documents: readonly Written[]): Promise<void> {
  if (documents.length === 0) return
  const rows = documents.map(({ document, since, until, readersDigest: readers, numbers, files = [] }) => ({ document, since, until, readers, numbers: `{${numbers.join(',')}}`, files }))
  await sqlOf(tx)`
    insert into outside_documents (area_id, index_id, document_id, numbers, since, until, readers, files)
    select ${tx.area}, ${index}::uuid, r.document, r.numbers::int[], r.since, r.until, r.readers, array(select jsonb_array_elements_text(r.files)) from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as r (document uuid, numbers text, since int, until int, readers text, files jsonb)
    on conflict (area_id, index_id, document_id) do update set numbers = excluded.numbers, since = excluded.since, until = excluded.until, readers = excluded.readers, files = excluded.files`
}

/** Documents that are over there, and not here any more: a version was too old, or somebody has deleted them for good. */
export async function documentsToRemove(tx: AreaTx, { id, shelf }: Pick<OwnIndexRow, 'id' | 'shelf'>, most: number): Promise<ToRemove[]> {
  const rows = await sqlOf(tx)<{ document: string; numbers: string; files: string }>`
    select o.document_id::text as document, to_jsonb(o.numbers)::text as numbers, to_jsonb(o.files)::text as files from outside_documents o
    where o.area_id = ${tx.area} and o.index_id = ${id}::uuid and not exists (select 1 from search_documents d where d.area_id = o.area_id and d.id = o.document_id and d.shelf_id = ${shelf}::uuid and not isempty(d.editions))
    order by o.document_id limit ${most}`
  return all(rows).map(({ document, numbers, files }) => ({ document, numbers: JSON.parse(numbers) as number[], files: JSON.parse(files) as string[] }))
}
/** Of a store that keeps whole files: how many of them there have to be over there, */
export async function countOwnFiles(tx: AreaTx, index: string): Promise<number> {
  return one(await sqlOf(tx)<{ files: number }>`select coalesce(sum(cardinality(files)), 0)::int as files from outside_documents where area_id = ${tx.area} and index_id = ${index}::uuid`)!.files
}
/** and which ones. */
export async function listOwnFiles(tx: AreaTx, index: string): Promise<Array<{ document: string; files: string[] }>> {
  const rows = await sqlOf(tx)<{ document: string; files: string }>`select document_id::text as document, to_jsonb(files)::text as files from outside_documents where area_id = ${tx.area} and index_id = ${index}::uuid and cardinality(files) > 0`
  return all(rows).map(({ document, files }) => ({ document, files: JSON.parse(files) as string[] }))
}
export async function documentsAreRemoved(tx: AreaTx, index: string, documents: readonly string[]): Promise<void> {
  await sqlOf(tx)`delete from outside_documents where area_id = ${tx.area} and index_id = ${index}::uuid and document_id = any(array(select jsonb_array_elements_text(${JSON.stringify(documents)}::text::jsonb)::uuid))`
}

/** When nothing waits any more, all versions that there are now are whole over there. Never, as long as a part had to stay here. Gives back up to which one they are. */
export async function ownIndexIsWhole(tx: AreaTx, { id, base, shelf, model, texts }: Pick<OwnIndexRow, 'id' | 'base' | 'shelf' | 'model' | 'texts'>): Promise<number | null> {
  const sql = sqlOf(tx)
  // held by a statement of its own: one that waited here for somebody who changes who may read a document (`ownIndexesAreBehind`) would still see the readers of before
  await sql`select from outside_indexes where area_id = ${tx.area} and id = ${id}::uuid for no key update`
  // one statement: a version that comes in the middle is not taken for one that is there
  return one(await sql<{ wholeTo: number }>`
    update outside_indexes i set whole_to = b.latest from knowledge_bases b
    where i.area_id = ${tx.area} and i.id = ${id}::uuid and b.area_id = i.area_id and b.id = ${base} and b.shelf_id = ${shelf}::uuid and not exists (
      select 1 from ${withWritten(tx, id)} where d.area_id = ${tx.area} and d.shelf_id = ${shelf}::uuid and d.parts > 0 and not isempty(d.editions) and not (${isAsWritten(tx)} and ${isMade(tx, model)} and ${isAllThere(tx, texts)}))
    returning i.whole_to as "wholeTo"`)?.wholeTo ?? null
}

/** Documents of an edition that a search cannot find over there yet, although their vectors are here: it compares them itself. At most `most`. */
export async function documentsNotThere(tx: AreaTx, { id, shelf, model, texts }: Pick<OwnIndexRow, 'id' | 'shelf' | 'model' | 'texts'>, edition: number, most: number): Promise<Array<{ id: string; parts: number }>> {
  return all(await sqlOf(tx)<{ id: string; parts: number }>`
    select d.id::text as id, d.parts from ${withWritten(tx, id)}
    where d.area_id = ${tx.area} and d.shelf_id = ${shelf}::uuid and d.parts > 0 and d.editions @> ${edition}::int
      and not (o.document_id is not null and o.since <= ${edition}::int and o.until > ${edition}::int and o.readers = ${mayRead(tx)} and ${isAllThere(tx, texts)}) and ${isMade(tx, model)} limit ${most}`)
}

/** Numbers of each vector that this model has made for the shelf. Null: there is none yet. */
export async function sizeOfVectors(tx: AreaTx, { shelf, model }: Pick<OwnIndexRow, 'shelf' | 'model'>): Promise<number | null> {
  return one(await sqlOf(tx)<{ size: number }>`select cardinality(embedding) as size from search_vectors where area_id = ${tx.area} and shelf_id = ${shelf}::uuid and model = ${model} limit 1`)?.size ?? null
}
/** A vector that is over there, with the text of its part and a version in which it is found. Null: there is none. */
export async function oneWritten(tx: AreaTx, { id, model }: Pick<OwnIndexRow, 'id' | 'model'>): Promise<{ vector: Float32Array; text: string; version: number } | null> {
  const row = one(await sqlOf(tx)<{ embedding: Uint8Array; text: string; version: number }>`
    select array_send(v.embedding) as embedding, p.text, o.since as version from outside_documents o join search_vectors v on v.area_id = o.area_id and v.document_id = o.document_id and v.model = ${model} and v.number = any(o.numbers)
      join search_parts p on p.area_id = v.area_id and p.document_id = v.document_id and p.number = v.number
    where o.area_id = ${tx.area} and o.index_id = ${id}::uuid order by o.document_id, v.number limit 1`)
  return row && { vector: numbersOf(row.embedding), text: row.text, version: row.version }
}

export interface OwnIndexCounts {
  /** Those of the newest version of the base, as its own page counts them. The older ones that are still kept lie there, too. */
  documents: number
  parts: number
  /** Documents that have to be written there, with those whose vectors are still being made. */
  waiting: number
}
export async function countOwnIndex(tx: AreaTx, { id, shelf }: Pick<OwnIndexRow, 'id' | 'shelf'>): Promise<OwnIndexCounts> {
  return one(await sqlOf(tx)<OwnIndexCounts>`
    select t.documents, t.parts, (select count(*)::int from ${withWritten(tx, id)} where d.area_id = ${tx.area} and d.shelf_id = ${shelf}::uuid and d.parts > 0 and not isempty(d.editions) and not ${isAsWritten(tx)}) as waiting
    from (select count(*)::int as documents, coalesce(sum(cardinality(o.numbers)), 0)::int as parts
      from outside_documents o join search_documents d on d.area_id = o.area_id and d.id = o.document_id and upper_inf(d.editions) where o.area_id = ${tx.area} and o.index_id = ${id}::uuid) t`)!
}
