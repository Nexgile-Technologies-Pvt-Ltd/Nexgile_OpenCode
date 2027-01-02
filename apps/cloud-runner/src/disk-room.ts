/**
 * The workspace makes room by itself before its disk is full (README.md, "Disk").
 *
 * At 95% used nobody can start a chat or a thread any more (`disk-watch.ts`), and whoever reads that has to find out what takes the room. In a
 * workspace that is used every day that is mostly what threads left: each has a copy of the code and of what its setup installs, and one whose
 * commits are pushed nowhere keeps it after it is resolved. So while the disk is short, what nobody works with is given back, one step after the
 * other, until there is room again.
 *
 * Short is not only a share: a volume on a machine of the customer's own, or on a developer's, has the whole disk of that machine, and 85% of a
 * terabyte leaves more free than the largest workspace has. The same goes for its places for files (`usedFiles`).
 */
import { statfsSync } from 'node:fs'
import { usedBlocks, usedFiles, type DiskState, type StatFsLike } from './disk-watch.ts'

const GIB = 1024 ** 3
export const SHORT_AT = 0.85
export const ENOUGH_BELOW = 0.8
/** Short with less of it free; enough, also on a large disk, with so much. */
export const FREE_BYTES = { short: 8 * GIB, enough: 10 * GIB } as const
export const FREE_FILES = { short: 500_000, enough: 700_000 } as const
/** With so much free a large disk has enough from here on: below it the workspace takes new work again (`DISK_CLEAR_BELOW`). */
export const ENOUGH_ON_LARGE_BELOW = 0.9
/** When everything that may go has gone and the disk is as full as before, it is looked at again after this time. */
export const MAKE_ROOM_AGAIN_MS = 10 * 60_000

export interface Room {
  usedRatio: number
  freeBytes: number
  /** Of its places for files; absent where there is no such limit. */
  files?: { usedRatio: number; free: number }
}

export interface DiskRoomStep {
  name: string
  /** Gives back what it can until `hasRoom`; returns how many things went. */
  run(hasRoom: () => boolean): Promise<number>
}

export interface DiskRoomOptions {
  /** The volume as it is now; null when it cannot be read. */
  read: () => Room | null
  steps: readonly DiskRoomStep[]
  log: (event: { before: Room; after: Room | null; gone: Record<string, number>; failed?: Record<string, string> }) => void
  now?: () => number
}

/** The room of the volume at `path`. */
export function readRoom(path: string, statfs: (path: string) => StatFsLike = statfsSync): Room | null {
  try {
    const stats = statfs(path)
    const ratio = usedBlocks(stats)
    const files = usedFiles(stats)
    if (ratio === null) return null
    return { usedRatio: ratio, freeBytes: Number(stats.bavail) * Number(stats.bsize), ...(files !== null && { files: { usedRatio: files, free: Number(stats.ffree) } }) }
  } catch {
    return null
  }
}

const sides = ({ usedRatio, freeBytes, files }: Room) => [{ usedRatio, free: freeBytes, limit: FREE_BYTES }, ...(files ? [{ ...files, limit: FREE_FILES }] : [])]
const isShort = (room: Room): boolean => sides(room).some(({ usedRatio, free, limit }) => usedRatio >= SHORT_AT && free < limit.short)
const isEnough = (room: Room): boolean =>
  sides(room).every(({ usedRatio, free, limit }) => usedRatio < ENOUGH_BELOW || (usedRatio < ENOUGH_ON_LARGE_BELOW && free >= limit.enough))

/** What hears of each check of the disk (`DiskWatchOptions.onCheck`). Resolves once the room is made, or at once when nothing is to be done. */
export function createDiskRoom(opts: DiskRoomOptions): (state: Pick<DiskState, 'full'>) => Promise<void> {
  const now = opts.now ?? Date.now
  let running: Promise<void> | null = null
  let again = -Infinity
  let wasFull = false

  const make = async (before: Room) => {
    const gone: Record<string, number> = {}
    const failed: Record<string, string> = {}
    const hasRoom = () => {
      const room = opts.read()
      // A volume that cannot be read says nothing about its room: then nothing more goes
      return room === null || isEnough(room)
    }
    for (const step of opts.steps) {
      if (hasRoom()) break
      try {
        gone[step.name] = await step.run(hasRoom)
      } catch (error) {
        failed[step.name] = error instanceof Error ? error.message : String(error)
      }
    }
    again = now() + MAKE_ROOM_AGAIN_MS
    opts.log({ before, after: opts.read(), gone, ...(Object.keys(failed).length > 0 && { failed }) })
  }

  return ({ full }) => {
    // Full since this check: that does not wait for the next time
    const isNew = full && !wasFull
    wasFull = full
    if (running || (now() < again && !isNew)) return Promise.resolve()
    const room = opts.read()
    if (room === null || !(full || isShort(room))) return Promise.resolve()
    running = make(room).finally(() => { running = null })
    return running
  }
}
