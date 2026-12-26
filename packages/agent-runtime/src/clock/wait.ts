/** `setTimeout` takes 24.8 days at most, and does more at once. Longer waits are cut into pieces. */
const LONGEST = 2 ** 31 - 1

/**
 * Until `now` says that it is `time`. When `signal` is aborted, it rejects with the reason of the signal. `waits` gets what looks again: for
 * whoever sets this clock.
 */
export function waitBy(now: () => number, time: Date, signal?: AbortSignal, waits?: Set<() => void>): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    let timer: ReturnType<typeof setTimeout> | undefined
    const end = () => {
      clearTimeout(timer)
      waits?.delete(look)
      reject(signal!.reason)
    }
    const look = () => {
      clearTimeout(timer)
      // A timer can be early by a part of a millisecond, and the clock can have been set back meanwhile
      const left = time.getTime() - now()
      if (left > 0) {
        timer = setTimeout(look, Math.min(left, LONGEST))
        return
      }
      signal?.removeEventListener('abort', end)
      waits?.delete(look)
      resolve()
    }
    signal?.addEventListener('abort', end, { once: true })
    waits?.add(look)
    look()
  })
}
