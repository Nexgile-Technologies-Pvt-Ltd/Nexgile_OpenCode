/**
 * `WsRpcClient`'s `urlForAttempt` (OPS-04): every connect and reconnect opens the address the function gives for the
 * client's address, asked again each attempt (the web app's fresh `traceparent` per connection); without it the
 * address is used unchanged. Sockets are a stand-in for `WebSocket`.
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
  accept(clientId: string): void {
    this.readyState = 1
    this.onopen?.()
    this.onmessage?.({ data: JSON.stringify({ id: 'ack', type: 'handshake_ack', clientId }) })
  }
  closedBy(code: number, reason = ''): void {
    this.readyState = 3
    this.onclose?.({ code, reason, wasClean: true })
  }
}

const g = globalThis as unknown as { WebSocket: unknown }
const originalWebSocket = g.WebSocket
const clients: WsRpcClient[] = []
const URL_ = 'wss://cloud.example.test/api/v1/orgs/o/workspaces/w/rpc'

beforeEach(() => {
  FakeSocket.made = []
  g.WebSocket = FakeSocket
})

afterEach(() => {
  for (const c of clients.splice(0)) c.destroy()
  g.WebSocket = originalWebSocket
})

describe('WsRpcClient with urlForAttempt', () => {
  test('each attempt opens the address the function gives, asked again on every reconnect', async () => {
    const asked: string[] = []
    const c = new WsRpcClient(URL_, {
      maxReconnectDelay: 20,
      connectTimeout: 60_000,
      urlForAttempt: (url) => {
        asked.push(url)
        return `${url}?traceparent=attempt-${asked.length}`
      },
    })
    clients.push(c)
    c.connect()
    expect(FakeSocket.made.map((s) => s.url)).toEqual([`${URL_}?traceparent=attempt-1`])
    FakeSocket.made[0]!.accept('c1')
    expect(c.isConnected).toBe(true)

    FakeSocket.made[0]!.closedBy(4103, 'runner_disconnected')
    await Bun.sleep(60)
    expect(FakeSocket.made.map((s) => s.url)).toEqual([`${URL_}?traceparent=attempt-1`, `${URL_}?traceparent=attempt-2`])
    // always from the client's own address, never the previous attempt's
    expect(asked).toEqual([URL_, URL_])
  })

  test('without it the address is used unchanged', () => {
    const c = new WsRpcClient(URL_, { connectTimeout: 60_000 })
    clients.push(c)
    c.connect()
    expect(FakeSocket.made.map((s) => s.url)).toEqual([URL_])
  })
})
