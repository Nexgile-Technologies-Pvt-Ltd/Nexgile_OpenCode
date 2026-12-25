/**
 * Who changed a package since its last release (STU-8). None of them approves the next one. Pure.
 *
 * What a version brought back counts too: nobody has looked at the files of version 3 when version 9 was the last release and version 11
 * takes those of version 3 again. So the people who changed something up to version 3, since the release before it, are among them. The same
 * holds for one entry of the business map that somebody took out and brings back, but only with the versions that wrote this entry.
 */
import type { StudioMadeBy } from '@nexgile/platform-client'

export interface ChangedBy {
  version: number
  madeBy: StudioMadeBy
  /** Null: from Git by somebody whose account nobody linked, or an account that was deleted. */
  userId: string | null
  /** Everybody else whose words came in with it from outside the package (migration 0367). Null: an account that was deleted. */
  writtenBy: ReadonlyArray<string | null>
  restoredFrom: number | null
}

/** An entry of the map that was out of the package and is in it again since `version`. */
export interface CameBack {
  version: number
  /** The last version that had it before. */
  lastIn: number
  /** The versions that had written it until then. */
  wrote: readonly number[]
}

export interface Change {
  version: number
  userId: string | null
}

/** Who made the changes that nobody has released yet, for each version. `released`: the versions of the project that are published. */
export function changesSinceRelease(versions: readonly ChangedBy[], released: readonly number[], upTo: number, cameBack: readonly CameBack[] = []): Change[] {
  const byNumber = new Map(versions.map((one) => [one.version, one]))
  const entries = Map.groupBy(cameBack, ({ version }) => version)
  const releasedBefore = (end: number): number => Math.max(0, ...released.filter((version) => version <= end))
  const found = new Set<ChangedBy>()
  const walked = new Set<number>()
  // up to which version everything counts, and which versions count alone
  const ends = [upTo]
  const single: number[] = []
  const take = (version: number): void => {
    const one = byNumber.get(version)
    if (!one || found.has(one)) return
    found.add(one)
    if (one.restoredFrom !== null) ends.push(one.restoredFrom)
    for (const { lastIn, wrote } of entries.get(version) ?? []) single.push(...wrote.filter((earlier) => earlier > releasedBefore(lastIn)))
  }
  while (ends.length > 0 || single.length > 0) {
    const end = ends.pop()
    if (end === undefined) take(single.pop()!)
    else {
      const start = releasedBefore(end)
      for (let version = end; version > start && !walked.has(version); version--) {
        walked.add(version)
        take(version)
      }
    }
  }
  // the approval of an entry of the map writes that somebody approved it, so whoever did it has changed nothing
  return [...found].sort((a, b) => a.version - b.version)
    .flatMap(({ version, madeBy, userId, writtenBy }) => [...new Set([...(madeBy === 'review' ? [] : [userId]), ...writtenBy])].map((who) => ({ version, userId: who })))
}
