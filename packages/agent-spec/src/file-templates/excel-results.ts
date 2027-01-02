/**
 * The results of the formulas in a workbook that was filled. Excel works them out again when it opens the file, but whoever looks without it reads what
 * stands there: the preview of a mail program or a phone, Excel's own protected view of a file from outside, a program that takes the numbers. A formula
 * with anything that is not known here gets no result, and neither does one that needs it: nothing is better than a number that Excel would not show.
 */
import { type Held, IsError, type Node, NotKnown, notKnown, readFormula } from './excel-formula.ts'
import { FUNCTIONS, isRange, numberIn, OF_DAYS, pairOf, type Range, single, SUBTOTALS, truth, type Value } from './excel-functions.ts'

export type { Held } from './excel-formula.ts'
export interface CellToWork {
  row: number
  column: number
  /** What it holds, or its formula, without the `=`. */
  held?: Held
  formula?: string
}
export interface SheetToWork {
  name: string
  cells: readonly CellToWork[]
  /** Rows that nobody sees: a total of a table can leave them out. */
  hidden?: ReadonlySet<number>
}
export interface TableToWork {
  name: string
  sheet: string
  from: readonly [row: number, column: number]
  to: readonly [row: number, column: number]
  hasHead: boolean
  hasTotals: boolean
  columns: readonly string[]
}
export interface Around {
  tables?: readonly TableToWork[]
  /** Names that somebody has given to cells or to a value. `sheet`: where one holds, or null for everywhere. */
  names?: ReadonlyArray<{ name: string; sheet: string | null; formula: string }>
  /** Its days are counted from 1904. */
  isFrom1904?: boolean
}
/** The result of each formula that could be worked out, by its place in the list of its sheet. */
export type Results = ReadonlyArray<ReadonlyMap<CellToWork, number | string | boolean>>

/** A sheet of a sum in each of its rows over all rows before reads this many cells with 6,000 rows. */
const MOST_READ = 20_000_000
/** Formulas that need each other. More are worked out one after the other, from above and from below. */
const MOST_DEEP = 200
const COLUMNS = 16_384
/** A formula with a total of its own, which another total over it leaves out. */
const A_TOTAL = /\b(?:SUBTOTAL|AGGREGATE)\(/i
/** Names mean the same everywhere only when their cells stand in a sheet that they say, with a `$` before each part. */
const SURE_NAME = /^\s*(?:(?:'(?:[^']|'')+'|[\p{L}_\\][\p{L}\p{N}_.\\]*)!(?:\$[A-Z]{1,3}\$\d+(?::\$[A-Z]{1,3}\$\d+)?|\$[A-Z]{1,3}:\$[A-Z]{1,3}|\$\d+:\$\d+)|-?\d+(?:\.\d+)?%?|"(?:[^"]|"")*"|TRUE|FALSE)\s*$/iu

/** The cell in which a formula stands. */
type Here = { sheet: number; row: number; column: number }

export function resultsOf(sheets: readonly SheetToWork[], { tables = [], names = [], isFrom1904 = false }: Around = {}): Results {
  const byName = new Map(sheets.map(({ name }, index) => [name.toLowerCase(), index]))
  const places = sheets.map(({ cells }) => new Map(cells.map((cell) => [cell.row * COLUMNS + cell.column, cell])))
  const ends = sheets.map(({ cells }) => cells.reduce<readonly [row: number, column: number]>(([row, column], cell) => [Math.max(row, cell.row), Math.max(column, cell.column)], [0, 0]))
  const tablesByName = new Map(tables.map((table) => [table.name.toLowerCase(), table]))
  const done = new Map<CellToWork, Held | NotKnown>()
  const known = new Map<string, Node | null>()
  let left = MOST_READ
  let deep = 0

  const nodeOf = (text: string): Node => {
    if (!known.has(text)) known.set(text, readOrNull(text))
    return known.get(text) ?? notKnown()
  }
  const sheetAt = (name: string | null, here: Here): number => (name === null ? here.sheet : (byName.get(name.toLowerCase()) ?? notKnown()))
  const heldAt = (sheet: number, row: number, column: number, isForTotal: boolean): Held => {
    if (left-- <= 0) return notKnown()
    const cell = places[sheet]!.get(row * COLUMNS + column)
    if (!cell) return null
    if (cell.formula === undefined) return cell.held ?? null
    return isForTotal && A_TOTAL.test(cell.formula) ? null : work(sheet, cell)
  }
  const rangeOf = (on: number, [top, first]: readonly [number, number], [bottom, last]: readonly [number, number], isForTotal: boolean): Range => {
    const isWhole = bottom === Number.POSITIVE_INFINITY || last === Number.POSITIVE_INFINITY
    const [height, width] = [Math.max(0, (bottom === Number.POSITIVE_INFINITY ? ends[on]![0] : bottom) - top + 1), Math.max(0, (last === Number.POSITIVE_INFINITY ? ends[on]![1] : last) - first + 1)]
    // a total leaves out rows that a filter hides, and some totals all hidden ones
    if (isForTotal) for (const row of sheets[on]!.hidden ?? []) if (row >= top && row < top + height) return notKnown()
    const at = (row: number, column: number) => heldAt(on, top + row, first + column, isForTotal)
    return { width, height, at, isWhole, top, first, *cells() { for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) yield at(row, column) } }
  }
  const inTable = ({ table: name, items, first, last }: Extract<Node, { is: 'table' }>, here: Here, isForTotal: boolean): Range => {
    const table = tablesByName.get(name.toLowerCase()) ?? notKnown()
    const on = sheetAt(table.sheet, here)
    const column = (text: string | null, other: number): number => {
      const index = text === null ? other : table.columns.findIndex((one) => one.toLowerCase() === text.toLowerCase())
      return index < 0 ? notKnown() : table.from[1] + index
    }
    const [from, to] = [column(first, 0), column(last, table.columns.length - 1)]
    const body: readonly [number, number] = [table.from[0] + Number(table.hasHead), table.to[0] - Number(table.hasTotals)]
    const rows = (items.length === 0 ? ['#data'] : items).map((item): readonly [number, number] => {
      switch (item) {
        case '#all': return [table.from[0], table.to[0]]
        case '#headers': return table.hasHead ? [table.from[0], table.from[0]] : notKnown()
        case '#totals': return table.hasTotals ? [table.to[0], table.to[0]] : notKnown()
        case '#this row': return here.sheet === on && here.row >= body[0] && here.row <= body[1] ? [here.row, here.row] : notKnown()
        default: return body
      }
    })
    return rangeOf(on, [Math.min(...rows.map(([top]) => top)), Math.min(from, to)], [Math.max(...rows.map(([, bottom]) => bottom)), Math.max(from, to)], isForTotal)
  }
  const called = ({ sheet, name }: Extract<Node, { is: 'name' }>, here: Here, isForTotal: boolean): Value => {
    const [on, lower] = [sheets[sheetAt(sheet, here)]!.name.toLowerCase(), name.toLowerCase()]
    const same = names.filter((one) => one.name.toLowerCase() === lower)
    const found = same.find((one) => one.sheet?.toLowerCase() === on) ?? (sheet === null ? same.find((one) => one.sheet === null) : undefined)
    if (!found) return sheet === null ? inTable({ is: 'table', table: name, items: [], first: null, last: null }, here, isForTotal) : notKnown()
    return SURE_NAME.test(found.formula) ? evaluate(here, nodeOf(found.formula), isForTotal) : notKnown()
  }

  /** `isForTotal`: without the totals in between. */
  const evaluate = (here: Here, node: Node, isForTotal = false): Value => {
    const one = (of: Node): Held => single(evaluate(here, of))
    switch (node.is) {
      case 'value': return node.value
      case 'error': throw new IsError(node.isMissing)
      case 'minus': return -numberIn(one(node.of))
      case 'percent': return numberIn(one(node.of)) / 100
      case 'range': return rangeOf(sheetAt(node.sheet, here), node.from, node.to, isForTotal)
      case 'table': return inTable(node, here, isForTotal)
      case 'name': return called(node, here, isForTotal)
      case 'pair': return pairOf(node.sign, one(node.left), one(node.right))
      case 'call': return call(here, node)
    }
  }
  const call = (here: Here, { name, with: given }: Extract<Node, { is: 'call' }>): Value => {
    const at = (index: number): Node => given[index] ?? notKnown()
    const one = (index: number): Held => single(evaluate(here, at(index)))
    switch (name) {
      // these look only at what they need
      case 'IF':
        if (given.length < 2 || given.length > 3) return notKnown()
        if (truth(one(0))) return one(1) ?? 0
        return given[2] ? (one(2) ?? 0) : false
      case 'IFS':
        if (given.length === 0 || given.length % 2 !== 0) return notKnown()
        for (let index = 0; index < given.length; index += 2) if (truth(one(index))) return one(index + 1) ?? 0
        throw new IsError(true)
      case 'CHOOSE': {
        const index = Math.trunc(numberIn(one(0)))
        return index >= 1 && index < given.length ? (one(index) ?? 0) : notKnown()
      }
      case 'IFERROR': case 'IFNA':
        if (given.length !== 2) return notKnown()
        try {
          return one(0) ?? 0
        } catch (error) {
          if (!(error instanceof IsError) || (name === 'IFNA' && !error.isMissing)) throw error
          return one(1) ?? 0
        }
      case 'AND': case 'OR': {
        if (given.length === 0) return notKnown()
        const all = given.map((_, index) => truth(one(index)))
        return name === 'AND' ? all.every(Boolean) : all.some(Boolean)
      }
      case 'ROW': case 'COLUMN': {
        if (given.length === 0) return name === 'ROW' ? here.row : here.column
        const range = given.length === 1 ? evaluate(here, given[0]!) : null
        return isRange(range) && range.width === 1 && range.height === 1 ? (name === 'ROW' ? range.top : range.first) : notKnown()
      }
      case 'SUBTOTAL': {
        const kind = one(0)
        const total = typeof kind === 'number' ? SUBTOTALS[kind > 100 ? kind - 100 : kind] : undefined
        const ranges = given.slice(1).map((of) => evaluate(here, of, true))
        return total !== undefined && ranges.length > 0 && ranges.every(isRange) ? FUNCTIONS[total]![2](ranges) : notKnown()
      }
    }
    const [least, most, work] = Object.hasOwn(FUNCTIONS, name) ? FUNCTIONS[name]! : notKnown()
    if (given.length < least || given.length > most || (isFrom1904 && OF_DAYS.has(name))) return notKnown()
    const values = given.map((of) => evaluate(here, of))
    // to compare a cell with a rule takes longer than to read it
    if (/IFS?$/.test(name)) for (const value of values) if (isRange(value)) left -= 2 * value.width * value.height
    return work(values)
  }
  /** Throws `NotKnown`. A cell that needs itself needs more and more, and so it is not known either. */
  function work(sheet: number, cell: CellToWork): Held {
    const before = done.get(cell)
    if (before instanceof NotKnown) throw before
    if (before !== undefined) return before
    if (deep >= MOST_DEEP) throw new TooDeep()
    deep++
    try {
      const value = single(evaluate({ sheet, row: cell.row, column: cell.column }, nodeOf(cell.formula!)))
      const result = value === null ? 0 : typeof value === 'number' ? numberIn(value) : value
      done.set(cell, result)
      return result
    } catch (error) {
      if (error instanceof TooDeep || !(error instanceof NotKnown)) throw error
      done.set(cell, error)
      throw error
    } finally {
      deep--
    }
  }
  const all = sheets.flatMap(({ cells }, sheet) => cells.filter(({ formula }) => formula !== undefined).map((cell) => [sheet, cell] as const))
  for (const some of [all, all.toReversed()]) for (const [sheet, cell] of some) {
    try {
      work(sheet, cell)
    } catch (error) {
      if (!(error instanceof NotKnown || error instanceof TooDeep)) throw error
    }
  }
  return sheets.map(({ cells }) => new Map(cells.flatMap((cell) => {
    const result = done.get(cell)
    return result === undefined || result === null || result instanceof NotKnown ? [] : [[cell, result] as const]
  })))
}
class TooDeep extends Error {}

function readOrNull(text: string): Node | null {
  try {
    return readFormula(text)
  } catch (error) {
    if (error instanceof NotKnown) return null
    throw error
  }
}
