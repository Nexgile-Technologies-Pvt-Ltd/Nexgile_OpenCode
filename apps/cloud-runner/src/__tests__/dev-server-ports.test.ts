/**
 * RUN-17 step 4: how the runner's browser reaches the workspace's dev servers (`dev-server-ports.ts`, and the
 * browser proxy of `browser.ts` with a port router).
 *
 * A stand-in router hands out streams to local TCP servers by port, so the proxy's side is checked without
 * sandboxes: `localhost`, `127.0.0.1` and `[::1]` on any port go to the router, never to the runner itself (C13:
 * the proxy's own port and 9100 give the "nothing listens" page, A4); other loopback names stay refused (C20); a
 * chat's proxy user names its session for the router (C14), a wrong password or an unknown user gets 407; a request
 * from another origin gets the same page and never reaches the router (C12); the page's English is en.json's (C18);
 * refusals are logged once a minute with port, reason and session only, and every attempt as a debug line (C15).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import { BrowserMetrics } from '@nexgile/browser-host'
import type { PortRouter } from '@nexgile/server-core/dev-servers/port-router'
import { startEgressProxy } from '@nexgile/shared/sandbox/egress-proxy'
import { setTryOutBrowsing } from '@nexgile/server-core/browser/try-out-sessions'
import { lineIn } from './helpers/line-in.ts'
import { startRunnerBrowserNetwork, type RunnerBrowserNetwork } from '../browser.ts'
import type { RunnerBrowserConfig } from '../config.ts'
import {
  BrowserProxyUsers, commandDevServerRoute, createRunnerPortRouter, DEV_SERVER_HOSTS, devServerRoute, devServerScreen, fromAnotherOrigin, isDevServerHost,
  isLoopbackAddress, NOTHING_LISTENS_ENGLISH, NOTHING_LISTENS_KEY, nothingListensPage, nothingListensText, refusalLog, REFUSAL_LOG_EVERY_MS,
} from '../dev-server-ports.ts'
import { clearSecretValues, setLogWriters } from '../log.ts'

let lines: string[] = []
let restoreLog: () => void
beforeAll(() => { restoreLog = setLogWriters({ debug: l => lines.push(l), info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) }) })
afterAll(() => { restoreLog(); clearSecretValues() })
beforeEach(() => { lines = [] })

const events = (name: string) => lines.filter(line => line.includes(` ${name} `)).map(line => JSON.parse(line.slice(line.indexOf('{'))) as Record<string, unknown>)

// -- A stand-in router: local TCP servers by port ------------------------------------------------------------

interface DevServer { port: number; requests: string[]; close(): void }

async function devServer(text: string): Promise<DevServer> {
  const requests: string[] = []
  const server = net.createServer((socket) => {
    let data = ''
    socket.on('error', () => socket.destroy())
    socket.on('data', (chunk: Buffer) => {
      data += chunk.toString('latin1')
      if (!data.includes('\r\n\r\n')) return
      requests.push(data)
      socket.end(`HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`)
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return { port: (server.address() as net.AddressInfo).port, requests, close: () => server.close() }
}

/** Ports the "sandboxes" serve: port asked → the local server's real port. */
function fakeRouter(served: Map<number, number>) {
  const asked: Array<{ port: number; preferOwner: string | null; onlyOwner?: string }> = []
  const router: PortRouter = {
    connect: async (port, options = {}) => {
      asked.push({ port, preferOwner: options.preferOwner ?? null, ...(options.onlyOwner ? { onlyOwner: options.onlyOwner } : {}) })
      const real = served.get(port)
      if (!real) return null
      const socket = net.connect(real, '127.0.0.1')
      await new Promise<void>(resolve => socket.once('connect', () => resolve()))
      return socket as Duplex
    },
    answers: async port => served.has(port),
    listening: async port => served.has(port),
  }
  return { router, asked }
}

const DEV_BROWSER: RunnerBrowserConfig = { mode: 'allowlist', gateway: null, browsePort: 3129 }

const open: RunnerBrowserNetwork[] = []
afterEach(async () => {
  for (const network of open.splice(0)) await network.close()
})

async function networkWith(router: PortRouter | undefined): Promise<RunnerBrowserNetwork> {
  const network = await startRunnerBrowserNetwork({ runnerMode: 'dev', browser: DEV_BROWSER, allowedDomains: 'shop.test', metrics: new BrowserMetrics(), ...(router ? { ports: router } : {}), lookup: async () => [] })
  open.push(network)
  return network
}

function basic(user: string, password: string): string {
  return `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`
}

/** A raw request through the browser proxy (Bun's http client would connect to a loopback URL's host itself). */
function viaProxy(network: RunnerBrowserNetwork, text: string): Promise<string> {
  return new Promise((resolve) => {
    const socket = net.connect(network.proxyPort!, '127.0.0.1')
    let out = ''
    const timer = setTimeout(() => { socket.destroy(); resolve(out) }, 3000)
    socket.on('connect', () => socket.write(text))
    socket.on('data', (d: Buffer) => {
      out += d.toString('latin1')
      const end = out.indexOf('\r\n\r\n')
      const length = /content-length: (\d+)/i.exec(out)
      // a chunked answer (the proxy's own 407, which Bun 1.4 keeps the connection open after, as Node does) ends with its last chunk
      const chunked = /transfer-encoding: chunked/i.test(out.slice(0, end)) && out.endsWith('\r\n0\r\n\r\n')
      if (end !== -1 && ((length && out.length - end - 4 >= Number(length[1])) || chunked)) {
        clearTimeout(timer)
        socket.destroy()
        resolve(out)
      }
    })
    socket.on('close', () => { clearTimeout(timer); resolve(out) })
    socket.on('error', () => undefined)
  })
}

const getText = (url: string, auth: string, headers = '') => `GET ${url} HTTP/1.1\r\nHost: ${new URL(url).host}\r\nProxy-Authorization: ${auth}\r\n${headers}\r\n`

describe('the page a free port gives (C18)', () => {
  it('says the en.json English, with the port, and the same for every refusal', () => {
    const en = JSON.parse(readFileSync(join(import.meta.dir, '../../../../packages/shared/src/i18n/locales/en.json'), 'utf8')) as Record<string, string>
    expect(en[NOTHING_LISTENS_KEY]).toBe(NOTHING_LISTENS_ENGLISH)
    expect(nothingListensText(5173)).toBe('Nothing in this workspace\'s dev servers listens on port 5173.')
    const page = nothingListensPage(9100)
    expect(page).toMatchObject({ status: 502, reason: 'no_listener', contentType: 'text/html; charset=utf-8' })
    expect(page.body).toContain('Nothing in this workspace&#39;s dev servers listens on port 9100.')
  })
})

describe('the names and the origin rule', () => {
  it('reaches dev servers at localhost, 127.0.0.1 and [::1] only', () => {
    expect([...DEV_SERVER_HOSTS]).toEqual(['localhost', '127.0.0.1', '::1'])
    for (const host of ['localhost', 'LOCALHOST', '127.0.0.1', '::1', '[::1]']) expect(isDevServerHost(host)).toBe(true)
    for (const host of ['app.localhost', '127.0.0.2', '0.0.0.0', '127.1', 'localhost.example', '::ffff:127.0.0.1', '']) expect(isDevServerHost(host)).toBe(false)
    expect(isLoopbackAddress('http://localhost:5173/x')).toBe(true)
    expect(isLoopbackAddress('https://[::1]:8443')).toBe(true)
    for (const value of ['null', 'file:///x', 'ws://localhost:1', 'https://example.com', 'http://127.0.0.2', '', null, undefined]) expect(isLoopbackAddress(value)).toBe(false)
  })

  it('refuses an Origin or Referer that is not a loopback address (null too); loopback or no header passes (C12)', () => {
    expect(fromAnotherOrigin({})).toBe(false)
    expect(fromAnotherOrigin({ origin: 'http://localhost:5173' })).toBe(false)
    expect(fromAnotherOrigin({ origin: 'http://127.0.0.1:3000', referer: 'http://localhost:3000/page' })).toBe(false)
    expect(fromAnotherOrigin({ referer: '' })).toBe(false)
    expect(fromAnotherOrigin({ origin: 'https://evil.example' })).toBe(true)
    expect(fromAnotherOrigin({ origin: 'null' })).toBe(true)
    expect(fromAnotherOrigin({ referer: 'https://evil.example/attack' })).toBe(true)
    expect(fromAnotherOrigin({ origin: 'http://localhost:5173', referer: 'https://evil.example/' })).toBe(true)
  })
})

describe('the browser proxy\'s users (C14)', () => {
  it('gives each chat a user of its own, and knows its session from the proxy credential', () => {
    const users = new BrowserProxyUsers('pw')
    const a = users.userFor('session-a')
    const b = users.userFor('session-b')
    expect(a).toMatch(/^s-[0-9a-f]{18}$/)
    expect(a).not.toBe(b)
    expect(users.userFor('session-a')).toBe(a)
    expect(a).not.toContain('session')
    expect(users.check(basic(a, 'pw'))).toEqual({ ok: true, sessionId: 'session-a' })
    expect(users.check(basic('chromium', 'pw'))).toEqual({ ok: true, sessionId: null })
    for (const header of [basic(a, 'wrong'), basic('s-000000000000000000', 'pw'), basic('chromium', ''), 'Bearer x', 'Basic', 'Basic !!!', undefined]) {
      expect(users.check(header).ok).toBe(false)
    }
  })
})

describe('refusals in the log (C15)', () => {
  it('logs port, reason and session once a minute for the same three', () => {
    let now = 1_000
    const refused = refusalLog(() => now)
    refused(5173, 'no_listener', 's1')
    refused(5173, 'no_listener', 's1')
    refused(5173, 'origin', 's1')
    refused(3000, 'no_listener', null)
    now += REFUSAL_LOG_EVERY_MS
    refused(5173, 'no_listener', 's1')
    expect(events('port_router.refused')).toEqual([
      { port: 5173, reason: 'no_listener', sessionId: 's1' },
      { port: 5173, reason: 'origin', sessionId: 's1' },
      { port: 3000, reason: 'no_listener' },
      { port: 5173, reason: 'no_listener', sessionId: 's1' },
    ])
    expect(lines.find(line => line.includes('"origin"') && line.includes('port_router.refused'))).toContain('WARN')
    // Every refusal for another origin is counted, the repeated ones too (the metric's debug line)
    expect(events('port_router.connect')).toEqual([{ port: 5173, result: 'origin' }])
    refused(5173, 'origin', 's1')
    refused(5173, 'origin', 's1')
    expect(events('port_router.connect')).toEqual([1, 2, 3].map(() => ({ port: 5173, result: 'origin' })))
    // The log line: a minute after the first, once more
    expect(events('port_router.refused')).toHaveLength(5)
  })

  it('logs every router attempt at debug level with port, result and time', async () => {
    const router = createRunnerPortRouter({ inboundSockets: () => [] })
    expect(await router.connect(5173)).toBeNull()
    expect(events('port_router.connect')).toEqual([{ port: 5173, result: 'no_listener', ms: expect.any(Number), asked: 0 }])
    expect(lines[0]).toContain('DEBUG')
  })
})

describe('the route and the screen, on their own', () => {
  it('the route asks the router with the chat\'s session, and answers the page when nothing listens or another origin asks', async () => {
    const users = new BrowserProxyUsers('pw')
    const user = users.userFor('chat-1')
    const { router, asked } = fakeRouter(new Map())
    const refusals: unknown[] = []
    const route = devServerRoute({ ports: router, users, refused: (...args) => refusals.push(args) })
    expect(route.matches('localhost', 5173)).toBe(true)
    expect(route.matches('example.com', 80)).toBe(false)
    const req = (headers: Record<string, string>) => ({ headers: { 'proxy-authorization': basic(user, 'pw'), ...headers } }) as never
    expect(await route.open({ host: 'localhost', port: 5173, kind: 'http', req: req({}) })).toMatchObject({ status: 502, reason: 'no_listener' })
    expect(asked).toEqual([{ port: 5173, preferOwner: 'chat-1' }])
    expect(await route.open({ host: 'localhost', port: 5173, kind: 'http', req: req({ origin: 'https://evil.example' }) })).toMatchObject({ status: 502, reason: 'origin' })
    expect(asked).toHaveLength(1)
    // A CONNECT has no page headers: the router is asked
    await route.open({ host: '127.0.0.1', port: 443, kind: 'connect', req: req({}) })
    expect(asked.at(-1)).toEqual({ port: 443, preferOwner: 'chat-1' })
    expect(refusals).toEqual([[5173, 'no_listener', 'chat-1'], [5173, 'origin', 'chat-1'], [443, 'no_listener', 'chat-1']])
  })

  it('a chat that tries a change out reaches the application that was started for it, and no other server on that port (CWK-4)', async () => {
    const users = new BrowserProxyUsers('pw')
    const { router, asked } = fakeRouter(new Map())
    const route = devServerRoute({ ports: router, users, refused: () => {} })
    const open = (sessionId: string) => route.open({ host: 'localhost', port: 4001, kind: 'http', req: { headers: { 'proxy-authorization': basic(users.userFor(sessionId), 'pw') } } as never })
    setTryOutBrowsing('trying', { appOwner: 'thread-app-thr_1-try', folder: '/work/shop', address: 'http://localhost:4001', sites: [], production: [], made: new Map() })
    try {
      await open('trying')
      await open('another')
    } finally {
      setTryOutBrowsing('trying', undefined)
    }
    await open('trying')
    expect(asked).toEqual([
      { port: 4001, preferOwner: null, onlyOwner: 'thread-app-thr_1-try' },
      { port: 4001, preferOwner: 'another' },
      { port: 4001, preferOwner: 'trying' },
    ])
  })

  it('the screen refuses requests from other origins, and WebSockets unless the page is on a loopback address', () => {
    const refusals: unknown[] = []
    const screen = devServerScreen((...args) => refusals.push(args))
    expect(screen.applies(new URL('http://localhost:5173/'))).toBe(true)
    expect(screen.applies(new URL('http://[::1]:5173/'))).toBe(true)
    expect(screen.applies(new URL('https://example.com/'))).toBe(false)
    const facts = (over: object) => ({ url: new URL('http://localhost:5173/api'), kind: 'request' as const, headers: {}, pageUrl: 'https://example.com/', ownerSessionId: 'chat-1', ...over })
    expect(screen.answer(facts({}))).toBeNull()
    expect(screen.answer(facts({ headers: { origin: 'http://localhost:5173' } }))).toBeNull()
    expect(screen.answer(facts({ headers: { origin: 'https://example.com' } }))).toMatchObject({ status: 502, contentType: 'text/html; charset=utf-8' })
    expect(screen.answer(facts({ headers: { referer: 'https://example.com/' } }))?.body).toContain('port 5173')
    expect(screen.answer(facts({ kind: 'websocket', pageUrl: 'http://localhost:5173/' }))).toBeNull()
    expect(screen.answer(facts({ kind: 'websocket', pageUrl: 'https://example.com/' }))).not.toBeNull()
    expect(screen.answer(facts({ kind: 'websocket', pageUrl: null }))).not.toBeNull()
    expect(screen.answer(facts({ url: new URL('https://localhost/'), headers: { origin: 'null' } }))?.body).toContain('port 443')
    expect(refusals).toEqual([[5173, 'origin', 'chat-1'], [5173, 'origin', 'chat-1'], [5173, 'origin', 'chat-1'], [5173, 'origin', 'chat-1'], [443, 'origin', 'chat-1']])
  })
})

describe('the route of a command that asked for the dev servers', () => {
  // a command has a `localhost` of its own in the sandbox of Linux alone: on Windows and macOS all share the machine's
  const hasOwn = process.platform !== 'win32'

  it('asks the command\'s own sandbox, then the workspace\'s dev servers; the allow-list and the origin rule hold', async () => {
    const own = await devServer('a server the test started')
    const terminal = await devServer('the dev server')
    const folder = mkdtempSync(join(tmpdir(), 'nx-own-'))
    // The bridge of the command's own sandbox: something listens there on 4000 only
    const bridge = net.createServer((client) => {
      client.once('data', (line: Buffer) => {
        if (line.toString() !== 'PORT 4000\n') return void client.end('ERR\n')
        client.write('OK\n')
        const up = net.connect(own.port, '127.0.0.1')
        client.pipe(up).pipe(client)
      })
      client.on('error', () => undefined)
    })
    const socket = lineIn(folder, 'in.sock')
    await new Promise<void>(resolve => bridge.listen(socket, resolve))
    const { router, asked } = fakeRouter(new Map([[8123, terminal.port], [4000, terminal.port]]))
    const refused: unknown[] = []
    const route = commandDevServerRoute({ ports: router, sessionId: 's1', ownSockets: () => (hasOwn ? [join(folder, 'gone.sock'), socket] : []), refused: (...args) => refused.push(args) })
    const proxy = await startEgressProxy({ port: 0 }, { isAllowed: () => false, route, upstream: null })
    const get = (url: string, headers = '') => new Promise<string>((resolve) => {
      const client = net.connect(proxy.port!, '127.0.0.1', () => client.write(`GET ${url} HTTP/1.1\r\nHost: ${new URL(url).host}\r\nConnection: close\r\n${headers}\r\n`))
      let out = ''
      client.on('data', (d: Buffer) => { out += d.toString('latin1') })
      client.on('close', () => resolve(out))
    })
    try {
      if (hasOwn) expect(await get('http://localhost:4000/')).toContain('a server the test started')
      expect(asked).toEqual([])
      expect(await get('http://localhost:8123/')).toContain('the dev server')
      expect(asked).toEqual([{ port: 8123, preferOwner: 's1' }])
      expect(await get('http://localhost:9999/')).toContain('listens on port 9999')
      expect(await get('http://localhost:8123/', 'Origin: https://example.com\r\n')).toContain('listens on port 8123')
      expect(refused).toEqual([[9999, 'no_listener', 's1'], [8123, 'origin', 's1']])
      expect(await get('http://example.com/')).toContain('403')
      expect(terminal.requests).toHaveLength(1)
    } finally {
      await proxy.close()
      bridge.close()
      own.close()
      terminal.close()
      rmSync(folder, { recursive: true, force: true })
    }
  }, 15_000)
})

describe('the browser proxy with a port router', () => {
  let one: DevServer
  let two: DevServer
  beforeAll(async () => {
    one = await devServer('<title>One</title>dev server one')
    two = await devServer('<title>Two</title>dev server two')
  })
  afterAll(() => { one.close(); two.close() })

  it('lets the dev servers\' names through on any port and still refuses other loopback names (C20)', async () => {
    const { router } = fakeRouter(new Map())
    const network = await networkWith(router)
    for (const url of ['http://localhost:5173/', 'http://127.0.0.1:9100/health', 'http://[::1]:3000/', 'https://localhost:8443/', 'http://localhost/']) {
      expect({ url, decision: network.network.check(new URL(url)) }).toEqual({ url, decision: { allowed: true } })
    }
    for (const url of ['http://app.localhost:5173/', 'http://127.0.0.2:5173/', 'http://0.0.0.0:5173/', 'http://10.0.0.1/']) {
      expect(network.network.check(new URL(url)).allowed).toBe(false)
    }
    expect(network.describe).toContain('dev servers through the port router')
    // Without a router nothing changes: loopback is the runner itself
    const without = await networkWith(undefined)
    expect(without.network.check(new URL('http://localhost:5173/'))).toMatchObject({ allowed: false, reason: 'private_address' })
    expect(without.network.contextProxy).toBeUndefined()
    expect(without.network.screen).toBeUndefined()
  })

  it('gives each chat\'s context its own proxy user; the proxy sends that chat\'s requests to the router as its own (C14)', async () => {
    const { router, asked } = fakeRouter(new Map([[5173, one.port], [3000, two.port]]))
    const network = await networkWith(router)
    const a = network.network.contextProxy!('chat-a')!
    const b = network.network.contextProxy!('chat-b')!
    expect(a).toMatchObject({ server: `http://127.0.0.1:${network.proxyPort}`, bypass: '<-loopback>', password: network.network.proxy!.password })
    expect(a.username).not.toBe(b.username)
    expect(a.username).not.toBe('chromium')
    const page = await viaProxy(network, getText('http://localhost:5173/src/main.ts', basic(a.username!, a.password!)))
    expect(page).toContain('HTTP/1.1 200 OK')
    expect(page).toContain('dev server one')
    expect(one.requests.at(-1)).toContain('GET /src/main.ts HTTP/1.1\r\n')
    expect(one.requests.at(-1)!.toLowerCase()).toContain('host: localhost:5173\r\n')
    expect(one.requests.at(-1)!.toLowerCase()).not.toContain('proxy-authorization')
    expect(await viaProxy(network, getText('http://[::1]:3000/', basic(b.username!, b.password!)))).toContain('dev server two')
    expect(asked).toEqual([{ port: 5173, preferOwner: 'chat-a' }, { port: 3000, preferOwner: 'chat-b' }])
    // The browser's own user reaches them too, preferring no one
    await viaProxy(network, getText('http://127.0.0.1:3000/', basic('chromium', a.password!)))
    expect(asked.at(-1)).toEqual({ port: 3000, preferOwner: null })
    // A wrong password, or a user the proxy never gave out, gets 407 and the router is not asked
    for (const auth of [basic(a.username!, 'x'.repeat(48)), basic('s-0123456789abcdef01', a.password!)]) {
      expect(await viaProxy(network, getText('http://localhost:5173/', auth))).toMatch(/^HTTP\/1\.1 407/)
    }
    expect(asked).toHaveLength(3)
  })

  it('gives the "nothing listens" page for a free port, the runner\'s own ports included (A4, C13)', async () => {
    const { router, asked } = fakeRouter(new Map([[5173, one.port]]))
    const network = await networkWith(router)
    const auth = basic('chromium', network.network.proxy!.password!)
    for (const url of ['http://127.0.0.1:9100/', 'http://127.0.0.1:9101/health', `http://127.0.0.1:${network.proxyPort}/`, `http://localhost:${one.port}/`]) {
      const answer = await viaProxy(network, getText(url, auth))
      const port = new URL(url).port
      expect({ url, head: answer.split('\r\n')[0] }).toEqual({ url, head: 'HTTP/1.1 502 Bad Gateway' })
      expect(answer).toContain(`listens on port ${port}.`)
    }
    // The dev server's real port is not one the router serves: it was never reached
    expect(one.requests.filter(request => request.includes('GET / '))).toEqual([])
    expect(asked.map(a => a.port)).toEqual([9100, 9101, network.proxyPort!, one.port])
    expect(events('port_router.refused').map(e => e.reason)).toEqual(['no_listener', 'no_listener', 'no_listener', 'no_listener'])
    // A CONNECT to a free port is refused in the same words (the browser shows its own error for a tunnel)
    const tunnel = await viaProxy(network, `CONNECT localhost:9100 HTTP/1.1\r\nHost: localhost:9100\r\nProxy-Authorization: ${auth}\r\n\r\n`)
    expect(tunnel.split('\r\n')[0]).toBe('HTTP/1.1 502 Bad Gateway')
  })

  it('refuses a plain request from another origin with the same page; the dev server never hears it (C12)', async () => {
    const { router, asked } = fakeRouter(new Map([[5173, one.port]]))
    const network = await networkWith(router)
    const auth = basic('chromium', network.network.proxy!.password!)
    const before = one.requests.length
    for (const header of ['Origin: https://evil.example\r\n', 'Origin: null\r\n', 'Referer: https://evil.example/page\r\n']) {
      const answer = await viaProxy(network, getText('http://localhost:5173/api/secret', auth, header))
      expect(answer.split('\r\n')[0]).toBe('HTTP/1.1 502 Bad Gateway')
      expect(answer).toContain('listens on port 5173.')
    }
    expect(one.requests.length).toBe(before)
    expect(asked).toEqual([])
    expect(await viaProxy(network, getText('http://localhost:5173/api', auth, 'Origin: http://localhost:5173\r\nReferer: http://localhost:5173/\r\n'))).toContain('dev server one')
    expect(events('port_router.refused')).toEqual([{ port: 5173, reason: 'origin' }])
    expect(events('port_router.connect')).toEqual([1, 2, 3].map(() => ({ port: 5173, result: 'origin' })))
    expect(lines.join('\n')).not.toContain('/api/secret')
    expect(lines.join('\n')).not.toContain('evil.example')
  })
})
