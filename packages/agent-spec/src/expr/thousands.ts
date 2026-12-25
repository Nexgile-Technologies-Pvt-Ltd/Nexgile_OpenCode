/**
 * An amount that reads as a thousand (SPC-04). In half of Europe `5.000` is five thousand, and in a package it is five. Whoever copies it from
 * a guideline gets a limit of five euros, or a condition that decides something else than they meant.
 */
import type { Expr } from './tree.ts'
import type { ExprType } from './types.ts'

/** `0.125` is less than one in every country. One more digit makes it clear: `1.2340`. */
const LIKE_THOUSANDS = /^-?[1-9]\d{0,2}\.\d{3}$/
/** Their smallest coin is a thousandth, so three digits after the point are usual. */
const THREE_DIGITS: ReadonlySet<string> = new Set(['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND'])

/** The sentence about an amount of money that reads as a thousand, or null. `currency` is null when only the run knows it. */
export function likeThousands(amount: string, currency: string | null | undefined): string | null {
  if (!LIKE_THOUSANDS.test(amount) || (currency && THREE_DIGITS.has(currency))) return null
  const thousands = amount.replace('.', '')
  return `${amount} is ${amount.replace(/\.?0+$/, '')} here, and not ${thousands}: the point stands before the cents. Write ${thousands}.00, or ${amount}0 if you mean it as it is.`
}

/** Functions that give an amount when they get one. */
const KEEP_AMOUNT: ReadonlySet<string> = new Set(['decimal', 'round', 'min', 'max'])
/** Functions whose values are all of one kind. */
const SAME_KIND: ReadonlySet<string> = new Set(['one_of', 'min', 'max'])

type AskType = (reference: Extract<Expr, { kind: 'reference' }>) => ExprType | undefined

/** The currency of an amount of money: null when only the run knows it. Undefined: this is no amount of money. */
function currencyOf(expr: Expr, typeOf: AskType): string | null | undefined {
  switch (expr.kind) {
    case 'reference': {
      const type = typeOf(expr)
      return type?.kind === 'money' ? type.currency : undefined
    }
    case 'minus': return currencyOf(expr.of, typeOf)
    case 'math': {
      const [left, right] = [currencyOf(expr.left, typeOf), currencyOf(expr.right, typeOf)]
      // one amount divided by another is a share
      return expr.op === '/' && right !== undefined ? undefined : left === undefined ? right : left
    }
    // `decimal(${input.amount})` is still the same amount
    case 'call': return KEEP_AMOUNT.has(expr.name) ? expr.args.map((arg) => currencyOf(arg, typeOf)).find((one) => one !== undefined) : undefined
    default: return undefined
  }
}

/** The amounts in an expression that read as a thousand: what an amount of money is compared with, chosen from, or added to. A factor is none. */
export function amountsLikeThousands(expr: Expr, typeOf: AskType): Array<{ at: Expr; message: string }> {
  switch (expr.kind) {
    case 'not':
    case 'minus': return amountsLikeThousands(expr.of, typeOf)
    case 'logic':
    case 'compare':
    case 'math': {
      const sides = [expr.left, expr.right]
      return [...(expr.kind === 'compare' || expr.op === '+' || expr.op === '-' ? beside(sides, typeOf) : []), ...sides.flatMap((side) => amountsLikeThousands(side, typeOf))]
    }
    case 'call': return [...(SAME_KIND.has(expr.name) ? beside(expr.args, typeOf) : []), ...expr.args.flatMap((arg) => amountsLikeThousands(arg, typeOf))]
    default: return []
  }
}

function beside(all: readonly Expr[], typeOf: AskType): Array<{ at: Expr; message: string }> {
  const written = all.flatMap((at) => (at.kind === 'literal' && at.type === 'decimal' && LIKE_THOUSANDS.test(at.value) ? [{ at, amount: at.value }] : []))
  if (written.length === 0) return []
  const currency = all.map((one) => currencyOf(one, typeOf)).find((one) => one !== undefined)
  if (currency === undefined) return []
  return written.flatMap(({ at, amount }) => {
    const message = likeThousands(amount, currency)
    return message ? [{ at, message }] : []
  })
}
