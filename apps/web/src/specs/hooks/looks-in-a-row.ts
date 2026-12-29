/**
 * How often a page reads again everything that it shows, while changes keep coming. An agent that works through a list, an import or a
 * colleague who sorts the board changes something each second, for minutes, and each time an open document asked some eighteen questions:
 * 2,600 a minute beside one agent, where an installation takes 1,200 from one session (29 December 2026).
 *
 * So the first looks in a row come at once, and after them one every three seconds for as long as it goes on. Who pauses gets the quick
 * ones back, one for each three seconds. Nothing is lost: the look that waits reads everything that came until then.
 */

/** So many looks in a row are not held up. */
export const LOOKS_IN_A_ROW = 10
/** After them: the time from one look to the next. */
export const LOOK_EVERY_MS = 3_000

export class LooksInARow {
  /** Each look costs `LOOK_EVERY_MS` of it, and time brings it back. */
  private credit = LOOKS_IN_A_ROW * LOOK_EVERY_MS
  private countedAt: number | null = null

  constructor(private readonly now: () => number = () => performance.now()) {}

  /** How long the next look has to wait, in milliseconds. */
  wait(): number {
    this.count()
    return Math.max(0, LOOK_EVERY_MS - this.credit)
  }

  /** The page reads now. */
  look(): void {
    this.count()
    this.credit = Math.max(0, this.credit - LOOK_EVERY_MS)
  }

  private count(): void {
    const now = this.now()
    if (this.countedAt !== null) this.credit = Math.min(LOOKS_IN_A_ROW * LOOK_EVERY_MS, this.credit + now - this.countedAt)
    this.countedAt = now
  }
}

/** What happens closer together than this makes one look. */
export const EVENTS_SETTLE_MS = 250

/** Looks soon after something was heard, once for all that comes until then, and less often in a long row. */
export function lookSoon(look: () => void, now?: () => number): { soon(): void; stop(): void } {
  const row = new LooksInARow(now)
  let timer: ReturnType<typeof setTimeout> | null = null
  return {
    soon() {
      if (timer) return
      timer = setTimeout(() => {
        timer = null
        row.look()
        look()
      }, Math.max(EVENTS_SETTLE_MS, row.wait()))
    },
    stop() {
      if (timer) clearTimeout(timer)
      timer = null
    },
  }
}
