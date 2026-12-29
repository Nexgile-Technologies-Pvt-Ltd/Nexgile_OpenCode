/**
 * The files of a repository that are of no kind that is read, by their ending. Whoever took a system over has to see that
 * a part of it may be missing: a page that names only what was read says that this is all.
 */
import { CODE_SORT_LIMITS, type CodeSortUnknown } from '@nexgile/platform-client'

/** Adds counts up: the endings with the most files first, names without an ending behind them, and what does not fit as one entry. */
export function unknownKinds(counts: Iterable<CodeSortUnknown>): CodeSortUnknown[] {
  const files = new Map<string | null, number>()
  for (const c of counts) files.set(c.ending, (files.get(c.ending) ?? 0) + c.files)
  const known = [...files].flatMap(([ending, n]) => (ending === null ? [] : [{ ending, files: n }]))
  known.sort((a, b) => Number(a.ending === '') - Number(b.ending === '') || b.files - a.files || (a.ending < b.ending ? -1 : 1))
  const named = known.slice(0, CODE_SORT_LIMITS.unknownKinds)
  const rest = known.slice(named.length).reduce((n, k) => n + k.files, files.get(null) ?? 0)
  return rest === 0 ? named : [...named, { ending: null, files: rest }]
}
