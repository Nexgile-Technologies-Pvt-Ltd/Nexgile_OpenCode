/**
 * The rules of the version history and compare view (ART-38, #271), kept apart from the React
 * components so they are unit tested.
 */

import type { ArtifactVersion } from '@nexgile/core/types'

export interface HistoryRow {
  version: ArtifactVersion
  isLatest: boolean
}

/** The kept versions, newest first, the current one marked. */
export function historyRows(versions: readonly ArtifactVersion[], current: number): HistoryRow[] {
  return [...versions].sort((a, b) => b.n - a.n).map(version => ({ version, isLatest: version.n === current }))
}

/**
 * The pair Compare starts with from a row's version `n`: that version against the latest, or for
 * the latest itself, against the readable version before it. Null when there is nothing to compare.
 */
export function comparePairFor(n: number, versions: readonly ArtifactVersion[], current: number): { from: number; to: number } | null {
  const readable = versions.filter(v => !v.unreadable).map(v => v.n).sort((a, b) => a - b)
  if (readable.length < 2 || !readable.includes(n)) return null
  if (n !== current && readable.includes(current)) return { from: n, to: current }
  const earlier = readable.filter(v => v < n)
  if (earlier.length > 0) return { from: earlier[earlier.length - 1]!, to: n }
  const later = readable.filter(v => v > n)
  return { from: n, to: later[later.length - 1]! }
}
