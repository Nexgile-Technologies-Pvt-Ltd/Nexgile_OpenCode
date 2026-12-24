/**
 * DBR-2: which columns tell the rows of a configuration table apart, and what is different between two exports of it.
 * Pure. Names of columns are compared without regard to capitals: another tool may write them in another way.
 *
 * Two values are the same when their text is, or when both are the same plain number (`5000`, `5000.00` and `5.000,00`): a
 * workbook shows a number as its cell is formatted, and another tool in the way of its country. The values of the key are compared as text, since `007` is not `7`.
 */
import type { ConfigTableChange } from '@nexgile/platform-client'
import { CONFIG_TABLE_LIMITS } from '@nexgile/platform-client'
import { foldName } from './file.ts'

const L = CONFIG_TABLE_LIMITS

export interface TableContent {
  columns: string[]
  key: string[]
  rows: string[][]
}

export const columnAt = (columns: readonly string[], name: string): number => {
  const folded = foldName(name)
  return columns.findIndex((column) => foldName(column) === folded)
}

const NUMBER = /^(-?)(0|[1-9]\d*)(?:\.(\d+))?$/
const GROUPED = /^(-?[1-9]\d{0,2}(?:([., \u00a0\u202f'’])\d{3})(?:\2\d{3})*)(?:([.,])(\d+))?$/
/** `500,00`: no thousands, which have three digits, and no list of two values. */
const COMMA_ZEROS = /^(-?(?:0|[1-9]\d*)),(?:0{1,2}|0{4,})$/

/** A number that can be read in one way only, without its thousands separators and with a point. `1,5` and `1,500` stay: they can be read in two. */
function withPoint(text: string): string {
  const zeros = COMMA_ZEROS.exec(text)
  if (zeros) return zeros[1]!
  const found = GROUPED.exec(text)
  if (!found) return text
  const [, whole, separator, point, decimals] = found
  const groups = whole!.split(separator!).length - 1
  if (point === separator || (point === undefined && groups === 1 && /[.,]/.test(separator!))) return text
  return whole!.replaceAll(separator!, '') + (decimals ? `.${decimals}` : '')
}

function plainNumber(text: string): string | null {
  const found = NUMBER.exec(withPoint(text))
  if (!found) return null
  const decimals = (found[3] ?? '').replace(/0+$/, '')
  const number = `${found[2]}${decimals ? `.${decimals}` : ''}`
  return number === '0' ? number : `${found[1]}${number}`
}
export function sameValue(a: string, b: string): boolean {
  if (a === b) return true
  const number = plainNumber(a)
  return number !== null && number === plainNumber(b)
}

/** What finds a row again: the sum of the values of its key. */
export const rowKeyOf = (values: readonly string[]): string => new Bun.CryptoHasher('sha256').update(JSON.stringify(values)).digest('hex')

/** The one row that has these values in these columns; null for none or several. */
export function rowOf({ columns, rows }: Pick<TableContent, 'columns' | 'rows'>, wanted: ReadonlyArray<{ column: string; value: string }>): string[] | null {
  const places = wanted.map((w) => ({ at: columnAt(columns, w.column), value: w.value }))
  if (places.length === 0 || places.some((p) => p.at < 0)) return null
  const found = rows.filter((cells) => places.every((p) => cells[p.at] === p.value))
  return found.length === 1 ? found[0]! : null
}

/** The rows (as places in `rows`) that these columns do not tell apart, or that have nothing in one of them; at most ten. */
export function keyProblem(rows: readonly (readonly string[])[], columns: readonly number[]): { problem: 'empty' | 'twice'; rows: number[] } | null {
  const seen = new Map<string, number>()
  const empty: number[] = []
  const twice = new Set<number>()
  rows.forEach((row, index) => {
    const values = columns.map((column) => row[column]!)
    if (values.some((v) => v === '')) empty.push(index)
    const key = JSON.stringify(values)
    const first = seen.get(key)
    if (first === undefined) seen.set(key, index)
    else twice.add(first).add(index)
  })
  if (twice.size > 0) return { problem: 'twice', rows: [...twice].slice(0, 10) }
  return empty.length > 0 ? { problem: 'empty', rows: empty.slice(0, 10) } : null
}

/** `ID`, `LIMIT_CODE`, `settingKey`: what the first of several fitting columns is taken for. */
const KEY_NAME = /(?:^|[_\s-]|\p{Ll}(?=\p{Lu}))(?:id|code|key|no|nr|name|type|schluessel|schlüssel)$/iu

/**
 * The columns that tell the rows apart, a guess that a person can change: the first column, else one that is named like a
 * key, else the first two, three, … columns together. A column further back that happens to have no value twice is no key.
 * Empty when nothing of that does.
 */
export function guessKey(columns: readonly string[], rows: readonly (readonly string[])[], usable: readonly number[]): number[] {
  const tells = (of: readonly number[]) => of.length > 0 && keyProblem(rows, of) === null
  const first = usable.slice(0, 1)
  if (tells(first)) return [...first]
  const named = usable.find((column) => KEY_NAME.test(columns[column]!) && tells([column]))
  if (named !== undefined) return [named]
  for (let n = 2; n <= Math.min(L.keyColumns, usable.length); n++) if (tells(usable.slice(0, n))) return usable.slice(0, n)
  return []
}

export interface TableDifference {
  added: number
  changed: number
  gone: number
  /** The first ones, in the order of the new export; those that are gone after them. */
  changes: ConfigTableChange[]
}

/** What `now` has that is different from `was`. Its key columns are the same; other columns may be new or gone. */
export function differenceOf(was: TableContent, now: TableContent): TableDifference {
  const keyWas = was.key.map((name) => columnAt(was.columns, name))
  const keyNow = was.key.map((name) => columnAt(now.columns, name))
  const others = [
    ...now.columns.flatMap((column, at) => (keyNow.includes(at) ? [] : [{ column, was: columnAt(was.columns, column), now: at }])),
    ...was.columns.flatMap((column, at) => (columnAt(now.columns, column) < 0 ? [{ column, was: at, now: -1 }] : [])),
  ]
  const before = new Map(was.rows.map((row) => [JSON.stringify(keyWas.map((at) => row[at]!)), row]))
  const out: TableDifference = { added: 0, changed: 0, gone: 0, changes: [] }
  let chars = 0
  const add = (change: ConfigTableChange) => {
    chars += JSON.stringify(change).length
    if (out.changes.length < L.changes && chars <= L.changeChars) out.changes.push(change)
  }
  const kept = new Set<string>()
  for (const row of now.rows) {
    const key = keyNow.map((at) => row[at]!)
    const id = JSON.stringify(key)
    const old = before.get(id)
    if (!old) {
      out.added++
      add({ what: 'added', key, cells: [] })
      continue
    }
    kept.add(id)
    const cells = others.flatMap(({ column, was: from, now: to }) => {
      const a = from < 0 ? null : old[from]!
      const b = to < 0 ? null : row[to]!
      return a === null || b === null ? (a === null && b === '') || (b === null && a === '') ? [] : [{ column, was: a, now: b }] : sameValue(a, b) ? [] : [{ column, was: a, now: b }]
    })
    if (cells.length === 0) continue
    out.changed++
    add({ what: 'changed', key, cells })
  }
  for (const [id, row] of before) {
    if (kept.has(id)) continue
    out.gone++
    add({ what: 'gone', key: keyWas.map((at) => row[at]!), cells: [] })
  }
  return out
}
