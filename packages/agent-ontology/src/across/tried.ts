/** Tries rules on the keys of two sides and counts what meets. */
import { costOf } from './candidates.ts'
import { keyBy, type SideRule } from './rule.ts'

/** The texts of the columns of one key, as they stand in the source. */
export type RawKey = readonly (string | null)[]

export interface KeySide {
  /** Each key once. */
  keys: readonly RawKey[]
  /** No two rows of its table have the same key. Then two keys that a rule makes the same are two customers that become one. */
  isKey: boolean
  /** The rule that the map says for this side. Then no other one is tried. */
  rule?: SideRule
  /** Places of columns that hold numbers, and no texts. */
  numbers?: readonly number[]
  /** The first day on which each key was written, `2026-03-31`, in the order of the keys. */
  days?: readonly (string | null)[]
}

/** From this share of partners on, on the side that has more of them, a rule fits. */
export const FITS = 0.5
/** A rule has to find so many partners more for each step, as a share of the keys. */
const STEP_IS_WORTH = 0.01
/** From fewer keys nobody can tell a rule from an accident. */
export const FEW_KEYS = 5

export interface Tried {
  rule: SideRule
  cost: number
  /** The common key of each raw key, in their order. */
  keys: (string | null)[]
  common: Set<string>
  same: number
  empty: number
}

/** Each rule of a side with what it makes of the keys. Of two rules that make the same, the plainer one. */
export function tryAll({ keys, isKey }: KeySide, rules: readonly SideRule[]): Tried[] {
  const different = new Map<string, Tried>()
  for (const rule of rules) {
    const made = keys.map((key) => keyBy(rule, key))
    const id = made.join('\0')
    const [cost, before] = [costOf(rule), different.get(id)]
    if (before && before.cost <= cost) continue
    const [common, empty] = [new Set(made.filter((key) => key !== null)), made.filter((key) => key === null).length]
    different.set(id, { rule, cost, keys: made, common, same: isKey ? made.length - empty - common.size : 0, empty })
  }
  return [...different.values()]
}

const partnersOf = (one: Tried, other: Tried): number => one.keys.filter((key) => key !== null && other.common.has(key)).length
function commonOf({ common: left }: Tried, { common: right }: Tried): number {
  const [few, many] = left.size < right.size ? [left, right] : [right, left]
  let both = 0
  for (const key of few) if (many.has(key)) both++
  return both
}
export const joins = (one: Tried): boolean => one.same > 0

export interface Met {
  lead: Tried
  other: Tried
  found: [number, number]
  /** The larger share of the two sides. A small table whose keys are all in a large one fits as well as two equal ones. */
  share: number
  worth: number
}
export function meet(lead: Tried, other: Tried): Met {
  const found: [number, number] = [partnersOf(lead, other), partnersOf(other, lead)]
  // common keys that both have, and not raw ones: a rule that makes "C" of each key lets all of them meet, and says nothing
  const both = commonOf(lead, other)
  const shares = [both / lead.keys.length, both / other.keys.length]
  const [share, less] = [Math.max(...shares), Math.min(...shares)]
  return { lead, other, found, share, worth: share + less / 4 - STEP_IS_WORTH * (lead.cost + other.cost) }
}
export const bestOf = (all: readonly Met[]): Met | undefined => all.reduce<Met | undefined>((best, one) => (best === undefined || one.worth > best.worth ? one : best), undefined)
export const fits = (met: Met | undefined): met is Met => met !== undefined && met.share >= FITS && met.found[0] >= FEW_KEYS
