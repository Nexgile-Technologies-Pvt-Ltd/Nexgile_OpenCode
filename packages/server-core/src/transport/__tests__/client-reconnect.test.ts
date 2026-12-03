/**
 * `WsRpcClient` after a close: a listener that reconnects at once (`reconnectNow` while it is told of the close, as the
 * web app's workspace page does on the gateway's 4103) gets one new socket, and the client's own backoff attempt does
 * not replace it later (which left the calls sent on it waiting until they timed out). Without such a listener the
 * backoff attempt still comes. Sockets are a stand-in for `WebSocket` that the test opens, acknowledges and closes.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { WsRpcClient } from '../client'

class FakeSocket {
  static made: FakeSocket[] = []
  readonly OPEN = 1
  readyState = 0
  sent: string[] = []
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onclose: ((event: { code?: number; reason?: string; wasClean?: boolean }) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  constructor(readonly url: string) {
    FakeSocket.made.push(this)
  }
  send(data: string): void {
    this.sent.push(data)
  }
  close(): void {
    this.readyState = 3
  }
  /** Opens and answers the client's handshake, as a server that accepts it. */
  accept(clientId: string): void {
    this.readyState = 1
    this.onopen?.()
    this.onmessage?.({ data: JSON.stringify({ id: 'ack', type: 'handshake_ack', clientId }) })
  }
  /** The server closes it with `code`. */
  closedBy(code: number, reason = ''): void {
    this.readyState = 3
    this.onclose?.({ code, reason, wasClean: true })
  }
}

const g = globalThis as unknown as { WebSocket: unknown }
const originalWebSocket = g.WebSocket
const clients: WsRpcClient[] = []

/** A client whose backoff waits at most 20 ms, so a stray attempt shows within the test. */
function client(): WsRpcClient {
  const c = new WsRpcClient('ws://127.0.0.1:1/rpc', { maxReconnectDelay: 20, connectTimeout: 60_000 })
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

describe('WsRpcClient after a close', () => {
  test('a listener that reconnects at once gets one socket, which the backoff does not replace', async () => {
    const c = client()
    c.connect()
    FakeSocket.made[0]!.accept('c1')
    expect(c.isConnected).toBe(true)
    c.onConnectionStateChanged(state => {
      if (state.status === 'disconnected' && state.lastClose?.code === 4103) c.reconnectNow()
    })

    FakeSocket.made[0]!.closedBy(4103, 'runner_closed')
    expect(FakeSocket.made).toHaveLength(2)
    FakeSocket.made[1]!.accept('c2')
    expect(c.isConnected).toBe(true)

    // Longer than the backoff: still the one socket, still connected
    await Bun.sleep(80)
    expect(FakeSocket.made).toHaveLength(2)
    expect(c.isConnected).toBe(true)
    expect(c.getConnectionState().status).toBe('connected')
  })

  test('with no such listener, the backoff attempt comes', async () => {
    const c = client()
    c.connect()
    FakeSocket.made[0]!.accept('c1')
    FakeSocket.made[0]!.closedBy(4103, 'runner_closed')
    expect(FakeSocket.made).toHaveLength(1)
    expect(c.getConnectionState().status).toBe('reconnecting')
    await Bun.sleep(80)
    expect(FakeSocket.made).toHaveLength(2)
  })
})
