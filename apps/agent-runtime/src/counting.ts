/**
 * Counts what the runs did that are older than the tables with the facts of the runs (OBS-1), or than a number that came later (SEE-3, SEE-4), the
 * newest first, in each area that finds its runs by everything or has reports of its use. The database counts every other run by itself. So this comes
 * to an end once, and then never has work again.
 *
 * Several programs may do it at the same time, and one that is killed loses nothing: a run that is counted already stays as it is, and the
 * place where the others go on is written down after each page.
 */
import { pause } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { type AreaTx, countOldRuns, listRunsToCount, listRunsToPay, listRunsToSum, noteCounted, notePaid, noteSummed, payOldRuns, type Store, sumOldRuns } from '@nexgile/agent-runtime/store'
import { hasFeature } from './features.ts'
import { errorWords, type Log } from './log.ts'
import { type HearsOfParts, workWhereOn } from './new-parts/where-on.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

/** So few that whoever writes a run of them waits for a moment only. */
const PAGE = 50
/** Nothing of the record is read for these. */
const LIGHT_PAGE = 500
/** The database has other work, too. */
const BETWEEN_MS = 50
/** After a failure, such as a database that is away. */
const AGAIN_MS = 60_000

/** What is counted: the next runs of a page, the work with them, and the place up to which it is done. */
interface Round {
  most: number
  next(tx: AreaTx, most: number): Promise<string[]>
  count(tx: AreaTx, runIds: readonly string[], options?: { wait?: boolean }): Promise<string[]>
  note(tx: AreaTx, last: string | null): Promise<void>
}
/** The later numbers first: the runs that lack only these are newer than those that lack everything. */
const ROUNDS: readonly Round[] = [
  { most: LIGHT_PAGE, next: listRunsToPay, count: payOldRuns, note: notePaid },
  { most: PAGE, next: listRunsToSum, count: sumOldRuns, note: noteSummed },
  { most: PAGE, next: listRunsToCount, count: countOldRuns, note: noteCounted },
]

export function countingPart({ settings, areaSettings, store, clock, log }: { settings: Pick<Settings, 'areas'>; areaSettings: HearsOfParts; store: Store; clock: Clock; log: Log }): Part {
  /** Null: there are no older runs any more. */
  const page = async (area: string, round: Round): Promise<number | null> => {
    const ids = await store.inArea(area, (tx) => round.next(tx, round.most), 'counting')
    const held = ids.length === 0 ? [] : await store.inArea(area, (tx) => round.count(tx, ids), 'counting')
    for (const id of held) await store.inArea(area, (tx) => round.count(tx, [id], { wait: true }), 'counting')
    await store.inArea(area, (tx) => round.note(tx, ids.at(-1) ?? null), 'counting')
    return ids.length === 0 ? null : ids.length
  }

  const count = async (area: string, signal: AbortSignal): Promise<void> => {
    let runs = 0
    const rounds = [...ROUNDS]
    while (!signal.aborted) {
      let wait = BETWEEN_MS
      try {
        const counted = await page(area, rounds[0]!)
        if (counted === null) {
          rounds.shift()
          if (rounds.length > 0) continue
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

  const work = workWhereOn({ areas: settings.areas, isOn: (area) => hasFeature(settings, area, 'runs') || hasFeature(settings, area, 'usage'), areaSettings, work: count })
  return { name: 'counting', start: async () => work.start(), stop: () => work.stop() }
}
