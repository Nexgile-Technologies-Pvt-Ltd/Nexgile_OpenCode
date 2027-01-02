/** The functions of Excel whose results are known here. Where Excel in another language, or of another year, would show something else, there is none. */
import { type Held, IsError, NotKnown, notKnown } from './excel-formula.ts'

/** Cells side by side. `isWhole`: whole columns or rows, of which only those with something in them are looked at. */
export interface Range {
  cells(): Iterable<Held>
  width: number
  height: number
  at(row: number, column: number): Held
  isWhole: boolean
  /** Where it begins in its sheet. */
  top: number
  first: number
}
export type Value = Held | Range
export const isRange = (value: Value | undefined): value is Range => typeof value === 'object' && value !== null

export const single = (value: Value): Held => (!isRange(value) ? value : value.width === 1 && value.height === 1 ? value.at(0, 0) : notKnown())
export function numberIn(value: Held): number {
  if (value === null) return 0
  return typeof value === 'string' ? notKnown() : finite(Number(value))
}
/** A number that is larger than Excel knows is an error there. */
export const finite = (value: number): number => (Number.isFinite(value) ? value : notKnown())
const byZero = (): never => { throw new IsError() }
const notFound = (): never => { throw new IsError(true) }
export const textIn = (value: Held): string => (value === null ? '' : typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : typeof value === 'number' ? sayNumber(value) : value)
/** Excel shows no more than 15 digits, and very large and very small ones in another way. */
function sayNumber(value: number): string {
  const text = String(Number(value.toPrecision(15)))
  return /e/.test(text) || text.replace(/[-.]/g, '').length > 11 ? notKnown() : text
}
export const truth = (value: Held): boolean => (typeof value === 'string' ? notKnown() : Boolean(value))
const wholeIn = (value: Held): number => Math.trunc(numberIn(value))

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
/** 4.1 * 100 is a little less than 410 in the machine, and programs do not agree what its whole part is. */
function wholePart(value: number): number {
  const near = Math.round(value)
  return near !== value && Math.abs(near - value) < 1e-9 * Math.max(1, Math.abs(value)) ? notKnown() : Math.floor(value)
}

export function pairOf(sign: string, left: Held, right: Held): Held {
  switch (sign) {
    case '&': return textIn(left) + textIn(right)
    case '+': return added(numberIn(left), numberIn(right))
    case '-': return added(numberIn(left), -numberIn(right))
    case '*': return numberIn(left) * numberIn(right)
    case '/': return divided(numberIn(left), numberIn(right))
    case '^': return numberIn(left) === 0 && numberIn(right) === 0 ? notKnown() : finite(numberIn(left) ** numberIn(right))
    default: return compare(sign, left, right)
  }
}
const divided = (left: number, right: number): number => (right === 0 ? byZero() : finite(left / right))
/** Two texts are equal whatever their letters are in size. Which of two texts comes first depends on the language of Excel. */
function compare(sign: string, left: Held, right: Held): boolean {
  const empty = (value: Held, other: Held): Held => value ?? (typeof other === 'string' ? '' : typeof other === 'boolean' ? false : 0)
  const [a, b] = [empty(left, right), empty(right, left)]
  if (typeof a !== typeof b || typeof a === 'string') {
    const isSame = typeof a === typeof b && String(a).toLowerCase() === String(b).toLowerCase()
    return sign === '=' ? isSame : sign === '<>' ? !isSame : notKnown()
  }
  return ordered(sign, Number(a), Number(b))
}
const ordered = (sign: string, x: number, y: number): boolean => (sign === '=' ? x === y : sign === '<>' ? x !== y : sign === '<' ? x < y : sign === '>' ? x > y : sign === '<=' ? x <= y : x >= y)

// --- Numbers ------------------------------------------------------------------------------------------------------------------------------------

/** The numbers in what a function was given: in a range, whatever is no number does not count. */
function* numbersIn(given: readonly Value[]): Generator<number> {
  for (const value of given) {
    if (!isRange(value)) yield numberIn(value)
    else for (const held of value.cells()) if (typeof held === 'number') yield held
  }
}
const sameSize = (first: Range, second: Range): boolean => first.width === second.width && first.height === second.height
function productsOf(given: readonly Value[]): number {
  const ranges = given.map((value) => (isRange(value) ? value : notKnown()))
  const [first] = ranges
  if (!first || ranges.some((one) => !sameSize(one, first))) return notKnown()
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
const most = (numbers: Iterable<number>, isMore: (one: number, other: number) => boolean): number => {
  let found: number | null = null
  for (const one of numbers) if (found === null || isMore(one, found)) found = one
  return found ?? 0
}
const nth = ([values = null, number = null]: readonly Value[], order: (a: number, b: number) => number): number => {
  const all = [...numbersIn([isRange(values) ? values : notKnown()])].sort(order)
  return all[wholeIn(single(number)) - 1] ?? notKnown()
}
function middle(all: number[]): number {
  if (all.length === 0) return notKnown()
  all.sort((a, b) => a - b)
  const half = all.length >> 1
  return all.length % 2 === 1 ? all[half]! : (all[half - 1]! + all[half]!) / 2
}

// --- Cells that hold for a rule ------------------------------------------------------------------------------------------------------------------

/** A text that Excel may take for a number, a day or an amount, as the language of the person says. */
const LIKE_A_NUMBER = /^[\s\d.,:/%€$£¥()+-]*\d[\s\d.,:/%€$£¥()+-]*(?:e[+-]?\d+)?$|^(?:true|false|wahr|falsch|vrai|faux)$|^(?:jan|feb|m[aä]r|a[pv]r|ma[iy]|jun|jul|aug|sep|o[ck]t|nov|de[cz])\p{L}*\.?\s*\d|^\d+\.?\s*(?:jan|feb|m[aä]r|a[pv]r|ma[iy]|jun|jul|aug|sep|o[ck]t|nov|de[cz])/iu
const PLAIN_NUMBER = /^-?\d+(?:\.\d+)?$/
type Rule = (held: Held) => boolean
function ruleOf(said: Held): Rule {
  if (said === null || typeof said === 'boolean') return notKnown()
  const [, sign = '', rest = ''] = typeof said === 'number' ? ['', '', ''] : /^(<>|<=|>=|=|<|>)?([\s\S]*)$/.exec(said)!
  const isText = (held: Held): held is string => typeof held === 'string' && (LIKE_A_NUMBER.test(held) ? notKnown() : true)
  if (typeof said === 'number' || PLAIN_NUMBER.test(rest)) {
    const number = typeof said === 'number' ? said : Number(rest)
    if (sign === '<>') return (held) => (isText(held) ? true : held !== number)
    return (held) => (isText(held) ? false : typeof held === 'number' && ordered(sign || '=', held, number))
  }
  if (rest === '') return sign === '<>' ? (held) => (held === '' ? notKnown() : held !== null) : notKnown()
  if (LIKE_A_NUMBER.test(rest) || rest.length > 255 || !['', '=', '<>'].includes(sign)) return notKnown()
  const isNot = sign === '<>'
  if (!/[*?~]/.test(rest)) {
    const same = rest.toLowerCase()
    return (held) => (typeof held === 'string' && held.length === rest.length && held.toLowerCase() === same) !== isNot
  }
  const pattern = new RegExp(`^${rest.replace(/~([*?~])|([*?])|([.+^${}()|[\]\\/-])/g, (_, plain?: string, wild?: string, other?: string) => (wild === '*' ? '[\\s\\S]*' : wild === '?' ? '[\\s\\S]' : `\\${plain ?? other}`))}$`, 'i')
  return (held) => (typeof held === 'string' && pattern.test(held)) !== isNot
}
/** Where all rules hold: the cells of their ranges, counted from the first one along its row. */
function spotsOf(given: readonly Value[]): number[] {
  const rules = Array.from({ length: given.length / 2 }, (_, index) => {
    const range = given[index * 2]
    return { range: isRange(range) ? range : notKnown(), holds: ruleOf(single(given[index * 2 + 1] ?? null)) }
  })
  const [first] = rules
  // the empty cells behind the last one are not looked at, and they would count
  if (!first || given.length % 2 !== 0 || rules.some(({ range }) => !sameSize(range, first.range)) || (rules.some(({ range }) => range.isWhole) && rules.every(({ holds }) => holds(null)))) return notKnown()
  const { height, width } = first.range
  return sure(() => {
    const spots: number[] = []
    for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) if (rules.every(({ range, holds }) => holds(range.at(row, column)))) spots.push(row * width + column)
    return spots
  })
}
/** A cell with an error is passed over by what looks for something, and counted by what counts. What it does is not told apart here. */
function sure<T>(look: () => T): T {
  try {
    return look()
  } catch (error) {
    throw error instanceof IsError ? new NotKnown() : error
  }
}
/** The numbers of other cells, or of the same ones, at these spots. */
function numbersAt(of: Value | undefined, rules: readonly Value[], isOfOneSize: boolean): number[] {
  const [range, where] = [isRange(of) ? of : notKnown(), isRange(rules[0]) ? rules[0] : notKnown()]
  if (isOfOneSize && !sameSize(range, where)) notKnown()
  return spotsOf(rules).map((spot) => range.at(Math.floor(spot / where.width), spot % where.width)).filter((held) => typeof held === 'number')
}
const average = (numbers: readonly number[]): number => divided(sumOf(numbers), numbers.length)
/** `SUMIF(where, rule, what)`, and without the last one the cells themselves. */
const byOneRule = ([where = null, rule = null, what = where]: readonly Value[]) => numbersAt(what, [where, rule], false)
/** `SUMIFS(what, where, rule, where, rule)` */
const byRules = ([what, ...rules]: readonly Value[]) => numbersAt(what, rules, true)

// --- Looking for a value --------------------------------------------------------------------------------------------------------------------------

/** Where a value stands first in a row or a column. Only an exact one: for a near one the cells have to be in an order that the language says. */
function placeOf(value: Held, cells: Iterable<Held>): number {
  if (value === null || (typeof value === 'string' && /[*?~]/.test(value))) return notKnown()
  let at = 0
  const same = typeof value === 'string' ? value.toLowerCase() : value
  const all = cells[Symbol.iterator]()
  for (;;) {
    const next = sure(() => all.next())
    if (next.done) return notFound()
    if ((typeof next.value === 'string' ? next.value.toLowerCase() : next.value) === same) return at
    at++
  }
}
const isExact = (said: Value | undefined): void => { if (said === undefined || truth(single(said))) notKnown() }
const lineOf = (range: Value | undefined): Range => (isRange(range) && (range.width === 1 || range.height === 1) ? range : notKnown())
function* along(range: Range, isColumn: boolean): Generator<Held> {
  for (let at = 0; at < (isColumn ? range.height : range.width); at++) yield isColumn ? range.at(at, 0) : range.at(0, at)
}
const outside = (): never => { throw new IsError() }
function looked([value = null, table, number = null, near]: readonly Value[], isDown: boolean): Held {
  isExact(near)
  if (!isRange(table)) return notKnown()
  const at = wholeIn(single(number)) - 1
  if (at < 0 || at >= (isDown ? table.width : table.height)) return table.isWhole ? notKnown() : outside()
  const found = placeOf(single(value), along(table, isDown))
  return isDown ? table.at(found, at) : table.at(at, found)
}
function atPlace([range, row = null, column]: readonly Value[]): Held {
  if (!isRange(range)) return notKnown()
  const [first, second] = [wholeIn(single(row)), column === undefined ? null : wholeIn(single(column))]
  const [down, across] = second !== null ? [first, second] : range.height === 1 && range.width > 1 ? [1, first] : [first, 1]
  // 0 is a whole row or column, and without a column a table of several ones is too
  if (down < 1 || across < 1 || (second === null && range.width > 1 && range.height > 1)) return notKnown()
  return down > range.height || across > range.width ? (range.isWhole ? notKnown() : outside()) : range.at(down - 1, across - 1)
}

// --- Texts --------------------------------------------------------------------------------------------------------------------------------------------

/** Excel holds 32,767 signs in a cell. */
const whole = (text: string): string => (text.length > 32_767 ? notKnown() : text)
/** In some languages a letter becomes two when it is large, and Excel leaves it as it is. */
const sized = (text: string, how: (text: string) => string): string => { const made = how(text); return made.length === text.length ? made : notKnown() }
/** Newer versions of Excel count an emoji as one sign, and older ones as two. */
const counting = (value: Value): string => { const text = textIn(single(value)); return /[\ud800-\udfff]/.test(text) ? notKnown() : text }
const signsIn = (value: Value | undefined, usual: number): number => { const count = value === undefined ? usual : wholeIn(single(value)); return count < 0 ? notKnown() : count }
function* textsIn(given: readonly Value[]): Generator<string> {
  for (const value of given) for (const held of isRange(value) ? value.cells() : [value]) yield textIn(held)
}

// --- Days ---------------------------------------------------------------------------------------------------------------------------------------------

const A_DAY = 86_400_000
/** Excel counts the days from 1900, with a 29 February that there never was. The ones before it are left alone. */
const [BEGIN, SURE_FROM] = [Date.UTC(1899, 11, 30), 61]
function dayOf(value: Held): Date {
  const day = typeof value === 'number' ? Math.floor(value) : notKnown()
  return day >= SURE_FROM && day < 2_958_466 ? new Date(BEGIN + day * A_DAY) : notKnown()
}
function numberOfDay(year: number, month: number, day: number): number {
  // a year below 1900 is counted from there, and of the others nothing is said
  if (year < 1901 || year > 9998) return notKnown()
  const number = (Date.UTC(year, month, day) - BEGIN) / A_DAY
  return number >= SURE_FROM && number < 2_958_466 ? number : notKnown()
}
const daysIn = (year: number, month: number): number => new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
function monthsOn(value: Held, months: number, day: (date: Date, last: number) => number): number {
  const date = dayOf(value)
  const at = date.getUTCFullYear() * 12 + date.getUTCMonth() + months
  const [year, month] = [Math.floor(at / 12), ((at % 12) + 12) % 12]
  return numberOfDay(year, month, day(date, daysIn(year, month)))
}
/** They take a day, and read it in the way of a workbook that counts from 1900. */
export const OF_DAYS: ReadonlySet<string> = new Set(['DATE', 'YEAR', 'MONTH', 'DAY', 'WEEKDAY', 'EDATE', 'EOMONTH'])

type Work = (given: readonly Value[]) => Held
const ofOne = (work: (value: Held) => Held): Work => ([value = null]) => work(single(value))
/** Each with how many values it takes: at least, and at most. */
export const FUNCTIONS: Readonly<Record<string, readonly [least: number, most: number, work: Work]>> = {
  SUM: [1, 255, summed],
  PRODUCT: [1, 255, (given) => { let [product, count] = [1, 0]; for (const one of numbersIn(given)) { product *= one; count++ } return count === 0 ? 0 : product }],
  SUMPRODUCT: [1, 255, productsOf],
  AVERAGE: [1, 255, (given) => average([...numbersIn(given)])],
  MEDIAN: [1, 255, (given) => middle([...numbersIn(given)])],
  MIN: [1, 255, (given) => most(numbersIn(given), (one, other) => one < other)],
  MAX: [1, 255, (given) => most(numbersIn(given), (one, other) => one > other)],
  LARGE: [2, 2, (given) => nth(given, (a, b) => b - a)],
  SMALL: [2, 2, (given) => nth(given, (a, b) => a - b)],
  COUNT: [1, 255, (given) => (given.every(isRange) ? sure(() => counted(numbersIn(given))) : notKnown())],
  COUNTA: [1, 255, (given) => sure(() => { let count = 0; for (const value of given) for (const held of isRange(value) ? value.cells() : [value]) if (held !== null) count++; return count })],
  COUNTBLANK: [1, 1, ([range]) => (isRange(range) && !range.isWhole ? sure(() => { let count = 0; for (const held of range.cells()) if (held === null || held === '') count++; return count }) : notKnown())],
  COUNTIF: [2, 2, (given) => spotsOf(given).length],
  COUNTIFS: [2, 254, (given) => spotsOf(given).length],
  SUMIF: [2, 3, (given) => sumOf(byOneRule(given))],
  SUMIFS: [3, 255, (given) => sumOf(byRules(given))],
  AVERAGEIF: [2, 3, (given) => average(byOneRule(given))],
  AVERAGEIFS: [3, 255, (given) => average(byRules(given))],
  MINIFS: [3, 255, (given) => most(byRules(given), (one, other) => one < other)],
  MAXIFS: [3, 255, (given) => most(byRules(given), (one, other) => one > other)],
  VLOOKUP: [4, 4, (given) => looked(given, true)],
  HLOOKUP: [4, 4, (given) => looked(given, false)],
  MATCH: [3, 3, ([value = null, range, near]) => { isExact(near); const line = lineOf(range); return placeOf(single(value), along(line, line.width === 1)) + 1 }],
  INDEX: [2, 3, atPlace],
  ABS: [1, 1, ofOne((value) => Math.abs(numberIn(value)))],
  SIGN: [1, 1, ofOne((value) => Math.sign(numberIn(value)))],
  INT: [1, 1, ofOne((value) => wholePart(numberIn(value)))],
  SQRT: [1, 1, ofOne((value) => finite(Math.sqrt(numberIn(value))))],
  POWER: [2, 2, ([value = null, by = null]) => pairOf('^', single(value), single(by))],
  MOD: [2, 2, ([value = null, by = null]) => { const [left, right] = [numberIn(single(value)), numberIn(single(by))]; return added(left, -right * wholePart(divided(left, right))) }],
  ROUND: [2, 2, ([value = null, digits = null]) => rounded(numberIn(single(value)), numberIn(single(digits)), (one) => Math.floor(one + 0.5))],
  ROUNDUP: [2, 2, ([value = null, digits = null]) => rounded(numberIn(single(value)), numberIn(single(digits)), Math.ceil)],
  ROUNDDOWN: [2, 2, ([value = null, digits = null]) => rounded(numberIn(single(value)), numberIn(single(digits)), Math.floor)],
  NOT: [1, 1, ofOne((value) => !truth(value))],
  ISBLANK: [1, 1, ([value = null]) => (isRange(value) ? sure(() => single(value)) === null : notKnown())],
  ISNUMBER: [1, 1, ([value = null]) => sure(() => typeof single(value) === 'number')],
  ISTEXT: [1, 1, ([value = null]) => sure(() => typeof single(value) === 'string')],
  ROWS: [1, 1, ([range]) => (isRange(range) && !range.isWhole ? range.height : notKnown())],
  COLUMNS: [1, 1, ([range]) => (isRange(range) && !range.isWhole ? range.width : notKnown())],
  LEN: [1, 1, ([value = null]) => counting(value).length],
  TRIM: [1, 1, ofOne((value) => textIn(value).replace(/ +/g, ' ').replace(/^ | $/g, ''))],
  UPPER: [1, 1, ofOne((value) => sized(textIn(value), (text) => text.toUpperCase()))],
  LOWER: [1, 1, ofOne((value) => sized(textIn(value), (text) => text.toLowerCase()))],
  LEFT: [1, 2, ([value = null, count]) => counting(value).slice(0, signsIn(count, 1))],
  RIGHT: [1, 2, ([value = null, count]) => { const [text, signs] = [counting(value), signsIn(count, 1)]; return signs === 0 ? '' : text.slice(-signs) }],
  MID: [3, 3, ([value = null, from = null, count]) => { const begin = wholeIn(single(from)); return begin < 1 ? notKnown() : counting(value).slice(begin - 1, begin - 1 + signsIn(count, 0)) }],
  REPT: [2, 2, ([value = null, count]) => { const [text, times] = [textIn(single(value)), signsIn(count, 0)]; return text.length * times > 32_767 ? notKnown() : text.repeat(times) }],
  SUBSTITUTE: [3, 3, ([value = null, old = null, next = null]) => { const before = textIn(single(old)); return before === '' ? textIn(single(value)) : whole(textIn(single(value)).replaceAll(before, () => textIn(single(next)))) }],
  CONCATENATE: [1, 255, (given) => whole(given.map((value) => textIn(single(value))).join(''))],
  CONCAT: [1, 254, (given) => whole([...textsIn(given)].join(''))],
  TEXTJOIN: [3, 252, ([between = null, isShort = null, ...given]) => { const withoutEmpty = truth(single(isShort)); return whole([...textsIn(given)].filter((text) => !withoutEmpty || text !== '').join(textIn(single(between)))) }],
  DATE: [3, 3, (given) => { const [year, month, day] = given.map((one) => wholeIn(single(one))) as [number, number, number]; return numberOfDay(year, month - 1, day) }],
  YEAR: [1, 1, ofOne((value) => dayOf(value).getUTCFullYear())],
  MONTH: [1, 1, ofOne((value) => dayOf(value).getUTCMonth() + 1)],
  DAY: [1, 1, ofOne((value) => dayOf(value).getUTCDate())],
  WEEKDAY: [1, 2, ([value = null, from = 1]) => { const [day, kind] = [dayOf(single(value)).getUTCDay(), single(from)]; return kind === 1 ? day + 1 : kind === 2 ? ((day + 6) % 7) + 1 : kind === 3 ? (day + 6) % 7 : notKnown() }],
  EDATE: [2, 2, ([value = null, months = null]) => monthsOn(single(value), wholeIn(single(months)), (date, last) => Math.min(date.getUTCDate(), last))],
  EOMONTH: [2, 2, ([value = null, months = null]) => monthsOn(single(value), wholeIn(single(months)), (_, last) => last)],
  DAYS: [2, 2, ([end = null, begin = null]) => { const [to, from] = [single(end), single(begin)]; return typeof to === 'number' && typeof from === 'number' ? Math.floor(to) - Math.floor(from) : notKnown() }],
}

/** What `SUBTOTAL` does with the cells, by its first value. The same with 100 more leaves out rows that somebody has hidden. */
export const SUBTOTALS: Readonly<Record<number, string>> = { 1: 'AVERAGE', 2: 'COUNT', 3: 'COUNTA', 4: 'MAX', 5: 'MIN', 6: 'PRODUCT', 9: 'SUM' }
