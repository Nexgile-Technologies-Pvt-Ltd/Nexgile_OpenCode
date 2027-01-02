/**
 * The index for the search in documents (#1994): shelves with documents that are searched together, their parts with their words, and the vectors
 * of the parts, for each model its own. What decides which of the parts answer a question stands in `../search`.
 */
import type { VectorSupport } from '@nexgile/db/src/vector.ts'
import { readVectorSupport } from '@nexgile/db/src/vector.ts'
import type { InformationClass } from '@nexgile/agent-spec/classes'
import type { JsonObject } from '../contracts/json.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import { namesRecord } from './knowledge-records.ts'
import type { ReleaseRow } from './releases.ts'
import { madeSaveable, saveableJson } from './saveable.ts'
import { byTheIndex, comparedWith, isOneByOne, numbersOf, sized, TAKEN_AT_LEAST } from './vectors.ts'

export { isOneByOne }

export type ShelfKind = 'release' | 'base'

export interface ShelfRow {
  id: string
  kind: ShelfKind
  owner: string
  madeAt: Date
}

export interface NewSearchPart {
  place: string
  text: string
  /** Its words, each as often as it comes. */
  length: number
  /** The words by which it is found, each once: with those of its place and of the title. */
  words: readonly string[]
}

/** How the text of a document is cut, as a name: letters of a part, and how many of them stand in the next one again. */
export const cutName = ({ length, shared }: { length: number; shared: number }): string => `${length}/${shared}`

/**
 * How well the program reads files. Whoever changes the parts that come out of a file makes it one more (`documents/__tests__/reading.test.ts` says
 * when), and a knowledge base then says how many of its documents were read with an earlier one. They stay as they are until a person has them read again.
 */
export const READING = 5

export interface NewSearchDocument {
  id: string
  name: string
  title: string
  digest: string
  about: JsonObject
  parts: readonly NewSearchPart[]
  /** Null: it stands in no edition yet, so nobody finds it until somebody says from which one on it does. */
  fromEdition?: number | null
  /** What is known about it beside its text, in the form in which it is compared (`comparableFields` of the package format). */
  fields?: Readonly<Record<string, readonly string[]>>
  /** How its text was cut: `cutName`. */
  cut?: string
  /** Nobody waits for it: its vectors are made when no other document waits. */
  isLast?: boolean
  /** By its head and its markings, or that of its file (GRD-3). */
  class?: InformationClass | null
}

/** One part, by the document and its number there. */
export interface PartKey {
  document: string
  number: number
}

const keysJson = (keys: readonly PartKey[]): string => JSON.stringify(keys.map(({ document, number }) => ({ d: document, n: number })))
/** The shelf as one of the words of its parts, so that the index of the words finds only those of one shelf. No word has a ":" in it. */
export const shelfWord = (shelf: string): string => `:${shelf.replaceAll('-', '')}`

/** The shelf of this owner. Without `id`, one that is not there is not made. */
export async function takeShelf(tx: AreaTx, kind: ShelfKind, owner: string, make?: { id: string; at: Date }): Promise<(ShelfRow & { isNew: boolean }) | null> {
  const sql = sqlOf(tx)
  if (make) {
    const made = await sql`
      insert into search_shelves (area_id, id, kind, owner, made_at) values (${tx.area}, ${make.id}::uuid, ${kind}, ${owner}, ${make.at}) on conflict (area_id, kind, owner) do nothing returning id`
    if (made.length > 0) return { id: make.id, kind, owner, madeAt: make.at, isNew: true }
  }
  const row = one(await sql<ShelfRow>`select id::text as id, kind, owner, made_at as "madeAt" from search_shelves where area_id = ${tx.area} and kind = ${kind} and owner = ${owner}`)
  return row && { ...row, isNew: false }
}

export async function listShelves(tx: AreaTx, kind: ShelfKind): Promise<ShelfRow[]> {
  return all(await sqlOf(tx)<ShelfRow>`select id::text as id, kind, owner, made_at as "madeAt" from search_shelves where area_id = ${tx.area} and kind = ${kind} order by made_at, id`)
}

/** With its documents, their parts and their vectors. */
export async function deleteShelf(tx: AreaTx, id: string): Promise<boolean> {
  return (await sqlOf(tx)`delete from search_shelves where area_id = ${tx.area} and id = ${id}::uuid returning id`).length > 0
}

export async function deleteShelfOf(tx: AreaTx, kind: ShelfKind, owner: string): Promise<boolean> {
  return (await sqlOf(tx)`delete from search_shelves where area_id = ${tx.area} and kind = ${kind} and owner = ${owner} returning id`).length > 0
}

/** The newest releases of each package whose documents are kept ready, besides those in use: the one that comes next, and the ones to step back to. */
const NEWEST = 3
/** The releases whose documents are to be found: the active ones, those of open runs and tries, and the newest of each package, which may be active next. */
export async function listReleasesToSearch(tx: AreaTx): Promise<Array<Pick<ReleaseRow, 'package' | 'version' | 'digest'>>> {
  return all(await sqlOf(tx)<Pick<ReleaseRow, 'package' | 'version' | 'digest'>>`
    select package, version, digest from (
      select r.*, row_number() over (partition by r.package, r.is_draft, r.state order by r.installed_at desc, r.id desc) as place from releases r where r.area_id = ${tx.area}
    ) r
    where (r.place <= ${NEWEST} and r.state = 'installed' and not r.is_draft)
      or exists (select 1 from active_releases a where a.area_id = r.area_id and a.release_id = r.id)
      or exists (select 1 from runs x where x.area_id = r.area_id and x.release_id = r.id and x.ended_at is null)
    order by r.installed_at desc, r.id desc`)
}

/** Large documents go in pieces: a statement with 10,000 parts would hold all of them in memory twice. */
const PARTS_AT_ONCE = 200

/** Puts a document on a shelf, with all its parts. Each model of the shelf has it to do from now on. */
export async function addSearchDocument(tx: AreaTx, shelf: string, document: NewSearchDocument, at: Date): Promise<void> {
  const sql = sqlOf(tx)
  const { id, name, title, digest, about, parts, fromEdition = 1, fields = {}, cut = null, isLast = false, class: ofClass = null } = document
  await sql`
    insert into search_documents (area_id, id, shelf_id, name, title, digest, about, parts, words, editions, fields, cut, reading, class)
    values (${tx.area}, ${id}::uuid, ${shelf}::uuid, ${name}, ${madeSaveable(title)}, ${digest}, ${JSON.stringify(about)}::text::jsonb, ${parts.length}, ${parts.reduce((sum, part) => sum + part.length, 0)}, case when ${fromEdition}::int is null then '{}'::int4multirange else int4multirange(int4range(${fromEdition}::int, null)) end,
      ${saveableJson(fields)}::text::jsonb, coalesce(${cut}, '1600/0'), ${READING}, ${ofClass})`
  const word = shelfWord(shelf)
  for (let from = 0; from < parts.length; from += PARTS_AT_ONCE) {
    const rows = parts.slice(from, from + PARTS_AT_ONCE).map(({ place, text, length, words }, i) => ({ number: from + i + 1, place: madeSaveable(place), text: madeSaveable(text), length, words: [...words, word] }))
    await sql`
      insert into search_parts (area_id, document_id, number, shelf_id, length, place, text, words)
      select ${tx.area}, ${id}::uuid, r.number, ${shelf}::uuid, r.length, r.place, r.text, array_to_tsvector(array(select distinct jsonb_array_elements_text(r.words)))
      from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as r (number int, place text, text text, length int, words jsonb)`
  }
  if (parts.length > 0) {
    await sql`
      insert into search_work (area_id, document_id, model, shelf_id, since)
      select area_id, ${id}::uuid, model, shelf_id, case when ${isLast} then 'infinity' else ${at}::timestamptz end from search_models where area_id = ${tx.area} and shelf_id = ${shelf}::uuid`
  }
}

/** With their parts and vectors, and with what was read again of them for a knowledge base. */
export async function deleteDocuments(tx: AreaTx, documents: readonly string[]): Promise<void> {
  if (documents.length === 0) return
  const sql = sqlOf(tx)
  const ids = partOf(tx)`select jsonb_array_elements_text(${JSON.stringify(documents)}::text::jsonb)::uuid`
  await sql`
    delete from search_documents where area_id = ${tx.area}
      and id = any(array(${ids} union all select document_id from knowledge_rereads where area_id = ${tx.area} and document_id is not null and of = any(array(${ids}))))`
}

/** The reading of this program makes the same parts of their files, so nothing has to be made again. */
export async function partsAreOfNow(tx: AreaTx, documents: readonly string[]): Promise<void> {
  if (documents.length === 0) return
  await sqlOf(tx)`update search_documents set reading = ${READING} where area_id = ${tx.area} and id = any(array(select jsonb_array_elements_text(${JSON.stringify(documents)}::text::jsonb)::uuid)) and reading < ${READING}`
}

export interface ShelfModelRow {
  model: string
  uses: JsonObject
  madeAt: Date
  /** Null: documents that were on the shelf at the beginning still wait for their vectors. */
  readyAt: Date | null
}

/** Has the documents of the shelf read with this model, too. False: that was said before. */
export async function addShelfModel(tx: AreaTx, shelf: string, model: { model: string; uses: JsonObject }, at: Date): Promise<boolean> {
  const sql = sqlOf(tx)
  // this is asked again and again for every shelf, and nearly always the answer is that it was said before
  if ((await sql`select 1 from search_models where area_id = ${tx.area} and shelf_id = ${shelf}::uuid and model = ${model.model}`).length > 0) return false
  // whoever puts a document on the shelf at this moment ends first, or waits: otherwise neither of the two would see the other, and nobody would ever read that document
  await sql`select 1 from search_shelves where area_id = ${tx.area} and id = ${shelf}::uuid for update`
  const made = await sql`
    insert into search_models (area_id, shelf_id, model, uses, made_at) values (${tx.area}, ${shelf}::uuid, ${model.model}, ${JSON.stringify(model.uses)}::text::jsonb, ${at})
    on conflict (area_id, shelf_id, model) do nothing returning model`
  if (made.length === 0) return false
  await sql`
    insert into search_work (area_id, document_id, model, shelf_id, since)
    select area_id, id, ${model.model}, shelf_id, ${at} from search_documents where area_id = ${tx.area} and shelf_id = ${shelf}::uuid and parts > 0 for key share`
  await readyIfDone(tx, shelf, model.model, at)
  return true
}

/** The connection can have another name now, or the model there: what the vectors are of stays the same. */
export async function setModelUses(tx: AreaTx, model: string, uses: JsonObject): Promise<number> {
  const sql = sqlOf(tx)
  // two programs do this at the same moment, for many shelves: both in the same order
  await sql`select 1 from search_models where area_id = ${tx.area} and model = ${model} and uses <> ${JSON.stringify(uses)}::text::jsonb order by shelf_id for no key update`
  return (await sql`update search_models set uses = ${JSON.stringify(uses)}::text::jsonb where area_id = ${tx.area} and model = ${model} and uses <> ${JSON.stringify(uses)}::text::jsonb returning model`).length
}

export async function listShelfModels(tx: AreaTx, shelf: string): Promise<ShelfModelRow[]> {
  const rows = await sqlOf(tx)<Omit<ShelfModelRow, 'uses'> & { uses: string }>`
    select model, uses::text as uses, made_at as "madeAt", ready_at as "readyAt" from search_models where area_id = ${tx.area} and shelf_id = ${shelf}::uuid order by made_at, model`
  return all(rows).map((row) => ({ ...row, uses: JSON.parse(row.uses) as JsonObject }))
}

async function readyIfDone(tx: AreaTx, shelf: string, model: string, at: Date): Promise<void> {
  await sqlOf(tx)`
    update search_models m set ready_at = ${at} where area_id = ${tx.area} and shelf_id = ${shelf}::uuid and model = ${model} and ready_at is null
      and not exists (select 1 from search_work w where w.area_id = m.area_id and w.shelf_id = m.shelf_id and w.model = m.model and not w.gave_up)`
}

/**
 * Models of shelves on which another one of `wanted` is ready: nobody asks for their vectors any more. At most `most` vectors go at once, and the
 * model itself when there is none left. 0: nothing is to be done now. Vectors of a document that somebody deletes at this moment are left to them.
 */
export async function deleteOldVectors(tx: AreaTx, wanted: string, most: number): Promise<number> {
  const sql = sqlOf(tx)
  const old = one(await sql<{ shelf: string; model: string }>`
    select o.shelf_id::text as shelf, o.model from search_models o join search_models n on n.area_id = o.area_id and n.shelf_id = o.shelf_id and n.model = ${wanted} and n.ready_at is not null
    where o.area_id = ${tx.area} and o.model <> ${wanted} order by 1, 2 limit 1 for update of o skip locked`)
  if (!old) return 0
  // one table in each statement, and whole documents: joined, PostgreSQL goes through all of them again for each vector while it does not know yet how many there are
  const few = all(await sql<{ document: string }>`
    select distinct document_id::text as document from (select document_id from search_vectors where area_id = ${tx.area} and shelf_id = ${old.shelf}::uuid and model = ${old.model} limit ${most}) few`)
  const held = few.length === 0 ? [] : all(await sql<{ id: string }>`
    select id::text as id from search_documents where area_id = ${tx.area} and id in ${sql(few.map((row) => row.document))} order by id for key share skip locked`)
  const gone = held.length === 0 ? [] : await sql`
    delete from search_vectors where area_id = ${tx.area} and model = ${old.model} and document_id in ${sql(held.map((row) => row.id))} returning number`
  // the model goes in a turn of its own: its open work goes with it, and whoever deletes the document of that work could wait for a document that this turn holds
  if (gone.length > 0) return gone.length
  return (await sql`
    delete from search_models m where m.area_id = ${tx.area} and m.shelf_id = ${old.shelf}::uuid and m.model = ${old.model}
      and not exists (select 1 from search_vectors v where v.area_id = m.area_id and v.shelf_id = m.shelf_id and v.model = m.model) returning m.model`).length
}

export interface SearchWork {
  document: string
  shelf: string
  model: string
  title: string
  digest: string
  parts: number
  /** Such as `protected`, when the document has a class of information. */
  class: InformationClass | null
}

/** A shelf on which fewer documents wait goes before every larger one. A change of a knowledge base (200) and the documents of a package fit. */
const FEW_WAITING = 500

/**
 * Takes the next document that needs vectors of this model, for `holder` until `until`: no other program works on it meanwhile. One whose program
 * was stopped comes again after that. A shelf with few of them goes first, so that a corrected document does not wait until the hundred thousand
 * of another knowledge base are read. Among these the newest shelf goes first, because somebody waits for the release that was just installed. The
 * documents for which nobody waits (`isLast`, since "infinity") come after all others.
 */
export async function takeSearchWork(tx: AreaTx, model: string, holder: string, now: Date, until: Date): Promise<SearchWork | null> {
  const sql = sqlOf(tx)
  const isFree = partOf(tx)`not w.gave_up and (w.held_until is null or w.held_until <= ${now})`
  const shelves = all(await sql<{ id: string }>`
    select s.id::text as id from search_shelves s cross join lateral (
      select count(*)::int as waiting from (select 1 from search_work w where w.area_id = ${tx.area} and w.model = ${model} and w.shelf_id = s.id and w.since < 'infinity' and ${isFree} limit ${FEW_WAITING}) few) n
    where s.area_id = ${tx.area} and (n.waiting > 0 or exists (select 1 from search_work w where w.area_id = ${tx.area} and w.model = ${model} and w.shelf_id = s.id and ${isFree}))
    order by case when n.waiting = 0 then 2 when n.waiting >= ${FEW_WAITING} then 1 else 0 end, s.made_at desc, s.id`)
  let next: { document: string } | null = null
  // another program can have the last one of a shelf by now
  for (const { id } of shelves) {
    next = one(await sql<{ document: string }>`
      select w.document_id::text as document from search_work w where w.area_id = ${tx.area} and w.model = ${model} and w.shelf_id = ${id}::uuid and ${isFree}
      order by w.since, w.document_id limit 1 for update of w skip locked`)
    if (next) break
  }
  if (!next) return null
  return one(await sql<SearchWork>`
    update search_work w set held_by = ${holder}, held_until = ${until} from search_documents d
    where w.area_id = ${tx.area} and w.document_id = ${next.document}::uuid and w.model = ${model} and d.area_id = w.area_id and d.id = w.document_id
    returning w.document_id::text as document, w.shelf_id::text as shelf, w.model, d.title, d.digest, d.parts, d.class`)
}

/** False: it is gone, such as one that somebody has erased while a model read it. */
export async function hasDocument(tx: AreaTx, id: string): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from search_documents where area_id = ${tx.area} and id = ${id}::uuid`).length > 0
}

/** Whoever deletes a shelf or a document has that row first, and then all that belongs to it. So whoever writes vectors of a document asks for these two before any other row. */
const keepDocument = (tx: AreaTx, id: string) => sqlOf(tx)`
  select 1 from search_documents d join search_shelves s on s.area_id = d.area_id and s.id = d.shelf_id where d.area_id = ${tx.area} and d.id = ${id}::uuid for key share of s, d`

/** False: another program has it now, or the document is gone. Then nothing of what was made may be written. */
export async function holdSearchWork(tx: AreaTx, { document, model }: Pick<SearchWork, 'document' | 'model'>, holder: string, until: Date): Promise<boolean> {
  await keepDocument(tx, document)
  return (await sqlOf(tx)`
    update search_work set held_until = ${until} where area_id = ${tx.area} and document_id = ${document}::uuid and model = ${model} and held_by = ${holder} returning model`).length > 0
}

/** Takes over the vectors of a document with the same title and the same parts, such as that of the release before. How many there were. */
export async function copyVectors(tx: AreaTx, { document, model, title, digest, shelf }: Pick<SearchWork, 'document' | 'model' | 'title' | 'digest' | 'shelf'>): Promise<number> {
  if ((await keepDocument(tx, document)).length === 0) return 0
  return (await sqlOf(tx)`
    insert into search_vectors (area_id, document_id, model, number, shelf_id, embedding)
    select v.area_id, ${document}::uuid, v.model, v.number, ${shelf}::uuid, v.embedding from search_vectors v
    where v.area_id = ${tx.area} and v.model = ${model} and v.document_id = (
      select d.id from search_documents d where d.area_id = ${tx.area} and d.digest = ${digest} and d.title = ${title} and d.id <> ${document}::uuid
        and exists (select 1 from search_vectors o where o.area_id = d.area_id and o.document_id = d.id and o.model = ${model})
        and not exists (select 1 from search_work w where w.area_id = d.area_id and w.document_id = d.id and w.model = ${model}) limit 1)
    on conflict do nothing returning number`).length
}

/** Parts of this document that have no vector of the model yet, after `after`, in their order. */
export async function partsWithoutVector(tx: AreaTx, { document, model }: Pick<SearchWork, 'document' | 'model'>, after: number, most: number): Promise<Array<{ number: number; place: string; text: string }>> {
  return all(await sqlOf(tx)<{ number: number; place: string; text: string }>`
    select p.number, p.place, p.text from search_parts p
    where p.area_id = ${tx.area} and p.document_id = ${document}::uuid and p.number > ${after}
      and not exists (select 1 from search_vectors v where v.area_id = p.area_id and v.document_id = p.document_id and v.model = ${model} and v.number = p.number)
    order by p.number limit ${most}`)
}

export async function addVectors(tx: AreaTx, { document, model, shelf }: Pick<SearchWork, 'document' | 'model' | 'shelf'>, vectors: ReadonlyArray<{ number: number; vector: ArrayLike<number> }>): Promise<void> {
  if (vectors.length === 0) return
  const rows = vectors.map(({ number, vector }) => ({ number, embedding: `{${sized(vector)}}` }))
  await sqlOf(tx)`
    insert into search_vectors (area_id, document_id, model, number, shelf_id, embedding)
    select ${tx.area}, ${document}::uuid, ${model}, r.number, ${shelf}::uuid, r.embedding::real[] from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as r (number int, embedding text)
    on conflict do nothing`
}

/** The document has all its vectors. When it was the last one that the shelf waited for, the model is ready for questions. */
export async function endSearchWork(tx: AreaTx, { document, model, shelf }: Pick<SearchWork, 'document' | 'model' | 'shelf'>, holder: string, at: Date): Promise<void> {
  // two programs that end the last two documents at the same moment would each see the other one's work as open
  await sqlOf(tx)`select 1 from search_models where area_id = ${tx.area} and shelf_id = ${shelf}::uuid and model = ${model} for update`
  await sqlOf(tx)`delete from search_work where area_id = ${tx.area} and document_id = ${document}::uuid and model = ${model} and held_by = ${holder}`
  await readyIfDone(tx, shelf, model, at)
}

/** The model does not take some of its parts, and never will: the shelf does not wait for this document any longer. */
export async function giveUpSearchWork(tx: AreaTx, { document, model, shelf }: Pick<SearchWork, 'document' | 'model' | 'shelf'>, holder: string, at: Date): Promise<void> {
  await sqlOf(tx)`select 1 from search_models where area_id = ${tx.area} and shelf_id = ${shelf}::uuid and model = ${model} for update`
  await sqlOf(tx)`update search_work set gave_up = true, held_by = null, held_until = null where area_id = ${tx.area} and document_id = ${document}::uuid and model = ${model} and held_by = ${holder}`
  await readyIfDone(tx, shelf, model, at)
}

/** So many documents of this edition have no vectors of the model yet, or not all of them, so they are found by their words alone. At most `most` are counted. */
export async function countWithoutVectors(tx: AreaTx, { shelf, edition, model }: { shelf: string; edition: number; model: string }, most: number): Promise<number> {
  return one(await sqlOf(tx)<{ count: number }>`
    select count(*)::int as count from (
      select 1 from search_work w join search_documents d on d.area_id = w.area_id and d.id = w.document_id
      where w.area_id = ${tx.area} and w.shelf_id = ${shelf}::uuid and w.model = ${model} and not w.gave_up and w.since < 'infinity' and d.editions @> ${edition}::int limit ${most}) waiting`)!.count
}

/** Gives back what this program holds, so that another one need not wait until its time is over. */
export async function letGoSearchWork(tx: AreaTx, holder: string): Promise<number> {
  return (await sqlOf(tx)`update search_work set held_by = null, held_until = null where area_id = ${tx.area} and held_by = ${holder} returning model`).length
}

export interface ShelfState {
  shelf: string
  kind: ShelfKind
  owner: string
  model: string
  documents: number
  parts: number
  /** Documents that wait for their vectors, and those with parts that the model does not take. */
  waiting: number
  gaveUp: number
  readyAt: Date | null
}

/** How far the index is, for each shelf and each of its models. */
export async function listShelfStates(tx: AreaTx): Promise<ShelfState[]> {
  return all(await sqlOf(tx)<ShelfState>`
    select s.id::text as shelf, s.kind, s.owner, m.model, m.ready_at as "readyAt", coalesce(d.documents, 0)::int as documents, coalesce(d.parts, 0)::int as parts, coalesce(w.waiting, 0)::int as waiting, coalesce(w.gave_up, 0)::int as "gaveUp"
    from search_models m join search_shelves s on s.area_id = m.area_id and s.id = m.shelf_id
      left join lateral (select count(*) as documents, sum(parts) as parts from search_documents where area_id = m.area_id and shelf_id = m.shelf_id) d on true
      left join lateral (select count(*) filter (where not gave_up) as waiting, count(*) filter (where gave_up) as gave_up from search_work where area_id = m.area_id and shelf_id = m.shelf_id and model = m.model) w on true
    where m.area_id = ${tx.area} order by s.made_at, s.id, m.made_at, m.model`)
}

/** How much stands in an edition of a shelf. It never changes for an edition that is there. */
export async function sizeOfEdition(tx: AreaTx, shelf: string, edition: number): Promise<{ documents: number; parts: number; words: number }> {
  return one(await sqlOf(tx)<{ documents: number; parts: number; words: number }>`
    select count(*)::int as documents, coalesce(sum(parts), 0)::int as parts, coalesce(sum(words), 0)::float8 as words from search_documents where area_id = ${tx.area} and shelf_id = ${shelf}::uuid and editions @> ${edition}::int`)!
}

/**
 * What somebody who searches is, such as `role:hr` and `person:<id>`: they find a document that names one of them, or that names nobody. Null: whoever
 * asks may read every document of the shelf, as with those of a release.
 */
export type Reader = readonly string[] | null
const list = (tx: AreaTx, words: readonly string[]) => partOf(tx)`array(select jsonb_array_elements_text(${JSON.stringify(words)}::text::jsonb))`
/** Of the documents `d`, those that this one may read. */
const readBy = (tx: AreaTx, reader: Reader) => (reader === null ? partOf(tx)`true` : partOf(tx)`(d.readers is null or d.readers && ${list(tx, reader)})`)

/** Conditions on the fields of a document that all have to be true, in the form in which they are compared (`comparableConditions`). None: every document fits. */
export type FieldsWhere = ReadonlyArray<{ field: string; is: string; values: readonly string[]; orEmpty: boolean }>
const A_NUMBER = '^-?[0-9]{1,30}([.][0-9]{1,30})?$'
export const A_DAY = '^[0-9]{4}-[0-9]{2}-[0-9]{2}(t| |$)'
/**
 * Of the documents `d`, those whose fields fit: `fitsAll` of the package format (packages/agent-spec/src/documents/fields.ts) in the words of
 * PostgreSQL, and a test compares the two. Without a function of our own: that takes seven times as long, and a base can have 100,000 documents.
 */
function fitting(tx: AreaTx, where: FieldsWhere) {
  const part = partOf(tx)
  const fits = where.map(({ field, is, values, orEmpty }) => {
    const has = part`d.fields -> ${field}::text`
    const any = (matches: ReturnType<typeof part>) => part`case when ${has} is null then ${orEmpty}::boolean else exists (select 1 from jsonb_array_elements_text(${has}) h where ${matches}) end`
    const compared = (sign: ReturnType<typeof part>) => {
      const [numbers, days] = [values.filter((one) => new RegExp(A_NUMBER).test(one)), values.filter((one) => new RegExp(A_DAY).test(one)).map((one) => one.slice(0, 10))]
      return any(part`case when h ~ ${A_NUMBER} then h::numeric ${sign} any(${list(tx, numbers)}::numeric[]) when h ~ ${A_DAY} then left(h, 10) collate "C" ${sign} any(${list(tx, days)}) else false end`)
    }
    switch (is) {
      case 'is_empty':
        return part`${has} is null`
      case 'is_not_empty':
        return part`(${orEmpty}::boolean or ${has} is not null)`
      case 'equals':
      case 'one_of':
        return part`coalesce(jsonb_exists_any(${has}, ${list(tx, values)}), ${orEmpty}::boolean)`
      case 'not_equals':
        return part`coalesce(not jsonb_exists_any(${has}, ${list(tx, values)}), ${orEmpty}::boolean)`
      case 'begins_with':
        return any(part`exists (select 1 from unnest(${list(tx, values)}) w where starts_with(h, w))`)
      case 'less':
        return compared(part`<`)
      case 'at_most':
        return compared(part`<=`)
      case 'more':
        return compared(part`>`)
      case 'at_least':
        return compared(part`>=`)
      // no condition that anybody can write: the day of the document itself, for a search in which newer ones count more (`notYetOld`)
      case 'day_from':
        return part`coalesce((d.about ->> ${field === 'made' ? 'madeAt' : 'changedAt'}::text) collate "C" >= ${values[0]!}::text, false)`
      // no condition that anybody can write either: the document names one of these records of the business map (`RecordsInSearch`), and `values` are their marks
      case 'about':
        return namesRecord(tx, values)
      default:
        // nobody may find more because this program does not know a condition
        return part`false`
    }
  })
  return fits.reduce((all, next) => part`${all} and ${next}`, part`true`)
}

/** A search in the language of the index of PostgreSQL, and how much it says of a part that this word is in it. */
export interface WordSearch {
  asked: string
  says: number
}

/** What to look for by words. */
export interface AskedWords {
  /** One search for each word that few parts have. What it says comes from how many these are. */
  few: readonly string[]
  /** One for each word that is in very many parts. */
  often: readonly WordSearch[]
  /** All frequent words at once that say something, or null: for the parts that have them beside the rare ones. */
  together: string | null
  /** Searches for several of the frequent words at once, those that say the most first: for when not enough parts have a rare word. */
  some: readonly string[]
  /** Each of them says more than all words by themselves. */
  whole: readonly string[]
  /** The documents have so few parts that each of them is looked at, and no index is asked. */
  oneByOne: boolean
}

export interface FoundWords {
  /** The best first. */
  parts: PartKey[]
  /** How many there were to choose from. */
  candidates: number
  /** How many parts have each of `few`. One that more than `cap` have was not looked at any further. */
  counts: number[]
}

/** How many parts the documents have that this one may read and that fit. */
export async function countPartsThatFit(tx: AreaTx, { shelf, edition, reader = null, where = [] }: { shelf: string; edition: number; reader?: Reader; where?: FieldsWhere }): Promise<number> {
  return one(await sqlOf(tx)<{ parts: number }>`
    select coalesce(sum(d.parts), 0)::int as parts from search_documents d where d.area_id = ${tx.area} and d.shelf_id = ${shelf}::uuid and d.editions @> ${edition}::int and ${readBy(tx, reader)} and ${fitting(tx, where)}`)!.parts
}

/**
 * The best `take` parts for some words, of those documents that this one may read and that fit. `size`: how many parts there are. `cap`: a word that
 * more parts have is not looked at any further. `look`: so many of the best by the rare words are looked at for the frequent ones. `newer`: where the
 * age counts and there is something to choose from, up to `takeNewer` of the best are of documents for which this is true.
 */
export async function bestPartsWithWords(tx: AreaTx, { shelf, edition, asked, size, cap, look, enough, take, reader = null, where = [], newer = null, takeNewer = 0 }: { shelf: string; edition: number; asked: AskedWords; size: number; cap: number; look: number; enough: number; take: number; reader?: Reader; where?: FieldsWhere; newer?: FieldsWhere | null; takeNewer?: number }): Promise<FoundWords> {
  const part = partOf(tx)
  const of = (searches: readonly string[]) => list(tx, searches.map((one) => `'${shelfWord(shelf)}' & (${one})`))
  // a shelf that has just been filled is empty for the planner, so it must not be led to its documents one after another
  const rows = all(await sqlOf(tx)<PartKey & { candidates: number; counts: string }>`
    select document_id::text as document, number, candidates, to_json(counts)::text as counts
    from (select array_agg(d.id) as documents, ${newer ? part`array_agg(d.id) filter (where ${fitting(tx, newer)})` : part`null::uuid[]`} as newer
      from search_documents d where d.area_id = ${tx.area} and coalesce(d.shelf_id = ${shelf}::uuid, false) and d.editions @> ${edition}::int and ${readBy(tx, reader)} and ${fitting(tx, where)}) s
    cross join lateral (select cardinality(s.newer) between 1 and cardinality(s.documents) - 1 as has_both) n
    cross join lateral best_parts_with_words(s.documents, ${of(asked.few)}, ${cap}::int, ${size}::int, ${list(tx, asked.often.map((each) => each.asked))}, ${list(tx, asked.often.map((each) => String(each.says)))}::float8[], ${asked.together}::text, ${of(asked.some)},
      ${enough}::int, ${of(asked.whole)}, ${look}::int, ${take}::int, ${asked.oneByOne}::boolean, case when n.has_both then s.newer end, case when n.has_both then ${takeNewer}::int else 0 end)`)
  return { parts: rows.map(({ document, number }) => ({ document, number })), candidates: rows[0]?.candidates ?? 0, counts: rows[0] ? ((JSON.parse(rows[0].counts) as number[] | null) ?? []) : asked.few.map(() => 0) }
}

/** About how many parts of a shelf have each of these, by what PostgreSQL knows without reading anything. It can be far off, so it only chooses the way of a search. */
export async function guessPartsWithWords(tx: AreaTx, shelf: string, asked: readonly string[]): Promise<number[]> {
  const { guesses } = one(await sqlOf(tx)<{ guesses: string }>`select to_json(guess_parts_with_words(${list(tx, asked.map((each) => `'${shelfWord(shelf)}' & (${each})`))}))::text as guesses`)!
  return JSON.parse(guesses) as number[]
}

export interface FoundPartRow extends PartKey {
  place: string
  text: string
}
export interface FoundDocumentRow {
  id: string
  name: string
  title: string
  digest: string
  about: JsonObject
  /** What is known about it beside its text, in the form in which it is compared. An index of the company says only of the field that was asked for. */
  fields?: Readonly<Record<string, readonly string[]>>
  parts: number
  words: number
  /** Left out for a document of an index of the company: what stands in its text says it. */
  class?: InformationClass | null
  /** In a search in which newer documents count more: its day, and how much it counts for that. */
  weighed?: { weight: number; day: string | null; since: string }
}
type RawDocument = Omit<FoundDocumentRow, 'about' | 'fields'> & { about: string; fields: string }
const toDocument = ({ about, fields, ...row }: RawDocument): FoundDocumentRow => ({ ...row, about: JSON.parse(about) as JsonObject, fields: JSON.parse(fields) as Record<string, string[]> })

/** The texts of these parts, in no order. Each one by itself, as in `readSearchDocuments`. */
export async function readParts(tx: AreaTx, keys: readonly PartKey[]): Promise<FoundPartRow[]> {
  if (keys.length === 0) return []
  return all(await sqlOf(tx)<FoundPartRow>`
    select p.document, p.number, p.place, p.text from jsonb_to_recordset(${keysJson(keys)}::text::jsonb) as k (d uuid, n int) cross join lateral (
      select document_id::text as document, number, place, text from search_parts where area_id = ${tx.area} and document_id = k.d and number = k.n limit 1) p`)
}

/** All parts of one document, in their order. */
export async function readDocumentParts(tx: AreaTx, document: string): Promise<FoundPartRow[]> {
  return all(await sqlOf(tx)<FoundPartRow>`select document_id::text as document, number, place, text from search_parts where area_id = ${tx.area} and document_id = ${document}::uuid order by number`)
}

export async function readSearchDocuments(tx: AreaTx, ids: readonly string[]): Promise<FoundDocumentRow[]> {
  if (ids.length === 0) return []
  // each one by itself, whatever PostgreSQL believes about the size of the table: right after thousands came, it would read all of them
  const rows = await sqlOf(tx)<RawDocument>`
    select d.id, d.name, d.title, d.digest, d.about, d.fields, d.parts, d.words, d.class from (select distinct value::uuid as id from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)) k cross join lateral (
      select id::text as id, name, title, digest, about::text as about, fields::text as fields, parts, words, class from search_documents where area_id = ${tx.area} and id = k.id limit 1) d`
  return all(rows).map(toDocument)
}

export interface NearPart extends PartKey {
  /** The cosine: 1 is the same direction. */
  likeness: number
}

/** Where the age of a document counts: the best `most` for which this is true come along beside the best ones of all. */
export interface NewerToo {
  where: FieldsWhere
  most: number
}
/** So many are taken from the index when some of them have to be newer ones. The index looks at more than that at once, so it takes hardly longer than for a few. */
const TAKEN_WITH_NEWER = 300
/** The nearest first, and of two that are equally near always the same one. */
export const nearestFirst = (a: NearPart, b: NearPart): number => b.likeness - a.likeness || (a.document < b.document ? -1 : a.document > b.document ? 1 : a.number - b.number)

/**
 * The parts nearest to the vector of a question, the nearest first. Only with pgvector; without it, `readVectors` gives them all.
 * `parts`: how many this one may read and that fit, and `of`: how many the whole shelf has.
 */
export async function nearestParts(tx: AreaTx, asked: { shelf: string; edition: number; model: string; vector: ArrayLike<number>; most: number; parts: number; of?: number; reader?: Reader; where?: FieldsWhere; newer?: NewerToo | null }): Promise<NearPart[]> {
  const { shelf, edition, model, vector, most, parts, of = parts, reader = null, where = [], newer = null } = asked
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const { distance, isOfSize } = comparedWith(tx, vector)
  const isNewer = newer ? fitting(tx, newer.where) : part`false`
  const mostNewer = newer?.most ?? 0
  // the documents first, and then the vectors of each: a shelf that has just been filled is empty for the planner, and it would read all of its vectors for a single document
  const exactly = async () =>
    all(await sql<NearPart>`
      with near as materialized (
        select v.document_id, v.number, v.distance, d.is_newer
        from (select d.id, ${isNewer} as is_newer from search_documents d where d.area_id = ${tx.area} and d.shelf_id = ${shelf}::uuid and d.editions @> ${edition}::int and ${readBy(tx, reader)} and ${fitting(tx, where)} offset 0) d cross join lateral (
          select v.document_id, v.number, ${distance} as distance from search_vectors v where v.area_id = ${tx.area} and v.document_id = d.id and v.model = ${model} and ${isOfSize} offset 0) v)
      select document_id::text as document, number, (1 - distance)::float8 as likeness from (
        (select document_id, number, distance from near order by distance, document_id, number limit ${most})
        union (select document_id, number, distance from near where is_newer order by distance, document_id, number limit ${mostNewer})) n order by distance, document_id, number`)
  if (isOneByOne(parts, of)) return exactly()
  await byTheIndex(tx)
  const taken = Math.max(newer ? TAKEN_WITH_NEWER : TAKEN_AT_LEAST, most)
  // "strict" would throw away what it finds nearer than something before, and that can be all that this shelf has: the first ones stand on others
  const near = all(await sql<NearPart & { isNewer: boolean }>`
    select v.document_id::text as document, v.number, (1 - (${distance}))::float8 as likeness, ${isNewer} as "isNewer"
    from search_vectors v join search_documents d on d.area_id = v.area_id and d.id = v.document_id
    where v.area_id = ${tx.area} and v.shelf_id = ${shelf}::uuid and v.model = ${model} and d.editions @> ${edition}::int and ${readBy(tx, reader)} and ${isOfSize} and ${fitting(tx, where)} order by ${distance} limit ${taken}`)
  // the index stops looking after some time, and most of what it saw can stand on other shelves
  if (near.length < Math.min(most, parts)) return exactly()
  near.sort(nearestFirst)
  const newest = near.filter((one) => one.isNewer).slice(0, mostNewer)
  if (newer && newest.length < mostNewer && near.length < parts) {
    // they are few, or all of them are far from this question
    const those = [...where, ...newer.where]
    const there = await countPartsThatFit(tx, { shelf, edition, reader, where: those })
    if (there > newest.length) newest.splice(0, Infinity, ...(await nearestParts(tx, { ...asked, where: those, most: mostNewer, parts: there, of, newer: null })).map((one) => ({ ...one, isNewer: true })))
  }
  const best = new Map([...near.slice(0, most), ...newest].map(({ document, number, likeness }) => [`${document}#${number}`, { document, number, likeness }]))
  return [...best.values()].sort(nearestFirst)
}

/** The vectors of these documents, for a program that compares them itself. In the order of the documents, `most` after `after`. */
export async function readVectors(tx: AreaTx, documents: readonly string[], model: string, after: PartKey | null, most: number): Promise<Array<PartKey & { embedding: Float32Array }>> {
  const rows = await sqlOf(tx)<PartKey & { embedding: Uint8Array }>`
    select v.document_id::text as document, v.number, array_send(v.embedding) as embedding
    from (select distinct value::uuid as id from jsonb_array_elements_text(${JSON.stringify(documents)}::text::jsonb)) k cross join lateral (
      select document_id, number, embedding from search_vectors where area_id = ${tx.area} and document_id = k.id and model = ${model}
        and (${after?.document ?? null}::uuid is null or (document_id, number) > (${after?.document ?? null}::uuid, ${after?.number ?? 0}::int)) offset 0) v
    order by v.document_id, v.number limit ${most}`
  return all(rows).map(({ embedding, ...key }) => ({ ...key, embedding: numbersOf(embedding) }))
}

/** The vectors of these parts. One that has none is not among them. */
export async function vectorsOfParts(tx: AreaTx, keys: readonly PartKey[], model: string): Promise<Array<PartKey & { embedding: Float32Array }>> {
  if (keys.length === 0) return []
  const rows = await sqlOf(tx)<PartKey & { embedding: Uint8Array }>`
    select v.document, v.number, v.embedding from jsonb_to_recordset(${keysJson(keys)}::text::jsonb) as k (d uuid, n int) cross join lateral (
      select document_id::text as document, number, array_send(embedding) as embedding from search_vectors where area_id = ${tx.area} and document_id = k.d and model = ${model} and number = k.n limit 1) v`
  return all(rows).map(({ embedding, ...key }) => ({ ...key, embedding: numbersOf(embedding) }))
}

/** Documents of an edition that this reader may read and whose fields fit. `among`: only of these. At most `most`, in no order. */
export async function documentsThatFit(tx: AreaTx, { shelf, edition, reader = null, where = [], among = null }: { shelf: string; edition: number; reader?: Reader; where?: FieldsWhere; among?: readonly string[] | null }, most: number): Promise<Array<{ id: string; parts: number }>> {
  const those = among === null ? partOf(tx)`true` : partOf(tx)`d.id = any(array(select jsonb_array_elements_text(${JSON.stringify(among)}::text::jsonb)::uuid))`
  return all(await sqlOf(tx)<{ id: string; parts: number }>`
    select d.id::text as id, d.parts from search_documents d
    where d.area_id = ${tx.area} and d.shelf_id = ${shelf}::uuid and d.parts > 0 and d.editions @> ${edition}::int and ${those} and ${readBy(tx, reader)} and ${fitting(tx, where)} limit ${most}`)
}

/** The documents of an edition that have the vectors of this model that they will ever have. `mayRead`: this reader finds it, and its fields fit. `isNewer`: this is true of it, too. */
export async function documentsWithVectors(tx: AreaTx, { shelf, edition, model, reader = null, where = [], newer = null }: { shelf: string; edition: number; model: string; reader?: Reader; where?: FieldsWhere; newer?: FieldsWhere | null }): Promise<Array<{ id: string; parts: number; mayRead: boolean; isNewer: boolean }>> {
  return all(await sqlOf(tx)<{ id: string; parts: number; mayRead: boolean; isNewer: boolean }>`
    select d.id::text as id, d.parts, ${readBy(tx, reader)} and ${fitting(tx, where)} as "mayRead", ${newer ? fitting(tx, newer) : partOf(tx)`false`} as "isNewer" from search_documents d where d.area_id = ${tx.area} and d.shelf_id = ${shelf}::uuid and d.editions @> ${edition}::int
      and not exists (select 1 from search_work w where w.area_id = d.area_id and w.document_id = d.id and w.model = ${model} and not w.gave_up)`)
}

/**
 * The documents of an edition whose parts are the same as those of one of these digests. The index of the digests is the way to them, and never the whole
 * shelf. `but`: the caller knows these already.
 */
export async function documentsWithDigest(tx: AreaTx, { shelf, edition, digests, but = [], reader = null, where = [] }: { shelf: string; edition: number; digests: readonly string[]; but?: readonly string[]; reader?: Reader; where?: FieldsWhere }): Promise<FoundDocumentRow[]> {
  if (digests.length === 0) return []
  const rows = await sqlOf(tx)<RawDocument>`
    select f.id, f.name, f.title, f.digest, f.about, f.fields, f.parts, f.words from (select distinct value as digest from jsonb_array_elements_text(${JSON.stringify(digests)}::text::jsonb)) k cross join lateral (
      select d.id::text as id, d.name, d.title, d.digest, d.about::text as about, d.fields::text as fields, d.parts, d.words from search_documents d
      where d.area_id = ${tx.area} and d.digest = k.digest and coalesce(d.shelf_id = ${shelf}::uuid, false) and d.editions @> ${edition}::int and ${readBy(tx, reader)} and ${fitting(tx, where)}
        and ${but.length === 0 ? partOf(tx)`true` : partOf(tx)`d.id <> all(${list(tx, but)}::uuid[])`} offset 0) f`
  return all(rows).map(toDocument)
}

/** An index over vectors that PostgreSQL does not have, or that it is still building. */
export interface MissingIndex {
  index: string
  isBuilding: boolean
  /** So much of the table is read for it. Null: nobody builds it, or that is not counted now. */
  percent: number | null
}

/** The index that finds the nearest vectors of this shelf, as long as it is not there (#2103). Null: it is, or the shelf has no vectors yet. Only with pgvector. */
export async function missingIndexOf(tx: AreaTx, shelf: string): Promise<MissingIndex | null> {
  // of the model that has read the shelf last, and by one of its vectors: they are all of the same size
  const row = one(await sqlOf(tx)<MissingIndex>`
    select w.name as index, b.name is not null as "isBuilding", case when b.phase like '%loading tuples' and b.total > 0 then least(99, floor(100.0 * b.done / b.total))::int end as percent
    from (select (select 'search_vectors_near_' || cardinality(v.embedding) from search_vectors v where v.area_id = m.area_id and v.shelf_id = m.shelf_id and v.model = m.model limit 1) as name
        from search_models m where m.area_id = ${tx.area} and m.shelf_id = ${shelf}::uuid and m.ready_at is not null order by m.ready_at desc limit 1) w
      left join search_index_builds() b on b.name = w.name
    where w.name is not null and not exists (select 1 from pg_index i where i.indexrelid = to_regclass('public.' || w.name) and i.indisvalid)`)
  return row ?? null
}

/** Whether pgvector is in this database, and new enough. */
export const vectorSupport = (tx: AreaTx): Promise<VectorSupport> => readVectorSupport(sqlOf(tx) as never)
