/** A question that runs at a warehouse: how long to wait before the next look, and that it ends over there when nobody waits for it here. */
import type { ReadLabel } from '../driver.ts'
import { SqlFailure } from '../failure.ts'
import { waited } from './pause.ts'

const FIRST_MS = 25
const MOST_MS = 2_000
/** So long somebody goes on in the background to end a question. */
const END_WITHIN_MS = 60_000

/** Looks again and again, with growing pauses, until `look` gives something. */
export async function looked<T>(look: () => Promise<T | null>, signal: AbortSignal): Promise<T> {
  for (let pause = FIRST_MS; ; pause = Math.min(pause * 2, MOST_MS)) {
    const found = await look()
    if (found !== null) return found
    await waited(pause, signal)
  }
}

/** Questions that are being ended in the background, for a test and for a program that stops. */
const ending = new Set<Promise<void>>()
export const allEnded = async (): Promise<void> => { while (ending.size > 0) await Promise.all(ending) }

/** Ends a question over there, and lets nobody wait for it. The limit of time that it was sent with is there when this does not get through. */
export function endLater(end: (signal: AbortSignal) => Promise<unknown>): void {
  const work = end(AbortSignal.timeout(END_WITHIN_MS)).then(() => {}, () => {}).finally(() => ending.delete(work))
  ending.add(work)
}

/** Nobody knows what became of a question that was sent, so a failure on the way to its answer is never "not sent". */
export const afterSending = (error: unknown): unknown => (error instanceof SqlFailure && error.kind === 'not_sent' ? new SqlFailure('not_known', error.code === 'too_many_calls' ? 'busy' : error.code, error.message) : error)

/** What went wrong before the question was sent. A statement on the way to it changes nothing and costs nothing. */
export const beforeAsking = (error: unknown): unknown => (error instanceof SqlFailure && error.kind === 'not_known' ? new SqlFailure('not_sent', error.code, error.message, error.mayPass) : error)

const stillAsleep = (title: string, name: string): SqlFailure => new SqlFailure('not_sent', 'too_many_calls', `The warehouse "${name}" of ${title} was asleep, and it needs longer to wake up than this call may take. Nothing was asked yet.`)

const isTimeout = (reason: unknown): boolean => (reason as { code?: unknown } | null)?.code === 'timeout' || (reason as { name?: unknown } | null)?.name === 'TimeoutError'

/** Wakes a warehouse up with `ask`, a question that reads nothing. Whoever cannot wait so long is told that nothing was asked. */
export async function wokenUp({ title, warehouse, mayWaitMs }: { title: string; warehouse: string; mayWaitMs: number }, signal: AbortSignal, ask: (signal: AbortSignal) => Promise<unknown>): Promise<void> {
  const late = AbortSignal.timeout(mayWaitMs)
  try {
    await ask(AbortSignal.any([signal, late]))
  } catch (error) {
    if (signal.aborted && !isTimeout(signal.reason)) throw signal.reason
    throw signal.aborted || late.aborted || isTimeout(error) ? stillAsleep(title, warehouse) : error
  }
}

export function tooManyBytes(title: string, stated: number, most: number): SqlFailure {
  return new SqlFailure('refused', 'too_expensive', `${title} says that this question would read ${megabytes(stated)}, and the connection allows ${megabytes(most)} for one question. It was not asked. Ask for fewer days or fewer columns, or let an administrator raise "most_megabytes".`)
}

const MEGABYTE = 1_000_000
export const bytesOf = (megabytes: number): number => megabytes * MEGABYTE
const megabytes = (bytes: number): string => `${(bytes / MEGABYTE).toLocaleString('en-US', { maximumFractionDigits: bytes < 10 * MEGABYTE ? 1 : 0 })} MB`

/** What stands beside each question over there. It names no person and nothing of a case. */
export const labelParts = ({ area, agent, run }: ReadLabel): Record<string, string> => ({ by: 'nexgile', area, ...(agent !== null && { agent }), ...(run === null ? { for: 'catalogue' } : { run }) })
/** The same as one line of JSON, for a system that keeps one text. */
export const labelText = (label: ReadLabel): string => JSON.stringify(labelParts(label))

/** What is kept for the sessions of one connection. */
export async function keptFor<T>(kept: Map<string, unknown>, key: string, { now, forMs, isFresh = false }: { now: number; forMs: number; isFresh?: boolean }, ask: () => Promise<T>): Promise<T> {
  const known = kept.get(key) as { at: number; value: T } | undefined
  if (known && !isFresh && now - known.at < forMs) return known.value
  const value = await ask()
  kept.set(key, { at: now, value })
  return value
}
