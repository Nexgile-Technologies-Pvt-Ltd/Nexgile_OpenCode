/**
 * `WsRpcClient`'s `tokenProvider` (HND-05): the handshake carries the token the provider gives for that attempt, asked
 * again on every reconnect, and no socket opens before the answer. A provider that fails fails the attempt with an
 * `auth` error (`TOKEN_UNAVAILABLE`, the provider's message, never a token) and the backoff asks again; an answer that
 * arrives after a newer attempt started, or after `destroy()`, opens nothing. Sockets are a stand-in for `WebSocket`.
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
  accept(clientId: string, member?: { id: string; role: string }): void {
    this.readyState = 1
    this.onopen?.()
    this.onmessage?.({ data: JSON.stringify({ id: 'ack', type: 'handshake_ack', clientId, member }) })
  }
  closedBy(code: number, reason = ''): void {
    this.readyState = 3
    this.onclose?.({ code, reason, wasClean: true })
  }
  handshake(): Record<string, unknown> {
    return JSON.parse(this.sent[0]!)
  }
}

const g = globalThis as unknown as { WebSocket: unknown }
const originalWebSocket = g.WebSocket
const clients: WsRpcClient[] = []

function client(tokenProvider: () => Promise<string>): WsRpcClient {
  const c = new WsRpcClient('ws://127.0.0.1:1/rpc', { tokenProvider, maxReconnectDelay: 20, connectTimeout: 60_000 })
  clients.push(c)
  return c
}

/** Lets the provider's promise settle. */
const settle = () => Bun.sleep(0)

beforeEach(() => {
  FakeSocket.made = []
  g.WebSocket = FakeSocket
})

afterEach(() => {
  for (const c of clients.splice(0)) c.destroy()
  g.WebSocket = originalWebSocket
})

describe('WsRpcClient with a tokenProvider', () => {
  test('the state names the person the server named, and follows a role that changed at a reconnect', async () => {
    const c = client(async () => 'tok')
    c.connect()
    await settle()
    expect(c.getConnectionState().member).toBeUndefined()
    FakeSocket.made[0]!.accept('c1', { id: 'mira', role: 'editor' })
    expect(c.getConnectionState().member).toEqual({ id: 'mira', role: 'editor' })

    FakeSocket.made[0]!.closedBy(4103, 'runner_disconnected')
    expect(c.getConnectionState().member).toEqual({ id: 'mira', role: 'editor' })
    await Bun.sleep(60)
    FakeSocket.made[1]!.accept('c1', { id: 'mira', role: 'viewer' })
    expect(c.getConnectionState().member).toEqual({ id: 'mira', role: 'viewer' })
  })

  test('each attempt asks for a token before its socket opens, and its handshake carries that token', async () => {
    let n = 0
    const c = client(async () => `tok-${++n}`)
    c.connect()
    expect(FakeSocket.made).toHaveLength(0)
    expect(c.getConnectionState().status).toBe('connecting')
    await settle()
    expect(FakeSocket.made).toHaveLength(1)
    FakeSocket.made[0]!.accept('c1')
    expect(FakeSocket.made[0]!.handshake().token).toBe('tok-1')
    expect(c.isConnected).toBe(true)

    FakeSocket.made[0]!.closedBy(4103, 'runner_disconnected')
    await Bun.sleep(60)
    expect(FakeSocket.made).toHaveLength(2)
    FakeSocket.made[1]!.accept('c2')
    expect(FakeSocket.made[1]!.handshake()).toMatchObject({ token: 'tok-2', reconnectClientId: 'c1' })
    expect(n).toBe(2)
  })

  test('a provider that nobody answers is no missing sign-in: the attempt found no connection, and a call waits for the next one', async () => {
    let isAway = true
    const c = new WsRpcClient('ws://127.0.0.1:1/rpc', { tokenProvider: async () => {
      if (isAway) throw Object.assign(new Error('Could not reach Nexgile Cloud at https://cloud.test.'), { data: { isAway: true } })
      return 'tok-ok'
    }, maxReconnectDelay: 20, connectTimeout: 60_000, waitForConnection: 5_000 })
    clients.push(c)
    c.connect()
    await settle()
    expect(c.getConnectionState()).toMatchObject({ status: 'reconnecting', lastError: { kind: 'network', code: 'WS_ERROR' } })
    const answer = c.invoke('system:homeDir')
    await settle()
    isAway = false
    while (FakeSocket.made.length === 0) await Bun.sleep(5)
    FakeSocket.made[0]!.accept('c1')
    while (FakeSocket.made[0]!.sent.length < 2) await Bun.sleep(5)
    const asked = JSON.parse(FakeSocket.made[0]!.sent[1]!) as { id: string; channel: string }
    FakeSocket.made[0]!.onmessage!({ data: JSON.stringify({ id: asked.id, type: 'response', channel: asked.channel, result: '/home/mira' }) })
    expect(await answer).toBe('/home/mira')
  })

  test('a provider that fails fails the attempt with TOKEN_UNAVAILABLE and the backoff asks again', async () => {
    let fail = true
    let asked = 0
    const c = client(async () => {
      asked += 1
      if (fail) throw new Error('Sign in to Nexgile Cloud again to open cloud workspaces.')
      return 'tok-ok'
    })
    const states: string[] = []
    c.onConnectionStateChanged(s => states.push(`${s.status}${s.lastError ? `:${s.lastError.kind}:${s.lastError.code}` : ''}`))
    c.connect()
    await settle()
    expect(FakeSocket.made).toHaveLength(0)
    expect(c.getConnectionState()).toMatchObject({ status: 'reconnecting', lastError: { kind: 'auth', code: 'TOKEN_UNAVAILABLE', message: 'Sign in to Nexgile Cloud again to open cloud workspaces.' } })
    expect(states).toContain('failed:auth:TOKEN_UNAVAILABLE')

    fail = false
    await Bun.sleep(60)
    expect(asked).toBeGreaterThanOrEqual(2)
    expect(FakeSocket.made).toHaveLength(1)
    FakeSocket.made[0]!.accept('c1')
    expect(FakeSocket.made[0]!.handshake().token).toBe('tok-ok')
    expect(c.isConnected).toBe(true)
  })

  test('an answer that comes after a newer attempt or after destroy() opens nothing', async () => {
    const answers: Array<(token: string) => void> = []
    const c = client(() => new Promise<string>(resolve => answers.push(resolve)))
    c.connect()
    c.reconnectNow()
    expect(answers).toHaveLength(2)
    answers[0]!('old')
    await settle()
    expect(FakeSocket.made).toHaveLength(0)
    answers[1]!('new')
    await settle()
    expect(FakeSocket.made).toHaveLength(1)
    FakeSocket.made[0]!.accept('c1')
    expect(FakeSocket.made[0]!.handshake().token).toBe('new')

    const d = client(() => new Promise<string>(resolve => answers.push(resolve)))
    d.connect()
    d.destroy()
    answers[2]!('late')
    await settle()
    expect(FakeSocket.made).toHaveLength(1)
  })
})
