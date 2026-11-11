/**
 * THR-14: a chat keeps its newest journey runs only (`run_journeys` writes one folder a rerun, with
 * each journey's trace and video), but never removes a run whose recording an open thread's
 * report still shows: those files are named in `keep`. Once the thread is resolved its runs go as
 * any other. Node-only.
 */

import { readdirSync, rmSync, statSync } from 'node:fs'
import { join, relative, isAbsolute, sep } from 'node:path'

/** The journey runs a chat keeps, newest first, besides those an open thread's report shows. */
export const JOURNEY_RUNS_KEPT = 10

/**
 * Removes the run folders in `runsDir` past the newest `kept` (folders are named by the time the
 * run started), except a folder holding one of the files in `keep`. Returns the removed folders.
 */
export function pruneJourneyRuns(runsDir: string, options: { kept?: number; keep?: readonly string[] } = {}): string[] {
  const kept = Math.max(1, options.kept ?? JOURNEY_RUNS_KEPT)
  let names: string[]
  try {
    names = readdirSync(runsDir).filter(name => {
      try { return statSync(join(runsDir, name)).isDirectory() } catch { return false }
    })
  } catch {
    return []
  }
  const shown = (folder: string) => (options.keep ?? []).some(file => {
    const rel = relative(folder, file)
    return !!rel && !rel.startsWith('..') && !isAbsolute(rel) && !rel.startsWith(`..${sep}`)
  })
  const removed: string[] = []
  for (const name of names.sort().reverse().slice(kept)) {
    const folder = join(runsDir, name)
    if (shown(folder)) continue
    try {
      rmSync(folder, { recursive: true, force: true })
      removed.push(folder)
    } catch {
      // A run that cannot go now goes at a later prune.
    }
  }
  return removed
}
