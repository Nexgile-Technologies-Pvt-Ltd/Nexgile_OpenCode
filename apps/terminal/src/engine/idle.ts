/** When the engine ends by itself: a while after its last window, and not while it works. */
export interface IdleOptions {
  /** A window is there, or a chat works. */
  isNeeded: () => boolean
  /** Says where the engine is, and takes that back. Nobody new finds it in between. */
  publish: () => void
  withdraw: () => void
  end: () => void
  idleMs: number
  lookEveryMs: number
  /** How long somebody takes at most from reading where the engine is until it knows of them. */
  lastLookMs: number
}

/**
 * Whoever read in the last moment where the engine is comes, is let in, and would be cut off in the middle of what they ask: a command that comes half a
 * minute after the one before then said "The engine is gone". So nobody new is sent here first, and only when nobody was on the way is it the end.
 */
export function endWhenIdle({ isNeeded, publish, withdraw, end, idleMs, lookEveryMs, lastLookMs }: IdleOptions): () => void {
  let neededAt = Date.now()
  let withdrawnAt: number | null = null
  const timer = setInterval(() => {
    const now = Date.now()
    if (isNeeded()) {
      neededAt = now
      if (withdrawnAt !== null) { withdrawnAt = null; publish() }
    } else if (withdrawnAt === null) {
      if (now - neededAt >= idleMs) { withdrawnAt = now; withdraw() }
    } else if (now - withdrawnAt >= lastLookMs) {
      clearInterval(timer)
      end()
    }
  }, Math.min(lookEveryMs, lastLookMs))
  return () => clearInterval(timer)
}
