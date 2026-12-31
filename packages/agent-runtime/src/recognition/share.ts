/** How several programs share the pages of a file: each page belongs for a short time to the one that reads it, which says again and again that it still does. */
import { pause } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'

export const LEASE_MS = 60_000
const LOOK_MS = 500

/** What the one who reads several pages of a file wants to hear or to say between two of them. */
export interface BetweenPages {
  /** After each page that is done here. */
  onKept?(): Promise<void>
  /** Before each page. False: nobody waits for it now. It is not begun, and stays as it is. */
  mayBegin?(): Promise<boolean>
}

/**
 * Reads these pages, some of them at the same time. `readOnce` says false when somebody else reads the page now: then it is asked again until that one is
 * done, for it can end too early. The first failure ends the others too, and all of them are over before it is told.
 */
export async function shared(pages: readonly number[], atOnce: number, clock: Clock, signal: AbortSignal | undefined, readOnce: (page: number, signal: AbortSignal) => Promise<boolean>): Promise<void> {
  const failed = new AbortController()
  const all = signal ? AbortSignal.any([signal, failed.signal]) : failed.signal
  const next = pages.values()
  const ofOthers: number[] = []
  const lanes = await Promise.allSettled(Array.from({ length: Math.min(atOnce, pages.length) }, async () => {
    try {
      for (const page of next) if (!(await readOnce(page, all))) ofOthers.push(page)
      for (let page = ofOthers.shift(); page !== undefined; page = ofOthers.shift()) while (!(await readOnce(page, all))) await pause(clock, LOOK_MS, all)
    } catch (error) {
      failed.abort(error)
      throw error
    }
  }))
  const broken = lanes.find((lane) => lane.status === 'rejected')
  signal?.throwIfAborted()
  if (broken) throw failed.signal.reason
}

export interface Lease {
  clock: Clock
  leaseMs: number
  /** Until when the page is ours now. */
  until: Date
  /** False: somebody else has it now. */
  keep(was: Date, until: Date): Promise<boolean>
  /** Somebody else may have it at once. */
  letGo(was: Date): Promise<void>
}

/**
 * Does the work as long as the page is ours. It calls `end` before it writes down what it has found: then nobody says any more that the page is ours, and
 * the answer is until when it is. False: another program has taken the page over, and the work was ended.
 */
export async function whileOurs({ clock, leaseMs, until, keep, letGo }: Lease, signal: AbortSignal, work: (signal: AbortSignal, end: () => Promise<Date>) => Promise<void>): Promise<boolean> {
  let was = until
  const lost = new AbortController()
  let renewing: Promise<void> = Promise.resolve()
  const holding = setInterval(() => {
    renewing = renewing.then(async () => {
      const next = new Date(clock.now().getTime() + leaseMs)
      if (await keep(was, next)) was = next
      else lost.abort(new Error('Somebody else reads this page now.'))
    }).catch(() => {}) // the database is away: until the end of our time, the page is ours
  }, leaseMs / 3)
  let isDone = false
  try {
    await work(AbortSignal.any([signal, lost.signal]), async () => {
      clearInterval(holding)
      await renewing
      return was
    })
    isDone = true
    return true
  } catch (error) {
    if (!lost.signal.aborted || signal.aborted) throw error
    return false
  } finally {
    clearInterval(holding)
    await renewing
    // when nobody hears of it, its time ends by itself
    if (!isDone) await letGo(was).catch(() => {})
  }
}
