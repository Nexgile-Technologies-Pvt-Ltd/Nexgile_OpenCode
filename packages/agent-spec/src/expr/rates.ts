/**
 * An exchange rate that stands in each row: one unit of a currency is worth so many of another one. An amount times it, or divided by it, is an amount in the other currency, and only one of the two is
 * right. So a rate has two sides, as a speed has metres and seconds: whoever turns it round hears it here, and nobody reads a turnover that is wrong by the square of a rate.
 */
import type { MathOp } from './tree.ts'

/** A currency, or the field that names the one of each row. Both are null when nobody knows it. */
export interface RateSide { currency: string | null; holder: string | null }
export interface RateType { from: RateSide; to: RateSide }

const isSame = (a: RateSide, b: RateSide): boolean => (a.holder !== null && a.holder === b.holder) || (a.currency !== null && a.currency === b.currency)
const isUnknown = ({ currency, holder }: RateSide): boolean => currency === null && holder === null
/** What one unit of the other side is worth. */
export const turnedRate = ({ from, to }: RateType): RateType => ({ from: to, to: from })

/** What comes out of a rate and a number, or of two rates. Null: a number like any other. */
export function rateOfMath(op: MathOp, a: RateType | null, b: RateType | null): RateType | null {
  if (a === null && b === null) return null
  if (op === '+' || op === '-') return a !== null && b !== null && isSame(a.from, b.from) && isSame(a.to, b.to) ? a : null
  const second = b !== null && op === '/' ? turnedRate(b) : b
  if (a === null || second === null) return a ?? second
  // EUR for a dollar times dollars for a pound
  return isSame(a.from, second.to) ? { from: second.from, to: a.to } : isSame(a.to, second.from) ? { from: a.from, to: second.to } : null
}

export type Changed = { to: RateSide } | { isWrong: 'turned' | 'there' | 'other' }
/** In what an amount is once it is taken times a rate, or divided by it. */
export function changedBy(op: '*' | '/', amount: RateSide, rate: RateType): Changed {
  const { from, to } = op === '*' ? rate : turnedRate(rate)
  if (isUnknown(amount) || isSame(amount, from)) return { to }
  return { isWrong: !isSame(amount, to) ? 'other' : op === '*' ? 'there' : 'turned' }
}

const SAYS = ' says how much one unit of '
/** Whoever says a mistake in other words leaves this sentence as it is. */
export const isAboutRate = ({ message }: { message: string }): boolean => message.includes(SAYS)
const sayOne = ({ currency, holder }: RateSide): string => (holder !== null ? `the currency that "${nameIn(holder)}" names` : currency ?? 'another currency')
const nameIn = (holder: string): string => holder.replace(/^t\d+\./, '')
const bare = (text: string): string => (/[-+*/ ]/.test(text) ? `(${text})` : text)
/** The sentence about the wrong direction, with the right formula. `amount` and `by`: how they are written. */
export function sayWrongRate(isWrong: 'turned' | 'there' | 'other', { amount, by, rate, of }: { amount: string; by: string; rate: RateType; of: RateSide }): string {
  const [from, to] = [sayOne(rate.from), sayOne(rate.to)]
  const what = `"${by}"${SAYS}${from} is worth in ${to}`
  switch (isWrong) {
    case 'turned': return `${what}, so an amount in ${rate.from.holder === null ? from : 'that currency'} is taken times it, and not divided by it. Write ${bare(amount)} * ${bare(by)}.`
    case 'there': return `${what}, and "${amount}" is in ${to} already. Take "${by}" out.${rate.from.holder === null && rate.to.holder === null ? '' : ` For the amount in ${from} write ${bare(amount)} / ${bare(by)}.`}`
    default: return `${what}, and "${amount}" is in ${sayOne(of)}, which is neither of them. Take the rate that belongs to this amount.`
  }
}
