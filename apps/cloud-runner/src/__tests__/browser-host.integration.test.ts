/**
 * RUN-06 step 7 on the runner, with a real Chromium: `createHeadlessBrowserHost` as index.ts makes it,
 * its pages going through the browser proxy to a fake egress gateway on 127.0.0.1 (as in browser.test.ts),
 * and Chromium started through the image's wrapper (`apps/cloud-runner/bin/chromium`: limit-run's nice,
 * OOM score and process cap) where `prlimit` exists.
 *
 * Covers: a page through the gateway, a refusal in the gateway's words (plain HTTP and CONNECT), what the
 * runner refuses never reaching the gateway, Chromium's processes under the process controls and
 * never without the sandbox, RUN-08's kill switch from the heartbeat's list (open pages end and Chromium is
 * gone at once, the next call is refused, Chromium starts again when the key goes), the call counters, and
 * shutdown closing Chromium and the proxy.
 *
 * Chromium's sandbox needs a user it can drop to: as root the test's launcher starts it unsandboxed and
 * says so (the host always asks for the sandbox). Without a Chromium for playwright-core the file skips.
 */
import { afterAll, beforeAll, describe, expect } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { chromium, type Browser, type LaunchOptions } from 'playwright-core'
import { BROWSER_SWITCHED_OFF, keepBunChildPipes } from '@nexgile/browser-host'
import { BROWSER_TOOL_FEATURE, createHeadlessBrowserHost, type RunnerBrowserHost } from '../browser.ts'
import { setDisabledFeatures } from '../disabled-features.ts'
import { setLogWriters } from '../log.ts'
import { readNprocHardLimit } from '../process-limits.ts'
import { storySteps } from './helpers/story.ts'

async function probeChromium(): Promise<{ available: boolean; sandbox: boolean; reason?: string }> {
  // The runner's Chromium runs in its Linux image. Elsewhere playwright-core's launch under Bun can wait out
  // its 3-minute timeout (twice per file on Windows), so the probe does not try it there.
  if (process.platform !== 'linux') return { available: false, sandbox: false, reason: 'Linux only (the runner image)' }
  try {
    const browser = await chromium.launch({ headless: true, chromiumSandbox: true })
    await browser.close()
    return { available: true, sandbox: true }
  } catch (sandboxed) {
    try {
      const browser = await chromium.launch({ headless: true, chromiumSandbox: false })
      await browser.close()
      return { available: true, sandbox: false, reason: String((sandboxed as Error).message).split('\n').find(line => /sandbox|root/i.test(line)) ?? 'the sandbox did not start' }
    } catch (error) {
      return { available: false, sandbox: false, reason: String((error as Error).message).split('\n')[0] }
    }
  }
}

// The probe's own Chromiums, like every one the runner's host starts, keep their pipes (Bun's second close, keepBunChildPipes)
keepBunChildPipes()
const probe = await probeChromium()
if (!probe.available) console.log(`[cloud-runner] browser host integration tests skipped: no Chromium for playwright-core here (${probe.reason})`)
else if (!probe.sandbox) console.log(`[cloud-runner] Chromium's sandbox cannot start for this user (${probe.reason}); the test's launcher starts it unsandboxed.`)

/** The wrapper needs Linux's prlimit (limit-run); elsewhere Playwright's own Chromium is started. */
const wrapper = process.platform === 'linux' && spawnSync('prlimit', ['--version']).status === 0
  ? join(import.meta.dir, '..', '..', 'bin', 'chromium')
  : null
if (probe.available && !wrapper) console.log('[cloud-runner] the Chromium wrapper needs prlimit (Linux): Playwright\'s Chromium is started directly')

const launches: LaunchOptions[] = []
const browsers: Browser[] = []
const launch = async (options: LaunchOptions): Promise<Browser> => {
  launches.push(options)
  const browser = await chromium.launch({ ...options, chromiumSandbox: probe.sandbox && options.chromiumSandbox })
  browsers.push(browser)
  return browser
}

interface Seen { method: string; target: string }

async function fakeGateway(): Promise<{ server: Server; port: number; seen: Seen[] }> {
  const seen: Seen[] = []
  const server = createServer((req, res) => {
    seen.push({ method: req.method ?? '', target: req.url ?? '' })
    const url = new URL(req.url ?? '/', 'http://x')
    if (url.hostname === 'blocked.test') {
      res.writeHead(403, { 'X-Nexgile-Sandbox': 'blocked', 'X-Nexgile-Egress-Reason': 'not_allowed', 'Content-Type': 'text/plain' })
      res.end('refused')
      return
    }
    if (url.pathname === '/favicon.ico') {
      res.writeHead(404)
      res.end()
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end('<!doctype html><title>Shop</title><h1>Fixture shop</h1><button>Press me</button>')
  })
  server.on('connect', (req: IncomingMessage, socket: net.Socket) => {
    seen.push({ method: 'CONNECT', target: req.url ?? '' })
    socket.end('HTTP/1.1 403 Forbidden\r\nX-Nexgile-Sandbox: blocked\r\nX-Nexgile-Egress-Reason: not_allowed\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return { server, port: (server.address() as net.AddressInfo).port, seen }
}

/**
 * Chromium's processes started by this test process (its descendants whose program is Chromium's, past
 * any wrapper script), with their nice and OOM score. Without its sandbox (a host that refuses it) Chromium
 * starts its children as /proc/self/exe, so the program is also read from /proc/<pid>/exe.
 */
const CHROMIUM_PROGRAM = /^(chrome|chromium|headless_shell|chrome-headless-shell)$/

function isChromium(pid: string, argv0: string): boolean {
  if (CHROMIUM_PROGRAM.test(basename(argv0))) return true
  try {
    return CHROMIUM_PROGRAM.test(basename(readlinkSync(`/proc/${pid}/exe`)))
  } catch {
    return false
  }
}

function chromiumProcesses(): Array<{ pid: string; cmdline: string; nice: number; oom: number }> {
  const parent = new Map<string, string>()
  const seen: Array<{ pid: string; argv: string[]; nice: number }> = []
  for (const pid of readdirSync('/proc').filter(name => /^\d+$/.test(name))) {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
      const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
      parent.set(pid, fields[1]!)
      seen.push({ pid, argv: readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0'), nice: Number(fields[16]) })
    } catch {
      // The process ended
    }
  }
  const mine = (pid: string): boolean => {
    for (let at = parent.get(pid), hops = 0; at && at !== '0' && hops < 64; at = parent.get(at), hops++) {
      if (at === String(process.pid)) return true
    }
    return false
  }
  const found: Array<{ pid: string; cmdline: string; nice: number; oom: number }> = []
  for (const entry of seen) {
    if (!mine(entry.pid) || !isChromium(entry.pid, entry.argv[0] ?? '')) continue
    try {
      found.push({ pid: entry.pid, cmdline: entry.argv.join(' '), nice: entry.nice, oom: Number(readFileSync(`/proc/${entry.pid}/oom_score_adj`, 'utf8').trim()) })
    } catch {
      // The process ended
    }
  }
  return found
}

describe.skipIf(!probe.available)('the runner\'s browser host on Chromium (RUN-06)', () => {
  let gateway: Awaited<ReturnType<typeof fakeGateway>>
  let host: RunnerBrowserHost
  let configDir: string
  const lines: string[] = []
  let restoreLog: () => void
  const realExecutable = chromium.executablePath()
  const savedEnv = { file: process.env.NEXGILE_CHROMIUM_EXECUTABLE_FILE, nproc: process.env.NEXGILE_COMMAND_NPROC }

  // One host for the file, which the last test shuts down, and counts the earlier tests' calls: the tests are one
  // story, each run after the ones before it (`storySteps`, DSK-13)
  const step = storySteps()

  beforeAll(async () => {
    restoreLog = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
    gateway = await fakeGateway()
    configDir = mkdtempSync(join(tmpdir(), 'runner-browser-'))
    if (wrapper) {
      const names = join(configDir, 'chromium-executable')
      writeFileSync(names, `${realExecutable}\n`)
      process.env.NEXGILE_CHROMIUM_EXECUTABLE_FILE = names
      // The cap limit-run sets: this user's own hard limit (a process may not raise it), as the runner's cap never exceeds it
      const hard = readNprocHardLimit()
      process.env.NEXGILE_COMMAND_NPROC = String(typeof hard === 'number' ? hard : 100_000)
    }
    host = await createHeadlessBrowserHost({
      configDir,
      runnerMode: 'dev',
      browser: { mode: 'allowlist', gateway: { url: `http://127.0.0.1:${gateway.port}/`, host: '127.0.0.1', port: gateway.port }, browsePort: 3129 },
      memberOf: () => 'member-1',
      projectFolderOf: () => null,
      log: { info: () => {}, warn: () => {}, error: () => {} },
      launch,
      ...(wrapper ? { executablePath: wrapper } : {}),
    })
  })

  afterAll(async () => {
    setDisabledFeatures([])
    await host?.shutdown()
    for (const browser of browsers) await browser.close().catch(() => {})
    gateway?.server.close()
    restoreLog?.()
    if (savedEnv.file === undefined) delete process.env.NEXGILE_CHROMIUM_EXECUTABLE_FILE
    else process.env.NEXGILE_CHROMIUM_EXECUTABLE_FILE = savedEnv.file
    if (savedEnv.nproc === undefined) delete process.env.NEXGILE_COMMAND_NPROC
    else process.env.NEXGILE_COMMAND_NPROC = savedEnv.nproc
    rmSync(configDir, { recursive: true, force: true })
  })

  step('says how it is set up, once', () => {
    const line = lines.find(l => l.includes(' runner.browser '))!
    expect(line).toContain('"network":"the allow-list through the gateway"')
    expect(line).toContain(`"chromium":"${wrapper ? 'custom' : 'playwright'}"`)
  })

  step('opens a page through the browser proxy and the gateway', async () => {
    const id = await host.manager.createForSessionAsync('chat-1')
    const result = await host.manager.navigate(id, 'http://shop.test/')
    expect(result).toEqual({ url: 'http://shop.test/', title: 'Shop' })
    const snapshot = await host.manager.getAccessibilitySnapshot(id)
    expect(snapshot.nodes.some(node => node.role === 'heading' && node.name === 'Fixture shop')).toBe(true)
    expect(gateway.seen).toContainEqual({ method: 'GET', target: 'http://shop.test/' })
    // Chromium was asked for its sandbox and the proxy, with the browser's own credential
    const options = launches.at(-1)!
    expect(options.chromiumSandbox).toBe(true)
    // A copy: Bun's toMatchObject writes an asymmetric matcher into the object it checks, and this one is the
    // host's own proxy setting, which the next launch reads again
    expect({ ...options.proxy }).toMatchObject({ server: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+$/), bypass: '<-loopback>', username: 'chromium' })
    if (wrapper) expect(options.executablePath).toBe(wrapper)
  })

  step('a page the gateway refuses fails in the gateway\'s words, by plain HTTP and by CONNECT', async () => {
    const id = await host.manager.createForSessionAsync('chat-1')
    const words = 'blocked.test is not on this workspace\'s allow-list, so the network gateway refused it (403 not_allowed). Ask an organisation admin to allow it in Settings > Network access, or open a site that is on the list.'
    await expect(host.manager.navigate(id, 'http://blocked.test/')).rejects.toThrow(words)
    await expect(host.manager.navigate(id, 'https://blocked.test/')).rejects.toThrow(words)
    expect(gateway.seen).toContainEqual({ method: 'CONNECT', target: 'blocked.test:443' })
    expect(host.metrics.snapshot().refused.not_allowed).toBeGreaterThanOrEqual(2)
  })

  step('what the runner refuses never reaches the gateway', async () => {
    const id = await host.manager.createForSessionAsync('chat-1')
    const before = gateway.seen.length
    await expect(host.manager.navigate(id, 'http://shop.test:8080/')).rejects.toThrow('the cloud browser reaches web ports 80 and 443 only')
    await expect(host.manager.navigate(id, 'http://169.254.169.254/latest/meta-data/')).rejects.toThrow('may not reach')
    await expect(host.manager.navigate(id, 'http://localhost/')).rejects.toThrow('may not reach')
    await expect(host.manager.navigate(id, 'file:///etc/passwd')).rejects.toThrow()
    // The issue's four addresses: each refused in under 2 s, with an error that names it
    for (const [url, named] of [
      ['http://169.254.169.254/', '169.254.169.254 is a local, private or internal address'],
      ['http://10.0.0.1/', '10.0.0.1 is a local, private or internal address'],
      ['http://127.0.0.1:9100/', '127.0.0.1 is a local, private or internal address'],
      ['http://[::1]:9101/', '::1 is a local, private or internal address'],
    ] as const) {
      const started = performance.now()
      await expect(host.manager.navigate(id, url)).rejects.toThrow(named)
      expect(performance.now() - started).toBeLessThan(2_000)
    }
    expect(gateway.seen.slice(before)).toEqual([])
  })

  step('Chromium runs under the process controls, and never without the sandbox', async () => {
    const id = await host.manager.createForSessionAsync('chat-1')
    await host.manager.navigate(id, 'http://shop.test/')
    const processes = chromiumProcesses()
    expect(processes.length).toBeGreaterThan(0)
    if (!wrapper) {
      console.log('[cloud-runner] process controls not checked: no wrapper here')
    } else if (process.getuid?.() === 0) {
      // Root may lower both again (Chromium gives its UI thread nice -8): the runner's uid 10001 cannot
      console.log('[cloud-runner] process controls not checked as root: run as an unprivileged user (the sandboxed run)')
    } else {
      // limit-run's nice 10 holds for every Chromium process (an unprivileged process cannot lower it)
      expect(processes.filter(p => p.nice !== 10)).toEqual([])
      // Chromium sets its own processes' OOM scores from limit-run's 1000: its pages and services stay
      // above the runner's 0, so the OOM killer picks them first; the browser process puts itself back
      // at 0, level with the runner (an unprivileged process may return to the container's starting value).
      // The zygote, a fork server that holds no page, keeps the browser's 0 when the sandbox is off
      const children = processes.filter(p => /--type=/.test(p.cmdline) && !/--type=zygote/.test(p.cmdline))
      expect(children.length).toBeGreaterThan(0)
      expect(children.filter(p => p.oom <= 0)).toEqual([])
    }
    if (probe.sandbox) expect(processes.filter(p => /--no-sandbox/.test(p.cmdline))).toEqual([])
    else console.log('[cloud-runner] sandbox check skipped: this user cannot run the sandbox')
  }, 5_000, process.platform !== 'linux')

  step('RUN-08\'s kill switch: the heartbeat\'s `cloud.browser_tool` ends the pages and Chromium at once, the next call is refused, and Chromium starts again when it goes', async () => {
    const id = await host.manager.createForSessionAsync('chat-switch')
    await host.manager.navigate(id, 'http://shop.test/')
    expect(chromiumProcesses().length).toBeGreaterThan(0)
    // What the status reporter does with a heartbeat answer that lists the key
    const switched = Date.now()
    setDisabledFeatures([BROWSER_TOOL_FEATURE])
    // Gone well before the manager's own 10 s check: the answer itself closes Chromium
    while (chromiumProcesses().length > 0 && Date.now() - switched < 5_000) await new Promise(resolve => setTimeout(resolve, 50))
    if (process.platform === 'linux') expect(chromiumProcesses()).toEqual([])
    expect(Date.now() - switched).toBeLessThan(5_000)
    // The chat's next call: its page ended as lost, and a new one is refused in the switched-off words
    expect(await host.manager.takeBrowserSessionEndAsync('chat-switch')).toEqual({ reason: 'lost', detail: 'the browser was switched off for this workspace' })
    await expect(host.manager.createForSessionAsync('chat-switch')).rejects.toThrow(BROWSER_SWITCHED_OFF)
    await expect(host.manager.createForSessionAsync('chat-other')).rejects.toThrow(BROWSER_SWITCHED_OFF)
    if (process.platform === 'linux') expect(chromiumProcesses()).toEqual([])
    // The next answer without it: the next call starts Chromium again
    setDisabledFeatures([])
    const again = await host.manager.createForSessionAsync('chat-switch')
    expect(await host.manager.navigate(again, 'http://shop.test/')).toEqual({ url: 'http://shop.test/', title: 'Shop' })
    expect(chromiumProcesses().length).toBeGreaterThan(0)
  })

  step('every call is counted for RUN-12', async () => {
    const calls = host.metrics.snapshot().calls
    expect(calls.navigate?.ok).toBeGreaterThanOrEqual(1)
    expect(calls.navigate?.error).toBeGreaterThanOrEqual(2)
    expect(host.metrics.prometheusText()).toContain('runner_browser_calls_total{method="navigate",result="ok"}')
    expect(host.metrics.durations('navigate').length).toBe((calls.navigate?.ok ?? 0) + (calls.navigate?.error ?? 0))
  })

  step('shutdown closes Chromium and the browser proxy', async () => {
    const port = host.network.proxyPort!
    const counts = host.metrics.snapshot()
    await host.shutdown()
    // The counters are logged once at shutdown, with no host or URL in them
    const counters = lines.filter(l => l.includes(' runner.browser_counters '))
    expect(counters).toHaveLength(1)
    expect(counters[0]).toContain(`"refused":${JSON.stringify(counts.refused)}`)
    expect(counters[0]).toContain(`"navigate":${JSON.stringify(counts.calls.navigate)}`)
    expect(counters[0]).not.toMatch(/https?:|169\.254|example\.(com|org)/)
    const refused = await new Promise<boolean>((resolve) => {
      const socket = net.connect(port, '127.0.0.1')
      socket.on('connect', () => { socket.destroy(); resolve(false) })
      socket.on('error', () => resolve(true))
    })
    expect(refused).toBe(true)
    const deadline = Date.now() + 5_000
    while (chromiumProcesses().length > 0 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100))
    if (process.platform === 'linux') expect(chromiumProcesses()).toEqual([])
  })
})
