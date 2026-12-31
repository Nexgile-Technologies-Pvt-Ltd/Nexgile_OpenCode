/**
 * What got better and what got worse between two nights (MSR-4). It runs in the page of numbers too, so it reads no file.
 *
 * A model never writes the same twice, so two runs of one program differ. A number is called worse when it fell below its
 * target, or when it lost more than {@link WORSE_THAN} of itself and more than two runs of one program differ by.
 */
import { NUMBER_IDS, NUMBERS, type NumberId } from '../targets.ts'
import type { Night, NightNumber } from './shape.ts'

/** The share of itself that a number may lose, as the owner set it for a release (#2235) */
export const WORSE_THAN = 0.15
/** So many standard errors of a difference are chance: of ten runs of one program at most one names a number that is not worse */
const CHANCE = 2.8
/** What a run costs and how long it takes varies by so much of itself: three runs of one program on 30 December 2026 */
const RUN_TO_RUN = 0.1
/** When the products grew and shrank, a share moves without a page being worse. From here on, or when it moved the other way, it is worth saying. */
const MIX = 0.1

export type Way = 'better' | 'worse' | 'same' | 'other'

export interface Change {
  id: NumberId
  from: number | null
  to: number | null
  /** Of `from`: 0.2 is a fifth more. Null when one of both has no value, Infinity from nothing to something. */
  by: number | null
  way: Way
  /** It met its target, and does not any more */
  fell: boolean
  /** Of which products or parts: only those that both nights have are compared */
  of: string[]
  /** Both values with every product as large in one run as in the other, when that says something else. `by` is of these. */
  even?: { from: number; to: number }
}

type Part = NightNumber['parts'][number]

interface Compared {
  from: number
  to: number
  /** Without what comes from products that grew or shrank */
  even: { from: number; to: number }
  /** The square of how far two runs of one program are apart, a standard error; 0 where nothing is known of it */
  error: number
}

const ratio = (parts: readonly Part[]): number => parts.reduce((sum, p) => sum + p.n, 0) / parts.reduce((sum, p) => sum + p.of!, 0)

/** A share or an average, product by product: the shop names a source for each criterion and the invoice product for few. */
function ratios(unit: NightNumber['unit'], pairs: ReadonlyArray<readonly [Part, Part]>): Compared | null {
  const both = pairs.filter(([a, b]) => a.of && b.of)
  if (both.length === 0) return null
  const all = both.reduce((sum, [a, b]) => sum + a.of! + b.of!, 0)
  // nights from before the spread was counted have the sentences alone to go by
  const isCounted = both.some(([a, b]) => a.spread !== undefined && b.spread !== undefined)
  const even = { from: 0, to: 0 }
  let error = 0
  for (const [a, b] of both) {
    const weight = (a.of! + b.of!) / all
    const [x, y] = [a.n / a.of!, b.n / b.of!]
    // both together, so that "20 of 20" is not taken for something that cannot fail
    const p = (a.n + b.n) / (a.of! + b.of!)
    const drawn = unit === 'share' ? p * (1 - p) * (1 / a.of! + 1 / b.of!) : 0
    // one page alone never says that a number fell: by as much as it changed, it may change again
    const spread = a.spread !== undefined && b.spread !== undefined ? a.spread / a.of! ** 2 + b.spread / b.of! ** 2 : isCounted ? (x - y) ** 2 : 0
    even.from += weight * x
    even.to += weight * y
    error += weight ** 2 * Math.max(drawn, spread)
  }
  return { from: ratio(both.map(([a]) => a)), to: ratio(both.map(([, b]) => b)), even, error }
}

function compared(id: NumberId, before: NightNumber, after: NightNumber, of: readonly string[]): Compared | null {
  const { unit } = before
  if (before.value === null || after.value === null) return null
  // money and time are promised for the shop, and `value` is the shop's
  const isWhole = before.parts.length === 0 || after.parts.length === 0 || id === 'cost' || id === 'time'
  const pairs = of.map((run) => [before.parts.find((p) => p.run === run)!, after.parts.find((p) => p.run === run)!] as const)
  if (!isWhole && (unit === 'share' || unit === 'average')) return ratios(unit, pairs)
  const [from, to] = isWhole ? [before.value, after.value] : [0, 1].map((i) => pairs.reduce((sum, pair) => sum + pair[i]!.n, 0)) as [number, number]
  const error = unit === 'count' ? from + to : unit === 'usd' || unit === 'minutes' ? RUN_TO_RUN ** 2 * (from ** 2 + to ** 2) : 0
  return { from, to, even: { from, to }, error }
}

const byOf = ({ from, to }: { from: number; to: number }): number => (from === to ? 0 : from === 0 ? Number.POSITIVE_INFINITY : (to - from) / from)

export function changeOf(id: NumberId, before: NightNumber | undefined, after: NightNumber | undefined): Change {
  const { better } = NUMBERS[id]
  const of = before && after ? before.parts.map((p) => p.run).filter((run) => after.parts.some((p) => p.run === run)) : []
  const both = before && after ? compared(id, before, after, of) : null
  if (!both) return { id, from: before?.value ?? null, to: after?.value ?? null, by: null, way: 'other', fell: false, of: [] }
  const { from, to, even, error } = both
  const by = byOf(even)
  const fell = before!.target?.met === true && after!.target?.met === false
  const asRead = byOf({ from, to })
  const isOther = even.from !== from && (Math.abs(by - asRead) > MIX || (by * asRead < 0 && Math.abs(by - asRead) > 0.02))
  const change = { id, from, to, by, fell, of, ...(isOther ? { even } : {}) }
  if (better === null) return { ...change, way: by === 0 ? 'same' : 'other' }
  if (fell) return { ...change, way: 'worse' }
  const isLoss = better === 'more' ? by < 0 : by > 0
  const isMore = Math.abs(by) > WORSE_THAN && Math.abs(even.to - even.from) > CHANCE * Math.sqrt(error)
  return { ...change, way: isMore ? (isLoss ? 'worse' : 'better') : 'same' }
}

/** Every number that both nights know, in the order of the page. */
export const changesOf = (before: Night, after: Night): Change[] => NUMBER_IDS.filter((id) => before.numbers[id] && after.numbers[id]).map((id) => changeOf(id, before.numbers[id], after.numbers[id]))

/** The night before one: the newest that was started earlier and measured the same thing. */
export function nightBefore<T extends Pick<Night, 'id' | 'at' | 'switches' | 'note'>>(nights: readonly T[], night: T): T | null {
  const same = (n: T) => n.id !== night.id && n.at < night.at && n.switches.toSorted().join() === night.switches.toSorted().join() && n.note === undefined
  return nights.filter(same).toSorted((a, b) => (a.at < b.at ? 1 : -1))[0] ?? null
}
