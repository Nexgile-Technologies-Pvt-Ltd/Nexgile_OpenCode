/**
 * Saves what somebody types once they pause, but not only then: with `maxWait`, also while they go on typing. A plain
 * debounce saves nothing of a message that is written in one go, so a page that goes away in the middle of it (a reload, a
 * closed tab, a role that changed) loses all of it, not only the last words.
 */
export interface SettledSave {
  /**
   * Something changed: `run` is called after `wait` ms (or `ms`, for this change) without another one, at the latest
   * `maxWait` ms after the first.
   */
  touch(run: () => void, ms?: number): void
  /** Runs what waits, now. */
  flush(): void
  /** Forgets what waits. */
  cancel(): void
}

export function createSettledSave(wait: number, maxWait = Number.POSITIVE_INFINITY, now: () => number = Date.now): SettledSave {
  let waiting: { run: () => void; since: number; timer: ReturnType<typeof setTimeout> } | null = null
  const flush = () => {
    if (!waiting) return
    const { run, timer } = waiting
    waiting = null
    clearTimeout(timer)
    run()
  }
  return {
    touch(run, ms = wait) {
      const since = waiting?.since ?? now()
      if (waiting) clearTimeout(waiting.timer)
      waiting = { run, since, timer: setTimeout(flush, Math.max(0, Math.min(ms, since + maxWait - now()))) }
    },
    flush,
    cancel() {
      if (waiting) clearTimeout(waiting.timer)
      waiting = null
    },
  }
}

/**
 * Calls `save` when the page may go away: hidden, reloaded or closed. With `first`, before the listeners without it, for
 * a field that hands its text to the one that saves it.
 */
export function onPageLeaving(save: () => void, { first = false }: { first?: boolean } = {}): () => void {
  const hidden = () => { if (document.visibilityState === 'hidden') save() }
  const options = { capture: first }
  window.addEventListener('beforeunload', save, options)
  window.addEventListener('pagehide', save, options)
  document.addEventListener('visibilitychange', hidden, options)
  return () => {
    window.removeEventListener('beforeunload', save, options)
    window.removeEventListener('pagehide', save, options)
    document.removeEventListener('visibilitychange', hidden, options)
  }
}
