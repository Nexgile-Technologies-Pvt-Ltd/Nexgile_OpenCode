/**
 * MAP-1: where the boxes of one picture stand. A place is a column, a band and a row in it, not pixels: how tall a box is
 * depends on the letters and on what is open, and the picture works that out.
 *
 * - **Columns** go from left to right as the calls go: an application first, then what it calls, then what that calls (the
 *   longest way there). Somebody who uses the system stands over what they use, a store under what writes to it, and a
 *   system of others one column after the first part that calls it.
 * - **Bands**: people at the top, what runs in the middle, stores and systems of others at the bottom.
 * - **Rows** are in the order the boxes came to be, so a new one is added at the end of its column and moves no other.
 *
 * The same boxes and arrows give the same places, in whatever order they are given. A new box moves only those that are
 * called through it.
 */
import type { DesignMapPlace } from '@nexgile/platform-client'

export interface PlacedNode {
  id: string
  kind: 'person' | 'application' | 'service' | 'job' | 'store' | 'outside' | 'piece'
  /** When it came to be: what sorts first stands first. */
  since: string
}

const inOrder = (a: PlacedNode, b: PlacedNode): number => (a.since < b.since ? -1 : a.since > b.since ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const runs = (kind: PlacedNode['kind']): boolean => kind === 'application' || kind === 'service' || kind === 'job' || kind === 'piece'

export function placesOf(given: readonly PlacedNode[], arrows: ReadonlyArray<{ from: string; to: string }>): Map<string, DesignMapPlace> {
  const nodes = [...given].sort(inOrder)
  const at = new Map(nodes.map((n, i) => [n.id, i]))
  const calls: number[][] = nodes.map(() => [])
  const callers: number[][] = nodes.map(() => [])
  for (const { from, to } of arrows) {
    const [f, t] = [at.get(from), at.get(to)]
    if (f === undefined || t === undefined || f === t || calls[f]!.includes(t)) continue
    calls[f]!.push(t)
    callers[t]!.push(f)
  }
  for (const list of [...calls, ...callers]) list.sort((a, b) => a - b)

  // the longest way to what runs, without the arrows that lead back into a circle: those of the walk from what nobody calls
  const middle = nodes.flatMap((n, i) => (runs(n.kind) ? [i] : []))
  const isMiddle = new Set(middle)
  const callersOf = (i: number) => callers[i]!.filter((c) => isMiddle.has(c))
  const start = [
    ...middle.filter((i) => nodes[i]!.kind === 'application'),
    ...middle.filter((i) => nodes[i]!.kind !== 'application' && callersOf(i).length === 0),
    // a circle that nothing outside it calls starts at its first box
    ...middle,
  ]
  const forward: Array<[number, number]> = []
  const state = new Map<number, 'open' | 'done'>()
  /** What the walk is done with, the last first: an order in which each box comes before what it calls. */
  const done: number[] = []
  for (const from of start) {
    if (state.has(from)) continue
    state.set(from, 'open')
    const walk = [{ box: from, next: 0 }]
    while (walk.length > 0) {
      const top = walk.at(-1)!
      const to = calls[top.box]![top.next++]
      if (to === undefined) {
        state.set(top.box, 'done')
        done.push(top.box)
        walk.pop()
        continue
      }
      if (!isMiddle.has(to) || state.get(to) === 'open') continue
      forward.push([top.box, to])
      if (!state.has(to)) {
        state.set(to, 'open')
        walk.push({ box: to, next: 0 })
      }
    }
  }
  const hasApplication = middle.some((i) => nodes[i]!.kind === 'application')
  // where a part that nobody calls stands, and what nothing ties to the others: the last column changes with every new part
  const first = hasApplication ? 1 : 0
  const column = new Map<number, number>()
  const called = new Set(forward.map(([, to]) => to))
  for (const i of middle) column.set(i, !called.has(i) && nodes[i]!.kind !== 'application' ? first : 0)
  const goes = Map.groupBy(forward, ([from]) => from)
  for (const from of done.reverse()) for (const [, to] of goes.get(from) ?? []) column.set(to, Math.max(column.get(to)!, column.get(from)! + 1))

  const least = (list: number[]): number | null => (list.length > 0 ? Math.min(...list.map((i) => column.get(i)!)) : null)
  for (const [i, n] of nodes.entries()) {
    if (n.kind === 'person') column.set(i, least(calls[i]!.filter((c) => isMiddle.has(c))) ?? 0)
    // of two that write to a store, it stands under the first
    if (n.kind === 'store') column.set(i, least(callersOf(i)) ?? first)
    if (n.kind === 'outside') {
      const by = least(callersOf(i))
      const uses = least(calls[i]!.filter((c) => isMiddle.has(c)))
      column.set(i, by !== null ? by + 1 : uses !== null ? Math.max(0, uses - 1) : middle.length > 0 ? first + 1 : 0)
    }
  }
  const taken = new Map<string, number>()
  return new Map(
    nodes.map((n, i) => {
      const band = n.kind === 'person' ? 'top' : runs(n.kind) ? 'middle' : 'bottom'
      const key = `${column.get(i)}:${band}`
      const row = taken.get(key) ?? 0
      taken.set(key, row + 1)
      return [n.id, { column: column.get(i)!, band, row }] as const
    }),
  )
}
