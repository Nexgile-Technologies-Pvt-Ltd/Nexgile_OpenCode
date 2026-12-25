/**
 * A clock that runs faster, the same one for the Runtimes and the business systems (GTW-8). The Runtime waits 5 minutes for late work and looks
 * again after half an hour and after a day. So all of that is met as it is, and the run ends in minutes.
 */
import type { Clock } from '@nexgile/agent-runtime/contracts'

export interface FastClockOptions {
  /** The moment of the real clock at which both show the same time. */
  from: number
  /** How many seconds pass in one second. */
  speed: number
  /** The clock is so far ahead, in milliseconds: how it is after a night. */
  ahead?: number
}

export function fastClock({ from, speed, ahead = 0 }: FastClockOptions): Clock {
  const now = () => new Date(from + (Date.now() - from) * speed + ahead)
  return {
    now,
    waitUntil(time, signal) {
      return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(signal.reason)
        let timer: ReturnType<typeof setTimeout> | undefined
        const end = () => {
          clearTimeout(timer)
          reject(signal!.reason)
        }
        const look = () => {
          const left = (time.getTime() - now().getTime()) / speed
          if (left > 0) {
            timer = setTimeout(look, Math.min(Math.ceil(left), 2 ** 31 - 1))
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
}
