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

/** So many are kept. One says at most 300 changes. */
const MOST_KEPT = 50

/**
 * Two releases never change, so what was found about them stays true. And several parts of a page, and several people, ask for the same comparison at the same time, when somebody
 * is about to activate one: one process is enough for all of them, and it ends when the last of them has left. `key` names both releases. What took too long is tried anew.
 */
export function keepComparisons(compare: ArchiveComparison, most = MOST_KEPT) {
  const kept = new Map<string, Exclude<Comparison, 'too_large'>>()
  const running = new Map<string, { found: Promise<Comparison>; waiting: number; end: AbortController }>()
  const begin = (key: string, before: ReleaseFile, after: ReleaseFile) => {
    const end = new AbortController()
    const found = compare(before, after, end.signal).then((said) => {
      if (said !== 'too_large' && kept.set(key, said).size > most) kept.delete(kept.keys().next().value!)
      return said
    })
    const one = { found, waiting: 0, end }
    running.set(key, one)
    const over = () => void (running.get(key) === one && running.delete(key))
    found.then(over, over)
    return one
  }
  return async (key: string, before: ReleaseFile, after: ReleaseFile, signal?: AbortSignal): Promise<Comparison> => {
    signal?.throwIfAborted()
    const known = kept.get(key)
    if (known !== undefined) {
      // those that nobody asks for any more are forgotten first
      kept.delete(key)
      kept.set(key, known)
      return known
    }
    const one = running.get(key) ?? begin(key, before, after)
    one.waiting++
    const gone = Promise.withResolvers<never>()
    const leave = (): void => gone.reject(signal!.reason)
    signal?.addEventListener('abort', leave, { once: true })
    try {
      return await Promise.race([one.found, gone.promise])
    } finally {
      signal?.removeEventListener('abort', leave)
      if (--one.waiting === 0 && running.get(key) === one) {
        running.delete(key)
        one.end.abort(signal?.reason)
      }
    }
  }
}

/** For the whole program too. */
export const compareReleases = keepComparisons(compareArchives)
