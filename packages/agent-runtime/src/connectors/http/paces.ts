/**
 * Some systems know us by our address on the internet and by no account: arXiv wants one call at a time and three seconds between two of them, from all machines
 * together (`pace.together` of a description). So all areas, all connections and all copies of the program ask in one line, and what they have asked stands in the
 * database. Without one, as on the command line, the line is that of this program.
 */
import { randomUUID } from 'node:crypto'
import { TOO_MANY_CALLS } from '../../contracts/index.ts'
import { beginAlone, countInHour, endAlone, type PaceWait, type Store } from '../../store/index.ts'
import { inWords, paused } from '../deadline.ts'
import { CallFailure } from '../failure.ts'

export type SharedPace = { of: string; everyMs: number } | { of: string; perHour: number }

/** Where it stands who asked last. */
export interface PaceBook {
  begin(pace: { name: string; holder: string; everyMs: number; openMs: number }): Promise<PaceWait>
  end(pace: { name: string; holder: string; everyMs: number }): Promise<void>
  count(pace: { name: string; perHour: number }): Promise<PaceWait>
}

/** So long the others wait for the call of a program that was killed. No call lasts as long. */
const OPEN_MS = 120_000
/** The turn of whoever waits can come at any moment, so it is asked for again and again. */
const [LEAST_WAIT_MS, MOST_WAIT_MS] = [50, 1_000]

export class SharedPaces {
  constructor(private readonly book: PaceBook) {}

  /** Waits until the call may begin. Gives what has to be called when it is over. Rejects when its turn does not come within `mayWaitMs`: then nothing was asked. */
  async enter(pace: SharedPace, system: string, { signal, mayWaitMs }: { signal: AbortSignal; mayWaitMs: number }): Promise<() => Promise<void>> {
    const end = performance.now() + mayWaitMs
    const own = { name: pace.of, holder: randomUUID() }
    for (;;) {
      const wait = 'everyMs' in pace ? await this.book.begin({ ...own, everyMs: pace.everyMs, openMs: OPEN_MS }) : await this.book.count({ name: pace.of, perHour: pace.perHour })
      if (wait === null) break
      // not all of them at the same moment
      const next = Math.min(Math.max(wait, LEAST_WAIT_MS), MOST_WAIT_MS) * (1 + Math.random() / 10)
      if (performance.now() + Math.max(wait, next) > end) throw new CallFailure('not_sent', TOO_MANY_CALLS, `${system} was not called: ${wordsOf(pace)} Its turn did not come within ${inWords(mayWaitMs)}.`)
      await paused(next, signal)
    }
    return async () => {
      // when the database is away for a moment, the next one waits until the call counts as over
      if ('everyMs' in pace) await this.book.end({ ...own, everyMs: pace.everyMs }).catch(() => {})
    }
  }
}
const wordsOf = (pace: SharedPace): string =>
  'everyMs' in pace ? `it takes one call at a time from all areas of this Runtime together, and wants ${inWords(pace.everyMs)} between two of them.` : `it takes ${pace.perHour.toLocaleString('en-US')} calls in an hour from all areas of this Runtime together.`

/** For all copies of the program. */
export const storedPaces = (store: Pick<Store, 'asAdministrator'>): PaceBook => ({
  begin: (pace) => store.asAdministrator((tx) => beginAlone(tx, pace), 'paces.begin'),
  end: (pace) => store.asAdministrator((tx) => endAlone(tx, pace), 'paces.end'),
  count: (pace) => store.asAdministrator((tx) => countInHour(tx, pace), 'paces.count'),
})

/** For this program alone. */
export function pacesHere(): PaceBook {
  const open = new Map<string, string>()
  const nextAt = new Map<string, number>()
  const asked = new Map<string, number[]>()
  return {
    async begin({ name, holder, everyMs }) {
      const wait = (nextAt.get(name) ?? 0) - performance.now()
      if (open.has(name)) return everyMs
      if (wait > 0) return wait
      open.set(name, holder)
      return null
    },
    async end({ name, everyMs }) {
      open.delete(name)
      nextAt.set(name, performance.now() + everyMs)
    },
    async count({ name, perHour }) {
      const now = performance.now()
      const ofHour = (asked.get(name) ?? []).filter((at) => now - at < 3_600_000)
      asked.set(name, ofHour)
      if (ofHour.length >= perHour) return ofHour[0]! + 3_600_000 - now
      ofHour.push(now)
      return null
    },
  }
}
