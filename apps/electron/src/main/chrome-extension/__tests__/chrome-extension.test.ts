/**
 * The desktop end of "Your Chrome" (issue #75, CW-53): pairing, who may connect, and how browser
 * commands reach the extension. A fake extension (a `ws` client) stands in for Chrome here; the
 * end-to-end test drives a real Chrome with the real extension.
 */

import { afterEach, describe, expect, it } from 'bun:test'
import WebSocket from 'ws'
import { ChromeExtensionServer, CHROME_EXTENSION_ORIGIN, CHROME_EXTENSION_PATH, formatConnectionCode, newPairingToken } from '../server'
import { ChromeBrowserController, normalizeNavigationUrl } from '../chrome-browser'
import { compileBrowserSitePolicy } from '@nexgile/shared/config/browser-site-policy'

/**
 * Bun before 1.4.4 never delivers what a node:http server writes to an upgraded socket, so `ws`
 * cannot answer a WebSocket handshake and no fake extension connects (docs/ci.md). The app runs
 * this server in Electron's Node, which does not have that bug.
 */
const BUN_DROPS_UPGRADE_WRITES = Bun.semver.order(Bun.version, '1.4.4') < 0
if (BUN_DROPS_UPGRADE_WRITES) {
  console.warn(`chrome-extension.test.ts: skipping the tests that connect a fake extension: Bun ${Bun.version} never sends what a node:http server writes to an upgraded socket (fixed in 1.4.4)`)
}
/** A test that connects a fake extension. */
const connected = it.skipIf(BUN_DROPS_UPGRADE_WRITES)

const servers: ChromeExtensionServer[] = []
const sockets: WebSocket[] = []

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.close()
  for (const server of servers.splice(0)) server.stop()
})

async function startServer(token = newPairingToken()) {
  const server = new ChromeExtensionServer({ preferredPort: 0 })
  servers.push(server)
  const port = await server.start(token)
  return { server, port, token }
}

type Handler = (params: any) => unknown

/** A stand-in for the extension: answers requests with `handlers`, records what it was asked. */
async function fakeExtension(port: number, token: string, handlers: Record<string, Handler> = {}, origin = CHROME_EXTENSION_ORIGIN) {
  const calls: Array<{ method: string; params: any }> = []
  const socket = new WebSocket(`ws://127.0.0.1:${port}${CHROME_EXTENSION_PATH}`, { origin })
  sockets.push(socket)
  const closed = new Promise<number>(resolve => socket.on('close', code => resolve(code)))
  const welcomed = new Promise<boolean>(resolve => {
    socket.on('message', async raw => {
      const message = JSON.parse(String(raw))
      if (message.type === 'welcome') { resolve(true); return }
      if (typeof message.id === 'number') {
        calls.push({ method: message.method, params: message.params })
        try {
          const handler = handlers[message.method]
          if (!handler) throw new Error(`no handler for ${message.method}`)
          socket.send(JSON.stringify({ id: message.id, result: await handler(message.params) }))
        } catch (error) {
          socket.send(JSON.stringify({ id: message.id, error: (error as Error).message }))
        }
      }
    })
    socket.on('close', () => resolve(false))
    socket.on('error', () => resolve(false))
    socket.on('unexpected-response', () => resolve(false))
  })
  socket.on('error', () => {})
  await new Promise<void>((resolve) => {
    socket.on('open', () => {
      socket.send(JSON.stringify({ type: 'hello', token, protocol: 1, userAgent: 'FakeChrome/1.0' }))
      resolve()
    })
    socket.on('unexpected-response', () => resolve())
    socket.on('error', () => resolve())
  })
  return { socket, calls, welcomed, closed, emit: (event: string, params: unknown) => socket.send(JSON.stringify({ event, params })) }
}

describe('pairing', () => {
  connected('accepts the extension with the right code and reports the connection', async () => {
    const { server, port, token } = await startServer()
    expect(server.status()).toMatchObject({ listening: true, connected: false, connectionCode: formatConnectionCode(port, token) })
    const ext = await fakeExtension(port, token)
    expect(await ext.welcomed).toBe(true)
    expect(server.status()).toMatchObject({ connected: true, userAgent: 'FakeChrome/1.0' })
  })

  connected('refuses a wrong code', async () => {
    const { server, port } = await startServer()
    const ext = await fakeExtension(port, 'wrong-token-wrong-token')
    expect(await ext.closed).toBe(4401)
    expect(server.isConnected).toBe(false)
  })

  // Skipped with the others: where no extension can connect it would pass without checking the origin
  connected('refuses web pages and other extensions (origin check)', async () => {
    const { server, port, token } = await startServer()
    const ext = await fakeExtension(port, token, {}, 'https://evil.example')
    expect(await ext.welcomed).toBe(false)
    expect(server.isConnected).toBe(false)
  })

  connected('drops the paired Chrome when the code changes', async () => {
    const { server, port, token } = await startServer()
    const ext = await fakeExtension(port, token)
    await ext.welcomed
    await server.start(newPairingToken())
    expect(await ext.closed).toBe(4401)
    expect(server.isConnected).toBe(false)
  })
})

describe('requests', () => {
  connected('sends requests and returns answers and errors', async () => {
    const { server, port, token } = await startServer()
    const ext = await fakeExtension(port, token, { ping: () => 'pong', boom: () => { throw new Error('nope') } })
    await ext.welcomed
    expect(await server.request<string>('ping')).toBe('pong')
    const failure = await server.request('boom').catch((error: Error) => error)
    expect(String(failure)).toContain('nope')
  })

  it('says how to connect when Chrome is not connected', async () => {
    const { server } = await startServer()
    await expect(server.request('ping')).rejects.toThrow('Your Chrome is not connected')
  })
})

describe('browser commands in Chrome', () => {
  connected('opens its own tab, navigates, reads the page and follows tab events', async () => {
    const { server, port, token } = await startServer()
    let url = 'about:blank'
    const ext = await fakeExtension(port, token, {
      'tabs.create': (p) => ({ tabId: 7, windowId: 1, url: p.url, title: '', status: 'complete' }),
      'tabs.get': () => ({ tabId: 7, url, title: 'Example', status: 'complete' }),
      'debugger.attach': () => true,
      'debugger.send': (p) => {
        if (p.method === 'Page.navigate') { url = p.params.url; return { frameId: 'f' } }
        if (p.method === 'Runtime.evaluate') {
          if (p.params.expression === 'document.readyState') return { result: { value: 'complete' } }
          if (p.params.expression === 'document.title') return { result: { value: 'Example' } }
          return { result: { value: null } }
        }
        return {}
      },
    })
    await ext.welcomed
    const controller = new ChromeBrowserController(server)
    const fns = controller.paneFnsFor('session-1')

    const opened = await fns.openPanel()
    expect(opened.instanceId).toBe('chrome-tab-7')
    const result = await fns.navigate('example.com')
    expect(result).toEqual({ url: 'https://example.com', title: 'Example' })
    expect(await fns.evaluate('document.title')).toBe('Example')
    // The tab was attached and the domains enabled before the first command
    const methods = ext.calls.filter(c => c.method === 'debugger.send').map(c => c.params.method)
    expect(methods.slice(0, 3)).toEqual(['Page.enable', 'Runtime.enable', 'Network.enable'])

    // Console and network logs come from the DevTools events Chrome forwards
    ext.emit('debugger.event', { tabId: 7, method: 'Runtime.consoleAPICalled', params: { type: 'error', args: [{ value: 'bad thing' }] } })
    ext.emit('debugger.event', { tabId: 7, method: 'Network.requestWillBeSent', params: { requestId: '1', request: { method: 'GET', url: 'https://example.com/api' }, type: 'XHR' } })
    ext.emit('debugger.event', { tabId: 7, method: 'Network.responseReceived', params: { requestId: '1', response: { status: 500 } } })
    await new Promise(r => setTimeout(r, 50))
    expect(await fns.getConsoleLogs({ level: 'error' })).toEqual([expect.objectContaining({ level: 'error', message: 'bad thing' })])
    expect(await fns.getNetworkLogs({ status: '5xx' })).toEqual([expect.objectContaining({ url: 'https://example.com/api', status: 500, ok: false })])

    // The same session keeps its tab; another session gets its own
    await fns.snapshot().catch(() => {})
    expect(ext.calls.filter(c => c.method === 'tabs.create')).toHaveLength(1)

    // Closing the tab in Chrome: the next command opens a new one
    ext.emit('tabs.removed', { tabId: 7 })
    await new Promise(r => setTimeout(r, 50))
    expect(controller.existingTab('session-1')).toBeUndefined()
  })

  it('normalizes addresses like the built-in browser', () => {
    expect(normalizeNavigationUrl('example.com/path')).toBe('https://example.com/path')
    expect(normalizeNavigationUrl('http://127.0.0.1:3000')).toBe('http://127.0.0.1:3000')
    expect(normalizeNavigationUrl('cheap flights')).toBe('https://duckduckgo.com/?q=cheap%20flights')
  })

  describe('site allow-list and block-list (issue #16) in the user\'s Chrome', () => {
    /** A fake Chrome tab whose Page.navigate may land somewhere else (a redirect). */
    async function setup(policy: { allowList?: string[]; blockList?: string[] }, redirects: Record<string, string> = {}) {
      const { server, port, token } = await startServer()
      const state = { url: 'about:blank' }
      const ext = await fakeExtension(port, token, {
        'tabs.create': (p) => ({ tabId: 9, windowId: 1, url: p.url, title: '', status: 'complete' }),
        'tabs.get': () => ({ tabId: 9, url: state.url, title: 'Page', status: 'complete' }),
        'debugger.attach': () => true,
        'debugger.send': (p) => {
          if (p.method === 'Page.navigate') { state.url = redirects[p.params.url] ?? p.params.url; return { frameId: 'f' } }
          if (p.method === 'Runtime.evaluate') {
            if (p.params.expression === 'document.readyState') return { result: { value: 'complete' } }
            if (p.params.expression === 'history.back()') { state.url = 'https://blocked.test/old'; return { result: { value: null } } }
            return { result: { value: null } }
          }
          return {}
        },
      })
      await ext.welcomed
      const compiled = compileBrowserSitePolicy({ allowList: policy.allowList ?? [], blockList: policy.blockList ?? [] })
      const controller = new ChromeBrowserController(server, () => null, () => compiled)
      const navigations = () => ext.calls.filter(c => c.method === 'debugger.send' && c.params.method === 'Page.navigate').map(c => c.params.params.url)
      return { ext, state, fns: controller.paneFnsFor('s'), navigations }
    }

    connected('refuses a blocked site before opening it, with the built-in browser\'s wording', async () => {
      const { ext, fns, navigations } = await setup({ blockList: ['blocked.test'] })
      await expect(fns.navigate('https://www.blocked.test/page')).rejects.toThrow('Navigation to https://www.blocked.test/page was refused: www.blocked.test is blocked by the browser\'s site block-list (entry "blocked.test")')
      expect(navigations()).toEqual([])
    })

    connected('refuses a site that is not on the allow-list, and opens one that is', async () => {
      const { fns, navigations } = await setup({ allowList: ['ok.test'] })
      await expect(fns.navigate('other.test')).rejects.toThrow('other.test is not on the browser\'s site allow-list')
      expect((await fns.navigate('docs.ok.test/a')).url).toBe('https://docs.ok.test/a')
      expect(navigations()).toEqual(['https://docs.ok.test/a'])
    })

    connected('the block-list wins over the allow-list', async () => {
      const { fns } = await setup({ allowList: ['ok.test'], blockList: ['bad.ok.test'] })
      await expect(fns.navigate('https://bad.ok.test')).rejects.toThrow('blocked')
    })

    connected('leaves a page a redirect landed on when it is refused', async () => {
      const { fns, state, navigations } = await setup({ blockList: ['blocked.test'] }, { 'https://ok.test/go': 'https://blocked.test/landing' })
      await expect(fns.navigate('https://ok.test/go')).rejects.toThrow('Navigation to https://blocked.test/landing was refused')
      expect(navigations()).toEqual(['https://ok.test/go', 'about:blank'])
      expect(state.url).toBe('about:blank')
    })

    connected('checks history navigation too', async () => {
      const { fns, navigations } = await setup({ blockList: ['blocked.test'] })
      await fns.navigate('https://ok.test')
      const error = await fns.goBack().then(() => null, (e: Error) => e)
      expect(String(error)).toContain('Navigation to https://blocked.test/old was refused')
      expect(navigations().at(-1)).toBe('about:blank')
    })

    connected('leaves a refused page the tab reached on its own (a form, a script)', async () => {
      const { ext, fns, navigations } = await setup({ blockList: ['blocked.test'] })
      await fns.navigate('https://ok.test')
      ext.emit('tabs.updated', { tabId: 9, url: 'https://blocked.test/form-target', status: 'loading' })
      await new Promise(r => setTimeout(r, 100))
      expect(navigations().at(-1)).toBe('about:blank')
    })

    connected('does not check the app\'s own and non-web pages, nor anything without a policy', async () => {
      const blocked = await setup({ allowList: ['ok.test'] })
      expect((await blocked.fns.navigate('about:blank')).url).toBe('about:blank')
      const open = await setup({})
      expect((await open.fns.navigate('https://anything.test')).url).toBe('https://anything.test')
    })
  })
})
