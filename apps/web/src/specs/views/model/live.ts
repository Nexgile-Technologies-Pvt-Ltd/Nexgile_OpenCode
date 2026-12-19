/**
 * The views' live updates (SPC-11 step 7), apart from React. Events of the project stream name the items that changed
 * (`work_item.changed` and the other events of object type `work_item`) and the phases (`phase.changed`); they are
 * gathered for `LIVE_SETTLE_MS` and handed over at once, so a bulk edit of 150 items is one read, not 150. More than
 * `LIVE_MAX_IDS` items at once reads the rows again from the top instead.
 */
import { WORK_ITEM_QUERY_LIMITS } from '@nexgile/platform-client'

/** How long events are gathered before the items they named are read again. */
export const LIVE_SETTLE_MS = 500

/** The most items read again by id at once (one filter's values); past it, the rows are read again. */
export const LIVE_MAX_IDS = WORK_ITEM_QUERY_LIMITS.valuesPerFilter

/** A batch of changes: the items named, whether phases changed, and whether to read everything again (also when the project's statuses changed, WI-4). */
export interface LiveBatch {
  items: ReadonlySet<string>
  phases: boolean
  /** Too many items, or the stream came back after a drop: read the rows again. */
  reload: boolean
}

/** What an event of the project stream is to the views. */
export function eventKind(event: { type: string; objectType: string }): 'item' | 'phase' | 'statuses' | null {
  if (event.objectType === 'work_item') return 'item'
  if (event.objectType === 'phase' || event.type === 'phase.changed') return 'phase'
  // WI-4: the project's own statuses changed: names, columns and groups, so everything is read again
  if (event.objectType === 'work_item_statuses') return 'statuses'
  // a bulk edit's own entry names the project; each item has its own event too
  return null
}

export interface LiveBatcher {
  item(id: string): void
  phase(): void
  /** Read everything again (the stream reconnected after a drop). */
  reload(): void
  /** Stop: nothing is handed over after this. */
  stop(): void
}

/**
 * Gathers changes and calls `flush` with them `settleMs` after the first (`setTimer` and `clearTimer` are the
 * browser's unless a test passes its own).
 */
export function createLiveBatcher(
  flush: (batch: LiveBatch) => void,
  opts: { settleMs?: number; setTimer?: (fn: () => void, ms: number) => unknown; clearTimer?: (t: unknown) => void } = {},
): LiveBatcher {
  const settleMs = opts.settleMs ?? LIVE_SETTLE_MS
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = opts.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>))
  let items = new Set<string>()
  let phases = false
  let reload = false
  let timer: unknown = null
  let stopped = false
  const arm = () => {
    if (stopped || timer !== null) return
    timer = setTimer(() => {
      timer = null
      const batch: LiveBatch = { items, phases, reload: reload || items.size > LIVE_MAX_IDS }
      items = new Set()
      phases = false
      reload = false
      flush(batch)
    }, settleMs)
  }
  return {
    item(id) {
      items.add(id)
      arm()
    },
    phase() {
      phases = true
      arm()
    },
    reload() {
      reload = true
      arm()
    },
    stop() {
      stopped = true
      if (timer !== null) clearTimer(timer)
      timer = null
    },
  }
}
