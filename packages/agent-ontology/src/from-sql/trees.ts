/**
 * A product group lies in a larger one, a department in a department, an account in an account: one table whose rows point to other rows of it. So does an invoice that cancels another one, or a contract
 * that replaces the last one, and nothing lies in anything there. The name of the column says which of the two it is (`parent_no`, `replaced_by`), and where it does not, the rows do: several lie in each
 * one, and those lie in others again. Only three counts leave the database.
 */
import { asNumber, type SqlConnection } from './connection.ts'
import type { AskedEngine, DatabaseReader, LinkQuestion, TableDescription } from './describe.ts'
import { tableKey } from './describe.ts'
import { QUESTION_SQL } from '../questions/sql.ts'
import type { TableLink } from './links.ts'
import { wordsOf } from './names.ts'

/** Of the rows that point to another row: how many there are, to how many different ones they point, and how many of those point to another one again. */
export interface TreeShape { lower: number; uppers: number; deeper: number }

const UPPER = new Set([
  ...'parent parents above upper superior higher super father mother within belongs manager supervisor boss reports lead'.split(' '), ...'eltern vater mutter ober obere oberer oberes uebergeordnet uebergeordnete uebergeordneter übergeordnet übergeordnete übergeordneter ubergeordnet ubergeordnete haupt vorgesetzter vorgesetzte chef leiter leitung'.split(' '),
  ...'padre madre superieur superieure supérieur supérieure parente superiore superior pai mae jefe responsable'.split(' '),
])
/** One before it, after it or in place of it. Also one that stands at the very top: whoever goes up from there has missed all that lies between. */
const BESIDE = new Set([
  ...'cancel cancels cancelled canceled cancellation reversal reverses reversed storno storniert replaces replaced replacement supersedes superseded successor predecessor previous prev next following original orig corrects corrected correction copy copied duplicate merged moved renewed renewal'.split(' '),
  ...'related linked reference ref similar alternative alternate substitute deputy partner spouse invited referred referrer template root top first last source bill billing payer ship shipping'.split(' '),
  ...'vorgaenger vorganger nachfolger ersetzt ersetzung ersatz korrektur korrigiert kopie urspruenglich ursprung vertreter stellvertreter vorlage verweis zahler rechnung vorlaeufer folge'.split(' '),
])
/** Fewer rows than these say nothing about the whole table. */
const FEW = 5

/** The one column that leads from a row to another one of its table, and the one that it is held against. What both sides have alike, such as the client, only comes along. */
const stepOf = ({ from, to, many, when }: Pick<TableLink, 'from' | 'to' | 'many' | 'when'>): readonly [string, string] | null => {
  if (tableKey(from) !== tableKey(to) || many !== 'from' || when) return null
  const own = from.columns.flatMap((name, at) => (name === to.columns[at] ? [] : [[name, to.columns[at]!] as const]))
  return own.length === 1 ? own[0]! : null
}
const saidBy = (column: string): 'upper' | 'beside' | null => { const words = wordsOf(column); return words.some((word) => BESIDE.has(word)) ? 'beside' : words.some((word) => UPPER.has(word) || /^(?:ober|haupt|parent)(?=\p{L}{3})/u.test(word)) ? 'upper' : null }

/** Whether the rows of a table lie in each other along this link. `shape`: null when nobody has counted. */
export function liesInside(link: TableLink, shape: TreeShape | null): boolean {
  const step = stepOf(link)
  const said = step && saidBy(step[0])
  if (step === null || said === 'beside') return false
  if (shape === null || shape.lower < FEW) return said === 'upper'
  const each = shape.lower / shape.uppers
  // one that points to one other each time is a chain of versions, whatever its column is called
  return said === 'upper' ? shape.lower < 4 * FEW || each >= 1.2 : each >= 2 && shape.deeper > 0
}

/** The links of a database, and of those that lead from a row to another one of its table whether they lie in each other. `known`: what was counted before a break. */
export async function withInside(reader: DatabaseReader, tables: readonly TableDescription[], links: readonly TableLink[], known: Record<string, TreeShape | null>, nameOf: (link: Pick<LinkQuestion, 'from' | 'to'>) => string, save: () => Promise<void>): Promise<TableLink[]> {
  const readable = new Map(tables.map((table) => [tableKey(table), table]))
  const all: TableLink[] = []
  for (const link of links) {
    const step = stepOf(link)
    if (step === null || saidBy(step[0]) === 'beside') { all.push(link); continue }
    const [name, table] = [nameOf(link), readable.get(tableKey(link.from))]
    if (!(name in known)) { known[name] = table?.readable && link.from.columns.length === 1 && reader.treeShape ? await reader.treeShape(table, step[0], step[1]) : null; await save() }
    const shape = known[name]!
    all.push(liesInside(link, shape) ? { ...link, inside: shape ?? { lower: 0, uppers: 0, deeper: 0 } } : link)
  }
  return all
}

/** What the readers ask. `part`: some rows of the table with these columns, as the reader takes them for its other questions. */
export async function countTree(connection: SqlConnection, engine: AskedEngine, from: string, to: string, part: (columns: string) => string): Promise<TreeShape> {
  const as = QUESTION_SQL[engine].quoted
  const [row] = await connection.query(`with part as (${part(`f.${as(from)} as v0, f.${as(to)} as v1`)}) select count(*) as ${as('lower')}, count(distinct a.v0) as ${as('uppers')}, sum(case when c.v1 is null then 0 else 1 end) as ${as('deeper')} from part a join part b on b.v1 = a.v0 and b.v1 <> a.v1 left join part c on c.v1 = b.v0 and c.v1 <> b.v1`, [])
  return { lower: asNumber(row!.lower), uppers: asNumber(row!.uppers), deeper: asNumber(row!.deeper ?? 0) }
}
