/**
 * The person's input to the live view of a cloud browser (WEB-08), on its way to `browser-pane:input`
 * (RUN-14). Plain TypeScript with the clock and timers passed in (tests use fakes).
 *
 * - **Where:** the view draws each frame scaled to fit its area, its shape kept and centred
 *   (`fitFrameInArea`). `toFramePoint` maps a point of the area (CSS pixels) back to the frame's own
 *   pixels, which is what the runner takes (it scales them to the page). A point beside the picture
 *   is dropped, except a release, which is pulled to the picture's edge so a drag that ends outside
 *   still ends. The device pixel ratio changes only the frame size the view asks for (`watchBox`).
 * - **How often** (PLT-08 closes a connection that sends over 50 messages a second): events wait in
 *   a queue and go as one call of at most 50 (RUN-14's limit). Mouse moves in a row merge into the
 *   latest. A call goes at least 34 ms after the one before (so at most 30 in any second), a call of
 *   moves only at least 50 ms after it (20 a second), and one call is on its way at a time; what comes
 *   meanwhile waits and merges. A click, the wheel, a key or text goes in the next call.
 * - **Refusals:** `rate` drops the rest of the call's moves and keeps its other events first in the
 *   queue; `too-large`, `invalid` and `dialog-open` drop the rest of the call; `not-holder` and
 *   `unknown-instance` drop everything and stop until `resume()`. Each is told to `onRefused`.
 * - **Keys** (`createLiveKeys`): the view's hidden text box hands its key, input and composition events
 *   here. A key is sent as a key (RUN-14 types a printable one); what an input method or a dead key
 *   composes is sent as text once composed; Ctrl or Cmd+V reads the clipboard, and nothing else does
 *   (WEB-08: no read on mount, focus or a timer). Escape twice within 1 s leaves the view instead.
 */

import { latinOf } from '@nexgile/ui/letter-key'
import {
  BROWSER_LIVE_VIEW_LIMITS,
  type BrowserPanelInput,
  type BrowserPanelInputRefusal,
  type BrowserPanelInputResult,
} from '@nexgile/shared/protocol'

/** Calls at least this far apart: at most 30 in any second. */
export const LIVE_INPUT_CALL_INTERVAL_MS = 34
/** A call of mouse moves only, at least this long after the call before: at most 20 a second. */
export const LIVE_INPUT_MOVE_INTERVAL_MS = 50
/** The device pixel ratio the view asks frames for, at most (RUN-14 caps frames at 1280 x 800 anyway). */
export const LIVE_VIEW_MAX_PIXEL_RATIO = 2

export interface Size { width: number; height: number }
export interface Point { x: number; y: number }

/** Where a frame is drawn in the area, in the area's CSS pixels, and its scale (area pixels per frame pixel). */
export interface FramePlacement { x: number; y: number; width: number; height: number; scale: number }

/** The frame fitted into the area, its shape kept, centred. */
export function fitFrameInArea(frame: Size, area: Size): FramePlacement {
  if (!(frame.width > 0 && frame.height > 0 && area.width > 0 && area.height > 0)) return { x: 0, y: 0, width: 0, height: 0, scale: 0 }
  const scale = Math.min(area.width / frame.width, area.height / frame.height)
  const width = frame.width * scale
  const height = frame.height * scale
  return { x: (area.width - width) / 2, y: (area.height - height) / 2, width, height, scale }
}

/**
 * A point of the area in the frame's pixels; null beside the picture (or before any frame). With
 * `clamp`, a point beside it is pulled to its edge instead.
 */
export function toFramePoint(point: Point, frame: Size, area: Size, clamp = false): Point | null {
  const placed = fitFrameInArea(frame, area)
  if (placed.scale <= 0) return null
  let x = (point.x - placed.x) / placed.scale
  let y = (point.y - placed.y) / placed.scale
  const outside = x < 0 || y < 0 || x > frame.width || y > frame.height
  if (outside && !clamp) return null
  x = Math.min(frame.width, Math.max(0, x))
  y = Math.min(frame.height, Math.max(0, y))
  return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 }
}

/** The frame size to ask `browser-pane:watch` for: the area in device pixels, the ratio at most 2. */
export function watchBox(area: Size, devicePixelRatio: number): { maxWidth: number; maxHeight: number } {
  const ratio = Math.min(LIVE_VIEW_MAX_PIXEL_RATIO, Math.max(1, Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1))
  return { maxWidth: Math.max(1, Math.round(area.width * ratio)), maxHeight: Math.max(1, Math.round(area.height * ratio)) }
}

/** RUN-14's modifier mask (the DevTools protocol's): Alt 1, Ctrl 2, Meta 4, Shift 8. */
export function modifiersOf(event: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): number {
  return (event.altKey ? 1 : 0) | (event.ctrlKey ? 2 : 0) | (event.metaKey ? 4 : 0) | (event.shiftKey ? 8 : 0)
}

/** A pointer event's button as RUN-14 names it; undefined for the back and forward buttons. */
/** A second press within this time and distance belongs to the first: a double click, then a triple one. */
const CLICKS_TOGETHER_MS = 500
const CLICKS_TOGETHER_PX = 4

/**
 * Counts the presses that make a double or a triple click, which the page selects a word or a paragraph by. The
 * pointer event does not say it: its `detail` is always 0. A fourth press starts again, and the release has the count of
 * its press.
 */
export function createClickCounter() {
  let last: { at: number; x: number; y: number; button: string; count: number } | null = null
  return {
    down(at: number, point: Point, button: string): number {
      const together = last !== null && last.button === button && at - last.at <= CLICKS_TOGETHER_MS
        && Math.abs(point.x - last.x) <= CLICKS_TOGETHER_PX && Math.abs(point.y - last.y) <= CLICKS_TOGETHER_PX
      last = { at, x: point.x, y: point.y, button, count: together ? (last!.count % 3) + 1 : 1 }
      return last.count
    },
    up: (): number => last?.count ?? 1,
  }
}

export function buttonOf(button: number): 'left' | 'middle' | 'right' | undefined {
  return button === 0 ? 'left' : button === 1 ? 'middle' : button === 2 ? 'right' : undefined
}

/** Characters (code points) of a text, as RUN-14 counts them for its 10,000 limit. */
export function textChars(text: string): number {
  if (text.length <= BROWSER_LIVE_VIEW_LIMITS.textChars) return text.length
  let count = 0
  for (const _char of text) count++
  return count
}

/** Whether a paste can go as one `text` event (RUN-14 refuses one over 10,000 characters). */
export function pasteFits(text: string): boolean {
  return textChars(text) <= BROWSER_LIVE_VIEW_LIMITS.textChars
}

export type LiveInputRefusal = BrowserPanelInputRefusal | 'failed'

/**
 * What the view says once about a refused input call: `too-large` and `unknown-instance` (the browser is gone) have
 * their message; `not-holder` shows the session bar's "View only" instead, and the others pass quietly (`rate` waits,
 * `failed` is the connection's own banner or the view-only toast).
 */
export function refusalText(reason: LiveInputRefusal): 'tooLarge' | 'closed' | null {
  if (reason === 'too-large') return 'tooLarge'
  if (reason === 'unknown-instance') return 'closed'
  return null
}

export interface LiveInput {
  push(event: BrowserPanelInput): void
  /** False after `not-holder` or `unknown-instance`, until `resume()`. */
  readonly sending: boolean
  resume(): void
  /** Resolves once everything pushed so far was sent and answered, for a call that must not overtake it. */
  settled(): Promise<void>
  /** Drops what waits and sends nothing more. */
  dispose(): void
}

const isMove = (event: BrowserPanelInput) => event.kind === 'mouse' && event.action === 'move'

export function createLiveInput(options: {
  send: (events: BrowserPanelInput[]) => Promise<BrowserPanelInputResult>
  /** A refusal (`failed`: the call threw, as when the connection is down or the role is refused). */
  onRefused?: (reason: LiveInputRefusal, error?: unknown) => void
  now?: () => number
  setTimer?: (callback: () => void, ms: number) => unknown
  clearTimer?: (timer: unknown) => void
}): LiveInput {
  const now = options.now ?? (() => Date.now())
  const setTimer = options.setTimer ?? ((callback: () => void, ms: number) => setTimeout(callback, ms))
  const clearTimer = options.clearTimer ?? ((timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>))
  let queue: BrowserPanelInput[] = []
  let inFlight = false
  let lastCallAt = Number.NEGATIVE_INFINITY
  let timer: unknown = null
  let timerAt = 0
  let sending = true
  let disposed = false
  let waiting: Array<() => void> = []

  const settle = () => {
    if (inFlight || (queue.length > 0 && sending && !disposed)) return
    for (const resolve of waiting.splice(0)) resolve()
  }

  const dueAt = () => lastCallAt + (queue.every(isMove) ? LIVE_INPUT_MOVE_INTERVAL_MS : LIVE_INPUT_CALL_INTERVAL_MS)

  const cancelTimer = () => {
    if (timer !== null) clearTimer(timer)
    timer = null
  }

  const schedule = () => {
    if (inFlight || !sending || disposed || queue.length === 0) return
    const at = Math.max(now(), dueAt())
    // A click after moves comes sooner than the moves alone would
    if (timer !== null && at >= timerAt) return
    cancelTimer()
    timerAt = at
    timer = setTimer(() => { timer = null; void flush() }, at - now())
  }

  const refused = (batch: BrowserPanelInput[], result: BrowserPanelInputResult) => {
    const reason = result.reason ?? 'invalid'
    const rest = batch.slice(Math.max(0, result.applied))
    if (reason === 'rate') queue = [...rest.filter(event => !isMove(event)), ...queue]
    else if (reason === 'not-holder' || reason === 'unknown-instance') {
      queue = []
      sending = false
    }
    options.onRefused?.(reason)
  }

  const flush = async () => {
    if (inFlight || !sending || disposed || queue.length === 0) return
    const batch = queue.splice(0, BROWSER_LIVE_VIEW_LIMITS.eventsPerCall)
    inFlight = true
    lastCallAt = now()
    try {
      const result = await options.send(batch)
      if (!disposed && !result.accepted) refused(batch, result)
    } catch (error) {
      if (!disposed) options.onRefused?.('failed', error)
    } finally {
      inFlight = false
    }
    schedule()
    settle()
  }

  return {
    push(event) {
      if (!sending || disposed) return
      const last = queue[queue.length - 1]
      if (last && isMove(last) && isMove(event)) queue[queue.length - 1] = event
      else queue.push(event)
      schedule()
    },
    get sending() { return sending && !disposed },
    resume() {
      if (disposed) return
      sending = true
    },
    settled() {
      return new Promise((resolve) => {
        waiting.push(resolve)
        settle()
      })
    },
    dispose() {
      disposed = true
      queue = []
      cancelTimer()
      settle()
    },
  }
}

/** Escape pressed twice within this long leaves the view (one Escape goes to the page). */
export const ESCAPE_TWICE_MS = 1_000

/** What the view says when a paste goes nowhere: the clipboard was refused, or the text is over 10,000 characters. */
export type LiveKeyNotice = 'pasteDenied' | 'inputTooLarge'

/** The parts of a `keydown`/`keyup` the view reads. */
export interface LiveKeyEvent {
  key: string
  code: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  isComposing?: boolean
  keyCode?: number
}

export interface LiveKeys {
  /** `'handled'`: the view prevents the browser's own handling (the key went to the page, or left the view). */
  keyDown(event: LiveKeyEvent): 'handled' | 'default'
  keyUp(event: LiveKeyEvent): void
  /** `beforeinput` of the text box: true when the view prevents it (everything but composing). */
  beforeInput(event: { data: string | null; inputType: string; isComposing: boolean }): boolean
  compositionEnd(data: string): void
  /** The person's clipboard as text, for a button that does what Ctrl+V does. */
  paste(): Promise<void>
  /** The text box lost the focus: keys held down are forgotten (their release goes elsewhere). */
  blur(): void
}

/** Keys an input method or a dead key is composing with: their text comes with `compositionend`. */
function composing(event: LiveKeyEvent): boolean {
  return !!event.isComposing || event.keyCode === 229 || event.key === 'Process' || event.key === 'Dead'
}

export function createLiveKeys(options: {
  send: (event: BrowserPanelInput) => void
  /** Whether input goes to the page now (after Take over, the person's own tab); otherwise keys do nothing. */
  interactive: () => boolean
  onLeave: () => void
  notice: (notice: LiveKeyNotice) => void
  /** Default: `navigator.clipboard.readText()`. */
  readClipboard?: () => Promise<string>
  now?: () => number
}): LiveKeys {
  const now = options.now ?? (() => Date.now())
  const readClipboard = options.readClipboard ?? (() => navigator.clipboard.readText())
  const down = new Set<string>()
  let lastEscape = Number.NEGATIVE_INFINITY

  const sendText = (text: string) => {
    if (!text) return
    if (!pasteFits(text)) {
      options.notice('inputTooLarge')
      return
    }
    options.send({ kind: 'text', text })
  }

  const paste = async () => {
    let text: string
    try {
      text = await readClipboard()
    } catch {
      options.notice('pasteDenied')
      return
    }
    sendText(text)
  }

  return {
    keyDown(event) {
      if (event.key === 'Escape') {
        const at = now()
        if (at - lastEscape <= ESCAPE_TWICE_MS) {
          lastEscape = Number.NEGATIVE_INFINITY
          options.onLeave()
          return 'handled'
        }
        lastEscape = at
      }
      if (!options.interactive() || composing(event)) return 'default'
      if ((event.ctrlKey || event.metaKey) && !event.altKey && latinOf(event) === 'v') {
        void paste()
        return 'handled'
      }
      down.add(event.code || event.key)
      options.send({ kind: 'key', action: 'down', key: event.key, code: event.code, modifiers: modifiersOf(event) })
      return 'handled'
    },
    keyUp(event) {
      if (!down.delete(event.code || event.key)) return
      options.send({ kind: 'key', action: 'up', key: event.key, code: event.code, modifiers: modifiersOf(event) })
    },
    beforeInput(event) {
      if (event.isComposing) return false
      // Safari and Firefox name the composed text again after compositionend, which already sent it
      if (event.inputType === 'insertCompositionText' || event.inputType === 'insertFromComposition') return true
      // What no key sent: a dead key's letter, a character a tool inserts
      if (options.interactive() && event.data && (event.inputType ?? '').startsWith('insert')) sendText(event.data)
      return true
    },
    compositionEnd(data) {
      if (options.interactive()) sendText(data)
    },
    paste: async () => { if (options.interactive()) await paste() },
    blur() {
      down.clear()
    },
  }
}
