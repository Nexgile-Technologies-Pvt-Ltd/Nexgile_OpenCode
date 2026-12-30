/**
 * What the made-up stores of vectors have in common: rows with vectors, how near two of them are, and which words stand in a text. How a question is
 * written, and what is wrong with one, says the file of each store. What they refuse was seen at the programs themselves on 28 December 2026, as far
 * as there is one that runs on a machine.
 */
export type Json = string | number | boolean | null | Json[] | { [name: string]: Json }
export type Fields = Record<string, any>

export interface Row {
  id: string
  values: Fields
  vectors: Record<string, number[]>
}

export type Way = 'cosine' | 'dot' | 'euclid'

export function between(a: readonly number[], b: readonly number[], way: Way): number {
  let [dot, longA, longB, far] = [0, 0, 0, 0]
  for (let at = 0; at < a.length; at++) {
    const [x, y] = [a[at]!, b[at]!]
    dot += x * y
    longA += x * x
    longB += y * y
    far += (x - y) ** 2
  }
  return way === 'cosine' ? dot / (Math.sqrt(longA * longB) || 1) : way === 'dot' ? dot : far
}

/** Those that fit, the nearest first. `near`: the cosine, the product, or the square of the way between them. */
export function nearest(rows: Iterable<Row>, { name, vector, most, way = 'cosine', fits }: { name: string; vector: readonly number[]; most: number; way?: Way; fits(row: Row): boolean }): Array<{ row: Row; near: number }> {
  const all: Array<{ row: Row; near: number }> = []
  for (const row of rows) if (row.vectors[name] !== undefined && fits(row)) all.push({ row, near: between(row.vectors[name], vector, way) })
  return all.sort((a, b) => (way === 'euclid' ? a.near - b.near : b.near - a.near)).slice(0, most)
}

export const wordsOf = (text: unknown): string[] => String(text ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

/** Those with at least one of the words, the ones with the rarest of them first. `known`: the words of rows that are asked for again and again. */
export function byWords(rows: Iterable<Row>, { fields, query, most, fits, known = new WeakMap() }: { fields: readonly string[]; query: string; most: number; fits(row: Row): boolean; known?: WeakMap<Row, Set<string>> }): Array<{ row: Row; score: number }> {
  const all = [...rows].map((row) => {
    const has = known.get(row) ?? new Set(fields.flatMap((name) => wordsOf(row.values[name])))
    known.set(row, has)
    return { row, has }
  })
  const asked = [...new Set(wordsOf(query))].map((word) => ({ word, weight: Math.log(1 + all.length / (1 + all.filter(({ has }) => has.has(word)).length)) }))
  return all
    .filter(({ row }) => fits(row))
    .map(({ row, has }) => ({ row, score: asked.reduce((sum, { word, weight }) => sum + (has.has(word) ? weight : 0), 0) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, most)
}

/** `metadata.source` out of `{ metadata: { source: 'a' } }`. */
export const valueAt = (values: unknown, name: string): unknown => name.split('.').reduce<unknown>((inner, step) => (typeof inner === 'object' && inner !== null ? (inner as Fields)[step] : undefined), values)
export const listOf = (value: unknown): unknown[] => (value === undefined || value === null ? [] : Array.isArray(value) ? value : [value])

export const isVector = (value: unknown, size?: number): value is number[] => Array.isArray(value) && value.every((one) => typeof one === 'number' && Number.isFinite(one)) && (size === undefined || value.length === size)
export const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Only these names, or a complaint about the first other one. */
export function otherThan(value: Fields, known: readonly string[]): string | undefined {
  return Object.keys(value).find((name) => !known.includes(name))
}

/** Compares two values of one kind. Undefined: they are none. */
export function compared(a: unknown, b: unknown): number | undefined {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0
  return undefined
}
export const moment = (value: unknown): number => (typeof value === 'string' ? Date.parse(value) : Number.NaN)

/** Cuts a text of a language into its pieces. `rules`: each with a name, the first that fits is taken; a rule without a name is left out. */
export function piecesOf(text: string, rules: ReadonlyArray<readonly [string, RegExp]>, refuse: (at: number) => Error): Array<{ kind: string; text: string }> {
  const pieces: Array<{ kind: string; text: string }> = []
  for (let at = 0; at < text.length; ) {
    const found = rules.map(([kind, rule]) => ({ kind, text: new RegExp(rule.source, `${rule.flags.replace(/[gy]/g, '')}y`).exec(text.slice(at))?.[0] })).find((one) => one.text !== undefined && one.text !== '')
    if (!found) throw refuse(at)
    if (found.kind !== '') pieces.push({ kind: found.kind, text: found.text! })
    at += found.text!.length
  }
  return pieces
}

/** Goes through the pieces of a text one by one. */
export class Reader {
  private at = 0
  constructor(private readonly pieces: ReadonlyArray<{ kind: string; text: string }>, readonly refuse: (what: string) => Error) {}
  get next(): { kind: string; text: string } | undefined {
    return this.pieces[this.at]
  }
  /** The one behind the next. */
  get later(): { kind: string; text: string } | undefined {
    return this.pieces[this.at + 1]
  }
  /** The next ones as they stand there. */
  following(count: number): string[] {
    return this.pieces.slice(this.at, this.at + count).map(({ text }) => text)
  }
  get place(): number {
    return this.at
  }
  /** What was read since that place. */
  since(place: number): string {
    return this.pieces.slice(place, this.at).map(({ text }) => text).join('')
  }
  is(text: string): boolean {
    return this.next?.text.toLowerCase() === text.toLowerCase() && this.next.kind !== 'text'
  }
  take(text: string): boolean {
    const isIt = this.is(text)
    if (isIt) this.at++
    return isIt
  }
  need(text: string): void {
    if (!this.take(text)) throw this.refuse(`"${text}" is missing before "${this.next?.text ?? 'the end'}"`)
  }
  kind(kind: string): string {
    const { next } = this
    if (next?.kind !== kind) throw this.refuse(`a ${kind} is missing before "${next?.text ?? 'the end'}"`)
    this.at++
    return next.text
  }
  end(): void {
    if (this.next) throw this.refuse(`"${this.next.text}" is too much`)
  }
}
