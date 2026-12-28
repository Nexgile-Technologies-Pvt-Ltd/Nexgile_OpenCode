/**
 * The results of the formulas in a workbook that was filled. Excel works them out again when it opens the file, but whoever looks without it reads what
 * stands there: the preview of a mail program or a phone, Excel's own protected view of a file from outside, a program that takes the numbers. A formula
 * with anything that is not known here gets no result, and neither does one that needs it: nothing is better than a number that Excel would not show.
 */
import { numberOf } from './excel-rows.ts'

/** What stands in a cell. Null: nothing. */
export type Held = number | string | boolean | null
export interface CellToWork {
  row: number
  column: number
  /** What it holds, or its formula, without the `=`. */
  held?: Held
  formula?: string
}
/** The result of each formula that could be worked out, by its place in the list of its sheet. */
export type Results = ReadonlyArray<ReadonlyMap<CellToWork, number | string | boolean>>

/** A sheet of a sum in each of its rows over all rows before reads this many cells with 6,000 rows. */
const MOST_READ = 20_000_000
/** Formulas that need each other. More are worked out one after the other, from above and from below. */
const MOST_DEEP = 200
const COLUMNS = 16_384

class NotKnown extends Error {}
const notKnown = (): never => { throw new NotKnown() }
interface Range { cells(): Iterable<Held>; width: number; height: number; at(row: number, column: number): Held }
type Value = Held | Range
const isRange = (value: Value): value is Range => typeof value === 'object' && value !== null

type Node =
  | { is: 'value'; value: Held }
  | { is: 'range'; sheet: string | null; from: [row: number, column: number]; to: [row: number, column: number] }
  | { is: 'call'; name: string; with: Node[] }
  | { is: 'pair'; sign: string; left: Node; right: Node }
  | { is: 'minus' | 'percent'; of: Node }

const TOKEN = /\s*(?:(?<number>\d+(?:\.\d*)?(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)|(?<text>"(?:[^"]|"")*")|(?<cell>(?:(?:'(?<quoted>(?:[^']|'')+)'|(?<plain>[\p{L}_][\p{L}\p{N}_.]*))!)?\$?(?<fromColumn>[A-Z]{1,3})\$?(?<fromRow>\d{1,7})(?::\$?(?<toColumn>[A-Z]{1,3})\$?(?<toRow>\d{1,7}))?(?![\p{L}\p{N}_.(!:]))|(?<name>[A-Z][A-Z0-9.]*)(?=\()|(?<word>TRUE|FALSE)(?![\p{L}\p{N}_.(])|(?<sign><>|<=|>=|[-+*\/^&=<>%(),]))/uiy

const columnOf = (letters: string): number => numberOf(letters.toUpperCase())
function readFormula(text: string): Node {
  const tokens: Array<Record<string, string | undefined>> = []
  TOKEN.lastIndex = 0
  while (TOKEN.lastIndex < text.length) {
    if (/^\s*$/.test(text.slice(TOKEN.lastIndex))) break
    const found = TOKEN.exec(text)
    if (!found) return notKnown()
    tokens.push(found.groups!)
  }
  let at = 0
  const isNext = (...signs: string[]) => signs.includes(tokens[at]?.sign ?? '')
  const take = (sign: string): void => { if (!isNext(sign)) notKnown(); at++ }
  const pairs = (signs: readonly string[], next: () => Node) => (): Node => {
    let left = next()
    while (isNext(...signs)) left = { is: 'pair', sign: tokens[at++]!.sign!, left, right: next() }
    return left
  }
  const one = (): Node => {
    const token = tokens[at++]
    if (!token) return notKnown()
    if (token.number !== undefined) return { is: 'value', value: Number(token.number) }
    if (token.text !== undefined) return { is: 'value', value: token.text.slice(1, -1).replaceAll('""', '"') }
    if (token.word !== undefined) return { is: 'value', value: token.word.toUpperCase() === 'TRUE' }
    if (token.cell !== undefined) {
      const [from, to] = [[Number(token.fromRow), columnOf(token.fromColumn!)], [Number(token.toRow ?? token.fromRow), columnOf(token.toColumn ?? token.fromColumn!)]] as const
      return { is: 'range', sheet: token.quoted?.replaceAll("''", "'") ?? token.plain ?? null, from: [Math.min(from[0], to[0]), Math.min(from[1], to[1])], to: [Math.max(from[0], to[0]), Math.max(from[1], to[1])] }
    }
    if (token.name !== undefined) {
      take('(')
      const given: Node[] = []
      while (!isNext(')')) {
        given.push(isNext(',') ? { is: 'value', value: null } : compared())
        if (!isNext(')')) take(',')
      }
      take(')')
      return { is: 'call', name: token.name.toUpperCase(), with: given }
    }
    if (token.sign !== '(') return notKnown()
    const inside = compared()
    take(')')
    return inside
  }
  const percent = (): Node => {
    let of = one()
    for (; isNext('%'); at++) of = { is: 'percent', of }
    return of
  }
  // -2^2 is 4 in Excel: the sign belongs to the number
  const signed = (): Node => {
    if (isNext('-')) return at++, { is: 'minus', of: signed() }
    return isNext('+') ? (at++, signed()) : percent()
  }
  const compared: () => Node = pairs(['=', '<>', '<', '>', '<=', '>='], pairs(['&'], pairs(['+', '-'], pairs(['*', '/'], pairs(['^'], signed)))))
  const whole = compared()
  return at === tokens.length ? whole : notKnown()
}

const single = (value: Value): Held => (!isRange(value) ? value : value.width === 1 && value.height === 1 ? value.at(0, 0) : notKnown())
function numberIn(value: Held): number {
  if (value === null) return 0
  return typeof value === 'string' ? notKnown() : finite(Number(value))
}
/** An error of Excel, such as `#DIV/0!`, is not written. */
const finite = (value: number): number => (Number.isFinite(value) ? value : notKnown())
const textIn = (value: Held): string => (value === null ? '' : typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : typeof value === 'number' ? sayNumber(value) : value)
/** Excel shows no more than 15 digits, and very large and very small ones in another way. */
function sayNumber(value: number): string {
  const text = String(Number(value.toPrecision(15)))
  return /e/.test(text) || text.replace(/[-.]/g, '').length > 11 ? notKnown() : text
}
const truth = (value: Held): boolean => (typeof value === 'string' ? notKnown() : Boolean(value))

/** As a person rounds: 2.675 with two digits is 2.68, although the number in the machine is a little less. */
function rounded(value: number, digits: number, how: (value: number) => number): number {
  if (!Number.isInteger(digits) || Math.abs(digits) > 15) return notKnown()
  const by = 10 ** Math.abs(digits)
  const moved = Number((digits < 0 ? Math.abs(value) / by : Math.abs(value) * by).toPrecision(15))
  return Math.sign(value) * (digits < 0 ? how(moved) * by : how(moved) / by)
}
/** Excel takes what is left of two almost equal numbers for nothing. */
const added = (left: number, right: number): number => {
  const sum = left + right
  return Math.abs(sum) < Math.abs(left) * 2 ** -49 ? 0 : sum
}

/** The numbers in what a function was given: in a range, whatever is no number does not count. */
function* numbersIn(given: readonly Value[]): Generator<number> {
  for (const value of given) {
    if (!isRange(value)) yield numberIn(value)
    else for (const held of value.cells()) if (typeof held === 'number') yield held
  }
}
function productsOf(given: readonly Value[]): number {
  const ranges = given.map((value) => (isRange(value) ? value : notKnown()))
  const [first] = ranges
  if (!first || ranges.some(({ width, height }) => width !== first.width || height !== first.height)) return notKnown()
  return sumOf((function* () {
    for (let row = 0; row < first.height; row++) for (let column = 0; column < first.width; column++) {
      yield ranges.reduce((product, range) => { const held = range.at(row, column); return product * (typeof held === 'number' ? held : 0) }, 1)
    }
  })())
}
/** With what is lost at each number put back at the end (Neumaier): 5,000 times 0.99 is 4950, and not 4949.99999999938. */
function sumOf(numbers: Iterable<number>): number {
  let [sum, lost] = [0, 0]
  for (const one of numbers) {
    const next = sum + one
    lost += Math.abs(sum) >= Math.abs(one) ? sum - next + one : one - next + sum
    sum = next
  }
  return Number.isFinite(sum) ? sum + lost : sum
}
const summed = (given: readonly Value[]): number => sumOf(numbersIn(given))
const counted = (values: Iterable<unknown>): number => { let count = 0; for (const _ of values) count++; return count }
const FUNCTIONS: Readonly<Record<string, (given: readonly Value[]) => Held>> = {
  SUM: summed,
  PRODUCT: (given) => { let [product, count] = [1, 0]; for (const one of numbersIn(given)) { product *= one; count++ } return count === 0 ? 0 : product },
  SUMPRODUCT: productsOf,
  AVERAGE: (given) => finite(summed(given) / counted(numbersIn(given))),
  MIN: (given) => { let least: number | null = null; for (const one of numbersIn(given)) least = least === null || one < least ? one : least; return least ?? 0 },
  MAX: (given) => { let most: number | null = null; for (const one of numbersIn(given)) most = most === null || one > most ? one : most; return most ?? 0 },
  COUNT: (given) => (given.every(isRange) ? counted(numbersIn(given)) : notKnown()),
  COUNTA: (given) => { let count = 0; for (const value of given) for (const held of isRange(value) ? value.cells() : [value]) if (held !== null) count++; return count },
  ABS: ([value = null]) => Math.abs(numberIn(single(value))),
  ROUND: ([value = null, digits = null]) => rounded(numberIn(single(value)), numberIn(single(digits)), (one) => Math.floor(one + 0.5)),
  ROUNDUP: ([value = null, digits = null]) => rounded(numberIn(single(value)), numberIn(single(digits)), Math.ceil),
  ROUNDDOWN: ([value = null, digits = null]) => rounded(numberIn(single(value)), numberIn(single(digits)), Math.floor),
  NOT: ([value = null]) => !truth(single(value)),
}
/** How many values a function takes: at least, and at most. */
const TAKES: Readonly<Record<string, readonly [number, number]>> = { ABS: [1, 1], NOT: [1, 1], ROUND: [2, 2], ROUNDUP: [2, 2], ROUNDDOWN: [2, 2], IF: [2, 3], AND: [1, 255], OR: [1, 255] }

export function resultsOf(sheets: ReadonlyArray<{ name: string; cells: readonly CellToWork[] }>): Results {
  const byName = new Map(sheets.map(({ name }, index) => [name.toLowerCase(), index]))
  const places = sheets.map(({ cells }) => new Map(cells.map((cell) => [cell.row * COLUMNS + cell.column, cell])))
  const done = new Map<CellToWork, Held | 'not known'>()
  const known = new Map<string, Node | null>()
  let left = MOST_READ
  let deep = 0

  const heldAt = (sheet: number, row: number, column: number): Held => {
    if (left-- <= 0) return notKnown()
    const cell = places[sheet]!.get(row * COLUMNS + column)
    if (!cell) return null
    return cell.formula === undefined ? (cell.held ?? null) : work(sheet, cell)
  }
  const evaluate = (sheet: number, node: Node): Value => {
    switch (node.is) {
      case 'value': return node.value
      case 'minus': return -numberIn(single(evaluate(sheet, node.of)))
      case 'percent': return numberIn(single(evaluate(sheet, node.of))) / 100
      case 'range': {
        const on = node.sheet === null ? sheet : (byName.get(node.sheet.toLowerCase()) ?? notKnown())
        const [[top, first], [bottom, last]] = [node.from, node.to]
        const [height, width] = [bottom - top + 1, last - first + 1]
        const at = (row: number, column: number) => heldAt(on, top + row, first + column)
        return { width, height, at, *cells() { for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) yield at(row, column) } }
      }
      case 'pair': return pairOf(node.sign, single(evaluate(sheet, node.left)), single(evaluate(sheet, node.right)))
      case 'call': {
        const { name, with: given } = node
        const [least, most] = TAKES[name] ?? [1, 255]
        if (given.length < least || given.length > most) return notKnown()
        if (name === 'IF') {
          if (truth(single(evaluate(sheet, given[0]!)))) return single(evaluate(sheet, given[1]!)) ?? 0
          return given[2] ? (single(evaluate(sheet, given[2])) ?? 0) : false
        }
        if (name === 'AND' || name === 'OR') {
          const all = given.map((one) => truth(single(evaluate(sheet, one))))
          return name === 'AND' ? all.every(Boolean) : all.some(Boolean)
        }
        const work = Object.hasOwn(FUNCTIONS, name) ? FUNCTIONS[name]! : notKnown()
        return work(given.map((one) => evaluate(sheet, one)))
      }
    }
  }
  /** Throws `NotKnown`. A cell that needs itself needs more and more, and so it is not known either. */
  function work(sheet: number, cell: CellToWork): Held {
    const before = done.get(cell)
    if (before === 'not known') return notKnown()
    if (before !== undefined) return before
    if (deep >= MOST_DEEP) throw new TooDeep()
    deep++
    try {
      const text = cell.formula!
      if (!known.has(text)) known.set(text, readOrNull(text))
      const node = known.get(text)
      const value = node ? single(evaluate(sheet, node)) : notKnown()
      const result = value === null ? 0 : typeof value === 'number' ? finite(value) : value
      done.set(cell, result)
      return result
    } catch (error) {
      if (error instanceof TooDeep) throw error
      if (!(error instanceof NotKnown)) throw error
      done.set(cell, 'not known')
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
    return result === undefined || result === null || result === 'not known' ? [] : [[cell, result] as const]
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

function pairOf(sign: string, left: Held, right: Held): Held {
  switch (sign) {
    case '&': return textIn(left) + textIn(right)
    case '+': return added(numberIn(left), numberIn(right))
    case '-': return added(numberIn(left), -numberIn(right))
    case '*': return numberIn(left) * numberIn(right)
    case '/': return finite(numberIn(left) / numberIn(right))
    case '^': return finite(numberIn(left) ** numberIn(right))
    default: return compare(sign, left, right)
  }
}
/** Two texts are equal whatever their letters are in size. Which of two texts comes first depends on the language of Excel. */
function compare(sign: string, left: Held, right: Held): boolean {
  const empty = (value: Held, other: Held): Held => value ?? (typeof other === 'string' ? '' : typeof other === 'boolean' ? false : 0)
  const [a, b] = [empty(left, right), empty(right, left)]
  if (typeof a !== typeof b || typeof a === 'string') {
    const isSame = typeof a === typeof b && String(a).toLowerCase() === String(b).toLowerCase()
    return sign === '=' ? isSame : sign === '<>' ? !isSame : notKnown()
  }
  const [x, y] = [Number(a), Number(b)]
  return sign === '=' ? x === y : sign === '<>' ? x !== y : sign === '<' ? x < y : sign === '>' ? x > y : sign === '<=' ? x <= y : x >= y
}
