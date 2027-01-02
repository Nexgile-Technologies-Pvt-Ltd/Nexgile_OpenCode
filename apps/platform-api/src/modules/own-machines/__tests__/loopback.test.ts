/**
 * MCH-9 (#2334): the addresses of this process for a runner on a customer's machine (./../loopback.ts), with the machine's own side of it (`own-machine/src/work.ts`)
 * and a made-up runner that writes down every byte. What a visitor of an app says and hears must be the same as with a runner of our own, so each request goes to
 * the runner twice: straight, and through the machine.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createServer, type Server as TcpServer, type Socket } from 'node:net'
import type { Server } from 'bun'
import { Work } from '../../../../../own-machine/src/work.ts'
import { baseOf } from '../../previews/door.ts'
import { runnerLabels, volumeSpec } from '../../runners/provider.ts'
import { FakeRunnerProvider } from '../../runners/providers/fake.ts'
import type { VolumeSnapshots } from '../../runners/volume-snapshots.ts'
import { MachineAwayError } from '../calls.ts'
import { LoopbackBridge, NOT_REACHED_HEADER } from '../loopback.ts'
import type { MachineCall, StreamOpen } from '../wire/messages.ts'
import { CLOSED, Mux } from '../wire/mux.ts'

const IMAGE = `sha256:${'a'.repeat(64)}`
const [ORG, MACHINE, WORKSPACE, RUNNER] = Array.from({ length: 4 }, () => Bun.randomUUIDv7()) as [string, string, string, string]

/** What the made-up runner says to the next request; it gets the request as text. */
let answer: (socket: Socket, request: string) => void
const requests: string[] = []
let http: TcpServer
let sockets: Server<{ asked: Request }>
/** The runner's port: the one that writes down bytes, or the one for WebSockets. */
let port: number
let isDeaf = false
const closes: Array<[number, string]> = []

const runners = new FakeRunnerProvider({ endpoint: () => ({ rpcUrl: `ws://127.0.0.1:${isDeaf ? 9 : port}`, healthUrl: `http://127.0.0.1:${isDeaf ? 9 : port}/health` }) })
const logs: string[] = []
const say = (event: string) => void logs.push(event)
const work = new Work({ runners, snapshots: {} as VolumeSnapshots, mayUse: (image) => image === IMAGE, ca: null, specOf: ({ sizeGiB, ...rest }) => ({ ...rest, volume: { ...volumeSpec(rest.resourceClass), sizeGiB }, security: { profile: 'none' }, labels: runnerLabels(rest) }) }, { info: say, warn: say })
const wire = (to: () => Mux) => ({ send: (frame: Uint8Array) => void queueMicrotask(() => to().receive(frame)), bufferedAmount: 0, close: () => {} })
const platform: Mux = new Mux(wire(() => here), { isOpener: false, onOpen: (s) => s.close(CLOSED.unknown) })
const here: Mux = new Mux(wire(() => platform), { isOpener: true, onOpen: (stream, header) => work.asked(stream, header as never) })
let isAway = false
const bridge = new LoopbackBridge({
  async open(orgId: string, machineId: string, header: StreamOpen) {
    if (isAway || orgId !== ORG || machineId !== MACHINE) throw new MachineAwayError()
    return platform.begin(header)
  },
})
let ref: string
const direct = () => `http://127.0.0.1:${port}`
const through = () => baseOf({ endpoint: bridge.endpointOf(ORG, MACHINE, ref) })

const call = (work: MachineCall) =>
  new Promise<any>((resolve, reject) => {
    const stream = platform.begin({ k: 'call' })
    stream.handle({ onMessage: (m) => (resolve(JSON.parse(m as string).result), stream.close()), onClose: (code) => reject(new Error(String(code))) })
    stream.send(JSON.stringify(work))
  })

beforeAll(async () => {
  http = createServer((socket) => {
    let text = ''
    socket.on('error', () => {}).on('data', (part) => {
      text += part.toString('latin1')
      const end = text.indexOf('\r\n\r\n')
      if (end === -1) return
      const [head, body] = [text.slice(0, end), text.slice(end + 4)]
      const length = /^content-length: (\d+)$/im.exec(head)?.[1]
      if (length ? body.length < Number(length) : /^transfer-encoding: chunked$/im.test(head) && !body.endsWith('0\r\n\r\n')) return
      requests.push(text)
      text = ''
      answer(socket, requests.at(-1)!)
    })
  })
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done))
  port = (http.address() as { port: number }).port
  sockets = Bun.serve<{ asked: Request }>({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request, server) {
      if (new URL(request.url).pathname === '/preview/none') return new Response('no', { status: 404 })
      const wants = request.headers.get('sec-websocket-protocol')?.split(',').map((p) => p.trim())
      return server.upgrade(request, { data: { asked: request }, headers: { ...(wants && { 'sec-websocket-protocol': wants.at(-1)! }) } }) ? undefined : new Response('no', { status: 400 })
    },
    websocket: {
      maxPayloadLength: 32 * 1024 * 1024,
      open: (ws) => void ws.send(`${new URL(ws.data.asked.url).pathname}${new URL(ws.data.asked.url).search} ${ws.data.asked.headers.get('cookie')} ${ws.data.asked.headers.get('x-nexgile-preview-token')}`),
      message(ws, message) {
        if (message === 'close') return ws.close(4321, 'as the app wants')
        ws.send(message)
      },
      close: (_ws, code, reason) => void closes.push([code, reason]),
    },
  })
  const spec = { orgId: ORG, workspaceId: WORKSPACE, runnerInstanceId: RUNNER, image: IMAGE, resourceClass: 'small' as const, sizeGiB: 10, env: {}, bootstrapToken: 'x' }
  await call({ do: 'ensureVolume', spec })
  ref = (await call({ do: 'create', spec })).ref
  await call({ do: 'start', ref })
})
afterAll(() => {
  bridge.close()
  http.close()
  void sockets.stop(true)
  runners.close?.()
})

/** Lines of the head, without the one that names the connection, in no order. */
const headOf = (request: string) => {
  const [first, ...lines] = request.split('\r\n\r\n')[0]!.split('\r\n')
  return [first, ...lines.map((l) => l.replace(/^[^:]+/, (name) => name.toLowerCase())).filter((l) => !/^(?:connection|host):/.test(l)).sort()]
}
const bodyOf = (request: string) => {
  const [head, ...rest] = request.split('\r\n\r\n')
  const body = rest.join('\r\n\r\n')
  return /^transfer-encoding: chunked$/im.test(head!) ? body.replace(/(?:^|\r\n)[0-9a-f]+\r\n/gi, '').replace(/\r\n$/, '') : body
}
// Bun's server never says the length of an answer that comes in parts, so the door in front of the previews does not pass it on either; of a HEAD it does
const said = async (res: Response, method = 'GET') => ({ status: res.status, headers: [...res.headers].filter(([name]) => !['connection', 'date', 'keep-alive', 'transfer-encoding', ...(method === 'HEAD' ? [] : ['content-length'])].includes(name)).sort(([a, x], [b, y]) => (a + x < b + y ? -1 : 1)), body: Buffer.from(await res.arrayBuffer()).toString('latin1') })
const reply = (head: string, body = '') => (socket: Socket) => socket.end(Buffer.from(`HTTP/1.1 ${head}\r\nconnection: close\r\n\r\n${body}`, 'latin1'))

describe('a visitor\'s request to an app', () => {
  const zipped = Buffer.from(Bun.gzipSync(Buffer.from('small text'))).toString('latin1')
  const cases: Array<[what: string, path: string, init: RequestInit, reply: (socket: Socket) => void]> = [
    ['a page', '/a/b%20c?q=%C3%BC&q=2', { headers: { cookie: 'a=1; b=2', 'x-nexgile-preview-token': 'word', 'accept-language': 'de' } }, reply('200 OK\r\ncontent-type: text/html\r\nx-nexgile-preview: app\r\ncontent-length: 5', 'hello')],
    ['cookies, one by one', '/login', {}, reply('302 Found\r\nset-cookie: a=1; Path=/\r\nset-cookie: b=2; Expires=Wed, 21 Oct 2026 07:28:00 GMT\r\nlocation: http://localhost:3000/in\r\ncontent-length: 0')],
    ['a packed answer stays packed', '/app.js', { headers: { 'accept-encoding': 'gzip, br' } }, reply(`200 OK\r\ncontent-encoding: gzip\r\ncontent-length: ${zipped.length}`, zipped)],
    ['a film with its length', '/film.mp4', { headers: { range: 'bytes=100-' } }, reply('206 Partial Content\r\ncontent-range: bytes 100-3000099/3000100\r\ncontent-length: 3000000', 'm'.repeat(3_000_000))],
    ['a form', '/form', { method: 'POST', body: 'a=1&b=2', headers: { 'content-type': 'application/x-www-form-urlencoded' } }, reply('201 Created\r\ncontent-length: 2', 'ok')],
    ['a body that says its length', '/put', { method: 'PUT', body: 'x'.repeat(300_000), headers: { 'content-length': '300000' } }, reply('204 No Content')],
    ['other words than GET', '/x', { method: 'PROPFIND' }, reply('207 Multi-Status\r\ncontent-length: 3', 'one')],
    ['a HEAD', '/big', { method: 'HEAD' }, reply('200 OK\r\ncontent-length: 123456')],
    ['not changed', '/pic', { headers: { 'if-none-match': '"x"' } }, reply('304 Not Modified\r\netag: "x"')],
    ['an error of the app', '/broken', {}, reply('500 Internal Server Error\r\ncontent-length: 4', 'oops')],
    ['an answer without a length', '/stream', {}, reply('200 OK\r\ncontent-type: text/plain', 'until the end')],
  ]
  for (const [what, path, init, says] of cases) {
    test(`is the same through a machine: ${what}`, async () => {
      answer = says
      requests.length = 0
      const ask = (base: string) => fetch(`${base}/preview${path}`, { ...init, redirect: 'manual', decompress: false, keepalive: false } as RequestInit).then((res) => said(res, init.method))
      const [straight, there] = [await ask(direct()), await ask(through())]
      expect(there).toEqual(straight)
      expect(requests).toHaveLength(2)
      expect(headOf(requests[1]!)).toEqual(headOf(requests[0]!))
      expect(bodyOf(requests[1]!)).toBe(bodyOf(requests[0]!))
    })
  }

  test('events come one by one, and whoever goes away is gone for the app, too', async () => {
    let app: Socket | null = null
    const isGone = Promise.withResolvers<void>()
    answer = (socket) => {
      app = socket.on('close', () => isGone.resolve())
      socket.write('HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\n\r\ndata: 1\n\n')
    }
    const stop = new AbortController()
    const res = await fetch(`${through()}/preview/events`, { signal: stop.signal })
    const reader = res.body!.getReader()
    const next = async () => new TextDecoder().decode((await reader.read()).value)
    expect(await next()).toBe('data: 1\n\n')
    app!.write('data: 2\n\n')
    expect(await next()).toBe('data: 2\n\n')
    stop.abort()
    await isGone.promise
  })

  test('an app that answers before it read all of it, and one that breaks off in the middle', async () => {
    answer = () => {}
    const early = createServer((socket) => void socket.on('error', () => {}).once('data', () => socket.end('HTTP/1.1 413 Payload Too Large\r\nconnection: close\r\ncontent-length: 4\r\n\r\nmuch')))
    await new Promise<void>((done) => early.listen(0, '127.0.0.1', done))
    const before = port
    port = (early.address() as { port: number }).port
    const res = await fetch(`${through()}/preview/upload`, { method: 'POST', body: new Uint8Array(20 * 1024 * 1024) }).catch((err: Error) => err)
    port = before
    early.close()
    // a client that is still writing may see the end of the connection first: never something that looks like a success
    if (res instanceof Response) expect([413, 502]).toContain(res.status)

    answer = (socket) => (socket.write('HTTP/1.1 200 OK\r\ncontent-length: 100\r\n\r\nhalf'), setTimeout(() => socket.destroy(), 20))
    const half = await fetch(`${through()}/preview/half`)
    await expect(half.text()).rejects.toThrow()
    await Bun.sleep(100)
    expect([platform.open, here.open]).toEqual([0, 0])
  })

  test('nobody is there: said as such, and not in the name of the app', async () => {
    const ask = () => fetch(`${through()}/preview/x`).then((res) => [res.status, res.headers.get(NOT_REACHED_HEADER), res.headers.get('x-nexgile-preview')])
    isDeaf = true
    expect(await ask()).toEqual([502, '1', null])
    isDeaf = false
    isAway = true
    expect(await ask()).toEqual([503, '1', null])
    isAway = false
    expect((await fetch(`${through().replace(MACHINE, Bun.randomUUIDv7())}/preview/x`)).status).toBe(503)
  })

  test('only the ways to a runner are there', async () => {
    const base = through()
    const { origin } = new URL(base)
    answer = reply('200 OK\r\ncontent-length: 0')
    requests.length = 0
    for (const url of [`${origin}/`, `${origin}/preview/x`, base.replace(/\/[A-Za-z0-9_-]{32}\//, `/${'A'.repeat(32)}/`) + '/preview/x', `${base}/`, `${base}/preview`, `${base}/previews/x`, `${base}/preview/../metrics`, `${base}/admin`]) expect([url.slice(origin.length), (await fetch(url)).status]).toEqual([url.slice(origin.length), 404])
    expect(requests).toEqual([])
  })
})

describe('a WebSocket of an app', () => {
  const open = (base: string, path: string, protocols?: string[]) => {
    const socket = new WebSocket(`${base.replace(/^http/, 'ws')}/preview${path}`, { headers: { cookie: 'a=1', 'x-nexgile-preview-token': 'word' }, ...(protocols && { protocols }) } as never)
    socket.binaryType = 'arraybuffer'
    const heard: unknown[] = []
    const over = Promise.withResolvers<[number, string]>()
    socket.addEventListener('message', ({ data }) => void heard.push(data))
    socket.addEventListener('close', ({ code, reason }) => over.resolve([code, reason]))
    const isOpen = new Promise<boolean>((resolve) => (socket.addEventListener('open', () => resolve(true)), socket.addEventListener('close', () => resolve(false))))
    return { socket, heard, over: over.promise, isOpen }
  }
  const until = async (is: () => boolean) => {
    for (let i = 0; i < 300 && !is(); i++) await Bun.sleep(10)
    expect(is()).toBe(true)
  }
  let before: number
  beforeAll(() => ((before = port), void (port = sockets.port!)))
  afterAll(() => void (port = before))

  test('is the same through a machine: its path, its headers, its subprotocol, every kind of message, and its end', async () => {
    for (const base of [direct(), through()]) {
      const { socket, heard, over, isOpen } = open(base, '/hmr?token=%2F', ['one', 'two'])
      expect(await isOpen).toBe(true)
      expect(socket.protocol).toBe('two')
      const large = new Uint8Array(3_000_000).fill(7)
      for (const message of ['a', '', 'ü€', new Uint8Array([0, 255]), new Uint8Array(0), large]) socket.send(message)
      await until(() => heard.length === 7)
      expect(heard.slice(0, 4)).toEqual(['/preview/hmr?token=%2F a=1 word', 'a', '', 'ü€'])
      expect([new Uint8Array(heard[4] as ArrayBuffer), (heard[5] as ArrayBuffer).byteLength, Buffer.from(heard[6] as ArrayBuffer).equals(Buffer.from(large))]).toEqual([new Uint8Array([0, 255]), 0, true])
      socket.send('close')
      expect(await over).toEqual([4321, 'as the app wants'])
    }
    await until(() => platform.open === 0 && here.open === 0)
  })

  test('without a subprotocol there is none, and the app hears how the visitor went', async () => {
    const { socket, heard, isOpen } = open(through(), '/ws')
    expect(await isOpen).toBe(true)
    expect(socket.protocol).toBe('')
    await until(() => heard.length === 1)
    closes.length = 0
    socket.close(3001, 'done')
    await until(() => closes.length === 1)
    expect(closes).toEqual([[3001, 'done']])
  })

  test('an app without one, and a runner that is not there, open nothing', async () => {
    expect(await open(through(), '/none').isOpen).toBe(false)
    isDeaf = true
    expect(await open(through(), '/ws').isOpen).toBe(false)
    isDeaf = false
    isAway = true
    expect(await open(through(), '/ws').isOpen).toBe(false)
    isAway = false
    await until(() => platform.open === 0 && here.open === 0)
  })
})
