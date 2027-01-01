/** The doors of workspaces on this machine: what a runner asks the platform, over a real Unix socket (on Windows the port that a door is there) and the two ends of a real connection. */
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { CLOSED, Mux, type Header, type Message, type MuxStream } from '../../platform-api/src/modules/own-machines/wire/mux.ts'
import { Doors, SOCKET } from '../src/doors.ts'
import { isWindows, shortFolder } from './folders.ts'

const workspace = Bun.randomUUIDv7()
const cleanups: Array<() => void> = []
afterEach(() => cleanups.splice(0).forEach((c) => c()))

interface Asked {
  header: Header
  stream: MuxStream
}

/** A door, and the platform behind the connection: what it does with each request. */
function door(onAsked: (asked: Asked) => void) {
  const folder = shortFolder('nxm-doors-')
  const wire = (to: () => Mux) => ({ send: (frame: Uint8Array) => void queueMicrotask(() => to().receive(frame)), bufferedAmount: 0, close: () => {} })
  const here: Mux = new Mux(wire(() => there), { isOpener: true, onOpen: (s) => s.close(CLOSED.unknown), onDown: () => {} })
  const there: Mux = new Mux(wire(() => here), { isOpener: false, onOpen: (stream, header) => onAsked({ stream, header }), onDown: () => {} })
  const state = { isAway: false }
  const logs: string[] = []
  const say = (event: string) => void logs.push(event)
  const doors = new Doors(join(folder, 'doors'), { begin: (header) => (state.isAway ? null : here.begin(header)), log: { info: say, warn: say } }, isWindows ? 'port' : 'socket')
  cleanups.push(() => (doors.stop(), rmSync(folder, { recursive: true, force: true })))
  const path = join(doors.open(workspace), SOCKET)
  const ask = (way: string, init: RequestInit = {}) =>
    isWindows ? fetch(`http://127.0.0.1:${readFileSync(doors.portFileOf(workspace), 'utf8')}${way}`, init) : fetch(`http://platform.machine.internal:4101${way}`, { ...init, unix: path } as RequestInit)
  return { doors, path, ask, state, here, there, logs }
}

/** The answer of a platform that sends everything back. */
const head = (status: number, headers: Record<string, string> = {}) => JSON.stringify({ status, headers })
const heard = (stream: MuxStream) =>
  new Promise<{ parts: Message[]; bytes: number }>((resolve) => {
    const parts: Message[] = []
    stream.handle({ onMessage: (m) => void parts.push(m), onEnd: () => resolve({ parts, bytes: parts.reduce((n, p) => n + p.length, 0) }) })
  })

describe('a door', () => {
  test('passes on a request with its workspace, the headers a runner needs, and no others', async () => {
    const seen: Header[] = []
    const { ask } = door(async ({ stream, header }) => {
      seen.push(header)
      const { parts } = await heard(stream)
      stream.send(head(200, { 'content-type': 'application/json', 'content-length': '999' }))
      stream.send(Buffer.concat(parts as Uint8Array[]))
      stream.end()
    })
    const res = await ask('/internal/v1/runner/register?x=1', { method: 'POST', body: '{"a":1}', headers: { authorization: 'Bearer t', 'content-type': 'application/json', 'x-forwarded-for': '1.2.3.4', cookie: 'a=b' } })
    expect([res.status, await res.text(), res.headers.get('content-type')]).toEqual([200, '{"a":1}', 'application/json'])
    expect(seen[0]).toMatchObject({ k: 'http', workspace, method: 'POST', path: '/internal/v1/runner/register?x=1', headers: { authorization: 'Bearer t' } })
    expect(Object.keys(seen[0]!.headers as object)).not.toContain('cookie')
    expect(Object.keys(seen[0]!.headers as object)).not.toContain('x-forwarded-for')
  })

  test('a large body goes both ways whole, a part at a time', async () => {
    const { ask } = door(async ({ stream }) => {
      const { bytes, parts } = await heard(stream)
      stream.send(head(200, { 'x-bytes': String(bytes) }))
      for (const part of parts) {
        stream.send(part)
        await stream.ready()
      }
      stream.end()
    })
    const large = new Uint8Array(24 * 1024 * 1024).map((_, i) => (i * 7) & 255)
    const res = await ask('/api/v1/git/x', { method: 'POST', body: large })
    const back = new Uint8Array(await res.arrayBuffer())
    expect(back.byteLength).toBe(large.byteLength)
    expect(Bun.hash(back)).toBe(Bun.hash(large))
  })

  test('answers without a body, and a HEAD that says how long it would be', async () => {
    const { ask } = door(({ stream, header }) => {
      stream.handle({ onMessage: () => {} })
      stream.send(head(header.method === 'HEAD' ? 200 : 204, header.method === 'HEAD' ? { 'content-length': '1234' } : {}))
      stream.end()
    })
    const none = await ask('/internal/v1/runner/x', { method: 'POST' })
    expect([none.status, await none.text()]).toEqual([204, ''])
    const headed = await ask('/internal/v1/runner/x', { method: 'HEAD' })
    expect([headed.status, headed.headers.get('content-length')]).toEqual([200, '1234'])
  })

  test('a stream of events may be silent for longer than ten seconds', async () => {
    const { ask } = door(async ({ stream }) => {
      stream.handle({ onMessage: () => {} })
      stream.send(head(200, { 'content-type': 'text/event-stream' }))
      stream.send(new TextEncoder().encode('data: 1\n\n'))
      await Bun.sleep(12_000)
      stream.send(new TextEncoder().encode('data: 2\n\n'))
      stream.end()
    })
    const res = await ask('/internal/v1/runner/events')
    expect(await res.text()).toBe('data: 1\n\ndata: 2\n\n')
  }, 20_000)

  test('who does not want the answer any more ends it on the other side', async () => {
    let closed!: (code: number) => void
    const isClosed = new Promise<number>((resolve) => (closed = resolve))
    const { ask, here } = door(async ({ stream }) => {
      stream.handle({ onMessage: () => {}, onClose: (code) => closed(code) })
      stream.send(head(200))
      for (let i = 0; i < 10_000 && !stream.closed; i++) {
        stream.send(new Uint8Array(16_000))
        await stream.ready()
        await Bun.sleep(1)
      }
    })
    const over = new AbortController()
    const res = await ask('/api/v1/git/x', { signal: over.signal })
    const reader = res.body!.getReader()
    await reader.read()
    over.abort()
    await reader.read().catch(() => {})
    expect(await isClosed).toBe(1000)
    await Bun.sleep(20)
    expect(here.open).toBe(0)
  })

  test('while the machine is away the answer is there at once, and says so', async () => {
    const { ask, state } = door(() => {})
    state.isAway = true
    const res = await ask('/internal/v1/runner/heartbeat', { method: 'POST', body: '{}' })
    expect([res.status, res.headers.get('retry-after'), ((await res.json()) as { error: { code: string } }).error.code]).toEqual([503, '2', 'service_unavailable'])
  })

  test('the connection ends before the answer: 503; in the middle of it: the answer breaks off and does not look whole', async () => {
    const { ask, here } = door(({ stream, header }) => {
      stream.handle({ onMessage: () => {} })
      if (header.path === '/internal/v1/runner/begun') {
        stream.send(head(200))
        stream.send(new Uint8Array(1_000))
      }
      setTimeout(() => here.lost('cut'), 50)
    })
    const begun = await ask('/internal/v1/runner/begun')
    expect(begun.status).toBe(200)
    await expect(begun.arrayBuffer()).rejects.toThrow()
    const other = door(({ stream }) => {
      stream.handle({ onMessage: () => {} })
      setTimeout(() => other.here.lost('cut'), 50)
    })
    expect((await other.ask('/internal/v1/runner/x')).status).toBe(503)
  })

  test('the answer to nothing: a platform that says something else than an answer', async () => {
    const { ask } = door(({ stream }) => {
      stream.handle({ onMessage: () => {} })
      stream.send('hello')
    })
    expect((await ask('/internal/v1/runner/x')).status).toBe(503)
  })

  test('is there again for the next program, with the rights that a gateway needs, and gone with its workspace', async () => {
    const { doors, path, ask } = door(({ stream }) => {
      stream.handle({ onMessage: () => {} })
      stream.send(head(200))
      stream.end()
    })
    // on Windows the rights of the machine's folder count, which native.integration.ts tries
    if (!isWindows) {
      expect(statSync(path).mode & 0o777).toBe(0o666)
      expect(statSync(join(path, '..')).mode & 0o777).toBe(0o755)
    }
    expect(doors.open(workspace)).toBe(join(path, '..'))
    expect((await ask('/x')).status).toBe(200)
    doors.stop()
    // the folder stays, as for a program that begins again
    expect(doors.all()).toEqual([workspace])
    doors.open(workspace)
    expect((await ask('/x')).status).toBe(200)
    doors.close(workspace)
    expect(doors.all()).toEqual([])
  })
})
