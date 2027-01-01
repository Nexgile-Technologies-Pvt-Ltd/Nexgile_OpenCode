/**
 * The documents of a knowledge base in lists (KBS-3): those of a version that fit what somebody looks for, how many they are, taking all of them out at
 * once, and what is different between two versions. A base can have 100,000 documents, so each of these asks PostgreSQL once, however many there are.
 */
import { lookedForIn } from '@nexgile/agent-spec/signs'
import { comparable } from '@nexgile/agent-spec/documents'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import { type BaseDocumentRow, type BaseRow, beginChange, type MadeBy, type NamedDocument } from './knowledge-bases.ts'
import { A_DAY } from './search.ts'
import { isSeenBy } from './source-readers.ts'
import { documentColumns, type RawDocument, toDocument, words } from './knowledge-rows.ts'

/** Which documents of a version: those for which all of this is true. */
export interface DocumentFilter {
  edition: number
  /** What the reader is, such as `role:hr`: only those that they may read. Null: whoever may see all of them. */
  reader?: readonly string[] | null
  /** The same for documents that have the rights of another system: only those that this one may read there. Null: all of them. */
  readerThere?: readonly string[] | null
  /** A part of the title or of the name. */
  words?: string | null
  /** The media types of their files. `image/*` stands for all that begin so. The pages that a source has brought count as `text/html`, and not as the Markdown in which their text is kept. */
  types?: readonly string[] | null
  /** `in_part`: something of the file is not in the text. `own_readers`: not everybody who searches in the base may read them. */
  only?: 'in_part' | 'own_readers' | null
  /** Only these. */
  names?: readonly string[] | null
}

const like = (text: string): string => text.replace(/[\\%_]/g, '\\$&')
/** The names of pages of a website, of Confluence and of Notion. What is attached to a page of Confluence has an id that begins with `att`. */
const PAGES = '^(https?://|confluence(_data_center)?:[^/]*/(?!att)|notion:)'
/** Only the text of such a page is kept, as Markdown. For a person it is a web page. `isPage` says the same in the database. */
export const isWebPage = ({ name, about: { type, source } }: Pick<BaseDocumentRow, 'name' | 'about'>): boolean => source !== null && type === 'text/markdown' && new RegExp(PAGES).test(name)
const isPage = (tx: AreaTx) => partOf(tx)`(d.about->>'type' = 'text/markdown' and d.about->>'source' is not null and d.name ~ ${PAGES})`
const ofTypes = (tx: AreaTx, types: readonly string[]) => {
  const part = partOf(tx)
  const isOne = part`d.about->>'type' like any (${words(tx, types.map((type) => like(type).replace(/\*$/, '%')))})`
  return types.includes('text/html') ? part`(${isOne} or ${isPage(tx)})` : part`(${isOne} and not ${isPage(tx)})`
}
const whichOnes = (tx: AreaTx, shelf: string, { edition, reader = null, readerThere = null, words: some = null, types = null, only = null, names = null }: DocumentFilter) => {
  const part = partOf(tx)
  const pattern = some === null ? null : lookedForIn(some)
  return part`d.area_id = ${tx.area} and d.shelf_id = ${shelf}::uuid and d.editions @> ${edition}::int
    ${pattern === null ? part`` : part`and (d.title ~ ${pattern} or d.name ~ ${pattern})`}
    ${reader === null ? part`` : part`and (d.readers is null or d.readers && ${words(tx, reader)})`}
    ${readerThere === null ? part`` : part`and ${isSeenBy(tx, part`d.readers`, readerThere)}`}
    ${types === null ? part`` : part`and ${ofTypes(tx, types)}`}
    ${names === null ? part`` : part`and d.name in (select jsonb_array_elements_text(${JSON.stringify(names)}::text::jsonb))`}
    ${only === 'own_readers' ? part`and d.readers is not null` : only === 'in_part' ? part`and coalesce((d.about->>'isInPart')::boolean, jsonb_array_length(d.about->'notes') > 0)` : part``}`
}

/** How many documents of an edition have a day by which their age could count: of those that this reader may read. */
export interface DaysInBase {
  documents: number
  changed: number
  made: number
  /** The fields in which days stand, with the name in small letters, the most used ones first. */
  fields: Array<{ name: string; documents: number }>
}
const MOST_FIELDS = 50
/** Whether a day stands in this field of one document, whichever way somebody writes its name. */
export async function hasDayIn(tx: AreaTx, shelf: string, field: string, filter: Pick<DocumentFilter, 'edition'>): Promise<boolean> {
  return one(await sqlOf(tx)<{ found: boolean }>`
    select exists (select 1 from search_documents d where ${whichOnes(tx, shelf, filter)}
      and exists (select 1 from jsonb_array_elements_text(d.fields -> ${comparable(field)}) h where h ~ ${A_DAY})) as found`)!.found
}
export async function countDays(tx: AreaTx, shelf: string, filter: Pick<DocumentFilter, 'edition' | 'reader' | 'readerThere'>): Promise<DaysInBase> {
  const row = one(await sqlOf(tx)<Omit<DaysInBase, 'fields'> & { fields: string | null }>`
    with d as materialized (select d.about ->> 'changedAt' as changed, d.about ->> 'madeAt' as made, d.fields from search_documents d where ${whichOnes(tx, shelf, filter)})
    select count(*)::int as documents, count(changed)::int as changed, count(made)::int as made, (
      select json_agg(n)::text from (
        select f.key as name, count(*)::int as documents from d cross join lateral jsonb_each(d.fields) f
        where exists (select 1 from jsonb_array_elements_text(f.value) h where h ~ ${A_DAY}) group by f.key order by 2 desc, 1 limit ${MOST_FIELDS}) n) as fields from d`)!
  return { ...row, fields: row.fields === null ? [] : (JSON.parse(row.fields) as DaysInBase['fields']) }
}

/** By their names, those behind `after`. */
export async function listBaseDocuments(tx: AreaTx, shelf: string, { after = null, limit, ...filter }: DocumentFilter & { after?: string | null; limit?: number }): Promise<BaseDocumentRow[]> {
  return all(await sqlOf(tx)<RawDocument>`
    select ${documentColumns(tx)} from search_documents d where ${whichOnes(tx, shelf, filter)} and (${after}::text is null or d.name > ${after}::text) order by d.name limit ${pageSize(limit)}`).map(toDocument)
}

export async function countBaseDocuments(tx: AreaTx, shelf: string, filter: DocumentFilter): Promise<number> {
  return one(await sqlOf(tx)<{ count: number }>`select count(*)::int as count from search_documents d where ${whichOnes(tx, shelf, filter)}`)!.count
}

/** How many documents and parts of a version somebody may read. */
export async function sizeOfReadable(tx: AreaTx, shelf: string, filter: DocumentFilter): Promise<{ documents: number; parts: number }> {
  return one(await sqlOf(tx)<{ documents: number; parts: number }>`select count(*)::int as documents, coalesce(sum(d.parts), 0)::int as parts from search_documents d where ${whichOnes(tx, shelf, filter)}`)!
}

/** A change that takes out every document that this finds, however many there are. The base has to be held. Null: it finds none. */
export async function addRemovalOf(tx: AreaTx, base: Pick<BaseRow, 'id' | 'shelf'>, madeBy: MadeBy, filter: DocumentFilter, at: Date): Promise<number | null> {
  const count = await countBaseDocuments(tx, base.shelf, filter)
  if (count === 0) return null
  const number = (await beginChange(tx, base.id, madeBy, at))!
  await sqlOf(tx)`
    insert into knowledge_items (area_id, id, base_id, change, name, what, says_readers, state, beside, added_at)
    select ${tx.area}, gen_random_uuid(), ${base.id}, ${number}, d.name, 'remove', false, 'remove', ${count}, ${at} from search_documents d where ${whichOnes(tx, base.shelf, filter)}`
  return number
}

export interface DifferentDocument extends NamedDocument {
  /** What stands in it is another text. False: only its title, its address or what is known about it is different. Always true for one that came or went. */
  isOtherText: boolean
}
export interface Differences {
  added: number
  changed: number
  removed: number
  /** By their names, those behind `after`. */
  documents: DifferentDocument[]
}

/** What the version `to` has other than the version `from`. A document that was only cut into other parts is the same. `among`: only of these documents, which stand in this other version. */
export async function compareEditions(tx: AreaTx, shelf: string, { from, to, after = null, limit, among = null, readerThere = null }: { from: number; to: number; after?: string | null; limit?: number; among?: DocumentFilter | null } & Pick<DocumentFilter, 'readerThere'>): Promise<Differences> {
  const part = partOf(tx)
  // the digest is that of the parts. A document that was cut in another way has the same file
  const said = part`jsonb_build_array(d.title, d.about->'address', coalesce(d.about->'fields', '{}'), coalesce(d.about->'set', '{}'))::text`
  const row = one(await sqlOf(tx)<{ added: number; changed: number; removed: number; documents: string }>`
    with pair as materialized (
      select d.name, max(d.title) filter (where d.editions @> ${from}::int) as was, max(d.title) filter (where d.editions @> ${to}::int) as is_now,
        min(d.digest) = max(d.digest) or coalesce(min(d.about->>'file') = max(d.about->>'file'), false) as is_same_text, min(${said}) = max(${said}) as is_said_the_same
      from search_documents d
      where d.area_id = ${tx.area} and d.shelf_id = ${shelf}::uuid and (d.editions @> ${from}::int) <> (d.editions @> ${to}::int)
        ${readerThere === null ? part`` : part`and ${isSeenBy(tx, part`d.readers`, readerThere)}`}
        ${among === null ? part`` : part`and d.name in (select d.name from search_documents d where ${whichOnes(tx, shelf, among)})`}
      group by d.name
    ), other as materialized (
      select name, coalesce(is_now, was) as title, case when was is null then 'added' when is_now is null then 'removed' else 'changed' end as what, was is null or is_now is null or not is_same_text as is_other_text
      from pair where was is null or is_now is null or not (is_same_text and is_said_the_same)
    ), page as (select * from other where ${after}::text is null or name > ${after}::text order by name limit ${pageSize(limit)})
    select (select count(*)::int from other where what = 'added') as added, (select count(*)::int from other where what = 'changed') as changed, (select count(*)::int from other where what = 'removed') as removed,
      coalesce((select jsonb_agg(jsonb_build_object('name', name, 'title', title, 'what', what, 'isOtherText', is_other_text) order by name) from page), '[]')::text as documents`)!
  return { ...row, documents: JSON.parse(row.documents) as DifferentDocument[] }
}
