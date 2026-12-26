/**
 * A page whose document is gone (deleted, or not this person's any more) turns to "Page not found". It waits with that
 * while its editor holds words that never reached the server: they were typed offline, nobody else has them, and the only
 * place that offers to copy them (`UnsentChangesBanner`) is on this page. The editor says so with `onUnsent`; a page that
 * learns from the project's events that something is gone leaves through `leave`.
 */
import { useRef } from 'react'

export interface UnsentHold {
  /** What `SpecDocumentEditor` calls: true while it holds such words, false once they are sent, copied and dismissed, or the editor is closed. */
  onUnsent(unsent: boolean): void
  /** Runs `go` now, or as soon as nothing is unsent any more. For one `what`, the last call counts. */
  leave(what: string, go: () => void): void
  /** `what` is there after all: a `go` that waits for it is forgotten. */
  stay(what: string): void
}

export function createUnsentHold(): UnsentHold {
  let unsent = false
  const waiting = new Map<string, () => void>()
  return {
    onUnsent(now) {
      unsent = now
      if (unsent) return
      const all = [...waiting.values()]
      waiting.clear()
      for (const go of all) go()
    },
    leave(what, go) {
      if (unsent) waiting.set(what, go)
      else go()
    },
    stay(what) {
      waiting.delete(what)
    },
  }
}

/** One hold for as long as the page is open. */
export function useUnsentHold(): UnsentHold {
  const hold = useRef<UnsentHold | null>(null)
  hold.current ??= createUnsentHold()
  return hold.current
}
