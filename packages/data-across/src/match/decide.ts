/** Three results for each record of the left side: surely the same as one of the right side, somebody should look, or no partner. Pure. */
import type { CleanRecord } from './record.ts'
import { Blocks } from './blocks.ts'
import { compare } from './compare.ts'
import { outcomesOf } from './fields.ts'
import { type Counts, countAll } from './counts.ts'
import { beginWith, learn, type Learned, oddsWith } from './learn.ts'

/** From `sure` on a pair is the same thing, and below `look` it is two. In between somebody should look. */
export interface Borders {
  sure: number
  look: number
}
/** Measured on the made-up lists (`bench`): of 100 pairs at 0.92 and more, 99 are right. */
export const BORDERS: Borders = { sure: 0.92, look: 0.6 }

export interface FoundPair {
  /** Their places in the lists. */
  left: number
  right: number
  /** Between 0 and 1: how sure it is that they are the same thing. */
  sure: number
  result: 'same' | 'look'
  /** What agrees and what does not (`fields.ts`). */
  pattern: number
  /** So many others of the right side fit nearly as well. */
  others: number
}
export interface Matched {
  /** At most one for each record of the left side: the best. */
  pairs: FoundPair[]
  /** Pairs that were compared. */
  compared: number
  learned: Learned
}

/**
 * These two are two things by themselves, whatever else agrees: a GmbH and an AG with one name in one house, a father and his son, two names of which no word agrees. A company can
 * change its form or its name and somebody can type a wrong day, so a person looks, and the program never takes such a pair by itself.
 */
function speaksAgainst(pattern: number, learned: Learned): boolean {
  const { name, kind, born, number } = outcomesOf(pattern)
  return kind === 'other_form' || kind === 'other_age' || (born === 'other' && isOneKind(learned, 'born')) || (number === 'other' && isOneKind(learned, 'number')) || (name === 'other' && number !== 'same')
}

/**
 * Whether two numbers that differ say anything. Somebody can compare the number of a customer with the one for taxes, or two that are written in other ways: then they differ in nearly every
 * pair in which all the rest agrees, and that is no reason to look at every one of them.
 */
const isOneKind = ({ same }: Learned, comparison: 'born' | 'number'): boolean => same[comparison].same! >= 0.5

/**
 * Nothing but the name agrees. A rare name makes a pair likely, but whoever may write a record in one of the systems, such as a customer in a portal, can give it the name of
 * another company. So a person looks at it.
 */
function hasOnlyItsName(pattern: number): boolean {
  const { address, phone, mail, born, number } = outcomesOf(pattern)
  const isSilent = (outcome: string): boolean => outcome === 'none' || outcome === 'other'
  return [address, phone, mail, born, number].every(isSilent)
}

/** A pair that is so unlikely at the beginning is not looked at again. */
const HOPELESS = 2 ** -14

export interface MatchOptions {
  borders?: Borders
  /** What an earlier run has learned: for a few new records, which teach nothing by themselves. */
  learned?: Learned
}

export function decide(left: readonly CleanRecord[], right: readonly CleanRecord[], { borders = BORDERS, learned: known }: MatchOptions = {}): Matched {
  const counts: Counts = countAll(left, right)
  const begin = known ?? beginWith(counts)
  const odds = oddsWith(begin)
  const blocks = new Blocks(right, counts)
  /** Of each record of the left side, the pairs that are not hopeless, one behind the other. */
  const [rights, patterns, ends]: [number[], number[], Int32Array] = [[], [], new Int32Array(left.length)]
  const kept = new Map<number, number>()
  const isHopeless = new Map<number, boolean>()
  let compared = 0
  for (let at = 0; at < left.length; at++) {
    const record = left[at]!
    blocks.candidates(record, (other) => {
      compared++
      const pattern = compare(record, right[other]!, counts)
      let hopeless = isHopeless.get(pattern)
      if (hopeless === undefined) isHopeless.set(pattern, (hopeless = odds(pattern).same < HOPELESS))
      if (hopeless) return
      rights.push(other)
      patterns.push(pattern)
      kept.set(pattern, (kept.get(pattern) ?? 0) + 1)
    })
    ends[at] = rights.length
  }
  const learned = known ?? learn(counts, kept)
  const final = oddsWith(learned)
  // against strangers and neighbours together
  const chance = new Map([...kept.keys()].map((pattern) => { const of = final(pattern); return [pattern, of.same / (1 + of.neighbours)] as const }))
  const pairs: FoundPair[] = []
  const neverSure = new Map([...kept.keys()].map((pattern) => [pattern, speaksAgainst(pattern, learned) || hasOnlyItsName(pattern)] as const))
  for (let at = 0; at < left.length; at++) {
    let [all, best, second] = [0, -1, 0]
    for (let pair = at === 0 ? 0 : ends[at - 1]!; pair < ends[at]!; pair++) {
      const one = chance.get(patterns[pair]!)!
      all += one
      if (best < 0 || one > chance.get(patterns[best]!)!) [second, best] = [best < 0 ? 0 : chance.get(patterns[best]!)!, pair]
      else if (one > second) second = one
    }
    if (best < 0) continue
    // one thing on the left is at most one on the right, so those that fit take from each other
    const sure = chance.get(patterns[best]!)! / (1 + all)
    if (all / (1 + all) < borders.look) continue
    let others = 0
    for (let pair = at === 0 ? 0 : ends[at - 1]!; pair < ends[at]!; pair++) if (pair !== best && chance.get(patterns[pair]!)! / (1 + all) >= 0.05) others++
    pairs.push({ left: at, right: rights[best]!, sure, result: sure >= borders.sure && !neverSure.get(patterns[best]!) ? 'same' : 'look', pattern: patterns[best]!, others })
  }
  return { pairs, compared, learned }
}
