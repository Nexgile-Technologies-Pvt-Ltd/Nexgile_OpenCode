import type { Json } from '../schema/values.ts'

/** `name`: of its field, or its place in a list. */
type LongNumber = (digits: string, name: string) => unknown

/** A number of JSON with each digit that somebody wrote, for `JSON.stringify`. An older browser has none. */
export interface RawJson { readonly rawJSON: string }
export const { rawJSON: rawJson, isRawJSON: isRawJson } = JSON as unknown as { rawJSON(text: string): RawJson; isRawJSON(value: unknown): value is RawJson }

/**
 * As `JSON.parse`, and a number with more digits than JavaScript can hold becomes its text: `1234567890123456789` would silently be another
 * order, and `1234567890123456.78` another amount. For everything that comes from outside. `long` makes something else of such a number.
 */
export function parseJson(text: string): Json
export function parseJson(text: string, long: LongNumber): unknown
export function parseJson(text: string, long: LongNumber = (digits) => digits): unknown {
  // with a function for each value, 10 MB take three times as long
  if (!MAY_LOSE_DIGITS.test(text)) return JSON.parse(text)
  // a browser that does not say what was written there leaves the number as it is
  const read = (name: string, value: unknown, context?: { source?: string }): unknown =>
    typeof value === 'number' && context?.source !== undefined && losesDigits(context.source, value) ? long(context.source, name) : value
  return JSON.parse(text, read)
}

/** A number of 15 signs or more, or one with a power, may stand here. Within a text, only one between two commas looks like it. */
const MAY_LOSE_DIGITS = /(?:^|[[:,])\s*-?(?:[\d.]{15}|\d[\d.]*e[+-]?\d)[\d.]*(?:e[+-]?\d+)?\s*(?:[\],}]|$)/i

function losesDigits(source: string, value: number): boolean {
  if (source.length <= 15 && !/[eE]/.test(source)) return false
  if (!Number.isFinite(value)) return true
  const [written, held] = [plain(source), plain(String(value))]
  if (written === held) return false
  // a program that prints its own number with 17 digits says 0.10000000000000001, and has 0.1
  return held.replace(/^-|e.*$/g, '').length > 15 || written !== plain(value.toPrecision(17))
}

/** The digits of a number without zeros at the ends, and where its point stands. */
function plain(text: string): string {
  const [, sign, whole, fraction = '', power = '0'] = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text)!
  const digits = `${whole}${fraction}`.replace(/^0+/, '')
  const bare = digits.replace(/0+$/, '')
  return bare === '' ? '0' : `${sign}${bare}e${Number(power) - fraction.length + digits.length - bare.length}`
}
