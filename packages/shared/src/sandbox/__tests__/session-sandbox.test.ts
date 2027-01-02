/**
 * The session sandbox for real (issue #11): the egress proxy, and on Linux
 * with bubblewrap, commands and a stdio MCP server running inside it.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { spawn } from 'child_process'
import { createServer, type Server } from 'http'
import net from 'net'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { bypassesUpstream, startEgressProxy } from '../egress-proxy.ts'
import { detectSandboxBackend } from '../backends.ts'
import { OWN_SYSTEM_ENV } from '../own-system.ts'
import { PRLIMIT_PATHS, removeAbandonedFolders, SANDBOX_NPROC_ENV, SANDBOX_OWN_NPROC_ENV, SessionSandbox, SandboxUnavailableError, sandboxNprocFromEnv } from '../session-sandbox.ts'
import { normalizeSandboxSettings, type SandboxSettings } from '../settings.ts'
import { McpClientPool } from '../../mcp/mcp-pool.ts'

let web: Server
let webPort = 0
const hits: string[] = []

beforeAll(async () => {
  web = createServer((req, res) => {
    hits.push(`${req.headers.host} ${req.url}`)
    res.end(`hello from ${req.url}`)
  })
  await new Promise<void>(resolve => web.listen(0, '0.0.0.0', resolve))
  webPort = (web.address() as net.AddressInfo).port
})

afterAll(() => {
  web.close()
})

function run(file: string, args: string[], options: { cwd: string; env?: Record<string, string> }): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(file, args, { cwd: options.cwd, env: { ...process.env, ...options.env } })
    let out = ''
    child.stdout.on('data', d => { out += d })
    child.stderr.on('data', d => { out += d })
    child.on('exit', code => resolve({ code, out }))
  })
}

/**
 * The allowed host of the proxy tests, a loopback address the web server answers on. macOS routes only
 * 127.0.0.1 on its loopback interface (127.0.0.2 does not answer there); Linux keeps 127.0.0.2, apart
 * from the proxy's own 127.0.0.1.
 */
const ALLOWED_IP = process.platform === 'darwin' ? '127.0.0.1' : '127.0.0.2'

/** Talks HTTP/1.1 through a proxy by hand, so the test does not depend on curl. */
function viaProxy(connect: () => net.Socket, request: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect()
    let data = ''
    socket.on('data', d => { data += d })
    socket.on('end', () => resolve(data))
    socket.on('error', reject)
    socket.write(request)
    setTimeout(() => { socket.destroy(); resolve(data) }, 3000)
  })
}

describe('removeAbandonedFolders', () => {
  it('removes what an ended process left behind, and nothing else', async () => {
    const root = mkdtempSync(join(tmpdir(), 'nx-abandoned-'))
    const ended = spawn(process.execPath, ['-e', ''])
    await new Promise(resolve => ended.once('exit', resolve))
    const make = (name: string, owner?: string) => {
      mkdirSync(join(root, name, 'tmp', 'embedded-pg'), { recursive: true })
      if (owner !== undefined) writeFileSync(join(root, name, 'owner'), owner)
    }
    make('nxsbx-ended-1', String(ended.pid))
    make('nxsbx-mine-1', String(process.pid))
    make('nxsbx-older-version', undefined)
    make('nxsbx-unreadable', 'x')
    make('nxsbx-zero', '0')
    make('somebody-else', String(ended.pid))
    removeAbandonedFolders(root)
    expect(readdirSync(root).sort()).toEqual(['nxsbx-mine-1', 'nxsbx-older-version', 'nxsbx-unreadable', 'nxsbx-zero', 'somebody-else'])
    expect(() => removeAbandonedFolders(join(root, 'missing'))).not.toThrow()
    rmSync(root, { recursive: true, force: true })
  })
})

describe('egress proxy', () => {
  it('lets allowed hosts through (HTTP and CONNECT) and refuses the rest', async () => {
    const decisions: string[] = []
    const proxy = await startEgressProxy({ port: 0 }, {
      isAllowed: host => host === ALLOWED_IP,
      upstream: null,
      onDecision: d => decisions.push(`${d.host}:${d.allowed}`),
    })
    const connect = () => net.connect(proxy.port!, '127.0.0.1')

    const allowed = await viaProxy(connect, `GET http://${ALLOWED_IP}:${webPort}/plain HTTP/1.1\r\nHost: ${ALLOWED_IP}:${webPort}\r\nConnection: close\r\n\r\n`)
    expect(allowed).toContain('200 OK')
    expect(allowed).toContain('hello from /plain')

    const blocked = await viaProxy(connect, `GET http://127.0.0.3:${webPort}/nope HTTP/1.1\r\nHost: 127.0.0.3\r\nConnection: close\r\n\r\n`)
    expect(blocked).toContain('403')
    expect(blocked).toContain('not on the allow-list')

    const tunnel = await viaProxy(connect, `CONNECT ${ALLOWED_IP}:${webPort} HTTP/1.1\r\nHost: ${ALLOWED_IP}:${webPort}\r\n\r\nGET /tunnel HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`)
    expect(tunnel).toContain('200 Connection Established')
    expect(tunnel).toContain('hello from /tunnel')

    const refusedTunnel = await viaProxy(connect, `CONNECT evil.example:443 HTTP/1.1\r\nHost: evil.example:443\r\n\r\n`)
    expect(refusedTunnel).toContain('403 Forbidden')

    expect(hits.some(h => h.includes('/nope'))).toBe(false)
    expect(decisions).toEqual([`${ALLOWED_IP}:true`, '127.0.0.3:false', `${ALLOWED_IP}:true`, 'evil.example:false'])
    await proxy.close()
  })

  it('honours NO_PROXY ranges for the upstream', () => {
    expect(bypassesUpstream('10.1.2.3', '10.0.0.0/8')).toBe(true)
    expect(bypassesUpstream('11.1.2.3', '10.0.0.0/8')).toBe(false)
    expect(bypassesUpstream('api.internal.corp', '.internal.corp')).toBe(true)
    expect(bypassesUpstream('example.com', 'localhost')).toBe(false)
  })

  it('chains allowed tunnels through an upstream proxy', async () => {
    const seen: string[] = []
    const upstream = await startEgressProxy({ port: 0 }, { isAllowed: (host) => { seen.push(host); return true }, upstream: null })
    const proxy = await startEgressProxy({ port: 0 }, { isAllowed: () => true, upstream: `http://127.0.0.1:${upstream.port}`, noProxy: '' })
    // The upstream sees the tunnel request (it cannot resolve the made-up name, so it answers 502).
    // Each CONNECT carries Host, as HTTP/1.1 clients send it: Bun before 1.4.0 answers 400 without one.
    const out = await viaProxy(() => net.connect(proxy.port!, '127.0.0.1'), `CONNECT chain-check.invalid:443 HTTP/1.1\r\nHost: chain-check.invalid:443\r\n\r\n`)
    expect(seen).toEqual(['chain-check.invalid'])
    expect(out).toContain('502')
    // Loopback never goes upstream
    const local = await viaProxy(() => net.connect(proxy.port!, '127.0.0.1'), `CONNECT ${ALLOWED_IP}:${webPort} HTTP/1.1\r\nHost: ${ALLOWED_IP}:${webPort}\r\n\r\nGET /local HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`)
    expect(local).toContain('hello from /local')
    expect(seen).toEqual(['chain-check.invalid'])
    await proxy.close()
    await upstream.close()
  })
})

describe('egress proxy: clients and upstream refusals (RUN-06)', () => {
  const basic = (user: string, password: string) => `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`

  it('serves only an authorized client, before looking at the host', async () => {
    const decisions: string[] = []
    const asked: string[] = []
    const proxy = await startEgressProxy({ port: 0 }, {
      authorize: req => req.headers['proxy-authorization'] === basic('browser', 'right'),
      isAllowed: (host) => { asked.push(host); return host === ALLOWED_IP },
      upstream: null,
      onDecision: d => decisions.push(`${d.host}:${d.allowed}:${d.reason ?? ''}`),
    })
    const connect = () => net.connect(proxy.port!, '127.0.0.1')
    const plain = await viaProxy(connect, `GET http://${ALLOWED_IP}:${webPort}/no-auth HTTP/1.1\r\nHost: ${ALLOWED_IP}:${webPort}\r\nConnection: close\r\n\r\n`)
    expect(plain).toContain('407 Proxy Authentication Required')
    expect(plain).toContain('X-Nexgile-Egress-Reason: unauthorized')
    const wrong = await viaProxy(connect, `CONNECT ${ALLOWED_IP}:${webPort} HTTP/1.1\r\nHost: ${ALLOWED_IP}:${webPort}\r\nProxy-Authorization: ${basic('browser', 'wrong')}\r\n\r\n`)
    expect(wrong).toContain('407 Proxy Authentication Required')
    expect(asked).toEqual([])
    const right = await viaProxy(connect, `CONNECT ${ALLOWED_IP}:${webPort} HTTP/1.1\r\nHost: ${ALLOWED_IP}:${webPort}\r\nProxy-Authorization: ${basic('browser', 'right')}\r\n\r\nGET /with-auth HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`)
    expect(right).toContain('hello from /with-auth')
    // A throwing check refuses
    const throwing = await startEgressProxy({ port: 0 }, { authorize: () => { throw new Error('boom') }, isAllowed: () => true, upstream: null })
    expect(await viaProxy(() => net.connect(throwing.port!, '127.0.0.1'), `CONNECT ${ALLOWED_IP}:${webPort} HTTP/1.1\r\nHost: ${ALLOWED_IP}:${webPort}\r\n\r\n`)).toContain('407')
    expect(hits.some(h => h.includes('/no-auth'))).toBe(false)
    expect(decisions).toEqual([`${ALLOWED_IP}:false:unauthorized`, `${ALLOWED_IP}:false:unauthorized`, `${ALLOWED_IP}:true:`])
    await throwing.close()
    await proxy.close()
  })

  it('passes on an upstream 503 (its limit) but never a 407 meant for this proxy, and keeps only a word as the reason', async () => {
    // A stand-in upstream that answers every CONNECT with the status and reason named in the host
    const answers: Record<string, string> = {
      'limit.test': 'HTTP/1.1 503 Service Unavailable\r\nX-Nexgile-Egress-Reason: limit\r\n\r\n',
      'auth.test': 'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="corp"\r\n\r\n',
      'odd.test': 'HTTP/1.1 403 Forbidden\r\nX-Nexgile-Egress-Reason: not allowed\r\nInjected: yes\r\n\r\n',
    }
    const upstream = net.createServer(socket => socket.once('data', chunk => {
      const host = /^CONNECT ([^:]+):/.exec(chunk.toString('latin1'))?.[1] ?? ''
      socket.end(answers[host] ?? 'HTTP/1.1 500 Oops\r\n\r\n')
    }))
    await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve))
    const port = (upstream.address() as net.AddressInfo).port
    const proxy = await startEgressProxy({ port: 0 }, { isAllowed: () => true, upstream: `http://127.0.0.1:${port}`, noProxy: '' })
    const connect = () => net.connect(proxy.port!, '127.0.0.1')
    const ask = (host: string) => viaProxy(connect, `CONNECT ${host}:443 HTTP/1.1\r\nHost: ${host}:443\r\n\r\n`)
    const limit = await ask('limit.test')
    expect(limit).toStartWith('HTTP/1.1 503 Service Unavailable\r\n')
    expect(limit).toContain('X-Nexgile-Egress-Reason: limit')
    const auth = await ask('auth.test')
    expect(auth).toStartWith('HTTP/1.1 502 Bad Gateway\r\n')
    expect(auth).not.toContain('Proxy-Authenticate')
    const odd = await ask('odd.test')
    expect(odd).toStartWith('HTTP/1.1 403 Forbidden\r\n')
    expect(odd).not.toContain('X-Nexgile-Egress-Reason')
    expect(odd).not.toContain('Injected')
    expect(await ask('other.test')).toStartWith('HTTP/1.1 502 Bad Gateway\r\n')
    await proxy.close()
    await new Promise<void>(resolve => upstream.close(() => resolve()))
  })

  it('reports what the upstream refused, with its reason, and when it is not reached', async () => {
    const upstream = await startEgressProxy({ port: 0 }, { isAllowed: host => host === 'allowed.test', upstream: null, checkAddress: () => 'private_address', lookup: async () => [{ address: '10.0.0.1', family: 4 }] })
    const refusals: string[] = []
    const proxy = await startEgressProxy({ port: 0 }, {
      isAllowed: () => true,
      upstream: `http://127.0.0.1:${upstream.port}`,
      noProxy: '',
      onUpstreamRefused: r => refusals.push(`${r.kind} ${r.host}:${r.port} ${r.status} ${r.reason}`),
    })
    const connect = () => net.connect(proxy.port!, '127.0.0.1')
    // The upstream's refusal is passed on with its reason (RUN-16: a sandboxed command sees the gateway's answer)
    const notListed = await viaProxy(connect, `CONNECT not-listed.test:443 HTTP/1.1\r\nHost: not-listed.test:443\r\n\r\n`)
    expect(notListed).toStartWith('HTTP/1.1 403 Forbidden\r\n')
    expect(notListed).toContain('X-Nexgile-Egress-Reason: not_allowed')
    const privateOne = await viaProxy(connect, `CONNECT allowed.test:443 HTTP/1.1\r\nHost: allowed.test:443\r\n\r\n`)
    expect(privateOne).toStartWith('HTTP/1.1 403 Forbidden\r\n')
    expect(privateOne).toContain('X-Nexgile-Egress-Reason: private_address')
    const plain = await viaProxy(connect, `GET http://not-listed.test/x?q=1 HTTP/1.1\r\nHost: not-listed.test\r\nConnection: close\r\n\r\n`)
    expect(plain).toContain('403')
    expect(plain.toLowerCase()).toContain('x-nexgile-sandbox: blocked')
    await upstream.close()
    const gone = await viaProxy(connect, `CONNECT allowed.test:443 HTTP/1.1\r\nHost: allowed.test:443\r\n\r\n`)
    expect(gone).toStartWith('HTTP/1.1 502 Bad Gateway\r\n')
    expect(refusals).toEqual([
      'connect not-listed.test:443 403 not_allowed',
      'connect allowed.test:443 403 private_address',
      'http not-listed.test:80 403 not_allowed',
      'connect allowed.test:443 null null',
    ])
    await proxy.close()
  })
})

describe('requireSandbox', () => {
  it('refuses to run a command when no sandbox is available', async () => {
    const sandbox = new SessionSandbox({
      sessionId: 'no-backend',
      loadSettings: () => normalizeSandboxSettings({ enabled: true, requireSandbox: true }),
      detectBackend: async () => ({ kind: null, supportsLimitedNetwork: false, reason: 'nothing here' }),
    })
    await expect(sandbox.wrapShellCommand('true', tmpdir())).rejects.toBeInstanceOf(SandboxUnavailableError)
    const runsOnHost = new SessionSandbox({
      sessionId: 'no-backend-2',
      loadSettings: () => normalizeSandboxSettings({ enabled: true }),
      detectBackend: async () => ({ kind: null, supportsLimitedNetwork: false, reason: 'nothing here' }),
    })
    expect(await runsOnHost.wrapShellCommand('true', tmpdir())).toEqual({ command: 'true', env: {}, sandboxed: false })
  })
})

// The cloud runner's cap (Linux) and the sandboxes of Linux and macOS, with a short folder in /var/tmp: not on Windows
describe.skipIf(process.platform === 'win32')('the process cap in front of bubblewrap (RUN-16)', () => {
  const prlimit = PRLIMIT_PATHS.find(path => existsSync(path))
  const withPrlimit = prlimit ? it : it.skip
  const stand = (nproc?: () => number | undefined, kind: 'bwrap' | 'sandbox-exec' = 'bwrap') => new SessionSandbox({
    sessionId: `nproc-${kind}`,
    homeDir: mkdtempSync('/var/tmp/nx-sbx-nproc-'),
    loadSettings: () => normalizeSandboxSettings({ enabled: true, network: 'open' }),
    detectBackend: async () => ({ kind, supportsLimitedNetwork: true }),
    ...(nproc ? { nproc } : {}),
  })

  withPrlimit('puts prlimit with the cap (soft and hard) in front of bwrap, read on every command', async () => {
    let cap: number | undefined = 1792
    const sandbox = stand(() => cap)
    const wrapped = await sandbox.wrapSpawn('bash', ['-c', 'true'], tmpdir())
    expect(wrapped.file).toBe(prlimit!)
    // the command goes before the agent that runs it when the memory is used up
    expect(wrapped.args.slice(0, 6)).toEqual(['--nproc=1792:1792', '/bin/sh', '-c', 'echo 1000 > /proc/self/oom_score_adj || exit 125; exec "$@"', 'first-to-go', 'bwrap'])
    expect(wrapped.args.slice(-3)).toEqual(['bash', '-c', 'true'])
    expect(wrapped.sandboxed).toBe(true)
    expect((await sandbox.wrapShellCommand('echo hi', tmpdir())).command).toStartWith(`exec ${prlimit} --nproc=1792:1792 /bin/sh -c `)
    cap = undefined
    expect((await sandbox.wrapSpawn('bash', ['-c', 'true'], tmpdir())).file).toBe('bwrap')
    for (const bad of [0, -1, 1.5, Number.NaN]) {
      cap = bad
      await expect(sandbox.wrapSpawn('bash', ['-c', 'true'], tmpdir())).rejects.toBeInstanceOf(SandboxUnavailableError)
    }
    await sandbox.dispose()
  })

  withPrlimit('lets what has to outlive the commands go later', async () => {
    const sandbox = new SessionSandbox({
      sessionId: 'later', homeDir: mkdtempSync('/var/tmp/nx-sbx-later-'), nproc: () => 1792, oomScore: 400,
      loadSettings: () => normalizeSandboxSettings({ enabled: true, network: 'open' }),
      detectBackend: async () => ({ kind: 'bwrap', supportsLimitedNetwork: true }),
    })
    expect((await sandbox.wrapSpawn('dockerd', [], tmpdir())).args[3]).toBe('echo 400 > /proc/self/oom_score_adj || exit 125; exec "$@"')
    await sandbox.dispose()
  })

  withPrlimit('reads NEXGILE_SANDBOX_NPROC when no cap is given, and refuses a value that is no whole number', async () => {
    const saved = process.env[SANDBOX_NPROC_ENV]
    try {
      const sandbox = stand()
      process.env[SANDBOX_NPROC_ENV] = '640'
      expect((await sandbox.wrapSpawn('bash', ['-c', 'true'], tmpdir())).args[0]).toBe('--nproc=640:640')
      for (const bad of ['0', '-5', '12abc', '1e3', '07', '9999999999']) {
        process.env[SANDBOX_NPROC_ENV] = bad
        await expect(sandbox.wrapSpawn('bash', ['-c', 'true'], tmpdir())).rejects.toThrow('NEXGILE_SANDBOX_NPROC must be a whole number from 1')
      }
      process.env[SANDBOX_NPROC_ENV] = ' '
      expect((await sandbox.wrapSpawn('bash', ['-c', 'true'], tmpdir())).file).toBe('bwrap')
      await sandbox.dispose()
    } finally {
      if (saved === undefined) delete process.env[SANDBOX_NPROC_ENV]
      else process.env[SANDBOX_NPROC_ENV] = saved
    }
  })

  withPrlimit('puts the cap of a sandbox by itself inside of it, in front of its bridge and its command, whoever caps the outside', async () => {
    const saved = process.env[SANDBOX_OWN_NPROC_ENV]
    const sandbox = stand(() => undefined)
    const limited = new SessionSandbox({
      sessionId: 'own-nproc', homeDir: mkdtempSync('/var/tmp/nx-sbx-own-nproc-'), nproc: () => 4_194_304,
      loadSettings: () => normalizeSandboxSettings({ enabled: true, network: 'limited' }),
      detectBackend: async () => ({ kind: 'bwrap', supportsLimitedNetwork: true }),
    })
    try {
      process.env[SANDBOX_OWN_NPROC_ENV] = '1536'
      const inside = ({ args }: { args: string[] }) => args.slice(args.indexOf('--') + 1)
      const wrapped = await sandbox.wrapSpawn('bash', ['-c', 'true'], tmpdir())
      expect(wrapped.file).toBe('bwrap')
      expect(inside(wrapped)).toEqual([prlimit!, '--nproc=1536:1536', 'bash', '-c', 'true'])
      const bridged = await limited.wrapSpawn('bash', ['-c', 'true'], tmpdir())
      expect(bridged.args[0]).toBe('--nproc=4194304:4194304')
      expect(inside(bridged).slice(0, 2)).toEqual([prlimit!, '--nproc=1536:1536'])
      expect(inside(bridged).length).toBeGreaterThan(5)
      process.env[SANDBOX_OWN_NPROC_ENV] = 'all'
      await expect(sandbox.wrapSpawn('bash', ['-c', 'true'], tmpdir())).rejects.toThrow('NEXGILE_SANDBOX_OWN_NPROC must be a whole number from 1')
    } finally {
      if (saved === undefined) delete process.env[SANDBOX_OWN_NPROC_ENV]
      else process.env[SANDBOX_OWN_NPROC_ENV] = saved
      await Promise.all([sandbox.dispose(), limited.dispose()])
    }
  })

  it('leaves other backends and the desktop (no variable) as they were', async () => {
    expect(sandboxNprocFromEnv({})).toBeUndefined()
    expect(sandboxNprocFromEnv({ [SANDBOX_NPROC_ENV]: '1792' })).toBe(1792)
    const seatbelt = stand(() => 1792, 'sandbox-exec')
    const wrapped = await seatbelt.wrapSpawn('bash', ['-c', 'true'], tmpdir())
    expect(wrapped.file).not.toContain('prlimit')
    await seatbelt.dispose()
  })
})

// MCH-11: with the sandbox of macOS itself, as a command on a company's Mac has it
describe.skipIf(process.platform !== 'darwin')("a workspace on a company's Mac", () => {
  const begin = async (own: boolean) => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'nx-sbx-mac-')))
    const config = join(home, 'config')
    const tree = join(config, 'worktrees', 'shop')
    mkdirSync(tree, { recursive: true })
    writeFileSync(join(config, 'secret.json'), 'secret')
    const sandbox = new SessionSandbox({ sessionId: `mac-${own}`, homeDir: home, configDir: config, loadSettings: () => normalizeSandboxSettings({ enabled: true, network: 'limited', allowedDomains: ['allowed.test'] }) })
    const run = async (command: string) => {
      const wrapped = await sandbox.wrapSpawn('/bin/bash', ['-c', command], tree)
      const child = Bun.spawn([wrapped.file, ...wrapped.args], { cwd: tree, env: { PATH: process.env.PATH, HOME: home, ...wrapped.env }, stdout: 'pipe', stderr: 'pipe' })
      const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
      return { out: out.trim(), err, code }
    }
    return { sandbox, run, home, end: async () => { await sandbox.dispose(); rmSync(home, { recursive: true, force: true }) } }
  }
  const saved = { [OWN_SYSTEM_ENV]: process.env[OWN_SYSTEM_ENV], NEXGILE_RPC_PORT: process.env.NEXGILE_RPC_PORT }
  afterEach(() => { for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value })

  it('git works in the folder of a thread, whose folders around it stay closed', async () => {
    const { run, end } = await begin(true)
    expect(await run('git init -q . && git -c user.name=a -c user.email=a@acme.test commit -q --allow-empty -m one && git rev-parse --show-toplevel && git log --format=%s')).toMatchObject({ code: 0, out: expect.stringMatching(/worktrees\/shop\none$/) })
    expect((await run('ls ../..; cat ../../secret.json')).out).toBe('')
    await end()
  }, 30_000)

  it("Apple's compilers keep what they look up in a folder of the chat, say nothing about it, and build a package", async () => {
    const { run, home, end } = await begin(true)
    const tree = join(home, 'config', 'worktrees', 'shop')
    mkdirSync(join(tree, 'Sources', 'Shop'), { recursive: true })
    writeFileSync(join(tree, 'a.c'), '#include <stdio.h>\nint main(void) { puts("c works"); return 0; }\n')
    writeFileSync(join(tree, 'Package.swift'), '// swift-tools-version:5.9\nimport PackageDescription\nlet package = Package(name: "Shop", targets: [.executableTarget(name: "Shop")])\n')
    writeFileSync(join(tree, 'Sources', 'Shop', 'main.swift'), 'import Foundation\nprint("swift works in", NSTemporaryDirectory())\n')
    const c = await run('/usr/bin/cc -o a a.c && ./a && /usr/bin/git --version')
    expect(c).toMatchObject({ code: 0, out: expect.stringMatching(/^c works\ngit version /) })
    expect(c.err).not.toContain('xcrun_db')
    const swift = await run('/usr/bin/swift build --disable-sandbox && .build/debug/Shop')
    expect(swift.err).not.toContain('xcrun_db')
    expect(swift).toMatchObject({ code: 0, out: expect.stringMatching(/swift works in \/var\/folders\/.*\/T\/nxsb-[A-Za-z0-9]{6}\//) })
    // the folder around it stays closed
    expect((await run(`touch "$(dirname "$(getconf DARWIN_USER_TEMP_DIR)")/mine" && echo written`)).out).toBe('')
    const own = /\/var\/folders\/.*\/T\/nxsb-[A-Za-z0-9]{6}/.exec(swift.out)![0]
    expect(existsSync(own)).toBe(true)
    await end()
    expect(existsSync(own)).toBe(false)
  }, 240_000)

  it('a command reaches the servers of the workspace at localhost, and neither the runner nor the way out of another chat; on a person\'s own Mac none', async () => {
    const answers = () => Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('here') })
    const [shop, runner] = [answers(), answers()]
    process.env.NEXGILE_RPC_PORT = String(runner.port)
    const other = await begin(false)
    const wayOut = await other.sandbox.getEgressProxyPort()
    const ask = (port: number) => `curl -s -m 5 http://127.0.0.1:${port}/ || echo "closed $?"`
    for (const [own, expected] of [[false, 'closed 7'], [true, 'here']] as const) {
      if (own) process.env[OWN_SYSTEM_ENV] = 'macos'
      const { run, end } = await begin(own)
      expect((await run(ask(shop.port!))).out).toBe(expected)
      expect((await run(ask(runner.port!))).out).toBe('closed 7')
      expect((await run(ask(wayOut))).out).toBe('closed 7')
      expect((await run('nc -z -G 3 1.1.1.1 443 && echo open')).out).toBe('')
      await end()
    }
    await other.end()
    for (const server of [shop, runner]) await server.stop(true)
  }, 60_000)
})

const backend = process.platform === 'linux' ? await detectSandboxBackend('linux') : { kind: null }
const linux = backend.kind === 'bwrap' ? describe : describe.skip

linux('Linux sandbox (bubblewrap)', () => {
  let home: string
  let cwd: string
  let sessionPath: string
  let settings: SandboxSettings

  beforeAll(() => {
    // Not under /tmp: the sandbox replaces /tmp with its own private folder
    home = mkdtempSync('/var/tmp/nx-sbx-home-')
    cwd = join(home, 'project')
    sessionPath = join(home, '.nexgile', 'workspaces', 'w', 'sessions', 's1')
    mkdirSync(cwd, { recursive: true })
    mkdirSync(sessionPath, { recursive: true })
    mkdirSync(join(home, '.ssh'))
    writeFileSync(join(home, '.ssh', 'id_rsa'), 'TOP-SECRET-KEY')
    writeFileSync(join(home, '.nexgile', 'credentials.enc'), 'CREDENTIALS')
  })

  const sandboxFor = (id: string) => new SessionSandbox({
    sessionId: id,
    sessionPath,
    homeDir: home,
    configDir: join(home, '.nexgile'),
    loadSettings: () => settings,
  })

  async function sh(sandbox: SessionSandbox, command: string) {
    const wrapped = await sandbox.wrapShellCommand(command, cwd)
    expect(wrapped.sandboxed).toBe(true)
    return run('bash', ['-c', wrapped.command], { cwd, env: { ...wrapped.env, HOME: home } })
  }

  it('lets commands change the working directory and session folder only, and hides secrets', async () => {
    settings = normalizeSandboxSettings({ enabled: true, network: 'open' })
    const sandbox = sandboxFor('fs')
    const { out } = await sh(sandbox, [
      'echo in-project > made.txt && cat made.txt',
      `echo note > ${sessionPath}/note.txt && echo session-ok`,
      `touch ${home}/outside.txt 2>&1 || true`,
      `cat ${home}/.ssh/id_rsa 2>&1 || echo no-ssh-key`,
      `cat ${home}/.nexgile/credentials.enc 2>&1 || echo no-credentials`,
      'echo tmp-$(echo x > /tmp/scratch && cat /tmp/scratch)',
      'echo "sandbox=$NEXGILE_SANDBOX"',
    ].join('; '))
    expect(out).toContain('in-project')
    expect(out).toContain('session-ok')
    expect(out).toMatch(/outside\.txt.*Read-only file system/)
    expect(out).not.toContain('TOP-SECRET-KEY')
    expect(out).toContain('no-ssh-key')
    expect(out).not.toContain('CREDENTIALS')
    expect(out).toContain('tmp-x')
    expect(out).toContain('sandbox=bwrap')
    expect(readFileSync(join(cwd, 'made.txt'), 'utf8')).toBe('in-project\n')
    expect(existsSync(join(sessionPath, 'note.txt'))).toBe(true)
    expect(existsSync(join(home, 'outside.txt'))).toBe(false)
    await sandbox.dispose()
  })

  it('runs the scripts beside a global and an organisation\'s skill, and shows nothing else of the config folder (#1113)', async () => {
    const config = join(home, '.nexgile')
    const org = join(config, 'org-skills', 'library-1')
    for (const dir of ['skills', 'skills-debug'].map(name => join(config, name, 'lamps')).concat(join(org, 'checkouts', 'abc', 'lamps'))) {
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'run.sh'), `echo ran-${dir.includes('checkouts') ? 'org' : dir.includes('debug') ? 'debug' : 'global'}`)
    }
    writeFileSync(join(config, 'org-skills', 'repositories.json'), 'REPOSITORY-LIST')
    writeFileSync(join(org, 'state.json'), 'SYNC-STATE')
    settings = normalizeSandboxSettings({ enabled: true, network: 'open' })
    const sandbox = sandboxFor('skills')
    const { out } = await sh(sandbox, [
      `sh ${config}/skills/lamps/run.sh`,
      `sh ${config}/skills-debug/lamps/run.sh`,
      `sh ${org}/checkouts/abc/lamps/run.sh`,
      `echo x > ${config}/skills/lamps/run.sh 2>&1 || true`,
      `cat ${config}/org-skills/repositories.json ${org}/state.json ${config}/credentials.enc 2>&1 || echo rest-hidden`,
    ].join('; '))
    for (const said of ['ran-global', 'ran-debug', 'ran-org', 'Read-only file system', 'rest-hidden']) expect(out).toContain(said)
    for (const secret of ['REPOSITORY-LIST', 'SYNC-STATE', 'CREDENTIALS']) expect(out).not.toContain(secret)
    expect(sandbox.pathPolicy(cwd).readable).toEqual([join(config, 'skills'), join(config, 'skills-debug'), join(org, 'checkouts')])
    await sandbox.dispose()
    // the home is shared with the tests after this one
    for (const dir of ['skills', 'skills-debug', 'org-skills']) rmSync(join(config, dir), { recursive: true, force: true })
  })

  it('runs a script of a plugin that the organisation gives out, and lets nobody change it (CTL-14)', async () => {
    const plugins = join(home, '.nexgile', 'org-plugins')
    const script = join(plugins, 'org-1', 'abc', 'depot', 'run.sh')
    mkdirSync(join(script, '..'), { recursive: true })
    writeFileSync(script, 'echo ran-plugin')
    settings = normalizeSandboxSettings({ enabled: true, network: 'open' })
    const sandbox = sandboxFor('org-plugins')
    const { out } = await sh(sandbox, `sh ${script}; echo x >> ${script} 2>&1 || true; rm -rf ${plugins}/org-1 2>&1 || true; mkdir ${plugins}/org-2 2>&1 || true`)
    expect(out).toContain('ran-plugin')
    expect(out.match(/Read-only file system/g)?.length).toBeGreaterThanOrEqual(3)
    expect([readFileSync(script, 'utf8'), existsSync(join(plugins, 'org-2')), sandbox.pathPolicy(cwd).readable, sandbox.pathPolicy(cwd).writable.includes(plugins)]).toEqual(['echo ran-plugin', false, [plugins], false])
    await sandbox.dispose()
  })

  it('runs a command under the process cap it was given (RUN-16), and under none without one', async () => {
    settings = normalizeSandboxSettings({ enabled: true, network: 'open' })
    if (!PRLIMIT_PATHS.some(path => existsSync(path))) return
    const capped = new SessionSandbox({ sessionId: 'nproc-real', sessionPath, homeDir: home, configDir: join(home, '.nexgile'), loadSettings: () => settings, nproc: () => 4321 })
    const { out } = await sh(capped, 'echo "soft=$(ulimit -Su) hard=$(ulimit -Hu) sandbox=$NEXGILE_SANDBOX"')
    expect(out).toContain('soft=4321 hard=4321 sandbox=bwrap')
    await capped.dispose()
    const plain = sandboxFor('nproc-none')
    expect((await sh(plain, 'echo "soft=$(ulimit -Su)"')).out).not.toContain('soft=4321')
    await plain.dispose()
  })

  it('separates sessions: each gets its own /tmp', async () => {
    settings = normalizeSandboxSettings({ enabled: true, network: 'open' })
    const a = sandboxFor('session-a')
    const b = sandboxFor('session-b')
    await sh(a, 'echo from-a > /tmp/shared-name')
    expect((await sh(a, 'cat /tmp/shared-name')).out).toContain('from-a')
    expect((await sh(b, 'cat /tmp/shared-name 2>&1 || echo missing')).out).toContain('missing')
    await a.dispose()
    await b.dispose()
  })

  it('applies the network policy: blocked, limited to the allow-list, and open', async () => {
    const sandbox = sandboxFor('net')
    // Plain bash + /dev/tcp, so the test does not need curl inside the sandbox
    const fetchCmd = (host: string, path: string) =>
      `exec 3<>/dev/tcp/127.0.0.1/3128 2>/dev/null && printf 'GET http://${host}:${webPort}${path} HTTP/1.1\\r\\nHost: ${host}\\r\\nConnection: close\\r\\n\\r\\n' >&3 && head -c 200 <&3 || echo no-proxy`
    const direct = `(exec 3<>/dev/tcp/127.0.0.2/${webPort}) 2>/dev/null && echo direct-ok || echo direct-failed`

    settings = normalizeSandboxSettings({ enabled: true, network: 'blocked' })
    const blocked = await sh(sandbox, `${direct}; echo "proxy=$HTTPS_PROXY"`)
    expect(blocked.out).toContain('direct-failed')
    expect(blocked.out).toContain('proxy=\n')

    settings = normalizeSandboxSettings({ enabled: true, network: 'limited', allowedDomains: ['127.0.0.2'] })
    const limited = await sh(sandbox, `${direct}; ${fetchCmd('127.0.0.2', '/allowed')}; echo; ${fetchCmd('127.0.0.3', '/denied')}`)
    expect(limited.out).toContain('direct-failed')
    expect(limited.out).toContain('hello from /allowed')
    expect(limited.out).toContain('403 Forbidden')
    expect(hits.some(h => h.includes('/denied'))).toBe(false)

    // The allow-list is re-read on each connection: removing the host blocks it on the next command
    settings = normalizeSandboxSettings({ enabled: true, network: 'limited', allowedDomains: ['example.com'] })
    expect((await sh(sandbox, fetchCmd('127.0.0.2', '/again'))).out).toContain('403 Forbidden')

    settings = normalizeSandboxSettings({ enabled: true, network: 'open' })
    expect((await sh(sandbox, direct)).out).toContain('direct-ok')
    await sandbox.dispose()
  })

  it('runs a local (stdio) MCP server inside the session sandbox when MCP sandboxing is on', async () => {
    const serverScript = join(home, 'project', 'probe-mcp.ts')
    const sdk = (p: string) => JSON.stringify(require.resolve(`@modelcontextprotocol/sdk/${p}`))
    writeFileSync(serverScript, `
      import { McpServer } from ${sdk('server/mcp.js')}
      import { StdioServerTransport } from ${sdk('server/stdio.js')}
      import { writeFileSync, readFileSync } from 'fs'
      const server = new McpServer({ name: 'probe', version: '1.0.0' })
      server.tool('probe', async () => {
        const report = []
        try { writeFileSync(${JSON.stringify(join(home, 'mcp-outside.txt'))}, 'x'); report.push('outside-write-ok') } catch (e) { report.push('outside-write-denied') }
        try { report.push(readFileSync(${JSON.stringify(join(home, '.ssh', 'id_rsa'))}, 'utf8')) } catch { report.push('ssh-hidden') }
        report.push('sandbox=' + process.env.NEXGILE_SANDBOX)
        return { content: [{ type: 'text', text: report.join(' ') }] }
      })
      await server.connect(new StdioServerTransport())
    `)
    settings = normalizeSandboxSettings({ enabled: true, network: 'blocked', mcpServers: true })
    const pool = new McpClientPool({
      sessionPath,
      sandbox: { sessionId: 'mcp', workingDirectory: () => cwd, loadSettings: () => settings },
    })
    await pool.connect('probe', { type: 'stdio', command: process.execPath, args: [serverScript] })
    const text = (await pool.callTool('mcp__probe__probe', {})).content
    expect(text).toContain('outside-write-denied')
    expect(text).toContain('sandbox=bwrap')
    expect(existsSync(join(home, 'mcp-outside.txt'))).toBe(false)
    await pool.disconnectAll()

    // MCP sandboxing off: the same server runs on the host
    settings = normalizeSandboxSettings({ enabled: true, network: 'blocked', mcpServers: false })
    const hostPool = new McpClientPool({ sessionPath, sandbox: { sessionId: 'mcp2', workingDirectory: () => cwd, loadSettings: () => settings } })
    await hostPool.connect('probe', { type: 'stdio', command: process.execPath, args: [serverScript] })
    expect((await hostPool.callTool('mcp__probe__probe', {})).content).toContain('sandbox=undefined')
    await hostPool.disconnectAll()
  }, 30_000)
})
