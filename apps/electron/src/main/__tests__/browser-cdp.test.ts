/**
 * Tests for BrowserCDP (Chrome DevTools Protocol helpers).
 *
 * Mocks webContents.debugger to test accessibility snapshots,
 * element interaction, and CDP lifecycle management.
 */

import { afterAll, describe, it, expect, beforeEach, mock } from 'bun:test'

// Mock logger before import, over the real one so its other exports stay (DSK-13)
const actualLogger = { ...(await import('../logger')) }
mock.module('../logger', () => {
  const stubLog = { info: () => {}, error: () => {}, warn: () => {}, debug: () => {} }
  return {
    ...actualLogger,
    mainLog: stubLog,
    sessionLog: stubLog,
    handlerLog: stubLog,
    windowLog: stubLog,
    agentLog: stubLog,
    searchLog: stubLog,
    isDebugMode: false,
    getLogFilePath: () => '/tmp/main.log',
  }
})
// Put the real module back for the files that run after this one in the same `bun test` (DSK-13)
afterAll(() => {
  mock.module('../logger', () => actualLogger)
})

const { BrowserCDP, resolveCdpKey } = await import('../browser-cdp')

// ============================================================================
// Mock Helpers
// ============================================================================

function createMockWebContents(sendCommandImpl?: (method: string, params?: any) => Promise<any>) {
  const listeners: Record<string, Function[]> = {}
  return {
    debugger: {
      attach: mock((_version: string) => {}),
      detach: mock(() => {}),
      sendCommand: mock(sendCommandImpl ?? (async () => ({ nodes: [] }))),
      on: mock((event: string, cb: Function) => {
        if (!listeners[event]) listeners[event] = []
        listeners[event].push(cb)
      }),
    },
    getURL: mock(() => 'https://example.com'),
    getTitle: mock(() => 'Example Page'),
    _debuggerListeners: listeners,
    _triggerDetach: () => {
      for (const cb of listeners['detach'] || []) cb()
    },
  }
}

/** Name of the page function in a Runtime.callFunctionOn call (its `craft:` marker comment). */
function pageFunction(params: any): string | undefined {
  return /craft:([a-z-]+)/.exec(String(params?.functionDeclaration ?? ''))?.[1]
}

type PageAnswers = Record<string, (params: any, call: number) => unknown>

/**
 * A page with one clickable button (@e1, backend node 42) answering the CDP calls the input layer
 * makes. `answers` overrides page functions by marker name (returned value, or `{ objectId }` for
 * element results); `quads` overrides the element's content quads.
 */
function createPage(options: { answers?: PageAnswers; quads?: number[][]; viewport?: { clientWidth: number; clientHeight: number }; role?: string } = {}) {
  const sent: Array<{ method: string; params: any }> = []
  const calls = new Map<string, number>()
  const defaults: PageAnswers = {
    'hit-test': () => ({ ok: true }),
    'read-click-probe': () => ({ down: true, click: true }),
  }
  const wc = createMockWebContents(async (method, params) => {
    sent.push({ method, params })
    if (method === 'Accessibility.getFullAXTree') {
      return { nodes: [{ role: { value: options.role ?? 'button' }, name: { value: 'Go' }, backendDOMNodeId: 42 }] }
    }
    if (method === 'DOM.resolveNode') return { object: { objectId: `node-${params.backendNodeId}` } }
    if (method === 'DOM.getBoxModel') return { model: { content: [10, 10, 50, 10, 50, 50, 10, 50] } }
    if (method === 'DOM.getContentQuads') return { quads: options.quads ?? [[10, 10, 50, 10, 50, 50, 10, 50]] }
    if (method === 'Page.getLayoutMetrics') return { cssLayoutViewport: options.viewport ?? { clientWidth: 800, clientHeight: 600 } }
    if (method === 'Runtime.callFunctionOn') {
      const name = pageFunction(params) ?? ''
      const call = (calls.get(name) ?? 0) + 1
      calls.set(name, call)
      const answer = options.answers?.[name] ?? defaults[name]
      const value = answer ? answer(params, call) : true
      if (value && typeof value === 'object' && 'objectId' in (value as object)) return { result: value }
      if (value instanceof Error) throw value
      return { result: { type: typeof value, value } }
    }
    return {}
  })
  const mouse = () => sent.filter((c) => c.method === 'Input.dispatchMouseEvent').map((c) => c.params)
  const keys = () => sent.filter((c) => c.method === 'Input.dispatchKeyEvent').map((c) => c.params)
  const ran = (name: string) => calls.get(name) ?? 0
  return { wc, sent, mouse, keys, ran }
}

async function cdpOnPage(page: ReturnType<typeof createPage>) {
  const cdp = new BrowserCDP(page.wc as any)
  await cdp.getAccessibilitySnapshot()
  return cdp
}

// ============================================================================
// Tests
// ============================================================================

describe('BrowserCDP', () => {
  describe('ensureAttached', () => {
    it('attaches debugger on first call', async () => {
      const wc = createMockWebContents()
      const cdp = new BrowserCDP(wc as any)

      // Trigger attach via a CDP command
      await cdp.getAccessibilitySnapshot()

      expect(wc.debugger.attach).toHaveBeenCalledTimes(1)
      expect(wc.debugger.attach).toHaveBeenCalledWith('1.3')
    })

    it('skips attach on subsequent calls', async () => {
      const wc = createMockWebContents()
      const cdp = new BrowserCDP(wc as any)

      await cdp.getAccessibilitySnapshot()
      await cdp.getAccessibilitySnapshot()

      expect(wc.debugger.attach).toHaveBeenCalledTimes(1)
    })

    it('handles already-attached error gracefully', async () => {
      const wc = createMockWebContents()
      wc.debugger.attach = mock(() => { throw new Error('Already attached to this target') })
      const cdp = new BrowserCDP(wc as any)

      // Should not throw
      await cdp.getAccessibilitySnapshot()
      expect(wc.debugger.sendCommand).toHaveBeenCalled()
    })

    it('registers detach listener only once', async () => {
      const wc = createMockWebContents()
      const cdp = new BrowserCDP(wc as any)

      // Trigger ensureAttached multiple times by simulating detach + re-attach
      await cdp.getAccessibilitySnapshot()

      // Simulate detach
      wc._triggerDetach()

      // Re-attach
      await cdp.getAccessibilitySnapshot()

      // The 'on' for 'detach' should only be called once (guard prevents duplicates)
      const detachCalls = (wc.debugger.on as any).mock.calls.filter(
        (call: any[]) => call[0] === 'detach'
      )
      expect(detachCalls.length).toBe(1)
    })
  })

  describe('getAccessibilitySnapshot', () => {
    it('parses AX tree nodes and assigns refs', async () => {
      const wc = createMockWebContents(async (method) => {
        if (method === 'Accessibility.getFullAXTree') {
          return {
            nodes: [
              { role: { value: 'button' }, name: { value: 'Submit' }, backendDOMNodeId: 100 },
              { role: { value: 'textbox' }, name: { value: 'Email' }, value: { value: 'test@example.com' }, backendDOMNodeId: 101, properties: [
                { name: 'focused', value: { value: true } },
              ]},
              { role: { value: 'link' }, name: { value: 'Home' }, backendDOMNodeId: 102 },
            ],
          }
        }
        return {}
      })

      const cdp = new BrowserCDP(wc as any)
      const snapshot = await cdp.getAccessibilitySnapshot()

      expect(snapshot.url).toBe('https://example.com')
      expect(snapshot.title).toBe('Example Page')
      expect(snapshot.nodes).toHaveLength(3)

      expect(snapshot.nodes[0].ref).toBe('@e1')
      expect(snapshot.nodes[0].role).toBe('button')
      expect(snapshot.nodes[0].name).toBe('Submit')

      expect(snapshot.nodes[1].ref).toBe('@e2')
      expect(snapshot.nodes[1].value).toBe('test@example.com')
      expect(snapshot.nodes[1].focused).toBe(true)

      expect(snapshot.nodes[2].ref).toBe('@e3')
      expect(snapshot.nodes[2].role).toBe('link')
    })

    it('keeps refs stable for same backend nodes across reordered snapshots', async () => {
      let snapshotCallCount = 0
      const wc = createMockWebContents(async (method) => {
        if (method === 'Accessibility.getFullAXTree') {
          snapshotCallCount += 1

          if (snapshotCallCount === 1) {
            return {
              nodes: [
                { role: { value: 'combobox' }, name: { value: 'Sort' }, value: { value: 'created-oldest' }, backendDOMNodeId: 200 },
                { role: { value: 'button' }, name: { value: 'Apply' }, backendDOMNodeId: 201 },
              ],
            }
          }

          return {
            nodes: [
              { role: { value: 'button' }, name: { value: 'Apply' }, backendDOMNodeId: 201 },
              { role: { value: 'combobox' }, name: { value: 'Sort' }, value: { value: 'updated-newest' }, backendDOMNodeId: 200 },
            ],
          }
        }
        return {}
      })

      const cdp = new BrowserCDP(wc as any)
      const first = await cdp.getAccessibilitySnapshot()
      const second = await cdp.getAccessibilitySnapshot()

      const firstSortRef = first.nodes.find((n) => n.name === 'Sort')?.ref
      const secondSortRef = second.nodes.find((n) => n.name === 'Sort')?.ref

      expect(firstSortRef).toBeDefined()
      expect(secondSortRef).toBeDefined()
      expect(firstSortRef).toBe(secondSortRef)
    })

    it('skips non-interactive, non-content nodes', async () => {
      const wc = createMockWebContents(async (method) => {
        if (method === 'Accessibility.getFullAXTree') {
          return {
            nodes: [
              { role: { value: 'generic' }, name: { value: '' } },       // Filtered: generic + no name
              { role: { value: 'none' }, name: { value: '' } },          // Filtered: none + no name
              { role: { value: 'button' }, name: { value: 'OK' } },      // Kept: interactive
              { role: { value: 'heading' }, name: { value: 'Title' } },  // Kept: content + name
              { role: { value: 'heading' }, name: { value: '' } },       // Filtered: content without name
            ],
          }
        }
        return {}
      })

      const cdp = new BrowserCDP(wc as any)
      const snapshot = await cdp.getAccessibilitySnapshot()

      expect(snapshot.nodes).toHaveLength(2)
      expect(snapshot.nodes[0].role).toBe('button')
      expect(snapshot.nodes[1].role).toBe('heading')
    })

    it('caps at 500 nodes', async () => {
      const manyNodes = Array.from({ length: 600 }, (_, i) => ({
        role: { value: 'button' },
        name: { value: `Button ${i}` },
        backendDOMNodeId: i,
      }))

      const wc = createMockWebContents(async (method) => {
        if (method === 'Accessibility.getFullAXTree') {
          return { nodes: manyNodes }
        }
        return {}
      })

      const cdp = new BrowserCDP(wc as any)
      const snapshot = await cdp.getAccessibilitySnapshot()

      expect(snapshot.nodes).toHaveLength(500)
      expect(snapshot.nodes[499].ref).toBe('@e500')
    })

    it('normalizes role casing for primary filtering', async () => {
      const wc = createMockWebContents(async (method) => {
        if (method === 'Accessibility.getFullAXTree') {
          return {
            nodes: [
              { role: { value: 'Button' }, name: { value: 'Submit' }, backendDOMNodeId: 1 },
            ],
          }
        }
        return {}
      })

      const cdp = new BrowserCDP(wc as any)
      const snapshot = await cdp.getAccessibilitySnapshot()

      expect(snapshot.nodes).toHaveLength(1)
      expect(snapshot.nodes[0].role).toBe('button')
      expect(snapshot.nodes[0].name).toBe('Submit')
    })

    it('uses fallback selection when primary filtering keeps zero nodes', async () => {
      const wc = createMockWebContents(async (method) => {
        if (method === 'Accessibility.getFullAXTree') {
          return {
            nodes: [
              { role: { value: 'grouping' }, name: { value: 'Recents List' }, backendDOMNodeId: 21 },
              { role: { value: 'pane' }, name: { value: 'Shared Files' }, backendDOMNodeId: 22 },
            ],
          }
        }
        return {}
      })

      const cdp = new BrowserCDP(wc as any)
      const snapshot = await cdp.getAccessibilitySnapshot()

      expect(snapshot.nodes).toHaveLength(2)
      expect(snapshot.nodes[0].name).toBe('Recents List')
      expect(snapshot.nodes[1].name).toBe('Shared Files')
    })

    it('keeps fallback nodes clickable through ref mapping', async () => {
      const page = createPage({ role: 'pane' })
      const cdp = new BrowserCDP(page.wc as any)
      const snapshot = await cdp.getAccessibilitySnapshot()

      expect(snapshot.nodes).toHaveLength(1)
      await cdp.clickElement('@e1')

      expect(page.sent.map((c) => c.method)).toContain('DOM.resolveNode')
      expect(page.mouse().some((e) => e.type === 'mousePressed')).toBe(true)
    })
  })

  describe('clickElement', () => {
    it('throws for unknown ref', async () => {
      const wc = createMockWebContents()
      const cdp = new BrowserCDP(wc as any)

      await expect(cdp.clickElement('@e99')).rejects.toThrow('not found')
    })

    it('clicks the centre of the visible element with trusted CDP input, no window focus needed', async () => {
      const page = createPage()
      const cdp = await cdpOnPage(page)

      const outcome = await cdp.clickElement('@e1')

      expect(outcome.via).toBe('mouse')
      const pressed = page.mouse().filter((e) => e.type === 'mousePressed')
      expect(pressed).toHaveLength(1)
      expect(pressed[0]).toMatchObject({ x: 30, y: 30, button: 'left', buttons: 1, clickCount: 1 })
      expect(page.mouse().at(-1)).toMatchObject({ type: 'mouseReleased', x: 30, y: 30, buttons: 0 })
      // Scrolled into view (instantly) before measuring, and the delivery probe was read.
      expect(page.ran('scroll-into-view')).toBe(1)
      expect(page.ran('read-click-probe')).toBe(1)
      expect(page.ran('script-click')).toBe(0)
    })

    it('aims at the largest part of the element inside the viewport', async () => {
      // A card taller than the viewport and a sliver: the box centre (y=550) is off screen.
      const page = createPage({ quads: [[100, 300, 300, 300, 300, 800, 100, 800], [0, 0, 1, 0, 1, 1, 0, 1]], viewport: { clientWidth: 800, clientHeight: 600 } })
      const cdp = await cdpOnPage(page)

      await cdp.clickElement('@e1')

      expect(page.mouse().find((e) => e.type === 'mousePressed')).toMatchObject({ x: 200, y: 450 })
    })

    it('clicks with DOM events when something covers the element, and says what', async () => {
      const page = createPage({ answers: { 'hit-test': () => ({ ok: false, covering: 'div.modal-backdrop' }) } })
      const cdp = await cdpOnPage(page)

      const outcome = await cdp.clickElement('@e1')

      expect(outcome).toMatchObject({ via: 'script', note: 'it was covered by div.modal-backdrop' })
      expect(page.mouse().some((e) => e.type === 'mousePressed')).toBe(false)
      expect(page.ran('script-click')).toBe(1)
    })

    it('clicks with DOM events when the mouse click never reached the element', async () => {
      const page = createPage({ answers: { 'read-click-probe': () => ({ down: false, click: false }) } })
      const cdp = await cdpOnPage(page)

      const outcome = await cdp.clickElement('@e1')

      expect(outcome).toMatchObject({ via: 'script', note: 'the mouse click did not reach it' })
      expect(page.ran('script-click')).toBe(1)
    })

    it('clicks with DOM events when no part of the element is on screen', async () => {
      const page = createPage({ quads: [] })
      const cdp = await cdpOnPage(page)

      const outcome = await cdp.clickElement('@e1')

      expect(outcome.via).toBe('script')
      expect(page.mouse()).toHaveLength(0)
    })

    it('does not click twice when the click navigated the page', async () => {
      const page = createPage({ answers: { 'read-click-probe': () => new Error('Execution context was destroyed.') } })
      const cdp = await cdpOnPage(page)

      const outcome = await cdp.clickElement('@e1')

      expect(outcome.via).toBe('mouse')
      expect(page.ran('script-click')).toBe(0)
    })
  })

  describe('pressKey', () => {
    it('sends named keys through CDP with their key codes', async () => {
      const page = createPage()
      const cdp = new BrowserCDP(page.wc as any)

      expect(await cdp.pressKey('Escape')).toBe(true)
      expect(await cdp.pressKey('Enter')).toBe(true)

      expect(page.keys()).toEqual([
        expect.objectContaining({ type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }),
        expect.objectContaining({ type: 'keyUp', key: 'Escape' }),
        expect.objectContaining({ type: 'keyDown', key: 'Enter', text: '\r', windowsVirtualKeyCode: 13 }),
        expect.objectContaining({ type: 'keyUp', key: 'Enter' }),
      ])
    })

    it('leaves Ctrl/Cmd shortcuts and unknown keys to the native path', async () => {
      const page = createPage()
      const cdp = new BrowserCDP(page.wc as any)

      expect(await cdp.pressKey('a', ['meta'])).toBe(false)
      expect(await cdp.pressKey('a', ['control'])).toBe(false)
      expect(await cdp.pressKey('MediaPlayPause')).toBe(false)
      expect(page.keys()).toHaveLength(0)
    })

    it('maps accelerator names, letters with shift, and function keys', () => {
      expect(resolveCdpKey('Up')).toMatchObject({ key: 'ArrowUp', keyCode: 38 })
      expect(resolveCdpKey('page_down')).toMatchObject({ key: 'PageDown', keyCode: 34 })
      expect(resolveCdpKey('a', true)).toMatchObject({ key: 'A', code: 'KeyA', keyCode: 65, text: 'A' })
      expect(resolveCdpKey('7')).toMatchObject({ code: 'Digit7', text: '7' })
      expect(resolveCdpKey('F5')).toMatchObject({ key: 'F5', keyCode: 116 })
      expect(resolveCdpKey('Media')).toBeNull()
    })

    // A calculator's operator keys never reached the page: they went the native way
    it('types symbols as text, like letters and digits', async () => {
      expect(resolveCdpKey('-')).toEqual({ key: '-', code: 'Minus', keyCode: 189, text: '-' })
      expect(resolveCdpKey('+')).toEqual({ key: '+', code: 'Equal', keyCode: 187, text: '+' })
      expect(resolveCdpKey('*')).toMatchObject({ key: '*', code: 'Digit8', text: '*' })
      expect(resolveCdpKey('?')).toMatchObject({ key: '?', code: 'Slash', text: '?' })
      expect(resolveCdpKey('Minus')).toMatchObject({ key: '-', text: '-' })
      expect(resolveCdpKey('Plus')).toMatchObject({ key: '+', text: '+' })

      const page = createPage()
      const cdp = new BrowserCDP(page.wc as any)
      expect(await cdp.pressKey('/')).toBe(true)
      expect(page.keys()).toEqual([
        expect.objectContaining({ type: 'keyDown', key: '/', code: 'Slash', text: '/', windowsVirtualKeyCode: 191 }),
        expect.objectContaining({ type: 'keyUp', key: '/' }),
      ])
    })
  })

  describe('fillElement', () => {
    it('focuses, clears, and types characters', async () => {
      const sentCommands: string[] = []
      const wc = createMockWebContents(async (method) => {
        sentCommands.push(method)
        if (method === 'Accessibility.getFullAXTree') {
          return {
            nodes: [
              { role: { value: 'textbox' }, name: { value: 'Input' }, backendDOMNodeId: 10 },
            ],
          }
        }
        if (method === 'DOM.resolveNode') {
          return { object: { objectId: 'obj-10' } }
        }
        if (method === 'DOM.getBoxModel') {
          return { model: { content: [10, 10, 50, 10, 50, 50, 10, 50] } }
        }
        return {}
      })

      const cdp = new BrowserCDP(wc as any)
      await cdp.getAccessibilitySnapshot()

      await cdp.fillElement('@e1', 'ab')

      expect(sentCommands).toContain('DOM.focus')
      expect(sentCommands).toContain('Runtime.callFunctionOn')
      // Two characters typed: 2 keyDown + 2 keyUp = 4 key events
      const keyEvents = sentCommands.filter(c => c === 'Input.dispatchKeyEvent')
      expect(keyEvents.length).toBe(4)
    })
  })

  describe('fillElement value settling', () => {
    // React-controlled inputs ignore value writes React's tracker did not see; the native setter
    // plus an input event is what React listens to.
    it('clears and settles through the page, and reports a password field', async () => {
      const page = createPage({ role: 'textbox', answers: { 'settle-value': () => ({ isPassword: true }) } })
      const cdp = await cdpOnPage(page)

      const result = await cdp.fillElement('@e1', 'pw')

      expect(result.isPassword).toBe(true)
      expect(page.ran('clear-value')).toBe(1)
      expect(page.sent.find((c) => pageFunction(c.params) === 'settle-value')?.params.arguments).toEqual([{ value: 'pw' }])
    })
  })

  describe('selectOption', () => {
    it('chooses a native <select> option in the page', async () => {
      const page = createPage({ role: 'combobox', answers: { 'select-native': () => ({ ok: true }) } })
      const cdp = await cdpOnPage(page)

      await cdp.selectOption('@e1', 'United States')

      const call = page.sent.find((c) => pageFunction(c.params) === 'select-native')
      expect(call?.params.arguments).toEqual([{ value: 'United States' }])
      expect(page.mouse()).toHaveLength(0)
    })

    it('reports the options when a native select has no match', async () => {
      const page = createPage({ role: 'combobox', answers: { 'select-native': () => ({ ok: false, options: ['Canada', 'Mexico'] }) } })
      const cdp = await cdpOnPage(page)

      await expect(cdp.selectOption('@e1', 'Peru')).rejects.toThrow('no option matches "Peru" (options: Canada, Mexico)')
    })

    // Found 2026-10-11: Radix Select renders its listbox in a portal after the click, so the old
    // single-pass search ran before it existed ("option not found in active listbox").
    it('opens a custom select, waits for its listbox, and clicks the option', async () => {
      const page = createPage({
        role: 'combobox',
        answers: {
          'select-native': () => null,
          'popup-baseline': () => false,
          'find-popup': (_params, call) => (call < 3 ? null : { objectId: 'listbox-1' }),
          'find-option': () => ({ objectId: 'option-us' }),
          'option-text': () => 'United States',
          'verify-selection': () => ({ ok: true }),
        },
      })
      const cdp = await cdpOnPage(page)

      await cdp.selectOption('@e1', 'united')

      expect(page.ran('find-popup')).toBe(3)
      // Two trusted clicks: the trigger, then the option.
      expect(page.mouse().filter((e) => e.type === 'mousePressed')).toHaveLength(2)
      const verify = page.sent.find((c) => pageFunction(c.params) === 'verify-selection')
      expect(verify?.params.arguments).toEqual([{ objectId: 'listbox-1' }, { objectId: 'option-us' }, { value: 'United States' }])
    })

    it('types into the search box when the option is not rendered yet', async () => {
      const page = createPage({
        role: 'combobox',
        answers: {
          'select-native': () => null,
          'popup-baseline': () => true,
          'find-popup': () => ({ objectId: 'list-1' }),
          'find-option': (params) => (page.ran('type-search') > 0 ? { objectId: 'option-1' } : null),
          'find-search-input': () => ({ objectId: 'search-1' }),
          'option-text': () => 'Zimbabwe',
          'verify-selection': () => ({ ok: true }),
        },
      })
      const cdp = await cdpOnPage(page)

      await cdp.selectOption('@e1', 'Zimb')

      expect(page.ran('type-search')).toBe(1)
      // Already open: only the option was clicked.
      expect(page.mouse().filter((e) => e.type === 'mousePressed')).toHaveLength(1)
    })

    it('falls back to Enter on the option when the click did not change the control', async () => {
      const page = createPage({
        role: 'combobox',
        answers: {
          'select-native': () => null,
          'popup-baseline': () => true,
          'find-popup': () => ({ objectId: 'list-1' }),
          'find-option': () => ({ objectId: 'option-1' }),
          'option-text': () => 'Medium',
          'verify-selection': (_params, call) => ({ ok: call > 1 }),
        },
      })
      const cdp = await cdpOnPage(page)

      await cdp.selectOption('@e1', 'Medium')

      expect(page.ran('focus')).toBe(1)
      expect(page.keys().some((k) => k.key === 'Enter')).toBe(true)
    })
  })

  describe('drag', () => {
    it('dispatches pressed -> moved -> released with expected button state', async () => {
      const mouseEvents: any[] = []
      const wc = createMockWebContents(async (method, params) => {
        if (method === 'Input.dispatchMouseEvent') {
          mouseEvents.push(params)
        }
        return {}
      })

      const cdp = new BrowserCDP(wc as any)
      await cdp.drag(10, 20, 110, 20)

      expect(mouseEvents.length).toBeGreaterThan(2)
      expect(mouseEvents[0]).toMatchObject({
        type: 'mousePressed',
        x: 10,
        y: 20,
        button: 'left',
        buttons: 1,
      })

      const movedEvents = mouseEvents.filter((event) => event.type === 'mouseMoved')
      expect(movedEvents.length).toBeGreaterThan(0)
      for (const event of movedEvents) {
        expect(event.buttons).toBe(1)
      }

      const lastEvent = mouseEvents[mouseEvents.length - 1]
      expect(lastEvent).toMatchObject({
        type: 'mouseReleased',
        button: 'left',
        buttons: 0,
      })
    })

    it('attempts release even when a move event fails and rethrows original error', async () => {
      const mouseEvents: any[] = []
      let failedOnce = false
      const wc = createMockWebContents(async (method, params) => {
        if (method === 'Input.dispatchMouseEvent') {
          mouseEvents.push(params)
          if (params?.type === 'mouseMoved' && !failedOnce) {
            failedOnce = true
            throw new Error('move failed')
          }
        }
        return {}
      })

      const cdp = new BrowserCDP(wc as any)
      await expect(cdp.drag(0, 0, 100, 0)).rejects.toThrow('move failed')
      expect(mouseEvents.some((event) => event.type === 'mouseReleased')).toBe(true)
    })
  })

  describe('detach', () => {
    it('detaches debugger', async () => {
      const wc = createMockWebContents()
      const cdp = new BrowserCDP(wc as any)

      // Attach first
      await cdp.getAccessibilitySnapshot()

      cdp.detach()
      expect(wc.debugger.detach).toHaveBeenCalled()
    })

    it('is safe to call when not attached', () => {
      const wc = createMockWebContents()
      const cdp = new BrowserCDP(wc as any)

      // Should not throw
      expect(() => cdp.detach()).not.toThrow()
    })
  })

  describe('emulation (BRW-10)', () => {
    const phone = { width: 412, height: 839, deviceScaleFactor: 2.625, mobile: true, screenWidth: 412, screenHeight: 915, scale: 1, touch: true, userAgent: 'Android UA' }

    it('sends a device, media and offline once each, stays attached, and gives the page back', async () => {
      const wc = createMockWebContents(async () => ({}))
      ;(wc as any).isDestroyed = () => false
      const cdp = new BrowserCDP(wc as any)
      await cdp.setEmulation({ device: phone, media: { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }, offline: true })
      const methods = () => wc.debugger.sendCommand.mock.calls.map((c: any[]) => c[0])
      expect(methods()).toContain('Emulation.setDeviceMetricsOverride')
      expect(wc.debugger.sendCommand).toHaveBeenCalledWith('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
      expect(wc.debugger.sendCommand).toHaveBeenCalledWith('Emulation.setUserAgentOverride', expect.objectContaining({ userAgent: 'Android UA' }))
      expect(wc.debugger.sendCommand).toHaveBeenCalledWith('Emulation.setEmulatedMedia', expect.objectContaining({
        features: expect.arrayContaining([{ name: 'prefers-color-scheme', value: 'dark' }, { name: 'prefers-reduced-motion', value: '' }]),
      }))
      expect(wc.debugger.sendCommand).toHaveBeenCalledWith('Network.emulateNetworkConditions', expect.objectContaining({ offline: true }))

      // Only what changed is sent again: a new scale is one call
      wc.debugger.sendCommand.mockClear()
      await cdp.setEmulation({ device: { ...phone, scale: 0.8 }, media: { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }, offline: true })
      expect(methods().filter(m => m === 'Emulation.setDeviceMetricsOverride')).toHaveLength(1)
      expect(methods()).not.toContain('Emulation.setEmulatedMedia')
      expect(methods()).not.toContain('Network.emulateNetworkConditions')

      // No idle detach while emulating
      await new Promise(resolve => setTimeout(resolve, 20))
      expect(wc.debugger.detach).not.toHaveBeenCalled()

      wc.debugger.sendCommand.mockClear()
      await cdp.setEmulation(null)
      expect(methods()).toEqual(expect.arrayContaining(['Emulation.clearDeviceMetricsOverride', 'Emulation.setEmulatedMedia', 'Network.emulateNetworkConditions']))
      expect(wc.debugger.sendCommand).toHaveBeenCalledWith('Emulation.setUserAgentOverride', { userAgent: '' })
    })

    function touchPage() {
      const wc = createMockWebContents(async (method) => {
        if (method === 'Runtime.evaluate') return { result: { value: true } }
        return {}
      })
      ;(wc as any).isDestroyed = () => false
      const calls = () => wc.debugger.sendCommand.mock.calls.map((c: any[]) => ({ method: c[0], params: c[1] }))
      return { wc, calls }
    }

    it('taps with touch events on a touch device instead of mouse events, so the call returns', async () => {
      const { wc, calls } = touchPage()
      const cdp = new BrowserCDP(wc as any)
      await cdp.setEmulation({ device: phone })
      wc.debugger.sendCommand.mockClear()
      await cdp.clickAtCoordinates(50, 60)
      const touches = calls().filter(c => c.method === 'Input.dispatchTouchEvent').map(c => c.params)
      expect(touches.map(t => t.type)).toEqual(['touchStart', 'touchEnd'])
      expect(touches[0].touchPoints[0]).toMatchObject({ x: 50, y: 60 })
      expect(calls().some(c => c.method === 'Input.dispatchMouseEvent')).toBe(false)

      wc.debugger.sendCommand.mockClear()
      await cdp.drag(10, 10, 100, 100)
      const dragTypes = calls().filter(c => c.method === 'Input.dispatchTouchEvent').map(c => c.params.type)
      expect(dragTypes[0]).toBe('touchStart')
      expect(dragTypes).toContain('touchMove')
      expect(dragTypes[dragTypes.length - 1]).toBe('touchEnd')
      expect(calls().some(c => c.method === 'Input.dispatchMouseEvent')).toBe(false)
    })

    it('aims taps and mouse events at CSS points when the device is shown scaled down', async () => {
      const { wc, calls } = touchPage()
      const cdp = new BrowserCDP(wc as any)
      await cdp.setEmulation({ device: { ...phone, scale: 0.5 } })
      wc.debugger.sendCommand.mockClear()
      await cdp.clickAtCoordinates(100, 60)
      const start = calls().find(c => c.method === 'Input.dispatchTouchEvent')!.params
      expect(start.touchPoints[0]).toMatchObject({ x: 50, y: 30 })

      wc.debugger.sendCommand.mockClear()
      await cdp.mouseClick(80, 40)
      const pressed = calls().find(c => c.method === 'Input.dispatchMouseEvent' && c.params.type === 'mousePressed')!.params
      expect(pressed).toMatchObject({ x: 40, y: 20 })

      // Back on the desktop the points are sent as they are
      await cdp.setEmulation(null)
      wc.debugger.sendCommand.mockClear()
      await cdp.mouseClick(80, 40)
      const plain = calls().find(c => c.method === 'Input.dispatchMouseEvent' && c.params.type === 'mousePressed')!.params
      expect(plain).toMatchObject({ x: 80, y: 40 })
    })

    it('turns touch-from-mouse off around mouse commands on a touch device and back on after', async () => {
      const { wc, calls } = touchPage()
      const cdp = new BrowserCDP(wc as any)
      await cdp.setEmulation({ device: phone })
      wc.debugger.sendCommand.mockClear()
      await cdp.mouseClick(30, 40)
      const methods = calls().map(c => c.method)
      const toggles = calls().filter(c => c.method === 'Emulation.setEmitTouchEventsForMouse').map(c => c.params.enabled)
      expect(toggles[0]).toBe(false)
      expect(toggles[toggles.length - 1]).toBe(true)
      const firstMouse = methods.indexOf('Input.dispatchMouseEvent')
      expect(firstMouse).toBeGreaterThan(methods.indexOf('Emulation.setEmitTouchEventsForMouse'))
      expect(methods.lastIndexOf('Emulation.setEmitTouchEventsForMouse')).toBeGreaterThan(methods.lastIndexOf('Input.dispatchMouseEvent'))
    })

    it('sends the overrides again after the debugger was detached', async () => {
      const wc = createMockWebContents(async () => ({}))
      ;(wc as any).isDestroyed = () => false
      const cdp = new BrowserCDP(wc as any)
      await cdp.setEmulation({ device: phone })
      wc._triggerDetach()
      wc.debugger.sendCommand.mockClear()
      await cdp.getViewportMetrics().catch(() => undefined)
      expect(wc.debugger.sendCommand.mock.calls.map((c: any[]) => c[0])).toContain('Emulation.setDeviceMetricsOverride')
    })
  })
})

describe('clickAtCoordinates check and retry', () => {
  function page(probe: (call: number) => string) {
    let reads = 0
    const wc = createMockWebContents(async (method, params) => {
      if (method === 'Runtime.evaluate') {
        if (String(params.expression).includes('craft:arm-point-probe')) return { result: { value: true } }
        if (String(params.expression).includes('craft:read-point-probe')) return { result: { value: probe(++reads) } }
      }
      return {}
    })
    const presses = () => wc.debugger.sendCommand.mock.calls.filter((c: any[]) => c[0] === 'Input.dispatchMouseEvent' && c[1].type === 'mousePressed').length
    return { wc, presses }
  }

  it('clicks once when the page got the click', async () => {
    const { wc, presses } = page(() => 'arrived')
    const beforeRetry = mock(async () => {})
    expect(await new BrowserCDP(wc as any).clickAtCoordinates(20, 30, { beforeRetry })).toEqual({ retried: false })
    expect(presses()).toBe(1)
    expect(beforeRetry).not.toHaveBeenCalled()
  })

  it('waits and clicks once more when the click never reached the page', async () => {
    const { wc, presses } = page(() => 'missed')
    const beforeRetry = mock(async () => {})
    expect(await new BrowserCDP(wc as any).clickAtCoordinates(20, 30, { beforeRetry })).toEqual({ retried: true })
    expect(presses()).toBe(2)
    expect(beforeRetry).toHaveBeenCalledTimes(1)
  })

  it('does not click again over a frame, or when the page went away', async () => {
    const frame = page(() => 'unknown')
    expect(await new BrowserCDP(frame.wc as any).clickAtCoordinates(20, 30)).toEqual({ retried: false })
    expect(frame.presses()).toBe(1)

    const gone = page(() => { throw new Error('Execution context was destroyed') })
    expect(await new BrowserCDP(gone.wc as any).clickAtCoordinates(20, 30)).toEqual({ retried: false })
    expect(gone.presses()).toBe(1)
  })
})

describe('response bodies and the mouse (BRW-14)', () => {
  const message = (wc: ReturnType<typeof createMockWebContents>, method: string, params: any) => {
    for (const cb of wc._debuggerListeners['message'] || []) cb({}, method, params)
  }

  it('never pauses requests in the debugger: routes are answered by the session', async () => {
    const wc = createMockWebContents(async () => ({}))
    const cdp = new BrowserCDP(wc as any)
    await cdp.mouseMove(1, 1)
    const methods = (wc.debugger.sendCommand as any).mock.calls.map((c: any[]) => c[0])
    expect(methods).toContain('Network.enable')
    expect(methods.some((method: string) => method.startsWith('Fetch.'))).toBe(false)
    cdp.detach()
  })

  it('reads a response body the debugger saw', async () => {
    const wc = createMockWebContents(async (method) => (method === 'Network.getResponseBody' ? { body: 'hello', base64Encoded: false } : {}))
    const cdp = new BrowserCDP(wc as any)
    // Attached for an agent command: the response log is on while it is
    await cdp.mouseMove(1, 1)
    message(wc, 'Network.requestWillBeSent', { requestId: 'n1', request: { url: 'http://h/a', method: 'POST' } })
    message(wc, 'Network.responseReceived', { requestId: 'n1', response: { url: 'http://h/a' } })
    expect(await cdp.responseBody('POST', 'http://h/a')).toEqual({ body: 'hello', base64Encoded: false })
    expect(await cdp.responseBody('GET', 'http://h/a')).toBeUndefined()
    cdp.detach()
  })

  it('moves, presses and releases the mouse where it is, and turns the wheel there', async () => {
    const wc = createMockWebContents(async () => ({}))
    const cdp = new BrowserCDP(wc as any)
    await cdp.mouseMove(40, 50)
    await cdp.mouseDown('left')
    await cdp.mouseUp('left')
    await cdp.mouseWheel(0, 120)
    const mouse = (wc.debugger.sendCommand as any).mock.calls.filter((c: any[]) => c[0] === 'Input.dispatchMouseEvent').map((c: any[]) => c[1])
    expect(mouse).toEqual([
      { type: 'mouseMoved', x: 40, y: 50, button: 'none', buttons: 0 },
      { type: 'mousePressed', x: 40, y: 50, button: 'left', buttons: 1, clickCount: 1 },
      { type: 'mouseReleased', x: 40, y: 50, button: 'left', buttons: 0, clickCount: 1 },
      { type: 'mouseWheel', x: 40, y: 50, deltaX: 0, deltaY: 120, button: 'none', buttons: 0 },
    ])
    cdp.detach()
  })
})
