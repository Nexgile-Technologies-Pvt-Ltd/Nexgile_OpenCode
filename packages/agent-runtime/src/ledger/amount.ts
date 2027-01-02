/**
 * Amounts as decimal text (GTW-3). A floating point number cannot hold 0.1, so no amount is ever one: this file checks
 * the text, and PostgreSQL's `numeric` adds and compares.
 */

/** Up to 15 digits before and 6 after the point; no sign, no exponent, no space, no separator for thousands. */
const AMOUNT = /^(0|[1-9]\d{0,14})(\.\d{1,6})?$/

export const isAmount = (text: unknown): text is string => typeof text === 'string' && AMOUNT.test(text)

const SCALE = 6
const unitsOf = (digits: string): bigint => {
  const [whole, part = ''] = digits.split('.')
  return BigInt(whole + part.padEnd(SCALE, '0'))
}
const units = (amount: string): bigint => {
  if (!isAmount(amount)) throw new TypeError('ledger: not an amount')
  return unitsOf(amount)
}

/** Negative when `a` is smaller, 0 when they are equal (`5` and `5.00` are), positive when it is larger. */
export const compareAmounts = (a: string, b: string): number => {
  const difference = units(a) - units(b)
  return difference < 0n ? -1 : difference > 0n ? 1 : 0
}

const textOf = (total: bigint): string => {
  const digits = total.toString().padStart(SCALE + 1, '0')
  const part = digits.slice(-SCALE).replace(/0+$/, '')
  return part === '' ? digits.slice(0, -SCALE) : `${digits.slice(0, -SCALE)}.${part}`
}

/** What is left of `max` without the amounts of `used`, and 0 when they are more. A sum of a counter can have more digits than an amount. */
export const leftOf = (max: string, used: readonly string[]): string => {
  const left = used.reduce((rest, amount) => rest - unitsOf(amount), units(max))
  return textOf(left < 0n ? 0n : left)
}

/** Whether all of them are more than `most` together. A sum can have more digits than an amount. */
export const isMoreThan = (all: readonly string[], most: string): boolean => all.reduce((sum, amount) => sum + unitsOf(amount), 0n) > units(most)

/** `amount`, `times` times. */
export const timesAmount = (amount: string, times: number): string => {
  if (!Number.isInteger(times) || times < 0) throw new TypeError('ledger: not a number of times')
  return textOf(units(amount) * BigInt(times))
}

/** An ISO 4217 code as text; the ledger compares it and never converts. */
export const isCurrency = (text: unknown): text is string => typeof text === 'string' && /^[A-Z]{3}$/.test(text)
