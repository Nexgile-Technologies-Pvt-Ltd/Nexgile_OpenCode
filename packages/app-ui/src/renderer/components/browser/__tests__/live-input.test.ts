/**
 * WEB-08: the live view's input. Where a point of the panel lands in the frame (scale, letterbox, device pixel
 * ratio), and how events go to `browser-pane:input` under PLT-08's limit (at most 30 calls in any second, mouse
 * moves merged to one per 50 ms) with RUN-14's refusals handled. Keys: sent as keys, composed text (an input method,
 * a dead key) as text once composed, watch-only until Take over, Escape twice leaves; the clipboard is read only on
 * Ctrl or Cmd+V (a spy on `navigator.clipboard.readText`), a refused read or a paste over 10,000 characters sends
 * nothing and says so.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserPanelInput, BrowserPanelInputResult } from '@nexgile/shared/protocol'
import {
  LIVE_INPUT_CALL_INTERVAL_MS,
  LIVE_INPUT_MOVE_INTERVAL_MS,
  ESCAPE_TWICE_MS,
  buttonOf,
  createLiveInput,
  createLiveKeys,
  fitFrameInArea,
  modifiersOf,
  pasteFits,
  refusalText,
  toFramePoint,
  createClickCounter,
  watchBox,
  type LiveInputRefusal,
  type LiveKeyEvent,
  type LiveKeyNotice,
} from '../live-input'

const move = (x: number, y: number): BrowserPanelInput => ({ kind: 'mouse', action: 'move', x, y })
const key = (k: string, action: 'down' | 'up' = 'down'): BrowserPanelInput => ({ kind: 'key', action, key: k, code: `Key${k.toUpperCase()}` })

function setup(answer: (events: BrowserPanelInput[]) => BrowserPanelInputResult | Promise<BrowserPanelInputResult> = events => ({ accepted: true, applied: events.length })) {
  let clock = 10_000
  const calls: Array<{ at: number; events: BrowserPanelInput[] }> = []
  const refusals: LiveInputRefusal[] = []
  const timers = new Map<number, { at: number; callback: () => void }>()
  let next = 1
  const input = createLiveInput({
    send: async (events) => { calls.push({ at: clock, events }); return answer(events) },
    onRefused: reason => { refusals.push(reason) },
    now: () => clock,
    setTimer: (callback, ms) => { const id = next++; timers.set(id, { at: clock + ms, callback }); return id },
    clearTimer: id => { timers.delete(id as number) },
  })
  const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }
  /** Moves the clock on by `ms`, running the timers due meanwhile in order */
  const advance = async (ms: number) => {
    const end = clock + ms
    for (;;) {
      await settle()
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
      if (!due) break
      timers.delete(due[0])
      clock = Math.max(clock, due[1].at)
      due[1].callback()
    }
    clock = end
    await settle()
  }
  return { input, calls, refusals, timers, advance, settle }
}

describe('where a point lands in the frame', () => {
  test('a frame as large as the area: the same point', () => {
    expect(toFramePoint({ x: 100, y: 50 }, { width: 1280, height: 800 }, { width: 1280, height: 800 })).toEqual({ x: 100, y: 50 })
  })

  test('a frame drawn at half its size: twice the coordinates', () => {
    expect(toFramePoint({ x: 320, y: 200 }, { width: 1280, height: 800 }, { width: 640, height: 400 })).toEqual({ x: 640, y: 400 })
  })

  test('a wide area letterboxes the frame left and right; a point in the band is outside', () => {
    // 1280 x 800 in 1000 x 400: scale 0.5, drawn 640 x 400 from x 180
    expect(fitFrameInArea({ width: 1280, height: 800 }, { width: 1000, height: 400 })).toEqual({ x: 180, y: 0, width: 640, height: 400, scale: 0.5 })
    expect(toFramePoint({ x: 180, y: 0 }, { width: 1280, height: 800 }, { width: 1000, height: 400 })).toEqual({ x: 0, y: 0 })
    expect(toFramePoint({ x: 820, y: 400 }, { width: 1280, height: 800 }, { width: 1000, height: 400 })).toEqual({ x: 1280, y: 800 })
    expect(toFramePoint({ x: 100, y: 200 }, { width: 1280, height: 800 }, { width: 1000, height: 400 })).toBeNull()
  })

  test('a release beside the picture is pulled to its edge', () => {
    expect(toFramePoint({ x: 100, y: 200 }, { width: 1280, height: 800 }, { width: 1000, height: 400 }, true)).toEqual({ x: 0, y: 400 })
    expect(toFramePoint({ x: 990, y: -20 }, { width: 1280, height: 800 }, { width: 1000, height: 400 }, true)).toEqual({ x: 1280, y: 0 })
  })

  test('a tall area letterboxes above and below', () => {
    // 800 x 600 in 400 x 600: scale 0.5, drawn 400 x 300 from y 150
    expect(toFramePoint({ x: 200, y: 300 }, { width: 800, height: 600 }, { width: 400, height: 600 })).toEqual({ x: 400, y: 300 })
    expect(toFramePoint({ x: 200, y: 100 }, { width: 800, height: 600 }, { width: 400, height: 600 })).toBeNull()
  })

  test('no frame yet: nothing lands', () => {
    expect(toFramePoint({ x: 1, y: 1 }, { width: 0, height: 0 }, { width: 400, height: 300 })).toBeNull()
  })

  test('the device pixel ratio changes the frame size asked for, at most twice the area, not where a point lands', () => {
    expect(watchBox({ width: 640, height: 400 }, 1)).toEqual({ maxWidth: 640, maxHeight: 400 })
    expect(watchBox({ width: 640, height: 400 }, 1.5)).toEqual({ maxWidth: 960, maxHeight: 600 })
    expect(watchBox({ width: 640, height: 400 }, 3)).toEqual({ maxWidth: 1280, maxHeight: 800 })
    expect(watchBox({ width: 640, height: 400 }, Number.NaN)).toEqual({ maxWidth: 640, maxHeight: 400 })
    // A frame of 1280 x 800 (asked at ratio 2) drawn in 640 x 400 CSS pixels: a point at 320, 200 is the frame's centre
    expect(toFramePoint({ x: 320, y: 200 }, { width: 1280, height: 800 }, { width: 640, height: 400 })).toEqual({ x: 640, y: 400 })
  })

  test('modifiers and buttons as RUN-14 names them', () => {
    expect(modifiersOf({ altKey: true, ctrlKey: false, metaKey: false, shiftKey: false })).toBe(1)
    expect(modifiersOf({ altKey: false, ctrlKey: true, metaKey: true, shiftKey: true })).toBe(14)
    expect([0, 1, 2, 3].map(buttonOf)).toEqual(['left', 'middle', 'right', undefined])
  })

  test('a paste of 10,000 characters fits, 10,001 does not (counted as characters, not UTF-16 units)', () => {
    expect(pasteFits('a'.repeat(10_000))).toBe(true)
    expect(pasteFits('a'.repeat(10_001))).toBe(false)
    expect(pasteFits('😀'.repeat(10_000))).toBe(true)
    expect(pasteFits('😀'.repeat(10_001))).toBe(false)
  })
})

describe('sending input', () => {
  test('a click goes at once, as one call', async () => {
    const t = setup()
    t.input.push({ kind: 'mouse', action: 'down', x: 1, y: 2, button: 'left', clickCount: 1 })
    t.input.push({ kind: 'mouse', action: 'up', x: 1, y: 2, button: 'left', clickCount: 1 })
    await t.advance(0)
    expect(t.calls).toEqual([{ at: 10_000, events: [
      { kind: 'mouse', action: 'down', x: 1, y: 2, button: 'left', clickCount: 1 },
      { kind: 'mouse', action: 'up', x: 1, y: 2, button: 'left', clickCount: 1 },
    ] }])
  })

  test('moves in a row merge into the latest; moves alone go at most every 50 ms', async () => {
    const t = setup()
    t.input.push(move(1, 1))
    await t.advance(0)
    for (let i = 2; i <= 10; i++) {
      t.input.push(move(i, i))
      await t.advance(5)
    }
    await t.advance(100)
    expect(t.calls.map(c => [c.at, c.events])).toEqual([
      [10_000, [move(1, 1)]],
      [10_050, [move(10, 10)]],
    ])
  })

  test('a key after moves goes 34 ms after the last call, with the latest move before it', async () => {
    const t = setup()
    t.input.push(move(1, 1))
    await t.advance(0)
    t.input.push(move(2, 2))
    t.input.push(move(3, 3))
    t.input.push(key('a'))
    t.input.push(move(4, 4))
    await t.advance(100)
    expect(t.calls.map(c => [c.at, c.events])).toEqual([
      [10_000, [move(1, 1)]],
      [10_000 + LIVE_INPUT_CALL_INTERVAL_MS, [move(3, 3), key('a'), move(4, 4)]],
    ])
  })

  test('60 s of moving and typing: at most 30 calls in any second and 20 of moves alone, nothing typed is lost', async () => {
    const t = setup()
    const typed: string[] = []
    for (let ms = 0; ms < 60_000; ms += 4) {
      t.input.push(move(ms % 1280, ms % 800))
      if (ms % 40 === 0) {
        const k = String.fromCharCode(97 + ((ms / 40) % 26))
        typed.push(k)
        t.input.push(key(k))
        t.input.push(key(k, 'up'))
      }
      await t.advance(4)
    }
    await t.advance(200)
    const times = t.calls.map(c => c.at)
    let most = 0
    for (const at of times) most = Math.max(most, times.filter(other => other > at - 1_000 && other <= at).length)
    expect(most).toBeLessThanOrEqual(30)
    const movesOnly = t.calls.filter(c => c.events.every(e => e.kind === 'mouse')).map(c => c.at)
    for (let i = 1; i < movesOnly.length; i++) {
      const before = t.calls.filter(c => c.at < movesOnly[i]!).at(-1)!
      expect(movesOnly[i]! - before.at).toBeGreaterThanOrEqual(LIVE_INPUT_MOVE_INTERVAL_MS)
    }
    const sentKeys = t.calls.flatMap(c => c.events).filter(e => e.kind === 'key' && e.action === 'down').map(e => (e as { key: string }).key)
    expect(sentKeys).toEqual(typed)
    for (const call of t.calls) expect(call.events.length).toBeLessThanOrEqual(50)
  })

  test('one call at a time: what comes while one is on its way waits for its answer', async () => {
    let release: (() => void) | null = null
    const t = setup(events => new Promise(resolve => { release = () => resolve({ accepted: true, applied: events.length }) }))
    t.input.push(key('a'))
    await t.advance(0)
    t.input.push(key('b'))
    await t.advance(500)
    expect(t.calls.length).toBe(1)
    release!()
    await t.advance(LIVE_INPUT_CALL_INTERVAL_MS)
    expect(t.calls.map(c => c.events)).toEqual([[key('a')], [key('b')]])
  })

  test('settled: a call made after it finds everything typed before it, also when nothing waits or the input was refused', async () => {
    const { input, calls, advance, settle } = setup(events => (events.some(e => e.kind === 'text') ? { accepted: false, applied: 0, reason: 'not-holder' } : { accepted: true, applied: events.length }))
    const seen: string[] = []
    await input.settled()
    input.push(key('a'))
    await advance(0)
    input.push(key('c'))
    void input.settled().then(() => { seen.push(`after ${calls.length} calls`) })
    await settle()
    expect(seen).toEqual([])
    await advance(40)
    expect(seen).toEqual(['after 2 calls'])
    input.push({ kind: 'text', text: 'x' })
    input.push(key('d'))
    void input.settled().then(() => { seen.push('refused') })
    await advance(40)
    expect(seen.at(-1)).toBe('refused')
    input.resume()
    input.push(key('e'))
    void input.settled().then(() => { seen.push('disposed') })
    input.dispose()
    await settle()
    expect(seen.at(-1)).toBe('disposed')
  })

  test('more than 50 events go in calls of 50, in order', async () => {
    const t = setup()
    const keys = Array.from({ length: 120 }, (_, i) => key(String(i)))
    for (const k of keys) t.input.push(k)
    await t.advance(1_000)
    expect(t.calls.map(c => c.events.length)).toEqual([50, 50, 20])
    expect(t.calls.flatMap(c => c.events)).toEqual(keys)
  })
})

describe('refusals', () => {
  test('rate: the rest of the call\'s moves are dropped, its keys and text go first in the next call', async () => {
    let first = true
    const t = setup(events => {
      if (first) { first = false; return { accepted: false, applied: 1, reason: 'rate' } }
      return { accepted: true, applied: events.length }
    })
    t.input.push(key('a'))
    t.input.push(move(5, 5))
    t.input.push({ kind: 'text', text: 'é' })
    t.input.push(key('b'))
    await t.advance(0)
    t.input.push(key('c'))
    await t.advance(200)
    expect(t.calls.map(c => c.events)).toEqual([
      [key('a'), move(5, 5), { kind: 'text', text: 'é' }, key('b')],
      [{ kind: 'text', text: 'é' }, key('b'), key('c')],
    ])
    expect(t.refusals).toEqual(['rate'])
  })

  test('too-large drops that call and is told once; later input still goes', async () => {
    let first = true
    const t = setup(events => {
      if (first) { first = false; return { accepted: false, applied: 0, reason: 'too-large' } }
      return { accepted: true, applied: events.length }
    })
    t.input.push({ kind: 'text', text: 'x' })
    await t.advance(0)
    t.input.push(key('a'))
    await t.advance(100)
    expect(t.calls.map(c => c.events)).toEqual([[{ kind: 'text', text: 'x' }], [key('a')]])
    expect(t.refusals).toEqual(['too-large'])
  })

  test.each(['not-holder', 'unknown-instance'] as const)('%s stops sending until resume', async (reason) => {
    let refuse = true
    const t = setup(events => (refuse ? { accepted: false, applied: 0, reason } : { accepted: true, applied: events.length }))
    t.input.push(key('a'))
    await t.advance(0)
    t.input.push(key('b'))
    await t.advance(500)
    expect(t.calls.length).toBe(1)
    expect(t.input.sending).toBe(false)
    expect(t.refusals).toEqual([reason])
    refuse = false
    t.input.resume()
    t.input.push(key('c'))
    await t.advance(100)
    expect(t.calls.map(c => c.events)).toEqual([[key('a')], [key('c')]])
  })

  test('what the view says: too-large and a browser that is gone have their message, once; not-holder and the rest none', async () => {
    const t = setup(() => ({ accepted: false, applied: 0, reason: 'unknown-instance' }))
    t.input.push(key('a'))
    await t.advance(0)
    expect(t.refusals.map(refusalText)).toEqual(['closed'])
    expect(refusalText('too-large')).toBe('tooLarge')
    for (const quiet of ['not-holder', 'rate', 'invalid', 'dialog-open', 'failed'] as const) expect(refusalText(quiet)).toBeNull()
  })

  test('a call that fails (the connection is down, or the role is refused) is dropped and told', async () => {
    const t = setup(() => { throw new Error('Not connected') })
    t.input.push(key('a'))
    await t.advance(0)
    expect(t.refusals).toEqual(['failed'])
    expect(t.input.sending).toBe(true)
  })

  test('dispose drops what waits and sends nothing more', async () => {
    const t = setup()
    t.input.push(move(1, 1))
    await t.advance(0)
    t.input.push(move(2, 2))
    t.input.dispose()
    t.input.push(key('a'))
    await t.advance(500)
    expect(t.calls.length).toBe(1)
    expect(t.timers.size).toBe(0)
  })
})

const keyEvent = (key: string, extra: Partial<LiveKeyEvent> = {}): LiveKeyEvent => ({
  key,
  code: key.length === 1 ? `Key${key.toUpperCase()}` : key,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  ...extra,
})

const g = globalThis as unknown as { navigator?: unknown }
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
afterEach(() => {
  if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator)
  else delete g.navigator
})

/** `navigator.clipboard.readText` as a spy: what it answers, and how often it was called */
function spyClipboard(answer: () => Promise<string>) {
  const spy = { calls: 0 }
  Object.defineProperty(globalThis, 'navigator', {
    value: { clipboard: { readText: () => { spy.calls++; return answer() } } },
    configurable: true,
    writable: true,
  })
  return spy
}

function keysSetup(options: { interactive?: boolean } = {}) {
  let clock = 50_000
  let interactive = options.interactive ?? true
  const sent: BrowserPanelInput[] = []
  const notices: LiveKeyNotice[] = []
  let left = 0
  const keys = createLiveKeys({
    send: event => { sent.push(event) },
    interactive: () => interactive,
    onLeave: () => { left++ },
    notice: notice => { notices.push(notice) },
    now: () => clock,
  })
  const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }
  return {
    keys,
    sent,
    notices,
    get left() { return left },
    tick: (ms: number) => { clock += ms },
    setInteractive: (next: boolean) => { interactive = next },
    settle,
  }
}

describe('keys', () => {
  test('a key goes as a key down and up, with its modifiers; the view takes it from the browser', () => {
    const t = keysSetup()
    expect(t.keys.keyDown(keyEvent('a', { shiftKey: true }))).toBe('handled')
    t.keys.keyUp(keyEvent('a', { shiftKey: true }))
    expect(t.keys.keyDown(keyEvent('Enter'))).toBe('handled')
    t.keys.keyUp(keyEvent('Enter'))
    expect(t.sent).toEqual([
      { kind: 'key', action: 'down', key: 'a', code: 'KeyA', modifiers: 8 },
      { kind: 'key', action: 'up', key: 'a', code: 'KeyA', modifiers: 8 },
      { kind: 'key', action: 'down', key: 'Enter', code: 'Enter', modifiers: 0 },
      { kind: 'key', action: 'up', key: 'Enter', code: 'Enter', modifiers: 0 },
    ])
  })

  test('watch-only (the agent drives, another member has it, a viewer): no key, text or paste is sent', async () => {
    const spy = spyClipboard(async () => 'secret')
    const t = keysSetup({ interactive: false })
    expect(t.keys.keyDown(keyEvent('a'))).toBe('default')
    t.keys.keyUp(keyEvent('a'))
    expect(t.keys.keyDown(keyEvent('v', { ctrlKey: true }))).toBe('default')
    t.keys.beforeInput({ data: 'é', inputType: 'insertText', isComposing: false })
    t.keys.compositionEnd('日本語')
    await t.settle()
    expect(t.sent).toEqual([])
    expect(spy.calls).toBe(0)
    // After Take over the same keys go
    t.setInteractive(true)
    t.keys.keyDown(keyEvent('a'))
    expect(t.sent).toEqual([{ kind: 'key', action: 'down', key: 'a', code: 'KeyA', modifiers: 0 }])
  })

  test('a key up whose down went elsewhere (or before the focus was lost) is not sent', () => {
    const t = keysSetup()
    t.keys.keyUp(keyEvent('a'))
    t.keys.keyDown(keyEvent('b'))
    t.keys.blur()
    t.keys.keyUp(keyEvent('b'))
    expect(t.sent).toEqual([{ kind: 'key', action: 'down', key: 'b', code: 'KeyB', modifiers: 0 }])
  })

  test('an input method: its keys are left to it and the composed text goes once, as text (IME)', () => {
    const t = keysSetup()
    expect(t.keys.keyDown(keyEvent('Process', { keyCode: 229 }))).toBe('default')
    expect(t.keys.keyDown(keyEvent('n', { isComposing: true }))).toBe('default')
    expect(t.keys.beforeInput({ data: 'に', inputType: 'insertCompositionText', isComposing: true })).toBe(false)
    t.keys.compositionEnd('日本語')
    // Safari and Firefox name the composed text again after compositionend
    expect(t.keys.beforeInput({ data: '日本語', inputType: 'insertFromComposition', isComposing: false })).toBe(true)
    expect(t.keys.beforeInput({ data: '日本語', inputType: 'insertCompositionText', isComposing: false })).toBe(true)
    expect(t.sent).toEqual([{ kind: 'text', text: '日本語' }])
  })

  test('a dead key and a character no key sent (é) go as text', () => {
    const t = keysSetup()
    expect(t.keys.keyDown(keyEvent('Dead', { code: 'Quote' }))).toBe('default')
    expect(t.keys.beforeInput({ data: 'é', inputType: 'insertText', isComposing: false })).toBe(true)
    expect(t.keys.beforeInput({ data: null, inputType: 'deleteContentBackward', isComposing: false })).toBe(true)
    expect(t.sent).toEqual([{ kind: 'text', text: 'é' }])
  })

  test('the view hears the browser\'s own beforeinput (an InputEvent with inputType), not React\'s onBeforeInput', () => {
    // React makes onBeforeInput from `textInput` or `keypress`, which have no inputType: é then reached nothing
    const view = readFileSync(join(import.meta.dir, '..', 'LiveBrowserView.tsx'), 'utf8')
    expect(view).toContain(`addEventListener('beforeinput'`)
    expect(view).not.toMatch(/onBeforeInput=/)
    // An event without one sends nothing and does not throw
    const t = keysSetup()
    expect(t.keys.beforeInput({ data: 'x', inputType: undefined as unknown as string, isComposing: false })).toBe(true)
    expect(t.sent).toEqual([])
  })

  test('Escape goes to the page; twice within 1 s leaves the view, and that second one is not sent', () => {
    const t = keysSetup()
    expect(t.keys.keyDown(keyEvent('Escape'))).toBe('handled')
    t.tick(ESCAPE_TWICE_MS + 1)
    t.keys.keyDown(keyEvent('Escape'))
    expect(t.left).toBe(0)
    t.tick(400)
    expect(t.keys.keyDown(keyEvent('Escape'))).toBe('handled')
    expect(t.left).toBe(1)
    expect(t.sent.filter(event => event.kind === 'key' && event.action === 'down')).toHaveLength(2)
    // Leaving works watch-only too
    const w = keysSetup({ interactive: false })
    w.keys.keyDown(keyEvent('Escape'))
    w.keys.keyDown(keyEvent('Escape'))
    expect(w.left).toBe(1)
  })
})

describe('the clipboard', () => {
  test('read only on Ctrl or Cmd+V: not on creating the keys, other keys, Ctrl+C, Ctrl+Alt+V or time passing', async () => {
    const spy = spyClipboard(async () => 'pasted text')
    const t = keysSetup()
    t.keys.keyDown(keyEvent('v'))
    t.keys.keyDown(keyEvent('c', { ctrlKey: true }))
    t.keys.keyDown(keyEvent('v', { ctrlKey: true, altKey: true }))
    t.keys.blur()
    t.tick(60_000)
    await t.settle()
    expect(spy.calls).toBe(0)
    expect(t.keys.keyDown(keyEvent('v', { ctrlKey: true }))).toBe('handled')
    await t.settle()
    expect(spy.calls).toBe(1)
    expect(t.keys.keyDown(keyEvent('V', { metaKey: true, shiftKey: true }))).toBe('handled')
    await t.settle()
    expect(spy.calls).toBe(2)
    expect(t.sent.filter(event => event.kind === 'text')).toEqual([{ kind: 'text', text: 'pasted text' }, { kind: 'text', text: 'pasted text' }])
    // The V key itself never reaches the page
    expect(t.sent.filter(event => event.kind === 'key' && event.key.toLowerCase() === 'v' && event.action === 'down').map(event => (event as { modifiers?: number }).modifiers)).toEqual([0, 2 | 1])
  })

  test('a button pastes like Ctrl+V, and not while the person only watches', async () => {
    const spy = spyClipboard(async () => 'pasted text')
    const t = keysSetup()
    await t.keys.paste()
    expect(t.sent).toEqual([{ kind: 'text', text: 'pasted text' }])
    await keysSetup({ interactive: false }).keys.paste()
    expect(spy.calls).toBe(1)
  })

  test('a refused clipboard permission says so and sends nothing', async () => {
    spyClipboard(async () => { throw new DOMException('Read permission denied.', 'NotAllowedError') })
    const t = keysSetup()
    t.keys.keyDown(keyEvent('v', { ctrlKey: true }))
    await t.settle()
    expect(t.notices).toEqual(['pasteDenied'])
    expect(t.sent).toEqual([])
  })

  test('a paste of 10,001 characters says it is too large and sends nothing; 10,000 go as one text', async () => {
    let text = 'x'.repeat(10_001)
    spyClipboard(async () => text)
    const t = keysSetup()
    t.keys.keyDown(keyEvent('v', { ctrlKey: true }))
    await t.settle()
    expect(t.notices).toEqual(['inputTooLarge'])
    expect(t.sent).toEqual([])
    text = 'x'.repeat(10_000)
    t.keys.keyDown(keyEvent('v', { ctrlKey: true }))
    await t.settle()
    expect(t.sent).toEqual([{ kind: 'text', text }])
    // An empty clipboard sends nothing and says nothing
    text = ''
    t.keys.keyDown(keyEvent('v', { metaKey: true }))
    await t.settle()
    expect(t.sent).toHaveLength(1)
    expect(t.notices).toEqual(['inputTooLarge'])
  })

  test('the live view reads the clipboard nowhere but through these keys', () => {
    const view = readFileSync(join(import.meta.dir, '..', 'LiveBrowserView.tsx'), 'utf8')
    expect(view).not.toMatch(/navigator\.clipboard|readText/)
  })
})

// dev172, #1120: each press of a double click was sent as a single one, so no word could be selected in the page
describe('createClickCounter', () => {
  const at = { x: 100, y: 50 }

  test('counts a double and a triple click, and the release has the count of its press', () => {
    const clicks = createClickCounter()
    expect(clicks.up()).toBe(1)
    expect([clicks.down(0, at, 'left'), clicks.up()]).toEqual([1, 1])
    expect([clicks.down(180, { x: 102, y: 49 }, 'left'), clicks.up()]).toEqual([2, 2])
    expect([clicks.down(360, at, 'left'), clicks.up()]).toEqual([3, 3])
    expect(clicks.down(540, at, 'left')).toBe(1)
  })

  test('a slow second press, another place and another button start again', () => {
    const slow = createClickCounter()
    slow.down(0, at, 'left')
    expect(slow.down(501, at, 'left')).toBe(1)
    expect(slow.down(600, { x: 105, y: 50 }, 'left')).toBe(1)
    expect(slow.down(700, { x: 105, y: 50 }, 'right')).toBe(1)
  })
})
