/** The values that the made-up SingleStore has, how two of them are compared, and its functions. */
import { createHash } from 'node:crypto'
import { between, type Fields, isObject, listOf, type Way, wordsOf } from './shelf.ts'

/** What the database refuses, with its number. */
export class Refused extends Error {
  constructor(readonly number: number, message: string) {
    super(message)
  }
}
/** A text of which every sign counts. */
export class Exactly {
  constructor(readonly text: string) {}
}
/** `VECTOR(3, F32)`. */
export class Vector {
  constructor(readonly numbers: readonly number[], readonly element: string) {}
}
export class Json {
  constructor(readonly value: unknown) {}
  get text(): string {
    return JSON.stringify(this.value)
  }
}
/** A moment, with six digits behind the second. */
export class Day {
  readonly text: string
  constructor(text: string) {
    const [, day, time = '00:00:00', parts = ''] = /^(\d{4}-\d\d-\d\d)(?: (\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?)?$/.exec(text) ?? []
    if (day === undefined) throw new Refused(2363, 'Invalid DATE/TIME in type conversion')
    this.text = `${day} ${time}.${parts.padEnd(6, '0')}`
  }
}

const asText = (value: unknown): string => (value instanceof Exactly || value instanceof Json || value instanceof Day ? value.text : typeof value === 'boolean' ? String(Number(value)) : String(value))
/** Of a text it is the number at its beginning. */
const asNumber = (value: unknown): number => (typeof value === 'string' ? Number(/^\s*-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/i.exec(value)?.[0] ?? 0) : Number(value))
export const isTrue = (value: unknown): boolean => value !== null && asNumber(value) !== 0

/** Null when one of them is nothing. Two texts are the same here when they differ only in large and small letters and in the blanks at their end, as in a table that was made so. */
export function order(a: unknown, b: unknown): number | null {
  if (a === null || b === null) return null
  const way = <T extends number | string>(x: T, y: T): number => (x < y ? -1 : x > y ? 1 : 0)
  if (a instanceof Exactly || b instanceof Exactly) return way(asText(a), asText(b))
  if (a instanceof Day || b instanceof Day) return way(a instanceof Day ? a.text : new Day(asText(a)).text, b instanceof Day ? b.text : new Day(asText(b)).text)
  if ([a, b].some((one) => typeof one === 'number' || typeof one === 'boolean')) return way(asNumber(a), asNumber(b))
  const loose = (value: unknown): string => asText(value).toLowerCase().trimEnd()
  return way(loose(a), loose(b))
}

function vectorsOf(a: unknown, b: unknown): [Vector, Vector] {
  if (!(a instanceof Vector) || !(b instanceof Vector) || a.numbers.length !== b.numbers.length || a.element !== b.element) throw new Refused(1940, 'Argument incompatibility. Ensure equal lengths and compatible elements')
  return [a, b]
}
export function near(a: unknown, b: unknown, way: Way): number | null {
  if (a === null || b === null) return null
  const [x, y] = vectorsOf(a, b)
  const found = between(x.numbers, y.numbers, way)
  return way === 'euclid' ? Math.sqrt(found) : found
}

/** `value :> type`. */
export function turned(value: unknown, type: string, args: readonly string[]): unknown {
  if (value === null) return null
  switch (type) {
    case 'vector': {
      const [size, element = 'F32'] = [Number(args[0]), args[1]?.toUpperCase()]
      if (value instanceof Uint8Array) {
        const wide = { F16: 2, F32: 4, F64: 8 }[element]!
        if (value.length !== size * wide) throw new Refused(2857, `Invalid cast of blob to vector: blob has ${value.length} bytes, but should have ${size * wide} bytes.`)
        const bytes = new DataView(value.buffer, value.byteOffset, value.byteLength)
        return new Vector(Array.from({ length: size }, (_, at) => (element === 'F32' ? bytes.getFloat32(at * 4, true) : element === 'F64' ? bytes.getFloat64(at * 8, true) : bytes.getFloat16(at * 2, true))), element)
      }
      let numbers: unknown = value instanceof Vector ? value.numbers : value
      try {
        if (typeof numbers === 'string') numbers = JSON.parse(numbers)
      } catch {
        numbers = null
      }
      if (!Array.isArray(numbers) || numbers.length !== size) throw new Refused(2856, `Cannot cast vector to a vector (${size}, ${element}). Ensure the lengths are equal`)
      return new Vector(element === 'F64' ? numbers : element === 'F32' ? numbers.map(Math.fround) : numbers.map(Math.f16round), element)
    }
    case 'json':
      if (value instanceof Json) return value
      try {
        return new Json(JSON.parse(asText(value)))
      } catch {
        throw new Refused(1865, 'Invalid JSON value')
      }
    case 'datetime': return value instanceof Day ? value : new Day(asText(value))
    case 'int': case 'bigint': return Math.round(asNumber(value))
    case 'bool': case 'tinyint': return isTrue(value) ? 1 : 0
    case 'double': return asNumber(value)
    case 'char': case 'varchar': case 'text': return asText(value)
  }
  throw new Refused(1064, `unknown type ${type}`)
}

const inside = (json: unknown, path: unknown[]): unknown => path.reduce<unknown>((at, step) => (isObject(at) || Array.isArray(at) ? (at as Fields)[asText(step)] : undefined), json instanceof Json ? json.value : undefined)
const extracted = (as: 'json' | 'string' | 'double') => (json: unknown, ...path: unknown[]): unknown => {
  const value = inside(json, path)
  if (value === undefined || value === null) return null
  if (as === 'json') return new Json(value)
  if (as === 'string') return typeof value === 'string' ? value : JSON.stringify(value)
  return typeof value === 'number' ? value : null
}
const contains = (as: 'json' | 'string' | 'double') => (json: unknown, ...given: unknown[]): unknown => {
  const value = inside(json, given.slice(0, -1))
  if (json === null) return null
  const wanted = as === 'json' ? asText(given.at(-1)) : as === 'double' ? asNumber(given.at(-1)) : asText(given.at(-1))
  return Number(Array.isArray(value) && value.some((one) => (as === 'json' ? JSON.stringify(one) : one) === wanted))
}
export const CALLS: Readonly<Record<string, (...given: any[]) => unknown>> = {
  coalesce: (...all) => all.find((one) => one !== null) ?? null,
  sqrt: (value) => (value === null ? null : Math.sqrt(asNumber(value))),
  md5: (value) => (value === null ? null : createHash('md5').update(asText(value)).digest('hex')),
  left: (value, most) => (value === null ? null : [...asText(value)].slice(0, asNumber(most)).join('')),
  json_build_array: (...all) => new Json(all.map((one) => (one instanceof Json ? one.value : one instanceof Day ? one.text : one instanceof Vector ? one.numbers : one))),
  json_extract_json: extracted('json'), json_extract_string: extracted('string'), json_extract_double: extracted('double'),
  json_array_contains_json: contains('json'), json_array_contains_string: contains('string'), json_array_contains_double: contains('double'),
}

/** Which of the words of a question stand in a text: `text:("one" OR "two")` in the language of Lucene, or `"one" "two"` as before it. What is no question finds nothing. */
export function asked(question: string, isLucene: boolean): { column: string | null; words: string[][] } | null {
  const [, column, rest] = isLucene ? (/^((?:\\.|[\p{L}\p{N}_])+):(.+)$/su.exec(question) ?? []) : ['', '', question]
  if (rest === undefined) return null
  const inner = /^\((.*)\)$/s.exec(rest)?.[1] ?? rest
  const words = isLucene ? inner.split(' OR ') : (inner.match(/"[^"]*"|[^\s"]+/g) ?? [])
  if (words.some((one) => !/^"[^"]*"$|^[\p{L}\p{N}]+$/u.test(one))) return null
  return { column: isLucene ? column!.replaceAll('\\', '') : null, words: words.map((one) => wordsOf(one)).filter((one) => one.length > 0) }
}
/** How many of them stand there, each as a row of words. */
export const matches = (text: unknown, words: readonly string[][]): number => {
  const own = ` ${wordsOf(listOf(text).join(' ')).join(' ')} `
  return words.filter((one) => own.includes(` ${one.join(' ')} `)).length
}
