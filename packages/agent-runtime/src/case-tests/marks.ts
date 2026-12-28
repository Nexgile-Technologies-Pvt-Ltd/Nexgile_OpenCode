/**
 * The places of made-up values while a test is made out of a real case (QUA-3). A text holds a mark there, and a list says what stands behind it:
 * so whoever looks through the test sees each place, and a value that a person replaces by hand moves no other one.
 */
import type { Json } from '../contracts/index.ts'
import type { ContentKind } from '../contracts/index.ts'

/** What was replaced. `id`: the number of a customer, an order or a letter. `date`: all of them moved together. `by_hand`: a person said so. */
export const REPLACED_KINDS_OF_ITS_OWN = ['id', 'date', 'by_hand'] as const
export type ReplacedKind = Exclude<ContentKind, never> | (typeof REPLACED_KINDS_OF_ITS_OWN)[number]

export interface Piece {
  kind: ReplacedKind
  /** What stood there. It never leaves the Runtime and is never shown: with it, the same value gets the same made-up one also in what a person types later. */
  real: string
  made: string
  /** It was a number, and is one again. */
  isNumber?: true
}

const [OPEN, CLOSE] = ['\uE000', '\uE001']
const markOf = (index: number): string => `${OPEN}${index}${CLOSE}`
const MARK = /\uE000(\d{1,9})\uE001/g
const RESERVED = /[\uE000\uE001]/g

/** A text from a case, without the two characters that only this folder writes. A half character, which no file can hold, goes too. */
export const plainText = (text: string): string => text.normalize('NFC').replace(/\p{Cs}/gu, '\uFFFD').replace(RESERVED, '\uFFFD')

/** The parts of a text: a piece by its number, or the words as they are. */
export function partsOf(text: string): Array<string | number> {
  const parts: Array<string | number> = []
  let at = 0
  for (const match of text.matchAll(MARK)) {
    if (match.index > at) parts.push(text.slice(at, match.index))
    parts.push(Number(match[1]))
    at = match.index + match[0].length
  }
  if (at < text.length) parts.push(text.slice(at))
  return parts
}

export interface Place {
  start: number
  end: number
  piece: number
}
/** The text as it was, and where in it the pieces stand. */
export function placesOf(text: string, pieces: readonly Piece[]): { real: string; places: Place[] } {
  let real = ''
  const places: Place[] = []
  for (const part of partsOf(text)) {
    if (typeof part === 'string') {
      real += part
      continue
    }
    const start = real.length
    real += pieces[part]!.real
    places.push({ start, end: real.length, piece: part })
  }
  return { real, places }
}
/** The other way round. `places`: in their order, and none over another. */
export function withPlaces(real: string, places: readonly Place[]): string {
  let out = ''
  let at = 0
  for (const { start, end, piece } of places) {
    out += real.slice(at, start) + markOf(piece)
    at = end
  }
  return out + real.slice(at)
}

/** The text with the made-up values in it. */
export const written = (text: string, pieces: readonly Piece[]): string => (text.includes(OPEN) ? text.replace(MARK, (_, index: string) => pieces[Number(index)]!.made) : text)

/** Every text of a value changed, also the names of its fields. `fields`: the names around it, the inmost one last. */
export function mapTexts(value: Json, change: (text: string, fields: readonly string[], isKey: boolean) => Json, number: (value: number, fields: readonly string[]) => Json = (n) => n, fields: readonly string[] = []): Json {
  if (typeof value === 'string') return change(value, fields, false)
  if (typeof value === 'number') return number(value, fields)
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((one) => mapTexts(one, change, number, fields))
  const out: Record<string, Json> = {}
  for (const [key, one] of Object.entries(value)) {
    // `__proto__` as a field of an answer is a field
    Object.defineProperty(out, freeName(out, String(change(key, fields, true))), { value: mapTexts(one, change, number, [...fields.slice(-2), key]), enumerable: true, configurable: true, writable: true })
  }
  return out
}

/** Two names of fields that became the same one: the second gets a number, so that none is lost. */
function freeName(fields: object, name: string): string {
  if (!Object.hasOwn(fields, name)) return name
  for (let n = 2; ; n++) if (!Object.hasOwn(fields, `${name} (${n})`)) return `${name} (${n})`
}

/** The value as it goes into the test. */
export function madeUp(value: Json, pieces: readonly Piece[]): Json {
  return mapTexts(value, (text, _, isKey) => {
    const [only, ...more] = partsOf(text)
    const piece = typeof only === 'number' && more.length === 0 ? pieces[only]! : null
    return piece?.isNumber && !isKey ? Number(piece.made) : written(text, pieces)
  })
}
