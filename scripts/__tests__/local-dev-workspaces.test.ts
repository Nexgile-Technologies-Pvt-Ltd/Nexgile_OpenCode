/**
 * The workspaces relay (infra/fly/dev/relay/server.ts) and a developer's side of it (scripts/local-dev-workspaces.ts),
 * together on this machine: a stand-in for platform-api's internal listener, stand-ins for a runner's RPC and health
 * ports, the real relay between them and the real tunnel. What matters most is checked in both directions: TLS runs
 * end to end with the far side's own name and CA, a runner reaches the developer whose scope it names and nobody
 * else, and the relay passes a developer to a runner's two ports and to nothing else.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { X509Certificate } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import tls from 'node:tls'
import { createRunnerCa, issueLeaf, loadRunnerCa } from '../../apps/platform-api/src/modules/runners/providers/runner-ca.ts'
import { network48, serverNameOf, startWorkspacesRelay, type WorkspacesRelay } from '../../infra/fly/dev/relay/server.ts'
import {
  newScope,
  outboundProxyOf,
  platformHostOf,
  proxyTarget,
  relayInfo,
  runnerImageOf,
  SCOPE_PATTERN,
  startWorkspacesTunnel,
  stopMachinesOf,
  workspacesApiEnv,
  workspacesScope,
  workspacesSettings,
  writeWorkspacesFiles,
  type WorkspacesTunnel,
} from '../local-dev-workspaces.ts'

const TOKEN = 'relay-token-of-the-tests-0123456789'
const SUFFIX = 'nexgile-dev.internal'
const RUNNERS = 'nexgile-dev-runners'
const SCOPE = 'd-ada01'
const RELAY_ADDRESS = 'fdaa:0:1:a7b:1::2'
const RUNNER_ADDRESS = 'fdaa:0:1:a7b:9::3'
const RUNNER_NAME = `nexgile-runner-0a.nexgile_sandbox.kv._metadata.${RUNNERS}.internal`

const made = createRunnerCa({ commonName: 'workspaces relay test CA' })
const ca = loadRunnerCa(made.certPem, made.keyPem)
const platformCert = issueLeaf(ca, { dnsName: platformHostOf(SCOPE, SUFFIX), validHours: 2 }, Date.now())
const runnerCert = issueLeaf(ca, { dnsName: RUNNER_NAME, validHours: 2 }, Date.now())

let internal: tls.Server
let runnerRpc: ReturnType<typeof Bun.serve>
let runnerHealth: ReturnType<typeof Bun.serve>
let relay: WorkspacesRelay
let tunnel: WorkspacesTunnel
const dialled: string[] = []
const events: Array<Record<string, unknown>> = []
const portOf = (server: net.Server): number => (server.address() as net.AddressInfo).port

async function until(what: () => boolean, ms = 5_000): Promise<void> {
  const end = Date.now() + ms
  while (!what()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 10))
  }
}

beforeAll(async () => {
  // platform-api's internal listener: TLS with its own name, answers each line it gets
  internal = tls.createServer({ cert: platformCert.certPem, key: platformCert.keyPem }, (socket) => {
    socket.on('data', (d) => socket.write(`platform heard ${d.toString()}`))
    socket.on('error', () => {})
  })
  await new Promise<void>((r) => internal.listen(0, '127.0.0.1', r))
  // a runner: wss with its own name on the RPC port, plain HTTP on the health port
  runnerRpc = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    tls: { cert: runnerCert.certPem, key: runnerCert.keyPem },
    fetch: (req, srv) => (srv.upgrade(req, { data: null }) ? undefined : new Response('no', { status: 400 })),
    websocket: { message: (ws, m) => void ws.send(`runner heard ${String(m)}`) },
  })
  runnerHealth = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (req) => (new URL(req.url).pathname === '/health' ? new Response('ok') : new Response('no', { status: 404 })) })
  relay = await startWorkspacesRelay({
    port: 0,
    hostname: '127.0.0.1',
    platformPort: 0,
    platformHostname: '127.0.0.1',
    token: TOKEN,
    platformSuffix: SUFFIX,
    runnersApp: RUNNERS,
    runnerPorts: [9100, 9101],
    address: RELAY_ADDRESS,
    acceptWaitMs: 1_500,
    helloWaitMs: 1_000,
    connect: (host, port) => {
      dialled.push(`${host}:${port}`)
      return net.connect({ host: '127.0.0.1', port: port === 9100 ? (runnerRpc.port as number) : (runnerHealth.port as number) })
    },
    log: (e) => events.push(e),
  })
  tunnel = await startWorkspacesTunnel({ relayUrl: `http://127.0.0.1:${relay.port}`, token: TOKEN, scope: SCOPE, internal: { host: '127.0.0.1', port: portOf(internal) }, port: 0, reconnectMs: 100 })
  await until(() => tunnel.connected())
})

afterAll(async () => {
  await tunnel?.stop()
  await relay?.stop()
  runnerRpc?.stop(true)
  runnerHealth?.stop(true)
  internal?.close()
})

/** A runner's TLS connection to the relay's platform port, asking for `name`; what it read, or how it ended. */
function asRunner(name: string, say: string): Promise<{ authorized: boolean; heard: string } | { error: string }> {
  return new Promise((resolve) => {
    const socket = tls.connect({ host: '127.0.0.1', port: relay.platformPort, servername: name, ca: made.certPem })
    const done = (value: { authorized: boolean; heard: string } | { error: string }): void => {
      socket.destroy()
      resolve(value)
    }
    socket.once('secureConnect', () => socket.write(say))
    socket.once('data', (d) => done({ authorized: socket.authorized, heard: d.toString() }))
    socket.once('error', (e) => done({ error: e.message }))
    socket.once('close', () => done({ error: 'closed' }))
    socket.setTimeout(4_000, () => done({ error: 'timeout' }))
  })
}

describe('a runner reaches its developer’s platform-api', () => {
  test('by the name in its TLS hello, with the certificate of that platform-api checked end to end', async () => {
    expect(await asRunner(platformHostOf(SCOPE, SUFFIX), 'register')).toEqual({ authorized: true, heard: 'platform heard register' })
    // twice: each connection is a stream of its own
    expect(await asRunner(platformHostOf(SCOPE, SUFFIX), 'heartbeat')).toEqual({ authorized: true, heard: 'platform heard heartbeat' })
  })

  test('a scope nobody listens for, a name of another kind, and bytes that are no TLS hello are closed and reach nobody', async () => {
    expect(await asRunner(platformHostOf('d-nobody', SUFFIX), 'x')).toHaveProperty('error')
    expect(await asRunner('nexgile-staging-api.internal', 'x')).toHaveProperty('error')
    const plain = await new Promise<string>((resolve) => {
      const socket = net.connect({ host: '127.0.0.1', port: relay.platformPort }, () => socket.write('GET / HTTP/1.1\r\nhost: x\r\n\r\n'))
      socket.once('data', (d) => resolve(`data: ${d.toString()}`))
      socket.once('close', () => resolve('closed'))
      socket.once('error', () => resolve('closed'))
    })
    expect(plain).toBe('closed')
    expect(events.filter((e) => e.event === 'runner_refused').map((e) => e.why)).toEqual(['nobody listens for d-nobody', 'not a name of a developer here', 'not a name of a developer here'])
  })

  test('the hello is read whole or not at all', () => {
    expect(serverNameOf(new Uint8Array([0x16, 0x03, 0x01]))).toBeUndefined()
    expect(serverNameOf(new TextEncoder().encode('GET / HTTP/1.1\r\n'))).toBeNull()
    expect(serverNameOf(new Uint8Array([0x16, 0x03, 0x01, 0x00, 0x05, 0x02, 0, 0, 1, 0]))).toBeNull()
  })
})

describe('platform-api reaches a runner through the proxy', () => {
  // a machine that keeps some addresses out of its own proxy (a Claude Code web session) would ask them itself, and not ours
  const kept = { NO_PROXY: process.env.NO_PROXY, no_proxy: process.env.no_proxy }
  beforeAll(() => {
    for (const name of ['NO_PROXY', 'no_proxy']) delete process.env[name]
  })
  afterAll(() => {
    for (const [name, value] of Object.entries(kept)) if (value !== undefined) process.env[name] = value
  })
  const proxy = (): string => `http://127.0.0.1:${tunnel.port}`

  test("the RPC WebSocket: by the runner's name, which this machine cannot resolve, with the runner's certificate checked end to end", async () => {
    const heard = await new Promise<string>((resolve) => {
      const ws = new (WebSocket as unknown as new (u: string, o: unknown) => WebSocket)(`wss://${RUNNER_NAME}:9100/`, { proxy: proxy(), tls: { ca: made.certPem, rejectUnauthorized: true } })
      ws.onopen = () => ws.send('call')
      ws.onmessage = (e) => {
        resolve(String(e.data))
        ws.close()
      }
      ws.onerror = () => resolve('error')
      setTimeout(() => resolve('timeout'), 5_000)
    })
    expect(heard).toBe('runner heard call')
    expect(dialled).toContain(`${RUNNER_NAME}:9100`)
    // another CA: the relay and the proxy pass bytes, they do not vouch for anybody
    const other = createRunnerCa({ commonName: 'another CA' })
    const refused = await new Promise<string>((resolve) => {
      const ws = new (WebSocket as unknown as new (u: string, o: unknown) => WebSocket)(`wss://${RUNNER_NAME}:9100/`, { proxy: proxy(), tls: { ca: other.certPem, rejectUnauthorized: true } })
      ws.onopen = () => resolve('opened')
      ws.onerror = () => resolve('refused')
      ws.onclose = () => resolve('refused')
      setTimeout(() => resolve('timeout'), 5_000)
    })
    expect(refused).toBe('refused')
  })

  test("the health request: a plain GET to the runner's address", async () => {
    const get = (url: string) => fetch(url, { proxy: proxy(), signal: AbortSignal.timeout(5_000) } as RequestInit)
    const ok = await get(`http://[${RUNNER_ADDRESS}]:9101/health`)
    expect([ok.status, await ok.text()]).toEqual([200, 'ok'])
    // again: the first answer closed its connection, so the second request is a request of its own
    expect((await get(`http://[${RUNNER_ADDRESS}]:9101/health`)).status).toBe(200)
    expect(dialled).toContain(`${RUNNER_ADDRESS}:9101`)
  })

  test("nothing but a runner's two ports: another port, another network, another app's name, the relay itself", async () => {
    const before = dialled.length
    const status = async (url: string): Promise<number | string> => {
      try {
        const res = await fetch(url, { proxy: proxy(), signal: AbortSignal.timeout(5_000) } as RequestInit)
        await res.body?.cancel()
        return res.status
      } catch (e) {
        return e instanceof Error ? 'failed' : 'failed'
      }
    }
    expect(await status(`http://[${RUNNER_ADDRESS}]:5432/`)).toBe(502)
    expect(await status('http://[fdaa:0:2:a7b:9::3]:9101/health')).toBe(502)
    expect(await status(`http://[${RELAY_ADDRESS}]:9101/health`)).toBe(502)
    expect(await status('http://nexgile-staging-db.internal:9101/health')).toBe(502)
    expect(await status(`http://x.nexgile_sandbox.kv._metadata.nexgile-staging-runners.internal:9100/`)).toBe(502)
    expect(await status('http://169.254.169.254:9101/')).toBe(502)
    expect(dialled.length).toBe(before)
  })

  test('the proxy takes CONNECT, a GET of an http address and its own /healthz, and nothing else', async () => {
    expect(proxyTarget('CONNECT [fdaa:0:1::2]:9100 HTTP/1.1\r\nHost: x')).toEqual({ kind: 'connect', host: 'fdaa:0:1::2', port: 9100 })
    expect(proxyTarget(`CONNECT ${RUNNER_NAME}:9100 HTTP/1.1`)).toEqual({ kind: 'connect', host: RUNNER_NAME, port: 9100 })
    expect(proxyTarget('GET http://[fdaa:0:1::2]:9101/health?x=1 HTTP/1.1\r\nHost: [fdaa:0:1::2]:9101\r\nProxy-Connection: keep-alive\r\nConnection: keep-alive\r\nAccept: */*')).toEqual({
      kind: 'http',
      host: 'fdaa:0:1::2',
      port: 9101,
      head: 'GET /health?x=1 HTTP/1.1\r\nHost: [fdaa:0:1::2]:9101\r\nAccept: */*\r\nConnection: close\r\n\r\n',
    })
    expect(proxyTarget('GET /healthz HTTP/1.1')).toEqual({ kind: 'health' })
    for (const head of ['POST http://x:9101/ HTTP/1.1', 'GET https://x:9101/ HTTP/1.1', 'GET http://u:p@x:9101/ HTTP/1.1', 'CONNECT x HTTP/1.1', 'GET / HTTP/1.1', 'nonsense']) expect(proxyTarget(head)).toBeNull()
    const health = await fetch(`http://127.0.0.1:${tunnel.port}/healthz`)
    expect(await health.json()).toEqual({ relay: 'connected', scope: SCOPE })
  })
})

describe('the relay', () => {
  test('answers nobody without its token, and says where it is to who has it', async () => {
    const base = `http://127.0.0.1:${relay.port}`
    expect((await fetch(`${base}/healthz`)).status).toBe(200)
    expect((await fetch(`${base}/v1/info`)).status).toBe(401)
    expect((await fetch(`${base}/v1/info`, { headers: { authorization: 'Bearer wrong-token-wrong-token-wrong' } })).status).toBe(401)
    expect((await fetch(`${base}/v1/dial?scope=${SCOPE}&host=${RUNNER_NAME}&port=9100`)).status).toBe(401)
    expect(await relayInfo(base, TOKEN)).toEqual({ address: RELAY_ADDRESS, platformPort: relay.platformPort, platformSuffix: SUFFIX, runnersApp: RUNNERS })
    await expect(relayInfo(base, 'wrong-token-wrong-token-wrong')).rejects.toThrow('refused the token')
    // without an upgrade a stream is not opened, and an unknown stream is not found
    expect((await fetch(`${base}/v1/accept?stream=${'0'.repeat(32)}`, { headers: { authorization: `Bearer ${TOKEN}` } })).status).toBe(404)
    expect((await fetch(`${base}/v1/listen?scope=Not_A_Scope`, { headers: { authorization: `Bearer ${TOKEN}` } })).status).toBe(400)
  })

  test("a network is an address's first 48 bits", () => {
    expect(network48('fdaa:0:1:a7b:9::3')).toBe('fdaa:0:1')
    expect(network48('[fdaa:0:1::2]')).toBe('fdaa:0:1')
    expect(network48('fdaa::3')).toBe('fdaa:0:0')
    expect(network48('::1')).toBe('0:0:0')
    for (const not of ['127.0.0.1', '::ffff:10.0.0.1', 'relay.internal', '']) expect(network48(not)).toBeNull()
  })

  test('a second machine with the same scope takes the control connection over', async () => {
    const second = await startWorkspacesTunnel({ relayUrl: `http://127.0.0.1:${relay.port}`, token: TOKEN, scope: 'd-twice', internal: { host: '127.0.0.1', port: portOf(internal) }, port: 0, reconnectMs: 60_000 })
    await until(() => second.connected())
    const third = await startWorkspacesTunnel({ relayUrl: `http://127.0.0.1:${relay.port}`, token: TOKEN, scope: 'd-twice', internal: { host: '127.0.0.1', port: portOf(internal) }, port: 0, reconnectMs: 60_000 })
    await until(() => third.connected() && !second.connected())
    await second.stop()
    await third.stop()
  })
})

describe('what `local:dev stop` does on Fly.io', () => {
  test("stops this scope's running Machines in both apps and leaves every other alone", async () => {
    const calls: string[] = []
    const machines: Record<string, Array<{ id: string; state: string; config: { metadata: Record<string, string> } }>> = {
      'dev-runners': [
        { id: 'r1', state: 'started', config: { metadata: { nexgile_scope: SCOPE } } },
        { id: 'r2', state: 'stopped', config: { metadata: { nexgile_scope: SCOPE } } },
        // an answer wider than asked for: another developer's Machine is not touched
        { id: 'r3', state: 'started', config: { metadata: { nexgile_scope: 'd-bob02' } } },
      ],
      'dev-egress': [{ id: 'g1', state: 'starting', config: { metadata: { nexgile_scope: SCOPE } } }],
    }
    const fake = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input))
      const auth = new Headers(init?.headers).get('authorization')
      calls.push(`${init?.method ?? 'GET'} ${url.pathname}${url.search} ${auth}`)
      const app = url.pathname.split('/')[3] as string
      if (url.pathname.endsWith('/machines')) return Response.json(machines[app] ?? [])
      return Response.json({ ok: true })
    }) as typeof fetch
    // a token of `fly tokens create` carries its own scheme; another kind is a bearer token
    const result = await stopMachinesOf(SCOPE, [{ app: 'dev-runners', token: 'FlyV1 token-r' }, { app: 'dev-egress', token: 'token-g' }], { apiUrl: 'https://fly.test', fetch: fake })
    expect(result).toEqual({ seen: 3, stopped: 2, problems: [] })
    expect(calls).toEqual([
      `GET /v1/apps/dev-runners/machines?metadata.nexgile_scope=${SCOPE} FlyV1 token-r`,
      'POST /v1/apps/dev-runners/machines/r1/stop FlyV1 token-r',
      `GET /v1/apps/dev-egress/machines?metadata.nexgile_scope=${SCOPE} Bearer token-g`,
      'POST /v1/apps/dev-egress/machines/g1/stop Bearer token-g',
    ])
    await expect(stopMachinesOf('Not A Scope', [], { fetch: fake })).rejects.toThrow('the scope must be')
  })

  test("the machine's own proxy is read from the environment", () => {
    expect(outboundProxyOf({ HTTPS_PROXY: 'http://proxy:3128' })).toBe('http://proxy:3128')
    expect(outboundProxyOf({ https_proxy: 'http://proxy:3128', HTTP_PROXY: 'http://other:1' })).toBe('http://proxy:3128')
    expect(outboundProxyOf({ HTTP_PROXY: 'http://other:1' })).toBeNull()
  })
})

describe('what a start with --workspaces prepares', () => {
  const FILE = [
    '# a comment',
    'WORKSPACES_RELAY_URL=https://nexgile-dev-relay.fly.dev',
    'WORKSPACES_RELAY_TOKEN=relay-token-of-the-tests-0123456789',
    'WORKSPACES_FLY_RUNNERS_APP=nexgile-dev-runners',
    'WORKSPACES_FLY_EGRESS_APP=nexgile-dev-egress',
    'WORKSPACES_FLY_REGION=iad',
    'WORKSPACES_FLY_RUNNERS_TOKEN=FlyV1 runners-token-of-the-tests-0123456789',
    'WORKSPACES_FLY_EGRESS_TOKEN=FlyV1 egress-token-of-the-tests-0123456789',
  ].join('\n')
  const settings = workspacesSettings(FILE)

  test('the settings file: every value is needed, the relay is https, and the apps are never staging\'s', () => {
    expect(settings).toEqual({
      relayUrl: 'https://nexgile-dev-relay.fly.dev',
      relayToken: 'relay-token-of-the-tests-0123456789',
      runnersApp: 'nexgile-dev-runners',
      egressApp: 'nexgile-dev-egress',
      region: 'iad',
      runnersToken: 'FlyV1 runners-token-of-the-tests-0123456789',
      egressToken: 'FlyV1 egress-token-of-the-tests-0123456789',
    })
    const without = (name: string): string => FILE.split('\n').filter((line) => !line.startsWith(`${name}=`)).join('\n')
    const withValue = (name: string, value: string): string => `${without(name)}\n${name}=${value}`
    for (const name of ['WORKSPACES_RELAY_URL', 'WORKSPACES_RELAY_TOKEN', 'WORKSPACES_FLY_RUNNERS_APP', 'WORKSPACES_FLY_EGRESS_APP', 'WORKSPACES_FLY_REGION', 'WORKSPACES_FLY_RUNNERS_TOKEN', 'WORKSPACES_FLY_EGRESS_TOKEN']) {
      expect(() => workspacesSettings(without(name))).toThrow(`${name} is missing`)
    }
    expect(() => workspacesSettings(withValue('WORKSPACES_RELAY_URL', 'http://nexgile-dev-relay.fly.dev'))).toThrow('must be https://<host>')
    expect(() => workspacesSettings(withValue('WORKSPACES_RELAY_URL', 'https://relay.example/path'))).toThrow('must be https://<host>')
    // a developer's platform-api removes the runners it does not know: it never gets staging's apps
    expect(() => workspacesSettings(withValue('WORKSPACES_FLY_RUNNERS_APP', 'nexgile-staging-runners'))).toThrow("is not an app for developers' machines")
    expect(() => workspacesSettings(withValue('WORKSPACES_FLY_EGRESS_APP', 'nexgile-production-egress'))).toThrow("is not an app for developers' machines")
    expect(() => workspacesSettings(withValue('WORKSPACES_FLY_REGION', 'Virginia'))).toThrow('is not a Fly.io region code')
    // a problem names the variable and never the value
    let message = ''
    try {
      workspacesSettings(withValue('WORKSPACES_RELAY_TOKEN', 'short-secret'))
    } catch (e) {
      message = e instanceof Error ? e.message : ''
    }
    expect(message).toBe('infra/dev/fly-workspaces.env: WORKSPACES_RELAY_TOKEN holds no token')
  })

  test("the runner image is the one staging runs, by digest", () => {
    const digest = 'a'.repeat(64)
    expect(runnerImageOf(`[env]\n  RUNNER_PROVIDER = "fly-machines"\n  RUNNER_IMAGE = "registry.fly.io/nexgile-staging-runners@sha256:${digest}"\n`)).toBe(`registry.fly.io/nexgile-staging-runners@sha256:${digest}`)
    expect(() => runnerImageOf('[env]\n  RUNNER_IMAGE = "registry.fly.io/nexgile-staging-runners:latest"\n')).toThrow('names no RUNNER_IMAGE by digest')
    expect(() => runnerImageOf('[env]\n')).toThrow('names no RUNNER_IMAGE by digest')
    // the file of this checkout
    expect(runnerImageOf(readFileSync(join(import.meta.dir, '..', '..', 'infra', 'fly', 'staging', 'api', 'fly.toml'), 'utf8'))).toMatch(/^registry\.fly\.io\/nexgile-staging-runners@sha256:[0-9a-f]{64}$/)
  })

  test("a machine's scope is made once; its CA is its own and is kept; the listener's certificate names what a runner asks for", () => {
    expect(newScope(new Uint8Array([0xab, 0xcd, 0xef, 0x01, 0x23]))).toBe('dabcdef0123')
    expect(SCOPE_PATTERN.test(newScope())).toBe(true)
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-workspaces-'))
    try {
      const scope = workspacesScope(dir)
      expect(workspacesScope(dir)).toBe(scope)
      const host = platformHostOf(scope, SUFFIX)
      const files = writeWorkspacesFiles(dir, settings, host)
      expect(files.scope).toBe(scope)
      expect(readFileSync(files.relayTokenFile, 'utf8')).toBe('relay-token-of-the-tests-0123456789\n')
      expect(readFileSync(files.runnersTokenFile, 'utf8')).toBe('FlyV1 runners-token-of-the-tests-0123456789\n')
      expect(readFileSync(files.egressTokenFile, 'utf8')).toBe('FlyV1 egress-token-of-the-tests-0123456789\n')
      const caPem = readFileSync(files.caCertFile, 'utf8')
      const leaf = new X509Certificate(readFileSync(files.internalCertFile, 'utf8'))
      expect(leaf.subjectAltName).toBe(`DNS:${host}`)
      expect(leaf.verify(new X509Certificate(caPem).publicKey)).toBe(true)
      expect(new X509Certificate(caPem).subject).toContain(`Nexgile developer runner CA ${scope}`)
      // a second start: the same CA (runners that run trust it), a new certificate for the listener
      const again = writeWorkspacesFiles(dir, settings, host)
      expect(readFileSync(again.caCertFile, 'utf8')).toBe(caPem)
      expect(new X509Certificate(readFileSync(again.internalCertFile, 'utf8')).serialNumber).not.toBe(leaf.serialNumber)
      // a CA in its last month is made again
      const late = new X509Certificate(caPem)
      const renewed = writeWorkspacesFiles(dir, settings, host, new Date(late.validTo).getTime() - 10 * 86_400_000)
      expect(readFileSync(renewed.caCertFile, 'utf8')).not.toBe(caPem)

      const env = workspacesApiEnv({ settings, info: { address: RELAY_ADDRESS, platformPort: 8081, platformSuffix: SUFFIX, runnersApp: RUNNERS }, files, proxyPort: 4103, image: 'registry.fly.io/x@sha256:' + 'b'.repeat(64) })
      expect(env).toEqual({
        RUNNER_PROVIDER: 'fly-machines',
        RUNNER_IMAGE: 'registry.fly.io/x@sha256:' + 'b'.repeat(64),
        RUNNER_FLY_APP: 'nexgile-dev-runners',
        RUNNER_FLY_EGRESS_APP: 'nexgile-dev-egress',
        RUNNER_FLY_REGION: 'iad',
        RUNNER_FLY_API_TOKEN_FILE: files.runnersTokenFile,
        RUNNER_FLY_EGRESS_API_TOKEN_FILE: files.egressTokenFile,
        RUNNER_FLY_PLATFORM_URL: `https://p-${scope}.${SUFFIX}:8081`,
        RUNNER_FLY_PLATFORM_ADDRESSES: RELAY_ADDRESS,
        RUNNER_FLY_SCOPE: scope,
        RUNNER_TLS_CA_FILE: files.caCertFile,
        RUNNER_TLS_CA_KEY_FILE: files.caKeyFile,
        RUNNER_DIAL_PROXY: 'http://127.0.0.1:4103',
        PLATFORM_INTERNAL_TLS_CERT: files.internalCertFile,
        PLATFORM_INTERNAL_TLS_KEY: files.internalKeyFile,
        RUNNER_START_TIMEOUT_SECONDS: '300',
        PLATFORM_MAX_RUNNING_RUNNERS: '2',
        WORKSPACE_VOLUME_RETENTION_DAYS: '0',
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('Machines nobody watches', () => {
  test("the relay stops the started Machines of a scope that held no control connection for the idle time, and no other", async () => {
    let now = 1_000_000
    const calls: string[] = []
    const machines: Record<string, Array<{ id: string; state: string; config: { metadata: Record<string, string> } }>> = {
      'dev-runners': [
        { id: 'gone-1', state: 'started', config: { metadata: { nexgile_scope: 'd-gone', nexgile_role: 'runner' } } },
        { id: 'gone-2', state: 'stopped', config: { metadata: { nexgile_scope: 'd-gone', nexgile_role: 'runner' } } },
        { id: 'here-1', state: 'started', config: { metadata: { nexgile_scope: 'd-here', nexgile_role: 'runner' } } },
        // no scope: not a developer's Machine of this relay's kind, never touched
        { id: 'other', state: 'started', config: { metadata: { nexgile_role: 'runner' } } },
      ],
      'dev-egress': [{ id: 'gone-g', state: 'started', config: { metadata: { nexgile_scope: 'd-gone', nexgile_role: 'gateway' } } }],
    }
    const fake = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input))
      calls.push(`${init?.method ?? 'GET'} ${url.pathname} ${new Headers(init?.headers).get('authorization')}`)
      const app = url.pathname.split('/')[3] as string
      return url.pathname.endsWith('/machines') ? Response.json(machines[app] ?? []) : Response.json({ ok: true })
    }) as typeof fetch
    const seen: Array<Record<string, unknown>> = []
    const watched = await startWorkspacesRelay({
      port: 0,
      hostname: '127.0.0.1',
      platformPort: 0,
      platformHostname: '127.0.0.1',
      token: TOKEN,
      platformSuffix: SUFFIX,
      runnersApp: 'dev-runners',
      runnerPorts: [9100, 9101],
      address: RELAY_ADDRESS,
      idleStop: { apps: [{ app: 'dev-runners', token: 'FlyV1 token-r' }, { app: 'dev-egress', token: 'token-g' }], idleMs: 30 * 60_000, everyMs: 0, apiUrl: 'https://fly.test', fetch: fake, now: () => now },
      log: (e) => seen.push(e),
    })
    const here = await startWorkspacesTunnel({ relayUrl: `http://127.0.0.1:${watched.port}`, token: TOKEN, scope: 'd-here', internal: { host: '127.0.0.1', port: portOf(internal) }, port: 0, reconnectMs: 60_000 })
    try {
      await until(() => here.connected())
      // just started: a scope it has not seen yet may still be on its way back (the relay itself was down)
      now += 29 * 60_000
      expect(await watched.sweepIdle()).toBe(0)
      expect(calls.filter((c) => c.startsWith('POST'))).toEqual([])
      // half an hour without d-gone: its two running Machines stop; d-here listens and keeps its own
      now += 2 * 60_000
      expect(await watched.sweepIdle()).toBe(2)
      expect(calls.filter((c) => c.startsWith('POST'))).toEqual(['POST /v1/apps/dev-runners/machines/gone-1/stop FlyV1 token-r', 'POST /v1/apps/dev-egress/machines/gone-g/stop Bearer token-g'])
      // each token is shown to read its app, once
      expect(seen.filter((e) => e.event === 'idle_stop_ready').map((e) => [e.app, e.machines])).toEqual([
        ['dev-runners', 4],
        ['dev-egress', 1],
      ])
      expect(seen.filter((e) => e.event === 'idle_stop').map((e) => [e.app, e.machine, e.scope, e.idle_minutes])).toEqual([
        ['dev-runners', 'gone-1', 'd-gone', 31],
        ['dev-egress', 'gone-g', 'd-gone', 31],
      ])
      // d-here goes away: counted from the moment its connection ended, not from the relay's start
      await here.stop()
      await until(() => seen.some((e) => e.event === 'listen_end' && e.scope === 'd-here'))
      calls.length = 0
      now += 29 * 60_000
      await watched.sweepIdle()
      expect(calls.filter((c) => c.includes('here-1'))).toEqual([])
      now += 2 * 60_000
      await watched.sweepIdle()
      expect(calls.filter((c) => c.includes('here-1'))).toEqual(['POST /v1/apps/dev-runners/machines/here-1/stop FlyV1 token-r'])
      expect(calls.some((c) => c.includes('/other/'))).toBe(false)
    } finally {
      await here.stop()
      await watched.stop()
    }
  })

  test('without the two tokens it stops nothing', async () => {
    expect(await relay.sweepIdle()).toBe(0)
  })
})
