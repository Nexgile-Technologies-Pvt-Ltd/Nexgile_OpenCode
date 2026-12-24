/**
 * Git's lock files a killed runner left in a checkout. Git makes `index.lock`, `HEAD.lock` and the like while it changes
 * a repository and removes them at its end; a runner killed in the middle of a commit, a checkout or a fetch leaves them,
 * and every later commit or fetch then fails with "Another git process seems to be running in this repository". At the
 * runner's start none can be: the volume has one runner (`volume.ts`) and nothing has run Git yet, so they are removed.
 */
import { type Dirent, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

/** Where Git keeps no locks, or only the person's own files are. */
const SKIPPED = new Set(['hooks', 'logs', 'lfs'])
/** Of the object store, which can hold many files, only the folders with a lock. */
const OBJECT_FOLDERS = ['.', 'info', join('info', 'commit-graphs'), 'pack']
/** Deeper than any branch name a person writes. */
const MAX_DEPTH = 32

/** Removes the lock files of one `.git` folder, its worktrees' and its submodules' among them; answers their paths. */
export function removeLeftLocks(gitDir: string): string[] {
  const removed: string[] = []
  const entriesOf = (dir: string): Dirent[] => {
    try {
      return readdirSync(dir, { withFileTypes: true })
    } catch {
      return []
    }
  }
  const locksOf = (dir: string, entries: Dirent[]) => {
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.lock')) continue
      const path = join(dir, entry.name)
      try {
        rmSync(path)
        removed.push(path)
      } catch {
        // Git says which file is in its way
      }
    }
  }
  const walk = (dir: string, depth: number) => {
    const entries = entriesOf(dir)
    locksOf(dir, entries)
    if (depth >= MAX_DEPTH) return
    for (const entry of entries) {
      // A symbolic link is no directory here: nothing outside the checkout is touched
      if (!entry.isDirectory() || SKIPPED.has(entry.name)) continue
      const path = join(dir, entry.name)
      if (entry.name === 'objects') for (const folder of OBJECT_FOLDERS) locksOf(join(path, folder), entriesOf(join(path, folder)))
      else walk(path, depth + 1)
    }
  }
  walk(gitDir, 0)
  return removed.sort()
}
