/**
 * One person's edits put into a version that somebody else saved meanwhile (three ways: what both
 * started from, mine, theirs). Whatever only one side changed stays; what both changed is mine, and
 * the other's is in the version before.
 */

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b)

/** Entries by key: mine where I changed, added or removed one, theirs everywhere else (in their order, mine last). */
export function mergeEntries<T>(base: Readonly<Record<string, T>>, mine: Readonly<Record<string, T>>, theirs: Readonly<Record<string, T>>): Record<string, T> {
  const merged: Record<string, T> = { ...theirs }
  for (const key of new Set([...Object.keys(base), ...Object.keys(mine)])) {
    if (same(base[key], mine[key])) continue
    if (mine[key] === undefined) delete merged[key]
    else merged[key] = mine[key]
  }
  return merged
}

/** Items by their ids, as `mergeEntries`; the order is what is drawn on top of what. */
export function mergeById<T extends { id: string }>(base: readonly T[], mine: readonly T[], theirs: readonly T[]): T[] {
  const map = (items: readonly T[]) => new Map(items.map((item) => [item.id, item]))
  const before = map(base)
  const own = map(mine)
  const merged = map(theirs)
  for (const id of new Set([...before.keys(), ...own.keys()])) {
    const item = own.get(id)
    if (same(before.get(id), item)) continue
    if (item === undefined) merged.delete(id)
    else merged.set(id, item)
  }
  return [...merged.values()]
}

/** One value: mine when I changed it. */
export function mergeValue<T>(base: T, mine: T, theirs: T): T {
  return same(base, mine) ? theirs : mine
}
