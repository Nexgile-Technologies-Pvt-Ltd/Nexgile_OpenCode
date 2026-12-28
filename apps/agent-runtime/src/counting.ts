/**
 * Counts what the runs did that are older than the tables with the facts of the runs (OBS-1), the newest first, in each area that finds its
 * runs by everything. The database counts every other run by itself. So this comes to an end once, and then never has work again.
 *
 * Several programs may do it at the same time, and one that is killed loses nothing: a run that is counted already stays as it is, and the
 * place where the others go on is written down after each page.
 */
import { pause } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { countOldRuns, listRunsToCount, noteCounted, type Store } from '@nexgile/agent-runtime/store'
import { hasFeature } from './features.ts'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

/** So few that whoever writes a run of them waits for a moment only. */
const PAGE = 50
/** The database has other work, too. */
const BETWEEN_MS = 50
/** After a failure, such as a database that is away. */
const AGAIN_MS = 60_000

export function countingPart({ settings, store, clock, log }: { settings: Settings; store: Store; clock: Clock; log: Log }): Part {
  const stopped = new AbortController()
  const { signal } = stopped
  let loops: Promise<unknown> = Promise.resolve()

  /** Null: there are no older runs any more. */
  const page = async (area: string): Promise<number | null> => {
    const ids = await store.inArea(area, (tx) => listRunsToCount(tx, PAGE), 'counting')
    const held = ids.length === 0 ? [] : await store.inArea(area, (tx) => countOldRuns(tx, ids), 'counting')
    for (const id of held) await store.inArea(area, (tx) => countOldRuns(tx, [id], { wait: true }), 'counting')
    await store.inArea(area, (tx) => noteCounted(tx, ids.at(-1) ?? null), 'counting')
    return ids.length === 0 ? null : ids.length
  }

  const count = async (area: string): Promise<void> => {
    let runs = 0
    while (!signal.aborted) {
      let wait = BETWEEN_MS
      try {
        const counted = await page(area)
        if (counted === null) {
          if (runs > 0) log.info('old_runs_counted', { area, runs })
          return
        }
        runs += counted
      } catch (err) {
        wait = AGAIN_MS
        log.error('counting_failed', { area, ...errorWords(err) })
      }
      await pause(clock, wait, signal).catch(() => {})
    }
  }

  return {
    name: 'counting',
    start: async () => {
      loops = Promise.all(settings.areas.filter(({ id }) => hasFeature(settings, id, 'runs')).map(({ id }) => count(id)))
    },
    stop: async () => {
      stopped.abort()
      await loops
    },
  }
}
