/**
 * How much each thing that agrees says, learned from the two lists themselves, without anybody who knows the answer. The method is the one of Fellegi and Sunter (1969), with
 * the weights found by expectation and maximisation as Winkler described it, which is also what the library Splink does. Two things are our own, because the made-up lists
 * showed that they are needed (docs/adr/0056-matching-records.md):
 *
 * - There are three kinds of pairs and not two: the same thing, two strangers, and **neighbours**: a father and his son, two companies of one group in one house. They share the
 *   address, the phone and a part of the name for one reason, so these do not count three times.
 * - How often two strangers share a value is counted in the lists (`counts.ts`), and is not guessed from a sample.
 *
 * What is learned is numbers about fields and holds no value of a record, so it can be kept with the match. Pure.
 */
import type { Counts } from './counts.ts'
import { type Comparison, COMPARISONS, type Outcome, OUTCOMES, readPattern } from './fields.ts'

export type Shares = { [C in Comparison]: Partial<Record<Outcome<C>, number>> }

/** What was learned: of the pairs that are the same, and of neighbours, the share that comes out in each way; of strangers too. */
export interface Learned {
  same: Shares
  neighbours: Shares
  strangers: Shares
  /** So many records of the left side have a partner. */
  partnered: number
  /** So many neighbours a record of the left side has on the right. */
  nearby: number
  /** Learned from so many records of each side. */
  lefts: number
  rights: number
}

/** What we begin with: measured on the made-up lists of five countries (`bench`). A list with few records stays near it. */
const SAME: Shares = {
  name: { same: 0.72, almost: 0.14, within: 0.1, shared: 0.02, other: 0.02 },
  kind: { same: 0.95, other_form: 0.05 },
  address: { same: 0.62, almost: 0.1, many: 0.05, street: 0.04, house: 0.05, code: 0.05, town: 0.04, other: 0.05 },
  phone: { same: 0.72, many: 0.02, line: 0.05, other: 0.21 },
  mail: { same: 0.66, many: 0.01, company: 0.12, person: 0.03, other: 0.18 },
  born: { same: 0.93, almost: 0.04, other: 0.03 },
  number: { same: 0.95, other: 0.05 },
}
const NEIGHBOURS: Shares = {
  name: { same: 0.03, almost: 0.03, within: 0.14, shared: 0.45, other: 0.35 },
  kind: { same: 0.55, other_form: 0.45 },
  address: { same: 0.6, almost: 0.05, many: 0.1, street: 0.06, house: 0.01, code: 0.08, town: 0.08, other: 0.02 },
  phone: { same: 0.3, many: 0.05, line: 0.2, other: 0.45 },
  mail: { same: 0.05, many: 0.02, company: 0.3, person: 0.01, other: 0.62 },
  born: { same: 0.01, almost: 0.01, other: 0.98 },
  number: { same: 0.02, other: 0.98 },
}
/** "jun." on one side alone, or on one and "sen." on the other: too rare to learn. Against two strangers. */
const AGES = { same: { one_age: 0.25, other_age: 0.01 }, neighbours: { one_age: 4, other_age: 20 } } as const
/** In so many ways two strangers can come near to each other's name, for each way in which they can be the same. */
const WAYS: Partial<Record<Outcome<'name'>, number>> = { same: 1, almost: 3, within: 2, shared: 4 }

/** One thing has another name, or a name in which both have words of their own, this seldom. More than that, and it would be neighbours who are taken for one. */
const MOST: Partial<Record<Comparison, Record<string, number>>> = { name: { shared: 0.02, other: 0.02 }, kind: { other_form: 0.05 } }
/** One record of thirty has a neighbour on the other side, or more. */
const LEAST_NEARBY = 0.03
/** So many pairs weighs what we begin with, and a part of the shorter list on top. What neighbours share is seen in few pairs, so it gives way later. */
const BEGIN = { same: 60, neighbours: 300, partnered: 10 } as const
const ROUNDS = 40
const ENOUGH = 1e-4

/**
 * Two companies beside each other with one name have two forms, a GmbH and an AG, and nearly never one. Two branches of a company have both the same, and then two addresses. The
 * comparisons know nothing of each other, so it is said here, as two to the power of it.
 */
const TWO_WITH_ONE_NAME = { inOneHouse: -10, elsewhere: -4 } as const
const [SAME_NAME, SAME_FORM]: [number, number] = [OUTCOMES.name.indexOf('same'), OUTCOMES.kind.indexOf('same')]
const IN_ONE_HOUSE: readonly number[] = (['same', 'almost', 'many'] as const).map((outcome) => OUTCOMES.address.indexOf(outcome))

/**
 * In short lists nearly all that agrees belongs to the pairs that are the same, so what is counted there says too much about strangers. Each share begins with the one of long lists, and that
 * one weighs so many pairs: 300 records and 300 are 90,000.
 */
const BY_CHANCE = {
  phones: [2e-5, 1e5], lines: [5e-5, 1e5], mails: [2e-5, 1e5], companies: [5e-5, 1e5], persons: [2e-5, 1e5], houses: [5e-5, 1e5], doors: [2e-4, 2e4], streets: [2e-4, 2e4], codes: [2e-3, 2e3], towns: [1e-2, 1e3], days: [5e-5, 1e5], numbers: [1e-6, 1e5],
} as const

const entries = <T extends object>(of: T): Array<[keyof T, T[keyof T]]> => Object.entries(of) as Array<[keyof T, T[keyof T]]>

/** What two strangers share, counted in the lists. */
function strangersOf(counts: Counts): Shares {
  const { lefts, rights } = counts
  const least = 1 / (4 * Math.max(1, lefts) * Math.max(1, rights))
  const of = (kind: keyof typeof BY_CHANCE) => {
    const [share, weight] = BY_CHANCE[kind]
    const { few, many } = counts[kind].shares(lefts, rights)
    const pairs = lefts * rights
    return { few: (few * pairs + share * weight) / (pairs + weight), many: (many * pairs) / (pairs + weight) }
  }
  const rest = <T extends Record<string, number>>(shares: T): T & { other: number } => {
    const known = Object.fromEntries(entries(shares).map(([name, share]) => [name, Math.max(least, share as number)])) as T
    return { ...known, other: Math.max(0.01, 1 - Object.values(known).reduce((sum, share) => sum + share, 0)) }
  }
  const [phones, lines, mails, companies, persons, houses, doors, streets, codes, towns, days, numbers] = [of('phones'), of('lines'), of('mails'), of('companies'), of('persons'), of('houses'), of('doors'), of('streets'), of('codes'), of('towns'), of('days'), of('numbers')]
  const sameForm = counts.forms.shares(1, 1)
  const withForm = counts.forms.total(0) * counts.forms.total(1)
  const inHouse = houses.few + houses.many
  const inStreet = streets.few + streets.many
  const inCode = codes.few + codes.many
  const inTown = towns.few + towns.many
  return {
    name: { other: 1 },
    kind: withForm === 0 ? { same: 0.4, other_form: 0.6 } : { same: Math.max(0.05, Math.min(0.95, (sameForm.few + sameForm.many) / withForm)), other_form: Math.max(0.05, Math.min(0.95, 1 - (sameForm.few + sameForm.many) / withForm)) },
    address: rest({ same: houses.few, almost: 2 * houses.few, many: houses.many, street: Math.max(inStreet - inHouse, houses.few), house: doors.few + doors.many, code: Math.max(inCode - inStreet, inCode / 2), town: Math.max(inTown - inCode, inTown / 2) }),
    phone: rest({ same: phones.few, many: phones.many, line: Math.max(lines.few - phones.few, phones.few) }),
    mail: rest({ same: mails.few, many: mails.many, company: Math.max(companies.few - mails.few, mails.few), person: Math.max(persons.few - mails.few, mails.few) }),
    born: rest({ same: days.few + days.many, almost: 4 * (days.few + days.many) }),
    number: rest({ same: numbers.few + numbers.many }),
  }
}

export const beginWith = (counts: Counts): Learned => ({ same: SAME, neighbours: NEIGHBOURS, strangers: strangersOf(counts), partnered: 0.5, nearby: 0.1, lefts: counts.lefts, rights: counts.rights })

/** What the outcome of one comparison says for "the same" and for "neighbours", each against two strangers. Two to the power of it. */
export function weightOf(learned: Learned, comparison: Comparison, outcome: string, bits: number): { same: number; neighbours: number } {
  if (outcome === 'none') return { same: 0, neighbours: 0 }
  if (outcome === 'one_age' || outcome === 'other_age') return { same: Math.log2(AGES.same[outcome]), neighbours: Math.log2(AGES.neighbours[outcome]) }
  const [same, neighbours] = [(learned.same[comparison] as Record<string, number>)[outcome]!, (learned.neighbours[comparison] as Record<string, number>)[outcome]!]
  const ways = comparison === 'name' ? WAYS[outcome as Outcome<'name'>] : undefined
  const strangers = ways === undefined ? (learned.strangers[comparison] as Record<string, number>)[outcome]! : ways * 2 ** -bits
  return { same: Math.log2(same / strangers), neighbours: Math.log2(neighbours / strangers) }
}

/** The odds that a pair with this pattern is the same thing, and not two strangers or two neighbours. */
export function oddsWith(learned: Learned): (pattern: number) => { same: number; neighbours: number } {
  const levels: number[] = []
  // each outcome is worked out once
  const known = COMPARISONS.map((comparison) => OUTCOMES[comparison].map((outcome) => (comparison === 'name' ? null : weightOf(learned, comparison, outcome, 0))))
  return (pattern) => {
    const bits = readPattern(pattern, levels)
    let [same, neighbours] = [Math.log2(learned.partnered / Math.max(1, learned.rights)), Math.log2(learned.nearby / Math.max(1, learned.rights))]
    for (let at = 0; at < COMPARISONS.length; at++) {
      const weight = known[at]![levels[at]!] ?? weightOf(learned, 'name', OUTCOMES.name[levels[at]!]!, bits)
      same += weight.same
      neighbours += weight.neighbours
    }
    if (levels[0] === SAME_NAME && levels[1] === SAME_FORM) neighbours += IN_ONE_HOUSE.includes(levels[2]!) ? TWO_WITH_ONE_NAME.inOneHouse : TWO_WITH_ONE_NAME.elsewhere
    return { same: 2 ** Math.min(200, same), neighbours: 2 ** Math.min(200, neighbours) }
  }
}

/** From the patterns of all pairs that were compared, with how many pairs have each. */
export function learn(counts: Counts, patterns: ReadonlyMap<number, number>): Learned {
  let learned = beginWith(counts)
  const least = Math.min(counts.lefts, counts.rights)
  const weights = { same: BEGIN.same + 0.05 * least, neighbours: BEGIN.neighbours + 0.25 * least }
  const levels: number[] = []
  for (let round = 0; round < ROUNDS; round++) {
    const sums = { same: emptySums(), neighbours: emptySums() }
    let [same, near] = [0, 0]
    const odds = oddsWith(learned)
    for (const [pattern, count] of patterns) {
      const of = odds(pattern)
      const all = 1 + of.same + of.neighbours
      const shares = { same: (of.same / all) * count, neighbours: (of.neighbours / all) * count }
      same += shares.same
      near += shares.neighbours
      readPattern(pattern, levels)
      for (let at = 0; at < COMPARISONS.length; at++) {
        sums.same[at]![levels[at]!]! += shares.same
        sums.neighbours[at]![levels[at]!]! += shares.neighbours
      }
    }
    const next: Learned = {
      ...learned,
      same: atMost(sharesOf(sums.same, SAME, weights.same)), neighbours: sharesOf(sums.neighbours, NEIGHBOURS, weights.neighbours),
      partnered: Math.min(0.999, (same + 0.5 * BEGIN.partnered) / (counts.lefts + BEGIN.partnered)), nearby: Math.max(LEAST_NEARBY, (near + 0.1 * BEGIN.partnered) / (counts.lefts + BEGIN.partnered)),
    }
    const moved = Math.max(...COMPARISONS.flatMap((one) => entries(next.same[one]).map(([outcome, share]) => Math.abs((share as number) - (learned.same[one] as Record<string, number>)[outcome as string]!))))
    learned = next
    if (moved < ENOUGH) break
  }
  return learned
}

function atMost(shares: Shares): Shares {
  const all = { ...shares } as Record<Comparison, Record<string, number>>
  for (const [comparison, most] of entries(MOST) as Array<[Comparison, Record<string, number>]>) {
    const of = { ...all[comparison] }
    for (const [outcome, share] of Object.entries(most)) of[outcome] = Math.min(share, of[outcome]!)
    const free = Object.keys(of).filter((outcome) => !(outcome in most))
    const rest = 1 - Object.keys(most).reduce((sum, outcome) => sum + of[outcome]!, 0)
    const sum = free.reduce((total, outcome) => total + of[outcome]!, 0)
    for (const outcome of free) of[outcome] = (of[outcome]! / sum) * rest
    all[comparison] = of
  }
  return all as Shares
}
const emptySums = (): number[][] => COMPARISONS.map((comparison) => OUTCOMES[comparison].map(() => 0))
function sharesOf(sums: readonly number[][], begin: Shares, weight: number): Shares {
  return Object.fromEntries(COMPARISONS.map((comparison, at) => {
    const from = begin[comparison] as Record<string, number>
    const seen = OUTCOMES[comparison].map((outcome, level) => [outcome as string, sums[at]![level]!] as const).filter(([outcome]) => outcome in from)
    const all = seen.reduce((sum, [, count]) => sum + count, 0) + weight
    return [comparison, Object.fromEntries(seen.map(([outcome, count]) => [outcome, (count + weight * from[outcome]!) / all]))]
  })) as Shares
}
