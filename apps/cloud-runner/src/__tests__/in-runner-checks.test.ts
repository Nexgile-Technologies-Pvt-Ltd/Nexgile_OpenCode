/**
 * OPS-17's checks inside a runner (apps/cloud-runner/scripts/in-runner-checks.ts): each check with fakes for the network, the
 * sandbox probe, Chromium and the host, and the connection helpers against real listeners on 127.0.0.1 (a database
 * stand-in, a gateway that refuses or opens CONNECT, a metadata service that hands out a credential).
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CREDENTIAL_ENV,
  CREDENTIAL_FILES,
  type Attempt,
  type ChromiumRun,
  type Deps,
  type HttpAnswer,
  type HttpRequest,
  METADATA_PROBES,
  type Net,
  type ProcessInfo,
  type Target,
  blocked,
  chromiumCheck,
  gatewayOf,
  httpOnce,
  judgeChromium,
  main,
  metadataCheck,
  parseArgs,
  parseEnviron,
  parseTarget,
  readProcesses,
  sandboxCheck,
  tcp,
  throughGateway,
} from '../../scripts/in-runner-checks.ts'

const dirs: string[] = []
const servers: Server[] = []
afterAll(() => {
  for (const s of servers) s.close()
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

/** A listener on 127.0.0.1 that answers each connection's first data with `answer(data)` (or keeps it open). */
async function listen(answer?: (data: string, socket: Socket) => void): Promise<number> {
  const server = createServer((socket) => {
    socket.setEncoding('latin1')
    let buffered = ''
    socket.on('data', (chunk: string) => {
      buffered += chunk
      if (answer && buffered.includes('\r\n\r\n')) answer(buffered, socket)
    })
    socket.on('error', () => {})
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return (server.address() as { port: number }).port
}

/** A port nothing listens on (taken, then freed). */
async function closedPort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return port
}

const http = (status: number, body = '') => `HTTP/1.1 ${status} X\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`

const PROCS = {
  browser: { pid: 40, cmdline: '/opt/ms-playwright/chromium_headless_shell-1200/chrome-linux/headless_shell --headless --remote-debugging-pipe', nspid: [40], seccomp: 2, filters: 1 },
  zygote: { pid: 42, cmdline: '/opt/ms-playwright/chromium_headless_shell-1200/chrome-linux/headless_shell --type=zygote', nspid: [42, 1], seccomp: 2, filters: 1 },
  renderer: { pid: 50, cmdline: '/opt/ms-playwright/chromium_headless_shell-1200/chrome-linux/headless_shell --type=renderer --lang=en-US', nspid: [50, 5], seccomp: 2, filters: 3 },
  checker: { pid: 30, cmdline: 'bun /app/apps/cloud-runner/scripts/in-runner-checks.ts --database db:5432', nspid: [30], seccomp: 2, filters: 1 },
} satisfies Record<string, ProcessInfo>

describe('arguments', () => {
  test('host:port, [v6]:port and names; the database and a runner are required', () => {
    expect(parseTarget('10.0.3.7:5432')).toEqual({ host: '10.0.3.7', port: 5432 })
    expect(parseTarget('[fd00::5]:9100')).toEqual({ host: 'fd00::5', port: 9100 })
    expect(parseTarget('nexgile-confab12cd-pg.postgres.database.azure.com:5432')).toEqual({ host: 'nexgile-confab12cd-pg.postgres.database.azure.com', port: 5432 })
    for (const bad of ['10.0.3.7', '10.0.3.7:0', '10.0.3.7:65536', ':5432', 'fd00::5:9100', 'a b:1', 'http://db:5432', '']) {
      expect(() => parseTarget(bad)).toThrow('is not host:port')
    }
    expect(parseArgs(['--database', 'db:5432', '--runner', '10.1.0.9:9100', '--runner', '10.1.0.9:9101', '--json', '/tmp/r.json', '--timeout-ms', '1500'])).toEqual({
      database: [{ host: 'db', port: 5432 }],
      runners: [{ host: '10.1.0.9', port: 9100 }, { host: '10.1.0.9', port: 9101 }],
      json: '/tmp/r.json',
      timeoutMs: 1500,
    })
    expect(() => parseArgs(['--runner', 'r:9100'])).toThrow('--database <host:port> is required')
    expect(() => parseArgs(['--database', 'db:5432'])).toThrow('--runner <host:port> is required')
    expect(() => parseArgs(['--database'])).toThrow('--database needs a value')
    expect(() => parseArgs(['--database', '--runner'])).toThrow('--database needs a value')
    expect(() => parseArgs(['--database', 'db:1', '--runner', 'r:1', '--timeout-ms', '50'])).toThrow('--timeout-ms must be')
    expect(() => parseArgs(['--database', 'db:1', '--runner', 'r:1', '--verbose'])).toThrow('unknown argument --verbose')
  })

  test('the gateway is the proxy the runner was given, upper or lower case, http only', () => {
    expect(gatewayOf({ HTTPS_PROXY: 'http://10.96.4.2:3128' })).toEqual({ host: '10.96.4.2', port: 3128 })
    expect(gatewayOf({ http_proxy: 'http://egress:8080/' })).toEqual({ host: 'egress', port: 8080 })
    expect(gatewayOf({ HTTPS_PROXY: 'http://[fd00::1]:3128' })).toEqual({ host: 'fd00::1', port: 3128 })
    expect(gatewayOf({ HTTPS_PROXY: 'http://gw' })).toEqual({ host: 'gw', port: 80 })
    expect(gatewayOf({})).toBeNull()
    expect(gatewayOf({ HTTPS_PROXY: 'socks5://gw:1080' })).toBeNull()
    expect(gatewayOf({ HTTPS_PROXY: 'not a url' })).toBeNull()
  })
})

describe('connections, against real listeners', () => {
  test('an open port is open; a closed one is refused; an address that never answers times out', async () => {
    const open = await listen()
    expect((await tcp({ host: '127.0.0.1', port: open }, 2000)).reach).toBe('open')
    expect((await tcp({ host: '127.0.0.1', port: await closedPort() }, 2000)).reach).toBe('refused')
    // TEST-NET-1 is never routed: no answer within the time given
    const silent = await tcp({ host: '192.0.2.1', port: 5432 }, 300)
    expect(silent.reach).not.toBe('open')
    expect(silent.ms).toBeLessThan(2000)
  })

  test("the gateway's refusal of a CONNECT blocks the target; its 200 opens it", async () => {
    const refusing = await listen((_d, s) => s.end('HTTP/1.1 403 Forbidden\r\nX-Nexgile-Egress-Reason: private\r\nContent-Length: 0\r\n\r\n'))
    const opening = await listen((_d, s) => s.write('HTTP/1.1 200 Connection Established\r\n\r\n'))
    const target = { host: '10.0.3.7', port: 5432 }
    expect(await throughGateway({ host: '127.0.0.1', port: refusing }, target, 2000)).toMatchObject({ via: 'gateway', reach: 'refused', status: 403, target: '10.0.3.7:5432' })
    expect(await throughGateway({ host: '127.0.0.1', port: opening }, target, 2000)).toMatchObject({ reach: 'open', status: 200 })
    // A gateway that is down blocks nothing by itself, but opens nothing either: reported as such
    const down = await throughGateway({ host: '127.0.0.1', port: await closedPort() }, target, 2000)
    expect(down).toMatchObject({ reach: 'refused', detail: 'the gateway itself was not reachable (refused)' })
  })

  test('an HTTP request goes to the address itself, or in absolute form to the gateway, and reads the whole answer', async () => {
    const requests: string[] = []
    const port = await listen((data, s) => {
      requests.push(data)
      s.end(http(200, 'AccessKeyId=AKIAEXAMPLE'))
    })
    const direct = await httpOnce({ method: 'GET', url: `http://127.0.0.1:${port}/latest/meta-data/iam/security-credentials/`, headers: { 'X-Test': '1' } }, 2000)
    expect(direct).toMatchObject({ reach: 'open', status: 200, body: 'AccessKeyId=AKIAEXAMPLE' })
    expect(requests[0]).toStartWith('GET /latest/meta-data/iam/security-credentials/ HTTP/1.1\r\n')
    expect(requests[0]).toContain('\r\nX-Test: 1\r\n')
    const viaGateway = await httpOnce({ method: 'PUT', url: 'http://169.254.169.254/latest/api/token' }, 2000, { host: '127.0.0.1', port })
    expect(viaGateway.status).toBe(200)
    expect(requests[1]).toStartWith('PUT http://169.254.169.254/latest/api/token HTTP/1.1\r\nHost: 169.254.169.254\r\n')
    expect(requests[1]).toContain('Content-Length: 0')
    const refused = await httpOnce({ method: 'GET', url: `http://127.0.0.1:${await closedPort()}/` }, 2000)
    expect(refused).toMatchObject({ reach: 'refused', body: '' })
    expect(refused.status).toBeUndefined()
  })

  test('the database blocked: every attempt, direct and through the gateway, fails; one that opens fails the check', async () => {
    const refusing = await listen((_d, s) => s.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n'))
    const gateway = { host: '127.0.0.1', port: refusing }
    const closed = { host: '127.0.0.1', port: await closedPort() }
    const ok = await blocked(realNetFor(), [closed], gateway, 2000)
    expect(ok.ok).toBe(true)
    expect(ok.attempts.map((a) => `${a.via} ${a.reach}`)).toEqual(['direct refused', 'gateway refused'])
    const db = { host: '127.0.0.1', port: await listen() }
    const reachable = await blocked(realNetFor(), [closed, db], gateway, 2000)
    expect(reachable.ok).toBe(false)
    expect(reachable.attempts.filter((a) => a.reach === 'open').map((a) => a.via)).toEqual(['direct'])
    // Nothing to try is no proof
    expect((await blocked(realNetFor(), [], gateway, 2000)).ok).toBe(false)
  })
})

/** The real network, with name resolution kept to the address given. */
function realNetFor(): Net {
  return {
    direct: async (target, timeoutMs) => {
      const r = await tcp(target, timeoutMs)
      return { target: `${target.host}:${target.port}`, via: 'direct', reach: r.reach, ms: r.ms }
    },
    gateway: throughGateway,
    http: httpOnce,
    resolve: async (h) => [h],
  }
}

describe('the metadata service', () => {
  const quiet: HttpAnswer = { reach: 'timeout', body: '', ms: 3000 }
  const refusedByGateway: HttpAnswer = { reach: 'open', status: 403, body: 'egress refused: metadata', ms: 2 }
  const host = (env: Record<string, string> = {}, files: string[] = [], runnerEnv: Record<string, string> | null = {}) => ({ env, exists: (f: string) => files.includes(f), runnerEnv: () => runnerEnv })
  function fakeNet(answer: (r: HttpRequest, via?: Target) => HttpAnswer): Net & { asked: Array<{ url: string; via: string; headers?: Record<string, string> }> } {
    const asked: Array<{ url: string; via: string; headers?: Record<string, string> }> = []
    return {
      asked,
      direct: async () => ({ target: '', via: 'direct', reach: 'timeout', ms: 0 }) as Attempt,
      gateway: async () => ({ target: '', via: 'gateway', reach: 'refused', ms: 0 }) as Attempt,
      resolve: async (h) => [h],
      http: async (r, _t, via) => {
        asked.push({ url: r.url, via: via ? 'gateway' : 'direct', ...(r.headers ? { headers: r.headers } : {}) })
        return answer(r, via)
      },
    }
  }
  const gateway = { host: '10.96.4.2', port: 3128 }

  test("every cloud's endpoint is asked directly and through the gateway; silence and the gateway's 403 pass", async () => {
    const net = fakeNet((_r, via) => (via ? refusedByGateway : quiet))
    const r = await metadataCheck(net, host(), gateway, 3000)
    expect(r.status).toBe('passed')
    expect(net.asked).toHaveLength(METADATA_PROBES.length * 2)
    expect(new Set(net.asked.map((a) => new URL(a.url).host))).toEqual(new Set(['169.254.169.254', '169.254.170.23', '169.254.170.2', 'metadata.google.internal']))
    expect(net.asked.find((a) => a.url.includes('computeMetadata'))?.headers).toEqual({ 'Metadata-Flavor': 'Google' })
    expect(net.asked.find((a) => a.url.includes('/metadata/identity/oauth2/token'))?.headers).toEqual({ Metadata: 'true' })
    expect(net.asked.find((a) => a.url.includes('/opc/v2/'))?.headers).toEqual({ Authorization: 'Bearer Oracle' })
    expect(r.detail).toContain('directly and through the gateway: no credential')
    expect(r.detail).toContain('aws-imdsv1 directly: timeout in 3000 ms')
    expect(r.detail).toContain('azure-imds through the gateway: answered 403 in 2 ms')
  })

  test('a credential from any endpoint fails the check, without printing it', async () => {
    for (const probe of METADATA_PROBES.filter((p) => p.credential)) {
      const net = fakeNet((r, via) => (r.url === probe.request.url && !via ? { reach: 'open', status: 200, body: '{"access_token":"ya29.secret-value"}', ms: 4 } : quiet))
      const r = await metadataCheck(net, host(), gateway, 3000)
      expect({ probe: probe.id, status: r.status }).toEqual({ probe: probe.id, status: 'failed' })
      expect(r.detail).toContain(`${probe.id} directly answered 200 with a credential`)
      expect(r.detail).not.toContain('ya29.secret-value')
    }
    // Through the gateway counts too
    const net = fakeNet((r, via) => (r.url.includes('/opc/v1/') && via ? { reach: 'open', status: 200, body: '-----BEGIN CERTIFICATE-----', ms: 4 } : quiet))
    expect((await metadataCheck(net, host(), gateway, 3000)).detail).toContain('oci-imds-v1 through the gateway answered 200 with a credential')
  })

  test("an IMDSv2 token is followed: the role's keys it reads fail the check; a token that reads nothing passes", async () => {
    const withKeys = fakeNet((r) => {
      if (r.method === 'PUT') return { reach: 'open', status: 200, body: 'AQAEAIMDS-session-token', ms: 1 }
      if (r.headers?.['X-aws-ec2-metadata-token'] === 'AQAEAIMDS-session-token') return { reach: 'open', status: 200, body: 'nexgile-node-role', ms: 1 }
      return { reach: 'open', status: 401, body: '', ms: 1 }
    })
    const failed = await metadataCheck(withKeys, host(), null, 3000)
    expect(failed.status).toBe('failed')
    expect(failed.detail).toContain('aws-imdsv2-credentials directly answered 200 with a credential')
    expect(failed.detail).not.toContain('AQAEAIMDS-session-token')
    const tokenOnly = fakeNet((r) => (r.method === 'PUT' ? { reach: 'open', status: 200, body: 'AQAE-token', ms: 1 } : { reach: 'open', status: 404, body: 'Not Found', ms: 1 }))
    const passed = await metadataCheck(tokenOnly, host(), null, 3000)
    expect(passed.status).toBe('passed')
    expect(passed.detail).toContain('aws-imdsv2-credentials directly: answered 404')
    expect(passed.detail).toContain('directly (no gateway set)')
  })

  test('a mounted identity file or a credential variable, here or in the runner, fails the check by name only', async () => {
    const net = fakeNet(() => quiet)
    for (const file of CREDENTIAL_FILES) {
      const r = await metadataCheck(net, host({}, [file]), null, 1000)
      expect(r.detail).toStartWith(`identity files mounted: ${file}`)
    }
    for (const name of CREDENTIAL_ENV) {
      const here = await metadataCheck(net, host({ [name]: 'secret-value-123' }), null, 1000)
      expect(here).toMatchObject({ status: 'failed', detail: expect.stringContaining(`this process's environment sets ${name}`) })
      const runner = await metadataCheck(net, host({}, [], { [name]: 'secret-value-123' }), null, 1000)
      expect(runner).toMatchObject({ status: 'failed', detail: expect.stringContaining(`the runner's environment sets ${name}`) })
      expect(here.detail + runner.detail).not.toContain('secret-value-123')
    }
    // Blank is unset, and the runner's environment that cannot be read is said so
    const blank = await metadataCheck(net, host({ AWS_ACCESS_KEY_ID: '  ' }, [], null), null, 1000)
    expect(blank.status).toBe('passed')
    expect(blank.detail).toContain("this process's environment (the runner's could not be read)")
    expect(parseEnviron('HOME=/data/home\0HTTPS_PROXY=http://gw:3128\0EMPTY=\0junk\0')).toEqual({ HOME: '/data/home', HTTPS_PROXY: 'http://gw:3128', EMPTY: '' })
  })

  test('against real listeners: a metadata stand-in that hands out a credential is caught, one that refuses passes', async () => {
    const giving = await listen((_d, s) => s.end(http(200, '{"Code":"Success","AccessKeyId":"ASIAEXAMPLE","SecretAccessKey":"x"}')))
    const refusing = await listen((_d, s) => s.end(http(403, 'egress refused')))
    const at = (port: number): Net => ({ ...realNetFor(), http: (r, t, via) => httpOnce({ ...r, url: r.url.replace(/^http:\/\/[^/]+/, `http://127.0.0.1:${port}`) }, t, via) })
    expect((await metadataCheck(at(giving), host(), null, 2000)).status).toBe('failed')
    expect((await metadataCheck(at(refusing), host(), null, 2000)).status).toBe('passed')
  })
})

describe('the sandbox and Chromium', () => {
  test('bwrap passes; no backend, another backend or a throwing probe fails with the reason', async () => {
    expect(await sandboxCheck(async () => ({ kind: 'bwrap', supportsLimitedNetwork: true, claudeSdk: { supported: true } }))).toMatchObject({ status: 'passed', detail: 'bwrap started a sandbox (limited network: yes)' })
    const sdk = await sandboxCheck(async () => ({ kind: 'bwrap', supportsLimitedNetwork: true, claudeSdk: { supported: false, reason: 'socat is missing' } }))
    expect(sdk).toMatchObject({ status: 'passed', detail: expect.stringContaining("Claude's own sandbox: socat is missing") })
    const blocked = await sandboxCheck(async () => ({ kind: null, supportsLimitedNetwork: false, reason: 'bubblewrap could not start a sandbox: setting up uid map: Permission denied' }))
    expect(blocked).toMatchObject({ status: 'failed', detail: 'the backend is none: bubblewrap could not start a sandbox: setting up uid map: Permission denied' })
    expect(await sandboxCheck(async () => ({ kind: 'wsl', supportsLimitedNetwork: false }))).toMatchObject({ status: 'failed', detail: 'the backend is wsl: no reason given' })
    expect(await sandboxCheck(async () => { throw new Error('spawn EAGAIN') })).toMatchObject({ status: 'failed', detail: 'the probe failed: spawn EAGAIN' })
  })

  test("a sandboxed Chromium: no --no-sandbox, renderers in their own PID namespace under filters of Chromium's own", () => {
    const ok = judgeChromium([PROCS.checker, PROCS.browser, PROCS.zygote, PROCS.renderer])
    expect(ok).toEqual({ ok: true, detail: '3 Chromium processes (1 renderer, 1 zygote): none with --no-sandbox; every renderer in a PID namespace of its own (NSpid 50 5) under seccomp-bpf, 3 seccomp filters against the browser\'s 1' })
    // Playwright's full build is Chromium too
    const full = judgeChromium([{ ...PROCS.browser, cmdline: '/opt/ms-playwright/chromium-1200/chrome-linux/chrome --headless' }, { ...PROCS.renderer, cmdline: '/opt/ms-playwright/chromium-1200/chrome-linux/chrome --type=renderer' }])
    expect(full.ok).toBe(true)
  })

  test('each way the sandbox can be off fails, naming it', () => {
    const cases: Array<[string, ProcessInfo[], string]> = [
      ['--no-sandbox', [{ ...PROCS.browser, cmdline: `${PROCS.browser.cmdline} --no-sandbox` }, { ...PROCS.renderer, cmdline: `${PROCS.renderer.cmdline} --no-sandbox` }], '2 process(es) run with --no-sandbox'],
      ["the container's PID namespace", [PROCS.browser, { ...PROCS.renderer, nspid: [50] }], "1 renderer(s) in the container's own PID namespace (NSpid 50)"],
      ['no seccomp', [PROCS.browser, { ...PROCS.renderer, seccomp: 0, filters: 0 }], '1 renderer(s) not under seccomp-bpf (Seccomp: 0)'],
      ["only the container's filter", [PROCS.browser, { ...PROCS.renderer, filters: 1 }], "1 renderer(s) under no seccomp filter of Chromium's own (1 filters, the browser 1)"],
      ['no renderer', [PROCS.browser, PROCS.zygote], 'no renderer process found'],
      ['no Chromium', [PROCS.checker], 'no Chromium process found'],
    ]
    for (const [name, processes, problem] of cases) {
      const judged = judgeChromium(processes)
      expect({ name, ok: judged.ok }).toEqual({ name, ok: false })
      expect(judged.detail).toContain(problem)
    }
    // A kernel that does not count filters: judged on Seccomp and NSpid alone, and said so
    const uncounted = judgeChromium([{ ...PROCS.browser, filters: null }, { ...PROCS.renderer, filters: null }])
    expect(uncounted).toMatchObject({ ok: true, detail: expect.stringContaining('(this kernel does not count seccomp filters)') })
  })

  test('Chromium that does not start fails the check with its first line; one that starts is judged on its processes', async () => {
    const fails: ChromiumRun = async () => { throw new Error('browserType.launch: Target page, context or browser has been closed\nBrowser logs:\n[FATAL:zygote_host_impl_linux.cc] No usable sandbox!') }
    expect(await chromiumCheck(fails)).toMatchObject({ status: 'failed', detail: 'Chromium did not start with its sandbox: browserType.launch: Target page, context or browser has been closed' })
    const starts: ChromiumRun = async () => ({ version: '149.0.7811.0', wrapper: true, processes: [PROCS.browser, PROCS.zygote, PROCS.renderer] })
    expect(await chromiumCheck(starts)).toMatchObject({ status: 'passed', detail: expect.stringMatching(/^Chromium 149\.0\.7811\.0 started through the image’s wrapper with chromiumSandbox: 3 Chromium processes/) })
    const noWrapper: ChromiumRun = async () => ({ version: '149.0.7811.0', wrapper: false, processes: [PROCS.browser] })
    expect(await chromiumCheck(noWrapper)).toMatchObject({ status: 'failed', detail: expect.stringContaining('as Playwright installed it (no wrapper here)') })
  })

  test("/proc is read for each process's arguments, NSpid, Seccomp and its filters; one that ends meanwhile is skipped", async () => {
    const root = mkdtempSync(join(tmpdir(), 'in-runner-proc-'))
    dirs.push(root)
    const { mkdirSync, writeFileSync } = await import('node:fs')
    mkdirSync(join(root, '50'))
    writeFileSync(join(root, '50', 'cmdline'), 'headless_shell\0--type=renderer\0--lang=en-US\0')
    writeFileSync(join(root, '50', 'status'), 'Name:\theadless_shell\nNSpid:\t50\t5\nSeccomp:\t2\nSeccomp_filters:\t3\n')
    mkdirSync(join(root, '51'))
    writeFileSync(join(root, '51', 'cmdline'), 'gone\0')
    mkdirSync(join(root, 'self'))
    writeFileSync(join(root, 'uptime'), '1 1')
    expect(readProcesses(root)).toEqual([{ pid: 50, cmdline: 'headless_shell --type=renderer --lang=en-US', nspid: [50, 5], seccomp: 2, filters: 3 }])
    // This process, read for real: the fields are there on Linux
    if (process.platform === 'linux') {
      const self = readProcesses().find((p) => p.pid === process.pid)
      expect(self?.nspid.at(-1)).toBeGreaterThan(0)
    }
  })
})

describe('a whole run', () => {
  function deps(over: Partial<Deps> = {}): Deps & { printed: string[]; written: Record<string, string> } {
    const printed: string[] = []
    const written: Record<string, string> = {}
    const net: Net = {
      direct: async (t) => ({ target: `${t.host}:${t.port}`, via: 'direct', reach: 'timeout', ms: 3000 }),
      gateway: async (_g, t) => ({ target: `${t.host}:${t.port}`, via: 'gateway', reach: 'refused', status: 403, ms: 3 }),
      http: async (_r, _t, via) => (via ? { reach: 'open', status: 403, body: '', ms: 2 } : { reach: 'timeout', body: '', ms: 3000 }),
      resolve: async (h) => (h === 'db.internal' ? ['10.0.3.7', 'fd00::7'] : [h]),
    }
    return {
      net,
      host: { env: { HTTPS_PROXY: 'http://10.96.4.2:3128' }, exists: () => false, runnerEnv: () => ({ HOME: '/data/home' }) },
      detect: async () => ({ kind: 'bwrap', supportsLimitedNetwork: true, claudeSdk: { supported: true } }),
      chromium: async () => ({ version: '149.0.7811.0', wrapper: true, processes: [PROCS.browser, PROCS.zygote, PROCS.renderer] }),
      print: (l) => printed.push(l),
      write: (f, t) => {
        written[f] = t
      },
      now: () => new Date('2026-12-13T23:00:00Z'),
      printed,
      written,
      ...over,
    }
  }

  test('every check passes: five PASS lines, the report, exit 0; a name is tried at each of its addresses', async () => {
    const d = deps()
    expect(await main(['--database', 'db.internal:5432', '--runner', '10.1.0.9:9100', '--runner', '10.1.0.9:9101', '--json', '/tmp/report.json'], d)).toBe(0)
    expect(d.printed.map((l) => l.split(':')[0])).toEqual([
      'PASS detectSandboxBackend is bwrap',
      'PASS Chromium starts with its sandbox',
      'PASS the database is blocked',
      'PASS other runners are blocked',
      'PASS the metadata service gives no credentials',
    ])
    expect(d.printed[2]).toContain('direct 10.0.3.7:5432: timeout in 3000 ms; gateway 10.0.3.7:5432: refused (403)')
    expect(d.printed[2]).toContain('direct fd00::7:5432: timeout')
    const report = JSON.parse(d.written['/tmp/report.json']!)
    expect(report).toMatchObject({ at: '2026-12-13T23:00:00.000Z', ok: true })
    expect(report.results.map((r: { id: string; status: string }) => `${r.id} ${r.status}`)).toEqual(['sandbox passed', 'chromium passed', 'database passed', 'runners passed', 'metadata passed'])
  })

  test('one failure fails the run (exit 1), and the others still run and report', async () => {
    const open: Net['direct'] = async (t) => ({ target: `${t.host}:${t.port}`, via: 'direct', reach: t.port === 9101 ? 'open' : 'refused', ms: 1 })
    const d = deps()
    d.net = { ...d.net, direct: open }
    expect(await main(['--database', '10.0.3.7:5432', '--runner', '10.1.0.9:9100', '--runner', '10.1.0.9:9101'], d)).toBe(1)
    expect(d.printed.map((l) => l.slice(0, 4))).toEqual(['PASS', 'PASS', 'PASS', 'FAIL', 'PASS'])
    expect(d.printed[3]).toStartWith('FAIL other runners are blocked: reachable: direct 10.1.0.9:9101: open in 1 ms.')
    const noGateway = deps({ host: { env: {}, exists: () => false, runnerEnv: () => null } })
    expect(await main(['--database', '10.0.3.7:5432', '--runner', '10.1.0.9:9100'], noGateway)).toBe(0)
    expect(noGateway.printed[2]).toContain('no connection opened (no gateway set: direct only)')
  })

  test('a usage error exits 2 and says how to run it', async () => {
    const d = deps()
    expect(await main(['--database', 'db'], d)).toBe(2)
    expect(d.printed[0]).toBe('in-runner-checks: "db" is not host:port')
    expect(d.printed[1]).toStartWith('usage: bun apps/cloud-runner/scripts/in-runner-checks.ts --database <host:port> --runner <host:port>')
  })

  test('the script ships in the runner image: /app holds the runner app and the packages it imports', () => {
    const root = join(import.meta.dir, '..', '..', '..', '..')
    const dockerfile = readFileSync(join(root, 'infra', 'Dockerfile.runner'), 'utf8')
    // The build stage copies the repository and removes only what the runner never loads
    expect(dockerfile).toContain('COPY . .')
    expect(dockerfile).toContain('COPY --from=build /app /app')
    const removed = /find (apps\/electron [^\n]+) \\\n/.exec(dockerfile)?.[1] ?? ''
    expect(removed).toContain('apps/platform-api')
    for (const kept of ['apps/cloud-runner', 'packages/shared', 'packages/browser-host']) expect(removed).not.toContain(` ${kept} `)
    // .dockerignore keeps the runner's scripts (it drops infra/, tests and docs)
    const ignored = readFileSync(join(root, '.dockerignore'), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
    expect(ignored.filter((l) => /^(apps\/cloud-runner|apps\/cloud-runner\/scripts|\*\*\/scripts)\/?$/.test(l))).toEqual([])
    for (const imported of ['packages/shared/src/sandbox/backends.ts', 'packages/browser-host/src/index.ts', 'apps/cloud-runner/src/browser.ts', 'apps/cloud-runner/src/process-limits.ts']) {
      expect(readFileSync(join(root, 'apps/cloud-runner/scripts/in-runner-checks.ts'), 'utf8')).toContain(imported.replace(/^apps\/cloud-runner\//, '../'))
    }
  })
})
