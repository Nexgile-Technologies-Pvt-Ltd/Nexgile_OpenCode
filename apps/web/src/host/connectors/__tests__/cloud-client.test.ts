/**
 * WEB-05 step 3: the cloud runner client (host/connectors/cloud-client.ts). No socket opens while the browser is
 * offline or while the page holds the client; the attempt that waited goes on the `online` event or the last
 * `release()`; a browser that goes offline ends an open connection at once; a destroyed client never connects again. Sockets are counted with a stand-in for `WebSocket`.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { CloudRpcClient, type OnlineSource } from '../cloud-client'

class FakeSocket {
  static made: string[] = []
  static last: FakeSocket
  readonly OPEN = 1
  readyState = 0
  sent: string[] = []
  onopen: (() => void) | null = null
  onmessage: ((event: unknown) => void) | null = null
  onclose: ((event: unknown) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  constructor(readonly url: string) {
    FakeSocket.made.push(url)
    FakeSocket.last = this
  }
  send(data: string): void {
    this.sent.push(data)
  }
  /** Opens and answers the client's handshake, as a runner that accepts it. */
  accept(clientId: string): void {
    this.readyState = 1
    this.onopen?.()
    this.onmessage?.({ data: JSON.stringify({ id: 'ack', type: 'handshake_ack', clientId }) })
  }
  close(): void {
    this.readyState = 3
  }
}

const g = globalThis as unknown as { WebSocket: unknown }
const originalWebSocket = g.WebSocket
const URL_ = 'ws://app.example.test/api/v1/orgs/o/workspaces/w/rpc'

function onlineSource(initial = true) {
  let online = initial
  const listeners = new Set<() => void>()
  const offline = new Set<() => void>()
  const source: OnlineSource = {
    online: () => online,
    onOnline: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    onOffline: (listener) => {
      offline.add(listener)
      return () => offline.delete(listener)
    },
  }
  return {
    source,
    listeners,
    offline,
    goOffline: () => {
      online = false
      for (const listener of [...offline]) listener()
    },
    goOnline: () => {
      online = true
      for (const listener of [...listeners]) listener()
    },
  }
}

const clients: CloudRpcClient[] = []
function client(source: OnlineSource): CloudRpcClient {
  const c = new CloudRpcClient(URL_, { connectTimeout: 60_000 }, source)
  clients.push(c)
  return c
}

beforeEach(() => {
  FakeSocket.made = []
  g.WebSocket = FakeSocket
})

afterEach(() => {
  for (const c of clients.splice(0)) c.destroy()
  g.WebSocket = originalWebSocket
})

describe('CloudRpcClient', () => {
  test('returning to Cowork resumes once even before the old socket acknowledges close', () => {
    const c = client(onlineSource().source)
    c.connect()
    const previous = FakeSocket.last
    previous.accept('first')
    c.hold()
    c.pauseSocket()
    expect(previous.readyState).toBe(3)
    expect(c.isConnected).toBe(false)
    expect(c.getConnectionState().lastClose?.reason).toBe('resting')
    expect(c.waitingToConnect).toBe(true)
    expect(FakeSocket.made).toHaveLength(1)
    c.release()
    expect(FakeSocket.made).toHaveLength(2)
    FakeSocket.last.accept('second')
    expect(JSON.parse(FakeSocket.last.sent[0]!).reconnectClientId).toBe('first')
    previous.onclose?.({ code: 1000, reason: '', wasClean: true })
    expect(c.isConnected).toBe(true)
    expect(FakeSocket.made).toHaveLength(2)
  })

  test('online and not held: connect opens a socket to the gateway URL', () => {
    const c = client(onlineSource().source)
    c.connect()
    expect(FakeSocket.made).toEqual([URL_])
    expect(c.waitingToConnect).toBe(false)
  })

  test('offline: no socket; the online event connects at once', () => {
    const net = onlineSource(false)
    const c = client(net.source)
    c.connect()
    c.connect()
    expect(FakeSocket.made).toEqual([])
    expect(c.waitingToConnect).toBe(true)
    net.goOnline()
    expect(FakeSocket.made).toHaveLength(1)
    expect(c.waitingToConnect).toBe(false)
  })

  test('going offline ends the open connection at once, and the return of the network resumes it', async () => {
    // Seen with a cloud workspace (#1116): a minute without network showed no banner, and what was sent met no answer
    const net = onlineSource()
    const c = client(net.source)
    const states: string[] = []
    c.connect()
    const first = FakeSocket.last
    first.accept('c1')
    expect(c.isConnected).toBe(true)
    c.onConnectionStateChanged(state => states.push(`${state.status} ${state.lastClose?.reason ?? ''}`.trim()))
    const call = c.invoke('sessions:get').then(() => 'answered', (error: Error) => error.message)
    await Bun.sleep(0)
    expect(first.sent.at(-1)).toContain('sessions:get')

    net.goOffline()
    expect(await call).toBe('Connection lost')
    expect(c.isConnected).toBe(false)
    expect(first.readyState).toBe(3)
    expect(states.slice(-2)).toEqual(['disconnected offline', 'reconnecting offline'])
    expect(c.getConnectionState().lastClose).toMatchObject({ code: 1006, reason: 'offline' })
    expect(FakeSocket.made).toHaveLength(1)

    net.goOnline()
    expect(FakeSocket.made).toHaveLength(2)
    // The first socket's own close arrives once the network is back: it is nobody's any more
    first.onclose?.({ code: 1006, reason: '', wasClean: false })
    FakeSocket.last.accept('c1')
    expect(c.isConnected).toBe(true)
    expect(JSON.parse(FakeSocket.last.sent[0]!)).toMatchObject({ type: 'handshake', reconnectClientId: 'c1' })
    expect(FakeSocket.made).toHaveLength(2)
  })

  test('going offline before the first connection: nothing to end', () => {
    const net = onlineSource()
    const c = client(net.source)
    net.goOffline()
    c.connect()
    expect(FakeSocket.made).toEqual([])
    net.goOnline()
    const attempt = FakeSocket.last
    net.goOffline()
    // An attempt in progress is left to its own timeout
    expect(attempt.readyState).toBe(0)
  })

  test('held: no socket until the last release; holds nest', () => {
    const c = client(onlineSource().source)
    c.hold()
    c.hold()
    expect(c.held).toBe(true)
    c.connect()
    expect(FakeSocket.made).toEqual([])
    c.release()
    expect(FakeSocket.made).toEqual([])
    expect(c.waitingToConnect).toBe(true)
    c.release()
    expect(c.held).toBe(false)
    expect(FakeSocket.made).toHaveLength(1)
  })

  test('a release with nothing waiting opens nothing, and one too many is ignored', () => {
    const c = client(onlineSource().source)
    c.hold()
    c.release()
    c.release()
    expect(FakeSocket.made).toEqual([])
    expect(c.held).toBe(false)
    c.hold()
    expect(c.held).toBe(true)
  })

  test('the online event while held waits for the release', () => {
    const net = onlineSource(false)
    const c = client(net.source)
    c.connect()
    c.hold()
    net.goOnline()
    expect(FakeSocket.made).toEqual([])
    c.release()
    expect(FakeSocket.made).toHaveLength(1)
  })

  test('held and offline: the release waits for the online event', () => {
    const net = onlineSource(false)
    const c = client(net.source)
    c.hold()
    c.connect()
    c.release()
    expect(FakeSocket.made).toEqual([])
    expect(c.waitingToConnect).toBe(true)
    net.goOnline()
    expect(FakeSocket.made).toHaveLength(1)
  })

  test('destroyed: never connects again, and stops listening for the online event', () => {
    const net = onlineSource(false)
    const c = client(net.source)
    c.connect()
    expect([net.listeners.size, net.offline.size]).toEqual([1, 1])
    c.destroy()
    expect([net.listeners.size, net.offline.size]).toEqual([0, 0])
    expect(c.waitingToConnect).toBe(false)
    net.goOnline()
    c.connect()
    c.hold()
    c.release()
    expect(FakeSocket.made).toEqual([])
  })
})
