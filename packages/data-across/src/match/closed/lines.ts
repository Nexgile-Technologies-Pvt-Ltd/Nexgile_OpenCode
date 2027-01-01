/**
 * How two lists go into the closed process, and how the pairs come out of it: one value of JSON on each line, the head first. No row of a list comes out again, only the keys of pairs,
 * how sure each is, and numbers.
 */
import type { Borders } from '../decide.ts'
import type { MatchRow } from '../fields.ts'
import type { Learned } from '../learn.ts'
import type { Lessons, Said } from '../teach.ts'

/** Rows that wait to be given to a closed process. They lie here as bytes, in which nobody looks, and one list of 200,000 takes about 30 MB. */
export class RowsForMatch {
  readonly pieces: Uint8Array[] = []
  count = 0
  bytes = 0

  add(rows: ReadonlyArray<ReadonlyArray<string | null>>): void {
    if (rows.length === 0) return
    const piece = new TextEncoder().encode(`${rows.map((row) => JSON.stringify(row)).join('\n')}\n`)
    this.pieces.push(piece)
    this.count += rows.length
    this.bytes += piece.length
  }
  /** Written over with zeros, so that no later part of this program finds them in its memory. */
  forget(): void {
    for (const piece of this.pieces.splice(0)) piece.fill(0)
    this.count = this.bytes = 0
  }
}

export interface GivenHead {
  lefts: number
  rights: number
  borders: Borders
  /** What an earlier match of these lists has learned. Without it, it is learned from these rows. */
  learned: Learned | null
  /** What the answers of people have taught about these lists. */
  lessons: Lessons | null
  said: readonly SaidOfPair[]
}
/** What somebody has said about two records, by their keys. Of two partners of one record the last one counts. */
export type SaidOfPair = readonly [left: string, right: string, said: Said]
/** What the program would say of them by itself. `result` null: two things, or another record fits better. */
export interface AnsweredPair { left: string; right: string; sure: number; pattern: number; result: 'same' | 'look' | null }

/** What a match says beside its pairs. Only numbers, no value of a record. */
export interface MatchNumbers {
  /** Records of each side that have a key of their own. */
  lefts: number
  rights: number
  /** Records without a key, and those whose key another one has too. They take no part, because nobody could find them again. */
  without: { lefts: number; rights: number }
  same: number
  look: number
  none: number
  compared: number
  ms: number
}
export interface MatchedPair {
  left: string
  right: string
  /** Between 0 and 1. */
  sure: number
  result: 'same' | 'look'
  /** What agrees and what does not: `outcomesOf` reads it. */
  pattern: number
  /** So many others of the right side fit nearly as well. */
  others: number
}
export interface MatchAnswer {
  numbers: MatchNumbers
  learned: Learned
  pairs: MatchedPair[]
  /** Of the pairs that people have answered, those whose two records are both there. */
  answered: AnsweredPair[]
}

export function givenOf(head: GivenHead, left: RowsForMatch, right: RowsForMatch): Uint8Array {
  const first = new TextEncoder().encode(`${JSON.stringify(head)}\n`)
  const all = new Uint8Array(first.length + left.bytes + right.bytes)
  let at = 0
  for (const piece of [first, ...left.pieces, ...right.pieces]) {
    all.set(piece, at)
    at += piece.length
  }
  return all
}

const LINE_END = 0x0a
/** One line after the other, so that the whole never lies there as a text beside its bytes. */
export function* linesOf(bytes: Uint8Array): Generator<unknown> {
  const letters = new TextDecoder()
  for (let at = 0; at < bytes.length; ) {
    const end = bytes.indexOf(LINE_END, at)
    yield JSON.parse(letters.decode(bytes.subarray(at, end < 0 ? bytes.length : end)))
    at = end < 0 ? bytes.length : end + 1
  }
}

type PairLine = [left: string, right: string, sure: number, isSame: 0 | 1, pattern: number, others: number]
export const pairLine = ({ left, right, sure, result, pattern, others }: MatchedPair): string => JSON.stringify([left, right, Math.round(sure * 1e4) / 1e4, result === 'same' ? 1 : 0, pattern, others] satisfies PairLine)

export function answerOf(said: string): MatchAnswer {
  const end = said.indexOf('\n')
  const { numbers, learned, answered } = JSON.parse(said.slice(0, end < 0 ? undefined : end)) as Omit<MatchAnswer, 'pairs'>
  const pairs: MatchedPair[] = []
  for (let at = end < 0 ? said.length : end + 1; at < said.length; ) {
    const next = said.indexOf('\n', at)
    const [left, right, sure, isSame, pattern, others] = JSON.parse(said.slice(at, next < 0 ? undefined : next)) as PairLine
    pairs.push({ left, right, sure, result: isSame === 1 ? 'same' : 'look', pattern, others })
    at = next < 0 ? said.length : next + 1
  }
  if (pairs.length !== numbers.same + numbers.look) throw new Error('The match ended before it had said everything.')
  return { numbers, learned, answered, pairs }
}
