/**
 * Compares two releases beside the work of the Runtime, as `check-archive.ts` checks one: both packages are read for it, and how long that
 * and the comparison take is a matter of whoever wrote them.
 */
import { fileURLToPath } from 'node:url'
import { type OwnProcessOptions, ownProcess } from '../own-process/index.ts'
import type { ReleaseChanges } from './changes.ts'

/** Twice the time of the check of a package, because here are two. They are not in the memory at the same moment as a whole. */
const MOST_MS = 60_000
const MOST_MEMORY = 1536 * 1024 * 1024
const CHILD = fileURLToPath(new URL('./compare-child.ts', import.meta.url))

export interface ReleaseFile {
  archive: Uint8Array
  isDraft: boolean
}
/** `unreadable`: one of the two, when a newer version of the Runtime has installed it, for example. */
export type Comparison = ReleaseChanges | 'unreadable' | 'too_large'
export type ArchiveComparison = (before: ReleaseFile, after: ReleaseFile, signal?: AbortSignal) => Promise<Comparison>

export function createArchiveComparison({ child = CHILD, atOnce = 1, mostMs = MOST_MS, mostMemory = MOST_MEMORY, ...options }: Partial<OwnProcessOptions> = {}): ArchiveComparison {
  const comparisons = ownProcess({ child, atOnce, mostMs, mostMemory, ...options })
  return async (before, after, signal) => {
    const bytes = new Uint8Array(before.archive.length + after.archive.length)
    bytes.set(before.archive)
    bytes.set(after.archive, before.archive.length)
    const answer = await comparisons.run(bytes, { args: [before.archive.length, before.isDraft, after.isDraft].map(String), ...(signal && { signal }) })
    // also when it has ended by itself: then the machine had no memory left for it
    if (!answer.ok) return 'too_large'
    return (JSON.parse(answer.said) as ReleaseChanges | null) ?? 'unreadable'
  }
}

/** For the whole program, so that not too many are compared at the same time. */
export const compareArchives: ArchiveComparison = createArchiveComparison()
