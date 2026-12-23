/**
 * How much of the machine the hosted code index may use (RPO-6).
 *
 * The index stays in memory while the workspace runs, so its room is a share of the workspace's memory, not what is free
 * at one moment: a share that moved would take files out and read them again. Measured in docs/cloud/code-index.md
 * ("Memory and time"): a file of real code needs about 9 KB, so the smallest workspace holds some 40,000 files and the
 * largest some 150,000. 20,000 files of a repository are indexed whatever they need, as on every machine before.
 */
import { readdirSync, statfsSync, statSync } from 'node:fs'
import { totalmem } from 'node:os'
import { join } from 'node:path'
import type { IndexBudget } from '@nexgile/shared/codebase-index'
import { cgroupLimitMb, runnerMemoryShort } from '../code-graph/limits.ts'

const MB = 1024 * 1024
/** Of the workspace's memory, for the indexes of all its repositories. */
export const INDEX_MEMORY_SHARE = 0.15
/** On top of that for the folders a run works on. */
export const OPEN_AREAS_MEMORY_SHARE = 0.05
/** So many files of a repository are indexed whatever they need. */
export const INDEX_MIN_FILES = 20_000
/** The kept copy of an index needs up to half as much on the disk as the index in memory. */
const DISK_PER_BYTE = 0.5
/** This much of the disk stays free for the person's own work. */
export const DISK_RESERVE_MB = 1024
/** The room moves in steps, so that a few files more or less in one repository do not move another one's. */
const STEP = 16 * MB

/** What the indexes of a workspace may need together, in bytes. */
export interface CodeIndexRoom {
  bytes: number
  openBytes: number
  /** Of each repository, whatever they need; INDEX_MIN_FILES when absent (tests make it less). */
  minFiles?: number
}

const stepped = (bytes: number): number => Math.max(0, Math.floor(bytes / STEP) * STEP)

/** The room on a machine of `memoryMb` whose disk has `diskMb` for the kept copies (those there are count as free). */
export function codeIndexRoom(memoryMb: number, diskMb: number | null = null): CodeIndexRoom {
  const disk = diskMb === null ? Number.POSITIVE_INFINITY : Math.max(0, diskMb - DISK_RESERVE_MB) / DISK_PER_BYTE
  const both = Math.min(memoryMb * (INDEX_MEMORY_SHARE + OPEN_AREAS_MEMORY_SHARE), disk) * MB
  const bytes = stepped((both * INDEX_MEMORY_SHARE) / (INDEX_MEMORY_SHARE + OPEN_AREAS_MEMORY_SHARE))
  return { bytes, openBytes: stepped(both - bytes) }
}

/** The room of the runner's machine; the kept copies are in `folder`. */
export function runnerIndexRoom(folder: string | null, memoryMb = cgroupLimitMb() ?? totalmem() / MB): CodeIndexRoom {
  let diskMb: number | null = null
  if (folder) {
    try {
      const disk = statfsSync(folder)
      const kept = readdirSync(folder).reduce((sum, name) => sum + statSync(join(folder, name)).size, 0)
      diskMb = (disk.bavail * disk.bsize + kept) / MB
    } catch {
      // The folder comes with the first index: a volume that new is not full
    }
  }
  return codeIndexRoom(memoryMb, diskMb)
}

/** Whether the machine has no memory left for another file, once what is not used any more is given back. */
export function indexMustStop(isShort: () => boolean = runnerMemoryShort): boolean {
  if (!isShort()) return false
  Bun.gc(true)
  return isShort()
}

/** What each repository may use while its project may not choose, or the switch is off: 20,000 files and no more. */
export const FIXED_BUDGET: IndexBudget = { bytes: 0, openBytes: 0, minFiles: INDEX_MIN_FILES }

/**
 * The part of `room` for one of `repositories` repositories: an equal share at least, and what the others leave.
 * `others` is what each of the others needs, or null before it was indexed: it can still ask for its share. `opened`
 * repositories have folders that a run works on.
 */
export function budgetOf(room: CodeIndexRoom, repositories: number, others: ReadonlyArray<number | null>, opened = 1): IndexBudget {
  const share = room.bytes / Math.max(1, repositories)
  const left = room.bytes - others.reduce<number>((sum, bytes) => sum + (bytes ?? share), 0)
  return { bytes: stepped(Math.max(share, left)), openBytes: stepped(room.openBytes / Math.max(1, opened)), minFiles: room.minFiles ?? INDEX_MIN_FILES }
}
