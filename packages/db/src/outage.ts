/**
 * A database that does not answer for a moment: a restart, a switch to another server, a machine without memory left.
 * A request then ends with 503 and is asked again by whoever sent it. Work that lasts minutes anyway, such as the wait for
 * an agent's answer that was already paid for, holds out instead.
 */
import { DbUnavailableError, isDbUnavailable } from './errors.ts'

/** How long it holds out, when the caller does not say. */
export const OUTAGE_MS = 60_000

/** Runs `run` until the database answered it. What `run` writes must be safe to write twice: a lost connection does not say whether it was written. */
export async function throughOutage<T>(run: () => Promise<T>, options: { forMs?: number; onAway?: (err: DbUnavailableError) => void } = {}): Promise<T> {
  const until = Date.now() + (options.forMs ?? OUTAGE_MS)
  for (let wait = 250; ; wait = Math.min(wait * 2, 5_000)) {
    try {
      return await run()
    } catch (err) {
      if (!isDbUnavailable(err) || err.closed || Date.now() + wait > until) throw err
      options.onAway?.(err)
    }
    await new Promise<void>((resolve) => setTimeout(resolve, wait))
  }
}
