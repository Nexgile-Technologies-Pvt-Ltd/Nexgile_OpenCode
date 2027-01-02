/**
 * What the two readers of a query have in common: the one over rows (`check.ts`), and the one over numbers that lie in several sources (`numbers.ts`). A formula, a part of a day and a note mean
 * the same in both of them.
 */
import { changedBy, rateOfMath, type RateType, sayWrongRate } from '../expr/rates.ts'
import type { Expr, Spot } from '../expr/tree.ts'
import { looksLikeRate, type TaxOf, type UnitOf, type UnitSide } from '../meanings/index.ts'
import type { AskableTable } from './askable.ts'
import type { DayPart, HowMade } from './check.ts'
export { FUNCTIONS, MEASURES } from './functions.ts'
import type { AskedExpr } from './parse.ts'
import { QueryError, type QueryCode } from './problem.ts'
import { DAY_PARTS, insideOfSpan, type Money, type Rows } from './rows.ts'
import { type Scope, type UsedColumn, wordOf } from './scope.ts'

/** A value that is made of many rows. */
export interface Outside {
  expr: Expr
  money: Money | null
  isWhole: boolean
  isDay: boolean
  unit: string | null
  title: string | null
  /** The number with one meaning that this is. */
  number: { id: string } | null
  digits: number | null
  /** Whether the tax is in it. Null: it is no amount of money. */
  tax: TaxOf | null
  /** In what it is counted, as the map says. Null: nobody has said it, or it is money or how many there are. */
  measure: UnitOf | null
  /** The rate of two currencies, such as the average one of a month. */
  rate?: RateType
}
/** In place of a column: the day by which each number counts for itself. Only in a question about numbers over several sources. */
export const OWN_DAY = '*.day'

const fail = (code: QueryCode, message: string, { from, to }: Spot): never => { throw new QueryError(code, message, from, to) }

export const isZero = (expr: AskedExpr): boolean => expr.kind === 'number' && Number(expr.value) === 0
export const partsOfAnd = (expr: AskedExpr): AskedExpr[] => (expr.kind === 'logic' && expr.op === 'and' ? [...partsOfAnd(expr.left), ...partsOfAnd(expr.right)] : [expr])

/** `3`, `0.5` */
export const plainNumber = ({ value, from, to }: Extract<AskedExpr, { value: string }>): Outside => ({
  expr: { kind: 'literal', type: value.includes('.') ? 'decimal' : 'whole', value, from, to }, money: null, isWhole: !value.includes('.'), isDay: false, unit: null, title: null, number: null, digits: null, tax: null, measure: null,
})
export const inUnits = ({ measure, expr, money }: Outside): UnitSide => ({ unit: measure, expr, isMoney: money !== null })

/** What is written there, wherever it stands in the text. The `from` of a query is its tables, and stays. */
const shapeOf = (expr: AskedExpr): string => JSON.stringify(expr, (key, value: unknown) => ((key === 'from' || key === 'to') && typeof value === 'number' ? undefined : value))
const factorsOf = (expr: AskedExpr): AskedExpr[] => (expr.kind === 'math' && expr.op === '*' ? [...factorsOf(expr.left), ...factorsOf(expr.right)] : [expr])
/** `100 * parcels FILTER (WHERE a) / parcels FILTER (WHERE a)`: 100 in every line, and nobody sees that on a card. */
function isOfItself({ op, left, right }: Extract<AskedExpr, { kind: 'math' }>): boolean {
  const below = right.kind === 'call' && right.name === 'nullif' ? right.args[0]! : right
  return op === '/' && below.kind !== 'number' && factorsOf(left).some((one) => shapeOf(one) === shapeOf(below))
}

/** Two of them with a sign between, and what comes out: a currency, a unit, or a mistake. */
export function workedOut(expr: Extract<AskedExpr, { kind: 'math' }>, left: Outside, right: Outside, scope: Pick<Scope, 'tax' | 'unit' | 'inFull'>): Outside {
  const { op, from, to } = expr
  const [a, b] = [left.money, right.money]
  if (left.isDay || right.isDay) fail('wrong_type', 'With days nothing is worked out here.', expr)
  if (op === '*' && a && b) fail('wrong_type', 'Two amounts of money are never multiplied.', expr)
  if ((op === '+' || op === '-' || op === '/') && a && b && a.currency !== b.currency) fail('wrong_currency', 'These amounts are in different currencies, and nothing is converted.', expr)
  if (isOfItself(expr)) fail('not_allowed', 'The same is divided by itself here, which gives one number whatever the rows say. For a share, only a part of the rows stands before the "/": 100 * count(*) FILTER (WHERE …) / count(*).', expr)
  const isPlain = (one: Outside) => one.expr.kind === 'literal'
  const tax = scope.tax(op, left.tax, right.tax, expr, looksLikeRate(left.tax === null ? left.expr : right.expr))
  const before = op === '/' ? (a && b ? null : a) : (a ?? b)
  const rates = [left.rate ?? null, right.rate ?? null] as const
  const at = rates[0] === null ? 1 : 0
  const changed = before !== null && rates[at] !== null && (op === '*' || op === '/') ? changedBy(op, before, rates[at]) : null
  if (changed !== null && 'isWrong' in changed) fail('wrong_currency', sayWrongRate(changed.isWrong, { amount: [right, left][at]!.title ?? 'this amount', by: [left, right][at]!.title ?? 'this rate', rate: rates[at]!, of: before! }), expr)
  const money = changed !== null && 'to' in changed ? changed.to : before
  const rate = before === null ? rateOfMath(op, ...rates) : null
  // a sum of things with one unit keeps it. 100 * a / b has none that somebody would know
  const measure = scope.unit(op, inUnits(left), inUnits(right), expr, false)
  const unit = money?.currency ?? (op === '+' || op === '-' ? (left.unit === right.unit ? left.unit : isPlain(left) ? right.unit : isPlain(right) ? left.unit : null) : null) ?? measure?.unit ?? null
  return { expr: scope.inFull({ kind: 'math', op, left: left.expr, right: right.expr, from, to }), money, isWhole: op !== '/' && left.isWhole && right.isWhole, isDay: false, unit, title: null, number: null, digits: null, tax, measure, ...(rate !== null && { rate }) }
}

/** `round(x)` and `round(x, 2)`: so many digits. */
export const digitsOf = (args: readonly AskedExpr[], spot: Spot): number =>
  (args.length === 1 ? 0 : args[1]!.kind === 'number' && /^[0-6]$/.test(args[1]!.value) ? Number(args[1]!.value) : fail('wrong_arguments', 'Numbers are rounded to 0 to 6 digits.', spot))

/** The columns that are equal to one text in every row: `currency = 'EUR'`. */
export function textsIn(scope: Scope, where: AskedExpr | null): Map<string, string> {
  return new Map((where === null ? [] : partsOfAnd(where)).flatMap((part) => {
    if (part.kind !== 'compare' || part.op !== '=' || part.left.kind !== 'name' || part.right.kind !== 'text') return []
    const { table, name } = part.left
    const used = scope.used.filter((one) => Object.hasOwn(one.table.fields, name) && (table === null || wordOf(one.called) === wordOf(table)))
    return used.length === 1 ? [[`${used[0]!.as}.${name}`, part.right.value] as const] : []
  }))
}

/** The ways to write the month of a day as a text. */
const PATTERNS: Readonly<Record<string, DayPart>> = { 'yyyy-mm': 'month', '%y-%m': 'month', yyyy: 'year', '%y': 'year', 'yyyy-mm-dd': 'day', '%y-%m-%d': 'day', 'yyyy-"q"q': 'quarter', 'yyyy-q': 'quarter',
  day: 'weekday', fmday: 'weekday', dy: 'weekday', '%a': 'weekday', month: 'month_of_year', fmmonth: 'month_of_year', mon: 'month_of_year', mm: 'month_of_year', '%m': 'month_of_year', '%b': 'month_of_year',
}
/** The answer writes the names itself, in the language of the reader. */
const NAMES_OF: Readonly<Record<string, DayPart>> = { dayname: 'weekday', monthname: 'month_of_year' }
const TO_TEXT = new Set(['to_char', 'date_format', 'format_date', 'strftime', 'format', 'to_varchar'])
const PART_OF: Readonly<Record<string, DayPart>> = { year_of: 'year', quarter_of: 'quarter_of_year', month_of: 'month_of_year', day_of: 'day_of_month', weekday_of: 'weekday' }

/** `date_trunc('month', d)`, `year(d)`, `to_char(d, 'YYYY-MM')`, `date(d)` */
export function dayPartOf(rows: Rows, expr: AskedExpr): { part: DayPart; column: UsedColumn } | null {
  if (expr.kind !== 'call') return null
  const begin = rows.beginOf(expr)
  if (begin) return { part: begin.unit, column: begin.column }
  const { name, args } = expr
  if (name === 'date' && args.length === 1) return { part: 'day', column: rows.dayColumn(args[0]!) }
  if (name === 'week' && args.length === 1) return fail('not_allowed', 'A week without its year means several weeks. Write date_trunc(\'week\', order_day).', expr)
  if (Object.hasOwn(DAY_PARTS, name) && args.length === 1) return { part: PART_OF[DAY_PARTS[name]!]!, column: rows.dayColumn(args[0]!, DAY_PARTS[name]) }
  if (Object.hasOwn(NAMES_OF, name) && args.length === 1) return { part: NAMES_OF[name]!, column: rows.dayColumn(args[0]!, NAMES_OF[name]) }
  if (TO_TEXT.has(name) && args.length === 2) {
    const [of, pattern] = args[0]!.kind === 'text' ? [args[1]!, args[0]!] : [args[0]!, args[1]!]
    const part = pattern.kind === 'text' && Object.hasOwn(PATTERNS, pattern.value.toLowerCase()) ? PATTERNS[pattern.value.toLowerCase()]! : null
    return part === null ? fail('not_allowed', 'Write date_trunc(\'month\', order_day). The answer writes the months itself.', expr) : { part, column: rows.dayColumn(of, part) }
  }
  return null
}

/** `weekday()`, as `date_trunc('month')` without a column: of the day by which each number counts. Null: it is none of them. */
export function partOfOwnDay(expr: AskedExpr): DayPart | null {
  if (expr.kind !== 'call') return null
  const { name, args } = expr
  const pattern = TO_TEXT.has(name) && args.length === 2 ? args.find((one) => one.kind === 'text') : undefined
  const part = Object.hasOwn(DAY_PARTS, name) ? PART_OF[DAY_PARTS[name]!]! : Object.hasOwn(NAMES_OF, name) ? NAMES_OF[name]! : pattern?.kind === 'text' && Object.hasOwn(PATTERNS, pattern.value.toLowerCase()) ? PATTERNS[pattern.value.toLowerCase()]! : null
  if (part === null) return null
  if (args.length === 0) return part
  const inside = args.find((one) => one !== pattern)!
  return insideOfSpan(inside, part) === 'own day' ? part : null
}

/** Of a rule about rows, so that it fits into a note. */
const LONGEST_RULE = 400
/** Without a word about it, somebody takes the sum of their own region for that of the company. Null: they see every row. */
export function onlySomeRows({ title, seen }: Pick<AskableTable, 'title' | 'seen'>): string | null {
  if (!seen?.where) return null
  const those = seen.rule === undefined || seen.rule.length > LONGEST_RULE ? '' : `: those with ${seen.rule}`
  return `The person who asks may see only some rows of "${title}"${those}. This answer is about those rows alone. Say so in a few words, so that nobody takes it for all of "${title}".`
}
