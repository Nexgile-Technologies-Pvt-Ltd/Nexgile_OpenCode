/**
 * Exact numbers. A number is a fraction of two whole numbers, so `0.1 + 0.2` is `0.3`, and `amount / 3 * 3` is the amount again.
 * Nothing is rounded unless the expression says `round`. A result that has no end, such as `10 / 3`, can be compared and calculated
 * with, but not written down: that is an error which asks for `round`.
 */

export interface Exact {
  readonly num: bigint
  /** Always above zero. */
  readonly den: bigint
  /** The digits after the point of the most precise number that went in. `5.00` stays `5.00`. */
  readonly digits: number
}

/** The largest number that goes in or comes out. The plan asks for 18 digits before and 6 after the point. */
export const MAX_DIGITS_BEFORE = 40
export const MAX_DIGITS_AFTER = 30

/** Between two steps a fraction may be longer, up to this many digits above and below the line. */
const LIMIT = 10n ** 120n
const REDUCE_ABOVE = 10n ** 60n

export const ZERO: Exact = { num: 0n, den: 1n, digits: 0 }

/** Two numbers became so long that the result is refused. The one who calls knows the place in the text. */
export class TooLarge extends Error {}

const DECIMAL = /^(-?)0*(\d+)(?:\.(\d+))?$/

/** Reads `-12.50`. Null when it is not a plain number or is longer than allowed. No spaces, no `1e5`, no `1,000`, no `+5`. */
export function parseExact(text: string): Exact | null {
  if (text.length > 200) return null
  const match = DECIMAL.exec(text)
  if (!match) return null
  const [, sign, before = '', after = ''] = match
  if (before.length > MAX_DIGITS_BEFORE || after.length > MAX_DIGITS_AFTER) return null
  const num = BigInt(before + after)
  return { num: sign ? -num : num, den: 10n ** BigInt(after.length), digits: after.length }
}

/** A number of JSON. It is read as it is written, so 0.1 is exactly 0.1. Null for NaN, infinity and what is too large to be exact in JSON. */
export function exactOfJsonNumber(value: number): Exact | null {
  if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) return null
  const text = String(value)
  const [plain = '', exponent] = text.split('e')
  const read = parseExact(plain)
  if (!read || exponent === undefined) return read
  // only a number near zero has an exponent here, because the large ones are refused above
  const down = -Number(exponent)
  return { num: read.num, den: read.den * 10n ** BigInt(down), digits: read.digits + down }
}

export const wholeNumber = (value: bigint | number): Exact => ({ num: BigInt(value), den: 1n, digits: 0 })

const abs = (n: bigint) => (n < 0n ? -n : n)

function gcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) [a, b] = [b, a % b]
  return a
}

function made(num: bigint, den: bigint, digits: number): Exact {
  if (abs(num) > REDUCE_ABOVE || den > REDUCE_ABOVE) {
    const common = gcd(abs(num), den)
    num /= common
    den /= common
    if (abs(num) > LIMIT || den > LIMIT) throw new TooLarge()
  }
  return { num, den, digits }
}

export function add(a: Exact, b: Exact): Exact {
  const digits = Math.max(a.digits, b.digits)
  if (a.den === b.den) return made(a.num + b.num, a.den, digits)
  if (a.den % b.den === 0n) return made(a.num + b.num * (a.den / b.den), a.den, digits)
  if (b.den % a.den === 0n) return made(a.num * (b.den / a.den) + b.num, b.den, digits)
  return made(a.num * b.den + b.num * a.den, a.den * b.den, digits)
}

export const negate = (a: Exact): Exact => ({ num: -a.num, den: a.den, digits: a.digits })

export const subtract = (a: Exact, b: Exact): Exact => add(a, negate(b))

export const multiply = (a: Exact, b: Exact): Exact => made(a.num * b.num, a.den * b.den, Math.max(a.digits, b.digits))

/** `b` must not be zero. */
export function divide(a: Exact, b: Exact): Exact {
  const [num, den] = [a.num * b.den, a.den * b.num]
  return den < 0n ? made(-num, -den, Math.max(a.digits, b.digits)) : made(num, den, Math.max(a.digits, b.digits))
}

/** Below zero when `a` is smaller, zero when both are the same number. `5` and `5.00` are the same. */
export function compare(a: Exact, b: Exact): number {
  const [left, right] = a.den === b.den ? [a.num, b.num] : [a.num * b.den, b.num * a.den]
  return left < right ? -1 : left > right ? 1 : 0
}

/** Rounds as an invoice does: a half goes away from zero, so 0.125 becomes 0.13 and -0.125 becomes -0.13. */
export function round(a: Exact, digits: number): Exact {
  const shift = 10n ** BigInt(digits)
  const up = (abs(a.num) * shift * 2n + a.den) / (a.den * 2n)
  return { num: a.num < 0n ? -up : up, den: shift, digits }
}

export const isWhole = (a: Exact): boolean => a.num % a.den === 0n

/**
 * The number as text, with at least the digits of the most precise number that went in and more if it needs them. `endless` when no
 * number of digits is enough, `too_large` when it has more than are allowed.
 */
export function writeExact(a: Exact): { text: string } | { problem: 'endless' | 'too_large' } {
  const common = gcd(abs(a.num), a.den)
  const den = a.den / common
  let [rest, twos, fives] = [den, 0, 0]
  while (rest % 2n === 0n) [rest, twos] = [rest / 2n, twos + 1]
  while (rest % 5n === 0n) [rest, fives] = [rest / 5n, fives + 1]
  if (rest !== 1n) return { problem: 'endless' }
  const digits = Math.max(twos, fives, a.digits)
  if (digits > MAX_DIGITS_AFTER) return { problem: 'too_large' }
  const whole = ((abs(a.num) / common) * 10n ** BigInt(digits)) / den
  const text = whole.toString().padStart(digits + 1, '0')
  const before = text.slice(0, text.length - digits)
  if (before.length > MAX_DIGITS_BEFORE) return { problem: 'too_large' }
  return { text: `${a.num < 0n ? '-' : ''}${before}${digits > 0 ? `.${text.slice(text.length - digits)}` : ''}` }
}
