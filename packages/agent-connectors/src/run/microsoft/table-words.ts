/**
 * Formulas that name a table by its columns, such as `=SUM(Costs[Plan])`, written with cells instead: `=SUM($B$2:$B$9)`. A sheet that is made like
 * another one has no table of its own yet, and with the words of the first one it would go on adding up the first sheet.
 *
 * https://support.microsoft.com/en-us/office/using-structured-references-with-excel-tables-f5ed2452-2337-4f71-bed3-c8ae6d2b276e
 */
import { columnName } from '../cells.ts'

/** Rows and columns from 0, with its heads and its totals. */
export interface TablePlace { name: string; top: number; left: number; bottom: number; right: number; showHeaders: boolean; showTotals: boolean; columns: readonly string[] }

const same = (one: string, other: string): boolean => one.toLowerCase() === other.toLowerCase()
/** From the "[" at `from` to its end. An apostrophe stands before a sign that belongs to a name. */
function endOf(formula: string, from: number): number {
  for (let at = from, depth = 0; at < formula.length; at++) {
    if (formula[at] === "'") at++
    else if (formula[at] === '[') depth++
    else if (formula[at] === ']' && --depth === 0) return at
  }
  return -1
}
const nameIn = (text: string): string => text.trim().replace(/^\[([^]*)\]$/, '$1').replace(/'(.)/g, '$1')

/** What stands between the outer brackets: `Plan`, `@Plan`, `@[Real cost]`, `[#Totals],[Plan]`, `[Plan]:[Real]`. Null: it is nothing that this knows. */
function cellsFor(words: string, table: TablePlace, row: number): string | null {
  let [isThisRow, rest] = [false, words.trim()]
  if (rest.startsWith('@')) [isThisRow, rest] = [true, rest.slice(1)]
  const kinds: string[] = []
  const names: string[] = []
  // one name without brackets of its own can have a comma in it
  for (const part of rest === '' ? [] : /^\[|^#/.test(rest) ? rest.split(/,\s*(?=\[)/) : [rest]) {
    if (/^\[?#/.test(part.trim())) kinds.push(nameIn(part).toLowerCase())
    else names.push(...part.split(/(?<=\]):(?=\[)/).map(nameIn))
  }
  if (kinds.includes('#this row')) isThisRow = true
  const [first, last] = [table.top + (table.showHeaders ? 1 : 0), table.bottom - (table.showTotals ? 1 : 0)]
  const rows: Array<[number, number]> = isThisRow ? [[row, row]] : kinds.length === 0 ? [[first, last]] : kinds.flatMap((kind): Array<[number, number]> => (kind === '#all' ? [[table.top, table.bottom]] : kind === '#data' ? [[first, last]] : kind === '#headers' && table.showHeaders ? [[table.top, table.top]] : kind === '#totals' && table.showTotals ? [[table.bottom, table.bottom]] : []))
  const at = names.map((name) => table.columns.findIndex((column) => same(column, name)))
  if (rows.length === 0 || names.length > 2 || at.includes(-1) || (isThisRow && (row < first || row > last))) return null
  const [top, bottom] = [Math.min(...rows.map(([from]) => from)), Math.max(...rows.map(([, to]) => to))]
  const [left, right] = at.length === 0 ? [table.left, table.right] : [table.left + Math.min(...at), table.left + Math.max(...at)]
  const cell = (row: number, column: number): string => (isThisRow ? `$${columnName(column)}${row + 1}` : `$${columnName(column)}$${row + 1}`)
  return top === bottom && left === right ? cell(top, left) : `${cell(top, left)}:${cell(bottom, right)}`
}

/** `tables`: those of the sheet that is copied. A word for any other table stays, because it means the same from every sheet. */
export function withoutTables(formula: string, { row, column }: { row: number; column: number }, tables: readonly TablePlace[]): string {
  if (tables.length === 0) return formula
  const own = tables.find((one) => row >= one.top && row <= one.bottom && column >= one.left && column <= one.right)
  let made = ''
  for (let at = 0; at < formula.length;) {
    // a text, or the name of a sheet
    const quoted = /^(?:"(?:[^"]|"")*"|'(?:[^']|'')*'!?)/.exec(formula.slice(at))?.[0]
    const name = quoted === undefined ? (/^[\p{L}_\\][\p{L}\p{N}_.\\]*/u.exec(formula.slice(at))?.[0] ?? '') : ''
    if (quoted !== undefined || (name === '' && formula[at] !== '[')) {
      made += quoted ?? formula[at]
      at += quoted?.length ?? 1
      continue
    }
    const after = at + name.length
    const table = name === '' ? own : tables.find((one) => same(one.name, name))
    const end = formula[after] === '[' ? endOf(formula, after) : -1
    // `Costs` alone is the table without its heads
    const isOpen = formula[after] === '[' && end < 0
    const cells = table === undefined || isOpen ? null : end >= 0 ? cellsFor(formula.slice(after + 1, end), table, row) : name !== '' && !/^\s*[(!]/.test(formula.slice(after)) ? cellsFor('', table, row) : null
    const next = end >= 0 ? end + 1 : Math.max(after, at + 1)
    made += cells ?? formula.slice(at, next)
    at = next
  }
  return made
}
