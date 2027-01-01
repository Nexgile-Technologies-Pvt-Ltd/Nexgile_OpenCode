/** Numbers as fractions, so that what a formula does between its functions loses nothing, whatever a database makes of a division. */
export interface Exact {
  over: bigint
  /** Greater than 0. */
  under: bigint
}

const WRITTEN = /^\s*(?!\s)([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d{1,3}))?\s*$/

/** `4812330.10`, and `-.5` or `1.2E+3` as some databases write a number. Null for a text that is none. */
export function exactOf(text: string): Exact | null {
  const [, sign, whole = '', fraction = '', power = '0'] = WRITTEN.exec(text) ?? []
  if (sign === undefined || whole + fraction === '') return null
  const digits = BigInt(whole + fraction) * (sign === '-' ? -1n : 1n)
  const places = fraction.length - Number(power)
  return places > 0 ? { over: digits, under: 10n ** BigInt(places) } : { over: digits * 10n ** BigInt(-places), under: 1n }
}

/** Over the larger of the two, where the other divides it, as with amounts with two and three digits: a sum of 200,000 of them has a short number below it. */
export function plus(a: Exact, b: Exact): Exact {
  if (a.under === b.under) return { over: a.over + b.over, under: a.under }
  if (a.under % b.under === 0n) return { over: a.over + b.over * (a.under / b.under), under: a.under }
  if (b.under % a.under === 0n) return { over: a.over * (b.under / a.under) + b.over, under: b.under }
  return { over: a.over * b.under + b.over * a.under, under: a.under * b.under }
}
export const minus = (a: Exact, b: Exact): Exact => plus(a, { over: -b.over, under: b.under })
export const times = (a: Exact, b: Exact): Exact => ({ over: a.over * b.over, under: a.under * b.under })
/** Divided by zero there is no number. */
export const by = (a: Exact, b: Exact): Exact | null => (b.over === 0n ? null : { over: a.over * b.under * (b.over < 0n ? -1n : 1n), under: a.under * (b.over < 0n ? -b.over : b.over) })

const size = (value: bigint): bigint => (value < 0n ? -value : value)

/** With so many digits behind the point. A half goes away from zero. */
export function writtenWith(value: Exact, digits: number): string {
  const scaled = size(value.over) * 10n ** BigInt(digits)
  const rounded = (scaled * 2n + value.under) / (value.under * 2n)
  const text = rounded.toString().padStart(digits + 1, '0')
  const sign = value.over < 0n && rounded > 0n ? '-' : ''
  return digits === 0 ? `${sign}${text}` : `${sign}${text.slice(0, -digits)}.${text.slice(-digits)}`
}

/** With as many digits as it needs, and at most so many. */
export function written(value: Exact, most: number): string {
  // nearly each number of a row is whole or has the digits of an amount, and there are hundreds of thousands of them
  if (value.under === 1n) return value.over.toString()
  const under = value.under.toString()
  const digits = /^10+$/.test(under) ? Math.min(most, under.length - 1) : most
  const text = writtenWith(value, digits)
  return digits === 0 ? text : text.replace(/\.?0+$/, '')
}

/** Whether a number is the one that somebody wrote, up to the digits that they wrote. A half can have been rounded in both directions. */
export function isAsWritten(value: Exact, text: string): boolean {
  const said = exactOf(text)
  if (!said) return false
  const digits = text.trim().split('.')[1]?.length ?? 0
  const difference = minus(value, said)
  return size(difference.over) * 2n * 10n ** BigInt(digits) <= difference.under
}
