/** Numbers that a system gives, and what an amount of a package can hold of them: at most 18 digits before the point and 6 behind it. */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { Json } from '../contracts/index.ts'

const DIGITS = 6
/** As many digits as a JSON number and a float column hold exactly. What stands behind them comes from calculating with floating point. */
const EXACT = 15
/** Nobody reads a text with more zeros than this. */
const MOST_ZEROS = 40

/** `1.5e-7` as `0.00000015`. A number with more than `most` zeros keeps its exponent. */
export function withoutExponent(text: string, most = 400): string {
  const [, sign = '', whole = '', fraction = '', exponent = '0'] = /^(-?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(text) ?? []
  if (whole === '') return text
  const shift = Number(exponent)
  if (Math.abs(shift) > most) return text
  const digits = whole + fraction
  const point = whole.length + shift
  if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${digits}`
  return point >= digits.length ? `${sign}${digits}${'0'.repeat(point - digits.length)}` : `${sign}${digits.slice(0, point)}.${digits.slice(point)}`
}

/** A number as an amount can hold it: `0.30000000000000004` is `0.3`. Null when it has no more than six digits behind the point, or is none. */
export function rounded(text: string): string | null {
  const [, sign, whole, fraction = ''] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(withoutExponent(text)) ?? []
  if (whole === undefined || fraction.length <= DIGITS) return null
  const all = BigInt(whole + fraction.slice(0, DIGITS)) + (fraction[DIGITS]! >= '5' ? 1n : 0n)
  const digits = String(all).padStart(DIGITS + 1, '0')
  return `${all === 0n ? '' : sign}${digits.slice(0, -DIGITS)}.${digits.slice(-DIGITS)}`.replace(/\.?0+$/, '')
}

const isMeasured = (text: string): boolean => text.replace(/[eE].*$/, '').replace(/[-.]/g, '').replace(/^0+|0+$/g, '').length > EXACT

export interface Numbers {
  value: Json
  /** What was rounded, and where. */
  notes: string[]
}

/**
 * The numbers of an answer in JSON, in the form that the package names. A field that is a text gets every digit. An amount gets what
 * calculating with floating point left behind rounded, with a note, and never an exact number: that one stays and does not fit.
 */
export function numbersFor(schema: DataSchema | null, value: Json): Numbers {
  if (schema === null) return { value, notes: [] }
  const places = new Map<string, number>()
  const look = (schema: DataSchema, value: Json, place: string): Json => {
    switch (schema.type) {
      case 'string': {
        if (schema.format === undefined) return typeof value === 'number' ? withoutExponent(String(value), MOST_ZEROS) : value
        // a number with more digits than JavaScript holds comes as its text
        if (schema.format !== 'decimal' || schema.sent_as !== 'number' || (typeof value !== 'number' && typeof value !== 'string')) return value
        const text = String(value)
        const short = isMeasured(text) ? rounded(text) : null
        if (short !== null) places.set(place, (places.get(place) ?? 0) + 1)
        return short ?? value
      }
      case 'array':
        return Array.isArray(value) ? value.map((item) => look(schema.items, item, `${place}[]`)) : value
      case 'object':
        if (typeof value !== 'object' || value === null || Array.isArray(value)) return value
        return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, Object.hasOwn(schema.properties, name) ? look(schema.properties[name]!, item, place === '' ? name : `${place}.${name}`) : item]))
      default:
        return value
    }
  }
  const taken = look(schema, value, '')
  const notes = [...places].map(([place, count]) => `${place === '' ? 'The number' : `"${place}"`} came with more digits than JSON holds exactly${count === 1 ? '' : `, ${count} times`}, as they come from calculating with floating point. It is rounded to six digits behind the point.`)
  return { value: taken, notes }
}

/** True for a number that is right and that no amount can hold. */
export function hasTooManyDigits(value: unknown): boolean {
  if (typeof value !== 'number' && typeof value !== 'string') return false
  const [, whole, fraction = ''] = /^-?(\d+)(?:\.(\d+))?$/.exec(withoutExponent(String(value))) ?? []
  return whole !== undefined && (whole.length > 18 || fraction.length > DIGITS)
}
