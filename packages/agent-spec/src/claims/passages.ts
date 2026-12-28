/**
 * What an agent has read, cut into passages (SAF-5): a sentence of a text, or an entry of data with its fields. Each has its place, so that a
 * person who follows a mark comes to the words themselves and not only to the document.
 */
import { withoutStruck } from '../documents/struck.ts'
import type { Json } from '../schema/index.ts'
import { sentencesOf } from './sentences.ts'

/** A part of a source: a page of a document, a field of the input, the answer of a system. */
export interface ReadText {
  /** Where in the source it stands, such as a heading or a page. Empty: nobody says it. */
  place: string
  text: string
}

export interface Passage {
  /** Its number among the parts of the source. */
  part: number
  /** The place of the part, and in data the way to the entry: `invoices 2`. */
  place: string
  text: string
  /** The sign of the item that it is, such as `2.` */
  sign?: string
}

/** So many characters of the fields of one entry stand together. */
const LONGEST_ENTRY = 400
/** A text in data that is longer is read as a text. */
const SHORT = 160
const DEEP = 12

/** `isData`: it can be JSON, and then the fields say what the numbers are. */
export function passagesOf(parts: readonly ReadText[], isData = false): Passage[] {
  return parts.flatMap(({ place, text }, part): Passage[] => {
    const value = isData ? jsonIn(text) : undefined
    return value === undefined ? ofText(text, part, place) : [...ofValue(value, part, place, [])]
  })
}

const ofText = (text: string, part: number, place: string): Passage[] => {
  const holds = withoutStruck(text)
  return sentencesOf(holds).map(({ start, end, sign, row }) => ({ part, place, text: (row ?? holds.slice(start, end)).replace(/\s+/gu, ' '), ...(sign !== undefined && { sign }) }))
}

function jsonIn(text: string): Json | undefined {
  const said = text.trim()
  if (!/^[[{"\d-]|^(?:true|false|null)$/u.test(said)) return undefined
  try {
    return JSON.parse(said) as Json
  } catch {
    return undefined
  }
}

const wayOf = (way: readonly string[], place: string): string => [...(place === '' ? [] : [place]), ...(way.length === 0 ? [] : [way.join(' ')])].join(' > ')
const nameOf = (name: string): string => name.replace(/[_-]+/gu, ' ')

function* ofValue(value: Json, part: number, place: string, way: readonly string[]): Generator<Passage> {
  const where = wayOf(way, place)
  if (value === null || way.length > DEEP) return
  if (typeof value === 'string') {
    for (const one of ofText(value, part, where)) yield one
    return
  }
  if (typeof value !== 'object') return void (yield { part, place: where, text: String(value) })
  if (Array.isArray(value)) {
    // how many there are is a fact that an answer often says
    yield { part, place: where, text: `${way.length === 0 ? '' : `${nameOf(way.at(-1)!)}: `}${value.length} ${value.length === 1 ? 'entry' : 'entries'}` }
    const plain = value.filter((one) => one !== null && typeof one !== 'object')
    if (plain.length === value.length && plain.length > 0) {
      yield* grouped(plain.map((one) => String(one)), part, where, ', ')
      return
    }
    for (const [index, one] of value.entries()) yield* ofValue(one as Json, part, place, [...way, String(index + 1)])
    return
  }
  const fields: string[] = []
  const inside: Array<[string, Json]> = []
  for (const [name, one] of Object.entries(value) as Array<[string, Json]>) {
    if (one === null || one === undefined) continue
    if (typeof one === 'object') {
      // `{ amount, currency }` is one value to a reader
      if (!Array.isArray(one) && Object.keys(one).length <= 3 && Object.values(one).every((inner) => inner === null || (typeof inner !== 'object' && String(inner).length <= 40))) fields.push(`${nameOf(name)}: ${Object.values(one).filter((inner) => inner !== null).map(String).join(' ')}`)
      else inside.push([name, one])
    } else if (typeof one === 'string' && (one.length > SHORT || one.includes('\n'))) inside.push([name, one])
    else fields.push(`${nameOf(name)}: ${String(one)}`)
  }
  yield* grouped(fields, part, where, ', ')
  for (const [name, one] of inside) yield* ofValue(one, part, place, [...way, nameOf(name)])
}

function* grouped(all: readonly string[], part: number, place: string, between: string): Generator<Passage> {
  let open = ''
  for (const one of all) {
    if (open !== '' && open.length + one.length > LONGEST_ENTRY) {
      yield { part, place, text: open }
      open = ''
    }
    open = open === '' ? one : `${open}${between}${one}`
  }
  if (open !== '') yield { part, place, text: open }
}

/** Tells whether a passage is still the same, and says nothing about its words: 53 bits of a sum over them. */
export function markOf(text: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57]
  for (const sign of text.normalize('NFC').replace(/\s+/gu, ' ').trim()) {
    const code = sign.codePointAt(0)!
    a = Math.imul(a ^ code, 2654435761)
    b = Math.imul(b ^ code, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36)
}
