/** Three results for each record of the left side: surely the same as one of the right side, somebody should look, or no partner. Pure. */
import type { CleanRecord } from './record.ts'
import { Blocks } from './blocks.ts'
import { compare } from './compare.ts'
import { outcomesOf } from './fields.ts'
import { type Counts, countAll } from './counts.ts'
import { beginWith, learn, type Learned, oddsWith } from './learn.ts'
import { lessonOf, type Lessons } from './teach.ts'

/** From `sure` on a pair is the same thing, and below `look` it is two. In between somebody should look. */
export interface Borders {
  sure: number
  look: number
  /** People have said of enough pairs that another number is no reason to look at them: in these lists somebody types them wrong. */
  number?: 'says_nothing'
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
  /** Of the pairs that people have answered and whose records are both there. */
  answered: SaidNow[]
}

/** Why somebody has to look at a pair, however much agrees. `several`: other records fit as well. `border`: it is only not sure enough. */
export type Doubt = 'form' | 'age' | 'born' | 'number' | 'name' | 'only_name' | 'several' | 'border'
/**
 * These two can be two things by themselves, whatever else agrees: a GmbH and an AG with one name in one house, a father and his son, two names of which no word agrees. A company can
 * change its form or its name and somebody can type a wrong day, so a person looks, and the program never takes such a pair by itself. Null: nothing speaks against it.
 */
function speaksAgainst(pattern: number, learned: Learned, borders: Borders): Doubt | null {
  const { name, kind, born, number } = outcomesOf(pattern)
  if (kind === 'other_form') return 'form'
  if (kind === 'other_age') return 'age'
  if (born === 'other' && isOneKind(learned, 'born')) return 'born'
  if (name === 'other' && number !== 'same') return 'name'
  if (hasOnlyItsName(pattern)) return 'only_name'
  return number === 'other' && borders.number !== 'says_nothing' && isOneKind(learned, 'number') ? 'number' : null
}
/** Null: nobody has to look, because it is surely the same. */
export const doubtOf = (pattern: number, sure: number, learned: Learned, borders: Borders): Doubt | null =>
  speaksAgainst(pattern, learned, borders) ?? (sure < borders.look ? 'several' : sure < borders.sure ? 'border' : null)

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

/** What people have said about pairs, by the places of the records in the lists. */
export interface SaidPairs {
  /** Of records of the left side: this one of the right side is the same thing. */
  same: ReadonlyMap<number, number>
  /** These are other things. */
  apart: ReadonlyMap<number, ReadonlySet<number>>
}
export interface MatchOptions {
  borders?: Borders
  /** What an earlier run has learned: for a few new records, which teach nothing by themselves. */
  learned?: Learned
  said?: SaidPairs
  /** What the answers of people have taught about these lists. Its borders are in `borders` already (`bordersNow`). */
  lessons?: Lessons | null
}

/** What the program would say of a pair that somebody has answered. `result` null: two things, or another record fits better. */
export interface SaidNow { left: number; right: number; sure: number; pattern: number; result: 'same' | 'look' | null }

export function decide(left: readonly CleanRecord[], right: readonly CleanRecord[], { borders = BORDERS, learned: known, said, lessons }: MatchOptions = {}): Matched {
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
  const chances = new Map<number, number>()
  const chanceOf = (pattern: number): number => {
    let chance = chances.get(pattern)
    if (chance === undefined) { const of = final(pattern); chances.set(pattern, (chance = (of.same / (1 + of.neighbours)) * Math.exp(lessonOf(lessons, pattern)))) }
    return chance
  }
  const doubts = new Map<number, boolean>()
  const isNeverSure = (pattern: number): boolean => {
    let never = doubts.get(pattern)
    if (never === undefined) doubts.set(pattern, (never = speaksAgainst(pattern, learned, borders) !== null))
    return never
  }

  /** The best partner of a record, without those that somebody called other things. Null: none is near enough. */
  const bestOf = (at: number, without?: ReadonlySet<number>): FoundPair | null => {
    const from = at === 0 ? 0 : ends[at - 1]!
    let [all, best] = [0, -1]
    for (let pair = from; pair < ends[at]!; pair++) {
      if (without?.has(rights[pair]!)) continue
      const one = chanceOf(patterns[pair]!)
      all += one
      if (best < 0 || one > chanceOf(patterns[best]!)) best = pair
    }
    if (best < 0) return null
    // one thing on the left is at most one on the right, so those that fit take from each other
    const sure = chanceOf(patterns[best]!) / (1 + all)
    if (all / (1 + all) < borders.look) return null
    let others = 0
    for (let pair = from; pair < ends[at]!; pair++) if (pair !== best && !without?.has(rights[pair]!) && chanceOf(patterns[pair]!) / (1 + all) >= 0.05) others++
    return { left: at, right: rights[best]!, sure, result: sure >= borders.sure && !isNeverSure(patterns[best]!) ? 'same' : 'look', pattern: patterns[best]!, others }
  }

  const pairs: FoundPair[] = []
  const answered: SaidNow[] = []
  for (let at = 0; at < left.length; at++) {
    const [partner, apart] = [said?.same.get(at), said?.apart.get(at)]
    if (partner === undefined && apart === undefined) {
      const found = bestOf(at)
      if (found) pairs.push(found)
      continue
    }
    const alone = bestOf(at)
    const now = (other: number): SaidNow => {
      const pattern = compare(left[at]!, right[other]!, counts)
      const chance = chanceOf(pattern)
      return { left: at, right: other, sure: alone?.right === other ? alone.sure : chance / (1 + chance), pattern, result: alone?.right === other ? alone.result : null }
    }
    for (const other of apart ?? []) answered.push(now(other))
    if (partner === undefined) {
      const found = bestOf(at, apart)
      if (found) pairs.push(found)
      continue
    }
    const same = now(partner)
    answered.push(same)
    pairs.push({ left: at, right: partner, sure: same.sure, result: 'same', pattern: same.pattern, others: 0 })
  }
  return { pairs, compared, learned, answered }
}
