/**
 * The list of the inbox while somebody reads it. What is new comes with every answer of the Runtime, but nothing moves under the eyes or the
 * finger: an entry stays in its place, is marked when it is not open any more, and new ones wait behind a button.
 */

export interface Listed {
  id: string
  until: string
}

export interface StillList<T extends Listed> {
  entries: Array<{ entry: T; isGone: boolean }>
  /** So many that are not in `entries` yet. */
  waiting: number
}

/** `shown`: the entries in the order in which they stand on the page. `latest`: the newest answer; `isWhole` when it is not cut at its end. */
export function stillList<T extends Listed>(shown: readonly T[], latest: readonly T[], isWhole: boolean): StillList<T> {
  // nothing is read yet
  if (shown.length === 0) return { entries: latest.map((entry) => ({ entry, isGone: false })), waiting: 0 }
  const now = new Map(latest.map((entry) => [entry.id, entry]))
  const last = latest.at(-1)?.until ?? ''
  const known = new Set(shown.map(({ id }) => id))
  return {
    // behind the end of the page it may well be open: a new one with an earlier deadline has pushed it out
    entries: shown.map((entry) => ({ entry: now.get(entry.id) ?? entry, isGone: !now.has(entry.id) && (isWhole || entry.until < last) })),
    waiting: latest.filter(({ id }) => !known.has(id)).length,
  }
}
