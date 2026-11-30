/**
 * RUN-14 step 3 and 5 (E3): a person's input to the live view. The whole call is checked before
 * anything goes (A5d's too-large, C9, C10), at most 50 events a call and 200 a second per client
 * (A3e, C11), events in order with no other client's in between (C12), and each event's CDP command
 * in the page's pixels (C9's clamping, keys that type and keys that do not).
 */

import { describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser } from 'playwright-core'
import { CodedError, type BrowserPanelInput } from '@nexgile/shared/protocol'
import { BROWSER_SWITCHED_OFF, HeadlessBrowserPaneManager } from '../manager'
import { BrowserMetrics } from '../metrics'
import { loopbackOnlyNetwork } from '../network'
import { InputQueue, InputRate, applyInput, cdpCommandFor, checkInput, type InputGeometry } from '../panel-input'
import { NO_SITE_RULES } from '../site-policy'

const key = (k: string, code = `Key${k.toUpperCase()}`): BrowserPanelInput => ({ kind: 'key', action: 'down', key: k, code })
const same: InputGeometry = { frameWidth: 1280, frameHeight: 800, pageWidth: 1280, pageHeight: 800 }

describe('checkInput: the whole call first', () => {
  test('one event or a batch of up to 50; 51 is rate', () => {
    expect(checkInput(key('a'))).toEqual({ events: [key('a')] })
    expect(checkInput([])).toEqual({ events: [] })
    const fifty = Array.from({ length: 50 }, () => key('a'))
    expect('events' in checkInput(fifty)).toBe(true)
    expect(checkInput([...fifty, key('a')])).toEqual({ refusal: 'rate' })
  })

  test('a text of 10,001 characters or a key or code over 32 is too-large; 10,000 and 32 pass', () => {
    expect(checkInput({ kind: 'text', text: 'x'.repeat(10_000) })).toHaveProperty('events')
    expect(checkInput({ kind: 'text', text: 'x'.repeat(10_001) })).toEqual({ refusal: 'too-large' })
    // Counted in characters: 10,000 emoji are 20,000 UTF-16 units and still pass
    expect(checkInput({ kind: 'text', text: '😀'.repeat(10_000) })).toHaveProperty('events')
    expect(checkInput({ kind: 'text', text: '😀'.repeat(10_001) })).toEqual({ refusal: 'too-large' })
    expect(checkInput({ kind: 'key', action: 'down', key: 'k'.repeat(32), code: 'c'.repeat(32) })).toHaveProperty('events')
    expect(checkInput({ kind: 'key', action: 'down', key: 'k'.repeat(33), code: 'KeyK' })).toEqual({ refusal: 'too-large' })
    expect(checkInput({ kind: 'key', action: 'down', key: 'k', code: 'c'.repeat(33) })).toEqual({ refusal: 'too-large' })
    // One long text anywhere in the batch refuses it all
    expect(checkInput([key('a'), { kind: 'text', text: 'x'.repeat(10_001) }])).toEqual({ refusal: 'too-large' })
  })

  test('anything not one of the four kinds, or not numbers, is invalid (C9, C10)', () => {
    const invalid: unknown[] = [
      null, 'a', 5, {}, { kind: 'touch', x: 1, y: 1 },
      { kind: 'mouse', action: 'move', x: '10', y: 5 },
      { kind: 'mouse', action: 'move', x: Number.NaN, y: 5 },
      { kind: 'mouse', action: 'move', x: Number.POSITIVE_INFINITY, y: 5 },
      { kind: 'mouse', action: 'drag', x: 1, y: 1 },
      { kind: 'mouse', action: 'down', x: 1, y: 1, button: 'back' },
      { kind: 'mouse', action: 'down', x: 1, y: 1, clickCount: 4 },
      { kind: 'mouse', action: 'down', x: 1, y: 1, modifiers: 16 },
      { kind: 'mouse', action: 'down', x: 1, y: 1, modifiers: 1.5 },
      { kind: 'wheel', x: 1, y: 1, deltaX: 0 },
      { kind: 'key', action: 'press', key: 'a', code: 'KeyA' },
      { kind: 'key', action: 'down', key: '', code: 'KeyA' },
      { kind: 'key', action: 'down', key: 'a' },
      { kind: 'text', text: 42 },
    ]
    for (const event of invalid) expect(checkInput(event)).toEqual({ refusal: 'invalid' })
    expect(checkInput([key('a'), { kind: 'mouse', action: 'move', x: 'no', y: 1 }])).toEqual({ refusal: 'invalid' })
    // Coordinates outside the frame are fine here: they are clamped later
    expect(checkInput({ kind: 'mouse', action: 'move', x: -50, y: 99_999 })).toHaveProperty('events')
  })
})

describe('InputRate: 200 events a second per client (C11)', () => {
  test('the events that fit go; the rest wait for the second to pass; clients are counted apart', () => {
    let now = 0
    const rate = new InputRate(200, () => now)
    expect(rate.take('a', 50)).toBe(50)
    expect(rate.take('a', 50)).toBe(50)
    expect(rate.take('a', 50)).toBe(50)
    expect(rate.take('a', 50)).toBe(50)
    expect(rate.take('a', 50)).toBe(0)
    expect(rate.take('b', 50)).toBe(50)
    now = 999
    expect(rate.take('a', 1)).toBe(0)
    now = 1000
    expect(rate.take('a', 30)).toBe(30)
    rate.forget('a')
    expect(rate.take('a', 200)).toBe(200)
  })

  test('a call that only partly fits takes what fits', () => {
    const rate = new InputRate(200, () => 0)
    expect(rate.take('a', 180)).toBe(180)
    expect(rate.take('a', 50)).toBe(20)
  })
})

describe('cdpCommandFor', () => {
  test('mouse events in frame pixels become page pixels, clamped to the edge (C9)', () => {
    const half: InputGeometry = { frameWidth: 640, frameHeight: 400, pageWidth: 1280, pageHeight: 800 }
    const pointer = { buttons: 0 }
    expect(cdpCommandFor({ kind: 'mouse', action: 'move', x: 100, y: 50 }, half, pointer)).toEqual({
      method: 'Input.dispatchMouseEvent',
      params: { type: 'mouseMoved', x: 200, y: 100, button: 'none', buttons: 0, clickCount: 0, modifiers: 0 },
    })
    expect(cdpCommandFor({ kind: 'mouse', action: 'down', x: -20, y: 9000, modifiers: 8 }, half, pointer).params).toEqual({ type: 'mousePressed', x: 0, y: 799, button: 'left', buttons: 1, clickCount: 1, modifiers: 8 })
    expect(cdpCommandFor({ kind: 'mouse', action: 'move', x: 10, y: 10 }, half, pointer).params).toMatchObject({ buttons: 1 })
    expect(cdpCommandFor({ kind: 'mouse', action: 'up', x: 10, y: 10, clickCount: 2 }, half, pointer).params).toMatchObject({ type: 'mouseReleased', buttons: 0, clickCount: 2 })
    expect(cdpCommandFor({ kind: 'mouse', action: 'down', x: 1, y: 1, button: 'right' }, same, pointer).params).toMatchObject({ button: 'right', buttons: 2 })
    expect(cdpCommandFor({ kind: 'wheel', x: 640, y: 400, deltaX: 0, deltaY: 120 }, half, pointer)).toEqual({
      method: 'Input.dispatchMouseEvent',
      params: { type: 'mouseWheel', x: 1279, y: 799, deltaX: 0, deltaY: 120, button: 'none', buttons: 2 },
    })
  })

  test('a key that types sends its text; Enter types a return; Ctrl or Meta and named keys type nothing', () => {
    const pointer = { buttons: 0 }
    expect(cdpCommandFor(key('a'), same, pointer)).toEqual({
      method: 'Input.dispatchKeyEvent',
      params: { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 0, windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65, text: 'a', unmodifiedText: 'a' },
    })
    expect(cdpCommandFor({ kind: 'key', action: 'down', key: 'é', code: '' }, same, pointer).params).toMatchObject({ type: 'keyDown', text: 'é' })
    expect(cdpCommandFor({ kind: 'key', action: 'down', key: 'Enter', code: 'Enter' }, same, pointer).params).toMatchObject({ type: 'keyDown', text: '\r', windowsVirtualKeyCode: 13 })
    expect(cdpCommandFor({ kind: 'key', action: 'down', key: 'Backspace', code: 'Backspace' }, same, pointer).params).toEqual({ type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', modifiers: 0, windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8 })
    expect(cdpCommandFor({ kind: 'key', action: 'down', key: 'a', code: 'KeyA', modifiers: 2 }, same, pointer).params).toMatchObject({ type: 'rawKeyDown', modifiers: 2 })
    expect(cdpCommandFor({ kind: 'key', action: 'down', key: 'a', code: 'KeyA', modifiers: 2 }, same, pointer).params).not.toHaveProperty('text')
    expect(cdpCommandFor({ kind: 'key', action: 'up', key: 'a', code: 'KeyA' }, same, pointer).params).toMatchObject({ type: 'keyUp' })
    expect(cdpCommandFor({ kind: 'key', action: 'up', key: 'a', code: 'KeyA' }, same, pointer).params).not.toHaveProperty('text')
    expect(cdpCommandFor({ kind: 'key', action: 'down', key: '7', code: 'Digit7' }, same, pointer).params).toMatchObject({ windowsVirtualKeyCode: 55, text: '7' })
  })

  test('text is inserted as it is (a paste)', () => {
    expect(cdpCommandFor({ kind: 'text', text: 'hello\nworld' }, same, { buttons: 0 })).toEqual({ method: 'Input.insertText', params: { text: 'hello\nworld' } })
  })
})

describe('applyInput and InputQueue', () => {
  test('events go in order; a failure in the middle says how many went', async () => {
    const sent: string[] = []
    let failAt = 3
    const target = {
      async send(_method: string, params: Record<string, unknown>) {
        if (sent.length === failAt) throw new Error('Protocol error')
        sent.push(String(params.key ?? params.text))
      },
    }
    const events = ['a', 'b', 'c', 'd', 'e'].map(k => key(k))
    expect(await applyInput(events, target, () => same, { buttons: 0 }, () => true)).toEqual({ accepted: false, applied: 3, reason: 'invalid' })
    expect(sent).toEqual(['a', 'b', 'c'])
    failAt = 99
    sent.length = 0
    expect(await applyInput(events, target, () => same, { buttons: 0 }, () => true)).toEqual({ accepted: true, applied: 5 })
    expect(sent).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  test('a browser that closes during a batch: unknown-instance with the count so far', async () => {
    let open = true
    const sent: string[] = []
    const target = { async send(_m: string, params: Record<string, unknown>) { sent.push(String(params.key)); if (sent.length === 2) open = false } }
    expect(await applyInput(['a', 'b', 'c'].map(k => key(k)), target, () => same, { buttons: 0 }, () => open)).toEqual({ accepted: false, applied: 2, reason: 'unknown-instance' })
  })

  test('two clients\' batches at once are each applied whole, never interleaved (C12)', async () => {
    const sent: string[] = []
    const target = {
      async send(_m: string, params: Record<string, unknown>) {
        await new Promise(resolve => setTimeout(resolve, Math.random() * 3))
        sent.push(String(params.key))
      },
    }
    const queue = new InputQueue()
    const a = Array.from({ length: 20 }, () => key('a'))
    const b = Array.from({ length: 20 }, () => key('b'))
    const results = await Promise.all([
      queue.run(() => applyInput(a, target, () => same, { buttons: 0 }, () => true)),
      queue.run(() => applyInput(b, target, () => same, { buttons: 0 }, () => true)),
      queue.run(() => applyInput(a, target, () => same, { buttons: 0 }, () => true)),
    ])
    expect(results.map(r => r.applied)).toEqual([20, 20, 20])
    expect(sent.join('')).toBe(`${'a'.repeat(20)}${'b'.repeat(20)}${'a'.repeat(20)}`)
  })

  test('a batch that throws does not stop the next one', async () => {
    const queue = new InputQueue()
    await expect(queue.run(async () => { throw new Error('boom') })).rejects.toThrow('boom')
    expect(await queue.run(async () => 7)).toBe(7)
  })
})

/**
 * A page dialog holds the page: CDP answers the event that opened it only once the dialog is closed.
 * Found by the live smoke against the runner image: a click on a confirm() button held the call for the
 * RPC's whole 60 s and every later call of that browser behind it.
 */
describe('applyInput and page dialogs (dialog-open)', () => {
  /** A page whose `opensAt`-th event opens a dialog: that event's answer and every later one wait for `close`. */
  function dialogPage(opensAt: number) {
    const sent: string[] = []
    const openedListeners = new Set<() => void>()
    let open = false
    let close!: () => void
    const closed = new Promise<void>(resolve => { close = resolve })
    const target = {
      async send(_m: string, params: Record<string, unknown>) {
        sent.push(String(params.key ?? params.type))
        if (open) return closed
        if (sent.length === opensAt) {
          open = true
          // Playwright's `dialog` comes on its own connection while the event's answer waits
          setTimeout(() => { for (const listener of [...openedListeners]) listener() }, 5)
          return closed
        }
      },
    }
    const dialogs = {
      isOpen: () => open,
      next: () => {
        let opened!: () => void
        const promise = new Promise<void>(resolve => { opened = resolve })
        openedListeners.add(opened)
        return { opened: promise, cancel: () => { openedListeners.delete(opened) } }
      },
    }
    return { sent, target, dialogs, listeners: openedListeners, close: () => { open = false; close() } }
  }

  test('the click that opens a dialog answers at once and counts as applied', async () => {
    const page = dialogPage(3)
    const click: BrowserPanelInput[] = [
      { kind: 'mouse', action: 'move', x: 10, y: 10 },
      { kind: 'mouse', action: 'down', x: 10, y: 10 },
      { kind: 'mouse', action: 'up', x: 10, y: 10 },
    ]
    const started = Date.now()
    expect(await applyInput(click, page.target, () => same, { buttons: 0 }, () => true, page.dialogs)).toEqual({ accepted: true, applied: 3 })
    expect(Date.now() - started).toBeLessThan(1_000)
    // No waiter is left behind
    expect(page.listeners.size).toBe(0)
  })

  test('a batch stops at the event that opened the dialog: the rest are refused with dialog-open', async () => {
    const page = dialogPage(2)
    expect(await applyInput(['a', 'b', 'c', 'd'].map(k => key(k)), page.target, () => same, { buttons: 0 }, () => true, page.dialogs))
      .toEqual({ accepted: false, applied: 2, reason: 'dialog-open' })
    expect(page.sent).toEqual(['a', 'b'])
  })

  test('nothing is sent while a dialog is open; once it is answered input goes again', async () => {
    const page = dialogPage(1)
    expect(await applyInput([key('a')], page.target, () => same, { buttons: 0 }, () => true, page.dialogs)).toEqual({ accepted: true, applied: 1 })
    expect(await applyInput([key('b'), key('c')], page.target, () => same, { buttons: 0 }, () => true, page.dialogs)).toEqual({ accepted: false, applied: 0, reason: 'dialog-open' })
    expect(page.sent).toEqual(['a'])
    page.close()
    expect(await applyInput([key('b'), key('c')], page.target, () => same, { buttons: 0 }, () => true, page.dialogs)).toEqual({ accepted: true, applied: 2 })
    expect(page.sent).toEqual(['a', 'b', 'c'])
    expect(page.listeners.size).toBe(0)
  })

  test('events that open no dialog are applied as before, and a failure is still invalid', async () => {
    const page = dialogPage(99)
    expect(await applyInput(['a', 'b', 'c'].map(k => key(k)), page.target, () => same, { buttons: 0 }, () => true, page.dialogs)).toEqual({ accepted: true, applied: 3 })
    const failing = { async send() { throw new Error('Protocol error') } }
    expect(await applyInput([key('a')], failing, () => same, { buttons: 0 }, () => true, page.dialogs)).toEqual({ accepted: false, applied: 0, reason: 'invalid' })
    expect(page.listeners.size).toBe(0)
  })
})

describe('the manager\'s answers before any page opens', () => {
  function manager(options: { switchedOff?: () => boolean } = {}) {
    const metrics = new BrowserMetrics()
    const instance = new HeadlessBrowserPaneManager({
      configDir: mkdtempSync(join(tmpdir(), 'browser-host-input-')),
      network: loopbackOnlyNetwork(),
      sitePolicy: NO_SITE_RULES,
      sweep: false,
      metrics,
      isSwitchedOff: options.switchedOff,
      launch: async (): Promise<Browser> => { throw new Error('Chromium was started') },
    })
    return { manager: instance, metrics }
  }
  const caller = { clientId: 'c1', sub: 'member-a', name: 'Member A', role: 'editor' as const }

  test('input for a browser that is not open: unknown-instance (A5d)', async () => {
    const { manager: m, metrics } = manager()
    expect(await m.panelInput('browser-gone', key('a'), caller)).toEqual({ accepted: false, applied: 0, reason: 'unknown-instance' })
    expect(metrics.snapshot().input).toEqual({ 'unknown-instance': 1 })
  })

  test('too-large, invalid and over-50 calls are refused whole without opening the page', async () => {
    const { manager: m, metrics } = manager()
    const id = m.createForSession('chat-1')
    m.takeoverPanelAction(id, 'take-over', caller)
    expect(await m.panelInput(id, { kind: 'text', text: 'x'.repeat(10_001) }, caller)).toEqual({ accepted: false, applied: 0, reason: 'too-large' })
    expect(await m.panelInput(id, { kind: 'mouse', action: 'move', x: 'a', y: 1 }, caller)).toEqual({ accepted: false, applied: 0, reason: 'invalid' })
    expect(await m.panelInput(id, Array.from({ length: 51 }, () => key('a')), caller)).toEqual({ accepted: false, applied: 0, reason: 'rate' })
    expect(await m.panelInput(id, [], caller)).toEqual({ accepted: true, applied: 0 })
    expect(metrics.snapshot().input).toEqual({ 'too-large': 1, invalid: 1, rate: 1, ok: 1 })
    expect(m.isChromiumRunning()).toBe(false)
  })

  test('a member who does not have the browser is refused not-holder whatever they send, before the checks (RUN-14 step 5)', async () => {
    const { manager: m, metrics } = manager()
    const id = m.createForSession('chat-1')
    const viewer = { ...caller, clientId: 'c3', sub: 'member-v', role: 'viewer' as const }
    for (const input of [key('a'), { kind: 'text', text: 'x'.repeat(10_001) }, [], Array.from({ length: 51 }, () => key('a'))]) {
      expect(await m.panelInput(id, input, caller)).toEqual({ accepted: false, applied: 0, reason: 'not-holder' })
    }
    m.takeoverPanelAction(id, 'take-over', caller)
    const other = { ...caller, clientId: 'c2', sub: 'member-b', name: 'Member B' }
    expect(await m.panelInput(id, key('a'), other)).toEqual({ accepted: false, applied: 0, reason: 'not-holder' })
    expect(await m.panelInput(id, key('a'), viewer)).toEqual({ accepted: false, applied: 0, reason: 'not-holder' })
    expect(metrics.snapshot().input).toEqual({ 'not-holder': 6 })
    expect(m.isChromiumRunning()).toBe(false)
  })

  test('watch, input and set-view-size answer NOT_OFFERED_IN_CLOUD while the browser is switched off (A5f)', async () => {
    let off = false
    const { manager: m } = manager({ switchedOff: () => off })
    const id = m.createForSession('chat-1')
    off = true
    for (const call of [() => m.watch(id, {}, caller), () => m.panelInput(id, key('a'), caller), () => m.setViewSize(id, { width: 390, height: 844 }, caller)]) {
      const error = await call().then(() => null, (e: unknown) => e)
      expect(error).toBeInstanceOf(CodedError)
      expect((error as CodedError).code).toBe('NOT_OFFERED_IN_CLOUD')
      expect((error as Error).message).toBe(BROWSER_SWITCHED_OFF)
    }
  })

  test('watch and set-view-size of a browser that is not open: "This browser is no longer open."', async () => {
    const { manager: m } = manager()
    await expect(m.watch('browser-gone', {}, caller)).rejects.toThrow('This browser is no longer open.')
    await expect(m.setViewSize('browser-gone', { width: 390, height: 844 }, caller)).rejects.toThrow('This browser is no longer open.')
  })
})
