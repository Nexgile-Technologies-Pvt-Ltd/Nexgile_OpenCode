/**
 * Exact decimal arithmetic for prices and costs. A cost is decimal text such as "0.004125" and never a floating point
 * number: 0.1 + 0.2 is 0.3 here. Nothing is rounded.
 */

const DECIMAL = /^(\d{1,12})(?:\.(\d{1,12}))?$/

/** A decimal as a whole number of its smallest unit: 1.25 is 125 with 2 places. */
interface Scaled {
  units: bigint
  places: number
}

export const isDecimal = (text: string): boolean => DECIMAL.test(text)

function parse(text: string): Scaled {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text)
  if (!match) throw new Error(`${JSON.stringify(text)} is not a decimal number`)
  const fraction = match[2] ?? ''
  return { units: BigInt(match[1]! + fraction), places: fraction.length }
}

const at = (value: Scaled, places: number): bigint => value.units * 10n ** BigInt(places - value.places)

function format(units: bigint, places: number): string {
  const digits = units.toString().padStart(places + 1, '0')
  const whole = digits.slice(0, digits.length - places)
  const fraction = digits.slice(digits.length - places).replace(/0+$/, '')
  return fraction === '' ? whole : `${whole}.${fraction}`
}

export function sum(amounts: readonly string[]): string {
  const values = amounts.map(parse)
  const places = Math.max(0, ...values.map(value => value.places))
  return format(values.reduce((total, value) => total + at(value, places), 0n), places)
}

/** `perMillion` times `count`, divided by a million: a price for a million tokens, and a number of tokens. */
export function perMillion(price: string, count: number): string {
  if (!Number.isSafeInteger(count) || count < 0) throw new Error(`${count} is not a number of tokens`)
  const value = parse(price)
  return format(value.units * BigInt(count), value.places + 6)
}

/** `a` less `b`: "-0.5" when `b` is the larger one. */
export function less(a: string, b: string): string {
  const [left, right] = [parse(a), parse(b)]
  const places = Math.max(left.places, right.places)
  const difference = at(left, places) - at(right, places)
  return difference < 0n ? `-${format(-difference, places)}` : format(difference, places)
}

/** Below 0, 0 or above 0, as for `Array.sort`. */
export function compare(a: string, b: string): number {
  const [left, right] = [parse(a), parse(b)]
  const places = Math.max(left.places, right.places)
  const difference = at(left, places) - at(right, places)
  return difference < 0n ? -1 : difference > 0n ? 1 : 0
}

export const highest = (amounts: readonly string[]): string => amounts.reduce((most, next) => (compare(next, most) > 0 ? next : most), '0')

/** A number of a price list as decimal text, also where JavaScript would write 1e-7. */
export function fromNumber(value: number): string {
  if (!Number.isFinite(value) || value < 0) throw new Error(`${value} is not a price`)
  const text = String(value)
  if (!text.includes('e')) return text
  const [digits, exponent] = text.split('e') as [string, string]
  const [whole, fraction = ''] = digits.split('.') as [string, string?]
  const places = fraction.length - Number(exponent)
  if (places <= 0) return whole + fraction + '0'.repeat(-places)
  return format(BigInt(whole + fraction), places)
}
