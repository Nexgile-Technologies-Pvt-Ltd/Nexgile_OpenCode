/**
 * What an answer consists of, to find its copies: in what a step made of it, in a text that quotes it, in the question to the next system. For
 * answers that have to leave the record of a run (`leaving.ts`). Only what stands somewhere word for word is a copy: "38 minutes" is none.
 */
import type { Json } from '../contracts/index.ts'
import { canonicalJson } from '../ledger/key.ts'

/** A text of so many signs is found inside of a longer one. */
const LEAST_INSIDE = 8
/** A shorter one counts only when it is all that stands there, such as the name of a place. */
const LEAST_WHOLE = 3
/** Of a long text, each line and each sentence of so many signs counts by itself. */
const LONG_TEXT = 200
const LEAST_SENTENCE = 24
/** A word of the system for a state, such as `closed_for_good`: it says nothing by itself, and others use it too. */
const STATE = /^[a-z][a-z0-9_]*$/
/** A short number stands in many places by chance. In an object of the answer it counts, together with what stands beside it. */
const SHORT_NUMBER = /^[-+]?[0-9][0-9.,:]{0,4}$/
const PART_OF_WORD = /[\p{L}\p{N}]/u

/** Something stood in the record at this place first. */
export interface PlaceInTime {
  at: string
  runId: string
  number: number
}
/** In one run the numbers say what came first. Of two runs it is the time, and at the same moment nobody knows. */
export const isBefore = (one: PlaceInTime, other: PlaceInTime): boolean => (one.runId === other.runId ? one.number < other.number : one.at < other.at)

const isObject = (value: Json): value is { [name: string]: Json } => typeof value === 'object' && value !== null && !Array.isArray(value)
const isPlain = (value: Json): boolean => typeof value !== 'object' || value === null

/** The values of these fields, wherever they stand in an answer, each once. */
export function valuesOf(answer: Json, fields: readonly string[]): string[] {
  const found = new Set<string>()
  const wanted = new Set(fields)
  const go = (value: Json): void => {
    if (Array.isArray(value)) for (const one of value) go(one)
    else if (isObject(value)) {
      for (const [name, one] of Object.entries(value)) {
        if (wanted.has(name)) for (const text of Array.isArray(one) ? one : [one]) if (typeof text === 'string' || typeof text === 'number') found.add(String(text))
        go(one)
      }
    }
  }
  if (wanted.size > 0) go(answer)
  return [...found]
}

export class Pieces {
  /** By its number: where it stood first, and whether it still counts. */
  private readonly all: Array<{ first: PlaceInTime; counts: boolean }> = []
  private readonly texts = new Map<string, number>()
  private readonly objects = new Map<string, number>()
  /** By their first signs. */
  private readonly beginnings = new Map<string, Set<string>>()

  private add(into: Map<string, number>, piece: string, first: PlaceInTime): boolean {
    const known = into.get(piece)
    if (known === undefined) into.set(piece, this.all.push({ first, counts: true }) - 1)
    else if (isBefore(first, this.all[known]!.first)) this.all[known]!.first = first
    return known === undefined
  }

  private addText(text: string, first: PlaceInTime): void {
    if (text.length < LEAST_WHOLE || STATE.test(text) || SHORT_NUMBER.test(text) || !this.add(this.texts, text, first) || text.length < LEAST_INSIDE) return
    const beginning = text.slice(0, LEAST_INSIDE)
    const those = this.beginnings.get(beginning)
    if (those) those.add(text)
    else this.beginnings.set(beginning, new Set([text]))
  }

  /** `stays`: values that may be kept, such as the numbers of places. */
  addAnswer(answer: Json, stays: ReadonlySet<string>, first: PlaceInTime): void {
    const go = (value: Json): void => {
      if (typeof value === 'string') {
        const text = value.trim()
        if (stays.has(text)) return
        this.addText(text, first)
        if (text.length > LONG_TEXT) for (const part of text.split(/(?<=[.!?])\s+|\s*\n\s*/)) if (part.length >= LEAST_SENTENCE) this.addText(part, first)
      } else if (Array.isArray(value)) for (const one of value) go(one)
      else if (isObject(value)) {
        const plain = Object.values(value).filter((one) => isPlain(one) && one !== null)
        // two numbers beside each other, such as a length and a time, are a copy too when they stand somewhere with the same names
        if (plain.length > 1 && plain.some((one) => !stays.has(String(one)) && typeof one !== 'boolean')) this.add(this.objects, canonicalJson(value), first)
        for (const one of Object.values(value)) go(one)
      }
    }
    go(answer)
  }

  get size(): number {
    return this.all.length
  }

  private inText(text: string, found: Set<number>): void {
    const whole = this.texts.get(text.trim())
    if (whole !== undefined) found.add(whole)
    for (let at = 0; at + LEAST_INSIDE <= text.length; at++) {
      for (const piece of this.beginnings.get(text.slice(at, at + LEAST_INSIDE)) ?? []) {
        if (!text.startsWith(piece, at)) continue
        const [before, after] = [text[at - 1], text[at + piece.length]]
        // "Mill Lane 1" does not stand in "Mill Lane 12"
        if ((before !== undefined && PART_OF_WORD.test(before) && PART_OF_WORD.test(piece[0]!)) || (after !== undefined && PART_OF_WORD.test(after) && PART_OF_WORD.test(piece.at(-1)!))) continue
        found.add(this.texts.get(piece)!)
      }
    }
  }

  /** The numbers of the pieces that stand in a value. */
  in(value: Json): Set<number> {
    const found = new Set<number>()
    const go = (one: Json): void => {
      if (typeof one === 'string') this.inText(one, found)
      else if (Array.isArray(one)) for (const inside of one) go(inside)
      else if (isObject(one)) {
        const object = this.objects.size === 0 ? undefined : this.objects.get(canonicalJson(one))
        if (object !== undefined) found.add(object)
        for (const [name, inside] of Object.entries(one)) {
          this.inText(name, found)
          go(inside)
        }
      }
    }
    if (this.all.length > 0) go(value)
    return found
  }

  /** These stood somewhere in the record already. Those that no answer had brought before that are no copies of it. */
  known(found: Iterable<number>, place: PlaceInTime): void {
    for (const piece of found) if (isBefore(place, this.all[piece]!.first)) this.all[piece]!.counts = false
  }

  counts(found: Iterable<number>): boolean {
    for (const piece of found) if (this.all[piece]!.counts) return true
    return false
  }

  /** The value with null in place of each copy, and whether there was one. */
  without(value: Json): { value: Json; hasLeft: boolean } {
    let hasLeft = false
    const go = (one: Json): Json => {
      if (typeof one === 'string' ? this.counts(this.in(one)) : isObject(one) && this.isCopy(one)) {
        hasLeft = true
        return null
      }
      if (Array.isArray(one)) return one.map(go)
      if (!isObject(one)) return one
      return Object.fromEntries(Object.entries(one).flatMap(([name, inside]) => {
        const names = new Set<number>()
        this.inText(name, names)
        if (!this.counts(names)) return [[name, go(inside)]]
        hasLeft = true
        return []
      }))
    }
    return { value: go(value), hasLeft }
  }

  private isCopy(value: Json): boolean {
    const object = this.objects.get(canonicalJson(value))
    return object !== undefined && this.all[object]!.counts
  }

  /** The places in a value at which an object of an answer stands as it was. A text that quotes one is no such copy. */
  copiesIn(value: Json): Array<Array<string | number>> {
    const found: Array<Array<string | number>> = []
    const go = (one: Json, path: Array<string | number>): void => {
      if (isObject(one) && this.isCopy(one)) found.push(path)
      else if (Array.isArray(one)) one.forEach((inside, index) => go(inside, [...path, index]))
      else if (isObject(one)) for (const [name, inside] of Object.entries(one)) go(inside, [...path, name])
    }
    go(value, [])
    return found
  }
}

/** The value with null at these places. */
export function emptiedAt(value: Json, places: ReadonlyArray<ReadonlyArray<string | number>>): Json {
  const copy = structuredClone(value)
  for (const place of places) {
    if (place.length === 0) return null
    let at: Json = copy
    for (const step of place.slice(0, -1)) at = (at as { [step: string | number]: Json } | null)?.[step] ?? null
    if (typeof at === 'object' && at !== null) (at as { [step: string | number]: Json })[place.at(-1)!] = null
  }
  return copy
}
