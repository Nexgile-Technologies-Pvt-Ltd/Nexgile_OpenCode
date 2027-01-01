/**
 * The records of the company map that the documents of a knowledge base name (USE-11, #2475): which things a base takes from a package, and in which documents which
 * customer stands. Of a record only its key is here, encrypted, and a mark of it by which whoever has the key finds the documents. `../document-records` opens them.
 *
 * Whether a document is there, which version answers and who may read it, the document itself says: here is nothing that could say something else about it.
 */
import type { Encrypted, TakeOptions } from './encrypted.ts'
import { all, type AreaTx, one, partOf, sqlOf } from './internal.ts'
import { words } from './knowledge-rows.ts'

/** What of a base comes from the map, and how far it is compared. */
export interface RecordKindRow {
  id: string
  base: string
  package: string
  thing: string
  /** The person with whose rights the list of the source is read. */
  madeBy: string
  madeAt: Date
  /** Which list of which account it is, and by which rule its keys are written. Null: nobody has looked yet. */
  space: string | null
  listMark: string | null
  /** The version of the base that is compared. 0: none yet. */
  version: number
  lookedAt: Date | null
  nextAt: Date
  tries: number
  problem: string | null
  problemSince: Date | null
  records: number
}
export interface RecordKindCounts { documents: number; asked: number }
export const MOST_RECORD_KINDS = 20

const columns = (tx: AreaTx) => partOf(tx)`
  k.id::text as id, k.base_id as base, k.package, k.thing, k.made_by as "madeBy", k.made_at as "madeAt", k.space, k.list_mark as "listMark", k.version, k.looked_at as "lookedAt", k.next_at as "nextAt",
  k.tries, k.problem, k.problem_since as "problemSince", k.records`

/** False: the base has this thing already, or as many as it may have. The caller has locked the base (`getBase` with `holds`). */
export async function addRecordKind(tx: AreaTx, { id, base, package: of, thing, madeBy, at }: Pick<RecordKindRow, 'id' | 'base' | 'package' | 'thing' | 'madeBy'> & { at: Date }): Promise<boolean> {
  return (await sqlOf(tx)`
    insert into knowledge_record_kinds (area_id, id, base_id, package, thing, made_by, made_at, next_at)
    select ${tx.area}, ${id}::uuid, ${base}, ${of}, ${thing}, ${madeBy}, ${at}, ${at} where (select count(*) from knowledge_record_kinds where area_id = ${tx.area} and base_id = ${base}) < ${MOST_RECORD_KINDS}
    on conflict (area_id, base_id, package, thing) do nothing returning id`).length > 0
}
export async function getRecordKind(tx: AreaTx, base: string, id: string): Promise<RecordKindRow | null> {
  return one(await sqlOf(tx)<RecordKindRow>`select ${columns(tx)} from knowledge_record_kinds k where k.area_id = ${tx.area} and k.base_id = ${base} and k.id = ${id}::uuid`)
}
/** With how many documents of the version that answers name one of them, and how many names wait for somebody who says which one it is. */
export async function listRecordKinds(tx: AreaTx, base: string): Promise<Array<RecordKindRow & RecordKindCounts>> {
  return all(await sqlOf(tx)<RecordKindRow & RecordKindCounts>`
    select ${columns(tx)}, c.documents, c.asked from knowledge_record_kinds k join knowledge_bases b on b.area_id = k.area_id and b.id = k.base_id
    cross join lateral (
      select count(distinct r.document_id) filter (where r.state = 'sure')::int as documents, count(*) filter (where r.state = 'asked')::int as asked
      from knowledge_document_records r join search_documents d on d.area_id = r.area_id and d.id = r.document_id
      where r.area_id = k.area_id and r.kind_id = k.id and d.editions @> b.in_use) c
    where k.area_id = ${tx.area} and k.base_id = ${base} order by k.made_at, k.id`)
}
/** What the documents named goes with it. */
export async function removeRecordKind(tx: AreaTx, base: string, id: string): Promise<boolean> {
  return (await sqlOf(tx)`delete from knowledge_record_kinds where area_id = ${tx.area} and base_id = ${base} and id = ${id}::uuid returning id`).length > 0
}
/** Somebody wants to know now: with the rights of this person from now on, when one is named. */
export async function lookAgain(tx: AreaTx, base: string, id: string, { at, madeBy }: { at: Date; madeBy?: string }): Promise<boolean> {
  return (await sqlOf(tx)`
    update knowledge_record_kinds set next_at = ${at}, tries = 0, list_mark = null, made_by = coalesce(${madeBy ?? null}, made_by) where area_id = ${tx.area} and base_id = ${base} and id = ${id}::uuid returning id`).length > 0
}

/** One whose time has come, or whose base has another version. Null: none, or others have them. */
export async function takeRecordKind(tx: AreaTx, holder: string, now: Date, until: Date): Promise<(RecordKindRow & { shelf: string; inUse: number }) | null> {
  return one(await sqlOf(tx)<RecordKindRow & { shelf: string; inUse: number }>`
    update knowledge_record_kinds k set held_by = ${holder}::uuid, held_until = ${until} from knowledge_bases b
    where b.area_id = k.area_id and b.id = k.base_id and (k.area_id, k.id) = (
      select n.area_id, n.id from knowledge_record_kinds n join knowledge_bases c on c.area_id = n.area_id and c.id = n.base_id
      where n.area_id = ${tx.area} and (n.next_at <= ${now} or (n.version <> c.in_use and n.problem is null)) and (n.held_until is null or n.held_until <= ${now} or n.held_by = ${holder}::uuid)
      order by n.next_at, n.id limit 1 for update of n skip locked)
    returning ${columns(tx)}, b.shelf_id::text as shelf, b.in_use as "inUse"`)
}
/** False: another program has it by now, or it is gone. Then nothing of this look may be written. */
export async function holdRecordKind(tx: AreaTx, id: string, holder: string, until: Date): Promise<boolean> {
  return (await sqlOf(tx)`update knowledge_record_kinds set held_until = ${until} where area_id = ${tx.area} and id = ${id}::uuid and held_by = ${holder}::uuid returning id`).length > 0
}
export async function letGoRecordKinds(tx: AreaTx, holder: string): Promise<void> {
  await sqlOf(tx)`update knowledge_record_kinds set held_by = null, held_until = null where area_id = ${tx.area} and held_by = ${holder}::uuid`
}
export interface LookedAt extends Pick<RecordKindRow, 'space' | 'listMark' | 'version' | 'records'> {
  at: Date
  nextAt: Date
}
/** The look is over, and all is well. */
export async function noteRecordKind(tx: AreaTx, id: string, holder: string, { space, listMark, version, records, at, nextAt }: LookedAt): Promise<boolean> {
  return (await sqlOf(tx)`
    update knowledge_record_kinds set space = ${space}, list_mark = ${listMark}, version = ${version}, records = ${records}, looked_at = ${at}, next_at = ${nextAt}, tries = 0, problem = null, problem_since = null, held_by = null, held_until = null
    where area_id = ${tx.area} and id = ${id}::uuid and held_by = ${holder}::uuid returning id`).length > 0
}
/** It came to nothing. What was found before stays, unless `forgets`. */
export async function noteRecordProblem(tx: AreaTx, id: string, holder: string, { problem, at, nextAt, forgets }: { problem: string; at: Date; nextAt: Date; forgets: boolean }): Promise<void> {
  const sql = sqlOf(tx)
  const isOurs = (await sql`
    update knowledge_record_kinds set problem = ${problem}, problem_since = coalesce(problem_since, ${at}), next_at = ${nextAt}, tries = tries + 1, held_by = null, held_until = null,
      list_mark = case when ${forgets}::boolean then null else list_mark end, version = case when ${forgets}::boolean then 0 else version end
    where area_id = ${tx.area} and id = ${id}::uuid and held_by = ${holder}::uuid returning id`).length > 0
  if (isOurs && forgets) await sql`delete from knowledge_document_records where area_id = ${tx.area} and kind_id = ${id}::uuid`
}
/** The list is another one now, or its keys are written by another rule: what was found says nothing any more, also what a person has said. */
export async function forgetRecords(tx: AreaTx, kind: string): Promise<void> {
  await sqlOf(tx)`update knowledge_record_kinds set space = null, list_mark = null, version = 0 where area_id = ${tx.area} and id = ${kind}::uuid`
  await sqlOf(tx)`delete from knowledge_document_records where area_id = ${tx.area} and kind_id = ${kind}::uuid`
}

export interface DocumentToMatch {
  id: string
  name: string
  title: string
  parts: Array<{ part: number; text: string }>
}
/** The next documents of this version behind `after`, with their texts, until there are `mostLetters` of them. `since`: only those that an earlier version did not have. */
export async function documentsToMatch(tx: AreaTx, { shelf, version, since, after, limit, mostLetters }: { shelf: string; version: number; since: number | null; after: string; limit: number; mostLetters: number }): Promise<DocumentToMatch[]> {
  const sql = sqlOf(tx)
  const isNew = since === null ? partOf(tx)`true` : partOf(tx)`not d.editions @> ${since}::int`
  const documents = all(await sql<{ id: string; name: string; title: string; letters: number }>`
    select d.id::text as id, d.name, d.title, coalesce((select sum(length(p.text)) from search_parts p where p.area_id = d.area_id and p.document_id = d.id), 0)::float8 as letters
    from search_documents d where d.area_id = ${tx.area} and d.shelf_id = ${shelf}::uuid and d.editions @> ${version}::int and ${isNew} and d.id > ${after}::uuid order by d.id limit ${limit}`)
  let letters = 0
  const some = documents.filter((one, at) => (letters += one.letters) <= mostLetters || at === 0)
  if (some.length === 0) return []
  const parts = Map.groupBy(
    await sql<{ document: string; part: number; text: string }>`
      select document_id::text as document, number as part, text from search_parts where area_id = ${tx.area} and document_id = any(${words(tx, some.map(({ id }) => id))}::uuid[]) order by document_id, number`,
    ({ document }) => document)
  return some.map(({ id, name, title }) => ({ id, name, title, parts: (parts.get(id) ?? []).map(({ part, text }) => ({ part, text })) }))
}

export type RecordState = 'sure' | 'asked' | 'none'
export interface RecordRow {
  document: string
  part: number
  state: RecordState
  how: 'number' | 'name' | 'both' | 'like' | 'person'
  /** Of the key. Null: not one of them is sure. */
  mark: string | null
  saidMark: string
  sealed: Uint8Array
  keyId: string
}
/**
 * What these documents name, in place of what was found in them before. What a person has said stays, also for the next text of the document with the same name:
 * the same words are not asked again.
 */
export async function putDocumentRecords(tx: AreaTx, kind: string, documents: readonly string[], rows: readonly RecordRow[]): Promise<void> {
  const sql = sqlOf(tx)
  const ids = partOf(tx)`any(${words(tx, documents)}::uuid[])`
  await sql`delete from knowledge_document_records where area_id = ${tx.area} and kind_id = ${kind}::uuid and document_id = ${ids} and decided_by is null`
  // whoever deletes a document has its row first
  const there = new Set((await sql<{ id: string }>`select id::text as id from search_documents where area_id = ${tx.area} and id = ${ids} order by id for key share`).map(({ id }) => id))
  const given = rows.filter(({ document }) => there.has(document))
  if (given.length === 0) return
  const json = JSON.stringify(given.map(({ sealed, ...row }) => ({ ...row, sealed: Buffer.from(sealed).toString('hex') })))
  await sql`
    insert into knowledge_document_records (area_id, kind_id, document_id, part, state, how, mark, said_mark, sealed, key_id, decided_by, decided_at)
    select ${tx.area}, ${kind}::uuid, n.document::uuid, n.part, coalesce(o.state, n.state), coalesce(o.how, n.how), case when o.state is null then n.mark else o.mark end, n."saidMark",
      coalesce(o.sealed, decode(n.sealed, 'hex')), coalesce(o.key_id, n."keyId"), o.decided_by, o.decided_at
    from jsonb_to_recordset(${json}::text::jsonb) n (document text, part int, state text, how text, mark text, "saidMark" text, sealed text, "keyId" text)
    join search_documents d on d.area_id = ${tx.area} and d.id = n.document::uuid
    left join lateral (
      select r.* from knowledge_document_records r join search_documents e on e.area_id = r.area_id and e.id = r.document_id
      where r.area_id = d.area_id and r.kind_id = ${kind}::uuid and e.shelf_id = d.shelf_id and e.name = d.name and r.said_mark = n."saidMark" and r.decided_by is not null order by r.decided_at desc limit 1) o on true
    -- this text has it already
    where not exists (select 1 from knowledge_document_records s where s.area_id = d.area_id and s.kind_id = ${kind}::uuid and s.document_id = d.id and s.decided_by is not null and (s.said_mark = n."saidMark" or s.mark = n.mark))`
}

export interface RecordOfDocument extends Encrypted {
  id: string
  kind: string
  package: string
  thing: string
  document: string
  part: number
  /** What the system calls the place, such as "page 3". */
  place: string
  state: RecordState
  how: RecordRow['how']
  decidedBy: string | null
  decidedAt: Date | null
}
const recordColumns = (tx: AreaTx) => partOf(tx)`
  r.id::text as id, r.kind_id::text as kind, k.package, k.thing, r.document_id::text as document, r.part, coalesce(p.place, '') as place, r.state, r.how, r.sealed as ciphertext, r.key_id as "keyId", r.decided_by as "decidedBy", r.decided_at as "decidedAt"`
const withPlace = (tx: AreaTx) => partOf(tx)`
  join knowledge_record_kinds k on k.area_id = r.area_id and k.id = r.kind_id left join search_parts p on p.area_id = r.area_id and p.document_id = r.document_id and p.number = r.part`
const bytesOf = <T extends Encrypted>(rows: readonly T[]): T[] => rows.map((row) => ({ ...row, ciphertext: new Uint8Array(row.ciphertext) }))

/** What these documents name from lists in one of these spaces, in the order of the text. */
export async function recordsInDocuments(tx: AreaTx, documents: readonly string[], spaces: readonly string[]): Promise<Array<RecordOfDocument & { space: string }>> {
  if (documents.length === 0 || spaces.length === 0) return []
  return bytesOf(await sqlOf(tx)<RecordOfDocument & { space: string }>`
    select ${recordColumns(tx)}, k.space from knowledge_document_records r ${withPlace(tx)}
    where r.area_id = ${tx.area} and r.document_id = any(${words(tx, documents)}::uuid[]) and k.space = any(${words(tx, spaces)}) and r.state <> 'none' order by r.document_id, r.part, r.id`)
}
/** Which of these spaces the base knows, and whether its documents are compared in this version. */
export async function spacesOfBase(tx: AreaTx, base: string): Promise<Array<{ space: string; version: number }>> {
  return all(await sqlOf(tx)<{ space: string; version: number }>`select space, max(version) as version from knowledge_record_kinds where area_id = ${tx.area} and base_id = ${base} and space is not null and version > 0 group by space order by space`)
}
/** The condition that a document names one of these records, for a search (`store/search.ts`). `d` is the document. */
export const namesRecord = (tx: AreaTx, marks: readonly string[]) => partOf(tx)`exists (
  select 1 from knowledge_document_records r where r.area_id = d.area_id and r.document_id = d.id and r.state = 'sure' and r.mark = any(${words(tx, marks)}))`

/** The names of a base for which somebody has to say which one it is, in the version that answers and for whoever may read the document. `decided`: those of which a person has said it. */
export async function askedNames(tx: AreaTx, base: string, { readers, after, limit, decided = false }: { readers: readonly string[] | null; after: string; limit: number; decided?: boolean }): Promise<Array<RecordOfDocument & { name: string; title: string }>> {
  const mayRead = readers === null ? partOf(tx)`true` : partOf(tx)`(d.readers is null or d.readers && ${words(tx, readers)})`
  return bytesOf(await sqlOf(tx)<RecordOfDocument & { name: string; title: string }>`
    select ${recordColumns(tx)}, d.name, d.title from knowledge_document_records r ${withPlace(tx)}
    join search_documents d on d.area_id = r.area_id and d.id = r.document_id join knowledge_bases b on b.area_id = k.area_id and b.id = k.base_id
    where r.area_id = ${tx.area} and k.base_id = ${base} and case when ${decided}::boolean then r.decided_by is not null else r.state = 'asked' end and r.id > ${after}::bigint and d.editions @> b.in_use and ${mayRead} order by r.id limit ${limit}`)
}
export async function getNamed(tx: AreaTx, base: string, id: string): Promise<(RecordOfDocument & { name: string; title: string; readers: string[] | null }) | null> {
  const [row] = bytesOf(await sqlOf(tx)<RecordOfDocument & { name: string; title: string; readers: string | null }>`
    select ${recordColumns(tx)}, d.name, d.title, to_jsonb(d.readers)::text as readers from knowledge_document_records r ${withPlace(tx)} join search_documents d on d.area_id = r.area_id and d.id = r.document_id
    where r.area_id = ${tx.area} and k.base_id = ${base} and r.id = ${id}::bigint for update of r`)
  return row ? { ...row, readers: row.readers === null ? null : (JSON.parse(row.readers) as string[]) } : null
}
/** A person has said which one it is (`mark`), or that it is none of them (null). False: the name is not asked any more. */
export async function decideNamed(tx: AreaTx, id: string, { mark, sealed, keyId, by, at }: { mark: string | null; sealed: Uint8Array; keyId: string; by: string; at: Date }): Promise<boolean> {
  return (await sqlOf(tx)`
    update knowledge_document_records set state = ${mark === null ? 'none' : 'sure'}, how = 'person', mark = ${mark}, sealed = ${sealed}, key_id = ${keyId}, decided_by = ${by}, decided_at = ${at}
    where area_id = ${tx.area} and id = ${id}::bigint and state = 'asked' returning id`).length > 0
}

/** A person takes back what was said of this name, also for the other texts of its document. False: nobody has said anything of it. */
export async function askNamedAgain(tx: AreaTx, id: string): Promise<boolean> {
  return (await sqlOf(tx)`
    delete from knowledge_document_records o using knowledge_document_records r join search_documents d on d.area_id = r.area_id and d.id = r.document_id, search_documents e
    where r.area_id = ${tx.area} and r.id = ${id}::bigint and r.decided_by is not null and e.area_id = d.area_id and e.shelf_id = d.shelf_id and e.name = d.name
      and o.area_id = r.area_id and o.kind_id = r.kind_id and o.document_id = e.id and o.said_mark = r.said_mark and o.decided_by is not null returning o.id`).length > 0
}

/** The sure ones behind `after`, for whoever looks whether their records are there still. */
export async function sureRecords(tx: AreaTx, kind: string, { after, limit, onlyDecided }: { after: string; limit: number; onlyDecided: boolean }): Promise<Array<Encrypted & { id: string }>> {
  return bytesOf(await sqlOf(tx)<Encrypted & { id: string }>`
    select r.id::text as id, r.sealed as ciphertext, r.key_id as "keyId" from knowledge_document_records r
    where r.area_id = ${tx.area} and r.kind_id = ${kind}::uuid and r.state = 'sure' and r.id > ${after}::bigint and (not ${onlyDecided}::boolean or r.decided_by is not null) order by r.id limit ${limit}`)
}
export async function dropNamed(tx: AreaTx, ids: readonly string[]): Promise<void> {
  if (ids.length > 0) await sqlOf(tx)`delete from knowledge_document_records where area_id = ${tx.area} and id = any(${words(tx, ids)}::bigint[])`
}

/** One that an older key has encrypted, for whoever does it again with the first one. */
export interface EncryptedNamed extends Encrypted { id: string; kind: string; space: string | null; isSure: boolean; mark: string | null; saidMark: string }
export async function takeNamed(tx: AreaTx, { keys, limit, after }: TakeOptions & { after: string }): Promise<EncryptedNamed[]> {
  return bytesOf(await sqlOf(tx)<EncryptedNamed>`
    select r.id::text as id, r.kind_id::text as kind, k.space, r.state = 'sure' as "isSure", r.mark, r.said_mark as "saidMark", r.sealed as ciphertext, r.key_id as "keyId"
    from knowledge_document_records r join knowledge_record_kinds k on k.area_id = r.area_id and k.id = r.kind_id
    where r.area_id = ${tx.area} and r.id > ${after}::bigint and r.key_id = any(${words(tx, keys)}) order by r.id limit ${limit} for update of r skip locked`)
}
export async function putNamed(tx: AreaTx, { id, ciphertext, keyId, mark, saidMark }: EncryptedNamed): Promise<void> {
  await sqlOf(tx)`update knowledge_document_records set sealed = ${ciphertext}, key_id = ${keyId}, mark = ${mark}, said_mark = ${saidMark} where area_id = ${tx.area} and id = ${id}::bigint`
}
