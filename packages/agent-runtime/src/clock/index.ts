import type { Clock } from '../contracts/index.ts'

export { AtOnce } from './at-once.ts'
export { pause } from './pause.ts'
export { SAME_TIME_MS, SharedClock, type SharedClockParts } from './shared.ts'
export { atOnce, inTurns, Turns } from './turns.ts'

/** `setTimeout` takes 24.8 days at most, and does more at once. Longer waits are cut into pieces. */
const LONGEST = 2 ** 31 - 1

/** The clock of the machine. */
export const systemClock: Clock = {
  now: () => new Date(),
  waitUntil(time, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason)
      let timer: ReturnType<typeof setTimeout> | undefined
      const end = () => {
        clearTimeout(timer)
        reject(signal!.reason)
      }
      const look = () => {
        // A timer can be early by a part of a millisecond, and the clock can have been set back meanwhile
        const left = time.getTime() - Date.now()
        if (left > 0) {
          timer = setTimeout(look, Math.min(left, LONGEST))
          return
        }
        signal?.removeEventListener('abort', end)
        resolve()
      }
      signal?.addEventListener('abort', end, { once: true })
      look()
    })
  },
}
