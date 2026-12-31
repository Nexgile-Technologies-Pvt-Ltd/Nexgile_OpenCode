/**
 * The order of what a search has found, by the settings of a knowledge base (KBS-4): how well a part fits, as a number from 0 to 1; which parts
 * say the same as a better one; and how a second model's order is counted together with the first one. Pure: docs/agents/search.md says why.
 */
import { wordsOf } from '@nexgile/agent-spec/documents'
import { type Aged, bestAndNewest, type Weighed } from './age.ts'
import { codesOf } from './codes.ts'

/**
 * What the likeness of two texts means for one model: `from` and below, they have nothing to do with each other; `to` and above, the one answers
 * the other; and from `alike` on, two parts of documents say the same. Each model has its own numbers, and somebody has to measure them.
 */
export interface Scale {
  from: number
  to: number
  alike: number
}
/** For a model that nobody has measured: its likeness as it is. */
export const UNKNOWN_SCALE: Scale = { from: 0, to: 1, alike: 0.8 }

const within = (value: number): number => Math.max(0, Math.min(1, value))

export interface Fits {
  /** How much of the telling words of the question it has, a rare one counted for more: 0 to 1. */
  share: number
  /** Null: its meaning was not compared. */
  likeness: number | null
}

/** `weight`: 0, only words count; 1, only the meaning; 0.5, each counts in full. In between, the one that weighs less counts for less. */
export function scoreOf({ share, likeness }: Fits, weight: number, { from, to }: Scale): number {
  const meaning = likeness === null ? 0 : within((likeness - from) / (to - from)) * Math.min(1, 2 * weight)
  const words = within(share) * Math.min(1, 2 * (1 - weight))
  // either of the two is enough, and both together are more than each: a rule in other words, and the name of a thing in the same ones
  return 1 - (1 - meaning) * (1 - words)
}

/** For how much of its lead the second order can make up: low, so that the first places of both lists say the most. */
const SECOND_CONSTANT = 10

/** The two orders count the same. `scores`: of the second one, for the first of the parts; the others stay behind them. */
export function withSecondOrder<T>(first: readonly T[], scores: readonly number[]): T[] {
  const second = scores.map((score, at) => ({ score, at })).sort((a, b) => b.score - a.score || a.at - b.at)
  const places = new Array<number>(scores.length)
  second.forEach(({ at }, place) => (places[at] = place + 1))
  const read = first.slice(0, scores.length).map((one, at) => ({ one, at, sum: 1 / (SECOND_CONSTANT + at + 1) + 1 / (SECOND_CONSTANT + places[at]!) }))
  return [...read.sort((a, b) => b.sum - a.sum || a.at - b.at).map(({ one }) => one), ...first.slice(scores.length)]
}

/**
 * The age of the documents over an order that is there already. The place says how well a part fits, also after a second model has made it: the first place is
 * worth the highest score. `weighs` says nothing of a part whose age does not count.
 */
export function byAge<T extends { score: number; isFirst: boolean }>(ordered: readonly T[], weighs: (one: T) => Weighed | null): Array<T & { aged?: Aged }> {
  const fits = ordered.map(({ score }) => score).sort((a, b) => b - a)
  const weighed = ordered.map((one, at) => {
    const its = weighs(one)
    return its ? { ...one, score: fits[at]! * its.weight, aged: { ...its, fits: fits[at]!, place: at + 1, isFirst: one.isFirst } } : { ...one, score: fits[at]! }
  })
  return weighed.sort(bestAndNewest)
}

/** One with another number says something else: 14 days is not 30 days, however alike the sentences are. */
const numbersIn = (text: string): string => [...new Set([...(text.match(/\p{N}+(?:[.,]\p{N}+)*/gu) ?? []), ...codesOf(text)])].sort().join(' ')
const OTHER_NUMBERS = 0.5
/** Without vectors: from so many words in common on, two parts begin to say the same. */
const ALIKE_WORDS = 0.5

export interface Comparable {
  text: string
  /** Null: there is none, and the words are compared. */
  vector: Float32Array | null
}

/** Makes ready what is compared many times. `from`: `Scale.alike`. Between 0, something else, and 1, the very same. */
export function samenessOf(parts: readonly Comparable[], from: number): (one: number, other: number) => number {
  const numbers = parts.map(({ text }) => numbersIn(text))
  const words = parts.map(({ text }) => new Set(wordsOf(text)))
  return (one, other) => {
    const [a, b] = [parts[one]!, parts[other]!]
    let same: number
    if (a.vector && b.vector) {
      let likeness = 0
      for (let i = 0; i < Math.min(a.vector.length, b.vector.length); i++) likeness += a.vector[i]! * b.vector[i]!
      same = within((likeness - from) / (1 - from))
    } else {
      const shared = [...words[one]!].filter((word) => words[other]!.has(word)).length
      const all = words[one]!.size + words[other]!.size - shared
      same = all === 0 ? 0 : within((shared / all - ALIKE_WORDS) / (1 - ALIKE_WORDS))
    }
    return numbers[one] === numbers[other] ? same : same * OTHER_NUMBERS
  }
}

/**
 * Maximal marginal relevance: the next part is always the one that fits best and says least of what stands above it already. `fits`: how well each
 * fits, the best first. Gives the places of the parts in their new order, `most` of them at the most.
 */
export function notTwice(fits: readonly number[], sameness: (one: number, other: number) => number, most: number): number[] {
  const left = fits.map((_, at) => at)
  const chosen: number[] = []
  const said = fits.map(() => 0)
  while (left.length > 0 && chosen.length < most) {
    let next = 0
    for (let i = 1; i < left.length; i++) if (fits[left[i]!]! - said[left[i]!]! > fits[left[next]!]! - said[left[next]!]!) next = i
    const [at] = left.splice(next, 1)
    chosen.push(at!)
    for (const other of left) said[other] = Math.max(said[other]!, sameness(at!, other))
  }
  return chosen
}
