/**
 * A number that its source does not keep in full. A shop keeps 4711 for 47.11 euros, controlling keeps 12 for 12,000, and a system in Tokyo keeps 350 for 3,500,000 yen. The digits are right, so nothing
 * looks wrong, and whoever reads them is wrong by the hundred or by the thousand. Once the map says in what they are kept, every question, every number and every limit has them in full, and
 * only what is written for the source itself knows of it.
 */
import type { Expr } from '../expr/tree.ts'
import type { ObjectField } from '../schema/objects.ts'
import type { KeptIn } from '../schema/values.ts'

/** So many places the point moves to the right, and for cents to the left. Of `minor_units` the currency says it. */
const MOVES: Readonly<Record<Exclude<KeptIn, 'minor_units'>, number>> = {
  millionths: -6, ten_thousandths: -4, thousandths: -3, hundredths: -2, hundreds: 2, thousands: 3, ten_thousands: 4, hundred_thousands: 5, millions: 6, ten_millions: 7, hundred_millions: 8, billions: 9,
}
/** By how many places the point moves. Of the smallest coin: that of most currencies. */
export const movesOf = (kept: KeptIn): number => (kept === 'minor_units' ? -2 : MOVES[kept])
/** ISO 4217: the currencies whose smallest coin is none of a hundred. */
export const COINS: Readonly<Record<0 | 3 | 4, readonly string[]>> = {
  0: ['BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF', 'UGX', 'UYI', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'],
  3: ['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND'],
  4: ['CLF', 'UYW'],
}
/** How many places the smallest coin of a currency has: 2 for the euro, 0 for the yen. */
export const placesOfCoin = (currency: string): number => Number(Object.entries(COINS).find(([, codes]) => codes.includes(currency.trim().toUpperCase()))?.[0] ?? 2)

export type Kept =
  /** Never 0. */
  | { moves: number }
  /** The field beside it that names the currency of each row, and with it how many places the point moves. */
  | { byCurrencyIn: string }
/** Null: it is there in full. */
export function keptOf(field: ObjectField): Kept | null {
  if (field.type !== 'string' || field.kept_in === undefined) return null
  if (field.kept_in !== 'minor_units') return { moves: MOVES[field.kept_in] }
  if (field.currency === undefined) return field.currency_field === undefined ? null : { byCurrencyIn: field.currency_field }
  const places = placesOfCoin(field.currency)
  return places === 0 ? null : { moves: -places }
}

/** `moved('47.115', 2)` is `4711.5`. Digits only, so that nothing is rounded. Null: these are none. */
export function moved(digits: string, places: number): string | null {
  const parts = /^(-?)(\d+)(?:\.(\d+))?$/.exec(digits)
  if (!parts) return null
  const [, sign = '', whole = '', behind = ''] = parts
  const all = places >= 0 ? whole + behind.padEnd(places, '0') : whole.padStart(1 - places, '0') + behind
  const point = all.length - (places >= 0 ? Math.max(behind.length, places) - places : behind.length - places)
  const [front, back] = [all.slice(0, point).replace(/^0+(?=\d)/, ''), all.slice(point).replace(/0+$/, '')]
  const made = back === '' ? front : `${front}.${back}`
  return /^0*$/.test(made) ? '0' : `${sign}${made}`
}
/** What a number of the source is multiplied by: `0.01` for cents. */
export const factorOf = (moves: number): string => moved('1', moves)!

// what somebody makes of it who does not know that it is there in full

/** A hundredth of it in a formula: `net / 100`. */
const MADE: ReadonlySet<string> = new Set(['sum', 'average', 'min', 'max', 'number', 'decimal'])
/** The one field that stands there, alone or added up, and nothing that would make a share or a price of it. */
function bare(expr: Expr): readonly string[] | null {
  if (expr.kind === 'reference') return expr.reference.root === 'row' ? expr.reference.path : null
  return expr.kind === 'call' && MADE.has(expr.name) && expr.args[0] !== undefined ? bare(expr.args[0]) : null
}
const valueOf = (expr: Expr): number | null => (expr.kind === 'literal' && (expr.type === 'whole' || expr.type === 'decimal') ? Number(expr.value) : null)

export interface MadeTwice { title: string; currency: string | null; by: string; from: number; to: number }
/**
 * `sum(net) / 100`, and `net` comes in full already: whoever writes so means the cents, and would read a hundredth of the turnover. With thousands it is `sum(net) * 1000`. A hundredth that is really
 * meant is written `* 0.01`, and a share of it `* 19 / 100`.
 */
export function madeTwice(expr: Expr, at: (path: readonly string[]) => { field: ObjectField; name: string } | null): MadeTwice[] {
  const found: MadeTwice[] = []
  const walk = (one: Expr): void => {
    switch (one.kind) {
      case 'not':
      case 'minus': walk(one.of); return
      case 'call': one.args.forEach(walk); return
      case 'compare':
      case 'logic':
      case 'math': break
      default: return
    }
    if (one.kind === 'math' && (one.op === '/' || one.op === '*')) {
      for (const [of, by] of one.op === '/' ? [[one.left, one.right] as const] : [[one.left, one.right] as const, [one.right, one.left] as const]) {
        const path = bare(of)
        const where = path === null ? null : at(path)
        const kept = where === null ? null : keptOf(where.field)
        if (where === null || kept === null) continue
        const moves = 'moves' in kept ? kept.moves : -2
        if (valueOf(by) === Number(factorOf(Math.abs(moves))) && (one.op === '/') === moves < 0) found.push({ title: where.field.title ?? where.name, currency: 'currency' in where.field ? where.field.currency ?? null : null, by: `${one.op} ${valueOf(by)}`, from: one.from, to: one.to })
      }
    }
    walk(one.left)
    walk(one.right)
  }
  walk(expr)
  return found
}
export const sayMadeTwice = ({ title, currency, by }: MadeTwice): string => `"${title}" comes in full${currency === null ? '' : `, in ${currency}`}: the map knows in what its source keeps it. Take "${by}" out.`
