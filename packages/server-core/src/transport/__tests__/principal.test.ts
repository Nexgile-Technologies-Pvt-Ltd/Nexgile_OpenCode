/**
 * RUN-01: who sent a request. With `authenticateToken` (the cloud runner) every RequestContext
 * carries the connection's principal, a reconnect by another person is a new client that gets no
 * replay, `authorizeRequest` runs before any handler and `canReceivePush` filters pushes (also the
 * ones buffered for a disconnected client). Without it (the desktop app) nothing changes.
 */

import { afterEach, describe, expect, it } from 'bun:test'
import WebSocket from 'ws'
import { WsRpcServer, type WsRpcServerOptions } from '../server'
import type { Principal, RequestContext } from '../types'
import { CodedError, PROTOCOL_VERSION } from '@nexgile/shared/protocol'

const TOKEN = 'test-token-with-enough-entropy-to-pass'

function person(sub: string, tokenId = crypto.randomUUID(), role: Principal['role'] = 'editor'): Principal {
  return { sub, orgId: 'org-1', workspaceId: 'ws-1', role, name: `Person ${sub}`, kind: 'person', tokenId }
}

function platformCaller(service: string, actSub: string): Principal {
  return { sub: `platform:${service}`, orgId: 'org-1', workspaceId: 'ws-1', role: 'platform', name: service, kind: 'platform', tokenId: crypto.randomUUID(), actingFor: { sub: actSub } }
}

/** Tokens are `principal:<key>`; the test maps each key to a principal. */
const principals = new Map<string, Principal>()
const authenticateToken = async (token: string): Promise<Principal | null> => principals.get(token) ?? null

interface Conn {
  ws: WebSocket
  clientId: string
  ack: Record<string, unknown>
  messages: Array<Record<string, unknown>>
  request(channel: string, ...args: unknown[]): Promise<Record<string, unknown>>
  close(): Promise<void>
}

let server: WsRpcServer | null = null
const sockets: WebSocket[] = []

afterEach(() => {
  for (const ws of sockets) if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close()
  sockets.length = 0
  server?.close()
  server = null
  principals.clear()
})

async function start(opts: Partial<WsRpcServerOptions> = {}): Promise<WsRpcServer> {
  server = new WsRpcServer({ host: '127.0.0.1', port: 0, requireAuth: true, serverId: 'test', ...opts })
  await server.listen()
  return server
}

function connect(token: string, extra: Record<string, unknown> = {}): Promise<Conn> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${server!.port}`)
    sockets.push(ws)
    const messages: Array<Record<string, unknown>> = []
    const waiting = new Map<string, (msg: Record<string, unknown>) => void>()
    const timer = setTimeout(() => reject(new Error('handshake timed out')), 5_000)
    ws.on('open', () => ws.send(JSON.stringify({ id: crypto.randomUUID(), type: 'handshake', protocolVersion: PROTOCOL_VERSION, token, ...extra })))
    ws.on('message', data => {
      const msg = JSON.parse(data.toString()) as Record<string, unknown>
      if (msg.type === 'handshake_ack') {
        clearTimeout(timer)
        resolve({
          ws,
          clientId: msg.clientId as string,
          ack: msg,
          messages,
          request(channel, ...args) {
            const id = crypto.randomUUID()
            return new Promise(res => {
              waiting.set(id, res)
              ws.send(JSON.stringify({ id, type: 'request', channel, args }))
            })
          },
          close: () => new Promise<void>(res => {
            ws.once('close', () => res())
            ws.close()
          }),
        })
        return
      }
      if (msg.type === 'error') {
        clearTimeout(timer)
        reject(new Error(`refused: ${(msg.error as { code?: string } | undefined)?.code}`))
        return
      }
      if (msg.type === 'response' && typeof msg.id === 'string' && waiting.has(msg.id)) {
        waiting.get(msg.id)!(msg)
        waiting.delete(msg.id)
        return
      }
      messages.push(msg)
    })
    ws.on('close', (code, reason) => {
      clearTimeout(timer)
      reject(new Error(`closed ${code} ${reason}`))
    })
  })
}

const events = (c: Conn, channel?: string) => c.messages.filter(m => m.type === 'event' && (!channel || m.channel === channel))
const lastSeq = (c: Conn) => Math.max(0, ...events(c).map(m => (m.seq as number) ?? 0))
const until = async (check: () => boolean, ms = 2_000) => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('condition not met in time')
    await Bun.sleep(10)
  }
}

describe('a client that leaves while its token is looked at', () => {
  it('is never there, whoever it was: a fresh one and one that comes back', async () => {
    principals.set('principal:a', person('a'))
    let pass = () => {}
    let looksAt = 0
    let isSlow = true
    const connected: string[] = []
    await start({
      async authenticateToken(token) {
        looksAt++
        if (isSlow) await new Promise<void>(done => { pass = done })
        return authenticateToken(token)
      },
      onClientConnected: ({ clientId }) => { connected.push(clientId) },
    })
    const leavesEarly = async (extra: Record<string, unknown> = {}) => {
      const before = looksAt
      const left = connect('principal:a', extra).catch((error: Error) => error.message)
      await until(() => looksAt > before)
      sockets.at(-1)!.terminate()
      expect(await left).toStartWith('closed')
      // the server hears of it before the answer about the token is there
      await Bun.sleep(50)
      pass()
      await Bun.sleep(20)
    }
    await leavesEarly()
    expect([server!.clientCount, connected]).toEqual([0, []])

    isSlow = false
    const first = await connect('principal:a')
    await first.close()
    await until(() => server!.clientCount === 0)
    isSlow = true
    await leavesEarly({ reconnectClientId: first.clientId, lastSeq: 0 })
    expect([server!.clientCount, connected]).toEqual([0, [first.clientId]])
    // and what was kept for it is still there for the next time
    isSlow = false
    expect((await connect('principal:a', { reconnectClientId: first.clientId, lastSeq: 0 })).ack.reconnected).toBe(true)
  })
})

describe('principal on the request context', () => {
  it('copies the principal authenticateToken returns into every handler context', async () => {
    const s = await start({ authenticateToken, validateToken: async () => { throw new Error('validateToken must not run when authenticateToken is set') } })
    const alice = person('alice')
    principals.set('t-alice', alice)
    const seen: RequestContext[] = []
    s.handle('test:whoami', ctx => { seen.push(ctx); return ctx.principal ?? null })

    const c = await connect('t-alice')
    const answer = await c.request('test:whoami')
    expect(answer.result).toEqual(alice)
    expect(seen[0]!.principal).toEqual(alice)
    expect(seen[0]!.clientId).toBe(c.clientId)
  })

  it('a person has the time zone that their device says, also a new one after they travelled; a service has none', async () => {
    principals.set('t-ana', person('ana'))
    principals.set('t-svc', platformCaller('automations', 'ana'))
    await start({ authenticateToken })
    server!.handle('test:who', ctx => ctx.principal?.timeZone ?? null)
    const zoneOf = async (conn: Conn) => (await conn.request('test:who')).result
    const first = await connect('t-ana', { timeZone: 'Asia/Calcutta' })
    expect(await zoneOf(first)).toBe('Asia/Kolkata')
    await first.close()
    const back = await connect('t-ana', { timeZone: 'Europe/London', reconnectClientId: first.clientId, lastSeq: 0 })
    expect(back.clientId).toBe(first.clientId)
    expect(await zoneOf(back)).toBe('Europe/London')
    expect(await zoneOf(await connect('t-ana', { timeZone: 'Mars/Olympus' }))).toBeNull()
    expect(await zoneOf(await connect('t-ana'))).toBeNull()
    expect(await zoneOf(await connect('t-svc', { timeZone: 'Europe/London' }))).toBeNull()
  })

  it('refuses the handshake with 4005 when authenticateToken returns null', async () => {
    await start({ authenticateToken })
    await expect(connect('t-nobody')).rejects.toThrow('AUTH_FAILED')
  })

  it('leaves the context without a principal on the desktop path (validateToken only)', async () => {
    const s = await start({ validateToken: async t => t === TOKEN })
    let ctx: RequestContext | null = null
    s.handle('test:whoami', c => { ctx = c; return 'ok' })
    const c = await connect(TOKEN)
    expect((await c.request('test:whoami')).result).toBe('ok')
    expect(ctx).not.toBeNull()
    expect('principal' in ctx!).toBe(false)
  })

  it('leaves the context without a principal when no auth is required', async () => {
    const s = await start({ requireAuth: false })
    let ctx: RequestContext | null = null
    s.handle('test:whoami', c => { ctx = c; return 'ok' })
    const c = await connect('')
    await c.request('test:whoami')
    expect(ctx!.principal).toBeUndefined()
  })
})

describe('reconnect', () => {
  it('replays missed events to the same person and keeps the client id', async () => {
    const s = await start({ authenticateToken })
    principals.set('t-alice-1', person('alice', '00000000-0000-4000-8000-0000000000a1'))
    principals.set('t-alice-2', person('alice', '00000000-0000-4000-8000-0000000000a2'))
    let tokenIdSeen = ''
    s.handle('test:whoami', ctx => { tokenIdSeen = ctx.principal?.tokenId ?? ''; return true })

    const first = await connect('t-alice-1')
    s.push('test:tick', { to: 'all' }, 1)
    await until(() => events(first, 'test:tick').length === 1)
    const seq = lastSeq(first)
    await first.close()
    s.push('test:tick', { to: 'all' }, 2)

    const again = await connect('t-alice-2', { reconnectClientId: first.clientId, lastSeq: seq })
    expect(again.clientId).toBe(first.clientId)
    expect(again.ack.reconnected).toBe(true)
    await until(() => events(again, 'test:tick').length === 1)
    expect(events(again, 'test:tick')[0]!.args).toEqual([2])

    // The new token's principal replaces the old one (new token id)
    await again.request('test:whoami')
    expect(tokenIdSeen).toBe('00000000-0000-4000-8000-0000000000a2')
  })

  it('treats a reconnect by another person as a new client with no replay', async () => {
    const s = await start({ authenticateToken })
    principals.set('t-alice', person('alice'))
    principals.set('t-bob', person('bob'))
    let subSeen = ''
    s.handle('test:whoami', ctx => { subSeen = ctx.principal?.sub ?? ''; return true })

    const alice = await connect('t-alice')
    s.push('test:tick', { to: 'all' }, 'for alice 1')
    await until(() => events(alice, 'test:tick').length === 1)
    const seq = lastSeq(alice)
    await alice.close()
    s.push('test:tick', { to: 'all' }, 'for alice 2 (missed)')

    const bob = await connect('t-bob', { reconnectClientId: alice.clientId, lastSeq: seq })
    expect(bob.clientId).not.toBe(alice.clientId)
    expect(bob.ack.reconnected).toBeUndefined()
    await bob.request('test:whoami')
    expect(subSeen).toBe('bob')
    await Bun.sleep(100)
    expect(events(bob, 'test:tick')).toHaveLength(0)

    // Alice can still come back and get what she missed
    const aliceBack = await connect('t-alice', { reconnectClientId: alice.clientId, lastSeq: seq })
    expect(aliceBack.clientId).toBe(alice.clientId)
    await until(() => events(aliceBack, 'test:tick').length === 1)
    expect(events(aliceBack, 'test:tick')[0]!.args).toEqual(['for alice 2 (missed)'])
  })

  it('keeps the desktop reconnect working without principals', async () => {
    const s = await start({ validateToken: async t => t === TOKEN })
    const first = await connect(TOKEN)
    s.push('test:tick', { to: 'all' }, 1)
    await until(() => events(first, 'test:tick').length === 1)
    const seq = lastSeq(first)
    await first.close()
    s.push('test:tick', { to: 'all' }, 2)
    const again = await connect(TOKEN, { reconnectClientId: first.clientId, lastSeq: seq })
    expect(again.clientId).toBe(first.clientId)
    await until(() => events(again, 'test:tick').length === 1)
  })
})

describe('authorizeRequest', () => {
  it('refuses with the thrown code before the handler runs', async () => {
    let handlerCalls = 0
    const s = await start({
      authenticateToken,
      authorizeRequest: (ctx, channel) => {
        if (ctx.principal?.kind === 'platform' && channel !== 'test:echo') throw new CodedError('NOT_OFFERED_IN_CLOUD', `${channel} is not offered`)
      },
    })
    principals.set('t-svc', platformCaller('test', 'user-7'))
    s.handle('test:echo', (ctx, ...args) => ({ args, sub: ctx.principal?.sub, actingFor: ctx.principal?.actingFor }))
    s.handle('sessions:sendMessage', () => { handlerCalls++; return true })

    const c = await connect('t-svc')
    const ok = await c.request('test:echo', 'hi')
    expect(ok.result).toEqual({ args: ['hi'], sub: 'platform:test', actingFor: { sub: 'user-7' } })

    const refused = await c.request('sessions:sendMessage', 'x')
    expect((refused.error as { code: string }).code).toBe('NOT_OFFERED_IN_CLOUD')
    expect(handlerCalls).toBe(0)

    // Runs before the handler lookup: an unknown channel is refused the same way, not CHANNEL_NOT_FOUND
    const unknown = await c.request('no:such')
    expect((unknown.error as { code: string }).code).toBe('NOT_OFFERED_IN_CLOUD')
  })

  it('answers AUTH_FAILED when the thrown error has no known code', async () => {
    const s = await start({ authenticateToken, authorizeRequest: () => { throw new Error('nope') } })
    principals.set('t-alice', person('alice'))
    s.handle('test:echo', () => true)
    const c = await connect('t-alice')
    const answer = await c.request('test:echo')
    expect((answer.error as { code: string; message: string })).toMatchObject({ code: 'AUTH_FAILED', message: 'nope' })
  })
})

describe('canReceivePush', () => {
  const onlyTick = (p: Principal | undefined, channel: string) => !p || p.kind !== 'platform' || channel === 'test:tick'

  it('sends a platform caller only the pushes it may receive; people get all', async () => {
    const s = await start({ authenticateToken, canReceivePush: onlyTick })
    principals.set('t-svc', platformCaller('test', 'user-7'))
    principals.set('t-alice', person('alice'))
    const svc = await connect('t-svc')
    const alice = await connect('t-alice')
    s.push('test:tick', { to: 'all' }, 1)
    s.push('test:other', { to: 'all' }, 2)
    await until(() => events(alice).length === 2)
    await Bun.sleep(100)
    expect(events(svc).map(e => e.channel)).toEqual(['test:tick'])
    expect(events(alice).map(e => e.channel)).toEqual(['test:tick', 'test:other'])
  })

  it('filters the buffer of a disconnected client too', async () => {
    const s = await start({ authenticateToken, canReceivePush: onlyTick })
    principals.set('t-svc', platformCaller('test', 'user-7'))
    const svc = await connect('t-svc')
    await svc.close()
    s.push('test:other', { to: 'all' }, 'not for the service')
    s.push('test:tick', { to: 'all' }, 'for the service')
    const back = await connect('t-svc', { reconnectClientId: svc.clientId, lastSeq: 0 })
    expect(back.ack.reconnected).toBe(true)
    await until(() => events(back).length === 1)
    await Bun.sleep(100)
    expect(events(back).map(e => e.args)).toEqual([['for the service']])
  })

  it('drops the push for that client when the check throws', async () => {
    const s = await start({ authenticateToken, canReceivePush: () => { throw new Error('broken check') } })
    principals.set('t-alice', person('alice'))
    const alice = await connect('t-alice')
    s.push('test:tick', { to: 'all' }, 1)
    await Bun.sleep(150)
    expect(events(alice)).toHaveLength(0)
  })
})

describe('verifyUpgrade', () => {
  /** Status of a raw upgrade request: 101 when taken, else the HTTP status of the refusal. */
  function probe(port: number, origin?: string): Promise<number> {
    return new Promise((resolve, reject) => {
      const req = require('node:http').request({
        host: '127.0.0.1', port, path: '/',
        headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64'), ...(origin ? { Origin: origin } : {}) },
      })
      req.on('upgrade', (_res: unknown, socket: { destroy(): void }) => { socket.destroy(); resolve(101) })
      req.on('response', (res: { statusCode?: number; resume(): void }) => { res.resume(); resolve(res.statusCode ?? 0) })
      req.on('error', reject)
      req.end()
    })
  }

  it('refuses an upgrade with HTTP 403 (also when the check throws) and takes the others', async () => {
    const s = await start({
      validateToken: async t => t === TOKEN,
      verifyUpgrade: req => {
        if (req.headers.origin === 'https://boom.example') throw new Error('broken check')
        return req.headers.origin === undefined || req.headers.origin === 'https://app.example'
      },
    })
    expect(await probe(s.port, 'https://evil.example')).toBe(403)
    expect(await probe(s.port, 'https://boom.example')).toBe(403)
    expect(await probe(s.port, 'https://app.example')).toBe(101)
    expect(await probe(s.port)).toBe(101)
  })
})
