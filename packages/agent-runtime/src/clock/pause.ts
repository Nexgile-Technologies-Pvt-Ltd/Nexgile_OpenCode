import type { Clock } from '../contracts/index.ts'

/** `setTimeout` takes 24.8 days at most, and does more at once. */
const LONGEST = 2 ** 31 - 1
/** A timer of the machine may be over a little before the clock is there. */
const A_MOMENT_MS = 100

/**
 * Waits for `ms` milliseconds, for whoever looks for something again and again. `clock.waitUntil(now + ms)` waits for a time of the clock
 * instead: when somebody sets a clock back that was a day ahead, it waits for this day, and a program that nobody looks after is silent
 * (#1467). A pause is over then as soon as its milliseconds have passed on the machine.
 *
 * A clock that only stands still, as in a test, is waited for. When `signal` is aborted, it rejects with the reason of the signal.
 */
export async function pause(clock: Clock, ms: number, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted()
  let last = clock.now().getTime()
  const until = last + ms
  while (last < until) {
    const ended = new AbortController()
    const end = () => ended.abort(signal!.reason)
    signal?.addEventListener('abort', end, { once: true })
    let isOver = false
    const timer = setTimeout(() => {
      isOver = true
      ended.abort()
    }, Math.min(until - last + A_MOMENT_MS, LONGEST))
    try {
      return await clock.waitUntil(new Date(until), ended.signal)
    } catch (err) {
      signal?.throwIfAborted()
      if (!isOver) throw err
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', end)
    }
    const now = clock.now().getTime()
    if (now < last) return
    last = now
  }
}
