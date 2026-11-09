/**
 * The desktop end of "Your Chrome" (issue #75, CW-53): pairing, who may connect, and how browser
 * commands reach the extension. A fake extension (a `ws` client) stands in for Chrome here; the
 * end-to-end test drives a real Chrome with the real extension.
 */

import { afterEach, describe, expect, it } from 'bun:test'
import WebSocket from 'ws'
import { ChromeExtensionServer, CHROME_EXTENSION_ORIGIN, CHROME_EXTENSION_PATH, formatConnectionCode, newPairingToken } from '../server'
import { ChromeBrowserController, normalizeNavigationUrl } from '../chrome-browser'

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
  it('accepts the extension with the right code and reports the connection', async () => {
    const { server, port, token } = await startServer()
    expect(server.status()).toMatchObject({ listening: true, connected: false, connectionCode: formatConnectionCode(port, token) })
    const ext = await fakeExtension(port, token)
    expect(await ext.welcomed).toBe(true)
    expect(server.status()).toMatchObject({ connected: true, userAgent: 'FakeChrome/1.0' })
  })

  it('refuses a wrong code', async () => {
    const { server, port } = await startServer()
    const ext = await fakeExtension(port, 'wrong-token-wrong-token')
    expect(await ext.closed).toBe(4401)
    expect(server.isConnected).toBe(false)
  })

  it('refuses web pages and other extensions (origin check)', async () => {
    const { server, port, token } = await startServer()
    const ext = await fakeExtension(port, token, {}, 'https://evil.example')
    expect(await ext.welcomed).toBe(false)
    expect(server.isConnected).toBe(false)
  })

  it('drops the paired Chrome when the code changes', async () => {
    const { server, port, token } = await startServer()
    const ext = await fakeExtension(port, token)
    await ext.welcomed
    await server.start(newPairingToken())
    expect(await ext.closed).toBe(4401)
    expect(server.isConnected).toBe(false)
  })
})

describe('requests', () => {
  it('sends requests and returns answers and errors', async () => {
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
  it('opens its own tab, navigates, reads the page and follows tab events', async () => {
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
})
