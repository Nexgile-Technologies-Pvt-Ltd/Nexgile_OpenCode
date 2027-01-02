/**
 * Reads what a database of documents says about itself: MongoDB and DynamoDB. The same answers as `postgres.ts`.
 *
 * There each document has fields of its own, and nothing lists them. So the fields are those of some documents, which the session looked at, and
 * a question about values is answered with some documents too. Neither has a language of queries that every reader could use, so the session answers at
 * the addresses below, and does with its system what has to be done.
 */
import type { NumberPipeline } from '../questions/number-pipeline.ts'
import { orNull, type ServiceOf, type SqlConnection, type WhyOf } from './connection.ts'
import { type AppEngine, placeOf, type DatabaseReader, type DocumentEngine, type Found, type Matches, type NotRead, type SearchAnswer, type TableDescription, type TableListing, type TableName } from './describe.ts'
import { SEARCHED, VALUES } from './limits.ts'

/** What the session answers at each address, with what is sent there. */
export interface DocumentService {
  '/account': { sent: object; answer: { name: string; tooMuch: string[] } }
  /** Every table that is not of the database itself. */
  '/tables': { sent: object; answer: { tables: (TableName & { kind: 'table' | 'view' })[] } }
  /** `documents`: so many of them are looked at for the fields. Null: there is no such table. */
  '/table': { sent: { table: TableName; documents: number }; answer: TableDescription | null }
  '/find': { sent: { names: ReadonlyArray<readonly string[]> }; answer: { found: (Found | null)[] } }
  /** The values as texts, for some documents. `all`: it is every one of them. */
  '/rows': { sent: { table: TableName; columns: readonly string[]; rows: number }; answer: { rows: Cells[]; all: boolean } }
  /** What the functions of a number come to, over every document. Null: this system answers no such question. */
  '/number': { sent: Omit<NumberPipeline, 'value'>; answer: { rows: Cells[]; /** There are more of them. */ isCut: boolean } | null }
  /** For each key, how many documents have it: none, one, or two for several. */
  '/found': { sent: { table: TableName; columns: readonly string[]; keys: readonly Cells[] }; answer: { counts: number[] } }
}
type Cells = (string | null)[]

export type AskDocuments = <Path extends keyof DocumentService>(path: Path, sent: DocumentService[Path]['sent']) => Promise<DocumentService[Path]['answer']>
/** Documents that are looked at for the fields of a table, and for a question about its values. */
const FOR_FIELDS = 1_000
const FOR_A_LIST = 10
export const DOCUMENTS_SEEN = 2_000

/** Codes of the session, the same for each system of documents. */
const WHY: Record<string, ReturnType<WhyOf>> = { no_access: 'no_right', timeout: 'too_slow', no_table: 'gone', no_column: 'gone', needs_key: 'too_slow' }
export const documentsWhyOf: WhyOf = ({ code }) => WHY[code] ?? null

export function askingDocuments({ service }: SqlConnection): AskDocuments {
  if (!service) throw new Error('A database of documents says at its addresses what is in it, and this connection has no way to them.')
  return ((path, sent) => (service as ServiceOf).ask({ path, body: sent })) as AskDocuments
}

const AT_ONCE = 8
async function eachOf<T, U>(all: readonly T[], work: (one: T) => Promise<U>): Promise<U[]> {
  const made: U[] = []
  for (let from = 0; from < all.length; from += AT_ONCE) made.push(...(await Promise.all(all.slice(from, from + AT_ONCE).map(work))))
  return made
}

export const isThere = (value: string | null | undefined): value is string => value !== null && value !== undefined && value.trim() !== ''
/** As the other readers have it: letters and digits together, or an address. */
const isTelling = (value: string): boolean => (value.length > 3 && /\d/.test(value) && /[a-z]/i.test(value)) || /.@./.test(value)

export function documentsReader(connection: SqlConnection, name: string, engine: DocumentEngine | AppEngine): DatabaseReader {
  const ask = askingDocuments(connection)
  /** Each different key once, of the rows that have all parts of it. */
  const keysOf = async (table: TableName, columns: readonly string[], when?: { column: string; equals: string }): Promise<{ keys: Cells[]; all: boolean }> => {
    const { rows, all } = await ask('/rows', { table, columns: [...columns, ...(when ? [when.column] : [])], rows: DOCUMENTS_SEEN })
    const kept = rows.filter((row) => (!when || row.at(-1) === when.equals) && columns.every((_, at) => isThere(row[at]))).map((row) => row.slice(0, columns.length))
    const keys = [...new Map(kept.map((key) => [JSON.stringify(key), key])).values()]
    return { keys: keys.slice(0, VALUES), all: all && keys.length <= VALUES }
  }
  const tellingOf = (keys: readonly Cells[]): number => keys.filter((key) => key.some((value) => value !== null && isTelling(value))).length

  return {
    engine,
    name,
    account: () => ask('/account', {}),
    async list(): Promise<TableListing[]> {
      const { tables } = await ask('/tables', {})
      const listed = async ({ schema, name: own, kind }: (typeof tables)[number]): Promise<TableListing & { lists: string[] }> => {
        const about = await orNull(() => ask('/table', { table: { schema, name: own }, documents: FOR_A_LIST }), documentsWhyOf)
        return { lists: about?.lists ?? [], schema, name: own, kind, columns: about?.columns.length ?? 0, rows: about?.rows ?? { count: null, how: 'unknown' }, readable: about?.readable ?? false, ...(about?.comment === undefined ? {} : { comment: about.comment }) }
      }
      const all = await eachOf(tables, listed)
      // a list inside of documents is a table of its own for whoever asks
      const inside = await eachOf(all.flatMap(({ schema, name: own, kind, lists }) => lists.map((list) => ({ schema, name: `${own}.${list}`, kind }))), listed)
      return [...all, ...inside].map(({ lists: _, ...one }) => one).sort((a, b) => (placeOf(a) < placeOf(b) ? -1 : 1))
    },
    find: async (names) => (names.length === 0 ? [] : (await ask('/find', { names })).found),
    async describe(wanted) {
      const notRead: NotRead[] = []
      const tables = await eachOf(wanted, async ({ schema, name: own }) => {
        const table = await ask('/table', { table: { schema, name: own }, documents: FOR_FIELDS })
        if (table === null) notRead.push({ table: { schema, name: own }, why: 'gone', message: `There is no table "${placeOf({ schema, name: own })}" any more.` })
        return table
      })
      return { tables: tables.filter((table) => table !== null), notRead }
    },
    matches: ({ from, to, when }) =>
      orNull(async (): Promise<Matches> => {
        const { keys, all } = await keysOf(from, from.columns, when)
        const { counts } = keys.length === 0 ? { counts: [] } : await ask('/found', { table: { schema: to.schema, name: to.name }, columns: to.columns, keys })
        return { values: keys.length, found: counts.filter((count) => count > 0).length, all, telling: tellingOf(keys) }
      }, documentsWhyOf),
    search: ({ from, to }) =>
      orNull(async (): Promise<SearchAnswer> => {
        const keys = (await keysOf(from, [from.column])).keys.slice(0, SEARCHED)
        const found = await eachOf(to, async ({ schema, name: own, column }) => {
          const answer = keys.length === 0 ? null : await orNull(() => ask('/found', { table: { schema, name: own }, columns: [column], keys }), documentsWhyOf)
          return answer?.counts.filter((count) => count > 0).length ?? 0
        })
        return { values: keys.length, found, telling: tellingOf(keys) }
      }, documentsWhyOf),
    isKey: ({ schema, name: own, columns }) =>
      orNull(async () => {
        const { rows, all } = await ask('/rows', { table: { schema, name: own }, columns, rows: DOCUMENTS_SEEN })
        return { rows: rows.length, different: new Set(rows.map((row) => JSON.stringify(row))).size, empty: rows.filter((row) => !row.every(isThere)).length, all }
      }, documentsWhyOf),
    examples: (table, column, limit) =>
      orNull(async () => {
        const { rows } = await ask('/rows', { table: { schema: table.schema, name: table.name }, columns: [column], rows: DOCUMENTS_SEEN })
        const different = [...new Set(rows.map(([value]) => value).filter(isThere))]
        return different.length > limit ? null : different.sort()
      }, documentsWhyOf),
  }
}
