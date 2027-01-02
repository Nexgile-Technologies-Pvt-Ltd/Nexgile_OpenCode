/**
 * `WsRpcClient` after a close: a listener that reconnects at once (`reconnectNow` while it is told of the close, as the
 * web app's workspace page does on the gateway's 4103) gets one new socket, and the client's own backoff attempt does
 * not replace it later (which left the calls sent on it waiting until they timed out). Without such a listener the
 * backoff attempt still comes. Sockets are a stand-in for `WebSocket` that the test opens, acknowledges and closes.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { localTimeZone } from '@nexgile/shared/utils/time-zone'
import { RequestPacer, WsRpcClient } from '../client'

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
  accept(clientId: string, limits: { maxMessageBytes?: number; maxBytesPerSecond?: number } = {}): void {
    this.readyState = 1
    this.onopen?.()
    this.onmessage?.({ data: JSON.stringify({ id: 'ack', type: 'handshake_ack', clientId, ...limits }) })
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

test('WsRpcClient says in which time zone it runs', () => {
  const c = client()
  c.connect()
  FakeSocket.made[0]!.accept('c1')
  expect(JSON.parse(FakeSocket.made[0]!.sent[0]!)).toMatchObject({ type: 'handshake', timeZone: localTimeZone() })
})

describe('WsRpcClient answering the server', () => {
  /** What the server asks the page, over `socket`, and the answers the page sent on it. */
  const ask = (socket: FakeSocket, id: string) => socket.onmessage?.({ data: JSON.stringify({ id, type: 'request', channel: 'client:test', args: [] }) })
  const answers = (socket: FakeSocket) => socket.sent.map(sent => JSON.parse(sent) as { type: string; id: string }).filter(sent => sent.type === 'response').map(sent => sent.id)

  /** A client whose `client:test` waits until the test settles it, as a dialog waits for the person. */
  function waiting() {
    const c = client()
    let settle: { resolve: (value: unknown) => void; reject: (error: Error) => void } | undefined
    c.handleCapability('client:test', () => new Promise((resolve, reject) => { settle = { resolve, reject } }))
    c.connect()
    FakeSocket.made[0]!.accept('c1')
    return { c, settle: () => settle! }
  }

  test('an answer goes to the connection that asked', async () => {
    const { settle } = waiting()
    ask(FakeSocket.made[0]!, 'r1')
    settle().resolve('yes')
    await Bun.sleep(0)
    expect(answers(FakeSocket.made[0]!)).toEqual(['r1'])
  })

  test('an answer or a failure that comes after a reconnect is not sent on the new connection', async () => {
    for (const outcome of ['resolve', 'reject'] as const) {
      FakeSocket.made = []
      const { c, settle } = waiting()
      ask(FakeSocket.made[0]!, 'r1')
      FakeSocket.made[0]!.closedBy(4103, 'runner_closed')
      c.reconnectNow()
      const again = FakeSocket.made.at(-1)!
      again.accept('c2')
      expect(c.isConnected).toBe(true)

      if (outcome === 'resolve') settle().resolve('yes')
      else settle().reject(new Error('gone'))
      await Bun.sleep(0)
      expect(answers(again)).toEqual([])

      // What the new connection asks is answered there
      ask(again, 'r2')
      settle().resolve('yes')
      await Bun.sleep(0)
      expect(answers(again)).toEqual(['r2'])
    }
  })
})

describe('requestPace', () => {
  test('a burst goes at once, the calls beyond it one by one, and a pause fills the burst again', () => {
    let now = 0
    const pacer = new RequestPacer({ perSecond: 40, burst: 3 }, () => now)
    expect([1, 2, 3, 4, 5, 6].map(() => pacer.turn())).toEqual([0, 0, 0, 25, 50, 75])
    now = 10
    expect(pacer.turn()).toBe(90)
    now = 60_000
    expect([1, 2, 3, 4].map(() => pacer.turn())).toEqual([0, 0, 0, 25])
  })

  test('the calls beyond the burst are sent later, in the order they were made', async () => {
    const c = new WsRpcClient('ws://127.0.0.1:1/rpc', { requestPace: { perSecond: 100, burst: 2 } })
    clients.push(c)
    c.connect()
    const socket = FakeSocket.made[0]!
    socket.accept('c1')
    const sent = () => socket.sent.map(text => JSON.parse(text) as { type: string; channel?: string }).filter(m => m.type === 'request').map(m => m.channel)
    for (const channel of ['a', 'b', 'c', 'd']) void c.invoke(channel).catch(() => {})
    await Bun.sleep(1)
    expect(sent()).toEqual(['a', 'b'])
    await Bun.sleep(60)
    expect(sent()).toEqual(['a', 'b', 'c', 'd'])
  })
})

describe('WsRpcClient at a server that closes a connection which sends too much at once (#2305)', () => {
  const sentBy = (socket: FakeSocket) => socket.sent.map(text => JSON.parse(text) as { type: string; channel?: string }).filter(m => m.type === 'request').map(m => m.channel)

  test('large messages wait their turn, and what is asked after them comes after them', async () => {
    const c = client()
    c.connect()
    const socket = FakeSocket.made[0]!
    // 90 % of it is used: 9,000 bytes at once, then 90 in each hundredth of a second
    socket.accept('c1', { maxMessageBytes: 10_000, maxBytesPerSecond: 9_000 })
    void c.invoke('first', 'x'.repeat(8_000)).catch(() => {})
    void c.invoke('second', 'x'.repeat(1_500)).catch(() => {})
    void c.invoke('small').catch(() => {})
    await Bun.sleep(1)
    expect(sentBy(socket)).toEqual(['first'])
    await Bun.sleep(150)
    expect(sentBy(socket)).toEqual(['first', 'second', 'small'])
  })

  test('a server that says nothing of it gets everything at once', async () => {
    const c = client()
    c.connect()
    const socket = FakeSocket.made[0]!
    socket.accept('c1', { maxMessageBytes: 1_000_000 })
    for (const channel of ['a', 'b', 'c']) void c.invoke(channel, 'x'.repeat(900_000)).catch(() => {})
    await Bun.sleep(1)
    expect(sentBy(socket)).toEqual(['a', 'b', 'c'])
  })

  test('the next connection counts anew, and a call that waited when the line broke says so', async () => {
    const c = client()
    c.connect()
    FakeSocket.made[0]!.accept('c1', { maxMessageBytes: 10_000, maxBytesPerSecond: 1_000 })
    void c.invoke('first', 'x'.repeat(8_000)).catch(() => {})
    const waits = c.invoke('second', 'x'.repeat(1_200)).then(() => 'sent', (error: Error) => error.message)
    FakeSocket.made[0]!.closedBy(1006)
    await Bun.sleep(60)
    const next = FakeSocket.made.at(-1)!
    next.accept('c2', { maxMessageBytes: 10_000, maxBytesPerSecond: 1_000 })
    void c.invoke('third', 'x'.repeat(8_000)).catch(() => {})
    await Bun.sleep(1)
    expect(sentBy(next)).toContain('third')
    c.destroy()
    expect(await waits).toMatch(/connect|destroyed/i)
  })

  test('a call is given the time that its bytes need, and no small one more than it had', async () => {
    const c = new WsRpcClient('ws://127.0.0.1:1/rpc', { requestTimeout: 30 })
    clients.push(c)
    c.connect()
    FakeSocket.made[0]!.accept('c1', { maxMessageBytes: 16 * 1024 * 1024 })
    const said = (call: Promise<unknown>) => call.then(() => 'answered', (error: Error) => error.message)
    const large = said(c.invoke('large', 'x'.repeat(200_000)))
    expect(await said(c.invoke('small'))).toContain('small (30ms)')
    expect(await Promise.race([large, Bun.sleep(100).then(() => 'still waits')])).toBe('still waits')
  })
})

describe('WsRpcClient whose calls wait for the connection (the desktop app and its own server)', () => {
  const waiting = (waitForConnection: number): WsRpcClient => {
    const c = new WsRpcClient('ws://127.0.0.1:1/rpc', { maxReconnectDelay: 20, connectTimeout: 60_000, waitForConnection })
    clients.push(c)
    return c
  }
  const until = async (holds: () => boolean): Promise<void> => {
    for (let i = 0; i < 200 && !holds(); i++) await Bun.sleep(5)
    expect(holds()).toBe(true)
  }
  /** The attempt fails as a browser reports it: an error without a word, then the close. */
  const fails = (socket: FakeSocket): void => {
    socket.onerror?.({})
    socket.closedBy(1006)
  }
  const asked = (socket: FakeSocket): Array<{ id: string; type: string; channel?: string }> =>
    socket.sent.map(text => JSON.parse(text)).filter(envelope => envelope.type === 'request')

  test('a call between a failed first attempt and the next one is sent once, when the connection stands', async () => {
    const c = waiting(5_000)
    c.connect()
    fails(FakeSocket.made[0]!)
    const answer = c.invoke('settings:save', { key: 1 })
    await until(() => FakeSocket.made.length === 2)
    // The second fails too, and the call waits on
    fails(FakeSocket.made[1]!)
    await until(() => FakeSocket.made.length === 3)
    const socket = FakeSocket.made[2]!
    socket.accept('c1')
    await until(() => asked(socket).length === 1)
    expect(FakeSocket.made.flatMap(asked)).toHaveLength(1)
    socket.onmessage?.({ data: JSON.stringify({ id: asked(socket)[0]!.id, type: 'response', channel: 'settings:save', result: 'saved' }) })
    expect(await answer).toBe('saved')
  })

  test('it waits no longer than it may, and says then what was wrong', async () => {
    const c = waiting(60)
    c.connect()
    fails(FakeSocket.made[0]!)
    const from = Date.now()
    const answer = c.invoke('settings:save').then(() => 'sent', (error: Error) => error.message)
    const failing = setInterval(() => { const last = FakeSocket.made.at(-1)!; if (last.readyState === 0) fails(last) }, 5)
    expect(await answer).toBe('WebSocket error during connection setup')
    clearInterval(failing)
    expect(Date.now() - from).toBeGreaterThanOrEqual(55)
  })

  test('without the setting a call fails at once, and a client that ends lets no call wait', async () => {
    const c = client()
    c.connect()
    fails(FakeSocket.made[0]!)
    expect(await c.invoke('a').then(() => 'sent', (error: Error) => error.message)).toBe('WebSocket error during connection setup')
    const d = waiting(60_000)
    d.connect()
    fails(FakeSocket.made.at(-1)!)
    const answer = d.invoke('a').then(() => 'sent', (error: Error) => error.message)
    await Bun.sleep(5)
    const from = Date.now()
    d.destroy()
    expect(await answer).toContain('Client destroyed')
    expect(Date.now() - from).toBeLessThan(1_000)
  })

  test('a server that refuses the sign-in is not waited for', async () => {
    const c = waiting(60_000)
    c.connect()
    const answer = c.invoke('a').then(() => 'sent', (error: Error) => error.message)
    const socket = FakeSocket.made[0]!
    socket.readyState = 1
    socket.onopen?.()
    socket.onmessage?.({ data: JSON.stringify({ id: 'x', type: 'error', error: { code: 'AUTH_FAILED', message: 'Wrong token' } }) })
    expect(await answer).toBe('Wrong token')
  })
})
