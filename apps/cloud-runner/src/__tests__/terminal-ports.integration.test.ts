/**
 * RUN-22 on Linux with bubblewrap, real PTYs and a real Chromium: a server a member starts in a session's terminal is
 * reached by the workspace's browser, as index.ts wires it: the runner's terminals (`createRunnerTerminals`) with
 * the runner's launcher (`createSandboxLauncher`, interactive shells in `limited` sandboxes), the Node.js pty host,
 * the port router over the terminals' inbound sockets (`createRunnerPortRouter`) and the browser host with it
 * (`createHeadlessBrowserHost` with `ports`). Pages of other sites would come from a fake egress gateway on 127.0.0.1.
 *
 * One story, each step on what the ones before it left:
 * - A1: `<bun> server.ts <port> <marker> &` typed in chat 1's terminal; chat 1's browser opens `http://localhost:<port>`
 *   and gets that page, and so does chat 2's (the workspace's browser), while a server of the runner itself on the
 *   same port in the runner's own network gets no request. Two shells on one port: each chat gets its own.
 * - A2: the runner's network (where the public network and another workspace would have to come in) does not reach
 *   the shell's server; the runner's own ports and the bridge's proxy port, asked through the shell's socket, give
 *   the "nothing listens" page; a link the shell puts in its socket's place is never followed.
 * - A3: `exit` ends the shell and its server; closing the terminal ends a server started with `setsid nohup … &
 *   disown`; a restart ends the old shell's server; the runner's stop ends what is left. Each time the port answers
 *   "nothing listens", the server's process is gone and the socket's folder too.
 *
 * Skips with its reason without bubblewrap, Node.js 22 with node-pty, or a Chromium for playwright-core. As root,
 * Chromium starts unsandboxed (the test's launcher, as in the other browser tests).
 */
import { afterAll, beforeAll, describe, expect } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import net from 'node:net'
import { networkInterfaces, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { chromium, type Browser, type LaunchOptions } from 'playwright-core'
import { keepBunChildPipes } from '@nexgile/browser-host'
import type { HandlerFn, Principal, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { RPC_CHANNELS, type PushTarget } from '@nexgile/shared/protocol'
import { detectSandboxBackend, normalizeSandboxSettings, SANDBOX_PROXY_PORT, SessionSandbox } from '@nexgile/shared/sandbox'
import { createHeadlessBrowserHost, type RunnerBrowserHost } from '../browser.ts'
import { createRunnerPortRouter, nothingListensText } from '../dev-server-ports.ts'
import { setLogWriters } from '../log.ts'
import { createSandboxLauncher, type SandboxLauncher } from '../sandbox-launcher.ts'
import { createRunnerTerminals, type RunnerTerminals } from '../terminal.ts'
import { PtyHostClient } from '../terminal/pty-host-client.ts'
import { storySteps } from './helpers/story.ts'

async function skipReason(): Promise<string | null> {
  if (process.platform !== 'linux') return 'Linux only'
  const backend = await detectSandboxBackend('linux')
  if (backend.kind !== 'bwrap') return `bubblewrap cannot start here (${'reason' in backend ? backend.reason : backend.kind})`
  const node = spawnSync(process.env.NEXGILE_PTY_NODE ?? (existsSync('/usr/local/bin/node') ? '/usr/local/bin/node' : 'node'), ['-e', 'if (process.versions.bun || Number(process.versions.node.split(".")[0]) < 22) process.exit(3); require("@lydell/node-pty")'], { cwd: join(import.meta.dir, '..', 'terminal'), encoding: 'utf8', timeout: 10_000 })
  if (node.status !== 0) return 'no Node.js 22 with node-pty for the pty host'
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
if (reason) console.log(`[terminal-ports.integration] skipped: ${reason}`)

let chromiumSandbox = true
if (!reason) {
  try {
    const browser = await chromium.launch({ headless: true, chromiumSandbox: true })
    await browser.close()
  } catch {
    chromiumSandbox = false
    console.log('[terminal-ports.integration] Chromium\'s sandbox cannot start for this user: the test\'s launcher starts it unsandboxed')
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
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(last)?.slice(-600)}`)
    await Bun.sleep(25)
  }
}

/** The server a member starts: its marker as the page's title, one `hit` line per request on stdout. */
const SERVER = `
const [port, marker] = process.argv.slice(2)
Bun.serve({
  hostname: '0.0.0.0',
  port: Number(port),
  fetch(request) {
    console.log('hit ' + marker + ' ' + new URL(request.url).pathname)
    return new Response('<!doctype html><title>' + marker + '</title><p id="marker">' + marker + '</p>', { headers: { 'content-type': 'text/html; charset=utf-8' } })
  },
})
`

/** A free TCP port on 127.0.0.1 now. */
async function freePort(): Promise<number> {
  const server = net.createServer()
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as net.AddressInfo).port
  await new Promise<void>(resolve => server.close(() => resolve()))
  return port
}

/** Host pids whose command line holds `marker` (a server inside a sandbox shows here with its host pid). */
function processesWith(marker: string): number[] {
  const found: number[] = []
  for (const name of readdirSync('/proc').filter(n => /^\d+$/.test(n))) {
    try {
      if (readFileSync(`/proc/${name}/cmdline`, 'utf8').split('\0').includes(marker)) found.push(Number(name))
    } catch {
      // the process ended
    }
  }
  return found
}

/** Whether a connection to `port` on 127.0.0.1 in this (the runner's) network opens. */
function opens(port: number, host = '127.0.0.1'): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(port, host)
    socket.setTimeout(3000, () => { socket.destroy(); resolve(false) })
    socket.on('connect', () => { socket.destroy(); resolve(true) })
    socket.on('error', () => resolve(false))
  })
}

/** The terminal channels' handlers, called as a member's client would (the unit tests' fake server). */
function fakeServer() {
  const handlers = new Map<string, HandlerFn>()
  const pushed: Array<{ channel: string; target: PushTarget; args: unknown[] }> = []
  const server: RpcServer = {
    handle: (channel, handler) => { handlers.set(channel, handler) },
    push: (channel, target, ...args) => { pushed.push({ channel, target, args }) },
    invokeClient: async () => undefined,
    hasClientCapability: () => false,
    findClientsWithCapability: () => [],
  }
  const principal: Principal = { sub: 'member-1', orgId: 'o', workspaceId: 'w', role: 'editor', name: 'Member', kind: 'person', tokenId: 't-1' }
  const ctx: RequestContext = { clientId: 'client-1', workspaceId: 'w1', webContentsId: null, principal }
  const call = (channel: string, ...args: unknown[]) => {
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`no handler for ${channel}`)
    return Promise.resolve().then(() => handler(ctx, ...args))
  }
  const output = (terminalId: string) => pushed.filter(p => p.channel === 'terminal:data' && p.args[0] === terminalId).map(p => String(p.args[1] ?? '')).join('')
  const exited = (terminalId: string) => pushed.some(p => p.channel === 'terminal:exit' && p.args[0] === terminalId)
  return { server, call, output, exited }
}

async function fakeGateway(): Promise<{ server: Server; port: number; seen: string[] }> {
  const seen: string[] = []
  const server = createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`)
    res.writeHead(404).end('not found')
  })
  server.on('connect', (req: IncomingMessage, socket: net.Socket) => {
    seen.push(`CONNECT ${req.url}`)
    socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return { server, port: (server.address() as net.AddressInfo).port, seen }
}

describe.skipIf(!!reason)('a server started in a member\'s terminal, reached from the workspace\'s browser (RUN-22)', () => {
  let root: string
  let home: string
  let workspace: string
  let project: string
  let configDir: string
  let browserConfig: string
  let restoreLog: () => void
  const lines: string[] = []
  let ptyHost: PtyHostClient
  let launcher: SandboxLauncher
  let terminals: RunnerTerminals
  let rpc: ReturnType<typeof fakeServer>
  let host: RunnerBrowserHost
  let gateway: Awaited<ReturnType<typeof fakeGateway>>
  /** The port the members' servers listen on in their shells. */
  let port: number
  /** A server of the runner itself on that same port, in the runner's own network: never reached. */
  let ownSamePort: ReturnType<typeof Bun.serve>
  /** A server of the runner itself on another port (a stand-in for its RPC and health ports). */
  let ownOther: ReturnType<typeof Bun.serve>
  const ownHits: string[] = []
  /** A Unix socket of the runner's own, which a shell tries to make the router reach through a link. */
  let canary: net.Server
  let canaryPath: string
  let canaryConnections = 0
  const timings: Record<string, number> = {}

  let markers = 0
  /** Types `command` in the shell, then a line that prints a marker only the shell can (it may end in `&`). */
  async function type(terminalId: string, command: string, timeoutMs = 20_000): Promise<string> {
    markers += 1
    const marker = `done-${markers}-`
    const before = rpc.output(terminalId).length
    await rpc.call(RPC_CHANNELS.terminal.WRITE, terminalId, `${command}\recho ${marker}$((40+2))\r`)
    return until(`"${command}" in ${terminalId}`, () => rpc.output(terminalId).slice(before), text => text.includes(`${marker}42`), timeoutMs)
  }

  /** Opens chat `terminalId`'s terminal and starts the server in the background, waiting until it listens inside. */
  async function serveFromShell(terminalId: string, marker: string, how: 'plain' | 'setsid' = 'plain'): Promise<void> {
    await rpc.call(RPC_CHANNELS.terminal.OPEN, terminalId, { cols: 160, rows: 40 })
    const start = how === 'plain'
      ? `"${process.execPath}" server.ts ${port} ${marker} > /tmp/${marker}.log 2>&1 &`
      : `setsid nohup "${process.execPath}" server.ts ${port} ${marker} > /tmp/${marker}.log 2>&1 & disown`
    await type(terminalId, `cd "${project}" && ${start}`)
    await type(terminalId, `until (exec 3<>/dev/tcp/127.0.0.1/${port}) 2> /dev/null; do sleep 0.1; done`)
    expect(processesWith(marker)).toHaveLength(1)
  }

  const socketOf = (terminalId: string): string => {
    const entry = terminals.inboundSockets().find(e => e.terminalId === terminalId)
    if (!entry) throw new Error(`no inbound socket for ${terminalId}`)
    return entry.socket
  }

  const pageOf = async (chat: string, url: string): Promise<{ title: string; text: string }> => {
    const id = await host.manager.createForSessionAsync(chat)
    const opened = await host.manager.navigate(id, url)
    const text = String(await host.manager.evaluate(id, 'document.body.innerText'))
    host.manager.destroyInstance(id)
    return { title: opened.title, text }
  }

  beforeAll(async () => {
    restoreLog = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
    // Not under /tmp: the sandbox has a /tmp of its own
    root = mkdtempSync('/var/tmp/run22-ports-')
    home = join(root, 'home')
    workspace = join(root, 'workspace')
    project = join(workspace, 'app')
    configDir = join(root, 'config')
    for (const dir of [home, project, configDir]) mkdirSync(dir, { recursive: true })
    writeFileSync(join(project, 'server.ts'), SERVER)
    port = await freePort()
    ownSamePort = Bun.serve({ hostname: '127.0.0.1', port, fetch(request) { ownHits.push(`same ${new URL(request.url).pathname}`); return new Response('the runner itself') } })
    ownOther = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch(request) { ownHits.push(`other ${new URL(request.url).pathname}`); return new Response('the runner itself') } })
    canaryPath = join(root, 'canary.sock')
    canary = net.createServer((socket) => { canaryConnections += 1; socket.on('error', () => socket.destroy()); socket.end('OK\n') })
    await new Promise<void>(resolve => canary.listen(canaryPath, resolve))
    const paths = { dataDir: root, configDir, homeDir: home, workspaceRoot: workspace }
    // The runner's launcher, each sandbox made as its own would be, with the forced `limited` network
    launcher = createSandboxLauncher({
      paths,
      env: { dropped: new Set(), workspaceSecrets: () => ({}) },
      limitRun: () => [],
      createSandbox: key => new SessionSandbox({
        sessionId: `${key.purpose}-${key.sessionId ?? 'runner'}`,
        workspaceRootPath: workspace,
        homeDir: home,
        configDir,
        loadSettings: () => normalizeSandboxSettings({ enabled: true, network: 'limited', allowedDomains: [] }),
        ...(key.interactive ? { interactive: true } : {}),
      }),
    })
    ptyHost = new PtyHostClient()
    terminals = createRunnerTerminals({
      homeDir: home,
      workspaceRoot: workspace,
      ptyHost,
      sessions: () => ({ getSessionWorkingDirectory: () => project, getSessionPath: () => null }),
      launcher: () => launcher.launch,
      isSwitchedOff: () => false,
      env: () => ({ PATH: process.env.PATH ?? '/usr/bin:/bin', LANG: 'C.UTF-8' }),
      flushIntervalMs: 5,
    })
    rpc = fakeServer()
    terminals.register(rpc.server)
    gateway = await fakeGateway()
    browserConfig = mkdtempSync(join(tmpdir(), 'run22-browser-'))
    host = await createHeadlessBrowserHost({
      configDir: browserConfig,
      runnerMode: 'dev',
      browser: { mode: 'allowlist', gateway: { url: `http://127.0.0.1:${gateway.port}/`, host: '127.0.0.1', port: gateway.port }, browsePort: 3129 },
      memberOf: () => 'member-1',
      projectFolderOf: () => null,
      log: { info: () => {}, warn: () => {}, error: () => {} },
      ports: createRunnerPortRouter(terminals),
      launch,
    })
  }, 60_000)

  afterAll(async () => {
    await host?.shutdown()
    for (const browser of browsers) await browser.close().catch(() => {})
    await terminals?.shutdown().catch(() => {})
    await launcher?.dispose().catch(() => {})
    gateway?.server.close()
    ownSamePort?.stop(true)
    ownOther?.stop(true)
    canary?.close()
    restoreLog?.()
    if (root) rmSync(root, { recursive: true, force: true })
    if (browserConfig) rmSync(browserConfig, { recursive: true, force: true })
    console.log(`[terminal-ports.integration] ${JSON.stringify(timings)}`)
  })

  const step = storySteps()

  step('A1: a server typed in chat 1\'s terminal opens in chat 1\'s browser and in chat 2\'s; the runner\'s own server on that port is never reached', async () => {
    await serveFromShell('chat-1', 'from-terminal-1')
    // The shell's socket is listed with its session as owner
    expect(terminals.inboundSockets()).toEqual([{ owner: 'chat-1', terminalId: 'chat-1', socket: expect.stringMatching(/\/inbound\/sh-[0-9a-f]{12}\/in\.sock$/), startedAt: expect.any(Number) }])
    const started = performance.now()
    expect(await pageOf('chat-1', `http://localhost:${port}/`)).toEqual({ title: 'from-terminal-1', text: 'from-terminal-1' })
    timings.firstPageMs = Math.round(performance.now() - started)
    expect(await pageOf('chat-2', `http://127.0.0.1:${port}/`)).toEqual({ title: 'from-terminal-1', text: 'from-terminal-1' })
    expect(await pageOf('chat-2', `http://[::1]:${port}/about`)).toMatchObject({ title: 'from-terminal-1' })
    const log = await type('chat-1', `cat /tmp/from-terminal-1.log`)
    expect(log).toContain('hit from-terminal-1 /about')
    expect(ownHits).toEqual([])
  }, 60_000)

  step('A1: two shells serving the same port: each chat\'s browser gets its own, a chat without one the newest', async () => {
    await serveFromShell('chat-2', 'from-terminal-2')
    expect((await pageOf('chat-1', `http://localhost:${port}/`)).title).toBe('from-terminal-1')
    expect((await pageOf('chat-2', `http://localhost:${port}/`)).title).toBe('from-terminal-2')
    expect((await pageOf('chat-3', `http://localhost:${port}/`)).title).toBe('from-terminal-2')
    expect(ownHits).toEqual([])
  }, 60_000)

  step('A2: the runner\'s network does not reach the shells\' servers; the runner\'s own ports and the bridge\'s proxy port give "nothing listens"', async () => {
    // The shells' servers listen on 0.0.0.0 in their sandboxes' networks: from the runner's network, which is where
    // the public network or another workspace would have to come in, the port is the runner's own server
    const direct = await fetch(`http://127.0.0.1:${port}/`).then(r => r.text())
    expect(direct).toBe('the runner itself')
    ownHits.length = 0
    // The runner's own server listens on 127.0.0.1 only, so the machine's other addresses (what another machine
    // would connect to) reach nothing on that port: the shells' servers are not on this network at all
    const external = Object.values(networkInterfaces()).flat().filter(a => a && !a.internal && a.family === 'IPv4').map(a => a!.address)
    for (const address of external) expect(await opens(port, address)).toBe(false)
    timings.externalAddressesChecked = external.length
    for (const target of [ownOther.port!, SANDBOX_PROXY_PORT]) {
      const page = await pageOf('chat-1', `http://localhost:${target}/`)
      expect(page).toEqual({ title: `Port ${target}`, text: nothingListensText(target) })
    }
    expect(ownHits).toEqual([])
  }, 60_000)

  step('A2: a link a shell puts in its socket\'s place is never followed, so the runner\'s own socket is never asked', async () => {
    await rpc.call(RPC_CHANNELS.terminal.OPEN, 'chat-4', { cols: 160, rows: 40 })
    const out = await type('chat-4', `ls -A /tmp/.nexgile-inbound; rm -f /tmp/.nexgile-inbound/in.sock && ln -s "${canaryPath}" /tmp/.nexgile-inbound/in.sock && echo planted`)
    expect(out).toContain('in.sock')
    expect(out).toContain('planted')
    // Chat 4's own socket is tried first for chat 4's browser: a link, never connected to; then the others'
    expect((await pageOf('chat-4', `http://localhost:${port}/`)).title).toBe('from-terminal-2')
    const free = await freePort()
    expect((await pageOf('chat-4', `http://localhost:${free}/`)).title).toBe(`Port ${free}`)
    expect(canaryConnections).toBe(0)
    await rpc.call(RPC_CHANNELS.terminal.CLOSE, 'chat-4')
  }, 60_000)

  step('A3: exit ends the shell and its server: the port answers "nothing listens", the process and the socket\'s folder are gone', async () => {
    const folder = dirname(socketOf('chat-1'))
    await rpc.call(RPC_CHANNELS.terminal.WRITE, 'chat-1', 'exit\r')
    const started = performance.now()
    await until('chat-1\'s shell to exit', () => rpc.exited('chat-1'), done => done)
    await until('chat-1\'s server to end', () => processesWith('from-terminal-1'), pids => pids.length === 0, 5_000)
    timings.exitToServerGoneMs = Math.round(performance.now() - started)
    expect(existsSync(folder)).toBe(false)
    expect(terminals.inboundSockets().map(e => e.terminalId)).toEqual(['chat-2'])
    // Chat 1's browser now gets chat 2's server (the workspace's other shell)
    expect((await pageOf('chat-1', `http://localhost:${port}/`)).title).toBe('from-terminal-2')
  }, 60_000)

  step('A3: closing the terminal ends a server started with setsid nohup … & disown', async () => {
    await rpc.call(RPC_CHANNELS.terminal.CLOSE, 'chat-2')
    await serveFromShell('chat-5', 'from-terminal-5', 'setsid')
    expect((await pageOf('chat-5', `http://localhost:${port}/`)).title).toBe('from-terminal-5')
    const folder = dirname(socketOf('chat-5'))
    await rpc.call(RPC_CHANNELS.terminal.CLOSE, 'chat-5')
    await until('chat-5\'s server to end', () => processesWith('from-terminal-5'), pids => pids.length === 0, 5_000)
    expect(processesWith('from-terminal-2')).toEqual([])
    expect(existsSync(folder)).toBe(false)
    expect(terminals.inboundSockets()).toEqual([])
    const page = await pageOf('chat-5', `http://localhost:${port}/`)
    expect(page).toEqual({ title: `Port ${port}`, text: nothingListensText(port) })
    expect(ownHits).toEqual([])
  }, 60_000)

  step('A3: a restart ends the old shell\'s server; the new shell has a socket of its own', async () => {
    await serveFromShell('chat-6', 'from-terminal-6')
    const before = socketOf('chat-6')
    await rpc.call(RPC_CHANNELS.terminal.RESTART, 'chat-6', { cols: 160, rows: 40 })
    await until('chat-6\'s first server to end', () => processesWith('from-terminal-6'), pids => pids.length === 0, 5_000)
    expect(existsSync(dirname(before))).toBe(false)
    const after = socketOf('chat-6')
    expect(after).not.toBe(before)
    expect((await pageOf('chat-6', `http://localhost:${port}/`)).title).toBe(`Port ${port}`)
    // Started again in the new shell, it is reached again
    await type('chat-6', `"${process.execPath}" server.ts ${port} from-terminal-6b > /tmp/b.log 2>&1 &`)
    await type('chat-6', `until (exec 3<>/dev/tcp/127.0.0.1/${port}) 2> /dev/null; do sleep 0.1; done`)
    expect((await pageOf('chat-6', `http://localhost:${port}/`)).title).toBe('from-terminal-6b')
  }, 60_000)

  step('A3: the runner\'s stop ends every shell and its servers, and removes the sockets\' folders', async () => {
    await serveFromShell('chat-7', 'from-terminal-7')
    const folders = terminals.inboundSockets().map(e => dirname(e.socket))
    expect(folders).toHaveLength(2)
    await terminals.shutdown()
    await until('the servers to end', () => [...processesWith('from-terminal-6b'), ...processesWith('from-terminal-7')], pids => pids.length === 0, 5_000)
    expect(terminals.inboundSockets()).toEqual([])
    for (const folder of folders) expect(existsSync(folder)).toBe(false)
    expect(ownHits).toEqual([])
    // Nothing went to the gateway: every page was the workspace's own
    expect(gateway.seen).toEqual([])
  }, 60_000)
})
