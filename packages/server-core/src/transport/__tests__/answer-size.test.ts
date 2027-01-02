/**
 * WEB-09: an answer over the message limit is refused with TRANSFER_TOO_LARGE instead of being
 * sent: Bun's WebSocket and the platform's gateway close a connection on such a message, which
 * would fail every other call in flight. The connection stays usable afterwards.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import WebSocket from 'ws'
import { CodedError, encodedBytes, PROTOCOL_VERSION, runtimeMaxMessageBytes } from '@nexgile/shared/protocol'
import { WsRpcClient } from '../client'
import { PlaceError } from '../../handlers/rpc/files-place'
import { codedErrorData, WsRpcServer } from '../server'

const TOKEN = 'test-token-with-enough-entropy-to-pass'
let server: WsRpcServer | null = null
const sockets: WebSocket[] = []

afterEach(() => {
  for (const ws of sockets) ws.close()
  sockets.length = 0
  server?.close()
  server = null
})

type Call = (channel: string, ...args: unknown[]) => Promise<Record<string, unknown>>

async function startAndConnect(handlers: Record<string, (...args: unknown[]) => unknown>): Promise<{ call: Call; ws: WebSocket; closed: () => boolean }> {
  server = new WsRpcServer({ host: '127.0.0.1', port: 0, requireAuth: true, validateToken: async t => t === TOKEN, serverId: 'test' })
  for (const [channel, handler] of Object.entries(handlers)) server.handle(channel, async (_ctx, ...args) => handler(...args))
  await server.listen()
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${server!.port}`, { maxPayload: 256 * 1024 * 1024 })
    sockets.push(ws)
    let isClosed = false
    ws.on('close', () => { isClosed = true })
    const waiting = new Map<string, (msg: Record<string, unknown>) => void>()
    ws.on('open', () => ws.send(JSON.stringify({ id: crypto.randomUUID(), type: 'handshake', protocolVersion: PROTOCOL_VERSION, token: TOKEN })))
    ws.on('error', reject)
    ws.on('message', data => {
      const msg = JSON.parse(data.toString()) as Record<string, unknown>
      if (msg.type === 'handshake_ack') {
        resolve({
          ws,
          closed: () => isClosed,
          call: (channel, ...args) => {
            const id = crypto.randomUUID()
            return new Promise(res => {
              waiting.set(id, res)
              ws.send(JSON.stringify({ id, type: 'request', channel, args }))
            })
          },
        })
      } else if (typeof msg.id === 'string' && waiting.has(msg.id)) {
        waiting.get(msg.id)!(msg)
        waiting.delete(msg.id)
      }
    })
  })
}

const LIMIT = runtimeMaxMessageBytes()

describe('answers over the message limit', () => {
  it('encodedBytes counts UTF-8 bytes once a string could be over the limit', () => {
    expect(encodedBytes('abc', 100)).toBe(3)
    // 34 é (2 bytes each) is 68 bytes: counted, since 34 × 3 > 100
    expect(encodedBytes('é'.repeat(34), 100)).toBe(68)
    expect(encodedBytes('😀'.repeat(30), 100)).toBe(120)
  })

  it('a text answer one byte over is refused with TRANSFER_TOO_LARGE and its size; the connection stays open', async () => {
    // The envelope adds about 100 bytes around the result
    const { call, closed } = await startAndConnect({
      'test:big': () => 'x'.repeat(LIMIT),
      'test:fits': () => 'x'.repeat(LIMIT - 1024),
      'test:small': () => 'ok',
    })
    const refused = await call('test:big')
    expect(refused.result).toBeUndefined()
    expect(refused.error).toMatchObject({ code: 'TRANSFER_TOO_LARGE' })
    expect(String((refused.error as { message: string }).message)).toMatch(/^The answer is \d+\.\d MB, more than one message can carry \(\d+\.\d MB\)\.$/)
    expect((await call('test:small')).result).toBe('ok')
    const fits = await call('test:fits')
    expect(typeof fits.result).toBe('string')
    expect(closed()).toBe(false)
  })

  it('bytes count as their base64 on the wire: 75% of the limit is refused, 70% goes through', async () => {
    const { call, closed } = await startAndConnect({
      'test:bytes': (fraction: unknown) => new Uint8Array(Math.floor(LIMIT * (fraction as number))),
    })
    expect((await call('test:bytes', 0.76)).error).toMatchObject({ code: 'TRANSFER_TOO_LARGE' })
    const ok = await call('test:bytes', 0.7)
    expect(ok.error).toBeUndefined()
    expect(closed()).toBe(false)
  })

  it('multi-byte text is measured in UTF-8, not in characters', async () => {
    const { call } = await startAndConnect({ 'test:accents': () => 'é'.repeat(Math.ceil(LIMIT / 2) + 10) })
    expect((await call('test:accents')).error).toMatchObject({ code: 'TRANSFER_TOO_LARGE' })
  })
})

describe('a refusal\'s facts for the caller (WEB-09: an export\'s size and limit)', () => {
  it('a CodedError\'s data goes with the error; other errors\' fields stay on the server', async () => {
    const { call } = await startAndConnect({
      'test:coded': () => { throw new CodedError('TRANSFER_TOO_LARGE', 'too large', { size: 20_000_000, limit: 11_744_051 }) },
      'test:plain': () => { throw Object.assign(new Error('plain'), { code: 'TRANSFER_TOO_LARGE', data: { path: '/secret' } }) },
      'test:none': () => { throw new CodedError('TRANSFER_TOO_LARGE', 'no facts') },
    })
    expect((await call('test:coded')).error).toEqual({ code: 'TRANSFER_TOO_LARGE', message: 'too large', data: { size: 20_000_000, limit: 11_744_051 } })
    expect((await call('test:plain')).error).toEqual({ code: 'TRANSFER_TOO_LARGE', message: 'plain' })
    expect((await call('test:none')).error).toEqual({ code: 'TRANSFER_TOO_LARGE', message: 'no facts' })
  })

  it('so does that of a kind with a name of its own: why a folder takes no file (SHW-8)', async () => {
    const { call } = await startAndConnect({ 'test:place': () => { throw new PlaceError('closed_folder', 'Files are not added to this folder') } })
    expect((await call('test:place')).error).toEqual({ code: 'HANDLER_ERROR', message: 'Files are not added to this folder', data: { reason: 'closed_folder' } })
  })

  it('codedErrorData keeps only flat strings, finite numbers and booleans', () => {
    const error = new CodedError('HANDLER_ERROR', 'x', { size: 1, ok: true, name: 'a' })
    ;(error.data as Record<string, unknown>).nested = { path: '/x' }
    ;(error.data as Record<string, unknown>).bad = Number.NaN
    expect(codedErrorData(error)).toEqual({ size: 1, ok: true, name: 'a' })
    expect(codedErrorData(new CodedError('HANDLER_ERROR', 'x'))).toBeUndefined()
    expect(codedErrorData(Object.assign(new Error('x'), { data: { size: 1 } }))).toBeUndefined()
    expect(codedErrorData('text')).toBeUndefined()
  })
})

describe('calls over the message limit (#1116)', () => {
  it('are refused before they are sent, and the calls in flight get their answers', async () => {
    let release = () => {}
    const held = new Promise<string>(resolve => { release = () => resolve('still here') })
    server = new WsRpcServer({ host: '127.0.0.1', port: 0, requireAuth: true, validateToken: async t => t === TOKEN, serverId: 'test' })
    server.handle('test:held', async () => held)
    server.handle('test:length', async (_ctx, text: string) => text.length)
    await server.listen()
    const client = new WsRpcClient(`ws://127.0.0.1:${server.port}`, { token: TOKEN, autoReconnect: false })
    try {
      client.connect()
      const inFlight = client.invoke('test:held')
      await client.invoke('test:length', 'abc')
      const refused = await client.invoke('test:length', 'x'.repeat(LIMIT)).catch((err: unknown) => err)
      expect(refused).toBeInstanceOf(CodedError)
      expect(refused).toMatchObject({ code: 'TRANSFER_TOO_LARGE', data: { limit: LIMIT } })
      expect((refused as Error).message).toContain('too large to send')
      release()
      expect(await inFlight).toBe('still here')
      expect(await client.invoke('test:length', 'abcd')).toBe(4)
    } finally {
      client.destroy()
    }
  })
})
