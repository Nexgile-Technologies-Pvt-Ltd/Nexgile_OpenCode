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
/** So many standard errors of a difference are chance: of ten runs of one program, one may be further apart */
const CHANCE = 1.64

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
}

interface Sum {
  n: number
  of: number | null
  value: number | null
}

/** The number over those parts that both nights have. Without this, a night on which the shop failed would look better or worse. */
function over(number: NightNumber, runs: readonly string[]): Sum {
  const parts = number.parts.filter((p) => runs.includes(p.run))
  const n = parts.reduce((sum, p) => sum + p.n, 0)
  const of = parts.some((p) => p.of !== null) ? parts.reduce((sum, p) => sum + (p.of ?? 0), 0) : null
  if (number.value === null || parts.length === 0) return { n, of, value: null }
  return { n, of, value: number.unit === 'share' || number.unit === 'average' ? (of ? n / of : null) : n }
}

/** How far two runs of one program may be apart by chance alone. Null: this cannot be said of the number. */
function chance(unit: NightNumber['unit'], a: Sum, b: Sum): number | null {
  if (unit === 'share' && a.of && b.of) {
    // both together, so that "20 of 20" is not taken for something that cannot fail
    const p = (a.n + b.n) / (a.of + b.of)
    return CHANCE * Math.sqrt(p * (1 - p) * (1 / a.of + 1 / b.of))
  }
  return unit === 'count' ? CHANCE * Math.sqrt(a.n + b.n) : null
}

export function changeOf(id: NumberId, before: NightNumber | undefined, after: NightNumber | undefined): Change {
  const { better } = NUMBERS[id]
  const none = (from: number | null, to: number | null): Change => ({ id, from, to, by: null, way: 'other', fell: false, of: [] })
  if (!before || !after) return none(before?.value ?? null, after?.value ?? null)
  // money and time are promised for the shop, and `value` is the shop's
  const whole = before.parts.length === 0 || after.parts.length === 0 || id === 'cost' || id === 'time'
  const of = before.parts.map((p) => p.run).filter((run) => after.parts.some((p) => p.run === run))
  const [a, b] = whole ? [before, after] : [over(before, of), over(after, of)]
  if (a.value === null || b.value === null) return none(a.value, b.value)
  const by = a.value === b.value ? 0 : a.value === 0 ? Number.POSITIVE_INFINITY : (b.value - a.value) / a.value
  const fell = before.target?.met === true && after.target?.met === false
  const change = { id, from: a.value, to: b.value, by, fell, of }
  if (better === null) return { ...change, way: by === 0 ? 'same' : 'other' }
  const isLoss = better === 'more' ? by < 0 : by > 0
  if (fell) return { ...change, way: 'worse' }
  const isMore = Math.abs(by) > WORSE_THAN && Math.abs(b.value - a.value) > (chance(before.unit, a, b) ?? 0)
  return { ...change, way: isMore ? (isLoss ? 'worse' : 'better') : 'same' }
}

/** Every number that both nights know, in the order of the page. */
export const changesOf = (before: Night, after: Night): Change[] => NUMBER_IDS.filter((id) => before.numbers[id] && after.numbers[id]).map((id) => changeOf(id, before.numbers[id], after.numbers[id]))

/** The night before one: the newest that was started earlier and measured the same thing. */
export function nightBefore<T extends Pick<Night, 'id' | 'at' | 'switches' | 'note'>>(nights: readonly T[], night: T): T | null {
  const same = (n: T) => n.id !== night.id && n.at < night.at && n.switches.toSorted().join() === night.switches.toSorted().join() && n.note === undefined
  return nights.filter(same).toSorted((a, b) => (a.at < b.at ? 1 : -1))[0] ?? null
}
