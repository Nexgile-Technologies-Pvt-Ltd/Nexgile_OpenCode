/**
 * RUN-17 on Linux with bubblewrap and a real Chromium: dev servers in real `limited` sandboxes (each its own network,
 * so two can serve port 3000), reached by the runner's browser through the browser proxy, the port router and each
 * sandbox's inbound socket, as index.ts wires them (`createRunnerPortRouter`, `createHeadlessBrowserHost` with
 * `ports`). Pages of other sites come from a fake egress gateway on 127.0.0.1, as in browser-host.integration.test.ts.
 *
 * - A3: two chats, each with a dev server on port 3000: each chat's browser opens its own; a chat without one gets
 *   the newest; `127.0.0.1` and `[::1]` are the same; the page's WebSocket (a CONNECT) reaches its own server (C11).
 * - A4, C13: a port nothing listens on, the runner's own loopback ports (a stand-in for the health port, the browser
 *   proxy) give the "nothing listens" page; the runner's own server is never reached.
 * - A7c, C12: a page of a public site asks `localhost:3000` (fetch, no-cors, an image, a WebSocket): nothing reaches
 *   the dev server and the refusal is logged with reason `origin`; opening the dev server from the browser still works.
 * - A7d, C17: `kill -9` of a bridge: the router answers no for that port within 2 s, asks the gone socket no more,
 *   and a new start of the dev server makes the page load again.
 * - C16: thread apps' port check (`listening`) sees a sandbox's port as taken and the runner's own port as free.
 * - A9: 100 page loads through the proxy and the router against 100 direct ones (p95 difference under 20 ms), printed.
 *
 * Skips with its reason without bubblewrap or a Chromium for playwright-core. As root, Chromium starts unsandboxed
 * (the test's launcher, as in the other browser tests).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser, type LaunchOptions } from 'playwright-core'
import { keepBunChildPipes } from '@nexgile/browser-host'
import type { InboundSocket, PortRouterAttempt } from '@nexgile/server-core/dev-servers/port-router'
import { createPortRouter } from '@nexgile/server-core/dev-servers/port-router'
import { detectSandboxBackend, normalizeSandboxSettings, SANDBOX_BRIDGE_DIR, SessionSandbox } from '@nexgile/shared/sandbox'
import { createHeadlessBrowserHost, type RunnerBrowserHost } from '../browser.ts'
import { nothingListensText } from '../dev-server-ports.ts'
import { setLogWriters } from '../log.ts'

async function skipReason(): Promise<string | null> {
  if (process.platform !== 'linux') return 'Linux only'
  const backend = await detectSandboxBackend('linux')
  if (backend.kind !== 'bwrap') return `bubblewrap cannot start here (${'reason' in backend ? backend.reason : backend.kind})`
  try {
    const browser = await chromium.launch({ headless: true, chromiumSandbox: false })
    await browser.close()
  } catch (error) {
    return `no Chromium for playwright-core (${String((error as Error).message).split('\n')[0]})`
  }
  return null
}

keepBunChildPipes()
const reason = await skipReason()
if (reason) console.log(`[dev-server-ports.integration] skipped: ${reason}`)

let chromiumSandbox = true
// Only when the tests run: off Linux the launch can wait out playwright-core's 3-minute timeout
if (!reason) {
  try {
    const browser = await chromium.launch({ headless: true, chromiumSandbox: true })
    await browser.close()
  } catch {
    chromiumSandbox = false
    console.log('[dev-server-ports.integration] Chromium\'s sandbox cannot start for this user: the test\'s launcher starts it unsandboxed')
  }
}
const browsers: Browser[] = []
const launch = async (options: LaunchOptions): Promise<Browser> => {
  const browser = await chromium.launch({ ...options, chromiumSandbox: chromiumSandbox && options.chromiumSandbox })
  browsers.push(browser)
  return browser
}

async function until<T>(what: string, read: () => Promise<T> | T, ok: (value: T) => boolean, timeoutMs = 15_000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  let last: T
  for (;;) {
    last = await read()
    if (ok(last)) return last
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(last)?.slice(-400)}`)
    await Bun.sleep(25)
  }
}

/** The dev server each sandbox runs: its marker on `/`, a JSON `/api`, a pixel and an echoing WebSocket; it logs each request. */
const DEV_SERVER = `
const [marker, port] = process.argv.slice(2)
const page = '<!doctype html><title>' + marker + '</title><p id="marker">' + marker + '</p><script>' +
  'const ws = new WebSocket("ws://" + location.host + "/ws"); ws.onopen = () => ws.send("ping"); ws.onmessage = e => { window.socket = String(e.data) }' +
  '</script>'
Bun.serve({
  hostname: '127.0.0.1',
  port: Number(port),
  fetch(request, server) {
    const url = new URL(request.url)
    console.log('hit ' + request.method + ' ' + url.pathname + ' origin=' + (request.headers.get('origin') ?? '-'))
    if (url.pathname === '/ws') return server.upgrade(request, { data: {} }) ? undefined : new Response('no upgrade', { status: 400 })
    if (url.pathname === '/api') return Response.json({ marker })
    if (url.pathname === '/pixel.gif') return new Response(Buffer.from('R0lGODlhAQABAAAAACw=', 'base64'), { headers: { 'content-type': 'image/gif' } })
    return new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8' } })
  },
  websocket: { message(ws, message) { ws.send(marker + ' echo ' + message) } },
})
console.log('listening ' + port)
`

/** The public site's page: it asks the dev server on `localhost:3000` in every way a page can. */
const PUBLIC_PROBE = `<!doctype html><title>Public page</title><img id="img" src="http://localhost:3000/pixel.gif"><script>
window.results = {}
fetch('http://localhost:3000/api').then(r => r.text().then(t => { window.results.cors = r.status + ' ' + t }), () => { window.results.cors = 'failed' })
fetch('http://localhost:3000/api', { mode: 'no-cors' }).then(r => { window.results.noCors = r.type }, () => { window.results.noCors = 'failed' })
fetch('http://localhost:3000/api', { method: 'POST', body: 'x', mode: 'no-cors' }).then(r => { window.results.post = r.type }, () => { window.results.post = 'failed' })
document.getElementById('img').onload = () => { window.results.img = 'loaded' }
document.getElementById('img').onerror = () => { window.results.img = 'error' }
const ws = new WebSocket('ws://localhost:3000/ws')
ws.onmessage = e => { window.results.ws = String(e.data) }
ws.onclose = e => { window.results.ws = window.results.ws ?? ('closed ' + e.code) }
</script>`

async function fakeGateway(): Promise<{ server: Server; port: number; seen: string[] }> {
  const seen: string[] = []
  const server = createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`)
    const url = new URL(req.url ?? '/', 'http://x')
    res.writeHead(url.pathname === '/probe' ? 200 : 404, { 'Content-Type': 'text/html' })
    res.end(url.pathname === '/probe' ? PUBLIC_PROBE : 'not found')
  })
  server.on('connect', (req: IncomingMessage, socket: net.Socket) => {
    seen.push(`CONNECT ${req.url}`)
    socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return { server, port: (server.address() as net.AddressInfo).port, seen }
}

interface DevServer {
  owner: string
  port: number
  child: ChildProcess
  entry: InboundSocket
  output: () => string
  exited: Promise<number | null>
}

/** One HTTP/1.1 exchange over a raw socket (Bun's own client does not take an absolute-URL path to a proxy). */
function exchange(port: number, request: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1')
    const chunks: Buffer[] = []
    socket.on('connect', () => socket.write(request))
    socket.on('data', (chunk: Buffer) => chunks.push(chunk))
    socket.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    socket.on('error', reject)
    socket.setTimeout(10_000, () => {
      socket.destroy()
      reject(new Error('no answer in 10 s'))
    })
  })
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!
}

/** The processes under `pid` (host pids). */
function descendants(pid: number): number[] {
  const children = new Map<number, number[]>()
  for (const name of readdirSync('/proc').filter(n => /^\d+$/.test(n))) {
    try {
      const stat = readFileSync(`/proc/${name}/stat`, 'utf8')
      const parent = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1])
      children.set(parent, [...(children.get(parent) ?? []), Number(name)])
    } catch {
      // The process ended
    }
  }
  const found: number[] = []
  const walk = (at: number) => {
    for (const child of children.get(at) ?? []) {
      found.push(child)
      walk(child)
    }
  }
  walk(pid)
  return found
}

describe.skipIf(!!reason)('dev servers in real sandboxes, reached from the runner\'s browser (RUN-17)', () => {
  let home: string
  let project: string
  const sandboxes = new Map<string, SessionSandbox>()
  /** The inbound sockets the router reads (the dev-server host's list in the runner). */
  const sockets: InboundSocket[] = []
  const servers: DevServer[] = []
  const attempts: PortRouterAttempt[] = []
  const lines: string[] = []
  let restoreLog: () => void
  let gateway: Awaited<ReturnType<typeof fakeGateway>>
  let configDir: string
  let host: RunnerBrowserHost
  /** A server of the runner itself on 127.0.0.1 (the health port's stand-in): the browser must never reach it. */
  let own: ReturnType<typeof Bun.serve>
  const ownHits: string[] = []
  const ports = createPortRouter({ inboundSockets: () => sockets }, { onAttempt: attempt => attempts.push(attempt) })

  const sandboxOf = (owner: string): SessionSandbox => {
    let sandbox = sandboxes.get(owner)
    if (!sandbox) {
      sandbox = new SessionSandbox({
        sessionId: owner,
        homeDir: home,
        configDir: join(home, '.nexgile'),
        loadSettings: () => normalizeSandboxSettings({ enabled: true, network: 'limited', allowedDomains: [] }),
      })
      sandboxes.set(owner, sandbox)
    }
    return sandbox
  }

  /** Starts the dev server in `owner`'s sandbox, as the dev-server host does, and lists its socket for the router. */
  async function startDevServer(owner: string, port: number, marker: string): Promise<DevServer> {
    const id = randomBytes(6).toString('hex')
    const wrapped = await sandboxOf(owner).wrapSpawn(process.execPath, ['dev-server.ts', marker, String(port)], project, { inbound: { id } })
    expect(wrapped.sandboxed).toBe(true)
    expect(wrapped.inboundSocket).toBeDefined()
    const child = spawn(wrapped.file, wrapped.args, { cwd: project, env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, ...wrapped.env }, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout!.on('data', (d: Buffer) => { output += d.toString() })
    child.stderr!.on('data', (d: Buffer) => { output += d.toString() })
    const exited = new Promise<number | null>(resolve => child.on('exit', code => resolve(code)))
    await until(`${marker} to listen`, () => output.includes(`listening ${port}`) && existsSync(wrapped.inboundSocket!), ok => ok, 20_000)
    const entry: InboundSocket = { owner, terminalId: `${owner}:${id}`, socket: wrapped.inboundSocket!, startedAt: Date.now() }
    sockets.push(entry)
    const server: DevServer = { owner, port, child, entry, output: () => output, exited }
    servers.push(server)
    return server
  }

  const hits = (server: DevServer): string[] => server.output().split('\n').filter(line => line.startsWith('hit '))
  const pageText = async (id: string): Promise<string> => String(await host.manager.evaluate(id, 'document.body.innerText'))

  beforeAll(async () => {
    restoreLog = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
    // Not under /tmp: the sandbox replaces /tmp with its own
    home = mkdtempSync('/var/tmp/run17-ports-')
    project = join(home, 'project')
    mkdirSync(project, { recursive: true })
    writeFileSync(join(project, 'dev-server.ts'), DEV_SERVER)
    own = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch(request) { ownHits.push(new URL(request.url).pathname); return new Response('the runner itself') } })
    gateway = await fakeGateway()
    configDir = mkdtempSync(join(tmpdir(), 'run17-browser-'))
    host = await createHeadlessBrowserHost({
      configDir,
      runnerMode: 'dev',
      browser: { mode: 'allowlist', gateway: { url: `http://127.0.0.1:${gateway.port}/`, host: '127.0.0.1', port: gateway.port }, browsePort: 3129 },
      memberOf: () => 'member-1',
      projectFolderOf: () => null,
      log: { info: () => {}, warn: () => {}, error: () => {} },
      ports,
      launch,
    })
    await startDevServer('chat-a', 3000, 'marker-a')
    await startDevServer('chat-b', 3000, 'marker-b')
  }, 60_000)

  afterAll(async () => {
    await host?.shutdown()
    for (const browser of browsers) await browser.close().catch(() => {})
    for (const server of servers) server.child.kill('SIGKILL')
    await Promise.all(servers.map(server => server.exited))
    for (const sandbox of sandboxes.values()) await sandbox.dispose()
    gateway?.server.close()
    own?.stop(true)
    restoreLog?.()
    if (home) rmSync(home, { recursive: true, force: true })
    if (configDir) rmSync(configDir, { recursive: true, force: true })
  })

  test('A3: each chat\'s browser opens its own dev server on port 3000; a chat without one gets the newest', async () => {
    const a = await host.manager.createForSessionAsync('chat-a')
    const b = await host.manager.createForSessionAsync('chat-b')
    const c = await host.manager.createForSessionAsync('chat-c')
    expect(await host.manager.navigate(a, 'http://localhost:3000/')).toEqual({ url: 'http://localhost:3000/', title: 'marker-a' })
    expect(await host.manager.navigate(b, 'http://localhost:3000/')).toEqual({ url: 'http://localhost:3000/', title: 'marker-b' })
    expect(await host.manager.navigate(c, 'http://localhost:3000/')).toEqual({ url: 'http://localhost:3000/', title: 'marker-b' })
    expect(await host.manager.navigate(a, 'http://127.0.0.1:3000/')).toMatchObject({ title: 'marker-a' })
    expect(await host.manager.navigate(a, 'http://[::1]:3000/')).toMatchObject({ title: 'marker-a' })
    // C11: the page's WebSocket goes as a CONNECT through the router to the same sandbox
    await host.manager.navigate(b, 'http://localhost:3000/')
    expect(await until('chat-a\'s WebSocket', () => host.manager.evaluate(a, 'window.socket ?? null'), v => v !== null)).toBe('marker-a echo ping')
    expect(await until('chat-b\'s WebSocket', () => host.manager.evaluate(b, 'window.socket ?? null'), v => v !== null)).toBe('marker-b echo ping')
    for (const id of [a, b, c]) host.manager.destroyInstance(id)
  }, 60_000)

  test('A4, C13: a free port and the runner\'s own ports give the "nothing listens" page; the runner is never reached', async () => {
    const id = await host.manager.createForSessionAsync('chat-a')
    for (const url of ['http://localhost:9100/', 'http://127.0.0.1:9101/health', `http://127.0.0.1:${own.port}/`, `http://localhost:${host.network.proxyPort}/`]) {
      const port = Number(new URL(url).port)
      expect(await host.manager.navigate(id, url)).toMatchObject({ title: `Port ${port}` })
      expect(await pageText(id)).toBe(nothingListensText(port))
    }
    expect(ownHits).toEqual([])
    host.manager.destroyInstance(id)
  }, 60_000)

  test('A7c, C12: a public page cannot reach the dev server in any way; the browser tool still opens it', async () => {
    const devA = servers.find(server => server.owner === 'chat-a' && server.port === 3000)!
    const before = hits(devA).length
    const refusedBefore = lines.filter(line => line.includes('port_router.refused') && line.includes('"reason":"origin"')).length
    const id = await host.manager.createForSessionAsync('chat-a')
    expect(await host.manager.navigate(id, 'http://public.test/probe')).toEqual({ url: 'http://public.test/probe', title: 'Public page' })
    const results = await until('the probe\'s results', async () => JSON.parse(String(await host.manager.evaluate(id, 'JSON.stringify(window.results)'))) as Record<string, unknown>,
      value => !!(value.cors && value.noCors && value.post && value.img && value.ws))
    expect(results.cors).toBe('failed')
    expect(results.noCors).toBe('opaque')
    expect(results.post).toBe('opaque')
    expect(results.img).toBe('error')
    expect(String(results.ws)).toMatch(/^closed /)
    await Bun.sleep(300)
    expect(hits(devA).slice(before)).toEqual([])
    expect(lines.filter(line => line.includes('port_router.refused') && line.includes('"reason":"origin"')).length).toBeGreaterThan(refusedBefore)
    // The refusal names the port and the chat, never the page or the session's address
    const refusal = lines.findLast(line => line.includes('port_router.refused') && line.includes('"reason":"origin"'))!
    expect(refusal).toContain('"port":3000')
    expect(refusal).not.toContain('public.test')
    // The gateway served the page and was never asked for localhost
    expect(gateway.seen.some(line => line.includes('localhost'))).toBe(false)
    // The browser tool opening it itself still works
    expect(await host.manager.navigate(id, 'http://localhost:3000/')).toMatchObject({ title: 'marker-a' })
    expect(hits(devA).slice(before)[0]).toBe('hit GET / origin=-')
    host.manager.destroyInstance(id)
  }, 60_000)

  test('C16: thread apps\' port check sees a sandbox\'s port as taken and the runner\'s own port as free', async () => {
    expect(await ports.listening(3000)).toBe(true)
    expect(await ports.listening(own.port!)).toBe(false)
    expect(await ports.listening(host.network.proxyPort!)).toBe(false)
    expect(await ports.listening(9100)).toBe(false)
  })

  test('A7d, C17: kill -9 of a bridge: no answer for its port within 2 s, the socket asked no more; a new start loads again', async () => {
    const dev = await startDevServer('chat-a', 5173, 'marker-5173')
    expect(await ports.answers(5173)).toBe(true)
    const bridges = descendants(dev.child.pid!).filter((pid) => {
      try {
        // The runtime running the bridge script, after its start flags (`--no-env-file --config=…` for Bun, RUN-21);
        // bubblewrap's own command line names the script too, after arguments that are not flags
        const argv = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0')
        const at = argv.indexOf(`${SANDBOX_BRIDGE_DIR}/bridge.cjs`)
        return at >= 1 && argv.slice(1, at).every(arg => arg.startsWith('--'))
      } catch {
        return false
      }
    })
    expect(bridges.length).toBe(1)
    const killedAt = Date.now()
    process.kill(bridges[0]!, 'SIGKILL')
    await until('port 5173 to stop answering', () => ports.answers(5173), answered => answered === false, 2_000)
    expect(Date.now() - killedAt).toBeLessThan(2_000)
    // The sandbox ends with its bridge. The socket's file stays; the first ask that finds no one listening on it
    // drops it, and the router asks it no more (while the bridge was dying it could still take a connection).
    // That first ask can be the last one of the wait above, when the bridge was already gone by then: so the
    // first ask from here asks every socket or one fewer, and the next one always asks one fewer.
    await dev.exited
    attempts.length = 0
    expect(await ports.answers(5173)).toBe(false)
    expect(await ports.answers(5173)).toBe(false)
    expect(attempts.map(a => a.result)).toEqual(['no_listener', 'no_listener'])
    expect([sockets.length, sockets.length - 1]).toContain(attempts[0]!.asked)
    expect(attempts[1]!.asked).toBe(sockets.length - 1)
    // The chat's dev server on port 3000 is still reached
    expect(await ports.answers(3000)).toBe(true)

    // The dev-server host takes the stopped one off its list; a new start lists a new socket and the page loads
    sockets.splice(sockets.indexOf(dev.entry), 1)
    await startDevServer('chat-a', 5173, 'marker-5173-again')
    const id = await host.manager.createForSessionAsync('chat-a')
    expect(await host.manager.navigate(id, 'http://localhost:5173/')).toMatchObject({ title: 'marker-5173-again' })
    host.manager.destroyInstance(id)
  }, 60_000)

  test('A9: a page load through the proxy and the router adds under 20 ms at the 95th percentile (100 loads)', async () => {
    const proxy = host.network.network.contextProxy!('chat-a')!
    const auth = `Basic ${Buffer.from(`${proxy.username}:${proxy.password}`).toString('base64')}`
    // The same page from a server of this process, asked directly
    const direct = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('<!doctype html><title>marker-a</title>', { headers: { 'content-type': 'text/html' } }) })
    try {
      const routed: number[] = []
      const plain: number[] = []
      for (let i = 0; i < 110; i++) {
        let started = performance.now()
        const answer = await exchange(host.network.proxyPort!, `GET http://localhost:3000/ HTTP/1.1\r\nHost: localhost:3000\r\nProxy-Authorization: ${auth}\r\nConnection: close\r\n\r\n`)
        const routedMs = performance.now() - started
        expect(answer).toContain('<title>marker-a</title>')
        started = performance.now()
        const answer2 = await exchange(direct.port!, `GET / HTTP/1.1\r\nHost: 127.0.0.1:${direct.port}\r\nConnection: close\r\n\r\n`)
        const plainMs = performance.now() - started
        expect(answer2).toContain('<title>marker-a</title>')
        // The first 10 warm up both paths
        if (i >= 10) {
          routed.push(routedMs)
          plain.push(plainMs)
        }
      }
      const added = percentile(routed, 95) - percentile(plain, 95)
      console.log(`[RUN-17 A9] 100 loads: through the router p50 ${percentile(routed, 50).toFixed(2)} ms, p95 ${percentile(routed, 95).toFixed(2)} ms; direct p50 ${percentile(plain, 50).toFixed(2)} ms, p95 ${percentile(plain, 95).toFixed(2)} ms; added at p95 ${added.toFixed(2)} ms`)
      expect(added).toBeLessThan(20)
    } finally {
      direct.stop(true)
    }
  }, 120_000)
})
