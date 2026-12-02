/**
 * WEB-05 step 3: the cloud runner client (host/connectors/cloud-client.ts). No socket opens while the browser is
 * offline or while the page holds the client; the attempt that waited goes on the `online` event or the last
 * `release()`; a destroyed client never connects again. Sockets are counted with a stand-in for `WebSocket`.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { CloudRpcClient, type OnlineSource } from '../cloud-client'

class FakeSocket {
  static made: string[] = []
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((event: unknown) => void) | null = null
  onclose: ((event: unknown) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  constructor(readonly url: string) {
    FakeSocket.made.push(url)
  }
  send(): void {}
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
  const source: OnlineSource = {
    online: () => online,
    onOnline: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  return {
    source,
    listeners,
    goOffline: () => {
      online = false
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
    expect(net.listeners.size).toBe(1)
    c.destroy()
    expect(net.listeners.size).toBe(0)
    expect(c.waitingToConnect).toBe(false)
    net.goOnline()
    c.connect()
    c.hold()
    c.release()
    expect(FakeSocket.made).toEqual([])
  })
})
