/**
 * The exchange rate that stands in the row of each invoice: `rate: { from: waers, to: EUR }`. The system that wrote the invoice has changed it with exactly this rate, so a turnover of it is the one of
 * the books, and a rate of a table of rates would give another one. Which way round it is nobody sees: SAP writes what one dollar is worth in euros, Business Central how many dollars one
 * euro is worth, and both are called "rate". So the map says it once.
 */
import type { RateSide, RateType } from '../expr/rates.ts'
import type { Expr } from '../expr/tree.ts'
import type { ObjectField } from '../schema/objects.ts'

type Fields = Readonly<Record<string, ObjectField>>
/** A field of its table wins over a currency of the same three letters. */
const sideOf = (one: string, fields: Fields, holderAs: (name: string) => string): RateSide => (Object.hasOwn(fields, one) || !/^[A-Z]{3}$/.test(one) ? { currency: null, holder: holderAs(one) } : { currency: one, holder: null })

/** `fields`: those of its table, because a side is a field of it or a currency. `holderAs`: how such a field is called where the type is needed. Null: this is no rate. */
export function rateOf(field: ObjectField, fields: Fields, holderAs: (name: string) => string = (name) => name): RateType | null {
  if (field.type !== 'string' || field.rate === undefined) return null
  return { from: sideOf(field.rate.from, fields, holderAs), to: sideOf(field.rate.to, fields, holderAs) }
}
/** Which way round it is, as the two formulas that are right: whoever knows one of them takes the other for the same. `shownAs`: how a field is called there. Null: this is no rate. */
export function sayRate(field: string, fields: Fields, shownAs: (name: string) => string = (name) => name): string | null {
  const rate = Object.hasOwn(fields, field) ? rateOf(fields[field]!, fields, shownAs) : null
  if (rate === null) return null
  const [from, to] = [rate.from, rate.to].map(({ currency, holder }) => (holder === null ? currency! : `the currency that ${holder} names`))
  const name = shownAs(field)
  return `an amount in ${from} * ${name} is in ${to}, and an amount in ${to} / ${name} is in ${from}`
}
/** The same where some columns have one value in every row that counts: `waers == "USD"`. */
export const fixedRate = ({ from, to }: RateType, fixed: ReadonlyMap<string, string>): RateType => {
  const one = (side: RateSide): RateSide => (side.holder !== null && fixed.has(side.holder) ? { ...side, currency: fixed.get(side.holder)! } : side)
  return { from: one(from), to: one(to) }
}

export interface ChangedInRow { rate: string; op: '*' | '/'; to: RateSide }
/** The rates of a table that change an amount whose currency stands in this field, the ones into one currency first. */
export function ratesFor(holder: string, fields: Fields): ChangedInRow[] {
  return Object.entries(fields).flatMap(([name, field]): ChangedInRow[] => {
    const rate = rateOf(field, fields)
    if (rate === null) return []
    return rate.from.holder === holder ? [{ rate: name, op: '*', to: rate.to }] : rate.to.holder === holder ? [{ rate: name, op: '/', to: rate.from }] : []
  }).sort((a, b) => Number(a.to.holder !== null) - Number(b.to.holder !== null))
}
/** `net * kurs`, with the currency in which it is then. Null: the table has no rate for this amount that changes it into one currency. */
export function changedInRow(amount: string, fields: Fields): { formula: string; rate: string; currency: string } | null {
  const field = Object.hasOwn(fields, amount) ? fields[amount]! : undefined
  const holder = field?.type === 'string' ? field.currency_field : undefined
  const found = holder === undefined ? undefined : ratesFor(holder, fields).find(({ to }) => to.currency !== null)
  return found === undefined ? null : { formula: `${amount} ${found.op} ${found.rate}`, rate: found.rate, currency: found.to.currency! }
}

/**
 * `rate_in_row(kurs, currency, "EUR")`: the rate that counts for an amount of this row. In a row whose two currencies are the same it is 1, whatever stands there: SAP leaves 0 for an invoice in the
 * currency of the company, and another system leaves both empty. Written out in the tree, so that whoever fetches the rate fetches the two currencies with it.
 */
export const RATE_IN_ROW = 'rate_in_row'
const TAKES_VALUES: ReadonlySet<string> = new Set(['sum', 'average', 'min', 'max', 'percentile'])
/** What a column of the tree is: its rate, and where a field beside it stands. Null: no rate. */
export type RateAt = (path: readonly string[]) => { rate: RateType; beside(holder: string): string[] } | null
/** Over the rows of one table, where a column is its name alone. */
export const ratesOfTable = (fields: Fields): RateAt => ([name, ...more]) => {
  const rate = name !== undefined && more.length === 0 && Object.hasOwn(fields, name) ? rateOf(fields[name]!, fields) : null
  return rate && { rate, beside: (holder) => [holder] }
}
/** The tree with the rate of its row wherever something is worked out of one. Alone, such as in `kurs > 2`, it is what stands there. */
export function withRates(expr: Expr, at: RateAt, isValue = false): Expr {
  const inside = (one: Expr, asValue: boolean): Expr => withRates(one, at, asValue)
  switch (expr.kind) {
    case 'reference': {
      const found = isValue && expr.reference.root === 'row' ? at(expr.reference.path) : null
      if (found === null) return expr
      const { from, to } = expr
      const side = ({ currency, holder }: RateSide): Expr => (holder === null ? { kind: 'literal', type: 'text', value: currency!, from, to } : { kind: 'reference', reference: { root: 'row', path: found.beside(holder) }, from, to })
      return { kind: 'call', name: RATE_IN_ROW, args: [expr, side(found.rate.from), side(found.rate.to)], from, to }
    }
    case 'minus': return { ...expr, of: inside(expr.of, isValue) }
    case 'not': return { ...expr, of: inside(expr.of, false) }
    case 'math': return { ...expr, left: inside(expr.left, true), right: inside(expr.right, true) }
    case 'compare':
    case 'logic': return { ...expr, left: inside(expr.left, false), right: inside(expr.right, false) }
    case 'call': return expr.name === RATE_IN_ROW ? expr : { ...expr, args: expr.args.map((arg, index) => inside(arg, index === 0 && TAKES_VALUES.has(expr.name))) }
    default: return expr
  }
}
