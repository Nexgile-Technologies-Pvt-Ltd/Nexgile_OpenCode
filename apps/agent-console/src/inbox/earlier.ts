/** The data behind an approval, by question: a run with rounds asks the same again and again, and the newest answer is the one that counts. */
import type { Approval } from './words.ts'

export type Seen = Approval['seen'][number]
export interface Before {
  seen: Seen
  /** The same as the newest answer, another one, or nobody can compare them here. */
  is: 'same' | 'other' | 'unknown'
}

/** In the order in which it was read. `before`: the earlier answers to the same question, the last one first. */
export function byQuestion(all: readonly Seen[]): Array<{ seen: Seen; before: Before[] }> {
  const compare = (newest: Seen, seen: Seen): Before['is'] => (newest.values !== 'shown' || seen.values !== 'shown' ? 'unknown' : same(newest.data, seen.data) ? 'same' : 'other')
  return all
    .filter(({ newest }) => newest === null)
    .map((seen) => ({ seen, before: all.filter(({ newest }) => newest === seen.receipt).map((one) => ({ seen: one, is: compare(seen, one) })).reverse() }))
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** The order of the fields of an object says nothing, and the order of a list does. */
function same(one: unknown, other: unknown): boolean {
  if (!isObject(one) || !isObject(other)) return Object.is(one, other)
  if (Array.isArray(one) !== Array.isArray(other)) return false
  const names = Object.keys(one)
  return names.length === Object.keys(other).length && names.every((name) => Object.hasOwn(other, name) && same(one[name], other[name]))
}
