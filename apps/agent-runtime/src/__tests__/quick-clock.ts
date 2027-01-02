/** A clock for tests of what the Runtime does by itself, again and again: hours are over in a minute. */
import type { Clock } from '@nexgile/agent-runtime/contracts'

const { setTimeout: later } = globalThis
/** An hour is over in twelve seconds. */
const TIMES = 300

/** `now()` of the machine at the beginning, and from there on everything comes sooner. */
export function quickClock(): Clock {
  const [at, from] = [Date.now(), performance.now()]
  const now = (): number => at + (performance.now() - from) * TIMES
  return {
    now: () => new Date(now()),
    async waitUntil(time, signal) {
      signal?.throwIfAborted()
      for (let left = time.getTime() - now(); left > 0; left = time.getTime() - now())
        await new Promise<void>((resolve, reject) => {
          const end = (): void => (clearTimeout(timer), reject(signal!.reason))
          const timer = later(() => (signal?.removeEventListener('abort', end), resolve()), Math.min(left / TIMES, 2 ** 31 - 1))
          signal?.addEventListener('abort', end, { once: true })
        })
    },
  }
}
