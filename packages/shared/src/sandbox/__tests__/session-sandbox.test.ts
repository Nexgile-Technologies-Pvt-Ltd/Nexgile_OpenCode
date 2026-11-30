/**
 * The session sandbox for real (issue #11): the egress proxy, and on Linux
 * with bubblewrap, commands and a stdio MCP server running inside it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { spawn } from 'child_process'
import { createServer, type Server } from 'http'
import net from 'net'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { bypassesUpstream, startEgressProxy } from '../egress-proxy.ts'
import { detectSandboxBackend } from '../backends.ts'
import { SessionSandbox, SandboxUnavailableError } from '../session-sandbox.ts'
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

describe('egress proxy', () => {
  it('lets allowed hosts through (HTTP and CONNECT) and refuses the rest', async () => {
    const decisions: string[] = []
    const proxy = await startEgressProxy({ port: 0 }, {
      isAllowed: host => host === '127.0.0.2',
      upstream: null,
      onDecision: d => decisions.push(`${d.host}:${d.allowed}`),
    })
    const connect = () => net.connect(proxy.port!, '127.0.0.1')

    const allowed = await viaProxy(connect, `GET http://127.0.0.2:${webPort}/plain HTTP/1.1\r\nHost: 127.0.0.2:${webPort}\r\nConnection: close\r\n\r\n`)
    expect(allowed).toContain('200 OK')
    expect(allowed).toContain('hello from /plain')

    const blocked = await viaProxy(connect, `GET http://127.0.0.3:${webPort}/nope HTTP/1.1\r\nHost: 127.0.0.3\r\nConnection: close\r\n\r\n`)
    expect(blocked).toContain('403')
    expect(blocked).toContain('not on the allow-list')

    const tunnel = await viaProxy(connect, `CONNECT 127.0.0.2:${webPort} HTTP/1.1\r\nHost: 127.0.0.2:${webPort}\r\n\r\nGET /tunnel HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`)
    expect(tunnel).toContain('200 Connection Established')
    expect(tunnel).toContain('hello from /tunnel')

    const refusedTunnel = await viaProxy(connect, `CONNECT evil.example:443 HTTP/1.1\r\nHost: evil.example:443\r\n\r\n`)
    expect(refusedTunnel).toContain('403 Forbidden')

    expect(hits.some(h => h.includes('/nope'))).toBe(false)
    expect(decisions).toEqual(['127.0.0.2:true', '127.0.0.3:false', '127.0.0.2:true', 'evil.example:false'])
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
    const local = await viaProxy(() => net.connect(proxy.port!, '127.0.0.1'), `CONNECT 127.0.0.2:${webPort} HTTP/1.1\r\nHost: 127.0.0.2:${webPort}\r\n\r\nGET /local HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`)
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
      isAllowed: (host) => { asked.push(host); return host === '127.0.0.2' },
      upstream: null,
      onDecision: d => decisions.push(`${d.host}:${d.allowed}:${d.reason ?? ''}`),
    })
    const connect = () => net.connect(proxy.port!, '127.0.0.1')
    const plain = await viaProxy(connect, `GET http://127.0.0.2:${webPort}/no-auth HTTP/1.1\r\nHost: 127.0.0.2:${webPort}\r\nConnection: close\r\n\r\n`)
    expect(plain).toContain('407 Proxy Authentication Required')
    expect(plain).toContain('X-Nexgile-Egress-Reason: unauthorized')
    const wrong = await viaProxy(connect, `CONNECT 127.0.0.2:${webPort} HTTP/1.1\r\nHost: 127.0.0.2:${webPort}\r\nProxy-Authorization: ${basic('browser', 'wrong')}\r\n\r\n`)
    expect(wrong).toContain('407 Proxy Authentication Required')
    expect(asked).toEqual([])
    const right = await viaProxy(connect, `CONNECT 127.0.0.2:${webPort} HTTP/1.1\r\nHost: 127.0.0.2:${webPort}\r\nProxy-Authorization: ${basic('browser', 'right')}\r\n\r\nGET /with-auth HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`)
    expect(right).toContain('hello from /with-auth')
    // A throwing check refuses
    const throwing = await startEgressProxy({ port: 0 }, { authorize: () => { throw new Error('boom') }, isAllowed: () => true, upstream: null })
    expect(await viaProxy(() => net.connect(throwing.port!, '127.0.0.1'), `CONNECT 127.0.0.2:${webPort} HTTP/1.1\r\nHost: 127.0.0.2:${webPort}\r\n\r\n`)).toContain('407')
    expect(hits.some(h => h.includes('/no-auth'))).toBe(false)
    expect(decisions).toEqual([`127.0.0.2:false:unauthorized`, `127.0.0.2:false:unauthorized`, `127.0.0.2:true:`])
    await throwing.close()
    await proxy.close()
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
    const notListed = await viaProxy(connect, `CONNECT not-listed.test:443 HTTP/1.1\r\nHost: not-listed.test:443\r\n\r\n`)
    expect(notListed).toContain('502')
    const privateOne = await viaProxy(connect, `CONNECT allowed.test:443 HTTP/1.1\r\nHost: allowed.test:443\r\n\r\n`)
    expect(privateOne).toContain('502')
    const plain = await viaProxy(connect, `GET http://not-listed.test/x?q=1 HTTP/1.1\r\nHost: not-listed.test\r\nConnection: close\r\n\r\n`)
    expect(plain).toContain('403')
    expect(plain.toLowerCase()).toContain('x-nexgile-sandbox: blocked')
    await upstream.close()
    const gone = await viaProxy(connect, `CONNECT allowed.test:443 HTTP/1.1\r\nHost: allowed.test:443\r\n\r\n`)
    expect(gone).toContain('502')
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
