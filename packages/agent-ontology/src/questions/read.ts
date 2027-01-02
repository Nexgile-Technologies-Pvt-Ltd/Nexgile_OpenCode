/**
 * What comes back of a question, whatever wrote it for its database (`question.ts` for SQL, `pipeline.ts` for documents): every cell is a text with all its digits,
 * and becomes the word that stands in the answer. What stands between the functions of a formula is worked out here with fractions, so that each database gives the
 * same number.
 */
import { exprChangedFrom, FIRST_MONDAY, type CheckedColumn, type CheckedKey, type DayPart } from '@nexgile/agent-spec/asked'
import { parseDay, writeDay, type Expr } from '@nexgile/agent-spec/expr'
import { columnsIn, partsOf, RATE_IN_ROW } from '@nexgile/agent-spec/meanings'
import type { DayRead } from './clock.ts'
import { by, exactOf, minus, plus, times, written, writtenWith, type Exact } from './exact.ts'
import { NotWritten } from './write.ts'

/** So many digits an exact number has where the parts of a question are put together. */
const MOST_DIGITS = 38
const FIRST = parseDay(FIRST_MONDAY)!
const asCounted: DayRead = (day) => day
const pad = (value: number, digits = 2): string => String(value).padStart(digits, '0')

export const lastOf = (path: string): string => path.slice(path.indexOf('.') + 1)
export const nameOf = (key: CheckedKey): string => (key.kind === 'field' ? lastOf(key.field) : key.kind === 'part' ? (key.part === 'day' ? lastOf(key.field) : key.part) : key.kind === 'choice' ? 'choice' : key.kind === 'level' ? lastOf(key.fields[0]!) : 'value')

/** A number goes as a text with all its digits: some drivers would make one with fifteen of them. */
export const isNumber = (key: CheckedKey, { kind }: CheckedColumn): boolean => (key.kind !== 'field' && key.kind !== 'level') || kind !== 'text'

export interface Uses {
  functions: Set<number>
  isDivided: boolean
}
/** `value`: what the database gave for one of the functions. */
export type ReadValue = (value: (at: number) => string | null) => Exact | null
export interface ReadFormula {
  uses: Uses
  read: ReadValue
}
export type FunctionKind = 'sum' | 'min' | 'max' | 'count' | 'count_different'

/** `add` gives the number of a function, the same one for the same function. */
export function readFormula(expr: Expr, add: (kind: FunctionKind, value: Expr | undefined, when: Expr | undefined) => number): ReadFormula {
  const uses: Uses = { functions: new Set(), isDivided: false }
  const work = { '+': plus, '-': minus, '*': times, '/': by }
  const one = (at: number): ReadValue => { uses.functions.add(at); return (value) => { const text = value(at); return text === null ? null : exactOf(text) } }
  const both = (left: ReadValue, right: ReadValue, how: (a: Exact, b: Exact) => Exact | null): ReadValue => (value) => { const [a, b] = [left(value), right(value)]; return a && b && how(a, b) }
  const read = (of: Expr): ReadValue => {
    switch (of.kind) {
      case 'literal': { const number = exactOf(String(of.value)); return () => number }
      case 'minus': { const inside = read(of.of); return (value) => { const found = inside(value); return found && { ...found, over: -found.over } } }
      case 'math': {
        if (of.op === '/') uses.isDivided = true
        const made = both(read(of.left), read(of.right), work[of.op])
        const before = exprChangedFrom(of)
        if (before === null) return made
        const from = read(before)
        return (value) => { const found = from(value); return found !== null && found.over > 0n ? made(value) : null }
      }
      case 'call': {
        const { kind, value, when } = functionOf(of)
        if (kind !== 'average') return one(add(kind, value, when))
        uses.isDivided = true
        return both(one(add('sum', value, when)), one(add('count', value, when)), by)
      }
      default: throw new NotWritten('A formula is made of functions and numbers.')
    }
  }
  return { uses, read: read(expr) }
}

/** Whether a comparison of formulas is true. As in the rows, what is empty fits nothing but "not". */
export function holds(expr: Expr, add: (kind: FunctionKind, value: Expr | undefined, when: Expr | undefined) => number): { uses: Uses; read: (value: (at: number) => string | null) => boolean } {
  const uses: Uses = { functions: new Set(), isDivided: false }
  const formula = (of: Expr): ReadValue => {
    const made = readFormula(of, add)
    for (const at of made.uses.functions) uses.functions.add(at)
    return made.read
  }
  const read = (of: Expr): ((value: (at: number) => string | null) => boolean) => {
    switch (of.kind) {
      case 'not': { const inside = read(of.of); return (value) => !inside(value) }
      case 'logic': { const [left, right] = [read(of.left), read(of.right)]; return of.op === 'and' ? (value) => left(value) && right(value) : (value) => left(value) || right(value) }
      case 'compare': {
        const [left, right, op] = [formula(of.left), formula(of.right), of.op]
        return (value) => {
          const [a, b] = [left(value), right(value)]
          if (!a || !b) return op === '!='
          const difference = minus(a, b).over
          return op === '==' ? difference === 0n : op === '!=' ? difference !== 0n : op === '<' ? difference < 0n : op === '<=' ? difference <= 0n : op === '>' ? difference > 0n : difference >= 0n
        }
      }
      default: throw new NotWritten('HAVING needs a comparison.')
    }
  }
  return { uses, read: read(expr) }
}

export function functionOf({ name, args }: Extract<Expr, { kind: 'call' }>): { kind: FunctionKind | 'average'; value: Expr | undefined; when: Expr | undefined } {
  if (name === 'count') return { kind: name, value: undefined, when: args[0] }
  if (name === 'sum' || name === 'average' || name === 'min' || name === 'max' || name === 'count_different') return { kind: name, value: args[0], when: args[1] }
  throw new NotWritten(`"${name}" is no function of a formula.`)
}
/** Two trees that say the same, wherever they stood in the query. */
export const bare = (value: unknown): string => JSON.stringify(value, (key, inside: unknown) => (key === 'from' || key === 'to' ? undefined : inside))

export function wholeIn(cell: string): number {
  const exact = exactOf(cell)
  if (!exact || exact.over % exact.under !== 0n) throw new NotWritten('The database gave no whole number where one was asked for.')
  return Number(exact.over / exact.under)
}

/** The word of a day or of a part of it: `2026-03`, `2026-Q1`, `2026-W05`. */
export function partRead(part: DayPart, number: number, dayRead = asCounted): string {
  switch (part) {
    case 'year': return pad(number, 4)
    case 'quarter': return `${pad(Math.floor(number / 4), 4)}-Q${(number % 4) + 1}`
    case 'month': return `${pad(Math.floor(number / 12), 4)}-${pad((number % 12) + 1)}`
    case 'week': {
      const monday = dayRead(FIRST + number * 7)
      // the year of a week is that of its Thursday
      const year = Number(writeDay(monday + 3).slice(0, 4))
      const first = parseDay(`${pad(year, 4)}-01-04`)!
      return `${pad(year, 4)}-W${pad(Math.floor((monday - (first - ((((first - FIRST) % 7) + 7) % 7))) / 7) + 1)}`
    }
    case 'day': return writeDay(dayRead(FIRST + number))
    default: return String(number)
  }
}

/** `isPart`: a program goes on with it, so nothing is made shorter. */
export function keyRead(key: CheckedKey, column: CheckedColumn, cell: string | null, isPart = false, dayRead = asCounted): string | null {
  if (cell === null) return null
  switch (key.kind) {
    case 'part': return partRead(key.part, wholeIn(cell), dayRead)
    case 'choice': return key.cases[wholeIn(cell)]?.then ?? key.otherwise
    case 'number': return numberRead(column, exactOf(cell), column.kind !== 'whole', isPart, dayRead)
    default: {
      if (column.kind === 'text') return cell === '' && !isPart ? null : cell
      if (column.kind === 'flag') return wholeIn(cell) === 0 ? 'false' : 'true'
      if (column.kind === 'time') { const minutes = wholeIn(cell); const day = Math.floor(minutes / 1440); return `${writeDay(dayRead(FIRST + day))} ${pad(Math.floor((minutes - day * 1440) / 60))}:${pad((minutes - day * 1440) % 60)}` }
      return numberRead(column, exactOf(cell), false, isPart, dayRead)
    }
  }
}

/**
 * An amount times the exchange rate of its row, and cents times any number, have more digits than somebody reads as well. Whoever wrote that over cents divided by 100, which said so. Where the map has the amount in full there is no
 * division any more. `isKept`: whether a column is one that its source does not keep in full.
 */
export const isChangedAmount = (expr: Expr, isKept: (id: string) => boolean): boolean =>
  [...partsOf(expr)].some((part) => part.kind === 'math' && ([part.left, part.right].some((one) => [...partsOf(one)].some((inside) => inside.kind === 'call' && inside.name === RATE_IN_ROW)) || part.op === '*' && [[part.left, part.right], [part.right, part.left]].some(([one, by]) => columnsIn(one!).some(isKept) && columnsIn(by!).length > 0)))

/** Behind the point, of an amount that was divided, or changed with a rate, and that a program adds up with others. Two would be wrong by a cent after some lines, and all of them leave no room for the sum. */
export const DIGITS_OF_PART = 15
/** More digits than somebody reads come from a division alone. `isPart`: a program goes on with it. */
export function numberRead({ digits, kind, unit }: CheckedColumn, value: Exact | null, isDivided: boolean, isPart = false, dayRead = asCounted): string | null {
  if (value === null) return null
  if (kind === 'day') return writeDay(dayRead(FIRST + Number(value.over / value.under)))
  if (digits !== null) return writtenWith(value, digits)
  return isDivided ? writtenWith(value, isPart ? DIGITS_OF_PART : /^[A-Z]{3}$/.test(unit ?? '') ? 2 : 4).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') : written(value, isPart ? MOST_DIGITS : 10)
}
