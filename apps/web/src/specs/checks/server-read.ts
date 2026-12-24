/**
 * When the server's checks of an open document are read (`SPEC_SECRET`): once when it opens, then after its text has
 * changed, at most every `refreshMs`. The server reads the stored text, which follows the last change by a few seconds,
 * so a read waits until the text can be there. A key that somebody pastes as the last thing is found too: a text that no
 * read has seen yet always gets one, without another key being pressed.
 */

/** The stored Markdown follows a change by 2 s, and by up to 10 s while people go on typing. */
export const STORED_AFTER_MS = 5_000

export interface ServerRead {
  /** The checks ran on `text`. */
  ran: (text: string) => void
  /** **Retry**: the next run reads again at once. */
  forget: () => void
  stop: () => void
}

export interface ServerReadOptions {
  /** Reads the checks and keeps the answer; it never throws. */
  read: () => Promise<void>
  refreshMs: number
  storedAfterMs?: number
  now?: () => number
}

export function createServerRead({ read, refreshMs, storedAfterMs = STORED_AFTER_MS, now = () => Date.now() }: ServerReadOptions): ServerRead {
  let timer: ReturnType<typeof setTimeout> | null = null
  let reading = false
  let stopped = false
  let readAt = Number.NEGATIVE_INFINITY
  let seen: string | null = null
  let changedAt = Number.NEGATIVE_INFINITY
  /** Whether the text changed after the last read, or too shortly before it. */
  let behind = false

  const start = () => {
    timer = null
    if (stopped || reading) return
    reading = true
    readAt = now()
    behind = readAt - changedAt < storedAfterMs
    void read().finally(() => {
      reading = false
      if (behind) wait()
    })
  }
  const wait = () => {
    if (stopped || reading || timer !== null) return
    timer = setTimeout(start, Math.max(changedAt + storedAfterMs, readAt + refreshMs) - now())
  }

  return {
    ran(text) {
      if (seen !== null && seen !== text) {
        changedAt = now()
        behind = true
      }
      seen = text
      if (behind) wait()
      else if (now() - readAt >= refreshMs) start()
    },
    forget() {
      readAt = Number.NEGATIVE_INFINITY
      behind = false
      if (timer !== null) clearTimeout(timer)
      timer = null
    },
    stop() {
      stopped = true
      if (timer !== null) clearTimeout(timer)
    },
  }
}
