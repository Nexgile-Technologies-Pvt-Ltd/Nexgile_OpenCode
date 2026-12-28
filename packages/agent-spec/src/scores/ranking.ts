/**
 * How a list is put in order (FLW-6). A model looks at every entry twice, each time beside other ones: first in groups of the whole list, then beside
 * those that came out near to it. The mean of both is the score. The order in which the list came changes nothing: the groups are made from what
 * is in the entries.
 */
import { hexOf, sha256Of } from '../expr/sha256.ts'
import type { Json } from '../schema/values.ts'

/** So many entries a model sees at once. More of them, and it loses sight of those in the middle. */
export const ENTRIES_OF_GROUP = 20
/** The characters of a group. One entry that is longer stands alone. */
const TEXT_OF_GROUP = 60_000

/** An entry as the program works with it: `at` is its place in the list that came, from 0. */
export interface RankEntry {
  at: number
  /** Its characters as JSON. */
  size: number
}

const steady = (value: Json): string =>
  JSON.stringify(value, (_, inner: unknown) => (typeof inner === 'object' && inner !== null && !Array.isArray(inner) ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : inner))

/** The entries in an order that hangs on nothing but what is in them. Only two that are the same in every field stay as they came. */
export function inOwnOrder(items: readonly Json[]): RankEntry[] {
  return items
    .map((item, at) => {
      const text = steady(item)
      return { at, size: text.length, by: hexOf(sha256Of(text)) }
    })
    .sort((a, b) => (a.by < b.by ? -1 : a.by > b.by ? 1 : a.at - b.at))
    .map(({ at, size }) => ({ at, size }))
}

/** Cuts a group where it has too much text. */
function inPieces(group: readonly RankEntry[]): RankEntry[][] {
  const pieces: RankEntry[][] = []
  let left = 0
  for (const entry of group) {
    if (pieces.length === 0 || entry.size > left) {
      pieces.push([])
      left = TEXT_OF_GROUP
    }
    pieces.at(-1)!.push(entry)
    left -= entry.size
  }
  return pieces
}

/** Groups of nearly the same size. `isShifted`: they begin half a group earlier, so that each one joins two of the others. */
function groupsOf(entries: readonly RankEntry[], isShifted: boolean): RankEntry[][] {
  if (entries.length === 0) return []
  const count = Math.ceil(entries.length / ENTRIES_OF_GROUP)
  const size = entries.length / count
  // one group has nothing beside it that it could be joined with
  const ends = isShifted && count > 1 ? Array.from({ length: count + 1 }, (_, at) => (at + 0.5) * size) : Array.from({ length: count }, (_, at) => (at + 1) * size)
  let from = 0
  return ends.flatMap((end) => {
    const to = Math.min(entries.length, Math.round(end))
    const group = entries.slice(from, to)
    from = to
    return group.length === 0 ? [] : inPieces(group)
  })
}

export const firstGroups = (entries: readonly RankEntry[]): RankEntry[][] => groupsOf(entries, false)

/**
 * Those that came out near to each other stand in one group now, the least first: a model likes what it reads first, and in the first look nobody
 * knew what that was. Without a group: one entry alone has nothing beside it, and was looked at already.
 */
export function secondGroups(entries: readonly RankEntry[], points: ReadonlyMap<number, number>): RankEntry[][] {
  if (entries.length < 2) return []
  return groupsOf([...entries].sort((a, b) => points.get(a.at)! - points.get(b.at)!), true)
}

export interface RankedEntry {
  /** From 1. Entries with the same score have the same place. */
  place: number
  /** Its place in the list that came, from 1. */
  before: number
  /** From 0 to 1. */
  share: number
}

/** The best first. `looks`: by the place in the list that came, what the model said each time, from 0 to 100. */
export function inOrder(entries: readonly RankEntry[], looks: ReadonlyArray<ReadonlyMap<number, number>>): RankedEntry[] {
  const all = entries.map(({ at }) => {
    const said = looks.flatMap((look) => look.get(at) ?? [])
    return { at, sum: said.reduce((total, one) => total + one, 0) / Math.max(said.length, 1) }
  })
  // the sort keeps the order of `entries` for those with the same score, and that hangs on nothing but what is in them
  all.sort((a, b) => b.sum - a.sum)
  let place = 0
  return all.map(({ at, sum }, index) => {
    if (index === 0 || all[index - 1]!.sum !== sum) place = index + 1
    return { place, before: at + 1, share: sum / 100 }
  })
}
