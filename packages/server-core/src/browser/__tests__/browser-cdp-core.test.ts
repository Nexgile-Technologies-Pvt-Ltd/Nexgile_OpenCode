/**
 * The shared BrowserCDP on a fake {@link CdpTarget} (RUN-06 step 1): the snapshot of a recorded
 * `Accessibility.getFullAXTree` answer, the CDP session's lifecycle, keys, emulation, the screencast
 * and the injected log. apps/electron's browser-cdp tests run the same class through the Electron
 * adapter; browser-cdp-shared.test.ts there checks that both paths give the same snapshot.
 *
 * The recorded tree is fixtures/fixture-page.html in headless Chromium 153 (Playwright 1.63.0),
 * the page @nexgile/browser-host's integration test serves.
 */

import { describe, expect, it } from 'bun:test'
import recorded from './fixtures/fixture-page.axtree.json'
import { BrowserCDP, resolveCdpKey, type CdpEmulation, type CdpLog, type CdpTarget } from '../index'

type Call = { method: string; params?: Record<string, unknown> }

interface FakeTarget extends CdpTarget {
  calls: Call[]
  attaches: number
  detaches: number
  emit(method: string, params: unknown): void
  dropSession(): void
  eventListeners(): number
}

function fakeTarget(options: {
  answer?: (method: string, params?: Record<string, unknown>) => unknown
  attach?: () => void | Promise<void>
  native?: boolean
} = {}): FakeTarget & { nativeEvents: unknown[] } {
  const events = new Set<(method: string, params: any) => void>()
  const detachListeners = new Set<() => void>()
  const nativeEvents: unknown[] = []
  const target: FakeTarget & { nativeEvents: unknown[] } = {
    calls: [],
    attaches: 0,
    detaches: 0,
    nativeEvents,
    attach() {
      target.attaches++
      return options.attach?.()
    },
    detach() {
      target.detaches++
    },
    async send(method, params) {
      target.calls.push({ method, params })
      return options.answer?.(method, params) ?? {}
    },
    onEvent(listener) {
      events.add(listener)
      return () => events.delete(listener)
    },
    onDetach(listener) {
      detachListeners.add(listener)
      return () => detachListeners.delete(listener)
    },
    isDestroyed: () => false,
    url: () => 'http://127.0.0.1:4000/',
    title: () => 'Fixture shop',
    emit(method, params) {
      for (const listener of [...events]) listener(method, params)
    },
    dropSession() {
      for (const listener of [...detachListeners]) listener()
    },
    eventListeners: () => events.size,
    ...(options.native ? { sendInputEvent: (event: unknown) => { nativeEvents.push(event) } } : {}),
  }
  return target
}

function capturingLog(): CdpLog & { lines: string[] } {
  const lines: string[] = []
  return {
    lines,
    info: (message) => lines.push(`info ${message}`),
    warn: (message) => lines.push(`warn ${message}`),
    error: (message) => lines.push(`error ${message}`),
  }
}

const RECORDED_SNAPSHOT = [
  { ref: '@e1', role: 'heading', name: 'Fixture shop' },
  { ref: '@e2', role: 'navigation', name: 'Main' },
  { ref: '@e3', role: 'list', name: 'Colours' },
  { ref: '@e4', role: 'link', name: 'Second page' },
  { ref: '@e5', role: 'link', name: 'Download the report' },
  { ref: '@e6', role: 'textbox', name: 'Your name' },
  { ref: '@e7', role: 'spinbutton', name: 'Quantity', value: '1' },
  { ref: '@e8', role: 'combobox', name: 'Size', value: 'Medium' },
  { ref: '@e9', role: 'checkbox', name: 'Gift wrap', checked: true },
  { ref: '@e10', role: 'button', name: 'Receipt', value: 'No file chosen' },
  { ref: '@e11', role: 'button', name: 'Order' },
  { ref: '@e12', role: 'button', name: 'Cancel', disabled: true },
  { ref: '@e13', role: 'option', name: 'Small' },
  { ref: '@e14', role: 'option', name: 'Medium' },
  { ref: '@e15', role: 'option', name: 'Large' },
]

const treeAnswer = (method: string) => (method === 'Accessibility.getFullAXTree' ? recorded.tree : {})

describe('BrowserCDP on a CdpTarget', () => {
  it('reads the recorded tree of the fixture page as roles, names and @eN refs in order', async () => {
    const cdp = new BrowserCDP(fakeTarget({ answer: treeAnswer }))
    const snapshot = await cdp.getAccessibilitySnapshot()
    expect(snapshot.url).toBe('http://127.0.0.1:4000/')
    expect(snapshot.title).toBe('Fixture shop')
    expect(snapshot.nodes).toEqual(RECORDED_SNAPSHOT)
    expect(cdp.describeRef('e11')).toEqual({ role: 'button', name: 'Order' })
    cdp.detach()
  })

  it('keeps each element\'s ref across snapshots', async () => {
    const cdp = new BrowserCDP(fakeTarget({ answer: treeAnswer }))
    const first = await cdp.getAccessibilitySnapshot()
    const second = await cdp.getAccessibilitySnapshot()
    expect(second.nodes.map(node => node.ref)).toEqual(first.nodes.map(node => node.ref))
    cdp.detach()
  })

  it('asks for a new snapshot when a ref is of a page that has changed since', async () => {
    for (const said of ['Node with given id does not belong to the document', 'No node with given id found']) {
      const cdp = new BrowserCDP(fakeTarget({
        answer: (method, params) => {
          if (method === 'DOM.resolveNode') throw new Error(`send: Protocol error (DOM.resolveNode): ${said}`)
          return treeAnswer(method, params)
        },
      }))
      await cdp.getAccessibilitySnapshot()
      for (const use of [cdp.clickElement('@e11'), cdp.fillElement('@e11', 'x'), cdp.selectOption('@e11', 'x')]) {
        const error = await use.then(() => null, (err: Error) => err)
        expect(error?.message).toContain('no longer on the page')
        expect(error?.message).toContain('browser_snapshot')
        expect(error?.message).not.toContain('given id')
      }
      cdp.detach()
    }
  })

  it('attaches once, through a sync or an async attach, and detaches once', async () => {
    for (const attach of [() => {}, async () => { await Bun.sleep(1) }]) {
      const target = fakeTarget({ answer: treeAnswer, attach })
      const cdp = new BrowserCDP(target)
      await cdp.getAccessibilitySnapshot()
      await cdp.getAccessibilitySnapshot()
      expect(target.attaches).toBe(1)
      cdp.detach()
      cdp.detach()
      expect(target.detaches).toBe(1)
    }
  })

  it('takes an "Already attached" error as attached, and passes any other attach error on', async () => {
    const already = fakeTarget({ answer: treeAnswer, attach: () => { throw new Error('Debugger is Already attached to the target') } })
    const cdp = new BrowserCDP(already)
    expect((await cdp.getAccessibilitySnapshot()).nodes).toHaveLength(RECORDED_SNAPSHOT.length)
    cdp.detach()

    const refused = new BrowserCDP(fakeTarget({ attach: async () => { throw new Error('Target closed') } }))
    await expect(refused.getAccessibilitySnapshot()).rejects.toThrow('Target closed')
  })

  it('attaches again after the session was dropped and sends the emulation again', async () => {
    const target = fakeTarget()
    const cdp = new BrowserCDP(target)
    const phone: CdpEmulation = { device: { width: 390, height: 844, deviceScaleFactor: 3, mobile: true, scale: 1, touch: true, userAgent: 'Phone UA' } }
    await cdp.setEmulation(phone)
    const metrics = () => target.calls.filter(call => call.method === 'Emulation.setDeviceMetricsOverride').length
    expect(metrics()).toBe(1)
    target.dropSession()
    await Bun.sleep(1_100)
    expect(target.attaches).toBe(2)
    expect(metrics()).toBe(2)
    await cdp.setEmulation(null)
    expect(target.calls.map(call => call.method)).toContain('Emulation.clearDeviceMetricsOverride')
    cdp.detach()
  })

  it('sends a phone\'s screen, touch and user agent, then only what changed', async () => {
    const target = fakeTarget()
    const cdp = new BrowserCDP(target)
    await cdp.setEmulation({ device: { width: 390, height: 844, deviceScaleFactor: 3, mobile: true, scale: 1, touch: true, userAgent: 'Phone UA' } })
    const first = target.calls.map(call => call.method)
    expect(first).toEqual(expect.arrayContaining(['Emulation.setDeviceMetricsOverride', 'Emulation.setTouchEmulationEnabled', 'Emulation.setEmitTouchEventsForMouse', 'Emulation.setUserAgentOverride']))
    expect(target.calls.find(call => call.method === 'Emulation.setDeviceMetricsOverride')?.params).toMatchObject({ width: 390, height: 844, deviceScaleFactor: 3, mobile: true })
    target.calls.length = 0
    await cdp.setEmulation({ device: { width: 390, height: 844, deviceScaleFactor: 3, mobile: true, scale: 1, touch: true, userAgent: 'Phone UA' }, offline: true })
    expect(target.calls.map(call => call.method)).not.toContain('Emulation.setDeviceMetricsOverride')
    expect(target.calls.find(call => call.method === 'Network.emulateNetworkConditions')?.params).toMatchObject({ offline: true })
    cdp.detach()
  })

  it('presses keys with the CDP key table', async () => {
    const target = fakeTarget()
    const cdp = new BrowserCDP(target)
    const keys = () => target.calls.filter(call => call.method === 'Input.dispatchKeyEvent').map(call => call.params)
    expect(await cdp.pressKey('Enter')).toBe(true)
    expect(keys().map(params => params?.type)).toEqual(['keyDown', 'keyUp'])
    expect(keys()[0]).toMatchObject({ key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' })
    target.calls.length = 0
    expect(await cdp.pressKey('a', ['shift'])).toBe(true)
    expect(keys()[0]).toMatchObject({ key: 'A', code: 'KeyA', modifiers: 8, text: 'A' })
    target.calls.length = 0
    expect(await cdp.pressKey('ArrowDown')).toBe(true)
    expect(keys()[0]).toMatchObject({ type: 'rawKeyDown', key: 'ArrowDown', windowsVirtualKeyCode: 40 })
    target.calls.length = 0
    expect(await cdp.pressKey('a', ['control'])).toBe(false)
    expect(await cdp.pressKey('NoSuchKey')).toBe(false)
    expect(keys()).toEqual([])
    cdp.detach()

    expect(resolveCdpKey('F5')).toEqual({ key: 'F5', code: 'F5', keyCode: 116 })
    expect(resolveCdpKey('page_down')).toMatchObject({ key: 'PageDown' })
    expect(resolveCdpKey('-')).toEqual({ key: '-', code: 'Minus', keyCode: 189, text: '-' })
    expect(resolveCdpKey('7')).toEqual({ key: '7', code: 'Digit7', keyCode: 55, text: '7' })
  })

  it('gives a screencast its frames and removes its listener when stopped', async () => {
    const target = fakeTarget()
    const cdp = new BrowserCDP(target)
    const frames: Array<{ width: number; height: number }> = []
    await cdp.startScreencast(frame => frames.push({ width: frame.width, height: frame.height }), { maxWidth: 1280, maxHeight: 800 })
    const listening = target.eventListeners()
    target.emit('Page.screencastFrame', { sessionId: 7, data: 'AA==', metadata: { deviceWidth: 1280, deviceHeight: 800 } })
    expect(frames).toEqual([{ width: 1280, height: 800 }])
    expect(target.calls.find(call => call.method === 'Page.screencastFrameAck')?.params).toEqual({ sessionId: 7 })
    await cdp.stopScreencast()
    expect(target.eventListeners()).toBe(listening - 1)
    expect(target.calls.map(call => call.method)).toContain('Page.stopScreencast')
    cdp.detach()
  })

  it('keeps the newest response id per request for its body', async () => {
    const target = fakeTarget({ answer: (method, params) => (method === 'Network.getResponseBody' ? { body: `body of ${params?.requestId}`, base64Encoded: false } : {}) })
    const cdp = new BrowserCDP(target)
    await cdp.setEmulation({ offline: false, media: { features: [{ name: 'prefers-color-scheme', value: 'dark' }] } })
    target.emit('Network.requestWillBeSent', { requestId: 'r1', request: { url: 'http://x/a', method: 'POST' } })
    target.emit('Network.responseReceived', { requestId: 'r1', response: { url: 'http://x/a' } })
    expect(await cdp.responseBody('POST', 'http://x/a')).toEqual({ body: 'body of r1', base64Encoded: false })
    expect(await cdp.responseBody('GET', 'http://x/a')).toBeUndefined()
    cdp.detach()
  })

  it('writes what it notices to the injected log, and to no log without one', async () => {
    const log = capturingLog()
    const empty = fakeTarget({ answer: method => (method === 'Accessibility.getFullAXTree' ? { nodes: [{ role: { value: 'generic' } }] } : {}) })
    const cdp = new BrowserCDP(empty, { log })
    expect((await cdp.getAccessibilitySnapshot()).nodes).toEqual([])
    expect(log.lines.some(line => line.startsWith('warn [browser-cdp] snapshot produced zero nodes url=http://127.0.0.1:4000/'))).toBe(true)
    cdp.detach()
    const silent = new BrowserCDP(fakeTarget({ answer: () => ({ nodes: [{ role: { value: 'generic' } }] }) }))
    expect((await silent.getAccessibilitySnapshot()).nodes).toEqual([])
    silent.detach()
  })

  it('falls back to native input only when the target has it', async () => {
    const refusing = async () => { throw new Error('Cannot attach') }
    const native = fakeTarget({ attach: refusing, native: true })
    const withNative = new BrowserCDP(native, { log: capturingLog() })
    await withNative.clickAtCoordinates(10, 20)
    expect(native.nativeEvents.map(event => (event as { type: string }).type)).toEqual(expect.arrayContaining(['mouseMove', 'mouseDown', 'mouseUp']))

    const headless = new BrowserCDP(fakeTarget({ attach: refusing }), { log: capturingLog() })
    await expect(headless.clickAtCoordinates(10, 20)).rejects.toThrow('This browser has no native input, and its debugger is unavailable')
  })
})
