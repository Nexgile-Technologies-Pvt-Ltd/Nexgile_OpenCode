/**
 * The rows of a set as they are read (OLD-8): a page of a table, the rows that a test case names, a table as CSV and a set as SQL. The
 * rows of a draft are made from its plan each time; those of any other set are read from the object storage, the piece that is needed.
 */
import type { OrgTx } from '@nexgile/db'
import type { TestDataCase, TestDataPlan, TestDataRow } from '@nexgile/platform-client'
import { makeRows, sameName, type MadeRows } from '@nexgile/shared/test-data'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { casesOfRows, type SetRow, type TableRow } from './store.ts'
import { MARK_EVERY, readTable, writeTable } from './table-csv.ts'

type Reader = Pick<ObjectsService, 'read'>

/** What each row of a made-up table is for, by its number. */
export function casesOfTable(made: MadeRows, plan: TestDataPlan, position: number): Array<TestDataCase | null> {
  const table = made.tables[position]!
  const byId = new Map(made.cases.filter((c) => c.table === table.name).map((c) => [c.id, c]))
  const linked = made.tables.flatMap((other, at) =>
    plan.tables[at]!.columns.flatMap((column, cell) => {
      if (column.type !== 'link' || !sameName(column.table ?? '', table.name)) return []
      const count = new Map<string, number>()
      for (const row of other.rows) count.set(row[cell]!, (count.get(row[cell]!) ?? 0) + 1)
      return [{ table: other.name, count }]
    }),
  )
  return table.rows.map((row) => {
    const own = byId.get(row[table.id]!)
    if (!own) return null
    const { table: _table, id, ...rest } = own
    return linked.length === 0 ? rest : { ...rest, related: linked.map((l) => ({ table: l.table, rows: l.count.get(id) ?? 0 })) }
  })
}

export const madeRows = (set: Pick<SetRow, 'plan' | 'seed'>): MadeRows => makeRows(set.plan as TestDataPlan, set.seed!)

/** The rows `from` to `from + count - 1`, or fewer at the end. */
async function storedRows(objects: Reader, orgId: string, table: TableRow, from: number, count: number): Promise<string[][]> {
  const last = Math.min(from + count, table.rows) - 1
  if (last < from) return []
  const [first, end] = [Math.floor(from / MARK_EVERY), Math.floor(last / MARK_EVERY) + 1]
  const offset = table.marks[first]!
  const piece = await objects.read(orgId, table.objectId!, { range: { offset, length: table.marks[end]! - offset } })
  // a cell may start with the character that a decoder takes for a mark of the order of bytes
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await new Response(piece).arrayBuffer())
  const skipped = from - first * MARK_EVERY
  return readTable(text, skipped + last - from + 1).slice(skipped)
}

const shown = (cell: string): string => (cell.length > 2_000 ? `${cell.slice(0, 1_999).replace(/[\ud800-\udbff]$/, '')}…` : cell)
const rowJson = (cells: readonly string[], number: number, own: TestDataCase | null | undefined): TestDataRow => ({ number, cells: cells.map(shown), case: own ?? null })

/** A page of a table as it is shown: a cell of more than 2,000 characters is cut. */
export async function pageOf(tx: OrgTx, objects: Reader, set: SetRow, table: TableRow, from: number, count: number): Promise<TestDataRow[]> {
  if (!table.objectId) {
    const made = madeRows(set)
    const cases = casesOfTable(made, set.plan as TestDataPlan, table.position)
    return made.tables[table.position]!.rows.slice(from, from + count).map((cells, i) => rowJson(cells, from + i, cases[from + i]))
  }
  const rows = await storedRows(objects, tx.orgId, table, from, count)
  const cases = set.way === 'made_up' ? await casesOfRows(tx, set.id, table.position, from, count) : []
  return rows.map((cells, i) => rowJson(cells, from + i, cases[i]))
}

/** Single rows of a table by their numbers, whole; rows that lie together are read together. */
export async function rowsAt(objects: Reader, orgId: string, table: TableRow, numbers: readonly number[]): Promise<Map<number, string[]>> {
  const out = new Map<number, string[]>()
  for (const block of new Set(numbers.map((n) => Math.floor(n / MARK_EVERY)))) {
    const own = numbers.filter((n) => Math.floor(n / MARK_EVERY) === block)
    const from = Math.min(...own)
    const rows = await storedRows(objects, orgId, table, from, Math.max(...own) - from + 1)
    for (const n of own) if (rows[n - from]) out.set(n, rows[n - from]!)
  }
  return out
}

/** The rows that a test case names as they are shown. */
export async function chosenRows(tx: OrgTx, objects: Reader, set: Pick<SetRow, 'id' | 'way'>, table: TableRow, numbers: readonly number[]): Promise<TestDataRow[]> {
  const rows = await rowsAt(objects, tx.orgId, table, numbers)
  const out: TestDataRow[] = []
  for (const n of numbers) if (rows.has(n)) out.push(rowJson(rows.get(n)!, n, set.way === 'made_up' ? (await casesOfRows(tx, set.id, table.position, n, 1))[0] : null))
  return out
}

// ---- files ----

/** Names as standard SQL writes them. */
const named = (name: string): string => `"${name.replaceAll('"', '""')}"`
/** Every value as text, which each database turns into the type of its column; an empty cell is no value. */
const sqlValue = (cell: string): string => (cell === '' ? 'null' : `'${cell.replaceAll("'", "''")}'`)

/**
 * MySQL and MariaDB alone run what stands in such a comment. Without it they would read a backslash at the end of a value as a sign that
 * the quote behind it belongs to the value, and the rest of it as a command.
 */
const SQL_START = `/*!50000 set sql_mode = concat(@@sql_mode, ',ANSI_QUOTES,NO_BACKSLASH_ESCAPES') */;\n`

export function sqlInserts(table: string, columns: readonly string[], rows: readonly (readonly string[])[]): string {
  const start = `insert into ${named(table)} (${columns.map(named).join(', ')}) values (`
  return rows.map((row) => `${start}${row.map(sqlValue).join(', ')});\n`).join('')
}

export const sqlOf = (tables: ReadonlyArray<{ name: string; columns: readonly string[]; rows: readonly (readonly string[])[] }>): string =>
  SQL_START + tables.map((t) => `\n${sqlInserts(t.name, t.columns, t.rows)}`).join('')

export const csvOf = (columns: readonly string[], rows: readonly (readonly string[])[]): Uint8Array<ArrayBuffer> => writeTable(columns, rows).bytes

function streamOf(parts: AsyncGenerator<string>): ReadableStream<Uint8Array> {
  const utf8 = new TextEncoder()
  return new ReadableStream({
    async pull(controller) {
      const { done, value } = await parts.next()
      if (done) controller.close()
      else controller.enqueue(utf8.encode(value))
    },
    async cancel() {
      await parts.return(undefined)
    },
  })
}

/** The places of the tables, one that others link to before those: a database refuses a row whose parent is not there yet. */
export function parentsFirst(set: Pick<SetRow, 'plan' | 'facts'>, count: number): number[] {
  const parentsOf = (at: number): number[] => {
    if (set.plan) {
      const { tables } = set.plan
      return tables[at]!.columns.flatMap((c) => (c.type === 'link' ? [tables.findIndex((t) => sameName(t.name, c.table ?? ''))] : []))
    }
    return (set.facts?.[at]?.columns ?? []).flatMap((c) => (c.link ? [c.link.table] : []))
  }
  const out: number[] = []
  const seen = new Set<number>()
  const visit = (at: number) => {
    if (at < 0 || at >= count || seen.has(at)) return
    seen.add(at)
    parentsOf(at).forEach(visit)
    out.push(at)
  }
  for (let at = 0; at < count; at++) visit(at)
  return out
}

/** 500 rows at a time. */
async function* sqlParts(objects: Reader, orgId: string, tables: readonly TableRow[]): AsyncGenerator<string> {
  yield SQL_START
  for (const table of tables) {
    yield '\n'
    for (let from = 0; from < table.rows; from += MARK_EVERY) yield sqlInserts(table.name, table.columns, await storedRows(objects, orgId, table, from, MARK_EVERY))
  }
}

export async function csvFile(objects: Reader, orgId: string, set: SetRow, table: TableRow): Promise<ReadableStream<Uint8Array> | Uint8Array<ArrayBuffer>> {
  if (table.objectId) return objects.read(orgId, table.objectId)
  return csvOf(table.columns, madeRows(set).tables[table.position]!.rows)
}

export function sqlFile(objects: Reader, orgId: string, set: SetRow, tables: readonly TableRow[]): ReadableStream<Uint8Array> | Uint8Array<ArrayBuffer> {
  const order = parentsFirst(set, tables.length)
  if (tables.every((t) => t.objectId)) return streamOf(sqlParts(objects, orgId, order.map((at) => tables[at]!)))
  const made = madeRows(set).tables
  return new TextEncoder().encode(sqlOf(order.map((at) => made[at]!)))
}

/** `Policies, 3 cases` as part of a file's name: letters, digits and dashes of any language. */
const forFile = (name: string): string => name.normalize('NFC').replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60)
/** Real data says so in the file's name too. */
export const fileNameOf = (set: Pick<SetRow, 'way'>, names: readonly string[], ending: 'csv' | 'sql'): string => `${[set.way === 'real' ? 'REAL-DATA' : '', ...names.map(forFile)].filter(Boolean).join('-') || 'test-data'}.${ending}`
