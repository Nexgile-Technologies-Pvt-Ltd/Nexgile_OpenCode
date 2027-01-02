/**
 * Many systems keep an amount as whole cents: `NETTO_CT`, "Net in cents". Whoever adds it up and reads 11,414,244.52 takes it for eleven million euros, and the right amount is 114,142.45 (#2539). The
 * digits are right, so nothing looks wrong. What an answer makes of such a column without dividing it by 100 has the unit `cents`, whatever a model or a number of the map calls it.
 */
import type { Expr } from '../expr/tree.ts'
import type { AcrossNumber } from '../meanings/index.ts'
import { isInCurrency, namesMoney, nameWords } from '../names/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import type { Askable } from './askable.ts'

export const CENTS = 'cents'
/** In the note of such a column. */
export const IN_CENTS = 'is an amount in cents'
const WORDS: ReadonlySet<string> = new Set('cent cents pfennig pfennige rappen centime centimes centimo centimos centavo centavos centesimo centesimi'.split(' '))
/** "per cent" is a share. */
const SHARE = /(?<!\p{L})(?:per|pro|pour|por|par)\s+cent/iu
/** `NETTO_CT` is money, and `VISIT_CT` is a count. */
const SHORT: ReadonlySet<string> = new Set(['ct', 'cts'])
/** In a description the word can say something else: "without the cents". */
const SAID = /(?<!\p{L})(?:in|as|whole|als|en|em)\s+(?:(?:whole|full|euro|us|ganzen?|vollen?)[\s-]+)?(?:cents?|ct|pfennig|rappen|centimes?|c(?:e|é|ê)ntimos?|centavos?|centesimi)(?!\p{L})|(?:minor|smallest)\s+(?:currency\s+)?units?(?:\s+of\s+the\s+currency)?(?!\p{L})|セント|센트|(?:单位|單位)\s*[:：为為是]?\s*分|以分为单位/iu
export function isKeptInCents(name: string, field: ObjectField): boolean {
  if (field.type !== 'integer' && !(field.type === 'string' && field.format === 'decimal')) return false
  // somebody has said in what it is counted, or that it comes in full
  if (('kept_in' in field && field.kept_in !== undefined) || ('currency' in field && field.currency !== undefined) || field.unit !== undefined || field.unit_field !== undefined) return false
  return [name, field.title ?? ''].some((one) => !SHARE.test(one) && nameWords(one).some((word) => WORDS.has(word) || (SHORT.has(word) && namesMoney(one)))) || SAID.test(`${field.title ?? ''} ${field.description ?? ''}`)
}

const MADE: ReadonlySet<string> = new Set(['sum', 'average', 'min', 'max', 'median', 'percentile', 'round', 'number', 'decimal'])
/** What a number in a formula says, also as `decimal('100')`. */
export const numberOf = (expr: Expr): number | null => (expr.kind === 'literal' && expr.type !== 'boolean' && expr.type !== 'text' ? Number(expr.value) : expr.kind === 'call' && expr.args.length > 0 && (expr.name === 'number' || expr.name === 'decimal') && expr.args[0]!.kind === 'literal' ? Number(expr.args[0]!.value) : null)
/** A hundred, and a hundred thousand for whoever wants thousands. */
export const isHundreds = (value: number | null): boolean => value !== null && value >= 100 && value % 100 === 0
export const isHundredth = (value: number | null): boolean => value !== null && value > 0 && value <= 0.01
export type CentsAt = (path: readonly string[]) => number
/** How often cents stand in a formula: 1 in their sum, and 0 in the ratio of two of them, and after a division by 100. */
export function centsIn(expr: Expr, at: CentsAt): number {
  const of = (one: Expr): number => centsIn(one, at)
  switch (expr.kind) {
    case 'reference': return expr.reference.root === 'row' ? at(expr.reference.path) : 0
    case 'minus': return of(expr.of)
    case 'call': return MADE.has(expr.name) && expr.args[0] !== undefined ? of(expr.args[0]) : 0
    case 'math': {
      const [left, right] = [of(expr.left), of(expr.right)]
      if (expr.op === '/') return left > 0 && isHundreds(numberOf(expr.right)) ? left - 1 : left - right
      if (expr.op === '*') return left + right - ((left > 0 && isHundredth(numberOf(expr.right))) || (right > 0 && isHundredth(numberOf(expr.left))) ? 1 : 0)
      return Math.max(left, right)
    }
    default: return 0
  }
}
/** The same of a number of the company that is made of several tables. `isCents`: of a column of one of them. */
export function centsOfNumber({ parts, values }: Pick<AcrossNumber, 'parts' | 'values'>, isCents: (object: string, field: string) => boolean): number {
  const at: CentsAt = ([name, of]) => {
    const part = parts.find((one) => one.name === name)
    if (part) return centsIn(part.calls[Number(of)]!, ([object, field]) => (isCents(object!, field!) ? 1 : 0))
    const value = values.find((one) => one.name === of)
    return value ? centsIn(value.formula, at) : 0
  }
  return centsIn(values.at(-1)!.formula, at)
}
/** For whoever reads the answer, and for the model: a card with several columns shows no unit beside each of them. */
export const aboutCents = (columns: ReadonlyArray<{ title: string; unit: string | null }>): string[] =>
  columns.flatMap(({ title, unit }) => (unit === CENTS ? [`"${title}" ${IN_CENTS}.`] : []))
/** The unit of a formula. `unit`: what the map says, or a number of the company. Another one than money is kept: whoever writes "cents" or "Rappen" has said it. */
export const unitOr = (unit: string | null, expr: Expr, at: CentsAt): string | null =>
  ((unit === null || isInCurrency(unit)) && centsIn(expr, at) === 1 ? CENTS : unit)

/** A number of the company that names a currency and adds up cents: whoever reads it reads a hundred times too much. */
export interface CalledMoney { unit: string; table: string; field: string }
export function calledMoney(id: string, { numbers, overThings, tables }: Askable): CalledMoney | null {
  const own = numbers.find((one) => one.id === id)
  const over = overThings?.numbers.find((one) => one.id === id)
  const unit = (own ?? over)?.unit ?? null
  if (unit === null || !isInCurrency(unit)) return null
  const found: CalledMoney[] = []
  const kept = (of: { title: string; fields: Readonly<Record<string, ObjectField>> } | undefined, name: string): boolean => {
    const field = of?.fields[name]
    if (field === undefined || !isKeptInCents(name, field)) return false
    found.push({ unit, table: of!.title, field: field.title ?? name })
    return true
  }
  const times = own ? centsIn(own.formula, ([name]) => (kept(tables.find((one) => one.id === own.table), name!) ? 1 : 0))
    : over?.number ? centsOfNumber(over.number, (object, name) => kept(overThings!.map.objects[object], name)) : 0
  return times === 1 ? found[0]! : null
}
