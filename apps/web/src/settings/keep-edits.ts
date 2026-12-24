/** Two people change the same settings at once: what the second one's form or list holds once the first one's save is read again. */

/** The list somebody else saved meanwhile (`theirs`), with what this person added to and took out of `base` done again. */
export function mergeLists(mine: readonly string[], base: readonly string[], theirs: readonly string[]): string[] {
  const kept = theirs.filter(entry => mine.includes(entry) || !base.includes(entry))
  return [...kept, ...mine.filter(entry => !base.includes(entry) && !kept.includes(entry))]
}

/** The form with what this person changed since `before` kept, and everything else as it is `stored` now. `merge` joins a field that both may have changed. */
export function keepEdits<T extends object>(form: T, before: T, stored: T, merge: { readonly [K in keyof T]?: (mine: T[K], base: T[K], theirs: T[K]) => T[K] } = {}): T {
  const next = { ...stored }
  for (const field of Object.keys(stored) as (keyof T)[]) {
    if (JSON.stringify(form[field]) === JSON.stringify(before[field])) continue
    next[field] = merge[field]?.(form[field], before[field], stored[field]) ?? form[field]
  }
  return next
}
