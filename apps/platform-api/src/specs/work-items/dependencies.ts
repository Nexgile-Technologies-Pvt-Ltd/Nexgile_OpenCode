/**
 * "Waits for" between work items (SPC-10 step 1): `item` waits for `waitsFor`. Both are items of one project; a link
 * to itself is refused by the table, and a link that would close a loop by `findCycle` before it is written (409
 * `dependency_cycle` naming the loop), under the project's dependency lock so two parallel adds cannot close one
 * between them. Origin `tasks` comes from a task's `_Depends:_` line (generation and sync, M2), `record` from the item.
 */

/** The edges of a project's dependency graph: item id → the ids it waits for. */
export type WaitsForGraph = ReadonlyMap<string, readonly string[]>

/**
 * The loop adding "`from` waits for `to`" would close, as ids from `to` back to `from` (`[to, …, from]`), or null.
 * A loop exists when `from` is reachable from `to` by following "waits for" edges (or when `from === to`).
 */
export function findCycle(graph: WaitsForGraph, from: string, to: string): string[] | null {
  if (from === to) return [from]
  // breadth-first from `to`, keeping the way back
  const cameFrom = new Map<string, string | null>([[to, null]])
  const queue: string[] = [to]
  while (queue.length > 0) {
    const at = queue.shift() as string
    for (const next of graph.get(at) ?? []) {
      if (cameFrom.has(next)) continue
      cameFrom.set(next, at)
      if (next === from) {
        const path: string[] = []
        for (let n: string | null = next; n !== null; n = cameFrom.get(n) ?? null) path.push(n)
        return path.reverse()
      }
      queue.push(next)
    }
  }
  return null
}

/** The graph from rows of `work_item_dependencies`. */
export function graphOf(rows: ReadonlyArray<{ itemId: string; waitsForId: string }>): Map<string, string[]> {
  const graph = new Map<string, string[]>()
  for (const r of rows) {
    const list = graph.get(r.itemId)
    if (list) list.push(r.waitsForId)
    else graph.set(r.itemId, [r.waitsForId])
  }
  return graph
}

/** The loop of parents setting `parent` as the parent of `item` would close (`item` is an ancestor of `parent`), or null. */
export function parentCycle(parents: ReadonlyMap<string, string | null>, item: string, parent: string): string[] | null {
  if (parent === item) return [item]
  const path: string[] = [parent]
  const seen = new Set<string>([parent])
  let at = parents.get(parent) ?? null
  while (at !== null) {
    path.push(at)
    if (at === item) return path
    if (seen.has(at)) return null
    seen.add(at)
    at = parents.get(at) ?? null
  }
  return null
}
