/**
 * **Check disk use** on Project settings → Folders (THR-21): what the project's thread worktrees
 * take on disk. Measured only when the person asks, since walking a worktree with its
 * `node_modules` takes seconds.
 *
 * A thread names its worktree in its record (`worktree`, THR-05). Only folders that still exist
 * count; symbolic links are counted as links, never followed, so a link out of the worktree
 * never adds another folder's size.
 */

import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'

export interface WorktreeDiskUse {
  /** Bytes the worktrees take. */
  bytes: number
  /** How many of the threads' worktrees are on disk. */
  worktrees: number
}

/** The worktree paths a project's thread records name (THR-05's `worktree`), once each. */
export function threadWorktreePaths(threads: ReadonlyArray<Record<string, unknown>>): string[] {
  const paths = new Set<string>()
  for (const thread of threads) {
    const worktree = thread.worktree
    const path = typeof worktree === 'string' ? worktree : worktree && typeof worktree === 'object' ? (worktree as { path?: unknown }).path : undefined
    if (typeof path === 'string' && path.trim()) paths.add(path.trim())
  }
  return [...paths]
}

/** How many files are looked at at once: one after the other, eleven worktrees of 25,000 files took 13 s, now 2. */
const AT_ONCE = 64

/**
 * What a file takes on disk: its blocks, as the button says and as `du` counts, so many small files are not
 * made less than they are. Windows has no blocks: the length there.
 */
const onDisk = (info: { size: number; blocks?: number }): number => (info.blocks ? info.blocks * 512 : info.size)

/** What everything under `path` takes on disk, links counted as links. */
async function sizeOf(path: string): Promise<number> {
  let total = 0
  const waiting = [path]
  const look = async (current: string): Promise<void> => {
    try {
      const info = await lstat(current)
      total += onDisk(info)
      if (!info.isDirectory()) return
      for (const name of await readdir(current)) waiting.push(join(current, name))
    } catch {
      // Gone meanwhile, or not readable: it is left out
    }
  }
  while (waiting.length > 0) await Promise.all(waiting.splice(-AT_ONCE).map(look))
  return total
}

/** What the worktrees at `paths` take on disk; a path that is gone is left out. */
export async function measureWorktreeDiskUse(paths: readonly string[]): Promise<WorktreeDiskUse> {
  let bytes = 0
  let worktrees = 0
  for (const path of paths) {
    try {
      if (!(await lstat(path)).isDirectory()) continue
    } catch {
      continue
    }
    worktrees++
    bytes += await sizeOf(path)
  }
  return { bytes, worktrees }
}
