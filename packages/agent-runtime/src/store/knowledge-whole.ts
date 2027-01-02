/**
 * The documents of a knowledge base that somebody can take along as a file (docs/agents/knowledge-bases.md, "A base as a file"): those that people and programs have brought, each with the file
 * that it was made of. What a source brings stays out, because the source brings it again wherever it is set up. What a workflow has kept out of a case stays out, too: it goes when its case is
 * deleted, and nobody would find the copy then.
 */
import type { InformationClass } from '@nexgile/agent-spec/classes'
import { getFiles, type FileRow } from './files.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import type { BaseDocumentRow } from './knowledge-bases.ts'
import { documentColumns, type RawDocument, toDocument, words } from './knowledge-rows.ts'
import { isSeenBy } from './source-readers.ts'

export interface WholeOf {
  edition: number
  /** What the one is who takes them along, such as `role:hr`, also in the systems from which documents of sources come. */
  reader: readonly string[]
}
/** Behind the first name, up to the second one and with it. Null: from the beginning, or to the end. */
export interface WholeRange {
  after: string | null
  to: string | null
}
export interface WholeCount {
  documents: number
  bytes: number
  /** Not for this one: they see that it is there, and may not read it. */
  hidden: number
  /** A source brings them. */
  fromSources: number
  /** A workflow has kept them out of a case. */
  fromCases: number
  /** Their files are not here any more. */
  lost: number
}
export type WholeDocument = BaseDocumentRow & { class: InformationClass | null; file: FileRow }

const isOfSource = (tx: AreaTx) => partOf(tx)`(d.about->>'source' is not null)`
const isOfCase = (tx: AreaTx) => partOf(tx)`(d.about->>'source' is null and d.about#>>'{kept,case}' is not null)`
const isBrought = (tx: AreaTx) => partOf(tx)`(d.about->>'source' is null and d.about#>>'{kept,case}' is null)`
const isOpen = (tx: AreaTx, reader: readonly string[]) => partOf(tx)`(d.readers is null or d.readers && ${words(tx, reader)})`
const inEdition = (tx: AreaTx, shelf: string, { edition, reader }: WholeOf) => partOf(tx)`d.area_id = ${tx.area} and d.shelf_id = ${shelf}::uuid and d.editions @> ${edition}::int and ${isSeenBy(tx, partOf(tx)`d.readers`, reader)}`
const withFile = (tx: AreaTx) => partOf(tx)`files f on f.area_id = d.area_id and f.id = d.about->>'file' and f.state = 'ready'`
const between = (tx: AreaTx, { after, to }: WholeRange) => partOf(tx)`(${after}::text is null or d.name > ${after}::text) and (${to}::text is null or d.name <= ${to}::text)`

export async function countWhole(tx: AreaTx, shelf: string, who: WholeOf): Promise<WholeCount> {
  const takes = partOf(tx)`${isBrought(tx)} and ${isOpen(tx, who.reader)}`
  return one(await sqlOf(tx)<WholeCount>`
    select count(*) filter (where ${takes} and f.id is not null)::int as documents, coalesce(sum(f.size) filter (where ${takes}), 0)::float8 as bytes,
      count(*) filter (where ${isBrought(tx)} and not ${isOpen(tx, who.reader)})::int as hidden, count(*) filter (where ${isOfSource(tx)})::int as "fromSources",
      count(*) filter (where ${isOfCase(tx)})::int as "fromCases", count(*) filter (where ${takes} and f.id is null)::int as lost
    from search_documents d left join ${withFile(tx)} where ${inEdition(tx, shelf, who)}`)!
}

/** The names of those that can be taken along, in the order in which they are taken, and how large each of them is. */
export async function sizesOfWhole(tx: AreaTx, shelf: string, who: WholeOf, range: WholeRange): Promise<Array<{ name: string; bytes: number }>> {
  return all(await sqlOf(tx)<{ name: string; bytes: number }>`
    select d.name, f.size::float8 as bytes from search_documents d join ${withFile(tx)} where ${inEdition(tx, shelf, who)} and ${isBrought(tx)} and ${isOpen(tx, who.reader)} and ${between(tx, range)} order by d.name`)
}

/** Those of them, page by page. `next`: behind this name there are others. Null: that were all. */
export async function listWhole(tx: AreaTx, shelf: string, who: WholeOf, range: WholeRange, { limit }: { limit: number }): Promise<{ documents: WholeDocument[]; next: string | null }> {
  const rows = all(await sqlOf(tx)<RawDocument & { class: InformationClass | null }>`
    select ${documentColumns(tx)}, d.class from search_documents d join ${withFile(tx)}
    where ${inEdition(tx, shelf, who)} and ${isBrought(tx)} and ${isOpen(tx, who.reader)} and ${between(tx, range)} order by d.name limit ${pageSize(limit)}`)
  const files = await getFiles(tx, rows.map(({ about }) => (JSON.parse(about) as { file: string }).file))
  const documents = rows.flatMap(({ class: its, ...row }) => {
    const document = toDocument(row)
    const file = files.get(document.about.file!)
    return file ? [{ ...document, class: its, file }] : []
  })
  return { documents, next: rows.length < limit ? null : rows.at(-1)!.name }
}
