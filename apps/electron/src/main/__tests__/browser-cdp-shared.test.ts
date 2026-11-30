/**
 * The desktop's BrowserCDP is the shared core on Electron's `webContents.debugger` (RUN-06 step 1):
 * the same recorded `Accessibility.getFullAXTree` answer gives the same snapshot (roles, names,
 * `@eN` order) through the Electron adapter as through a plain CdpTarget, which is what the cloud
 * runner's headless Chromium uses. The adapter maps the debugger's calls one to one.
 */

import { afterAll, describe, expect, it, mock } from 'bun:test'
import recorded from '../../../../../packages/server-core/src/browser/__tests__/fixtures/fixture-page.axtree.json'

const logged: string[] = []
// Over the real logger, so its other exports stay for the files that import it later in the run (DSK-13)
const actualLogger = { ...(await import('../logger')) }
mock.module('../logger', () => {
  const log = (level: string) => (message: string) => { logged.push(`${level} ${message}`) }
  const stubLog = { info: log('info'), error: log('error'), warn: log('warn'), debug: log('debug') }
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

const desktop = await import('../browser-cdp')
const core = await import('@nexgile/server-core/browser')

function mockWebContents(answer: (method: string, params?: unknown) => unknown) {
  const listeners: Record<string, Function[]> = {}
  const calls: Array<{ method: string; params?: unknown }> = []
  const wc = {
    debugger: {
      attach: mock((_version: string) => {}),
      detach: mock(() => {}),
      sendCommand: mock(async (method: string, params?: unknown) => {
        calls.push({ method, params })
        return answer(method, params)
      }),
      on: mock((event: string, cb: Function) => {
        ;(listeners[event] ??= []).push(cb)
      }),
      removeListener: mock((event: string, cb: Function) => {
        listeners[event] = (listeners[event] ?? []).filter(listener => listener !== cb)
      }),
    },
    getURL: () => 'http://127.0.0.1:4000/',
    getTitle: () => 'Fixture shop',
    isDestroyed: () => false,
    sendInputEvent: mock((_event: unknown) => {}),
  }
  return { wc, calls, listeners }
}

const answerTree = (method: string) => (method === 'Accessibility.getFullAXTree' ? recorded.tree : {})

describe('BrowserCDP shared by the desktop and the runner', () => {
  it('gives the same snapshot of the recorded tree through Electron and through a plain CdpTarget', async () => {
    const { wc } = mockWebContents(answerTree)
    const onDesktop = new desktop.BrowserCDP(wc as never)
    const target: import('@nexgile/server-core/browser').CdpTarget = {
      attach() {},
      detach() {},
      send: async (method) => answerTree(method),
      onEvent: () => () => {},
      onDetach: () => () => {},
      isDestroyed: () => false,
      url: () => 'http://127.0.0.1:4000/',
      title: () => 'Fixture shop',
    }
    const inRunner = new core.BrowserCDP(target)
    const a = await onDesktop.getAccessibilitySnapshot()
    const b = await inRunner.getAccessibilitySnapshot()
    expect(a).toEqual(b)
    expect(a.nodes.length).toBe(15)
    expect(a.nodes.map(node => `${node.ref} ${node.role} ${node.name}`).slice(0, 4)).toEqual(['@e1 heading Fixture shop', '@e2 navigation Main', '@e3 list Colours', '@e4 link Second page'])
    onDesktop.detach()
    inRunner.detach()
  })

  it('is the core class, and the old path exports what it did', () => {
    const { wc } = mockWebContents(answerTree)
    const cdp = new desktop.BrowserCDP(wc as never)
    expect(cdp).toBeInstanceOf(core.BrowserCDP)
    expect(desktop.resolveCdpKey).toBe(core.resolveCdpKey)
    expect(desktop.resolveCdpKey('enter')).toMatchObject({ key: 'Enter' })
  })

  it('maps attach, commands, events, detach and native input onto the debugger', async () => {
    const { wc, calls, listeners } = mockWebContents(answerTree)
    const target = desktop.electronCdpTarget(wc as never)
    await target.attach()
    expect(wc.debugger.attach).toHaveBeenCalledWith('1.3')
    await target.send('Page.getLayoutMetrics', { a: 1 })
    expect(calls).toEqual([{ method: 'Page.getLayoutMetrics', params: { a: 1 } }])

    const events: Array<[string, unknown]> = []
    const off = target.onEvent((method, params) => events.push([method, params]))
    for (const cb of listeners.message ?? []) cb({ sender: 'wc' }, 'Page.loadEventFired', { timestamp: 1 })
    expect(events).toEqual([['Page.loadEventFired', { timestamp: 1 }]])
    off()
    expect(listeners.message ?? []).toHaveLength(0)

    let dropped = 0
    const offDetach = target.onDetach(() => { dropped++ })
    for (const cb of listeners.detach ?? []) cb()
    expect(dropped).toBe(1)
    offDetach()
    expect(listeners.detach ?? []).toHaveLength(0)

    target.sendInputEvent?.({ type: 'mouseDown', x: 1, y: 2 })
    expect(wc.sendInputEvent).toHaveBeenCalledWith({ type: 'mouseDown', x: 1, y: 2 })
    target.detach()
    expect(wc.debugger.detach).toHaveBeenCalledTimes(1)
    expect(target.url()).toBe('http://127.0.0.1:4000/')
    expect(target.title()).toBe('Fixture shop')
    expect(target.isDestroyed()).toBe(false)
  })

  it('logs to the main log', async () => {
    logged.length = 0
    const { wc } = mockWebContents(method => (method === 'Accessibility.getFullAXTree' ? { nodes: [{ role: { value: 'generic' } }] } : {}))
    const cdp = new desktop.BrowserCDP(wc as never)
    await cdp.getAccessibilitySnapshot()
    expect(logged.some(line => line.startsWith('warn [browser-cdp] snapshot produced zero nodes'))).toBe(true)
    cdp.detach()
  })
})
