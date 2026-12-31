/**
 * What one branch of a project has seen of the others (BLD-9), for what is in no file: test sets with their cases, and the marked cases of a step. Each of
 * them says in which branch it began and when, so a branch knows it when it has seen that branch up to then, directly or by way of a third one.
 * Bringing something back takes none of them away again, so it does not matter here.
 */
import type { Seen } from '../tests/store.ts'
import type { Edge } from './history.ts'

/** Somebody can add a case at the moment in which another person brings the branch over, and be written down a little later. So the last minute before counts as not seen. */
export const NOT_SURE = 60_000

/** `edges`: all that ever went from one branch to another, the first one first. `lessMs`: how long before counts as not seen. */
export function seenBy(edges: ReadonlyArray<Pick<Edge, 'from' | 'to'> & { at: Date }>, branch: string, lessMs = 0): Seen {
  const seen = new Map<string, Map<string, number>>()
  for (const { from, to, at } of edges) {
    const mine = seen.get(to) ?? new Map<string, number>()
    seen.set(to, mine)
    for (const [other, upTo] of [...(seen.get(from) ?? []), [from, at.getTime()] as const]) if (other !== to) mine.set(other, Math.max(mine.get(other) ?? 0, upTo))
  }
  return [...(seen.get(branch) ?? [])].map(([other, upTo]) => ({ branch: other, at: new Date(upTo - lessMs) }))
}
