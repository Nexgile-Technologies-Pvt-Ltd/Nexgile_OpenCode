/** How a reading of a source ends, whatever it reads: at its end, in the middle, or with a rest after which another program can go on. */
import type { Clock } from '../contracts/index.ts'
import { type HeldReading, type ReadingRow, restReading, restsOf, type Store } from '../store/index.ts'

export type WhyGivenUp =
  | 'no_answer' | 'busy' | 'too_long' | 'connection' | 'no_room'
  /** A document system does not take the account of the connection, or the account may not do this. */
  | 'refused'
  /** What somebody has chosen there is not there any more. */
  | 'place_gone'
  /** There is no browser in which its pages could be opened (KNW-3). */
  | 'no_browser'
  /** The program itself has failed at the same place again and again. */
  | 'program'
/** How the reading has ended. `rest`: later there is more of it. */
export type Ended =
  | { kind: 'read' }
  | { kind: 'given_up'; why: WhyGivenUp; aboutWhy: string | null }
  | { kind: 'rest'; until: Date }
  | { kind: 'taken' }

export interface Work {
  areaId: string
  reading: ReadingRow
  held: HeldReading
  signal: AbortSignal
  until(): Date
  /** Somebody has stopped the area. */
  isStopped(): Promise<boolean>
}

export const LONGEST_REST_MS = 3_600_000
export const RESTS_MS = [60_000, 300_000, 900_000] as const
export const LONGEST_READING_MS = 86_400_000

/** `again`: addresses that got no good answer, and are asked for once more. `isCounted` false: it only waits for its turn here, and says nothing about the site. */
export class Rest extends Error {
  constructor(readonly why: 'busy' | 'no_answer' | 'no_browser', readonly aboutWhy: string | null, readonly ms: number | null, readonly again: readonly string[], readonly isCounted = true) {
    super('The site is left alone for a while.')
  }
}
export class GivenUp extends Error {
  constructor(readonly why: Exclude<WhyGivenUp, 'busy' | 'program'>, readonly aboutWhy: string | null) {
    super('This reading cannot go on.')
  }
}
export class Taken extends Error {}

export async function endingOf(parts: EndingParts, work: Work, run: () => Promise<void>): Promise<Ended> {
  try {
    await run()
    return { kind: 'read' }
  } catch (err) {
    work.signal.throwIfAborted()
    if (err instanceof Taken) return { kind: 'taken' }
    if (err instanceof GivenUp) return { kind: 'given_up', why: err.why, aboutWhy: err.aboutWhy }
    if (err instanceof Rest) return restOrEnd(parts, work, err)
    throw err
  }
}

type EndingParts = { store: Store; clock: Pick<Clock, 'now'> }
/** Later once more, with a longer pause each time. After the last one the reading is over. */
export async function restOrEnd({ store, clock }: EndingParts, { areaId, held }: Pick<Work, 'areaId' | 'held'>, { why, aboutWhy, ms, again, isCounted = true }: { why: WhyGivenUp; aboutWhy: string | null; ms: number | null; again: readonly string[]; isCounted?: boolean }): Promise<Ended> {
  // what came before this rest ends the row of them, and only the database knows that when another program had it
  const rests = await store.inArea(areaId, (tx) => restsOf(tx, held), 'sources.rests')
  if (rests === null) return { kind: 'taken' }
  if (isCounted && rests >= RESTS_MS.length) return { kind: 'given_up', why, aboutWhy }
  const until = new Date(clock.now().getTime() + Math.min(Math.max(ms ?? 0, isCounted ? RESTS_MS[rests]! : 0), LONGEST_REST_MS))
  await store.inArea(areaId, (tx) => restReading(tx, held, until, again, isCounted), 'sources.rest')
  return { kind: 'rest', until }
}

/** So many of them at the same time. The first one that fails ends the others, and says why. */
export async function eachAtOnce<T>(items: readonly T[], ways: number, outer: AbortSignal, run: (item: T, signal: AbortSignal) => Promise<void>): Promise<void> {
  const over = new AbortController()
  const signal = AbortSignal.any([outer, over.signal])
  const waiting = [...items]
  const ends = await Promise.allSettled(Array.from({ length: Math.min(ways, items.length) }, async () => {
    try {
      for (let item = waiting.shift(); item !== undefined && !signal.aborted; item = waiting.shift()) await run(item, signal)
    } catch (err) {
      over.abort()
      throw err
    }
  }))
  outer.throwIfAborted()
  // the first one that has said why, and not those that were ended by it
  const problem = ends.find((end) => end.status === 'rejected' && (end.reason instanceof Rest || end.reason instanceof GivenUp || end.reason instanceof Taken))
    ?? ends.find((end) => end.status === 'rejected' && (end.reason as Error | null)?.name !== 'AbortError')
  if (problem) throw (problem as PromiseRejectedResult).reason
}
