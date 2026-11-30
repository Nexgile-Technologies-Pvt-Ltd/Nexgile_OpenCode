/**
 * A person's input to the cloud browser's live view (RUN-14 step 3): `browser-pane:input` takes one
 * event or a batch of at most 50, applied in order with no other client's events in between.
 *
 * - The whole call is checked first: an event that is not one of the four kinds, a coordinate that
 *   is not a number, or a modifier mask outside 0 to 15 refuses it with `invalid`; a `text` over
 *   10,000 characters or a `key`/`code` over 32 with `too-large`. Nothing is applied then.
 * - More than 50 events in one call is `rate`. More than 200 a second from one client, across calls,
 *   applies the events that fit and refuses the rest with `rate`; `applied` says how many went.
 * - Coordinates are in the frame's pixels, clamped to its edge, and scaled to the page's CSS pixels.
 * - Mouse and wheel go to `Input.dispatchMouseEvent`, keys to `Input.dispatchKeyEvent`, text to
 *   `Input.insertText` (a paste from the person's computer is a `text` event).
 *
 * Typed text is never logged.
 */

import {
  BROWSER_LIVE_VIEW_LIMITS,
  type BrowserPanelInput,
  type BrowserPanelInputRefusal,
  type BrowserPanelInputResult,
} from '@nexgile/shared/protocol'

export type InputLimits = Pick<typeof BROWSER_LIVE_VIEW_LIMITS, 'eventsPerCall' | 'eventsPerSecond' | 'textChars' | 'keyChars'>

/** The checked call: its events, or why it is refused whole. */
export type CheckedInput = { events: BrowserPanelInput[] } | { refusal: Extract<BrowserPanelInputRefusal, 'invalid' | 'too-large' | 'rate'> }

const MOUSE_ACTIONS = new Set(['move', 'down', 'up'])
const KEY_ACTIONS = new Set(['down', 'up'])
const BUTTONS = new Set(['left', 'middle', 'right'])

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isMask = (value: unknown) => value === undefined || (Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 15)

/** Characters of a string, counted as code points, without reading more than `max + 1` of them. */
function charsOver(text: string, max: number): boolean {
  if (text.length <= max) return false
  if (text.length > max * 2) return true
  let count = 0
  for (const _char of text) if (++count > max) return true
  return false
}

/** One event: undefined when it is fine, else why the call is refused. */
function checkEvent(event: unknown, limits: InputLimits): 'invalid' | 'too-large' | undefined {
  if (!event || typeof event !== 'object') return 'invalid'
  const e = event as Record<string, unknown>
  switch (e.kind) {
    case 'mouse':
      if (!MOUSE_ACTIONS.has(e.action as string) || !isNumber(e.x) || !isNumber(e.y)) return 'invalid'
      if (e.button !== undefined && !BUTTONS.has(e.button as string)) return 'invalid'
      if (e.clickCount !== undefined && !(Number.isInteger(e.clickCount) && (e.clickCount as number) >= 0 && (e.clickCount as number) <= 3)) return 'invalid'
      return isMask(e.modifiers) ? undefined : 'invalid'
    case 'wheel':
      return isNumber(e.x) && isNumber(e.y) && isNumber(e.deltaX) && isNumber(e.deltaY) ? undefined : 'invalid'
    case 'key':
      if (!KEY_ACTIONS.has(e.action as string) || typeof e.key !== 'string' || typeof e.code !== 'string' || !isMask(e.modifiers)) return 'invalid'
      if (e.key.length === 0) return 'invalid'
      return charsOver(e.key, limits.keyChars) || charsOver(e.code, limits.keyChars) ? 'too-large' : undefined
    case 'text':
      if (typeof e.text !== 'string') return 'invalid'
      return charsOver(e.text, limits.textChars) ? 'too-large' : undefined
    default:
      return 'invalid'
  }
}

/** Checks a whole call before anything is applied. */
export function checkInput(input: unknown, limits: InputLimits = BROWSER_LIVE_VIEW_LIMITS): CheckedInput {
  const events = Array.isArray(input) ? input : [input]
  if (events.length > limits.eventsPerCall) return { refusal: 'rate' }
  for (const event of events) {
    const problem = checkEvent(event, limits)
    if (problem) return { refusal: problem }
  }
  return { events: events as BrowserPanelInput[] }
}

/** Events a second per client, over the last second. */
export class InputRate {
  private readonly sent = new Map<string, number[]>()

  constructor(private readonly perSecond: number, private readonly now: () => number) {}

  /** How many of `wanted` events the client may send now; they count as sent. */
  take(clientId: string, wanted: number): number {
    const now = this.now()
    const times = (this.sent.get(clientId) ?? []).filter(at => now - at < 1000)
    const allowed = Math.max(0, Math.min(wanted, this.perSecond - times.length))
    for (let i = 0; i < allowed; i++) times.push(now)
    if (times.length > 0) this.sent.set(clientId, times)
    else this.sent.delete(clientId)
    return allowed
  }

  forget(clientId: string): void {
    this.sent.delete(clientId)
  }
}

/** Where events go: the page's own CDP session. */
export interface InputTarget {
  send(method: string, params: Record<string, unknown>): Promise<unknown>
}

/** How the frame's pixels map to the page's: the newest frame's size and the page size it shows. */
export interface InputGeometry {
  frameWidth: number
  frameHeight: number
  pageWidth: number
  pageHeight: number
}

/** Windows key codes for the keys a page acts on without text (Enter submits, Backspace deletes). */
const KEY_CODES: Record<string, number> = {
  Backspace: 8, Tab: 9, Enter: 13, Shift: 16, Control: 17, Alt: 18, Pause: 19, CapsLock: 20, Escape: 27,
  ' ': 32, PageUp: 33, PageDown: 34, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
  Insert: 45, Delete: 46, Meta: 91, ContextMenu: 93,
  F1: 112, F2: 113, F3: 114, F4: 115, F5: 116, F6: 117, F7: 118, F8: 119, F9: 120, F10: 121, F11: 122, F12: 123,
}

function keyCodeOf(key: string, code: string): number | undefined {
  if (KEY_CODES[key] !== undefined) return KEY_CODES[key]
  if (/^Key[A-Z]$/.test(code)) return code.charCodeAt(3)
  if (/^Digit[0-9]$/.test(code)) return code.charCodeAt(5)
  if (/^[a-z]$/i.test(key)) return key.toUpperCase().charCodeAt(0)
  if (/^[0-9]$/.test(key)) return key.charCodeAt(0)
  return undefined
}

/** The text a key press types: one character, or Enter's carriage return; none with Ctrl or Meta held. */
function textOf(key: string, modifiers: number): string | undefined {
  if (modifiers & (2 | 4)) return undefined
  if (key === 'Enter') return '\r'
  return [...key].length === 1 ? key : undefined
}

const BUTTON_BITS = { left: 1, right: 2, middle: 4 } as const

/** The mouse buttons a person holds down in one browser, for the `buttons` of the next event. */
export interface PointerState {
  buttons: number
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** The CDP command for one event, in the page's CSS pixels. */
export function cdpCommandFor(event: BrowserPanelInput, geometry: InputGeometry, pointer: PointerState): { method: string; params: Record<string, unknown> } {
  const point = (x: number, y: number) => {
    const frameX = clamp(x, 0, geometry.frameWidth)
    const frameY = clamp(y, 0, geometry.frameHeight)
    return {
      x: clamp(frameX * (geometry.pageWidth / geometry.frameWidth), 0, Math.max(0, geometry.pageWidth - 1)),
      y: clamp(frameY * (geometry.pageHeight / geometry.frameHeight), 0, Math.max(0, geometry.pageHeight - 1)),
    }
  }
  switch (event.kind) {
    case 'mouse': {
      const { x, y } = point(event.x, event.y)
      const button = event.button ?? 'left'
      if (event.action === 'down') pointer.buttons |= BUTTON_BITS[button]
      if (event.action === 'up') pointer.buttons &= ~BUTTON_BITS[button]
      const type = event.action === 'move' ? 'mouseMoved' : event.action === 'down' ? 'mousePressed' : 'mouseReleased'
      return {
        method: 'Input.dispatchMouseEvent',
        params: {
          type,
          x,
          y,
          button: event.action === 'move' ? 'none' : button,
          buttons: pointer.buttons,
          clickCount: event.action === 'move' ? 0 : event.clickCount ?? 1,
          modifiers: event.modifiers ?? 0,
        },
      }
    }
    case 'wheel': {
      const { x, y } = point(event.x, event.y)
      return { method: 'Input.dispatchMouseEvent', params: { type: 'mouseWheel', x, y, deltaX: event.deltaX, deltaY: event.deltaY, button: 'none', buttons: pointer.buttons } }
    }
    case 'key': {
      const modifiers = event.modifiers ?? 0
      const keyCode = keyCodeOf(event.key, event.code)
      const text = event.action === 'down' ? textOf(event.key, modifiers) : undefined
      return {
        method: 'Input.dispatchKeyEvent',
        params: {
          type: event.action === 'up' ? 'keyUp' : text ? 'keyDown' : 'rawKeyDown',
          key: event.key,
          code: event.code,
          modifiers,
          ...(keyCode !== undefined ? { windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode } : {}),
          ...(text ? { text, unmodifiedText: text } : {}),
        },
      }
    }
    case 'text':
      return { method: 'Input.insertText', params: { text: event.text } }
  }
}

/** Runs one browser's batches one after another, so two clients' events never interleave. */
export class InputQueue {
  private tail: Promise<unknown> = Promise.resolve()

  run<T>(work: () => Promise<T>): Promise<T> {
    const next = this.tail.then(work, work)
    this.tail = next.catch(() => {})
    return next
  }
}

/**
 * The page's dialogs, as input sees them. An alert, confirm, prompt or leave-page dialog holds the
 * page: CDP answers the input event that opened it only once the dialog is closed, and every later
 * event waits behind it, so a click on a confirm button would hold the call (and the browser's input
 * queue) until someone answered the card.
 */
export interface InputDialogWatch {
  /** A dialog is open on the page now, waiting for its card's answer. */
  isOpen(): boolean
  /** Resolves when a dialog opens from now on; `cancel` stops waiting. */
  next(): { opened: Promise<void>; cancel(): void }
}

/**
 * Applies checked events in order; stops at the first that fails and says how many went. With
 * `dialogs`, an event that opens a page dialog counts as applied and ends the batch (the events after
 * it are refused with `dialog-open`), and nothing is sent while a dialog is open.
 */
export async function applyInput(events: BrowserPanelInput[], target: InputTarget, geometry: () => InputGeometry | null, pointer: PointerState, stillOpen: () => boolean, dialogs?: InputDialogWatch): Promise<BrowserPanelInputResult> {
  let applied = 0
  for (const event of events) {
    const shape = geometry()
    if (!shape || !stillOpen()) return { accepted: false, applied, reason: 'unknown-instance' }
    if (dialogs?.isOpen()) return { accepted: false, applied, reason: 'dialog-open' }
    const { method, params } = cdpCommandFor(event, shape, pointer)
    const watch = dialogs?.next()
    let opened = false
    try {
      const sent = target.send(method, params)
      if (watch) {
        opened = await Promise.race([sent.then(() => false), watch.opened.then(() => true)])
        // The event's own answer comes once the dialog is closed; nobody waits for it
        if (opened) void sent.catch(() => {})
      } else {
        await sent
      }
    } catch {
      return { accepted: false, applied, reason: stillOpen() ? 'invalid' : 'unknown-instance' }
    } finally {
      watch?.cancel()
    }
    applied++
    if (opened) return applied < events.length ? { accepted: false, applied, reason: 'dialog-open' } : { accepted: true, applied }
  }
  return { accepted: true, applied }
}
