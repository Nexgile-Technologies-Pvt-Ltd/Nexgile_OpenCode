/**
 * Whether the tax is in an amount. The turnover of a shop is what people have paid, with the tax in it, and that of the books is without it. Both are euros, and a sum of the two is a number
 * that nobody has. The tax itself is the third kind: with it, and with nothing else, one becomes the other. What nobody has said is never guessed.
 */
import type { Expr, MathOp } from '../expr/tree.ts'
import type { ObjectField } from '../schema/objects.ts'
import type { Tax } from '../schema/values.ts'

export type TaxSaid = Tax
export interface TaxOf {
  /** Null: nobody has said it. */
  tax: TaxSaid | null
  /** The rows out of which it comes. What somebody has paid and the price without the tax differ by the tax, when both are of one row, and by anything when they are not. */
  of: string
  /** What people call it, for a sentence. */
  called: string
  /** It was worked out with a rate, such as `net * 1.19`, and nobody knows what came out. */
  isMade?: true
}
/** What comes out of two of them: a sentence when they never belong together. */
export interface TaxMixed {
  tax: TaxOf | null
  wrong?: string
  /** Of one of the two it is known, and of the other one nobody has said it. */
  unsaid?: { known: TaxOf; other: TaxOf }
}

/** Of a field or a number. Null: it is no amount, and then there is nothing to say. */
export const taxOf = ({ tax, isAmount }: { tax: TaxSaid | null | undefined; isAmount: boolean }, of: string, called: string): TaxOf | null => (tax == null && !isAmount ? null : { tax: tax ?? null, of, called })
export function taxOfField(field: ObjectField, of: string, called: string): TaxOf | null {
  return field.type === 'string' && field.format === 'decimal' ? taxOf({ tax: field.tax, isAmount: field.currency !== undefined || field.currency_field !== undefined }, of, called) : null
}

/** Whether two fields are two amounts of one thing, because the tax is in one of them and not in the other. Where somebody has not said it, nobody knows. */
export function differByTax(one: ObjectField, other: ObjectField): boolean {
  const [a, b] = [one, other].map((field) => (field.type === 'string' ? field.tax : undefined))
  return a !== undefined && b !== undefined && a !== b
}

export const HAS: Readonly<Record<TaxSaid, string>> = { included: 'has the tax in it', excluded: 'is without the tax', alone: 'is the tax alone' }
const quoted = ({ called }: TaxOf): string => `"${called}"`
const different = (a: TaxOf, b: TaxOf): string => `${quoted(a)} ${HAS[a.tax!]}, and ${quoted(b)} ${HAS[b.tax!]}. They are never added up, taken from each other, divided or compared: what comes out is wrong by the tax.`

/** Two amounts with a sign between them, or beside each other in a comparison. `isRate`: one of the two is no amount and looks like a rate (`1.19`, `1 + rate`). */
export function mixedTax(op: MathOp | 'compare', a: TaxOf | null, b: TaxOf | null, isRate = false): TaxMixed {
  const one = a ?? b
  if (a === null || b === null) {
    if (one === null || op === 'compare' || (op === '/' && a === null)) return { tax: null }
    return { tax: (op === '*' || op === '/') && isRate ? { ...one, tax: null, isMade: true } : one }
  }
  const of = a.of === b.of ? a.of : `${a.of} ${b.of}`
  const made = (tax: TaxSaid | null): TaxMixed => ({ tax: op === '/' || op === 'compare' || op === '*' ? null : { tax, of, called: a.called } })
  if (a.tax === null || b.tax === null) {
    const [known, other] = a.tax === null ? [b, a] : [a, b]
    const isMade = a.isMade === true || b.isMade === true
    return { tax: made(null).tax && { tax: null, of, called: a.called, ...(isMade && { isMade: true as const }) }, ...(known.tax !== null && known.tax !== 'alone' && !isMade && { unsaid: { known, other } }) }
  }
  if (a.tax === b.tax) return made(a.tax)
  const has = (tax: TaxSaid): boolean => a.tax === tax || b.tax === tax
  // the share of the tax, and whether there is one at all
  if (has('alone') && (op === '/' || op === 'compare')) return { tax: null }
  if (op === '+' && has('alone')) return has('excluded') ? made('included') : { tax: null, wrong: `${quoted(a.tax === 'alone' ? b : a)} has the tax in it already, so the tax would be in the sum twice.` }
  if (op === '-' && b.tax === 'alone') return a.tax === 'included' ? made('excluded') : { tax: null, wrong: `${quoted(a)} is without the tax, so there is none to take off.` }
  if (op === '-' && a.tax === 'alone') return { tax: null, wrong: different(a, b) }
  // of one row, the difference is the tax
  return a.of === b.of && op !== '+' ? made('alone') : { tax: null, wrong: different(a, b) }
}

/** `1.19`, `1 + rate`, `(100 + 19)`: with it an amount gets another kind. Half of it, a hundredth of it and its opposite stay what they were. */
export const looksLikeRate = (expr: { kind: string; value?: unknown; op?: string; of?: unknown }): boolean =>
  ((expr.kind === 'literal' || expr.kind === 'number') && Number(expr.value) > 1 && Number(expr.value) < 2) || (expr.kind === 'math' && (expr.op === '+' || expr.op === '-'))

export interface TaxProblem { message: string; from: number; to: number; isWarning?: true }
/** The sentence about an amount of which nobody has said it, where it is put together with one of which it is known. */
export const unsaidTax = ({ known, other }: NonNullable<TaxMixed['unsaid']>): string => `${quoted(known)} ${HAS[known.tax!]}, and nobody has said whether the tax is in ${quoted(other)}. So what is worked out of both can be wrong by the tax.`

/**
 * What a formula gives, by its tree: `sum(net) + sum(tax)` has the tax in it. `leaf`: what a column is inside of a function, and what another number is outside of them.
 * Conditions are looked at too, because two amounts can be compared in them.
 */
export function taxOfTree(expr: Expr, leaf: (path: readonly string[]) => TaxOf | null): { tax: TaxOf | null; problems: TaxProblem[] } {
  const problems: TaxProblem[] = []
  const mixed = (op: MathOp | 'compare', left: Expr, right: Expr, { from, to }: Expr): TaxOf | null => {
    const [a, b] = [walk(left), walk(right)]
    const { tax, wrong, unsaid } = mixedTax(op, a, b, looksLikeRate(a === null ? left : right))
    if (wrong !== undefined) problems.push({ message: wrong, from, to })
    else if (unsaid) problems.push({ message: unsaidTax(unsaid), from, to, isWarning: true })
    return tax
  }
  const walk = (one: Expr): TaxOf | null => {
    switch (one.kind) {
      case 'reference': return one.reference.root === 'row' ? leaf(one.reference.path) : null
      case 'minus': return walk(one.of)
      case 'not': walk(one.of); return null
      case 'math': return mixed(one.op, one.left, one.right, one)
      case 'compare': mixed('compare', one.left, one.right, one); return null
      case 'logic': walk(one.left); walk(one.right); return null
      case 'call': {
        const [first] = one.args.map(walk)
        return one.name === 'sum' || one.name === 'average' || one.name === 'min' || one.name === 'max' ? (first ?? null) : null
      }
      default: return null
    }
  }
  return { tax: walk(expr), problems }
}
