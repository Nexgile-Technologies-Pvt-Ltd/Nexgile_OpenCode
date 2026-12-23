/**
 * RPL-8: which features of the old products stand in one row, before a person or the agent looked at them: those of the
 * same name. A name that a side has twice ("Overview" below two features) says too little, so it counts there only when the
 * features above have the same names too. Everything else gets a row of its own, to be joined by a person. Pure.
 */
import type { MergeSide } from '@nexgile/platform-client'
import { nameKeyOf } from '../parity/alike.ts'

export interface Placeable {
  side: MergeSide
  title: string
  /** The titles above it, from the top. */
  above: readonly string[]
}
export interface PlaceRow {
  /** Whether features may still come into it: nobody chose, and its feature is not made. */
  open: boolean
  features: readonly Placeable[]
}

/** The path of a feature by names; null when its own name says nothing (an emoji). */
const pathOf = (f: Placeable) => (nameKeyOf(f.title) === '' ? null : [...f.above, f.title].map(nameKeyOf).join(' / '))

/** For each of `loose`, in its order: the place of its row in `rows`, or after these a new one's, from `rows.length` on. */
export function placeFeatures(rows: readonly PlaceRow[], loose: readonly Placeable[]): number[] {
  const all = rows.map((r) => ({ open: r.open, features: [...r.features] }))
  const byPath = new Map<string, number[]>()
  const byName = new Map<string, number[]>()
  const times = new Map<string, number>()
  const nameOf = (f: Placeable) => `${f.side} ${nameKeyOf(f.title)}`
  const put = (map: Map<string, number[]>, key: string, row: number) => map.set(key, [...(map.get(key) ?? []), row])
  const file = (row: number, f: Placeable) => {
    const path = pathOf(f)
    if (path === null) return
    put(byPath, path, row)
    put(byName, nameKeyOf(f.title), row)
  }
  for (const f of [...rows.flatMap((r) => r.features), ...loose]) times.set(nameOf(f), (times.get(nameOf(f)) ?? 0) + 1)
  rows.forEach((r, n) => r.features.forEach((f) => file(n, f)))

  const placed = loose.map(() => -1)
  const free = (row: number, side: MergeSide) => all[row]!.open && !all[row]!.features.some((f) => f.side === side)
  const into = (n: number, row: number) => {
    placed[n] = row
    all[row]!.features.push(loose[n]!)
  }
  // side after side: a feature finds its row among those of the sides before it
  for (const side of ['a', 'b', 'c'] as const) {
    const mine = loose.flatMap((f, n) => (f.side === side ? [n] : []))
    for (const n of mine) {
      const path = pathOf(loose[n]!)
      const row = path === null ? undefined : byPath.get(path)?.find((r) => free(r, side))
      if (row !== undefined) into(n, row)
    }
    for (const n of mine) {
      const f = loose[n]!
      if (placed[n]! >= 0 || pathOf(f) === null || times.get(nameOf(f)) !== 1) continue
      const found = [...new Set(byName.get(nameKeyOf(f.title)) ?? [])].filter((r) => free(r, side))
      const once = found.length === 1 && all[found[0]!]!.features.every((x) => times.get(nameOf(x)) === 1 || nameKeyOf(x.title) !== nameKeyOf(f.title))
      if (once) into(n, found[0]!)
    }
    for (const n of mine) {
      if (placed[n]! < 0) {
        all.push({ open: true, features: [] })
        into(n, all.length - 1)
      }
      file(placed[n]!, loose[n]!)
    }
  }
  return placed
}
