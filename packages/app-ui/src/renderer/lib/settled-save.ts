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

// One listener for all of them: Chromium calls a window's own listeners in the order they were added, also with `capture`
const leaving = { first: new Set<() => void>(), then: new Set<() => void>() }
/** Saves what the page would save when it goes away, now. */
export const saveBeforeLeaving = () => { for (const saves of [leaving.first, leaving.then]) for (const save of [...saves]) save() }
const pageHidden = () => { if (document.visibilityState === 'hidden') saveBeforeLeaving() }

/**
 * Calls `save` when the page may go away: hidden, reloaded or closed. With `first`, before those without it, for a field
 * that hands its text to the one that saves it.
 */
export function onPageLeaving(save: () => void, { first = false }: { first?: boolean } = {}): () => void {
  // Its own entry, so that the same function given twice is taken away one at a time
  const entry = () => save()
  if (leaving.first.size + leaving.then.size === 0) {
    window.addEventListener('beforeunload', saveBeforeLeaving)
    window.addEventListener('pagehide', saveBeforeLeaving)
    document.addEventListener('visibilitychange', pageHidden)
  }
  const saves = first ? leaving.first : leaving.then
  saves.add(entry)
  return () => {
    if (!saves.delete(entry) || leaving.first.size + leaving.then.size > 0) return
    window.removeEventListener('beforeunload', saveBeforeLeaving)
    window.removeEventListener('pagehide', saveBeforeLeaving)
    document.removeEventListener('visibilitychange', pageHidden)
  }
}
