/**
 * Reading documents for facts (KBS-9), and comparing the facts of a document with its newer text. What was written down stays: each text of a document is
 * read once, and whoever goes on after a stop begins behind the last one that was.
 */
import type { InformationClass } from '@nexgile/agent-spec/classes'
import type { Decimal } from '../contracts/index.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import type { BaseRow, MadeBy } from './knowledge-bases.ts'
import { words } from './knowledge-rows.ts'

/** Why nobody goes on with it. `person`: somebody has said so. `full`: the base has as many facts as there may be. */
export type ReadingPause = 'no_money' | 'no_model' | 'no_price' | 'away' | 'full' | 'person'
export interface FactReadingRow {
  base: string
  number: number
  state: 'open' | 'paused' | 'done' | 'stopped'
  why: ReadingPause | null
  mostUsd: Decimal
  usd: Decimal
  documents: number
  documentsRead: number
  parts: number
  partsRead: number
  calls: number
  inputTokens: number
  outputTokens: number
  found: number
  approved: number
  known: number
  dropped: number
  keptBack: number
  unread: number
  rests: number
  madeBy: MadeBy
  madeAt: Date
  endedAt: Date | null
}
type RawReading = Omit<FactReadingRow, 'madeBy' | 'inputTokens' | 'outputTokens'> & { madeAs: MadeBy['kind']; maker: string; inputTokens: string; outputTokens: string }
const toReading = ({ madeAs, maker, inputTokens, outputTokens, ...row }: RawReading): FactReadingRow => ({ ...row, inputTokens: Number(inputTokens), outputTokens: Number(outputTokens), madeBy: { kind: madeAs, id: maker } })
const readingColumns = (tx: AreaTx) => partOf(tx)`
  r.base_id as base, r.number, r.state, r.why, trim_scale(r.most_usd)::text as "mostUsd", trim_scale(r.usd)::text as usd, r.documents, r.documents_read as "documentsRead", r.parts, r.parts_read as "partsRead",
  r.calls, r.input_tokens::text as "inputTokens", r.output_tokens::text as "outputTokens", r.found, r.approved, r.known, r.dropped, r.kept_back as "keptBack", r.unread, r.rests,
  r.made_as as "madeAs", r.made_by as maker, r.made_at as "madeAt", r.ended_at as "endedAt"`

/** Which documents. `sources`: ids of sources, or `hand`. Null: all. `names`: only these. `again`: also those that were read before. */
export interface DocumentsToRead {
  sources: readonly string[] | null
  names: readonly string[] | null
  again: boolean
}
const chosen = (tx: AreaTx, { shelf, inUse }: Pick<BaseRow, 'shelf' | 'inUse'>, { sources, names, again }: DocumentsToRead, reader: readonly string[]) => partOf(tx)`
  d.area_id = ${tx.area} and d.shelf_id = ${shelf}::uuid and d.editions @> ${inUse}::int and d.parts > 0 and (d.readers is null or d.readers && ${words(tx, reader)})
  and (${sources === null} or coalesce(d.about->>'source', 'hand') = any(${words(tx, sources ?? [])})) and (${names === null} or d.name = any(${words(tx, names ?? [])}))
  and (${again} or not exists (select 1 from knowledge_fact_documents x where x.area_id = d.area_id and x.document_id = d.id and x.is_read))`

/** How many documents and texts a reading would have, by the source that has brought them. `source` null: people and programs. */
export async function countToRead(tx: AreaTx, base: Pick<BaseRow, 'shelf' | 'inUse'>, which: DocumentsToRead, reader: readonly string[]): Promise<Array<{ source: string | null; documents: number; parts: number; words: number }>> {
  return all(await sqlOf(tx)<{ source: string | null; documents: number; parts: number; words: string }>`
    select d.about->>'source' as source, count(*)::int as documents, sum(d.parts)::int as parts, sum(d.words)::bigint::text as words from search_documents d where ${chosen(tx, base, which, reader)} group by 1 order by 2 desc`)
    .map((row) => ({ ...row, words: Number(row.words) }))
}

/** Null: one is there already, or there is nothing to read. */
export async function beginFactReading(tx: AreaTx, base: Pick<BaseRow, 'id' | 'shelf' | 'inUse'>, which: DocumentsToRead, { reader, mostUsd, madeBy }: { reader: readonly string[]; mostUsd: number; madeBy: MadeBy }, at: Date): Promise<FactReadingRow | null> {
  const sql = sqlOf(tx)
  await sql`select 1 from knowledge_fact_maps where area_id = ${tx.area} and base_id = ${base.id} for update`
  const row = one(await sql<{ number: number }>`
    insert into knowledge_fact_readings (area_id, base_id, number, state, most_usd, made_as, made_by, made_at)
    select ${tx.area}, ${base.id}, 1 + coalesce((select max(number) from knowledge_fact_readings where area_id = ${tx.area} and base_id = ${base.id}), 0), 'open', ${String(mostUsd)}::numeric, ${madeBy.kind}, ${madeBy.id}, ${at}
    where not exists (select 1 from knowledge_fact_readings where area_id = ${tx.area} and base_id = ${base.id} and state in ('open', 'paused')) returning number`)
  if (!row) return null
  await sql`
    insert into knowledge_fact_documents (area_id, base_id, reading, document_id, parts) select ${tx.area}, ${base.id}, ${row.number}, d.id, d.parts from search_documents d where ${chosen(tx, base, which, reader)}`
  return one(all(await sql<RawReading>`
    update knowledge_fact_readings r set documents = x.documents, parts = x.parts from (
      select count(*)::int as documents, coalesce(sum(parts), 0)::int as parts from knowledge_fact_documents where area_id = ${tx.area} and base_id = ${base.id} and reading = ${row.number}) x
    where r.area_id = ${tx.area} and r.base_id = ${base.id} and r.number = ${row.number} returning ${readingColumns(tx)}`).map(toReading))
}

export async function getFactReading(tx: AreaTx, base: string, number: number, { holds = false }: { holds?: boolean } = {}): Promise<FactReadingRow | null> {
  const part = partOf(tx)
  const row = one(await sqlOf(tx)<RawReading>`select ${readingColumns(tx)} from knowledge_fact_readings r where r.area_id = ${tx.area} and r.base_id = ${base} and r.number = ${number} ${holds ? part`for update` : part``}`)
  return row && toReading(row)
}
/** The newest first. */
export async function listFactReadings(tx: AreaTx, base: string, limit: number): Promise<FactReadingRow[]> {
  return all(await sqlOf(tx)<RawReading>`select ${readingColumns(tx)} from knowledge_fact_readings r where r.area_id = ${tx.area} and r.base_id = ${base} order by r.number desc limit ${limit}`).map(toReading)
}

/**
 * One that is open and that nobody holds, for this program. A base whose newest version is not compared yet waits: the same fact would come in again as a
 * new one, and nobody would know any more that a person has refused it.
 */
export async function takeFactReading(tx: AreaTx, holder: string, now: Date, until: Date): Promise<FactReadingRow | null> {
  const row = one(await sqlOf(tx)<RawReading>`
    update knowledge_fact_readings r set held_by = ${holder}, held_until = ${until} where r.area_id = ${tx.area} and (r.base_id, r.number) = (
      select n.base_id, n.number from knowledge_fact_readings n where n.area_id = ${tx.area} and n.state = 'open' and (n.held_until is null or n.held_until <= ${now})
        and exists (select 1 from knowledge_fact_maps m join knowledge_bases b on b.area_id = m.area_id and b.id = m.base_id where m.area_id = n.area_id and m.base_id = n.base_id and m.compared >= b.in_use)
      order by n.made_at limit 1 for update of n skip locked)
    returning ${readingColumns(tx)}`)
  return row && toReading(row)
}
const mine = (tx: AreaTx, { base, number }: Pick<FactReadingRow, 'base' | 'number'>, holder: string) => partOf(tx)`area_id = ${tx.area} and base_id = ${base} and number = ${number} and held_by = ${holder} and state = 'open'`

/** It goes on. False: another program has it now, or somebody has stopped it. */
export async function holdFactReading(tx: AreaTx, of: Pick<FactReadingRow, 'base' | 'number'>, holder: string, until: Date): Promise<boolean> {
  return (await sqlOf(tx)`update knowledge_fact_readings set held_until = ${until} where ${mine(tx, of, holder)} returning number`).length > 0
}
/** Gives back what this program holds. `until`: nobody takes it before then. */
export async function letGoFactReadings(tx: AreaTx, holder: string, until: Date | null = null): Promise<void> {
  await sqlOf(tx)`update knowledge_fact_readings set held_by = null, held_until = ${until} where area_id = ${tx.area} and held_by = ${holder} and state = 'open'`
}
/** The model has not answered. How often that was so in a row. */
export async function restFactReading(tx: AreaTx, of: Pick<FactReadingRow, 'base' | 'number'>, holder: string, until: Date): Promise<number | null> {
  return one(await sqlOf(tx)<{ rests: number }>`update knowledge_fact_readings set rests = rests + 1, held_by = null, held_until = ${until} where ${mine(tx, of, holder)} returning rests`)?.rests ?? null
}

export async function pauseFactReading(tx: AreaTx, of: Pick<FactReadingRow, 'base' | 'number'>, why: ReadingPause): Promise<boolean> {
  return (await sqlOf(tx)`
    update knowledge_fact_readings set state = 'paused', why = ${why}, held_by = null, held_until = null where area_id = ${tx.area} and base_id = ${of.base} and number = ${of.number} and state = 'open' returning number`).length > 0
}
/** `mostUsd`: the new amount for all of it. */
export async function resumeFactReading(tx: AreaTx, of: Pick<FactReadingRow, 'base' | 'number'>, mostUsd: number | null): Promise<boolean> {
  return (await sqlOf(tx)`
    update knowledge_fact_readings set state = 'open', why = null, rests = 0, held_by = null, held_until = null, most_usd = coalesce(${mostUsd === null ? null : String(mostUsd)}::numeric, most_usd)
    where area_id = ${tx.area} and base_id = ${of.base} and number = ${of.number} and state = 'paused' returning number`).length > 0
}
export async function endFactReading(tx: AreaTx, of: Pick<FactReadingRow, 'base' | 'number'>, state: 'done' | 'stopped', at: Date): Promise<boolean> {
  const from = state === 'done' ? ['open'] : ['open', 'paused']
  return (await sqlOf(tx)`
    update knowledge_fact_readings set state = ${state}, why = null, ended_at = ${at}, held_by = null, held_until = null
    where area_id = ${tx.area} and base_id = ${of.base} and number = ${of.number} and state = any(${words(tx, from)}) returning number`).length > 0
}

/** Sets aside what a call can cost at the most. False: the amount of this reading does not go so far. */
export async function holdReadingMoney(tx: AreaTx, of: Pick<FactReadingRow, 'base' | 'number'>, holder: string, usd: Decimal): Promise<boolean> {
  return (await sqlOf(tx)`update knowledge_fact_readings set usd = usd + ${usd}::numeric where ${mine(tx, of, holder)} and usd + ${usd}::numeric <= most_usd returning number`).length > 0
}
/** What the calls really cost takes the place of what was set aside, whoever holds the reading by now. */
export async function settleReadingMoney(tx: AreaTx, { base, number }: Pick<FactReadingRow, 'base' | 'number'>, { held, spent, calls, inputTokens, outputTokens }: { held: Decimal; spent: Decimal; calls: number; inputTokens: number; outputTokens: number }): Promise<void> {
  await sqlOf(tx)`
    update knowledge_fact_readings set usd = greatest(0, usd - ${held}::numeric + ${spent}::numeric), calls = calls + ${calls}, input_tokens = input_tokens + ${inputTokens}, output_tokens = output_tokens + ${outputTokens}
    where area_id = ${tx.area} and base_id = ${base} and number = ${number}`
}

export interface DocumentToRead {
  id: string
  title: string
  source: string | null
  parts: number
  partsRead: number
  tries: number
  /** Such as `protected`, when it has one. */
  class: InformationClass | null
}
/** Documents of which something is still to be read, those that were begun first. `not`: other hands of this program have these. */
export async function nextDocuments(tx: AreaTx, { base, number }: Pick<FactReadingRow, 'base' | 'number'>, not: readonly string[], limit: number): Promise<DocumentToRead[]> {
  return all(await sqlOf(tx)<DocumentToRead>`
    select x.document_id::text as id, d.title, d.about->>'source' as source, x.parts, x.parts_read as "partsRead", x.tries, d.class from knowledge_fact_documents x join search_documents d on d.area_id = x.area_id and d.id = x.document_id
    where x.area_id = ${tx.area} and x.base_id = ${base} and x.reading = ${number} and not x.is_read and x.document_id::text <> all(${words(tx, not)}) order by x.parts_read = 0, x.document_id limit ${limit}`)
}
/** The next texts of a document, with their number. */
export async function partsAfter(tx: AreaTx, document: string, after: number, limit: number): Promise<Array<{ number: number; place: string; text: string }>> {
  return all(await sqlOf(tx)<{ number: number; place: string; text: string }>`
    select number, place, text from search_parts where area_id = ${tx.area} and document_id = ${document}::uuid and number > ${after} order by number limit ${limit}`)
}
/** Somebody begins with the next text of it. `by` -1: that was no attempt, because the model did not answer, or the program ends. */
export async function tryDocument(tx: AreaTx, { base, number }: Pick<FactReadingRow, 'base' | 'number'>, document: string, by: 1 | -1 = 1): Promise<void> {
  await sqlOf(tx)`update knowledge_fact_documents set tries = greatest(0, tries + ${by}) where area_id = ${tx.area} and base_id = ${base} and reading = ${number} and document_id = ${document}::uuid`
}
export interface ReadPart {
  document: string
  /** The number of the last part that was read, and of those before this reading of it. */
  from: number
  to: number
  isLast: boolean
  found: number
  approved: number
  known: number
  dropped: number
  isKeptBack: boolean
  isUnread: boolean
}
/** This text was read. False: another program has the reading now, somebody has stopped it, or the text was read already. Then nothing of it may stay. */
export async function notePartRead(tx: AreaTx, of: Pick<FactReadingRow, 'base' | 'number'>, holder: string, read: ReadPart, until: Date): Promise<boolean> {
  const sql = sqlOf(tx)
  const isMine = (await sql`
    update knowledge_fact_readings set held_until = ${until}, rests = 0, parts_read = parts_read + ${read.to - read.from}, documents_read = documents_read + ${read.isLast ? 1 : 0}, found = found + ${read.found},
      approved = approved + ${read.approved}, known = known + ${read.known}, dropped = dropped + ${read.dropped}, kept_back = kept_back + ${read.isKeptBack ? 1 : 0}, unread = unread + ${read.isUnread ? 1 : 0}
    where ${mine(tx, of, holder)} returning number`).length > 0
  if (!isMine) return false
  return (await sql`
    update knowledge_fact_documents set parts_read = ${read.to}, is_read = ${read.isLast}, tries = 0
    where area_id = ${tx.area} and base_id = ${of.base} and reading = ${of.number} and document_id = ${read.document}::uuid and parts_read = ${read.from} and not is_read returning document_id`).length > 0
}

/** So many facts are in the base, in all versions and states. */
export async function countAllFacts(tx: AreaTx, base: string): Promise<number> {
  return one(await sqlOf(tx)<{ count: number }>`select count(*)::int as count from knowledge_facts where area_id = ${tx.area} and base_id = ${base}`)!.count
}

// --- A document has a newer text ----------------------------------------------------------------------------------------------------------------------

export interface BaseToCompare {
  base: string
  shelf: string
  /** It answers now. */
  version: number
  /** The one with whose texts the facts were compared last. */
  compared: number
}
/** A base whose facts nobody has compared with the version that answers now. */
export async function takeToCompare(tx: AreaTx, holder: string, now: Date, until: Date): Promise<BaseToCompare | null> {
  return one(await sqlOf(tx)<BaseToCompare>`
    update knowledge_fact_maps m set held_by = ${holder}, held_until = ${until} from knowledge_bases b
    where b.area_id = m.area_id and b.id = m.base_id and (m.area_id, m.base_id) = (
      select n.area_id, n.base_id from knowledge_fact_maps n join knowledge_bases c on c.area_id = n.area_id and c.id = n.base_id
      where n.area_id = ${tx.area} and n.compared <> c.in_use and (n.held_until is null or n.held_until <= ${now} or n.held_by = ${holder}) order by n.base_id limit 1 for update of n skip locked)
    returning m.base_id as base, b.shelf_id::text as shelf, b.in_use as version, m.compared`)
}
export async function letGoComparing(tx: AreaTx, holder: string): Promise<void> {
  await sqlOf(tx)`update knowledge_fact_maps set held_by = null, held_until = null where area_id = ${tx.area} and held_by = ${holder}`
}
export async function noteCompared(tx: AreaTx, base: string, holder: string, version: number): Promise<boolean> {
  return (await sqlOf(tx)`update knowledge_fact_maps set compared = ${version}, held_by = null, held_until = null where area_id = ${tx.area} and base_id = ${base} and held_by = ${holder} returning base_id`).length > 0
}
/** Texts of this version whose facts still belong to an earlier text of the same document. */
export async function listToCompare(tx: AreaTx, { base, shelf, version, compared }: BaseToCompare, limit: number): Promise<Array<{ document: string; before: string }>> {
  return all(await sqlOf(tx)<{ document: string; before: string }>`
    select n.id::text as document, o.id::text as before from search_documents n cross join lateral (
      select o.id from search_documents o where o.area_id = n.area_id and o.shelf_id = n.shelf_id and o.name = n.name and o.id <> n.id
        and exists (select 1 from knowledge_facts f where f.area_id = o.area_id and f.document_id = o.id and f.base_id = ${base}) order by upper(o.editions) desc nulls first, o.id desc limit 1) o
    where n.area_id = ${tx.area} and n.shelf_id = ${shelf}::uuid and n.editions @> ${version}::int and not n.editions @> ${compared}::int
      and not exists (select 1 from knowledge_fact_compared c where c.area_id = n.area_id and c.document_id = n.id) order by n.id limit ${limit}`)
}
/** Some facts of a base may stand in this version, and nobody has looked yet. */
export async function isCompared(tx: AreaTx, base: string, version: number): Promise<boolean> {
  return (one(await sqlOf(tx)<{ compared: number }>`select compared from knowledge_fact_maps where area_id = ${tx.area} and base_id = ${base}`)?.compared ?? version) >= version
}
export interface FactToCompare {
  id: string
  words: string
  state: string
}
export async function factsToCompare(tx: AreaTx, document: string, after: string, limit: number): Promise<FactToCompare[]> {
  return all(await sqlOf(tx)<FactToCompare>`
    select id::text as id, words, state from knowledge_facts where area_id = ${tx.area} and document_id = ${document}::uuid and id > ${after}::bigint order by id limit ${limit}`)
}
/** These facts stand in the newer text as well, there: they keep who has approved them. The others were approved, and are gone. */
export async function carryFacts(tx: AreaTx, document: string, still: ReadonlyArray<{ id: string; part: number; place: string }>, gone: readonly string[], at: Date): Promise<void> {
  const sql = sqlOf(tx)
  if (still.length > 0) {
    await sql`
      insert into knowledge_facts (area_id, base_id, document_id, from_id, link, to_id, words, part, place, state, by_rule, decided_by, decided_at, reading, sure, made_at)
      select f.area_id, f.base_id, ${document}::uuid, f.from_id, f.link, f.to_id, f.words, (v.value->>'part')::int, v.value->>'place', case when f.state = 'gone' then 'approved' else f.state end, f.by_rule, f.decided_by, f.decided_at, f.reading, f.sure, ${at}
      from jsonb_array_elements(${JSON.stringify(still)}::text::jsonb) v join knowledge_facts f on f.area_id = ${tx.area} and f.id = (v.value->>'id')::bigint on conflict (area_id, document_id, from_id, link, to_id) do nothing`
  }
  if (gone.length > 0) {
    await sql`
      insert into knowledge_facts (area_id, base_id, document_id, from_id, link, to_id, words, part, place, state, by_rule, decided_by, decided_at, reading, sure, made_at)
      select f.area_id, f.base_id, ${document}::uuid, f.from_id, f.link, f.to_id, f.words, f.part, f.place, 'gone', f.by_rule, f.decided_by, f.decided_at, f.reading, f.sure, ${at}
      from knowledge_facts f where f.area_id = ${tx.area} and f.id = any(array(select jsonb_array_elements_text(${JSON.stringify(gone)}::text::jsonb)::bigint)) on conflict (area_id, document_id, from_id, link, to_id) do nothing`
  }
}
export async function noteDocumentCompared(tx: AreaTx, base: string, { document, before }: { document: string; before: string }, { still, gone }: { still: number; gone: number }, at: Date): Promise<void> {
  await sqlOf(tx)`
    insert into knowledge_fact_compared (area_id, document_id, base_id, before_id, still, gone, compared_at) values (${tx.area}, ${document}::uuid, ${base}, ${before}::uuid, ${still}, ${gone}, ${at}) on conflict do nothing`
}
