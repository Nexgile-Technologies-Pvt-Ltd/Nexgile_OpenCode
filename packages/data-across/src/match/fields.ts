/** What two records are compared by, and how each of it can come out. The names stand in the map and in what is kept of a pair, so they stay. Pure. */

/** In this order in a row: the key of the record first, then these. */
export const FIELDS = ['name', 'street', 'postalCode', 'town', 'country', 'phone', 'mail', 'born', 'number'] as const
export type Field = (typeof FIELDS)[number]

/** The key of the record in its source, and its fields as the source wrote them. Null: empty, or the source has none. */
export type MatchRow = readonly [key: string, ...fields: Array<string | null>]

/**
 * How each comparison can come out. The first one is "nothing to compare", which says nothing for or against a pair.
 * - `name`: all words are the same; all with a slip, an initial or a short name; one of them has more words; some are the same and each has others; none is the same.
 * - `kind`: the form of a company (GmbH, AG), and "jun." and "sen." of people.
 * - `address`: the same house; the same with a slip; a house in which many are; the same street; the same street and number, and one of both has no town; the same postal code; the same town.
 * - `phone`: the same; the same that many have; another extension of the same line.
 * - `mail`: the same; the same that many have; another person at the same company; the same person at another provider.
 */
export const OUTCOMES = {
  name: ['none', 'same', 'almost', 'within', 'shared', 'other'],
  kind: ['none', 'same', 'one_age', 'other_form', 'other_age'],
  address: ['none', 'same', 'almost', 'many', 'street', 'house', 'code', 'town', 'other'],
  phone: ['none', 'same', 'many', 'line', 'other'],
  mail: ['none', 'same', 'many', 'company', 'person', 'other'],
  born: ['none', 'same', 'almost', 'other'],
  number: ['none', 'same', 'other'],
} as const
export const COMPARISONS = ['name', 'kind', 'address', 'phone', 'mail', 'born', 'number'] as const
export type Comparison = (typeof COMPARISONS)[number]
export type Outcome<C extends Comparison = Comparison> = (typeof OUTCOMES)[C][number]
/** How a pair came out: what agrees and what does not. It holds no value of a record. */
export type Outcomes = { [C in Comparison]: Outcome<C> }

/** How rare the words are that two names share, from 0 to 31: each step is twice as rare. */
export const MOST_BITS = 31

/** All outcomes of a pair, and how rare the name is, as one number: a place for each comparison. */
const PLACES = COMPARISONS.map((one) => OUTCOMES[one].length)
export const PATTERNS = PLACES.reduce((all, size) => all * size, MOST_BITS + 1)
export function patternOf(levels: ArrayLike<number>, bits: number): number {
  let pattern = Math.max(0, Math.min(MOST_BITS, Math.round(bits)))
  for (let at = 0; at < PLACES.length; at++) pattern = pattern * PLACES[at]! + levels[at]!
  return pattern
}
/** Back into the levels, in the order of `COMPARISONS`. The bits are returned. */
export function readPattern(pattern: number, into: number[]): number {
  for (let at = PLACES.length - 1; at >= 0; at--) {
    into[at] = pattern % PLACES[at]!
    pattern = Math.floor(pattern / PLACES[at]!)
  }
  return pattern
}
export function outcomesOf(pattern: number): Outcomes {
  const levels: number[] = []
  readPattern(pattern, levels)
  return Object.fromEntries(COMPARISONS.map((one, at) => [one, OUTCOMES[one][levels[at]!]])) as Outcomes
}
