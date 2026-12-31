/**
 * SHW-1: the runner's part of preview addresses (`previews.ts`), on the runner's own RPC server, with apps of this test in
 * place of dev servers in sandboxes: which tokens open which port, what an app gets of a visitor's request and what goes
 * back, WebSockets, limits, the end with the chat, and `previews:describe`.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose'
import {
  PREVIEW_CALL_PREFIX, PREVIEW_CALL_PROBLEM_STATUS, PREVIEW_CALL_RESULT_HEADER, PREVIEW_CALL_TOKEN_HEADER, PREVIEW_CALL_TOKEN_TYP, PREVIEW_CALL_WITHOUT_HEADER,
  type PreviewCallProblem,
} from '@nexgile/platform-client/internal'
import type { PortRouterOrder, PortRouterOutcome } from '@nexgile/server-core/dev-servers/port-router'
import { WsRpcServer } from '@nexgile/server-core/transport'
import { resetDisabledFeatures, setDisabledFeatures } from '../disabled-features.ts'
import type { RunnerEventEntry } from '../events-outbox.ts'
import type { JwksCache } from '../jwks.ts'
import { clearSecretValues, setLogWriters } from '../log.ts'
import { appHeaders, createRunnerPreviews, previewPath, previewTokenVerifier, type RunnerPreviews, type RunnerPreviewsOptions } from '../previews.ts'

const ORG = randomUUID()
const WS = randomUUID()
const RUNNER = randomUUID()
const PREVIEW = randomUUID()
const ISSUER = 'https://platform.example.test'
const CHAT = 'chat-one'
const OTHER_CHAT = 'chat-two'

let lines: string[] = []
let restoreLog: () => void
let keys: Awaited<ReturnType<typeof generateKeyPair>>
let stranger: Awaited<ReturnType<typeof generateKeyPair>>
let jwks: JwksCache
let refetched = 0
/** What the last requests looked like when they came to the app. */
let seen: Array<{ method: string; path: string; headers: Record<string, string> }> = []
let app: ReturnType<typeof Bun.serve>
let held: Array<() => void> = []
const close: Array<() => void> = []

beforeAll(async () => {
  restoreLog = setLogWriters({ debug: l => lines.push(l), info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
  keys = await generateKeyPair('EdDSA', { extractable: true })
  stranger = await generateKeyPair('EdDSA', { extractable: true })
  const set = createLocalJWKSet({ keys: [{ ...(await exportJWK(keys.publicKey)), kid: 'one', alg: 'EdDSA', use: 'sig' }] })
  jwks = { keySet: async () => set, refetchForUnknownKid: async () => { refetched++; return set } } as unknown as JwksCache
  app = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 60,
    maxRequestBodySize: 1024 * 1024 * 1024,
    async fetch(req, server) {
      const url = new URL(req.url)
      seen.push({ method: req.method, path: url.pathname + url.search, headers: Object.fromEntries(req.headers) })
      if (req.headers.get('upgrade') === 'websocket') return server.upgrade(req, { data: undefined }) ? undefined : new Response('no', { status: 400 })
      if (url.pathname === '/echo') return new Response(req.body, { headers: { 'x-length': req.headers.get('content-length') ?? 'none' } })
      if (url.pathname === '/count') {
        let bytes = 0
        for await (const chunk of req.body ?? []) bytes += (chunk as Uint8Array).length
        return new Response(String(bytes))
      }
      if (url.pathname === '/cookies') return new Response('ok', { headers: [['Set-Cookie', 'a=1'], ['Set-Cookie', 'b=2; Path=/x'], [PREVIEW_CALL_RESULT_HEADER, 'no_listener'], [`${PREVIEW_CALL_RESULT_HEADER}-token`, 'x']] })
      if (url.pathname === '/away') return new Response(null, { status: 302, headers: { Location: 'http://localhost:5173/next' } })
      if (url.pathname === '/hold') return new Promise<Response>(resolve => held.push(() => resolve(new Response('held'))))
      if (url.pathname === '/events') return new Response(new ReadableStream({ start: c => c.enqueue(new TextEncoder().encode('data: 1\n\n')) }), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } })
      if (url.pathname === '/big') return new Response(new Uint8Array(Number(url.searchParams.get('n'))).fill(7))
      return new Response(`hello ${url.pathname}`)
    },
    websocket: { message: (ws, message) => { ws.send(message) } },
  })
})
afterAll(() => { restoreLog(); clearSecretValues(); app.stop(true) })
afterEach(() => {
  for (const go of held.splice(0)) go()
  for (const end of close.splice(0)) end()
  resetDisabledFeatures()
  seen = []
  lines = []
})

interface TokenChange {
  claims?: Record<string, unknown>
  typ?: string
  key?: CryptoKey
  kid?: string
  seconds?: number
  issued?: number
}

function token(change: TokenChange = {}): Promise<string> {
  const at = Math.floor(Date.now() / 1000) + (change.issued ?? 0)
  const claims = { iss: ISSUER, aud: `nexgile-runner:${WS}`, sub: PREVIEW, org: ORG, ws: WS, rid: RUNNER, scope: 'preview', port: 5173, owner: CHAT, chat: CHAT, jti: randomUUID(), iat: at, exp: at + (change.seconds ?? 60), ...change.claims }
  return new SignJWT(claims).setProtectedHeader({ alg: 'EdDSA', typ: change.typ ?? PREVIEW_CALL_TOKEN_TYP, kid: change.kid ?? 'one' }).sign(change.key ?? keys.privateKey)
}

/** A router over apps of this test: owner and port → the real port of a server here. */
function router(served: Array<{ owner: string; port: number; at: number }>) {
  const asked: Array<PortRouterOrder & { port: number }> = []
  return {
    asked,
    attempt: async (port: number, order: PortRouterOrder = {}): Promise<PortRouterOutcome> => {
      asked.push({ port, ...order })
      const found = served.find(s => s.port === port && (order.onlyOwner === undefined || s.owner === order.onlyOwner))
      if (!found) return { result: 'no_listener' }
      const stream = net.connect(found.at, '127.0.0.1')
      stream.on('error', () => undefined)
      await new Promise(resolve => stream.once('connect', resolve))
      return { result: 'ok', stream, owner: found.owner }
    },
  }
}

interface World { base: string; previews: RunnerPreviews; asked: ReturnType<typeof router>['asked']; used: () => number; events: RunnerEventEntry[]; chats: Set<string> }

async function start(options: Partial<RunnerPreviewsOptions> & { served?: Parameters<typeof router>[0] } = {}): Promise<World> {
  const { served = [{ owner: CHAT, port: 5173, at: app.port! }], ...more } = options
  const ports = router(served)
  let used = 0
  const events: RunnerEventEntry[] = []
  const chats = new Set([CHAT, OTHER_CHAT])
  const previews = createRunnerPreviews({
    verify: previewTokenVerifier({ jwks, issuer: ISSUER, workspaceId: WS, runnerId: RUNNER }),
    ports: { ...ports, ports: async () => served.map(({ owner, port }) => ({ owner, port, terminalId: `t-${port}` })) },
    chatExists: id => chats.has(id),
    chatTitle: id => (id === CHAT ? 'Order page' : undefined),
    used: () => { used++ },
    emit: list => { events.push(...list) },
    ...more,
  })
  const server = new WsRpcServer({
    requireAuth: true,
    validateToken: async t => t === 'rpc',
    verifyUpgrade: req => req.headers.origin === undefined,
    httpHandler: (req, res) => {
      if (previews.request(req, res)) return
      res.writeHead(426)
      res.end('Upgrade Required')
    },
    takeUpgrade: (req, socket, head) => previews.upgrade(req, socket, head),
  })
  await server.listen()
  close.push(() => server.close())
  return { base: `127.0.0.1:${server.port}`, previews, asked: ports.asked, used: () => used, events, chats }
}

async function call(w: World, path: string, init: RequestInit & { token?: string | null } = {}): Promise<Response> {
  const { token: given, ...rest } = init
  const headers = new Headers(rest.headers)
  if (given !== null) headers.set(PREVIEW_CALL_TOKEN_HEADER, given ?? await token())
  return fetch(`http://${w.base}${PREVIEW_CALL_PREFIX}${path}`, { redirect: 'manual', decompress: false, ...rest, headers })
}

const problemOf = async (res: Response): Promise<unknown> => {
  expect(await res.text()).toBe('')
  const why = res.headers.get(PREVIEW_CALL_RESULT_HEADER) as PreviewCallProblem
  expect(res.status).toBe(PREVIEW_CALL_PROBLEM_STATUS[why])
  return why
}

function socket(w: World, path: string, headers: Record<string, string>, protocols?: string[]): Promise<{ ws: WebSocket; next(): Promise<unknown>; closed: Promise<number> } | 'refused'> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://${w.base}${PREVIEW_CALL_PREFIX}${path}`, { headers, ...(protocols ? { protocols } : {}) } as never)
    ws.binaryType = 'arraybuffer'
    const waiting: Array<(value: unknown) => void> = []
    const come: unknown[] = []
    ws.onmessage = (e) => { const take = waiting.shift(); if (take) take(e.data); else come.push(e.data) }
    let opened = false
    let ended: (code: number) => void
    const closed = new Promise<number>((done) => { ended = done })
    ws.onopen = () => { opened = true; resolve({ ws, closed, next: () => (come.length ? Promise.resolve(come.shift()) : new Promise(done => waiting.push(done))) }) }
    ws.onclose = (e) => { ended(e.code); if (!opened) resolve('refused') }
    ws.onerror = () => undefined
  })
}

describe('which requests go to an app', () => {
  it('the port that the token names, of the app that it names', async () => {
    const w = await start()
    const res = await call(w, '/src/main.ts?t=1&u=%2F')
    expect(await res.text()).toBe('hello /src/main.ts')
    expect(res.status).toBe(200)
    expect(res.headers.get(PREVIEW_CALL_RESULT_HEADER)).toBe('app')
    expect(seen).toHaveLength(1)
    expect(seen[0]!.path).toBe('/src/main.ts?t=1&u=%2F')
    expect(w.asked).toEqual([{ port: 5173, onlyOwner: CHAT, attemptMs: 10_000 }])
    expect(w.used()).toBe(1)
  })

  it('no token, a wrong one, and each claim that does not fit: refused, and the app hears nothing', async () => {
    const w = await start()
    const wrong: Array<[string, string | null]> = [
      ['none', null],
      ['no token', 'abc'],
      ['very long', 'a'.repeat(5000)],
      ['another key', await token({ key: stranger.privateKey })],
      ['a person\'s token', await token({ typ: 'nexgile-runner-access+jwt' })],
      ['a service\'s token', await token({ typ: 'nexgile-platform-call+jwt' })],
      ['another workspace', await token({ claims: { ws: randomUUID() } })],
      ['another audience', await token({ claims: { aud: `nexgile-runner:${randomUUID()}` } })],
      ['another runner', await token({ claims: { rid: randomUUID() } })],
      ['another issuer', await token({ claims: { iss: 'https://else.example.test' } })],
      ['ended', await token({ issued: -200 })],
      ['too long a life', await token({ seconds: 3600 })],
      ['from the future', await token({ issued: 300 })],
      ['another scope', await token({ claims: { scope: 'rpc' } })],
      ['a low port', await token({ claims: { port: 80 } })],
      ['no port', await token({ claims: { port: undefined } })],
      ['no owner', await token({ claims: { owner: undefined } })],
      ['one claim more', await token({ claims: { visitor: 'x' } })],
    ]
    for (const [name, value] of wrong) expect([name, await problemOf(await call(w, '/', { token: value }))]).toEqual([name, 'refused'])
    expect(seen).toEqual([])
    expect(w.asked).toEqual([])
    expect(w.used()).toBe(0)
    // A key that is not known is asked for once more
    refetched = 0
    expect(await problemOf(await call(w, '/', { token: await token({ kid: 'two' }) }))).toBe('refused')
    expect(refetched).toBe(1)
  })

  it('a token is good until it ends, also when it was seen before', async () => {
    let at = Date.now()
    const verify = previewTokenVerifier({ jwks, issuer: ISSUER, workspaceId: WS, runnerId: RUNNER, now: () => at })
    const good = await token()
    expect((await verify(good))?.port).toBe(5173)
    expect((await verify(good))?.port).toBe(5173)
    at += 95_000
    expect(await verify(good)).toBeNull()
    expect(await verify(good)).toBeNull()
  })

  it('without a platform\'s keys nothing opens', async () => {
    const w = await start({ verify: null })
    expect(await problemOf(await call(w, '/'))).toBe('refused')
  })

  it('only paths below the prefix; the rest is answered as before, and the RPC server works beside it', async () => {
    const w = await start()
    for (const path of ['/', '/ready', '/previewx/a', '/preview', '/preview?x=1']) {
      const res = await fetch(`http://${w.base}${path}`, { headers: { [PREVIEW_CALL_TOKEN_HEADER]: await token() } })
      expect([path, res.status, await res.text()]).toEqual([path, 426, 'Upgrade Required'])
    }
    expect(previewPath('/preview/')).toBe('/')
    expect(previewPath('/preview//x')).toBe('//x')
    expect(previewPath(undefined)).toBeNull()
    const rpc = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`ws://${w.base}/`)
      ws.onopen = () => ws.send(JSON.stringify({ id: '1', type: 'handshake', protocolVersion: '1.0', token: 'wrong' }))
      ws.onclose = e => resolve(e.code)
    })
    expect(rpc).toBe(4005)
    // An upgrade with an Origin is refused as before
    expect(await new Promise<string>((resolve) => { const ws = new WebSocket(`ws://${w.base}/`, { headers: { Origin: 'https://x.test' } } as never); ws.onopen = () => resolve('open'); ws.onclose = () => resolve('refused') })).toBe('refused')
  })

  it('the switch of the organisation, a runner that is not ready, a chat that is gone', async () => {
    let ready = false
    const w = await start({ ready: () => ready })
    expect(await problemOf(await call(w, '/'))).toBe('busy')
    ready = true
    setDisabledFeatures(['cloud.previews'])
    expect(await problemOf(await call(w, '/'))).toBe('off')
    setDisabledFeatures([])
    expect((await call(w, '/')).status).toBe(200)
    w.chats.delete(CHAT)
    expect(await problemOf(await call(w, '/'))).toBe('thread_ended')
    expect(seen).toHaveLength(1)
  })

  it('nothing listens there, or only another chat\'s app: no_listener', async () => {
    const w = await start({ served: [{ owner: OTHER_CHAT, port: 5173, at: app.port! }] })
    expect(await problemOf(await call(w, '/'))).toBe('no_listener')
    expect(seen).toEqual([])
  })

  it('an app that closes without an answer: no_answer; one that answers half: a cut answer, not a short one', async () => {
    const rude = net.createServer(s => s.on('data', (data) => { if (String(data).includes('/half')) s.write('HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\nabc'); s.end() }))
    await new Promise<void>(resolve => rude.listen(0, '127.0.0.1', resolve))
    close.push(() => rude.close())
    const w = await start({ served: [{ owner: CHAT, port: 5173, at: (rude.address() as net.AddressInfo).port }] })
    expect(await problemOf(await call(w, '/'))).toBe('no_answer')
    const half = await call(w, '/half')
    expect(half.status).toBe(200)
    await expect(half.arrayBuffer()).rejects.toThrow()
  })
})

describe('what the app gets, and what goes back', () => {
  it('the visitor\'s headers with the host the app knows; never the token, nor what the way between added', async () => {
    const w = await start()
    await call(w, '/', { headers: { Cookie: 'a=1; b=2', 'X-Own': 'yes', Origin: 'http://localhost:5173', 'X-Forwarded-Host': 'brave-otter-41.preview.test', [PREVIEW_CALL_WITHOUT_HEADER]: 'user-agent, accept', traceparent: '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01' } })
    const { headers } = seen[0]!
    expect(headers).toMatchObject({ host: 'localhost:5173', cookie: 'a=1; b=2', 'x-own': 'yes', origin: 'http://localhost:5173', 'x-forwarded-host': 'brave-otter-41.preview.test', connection: 'close' })
    for (const name of [PREVIEW_CALL_TOKEN_HEADER, PREVIEW_CALL_WITHOUT_HEADER, 'user-agent', 'accept', 'traceparent']) expect(headers).not.toHaveProperty(name)
    expect(appHeaders({ rawHeaders: ['Host', 'x', 'A', '1'], headers: { host: 'x', a: '1' } }, 3000)).toEqual([['Host', 'localhost:3000'], ['A', '1']])
  })

  it('bodies of every kind: with a length, in chunks, none', async () => {
    const w = await start()
    const body = randomBytes(300_000)
    const sent = await call(w, '/echo', { method: 'POST', body })
    expect(Buffer.from(await sent.arrayBuffer()).equals(body)).toBe(true)
    expect(sent.headers.get('x-length')).toBe('300000')
    const streamed = await call(w, '/echo', { method: 'PUT', body: new ReadableStream({ start(c) { c.enqueue(new Uint8Array([1, 2])); c.enqueue(new Uint8Array([3])); c.close() } }) })
    expect([...new Uint8Array(await streamed.arrayBuffer())]).toEqual([1, 2, 3])
    expect((await call(w, '/x', { method: 'DELETE' })).status).toBe(200)
    expect((await call(w, '/x', { method: 'HEAD' })).status).toBe(200)
    expect(seen.map(s => s.method)).toEqual(['POST', 'PUT', 'DELETE', 'HEAD'])
  })

  it('a large upload and a large download go through without being kept here', async () => {
    const w = await start()
    const size = 64 * 1024 * 1024
    let made = 0
    const up = await call(w, '/count', { method: 'POST', body: new ReadableStream({ pull(c) { if (made >= size) return c.close(); c.enqueue(new Uint8Array(1024 * 1024)); made += 1024 * 1024 } }) })
    expect(await up.text()).toBe(String(size))
    const down = await call(w, `/big?n=${size}`)
    let got = 0
    for await (const chunk of down.body!) got += chunk.length
    expect(got).toBe(size)
  })

  it('redirects and cookies as the app wrote them; its own headers of our name are taken away', async () => {
    const w = await start()
    const away = await call(w, '/away')
    expect([away.status, away.headers.get('location')]).toEqual([302, 'http://localhost:5173/next'])
    const cookies = await call(w, '/cookies')
    expect(cookies.headers.getSetCookie()).toEqual(['a=1', 'b=2; Path=/x'])
    expect(cookies.headers.get(PREVIEW_CALL_RESULT_HEADER)).toBe('app')
    expect(cookies.headers.has(`${PREVIEW_CALL_RESULT_HEADER}-token`)).toBe(false)
  })

  it('logs and counts say which preview, port and result, never a path, a header or a token', async () => {
    const w = await start()
    const good = await token()
    await call(w, '/secret-path?key=geheim', { token: good, headers: { 'X-Own': 'my-header' } })
    const line = lines.find(l => l.includes('preview.call'))!
    expect(JSON.parse(line.slice(line.indexOf('{')))).toMatchObject({ kind: 'http', result: 'app', preview: PREVIEW, port: 5173, status: 200 })
    for (const word of ['secret-path', 'geheim', 'my-header', good]) expect(lines.join('\n')).not.toContain(word)
  })
})

describe('WebSockets', () => {
  it('text, bytes, a protocol, a close code: as they are', async () => {
    const w = await start()
    const one = await socket(w, '/hmr?token=1', { [PREVIEW_CALL_TOKEN_HEADER]: await token(), Origin: 'http://localhost:5173' }, ['vite-hmr'])
    if (one === 'refused') throw new Error('refused')
    expect(one.ws.protocol).toBe('vite-hmr')
    one.ws.send('hello')
    expect(await one.next()).toBe('hello')
    const bytes = randomBytes(2_000_000)
    one.ws.send(bytes)
    expect(Buffer.from(await one.next() as ArrayBuffer).equals(bytes)).toBe(true)
    expect(seen[0]).toMatchObject({ path: '/hmr?token=1', headers: { host: 'localhost:5173', origin: 'http://localhost:5173', upgrade: 'websocket' } })
    expect(seen[0]!.headers).not.toHaveProperty(PREVIEW_CALL_TOKEN_HEADER)
    expect(w.previews.open()).toEqual({ short: 0, long: 1 })
    one.ws.close(4001, 'bye')
    expect(await one.closed).toBe(4001)
    for (let i = 0; i < 50 && w.previews.open().long > 0; i++) await Bun.sleep(10)
    expect(w.previews.open()).toEqual({ short: 0, long: 0 })
  })

  it('a wrong token, a port without an app and a chat that is gone: refused, and the app hears nothing', async () => {
    const w = await start()
    expect(await socket(w, '/', { [PREVIEW_CALL_TOKEN_HEADER]: await token({ claims: { ws: randomUUID() } }) })).toBe('refused')
    expect(await socket(w, '/', {})).toBe('refused')
    expect(await socket(w, '/', { [PREVIEW_CALL_TOKEN_HEADER]: await token({ claims: { port: 5174 } }) })).toBe('refused')
    w.chats.delete(CHAT)
    expect(await socket(w, '/', { [PREVIEW_CALL_TOKEN_HEADER]: await token() })).toBe('refused')
    expect(seen).toEqual([])
    expect(w.previews.open()).toEqual({ short: 0, long: 0 })
  })
})

describe('limits', () => {
  it('plain requests wait for their turn, and one that waits too long is told so', async () => {
    const w = await start({ limits: { short: 2, waiting: 2, waitMs: 60 } })
    const good = await token()
    const first = [call(w, '/hold', { token: good }), call(w, '/hold', { token: good })]
    for (let i = 0; i < 100 && held.length < 2; i++) await Bun.sleep(5)
    expect(held).toHaveLength(2)
    expect(await problemOf(await call(w, '/late', { token: good }))).toBe('busy')
    const waits = [call(w, '/a', { token: good }), call(w, '/b', { token: good })]
    await Bun.sleep(20)
    expect(await problemOf(await call(w, '/over', { token: good }))).toBe('busy')
    for (const go of held.splice(0)) go()
    expect((await Promise.all([...first, ...waits])).map(r => r.status)).toEqual([200, 200, 200, 200])
    expect(seen.map(s => s.path).sort()).toEqual(['/a', '/b', '/hold', '/hold'])
    expect(w.previews.open()).toEqual({ short: 0, long: 0 })
  })

  it('200 requests at once are all answered', async () => {
    const w = await start()
    const good = await token()
    const all = await Promise.all(Array.from({ length: 200 }, async (_, i) => (await call(w, `/pic/${i}`, { token: good })).text()))
    expect(all).toEqual(Array.from({ length: 200 }, (_, i) => `hello /pic/${i}`))
  })

  it('event streams and WebSockets hold no turn of the plain requests; one too many is refused', async () => {
    const w = await start({ limits: { short: 1, long: 2, waitMs: 100 } })
    const good = await token()
    const events = await call(w, '/events', { token: good })
    const reader = events.body!.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('data: 1\n\n')
    expect(w.previews.open()).toEqual({ short: 0, long: 1 })
    expect((await call(w, '/', { token: good })).status).toBe(200)
    const one = await socket(w, '/', { [PREVIEW_CALL_TOKEN_HEADER]: good })
    expect(one).not.toBe('refused')
    expect(await socket(w, '/', { [PREVIEW_CALL_TOKEN_HEADER]: good })).toBe('refused')
    await reader.cancel()
    for (let i = 0; i < 100 && w.previews.open().long > 1; i++) await Bun.sleep(10)
    expect(w.previews.open()).toEqual({ short: 0, long: 1 })
    if (one !== 'refused') one.ws.close()
  })

  it('a visitor who goes away frees the turn', async () => {
    const w = await start({ limits: { short: 1, waitMs: 1000 } })
    const good = await token()
    const away = new AbortController()
    const gone = call(w, '/hold', { token: good, signal: away.signal }).catch(() => 'gone')
    for (let i = 0; i < 100 && held.length < 1; i++) await Bun.sleep(5)
    away.abort()
    expect(await gone).toBe('gone')
    expect((await call(w, '/next', { token: good })).status).toBe(200)
  })
})

describe('previews:describe and the end of a chat', () => {
  const THREAD_APP = 'thread-app-t1'

  it('the chat\'s own app, then its thread\'s, then whichever answers', async () => {
    const at = app.port!
    const threadOfChat = (id: string) => (id === OTHER_CHAT ? { threadId: 't1' } : undefined)
    const chatOfThread = (id: string) => (id === 't1' ? OTHER_CHAT : undefined)
    const commandOf = (owner: string) => (owner === CHAT ? 'npm run dev' : null)
    const w = await start({ threadOfChat, chatOfThread, commandOf, served: [{ owner: CHAT, port: 5173, at }, { owner: THREAD_APP, port: 5173, at }, { owner: 'project-run-p1', port: 4000, at }] })
    expect(await w.previews.describe({ port: 5173, sessionId: CHAT })).toEqual({ state: 'app', owner: CHAT, chat: CHAT, title: 'Order page', command: 'npm run dev' })
    expect(await w.previews.describe({ port: 5173, sessionId: OTHER_CHAT })).toEqual({ state: 'app', owner: THREAD_APP, chat: OTHER_CHAT, title: null, command: null })
    expect(await w.previews.describe({ port: 4000, sessionId: CHAT })).toEqual({ state: 'app', owner: 'project-run-p1', chat: null, title: null, command: null })
    expect(await w.previews.describe({ port: 5173 })).toMatchObject({ state: 'app', owner: CHAT })
    expect(await w.previews.describe({ port: 9100 })).toEqual({ state: 'no_listener' })
    expect(await w.previews.describe({ port: 5173, sessionId: 'never' })).toEqual({ state: 'unknown_chat' })
  })

  it('a chat whose app was shared is told of once when it is deleted, also after a restart', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'previews-'))
    close.push(() => rmSync(folder, { recursive: true, force: true }))
    const chatsFile = join(folder, 'preview-chats.json')
    const w = await start({ chatsFile })
    await w.previews.describe({ port: 5173, sessionId: CHAT })
    expect(JSON.parse(readFileSync(chatsFile, 'utf8'))).toEqual([CHAT])
    const later = await start({ chatsFile })
    later.previews.chatDeleted(OTHER_CHAT)
    expect(later.events).toEqual([])
    later.previews.chatDeleted(CHAT)
    later.previews.chatDeleted(CHAT)
    expect(later.events).toHaveLength(1)
    expect(later.events[0]).toMatchObject({ type: 'session.deleted', sessionId: CHAT, data: {} })
    expect(JSON.parse(readFileSync(chatsFile, 'utf8'))).toEqual([])
  })

  it('a disk that takes no file, as a full one, keeps nobody from an address, and the deletion is told all the same', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'previews-'))
    close.push(() => rmSync(folder, { recursive: true, force: true }))
    writeFileSync(join(folder, 'a-file'), '')
    const w = await start({ chatsFile: join(folder, 'a-file', 'preview-chats.json') })
    expect(await w.previews.describe({ port: 5173, sessionId: CHAT })).toMatchObject({ state: 'app', chat: CHAT })
    w.previews.chatDeleted(CHAT)
    expect(w.events).toHaveLength(1)
  })
})
