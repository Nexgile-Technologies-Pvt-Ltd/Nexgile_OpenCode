/** Whether a value that a case hides stands in a text that would leave, however it is written there. */
import type { ContentKind, Json } from '../contracts/index.ts'

/** Spaces, dashes and dots say nothing in these. */
const NUMBERS: ReadonlySet<ContentKind> = new Set<ContentKind>(['card', 'iban', 'us_ssn', 'phone', 'tax_id', 'national_id', 'health_id', 'passport', 'driving_licence', 'number_plate', 'bank_code', 'mac_address', 'device_number'])
/** A shorter one stands in half of all numbers. */
const LEAST_SIGNS = 5
/** `+49 30 5550 1234`, `0049…` and `030…` are one number: the end of it is the same. */
const END_OF_PHONE = 8

const signsOnly = (text: string): string => text.toUpperCase().replace(/[^\p{L}\p{N}]/gu, '')
/** Its words, with one space around each. */
const wordsOnly = (text: string): string => ` ${text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `

export function standsIn(text: string, { kind, value }: { kind: ContentKind; value: string }): boolean {
  if (kind === 'secret') return value !== '' && text.toLowerCase().includes(value.toLowerCase())
  if (NUMBERS.has(kind)) {
    const signs = kind === 'phone' ? value.replace(/\D/g, '').slice(-END_OF_PHONE) : signsOnly(value)
    return signs.length >= LEAST_SIGNS ? signsOnly(text).includes(signs) : wordsOnly(text).includes(wordsOnly(value))
  }
  const words = wordsOnly(value)
  return words.trim() !== '' && wordsOnly(text).includes(words)
}

/** The same value with other texts in it. A number is a text outside of here. */
export function eachText(value: Json, change: (text: string) => string): Json {
  if (typeof value === 'string' || typeof value === 'number') return change(String(value))
  if (Array.isArray(value)) return value.map((one) => eachText(one, change))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, eachText(one, change)]))
}

/** An address says `%20` for a space, and what stands behind its `?` says `+`. */
export function asWritten(text: string): string {
  const at = /^https?:/i.test(text) ? text.indexOf('?') : -1
  const plain = at < 0 ? text : `${text.slice(0, at)}${text.slice(at).replaceAll('+', ' ')}`
  return plain.replace(/(?:%[0-9a-f]{2})+/gi, (coded) => {
    try {
      return decodeURIComponent(coded)
    } catch {
      return coded
    }
  })
}
