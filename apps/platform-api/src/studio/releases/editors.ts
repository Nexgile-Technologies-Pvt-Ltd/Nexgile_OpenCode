/**
 * Who changed a package since its last release (STU-8). None of them approves the next one. Pure.
 *
 * What a version brought back counts too: nobody has looked at the files of version 3 when version 9 was the last release and version 11
 * takes those of version 3 again. So the people who changed something up to version 3, since the release before it, are among them.
 */
import type { StudioMadeBy } from '@nexgile/platform-client'

export interface ChangedBy {
  version: number
  madeBy: StudioMadeBy
  /** Null: from Git by somebody whose account nobody linked, or an account that was deleted. */
  userId: string | null
  restoredFrom: number | null
}

/** The versions whose changes nobody has released yet. `released`: the versions of the project that are published. */
export function changesSinceRelease(versions: readonly ChangedBy[], released: readonly number[], upTo: number): ChangedBy[] {
  const byNumber = new Map(versions.map((one) => [one.version, one]))
  const found = new Map<number, ChangedBy>()
  const ends = [upTo]
  for (let end = ends.pop(); end !== undefined; end = ends.pop()) {
    const start = Math.max(0, ...released.filter((version) => version <= end!))
    for (let version = end; version > start && !found.has(version); version--) {
      const one = byNumber.get(version)
      if (!one) continue
      found.set(version, one)
      if (one.restoredFrom !== null) ends.push(one.restoredFrom)
    }
  }
  // the approval of an entry of the map writes that somebody approved it, and changes nothing else
  return [...found.values()].filter(({ madeBy }) => madeBy !== 'review').sort((a, b) => a.version - b.version)
}
