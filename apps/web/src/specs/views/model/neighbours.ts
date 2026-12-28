/** The next and the previous one of what is open beside a list (WRK-1), in the order in which the list shows them. */

export interface Neighbours {
  of: string
  before: string | null
  after: string | null
}

/**
 * `last`: what this answered before. When the open one left the list (somebody deleted it, or it went to a column that is folded),
 * the neighbours that it had stay, so the person goes on from there.
 */
export function neighboursOf(keys: readonly string[], open: string | null, last: Neighbours | null = null): Neighbours | null {
  if (open === null) return null
  const at = keys.indexOf(open)
  if (at >= 0) return { of: open, before: keys[at - 1] ?? null, after: keys[at + 1] ?? null }
  if (last?.of !== open) return { of: open, before: null, after: null }
  const still = (key: string | null) => (key !== null && keys.includes(key) ? key : null)
  return { of: open, before: still(last.before), after: still(last.after) }
}
