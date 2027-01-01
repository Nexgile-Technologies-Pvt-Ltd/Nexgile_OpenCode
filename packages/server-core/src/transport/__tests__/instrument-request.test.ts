/**
 * RUN-12 step 6: `instrumentRequest` sees every request with the code the client got, runs the check and the handler
 * inside its `run`, and a connection's valid upgrade `traceparent` reaches every RequestContext.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { afterEach, describe, expect, it } from 'bun:test'
import WebSocket from 'ws'
import { CodedError, PROTOCOL_VERSION } from '@nexgile/shared/protocol'
import { WsRpcServer, type WsRpcServerOptions } from '../server'
import { parseTraceparent } from '../traceparent'
import type { RequestContext } from '../types'

const TOKEN = 'test-token-with-enough-entropy-to-pass'
let server: WsRpcServer | null = null
const sockets: WebSocket[] = []

afterEach(() => {
  for (const ws of sockets) ws.close()
  sockets.length = 0
  server?.close()
  server = null
})

async function start(opts: Partial<WsRpcServerOptions>): Promise<WsRpcServer> {
  server = new WsRpcServer({ host: '127.0.0.1', port: 0, requireAuth: true, validateToken: async t => t === TOKEN, serverId: 'test', ...opts })
  await server.listen()
  return server
}

function connect(headers: Record<string, string> = {}): Promise<(channel: string, ...args: unknown[]) => Promise<Record<string, unknown>>> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${server!.port}`, { headers })
    sockets.push(ws)
    const waiting = new Map<string, (msg: Record<string, unknown>) => void>()
    ws.on('open', () => ws.send(JSON.stringify({ id: crypto.randomUUID(), type: 'handshake', protocolVersion: PROTOCOL_VERSION, token: TOKEN })))
    ws.on('error', reject)
    ws.on('message', data => {
      const msg = JSON.parse(data.toString()) as Record<string, unknown>
      if (msg.type === 'handshake_ack') {
        resolve((channel, ...args) => {
          const id = crypto.randomUUID()
          return new Promise(res => {
            waiting.set(id, res)
            ws.send(JSON.stringify({ id, type: 'request', channel, args }))
          })
        })
      } else if (typeof msg.id === 'string' && waiting.has(msg.id)) {
        waiting.get(msg.id)!(msg)
        waiting.delete(msg.id)
      }
    })
  })
}

const TRACEPARENT = '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01'

describe('parseTraceparent', () => {
  it('reads version 00 only, lower-case hex, non-zero ids, nothing after the flags', () => {
    expect(parseTraceparent(TRACEPARENT)).toEqual({ traceId: '0af7651916cd43dd8448eb211c80319c', parentSpanId: 'b7ad6b7169203331', flags: '01' })
    for (const bad of [
      undefined, null, '', 'garbage',
      'ff-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01',
      '00-00000000000000000000000000000000-b7ad6b7169203331-01',
      '00-0af7651916cd43dd8448eb211c80319c-0000000000000000-01',
      '00-0AF7651916CD43DD8448EB211C80319C-b7ad6b7169203331-01',
      `${TRACEPARENT}-extra`,
      '00-0af7651916cd43dd8448eb211c80319-b7ad6b7169203331-01',
      [TRACEPARENT, TRACEPARENT],
    ]) expect(parseTraceparent(bad as never)).toBeNull()
    expect(parseTraceparent([TRACEPARENT])).not.toBeNull()
  })
})

describe('instrumentRequest', () => {
  it('ends every request once with OK or the code the client got, and runs the check and handler inside run', async () => {
    const store = new AsyncLocalStorage<string>()
    const ended: Array<[string, string]> = []
    const seenInside: string[] = []
    await start({
      authorizeRequest: (_ctx, channel) => {
        seenInside.push(`authorize:${store.getStore()}`)
        if (channel === 'denied:x') throw new CodedError('FORBIDDEN_ROLE', 'no')
      },
      instrumentRequest: (_ctx, channel) => ({
        run: fn => store.run(channel, fn),
        end: code => ended.push([channel, code]),
      }),
    })
    server!.handle('ok:x', async () => {
      await Bun.sleep(5)
      seenInside.push(`handler:${store.getStore()}`)
      return 1
    })
    server!.handle('fails:x', () => { throw new Error('boom') })
    server!.handle('coded:x', () => { throw new CodedError('DISK_FULL', 'full') })
    const request = await connect()
    expect((await request('ok:x')).result).toBe(1)
    expect((await request('denied:x')).error).toMatchObject({ code: 'FORBIDDEN_ROLE' })
    expect((await request('missing:x')).error).toMatchObject({ code: 'CHANNEL_NOT_FOUND' })
    expect((await request('fails:x')).error).toMatchObject({ code: 'HANDLER_ERROR' })
    expect((await request('coded:x')).error).toMatchObject({ code: 'DISK_FULL' })
    expect(ended).toEqual([['ok:x', 'OK'], ['denied:x', 'FORBIDDEN_ROLE'], ['missing:x', 'CHANNEL_NOT_FOUND'], ['fails:x', 'HANDLER_ERROR'], ['coded:x', 'DISK_FULL']])
    expect(seenInside).toContain('authorize:ok:x')
    expect(seenInside).toContain('handler:ok:x')
  })

  it('an instrument that throws, or none, leaves the request as it was', async () => {
    let calls = 0
    await start({
      instrumentRequest: (_ctx, channel) => {
        calls++
        if (channel === 'throws:x') throw new Error('broken metrics')
        return channel === 'none:x' ? undefined : { run: fn => fn(), end: () => { throw new Error('end fails') } }
      },
    })
    for (const c of ['throws:x', 'none:x', 'end:x']) server!.handle(c, () => c)
    const request = await connect()
    for (const c of ['throws:x', 'none:x', 'end:x']) expect((await request(c)).result).toBe(c)
    expect(calls).toBe(3)
  })

  it('copies a valid upgrade traceparent into every RequestContext of the connection, and none otherwise', async () => {
    const contexts: RequestContext[] = []
    await start({ instrumentRequest: ctx => { contexts.push(ctx); return undefined } })
    server!.handle('a:x', () => true)
    const traced = await connect({ traceparent: TRACEPARENT })
    await traced('a:x')
    await traced('a:x')
    const bad = await connect({ traceparent: '00-00000000000000000000000000000000-b7ad6b7169203331-01' })
    await bad('a:x')
    const plain = await connect()
    await plain('a:x')
    expect(contexts.map(c => c.traceparent)).toEqual([TRACEPARENT, TRACEPARENT, undefined, undefined])
  })
})

describe('argumentsFor (MCH-11)', () => {
  it('gives the handler other arguments, and knows who asks', async () => {
    const asked: string[] = []
    const s = await start({
      argumentsFor: (ctx, args) => {
        asked.push(ctx.clientId)
        return args.map(one => typeof one === 'string' ? one.replace('/data/workspace', '/opt/w') : one)
      },
    })
    s.handle('test:echo', async (ctx, ...args) => [ctx.clientId === asked.at(-1), ...args])
    const ask = await connect()
    expect((await ask('test:echo', '/data/workspace/shop', 3)).result).toEqual([true, '/opt/w/shop', 3])
    expect((await ask('test:echo')).result).toEqual([true])
  })
  it('without it the arguments are those that came', async () => {
    const s = await start({})
    s.handle('test:echo', async (_ctx, ...args) => args)
    expect((await (await connect())('test:echo', '/data/workspace/shop')).result).toEqual(['/data/workspace/shop'])
  })
})
