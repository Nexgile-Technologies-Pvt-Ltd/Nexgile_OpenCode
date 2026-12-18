/**
 * The tunnel `bun run local:dev` uses where the database's port is closed (scripts/local-dev-tunnel.ts) and the relay
 * it talks to (infra/fly/staging/db-relay/server.ts), together on this machine: a stand-in for the database that
 * asks for PostgreSQL's TLS, the real relay in front of it, a proxy that takes CONNECT, and the tunnel's listener.
 * What matters most is checked on every route: the far end must present a certificate of the expected CA and name,
 * and the relay passes streams to its one address only.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import net from 'node:net'
import tls from 'node:tls'
import { createRunnerCa, issueLeaf, loadRunnerCa } from '../../apps/platform-api/src/modules/runners/providers/runner-ca.ts'
import { startRelay, type Relay } from '../../infra/fly/staging/db-relay/server.ts'
import {
  autoRoutes,
  connectRequest,
  encodeFrame,
  FrameDecoder,
  GSSENC_REQUEST,
  noProxy,
  outerCa,
  parseHttpHead,
  parseTunnelArgs,
  probeRoute,
  proxyFromEnv,
  SSL_REQUEST,
  startTunnel,
  withoutCredentials,
  wsAccept,
  type Tunnel,
  type TunnelConfig,
  type TunnelRoute,
} from '../local-dev-tunnel.ts'

const DB_NAME = 'db.tunnel.test'
const LONG = 20_000

// ---------------------------------------------------------------------------------------------------------------
// Stand-ins

const listen = (server: net.Server): Promise<number> => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve((server.address() as net.AddressInfo).port)))
const closeServer = (server: net.Server): Promise<void> => new Promise(resolve => server.close(() => resolve()))

interface FakeDatabase {
  port: number
  /** Connections that got as far as the TLS handshake. */
  secured(): number
  close(): Promise<void>
}

/**
 * Answers as PostgreSQL does to a client that wants TLS: 'S' to the SSLRequest, then TLS with its certificate.
 * Inside TLS it sends every byte back XORed with 0x5a, so an answer can only have come from here.
 */
async function fakeDatabase(material: { certPem: string; keyPem: string }, answer: 'S' | 'N' = 'S'): Promise<FakeDatabase> {
  let secured = 0
  const sockets = new Set<net.Socket>()
  const inner = tls.createServer({ cert: material.certPem, key: material.keyPem }, (socket) => {
    secured += 1
    socket.on('error', () => {})
    socket.on('data', (chunk: Buffer) => {
      const out = Buffer.from(chunk)
      for (let i = 0; i < out.length; i++) out[i] = (out[i] as number) ^ 0x5a
      socket.write(out)
    })
  })
  const innerPort = await listen(inner)
  const front = net.createServer((socket) => {
    sockets.add(socket)
    socket.on('error', () => {})
    socket.on('close', () => sockets.delete(socket))
    socket.once('data', (first: Buffer) => {
      if (!first.subarray(0, 8).equals(SSL_REQUEST)) return void socket.destroy()
      socket.write(answer)
      if (answer === 'N') return
      const upstream = net.connect(innerPort, '127.0.0.1')
      sockets.add(upstream)
      upstream.on('error', () => socket.destroy())
      upstream.on('close', () => sockets.delete(upstream))
      if (first.length > 8) upstream.write(first.subarray(8))
      socket.pipe(upstream)
      upstream.pipe(socket)
    })
  })
  const port = await listen(front)
  return {
    port,
    secured: () => secured,
    async close() {
      for (const socket of sockets) socket.destroy()
      await Promise.all([closeServer(front), closeServer(inner)])
    },
  }
}

interface FakeProxy {
  port: number
  /** `CONNECT` targets asked for, in order. */
  asked: string[]
  /** The `Proxy-Authorization` of the last request. */
  authorization: string | null
  close(): Promise<void>
}

/** A proxy that takes CONNECT and nothing else. `deny`: answers 403 with a reason, as a policy proxy does. */
async function fakeProxy(options: { deny?: boolean } = {}): Promise<FakeProxy> {
  const sockets = new Set<net.Socket>()
  const proxy: FakeProxy = { port: 0, asked: [], authorization: null, close: async () => {} }
  const server = net.createServer((socket) => {
    sockets.add(socket)
    socket.on('error', () => {})
    socket.on('close', () => sockets.delete(socket))
    let head = Buffer.alloc(0)
    const onData = (chunk: Buffer): void => {
      head = Buffer.concat([head, chunk])
      const end = head.indexOf('\r\n\r\n')
      if (end < 0) return
      socket.off('data', onData)
      const lines = head.subarray(0, end).toString('latin1').split('\r\n')
      const target = /^CONNECT (\S+) HTTP\/1\.1$/.exec(lines[0] ?? '')?.[1]
      proxy.authorization = lines.find(l => l.toLowerCase().startsWith('proxy-authorization:'))?.slice('proxy-authorization:'.length).trim() ?? null
      if (!target) return void socket.end('HTTP/1.1 405 Method Not Allowed\r\n\r\n')
      proxy.asked.push(target)
      if (options.deny) return void socket.end('HTTP/1.1 403 Forbidden\r\nx-deny-reason: host_not_allowed\r\n\r\n')
      const [host, port] = [target.slice(0, target.lastIndexOf(':')), Number(target.slice(target.lastIndexOf(':') + 1))]
      const upstream = net.connect(port, host)
      sockets.add(upstream)
      upstream.on('error', () => socket.destroy())
      upstream.on('close', () => sockets.delete(upstream))
      upstream.once('connect', () => {
        socket.write('HTTP/1.1 200 Connection established\r\n\r\n')
        if (head.length > end + 4) upstream.write(head.subarray(end + 4))
        socket.pipe(upstream)
        upstream.pipe(socket)
      })
    }
    socket.on('data', onData)
  })
  proxy.port = await listen(server)
  proxy.close = async () => {
    for (const socket of sockets) socket.destroy()
    await closeServer(server)
  }
  return proxy
}

function readExactly(socket: net.Socket, length: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let got = Buffer.alloc(0)
    const onData = (chunk: Buffer): void => {
      got = Buffer.concat([got, chunk])
      if (got.length < length) return
      socket.off('data', onData)
      socket.pause()
      if (got.length > length) socket.unshift(got.subarray(length))
      resolve(got.subarray(0, length))
    }
    socket.on('data', onData)
    socket.once('error', reject)
    socket.once('close', () => reject(new Error(`closed after ${got.length} of ${length} bytes`)))
    socket.resume()
  })
}

/** What a PostgreSQL client without TLS does at the tunnel: connect, send, read. `askTls`: it asks for TLS first. */
async function roundTrip(port: number, payload: Buffer, askTls: Buffer | null = SSL_REQUEST): Promise<Buffer> {
  const socket = net.connect(port, '127.0.0.1')
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve())
    socket.once('error', reject)
  })
  try {
    if (askTls) {
      socket.write(askTls)
      expect((await readExactly(socket, 1)).toString()).toBe('N')
    }
    socket.write(payload)
    return await readExactly(socket, payload.length)
  } finally {
    socket.destroy()
  }
}

const xored = (payload: Buffer): Buffer => {
  const out = Buffer.from(payload)
  for (let i = 0; i < out.length; i++) out[i] = (out[i] as number) ^ 0x5a
  return out
}
const bytes = (length: number): Buffer => {
  const out = Buffer.alloc(length)
  for (let i = 0; i < length; i++) out[i] = (i * 31 + 7) & 0xff
  return out
}

// ---------------------------------------------------------------------------------------------------------------

describe('the pieces', () => {
  test('WebSocket: the accept value of RFC 6455, and frames of every length form, masked and not, however the bytes are cut', () => {
    expect(wsAccept('dGhlIHNhbXBsZSBub25jZQ==')).toBe('s3pPLMBiTxaQ9kYGzzhZRbK+xOo=')
    const mask = Buffer.from([1, 2, 3, 4])
    for (const length of [0, 1, 125, 126, 65535, 65536, 200_000]) {
      const payload = bytes(length)
      for (const frame of [encodeFrame(0x2, payload, mask), encodeFrame(0x2, payload, null)]) {
        expect(frame[0]).toBe(0x82)
        expect(((frame[1] as number) & 0x80) !== 0).toBe(frame.length > payload.length + (length < 126 ? 2 : length < 65536 ? 4 : 10))
        const whole = new FrameDecoder().push(frame)
        expect(whole).toHaveLength(1)
        expect(whole[0]?.fin).toBe(true)
        expect(whole[0]?.opcode).toBe(0x2)
        expect(whole[0]?.payload.equals(payload)).toBe(true)
        const cut = new FrameDecoder()
        const parts = [...cut.push(frame.subarray(0, 1)), ...cut.push(frame.subarray(1, 3)), ...cut.push(frame.subarray(3, Math.max(3, frame.length - 1))), ...cut.push(frame.subarray(Math.max(3, frame.length - 1)))]
        expect(parts).toHaveLength(1)
        expect(parts[0]?.payload.equals(payload)).toBe(true)
      }
    }
    const two = new FrameDecoder().push(Buffer.concat([encodeFrame(0x9, Buffer.from('hi'), null), encodeFrame(0x2, Buffer.from('data'), null)]))
    expect(two.map(f => [f.opcode, f.payload.toString()])).toEqual([
      [0x9, 'hi'],
      [0x2, 'data'],
    ])
  })

  test('the proxy of the machine: which variable, its credentials as a header, and a label without them', () => {
    const target = { host: 'db.example.dev', port: 5432 }
    expect(proxyFromEnv({}, target)).toBeNull()
    expect(proxyFromEnv({ HTTP_PROXY: 'http://10.0.0.1:3128', HTTPS_PROXY: 'http://container_1:jwt.abc-def@21.0.0.5:15004' }, target)).toEqual({
      protocol: 'http:',
      host: '21.0.0.5',
      port: 15004,
      authorization: `Basic ${Buffer.from('container_1:jwt.abc-def').toString('base64')}`,
      href: 'http://container_1:jwt.abc-def@21.0.0.5:15004/',
      label: '21.0.0.5:15004',
    })
    expect(proxyFromEnv({ https_proxy: 'proxy.example:8080' }, target)).toMatchObject({ protocol: 'http:', host: 'proxy.example', port: 8080, authorization: null })
    expect(proxyFromEnv({ HTTPS_PROXY: 'https://proxy.example' }, target)).toMatchObject({ protocol: 'https:', port: 443 })
    expect(proxyFromEnv({ HTTPS_PROXY: 'http://10.0.0.1:3128', NO_PROXY: 'localhost,.example.dev' }, target)).toBeNull()
    expect(proxyFromEnv({ HTTPS_PROXY: 'http://10.0.0.1:3128', no_proxy: 'other.dev' }, target)).not.toBeNull()
    const socks = (): unknown => proxyFromEnv({ ALL_PROXY: 'socks5://user:secret-pw@10.0.0.1:1080' }, target)
    expect(socks).toThrow('ALL_PROXY names a socks5 proxy, which this tunnel does not speak to')
    expect(socks).not.toThrow('secret-pw')
  })

  test('NO_PROXY: names, suffixes, a port, and the star', () => {
    expect(noProxy('db.example.dev', 5432, undefined)).toBe(false)
    expect(noProxy('db.example.dev', 5432, 'example.dev')).toBe(true)
    expect(noProxy('db.example.dev', 5432, '.example.dev')).toBe(true)
    expect(noProxy('db.example.dev', 5432, '*.example.dev')).toBe(true)
    expect(noProxy('example.dev', 443, '.example.dev')).toBe(true)
    expect(noProxy('notexample.dev', 443, 'example.dev')).toBe(false)
    expect(noProxy('db.example.dev', 5432, 'db.example.dev:443')).toBe(false)
    expect(noProxy('db.example.dev', 443, 'db.example.dev:443')).toBe(true)
    expect(noProxy('127.0.0.1', 4100, 'localhost, 127.0.0.1 ,::1')).toBe(true)
    expect(noProxy('anything.at.all', 1, '*')).toBe(true)
  })

  test('a message never carries the credentials of a URL', () => {
    expect(withoutCredentials('unable to connect to http://container_1:jwt.abc@21.0.0.5:15004/ (refused)')).toBe('unable to connect to http://<credentials>@21.0.0.5:15004/ (refused)')
    expect(withoutCredentials('db.example.dev:5432: ECONNREFUSED')).toBe('db.example.dev:5432: ECONNREFUSED')
  })

  test('HTTP: the head of an answer, complete or not, and the CONNECT request', () => {
    expect(parseHttpHead(Buffer.from('HTTP/1.1 200 Connection esta'))).toBeNull()
    const head = parseHttpHead(Buffer.from('HTTP/1.1 403 Forbidden\r\nX-Deny-Reason: host_not_allowed\r\nContent-Length: 0\r\n\r\nrest'))
    expect(head).toMatchObject({ status: 403, reason: 'Forbidden' })
    expect(head?.headers.get('x-deny-reason')).toBe('host_not_allowed')
    expect(head?.rest.toString()).toBe('rest')
    expect(parseHttpHead(Buffer.from('HTTP/1.1 200\r\n\r\n'))).toMatchObject({ status: 200, reason: '' })
    expect(() => parseHttpHead(Buffer.from('SSH-2.0-OpenSSH\r\n\r\n'))).toThrow('did not answer in HTTP')
    expect(connectRequest('db.example.dev', 5432, 'Basic abc')).toBe('CONNECT db.example.dev:5432 HTTP/1.1\r\nHost: db.example.dev:5432\r\nProxy-Authorization: Basic abc\r\nProxy-Connection: Keep-Alive\r\nUser-Agent: nexgile-local-dev\r\n\r\n')
    expect(connectRequest('2001:db8::1', 443, null)).toStartWith('CONNECT [2001:db8::1]:443 HTTP/1.1\r\nHost: [2001:db8::1]:443\r\nProxy-Connection')
  })

  test('the certificate authorities for the relay: Bun\'s own, plus each certificate of the bundles the machine names', () => {
    const pem = (n: number): string => `-----BEGIN CERTIFICATE-----\nMIIB${n}\n-----END CERTIFICATE-----`
    const files: Record<string, string> = { '/etc/extra.pem': `${pem(1)}\n${pem(2)}\n`, '/etc/ssl/certs/ca-certificates.crt': `# a comment\n${pem(3)}\n` }
    const read = (file: string): string => {
      const text = files[file]
      if (text === undefined) throw new Error('ENOENT')
      return text
    }
    expect(outerCa({}, 'win32', read)).toBeUndefined()
    expect(outerCa({ NODE_EXTRA_CA_CERTS: '/no/such/file' }, 'darwin', read)).toBeUndefined()
    const named = outerCa({ NODE_EXTRA_CA_CERTS: '/etc/extra.pem', SSL_CERT_FILE: '/etc/extra.pem' }, 'darwin', read) ?? []
    expect(named.slice(-2)).toEqual([pem(1), pem(2)])
    expect(named.length).toBe(tls.rootCertificates.length + 2)
    expect((outerCa({}, 'linux', read) ?? []).slice(-1)).toEqual([pem(3)])
  })

  test('the command: what it needs, and a relay over https only', () => {
    const base = ['--db-host', 'db.example.dev', '--db-port', '5432', '--ca', 'ca.crt']
    expect(parseTunnelArgs(['serve', '--port', '4102', ...base, '--relay', 'https://relay.example.dev'])).toEqual({ command: 'serve', port: 4102, route: 'auto', dbHost: 'db.example.dev', dbPort: 5432, ca: 'ca.crt', relay: 'https://relay.example.dev' })
    expect(parseTunnelArgs(['probe', ...base])).toMatchObject({ command: 'probe', relay: null, route: 'auto' })
    expect(parseTunnelArgs(['serve', '--port', '0', '--route', 'relay-poll', ...base, '--relay', 'http://127.0.0.1:8080'])).toMatchObject({ route: 'relay-poll', relay: 'http://127.0.0.1:8080' })
    expect(() => parseTunnelArgs(['serve', ...base])).toThrow('--port is missing')
    expect(() => parseTunnelArgs(['probe', ...base, '--relay', 'http://relay.example.dev'])).toThrow('--relay must be an https:// URL')
    expect(() => parseTunnelArgs(['probe', ...base, '--route', 'vpn'])).toThrow('--route is auto or one of direct, connect, relay, relay-poll')
    expect(() => parseTunnelArgs(['probe', ...base, '--password', 'x'])).toThrow('unknown or incomplete argument --password')
    expect(() => parseTunnelArgs(['run'])).toThrow('the first argument is serve or probe')
  })

  test('the routes worth trying when the port is closed: the proxy first when there is one, then the relay, never the port again', () => {
    const db = { host: 'db.example.dev', port: 5432, ca: '' }
    expect(autoRoutes({ db, relay: null, env: {} })).toEqual([])
    expect(autoRoutes({ db, relay: 'https://relay.example.dev', env: {} })).toEqual(['relay', 'relay-poll'])
    expect(autoRoutes({ db, relay: 'https://relay.example.dev', env: { HTTPS_PROXY: 'http://10.0.0.1:3128' } })).toEqual(['connect', 'relay', 'relay-poll'])
    expect(autoRoutes({ db, relay: null, env: { HTTPS_PROXY: 'socks5://10.0.0.1:1080' } })).toEqual([])
  })
})

describe('a stream to the database, by each route', () => {
  let database: FakeDatabase
  let relay: Relay
  let proxy: FakeProxy
  let caPem = ''
  const tunnels: Tunnel[] = []
  const config = (env: Record<string, string> = {}): TunnelConfig => ({ db: { host: DB_NAME, port: database.port, dial: '127.0.0.1', ca: caPem }, relay: `http://127.0.0.1:${relay.port}`, env, timeoutMs: 8000 })
  const tunnel = async (route: TunnelRoute, env: Record<string, string> = {}): Promise<number> => {
    const started = await startTunnel(route, config(env), 0)
    tunnels.push(started)
    return started.port
  }

  beforeAll(async () => {
    const made = createRunnerCa({ commonName: 'tunnel test CA' })
    caPem = made.certPem
    database = await fakeDatabase(issueLeaf(loadRunnerCa(made.certPem, made.keyPem), { dnsName: DB_NAME, validHours: 1 }, Date.now()))
    relay = startRelay({ port: 0, hostname: '127.0.0.1', target: { host: '127.0.0.1', port: database.port }, pollWaitMs: 2000 })
    proxy = await fakeProxy()
  })

  afterAll(async () => {
    await Promise.all(tunnels.map(t => t.close()))
    await relay.stop()
    await Promise.all([proxy.close(), database.close()])
  })

  test(
    'direct, through a proxy, through the relay by WebSocket and by HTTPS requests: the bytes arrive and the answer is the database\'s',
    async () => {
      const payload = bytes(300_000)
      const proxied = { HTTPS_PROXY: `http://container_1:jwt.abc-def@127.0.0.1:${proxy.port}` }
      for (const [route, env] of [
        ['direct', {}],
        ['connect', proxied],
        ['relay', {}],
        ['relay', proxied],
        ['relay-poll', {}],
      ] as Array<[TunnelRoute, Record<string, string>]>) {
        const before = database.secured()
        const answer = await roundTrip(await tunnel(route, env), payload)
        expect({ route, same: answer.equals(xored(payload)) }).toEqual({ route, same: true })
        expect(database.secured()).toBe(before + 1)
      }
      // The proxy was asked for the database once and for the relay once, with the credentials of its URL
      expect(proxy.asked).toEqual([`127.0.0.1:${database.port}`, `127.0.0.1:${relay.port}`])
      expect(proxy.authorization).toBe(`Basic ${Buffer.from('container_1:jwt.abc-def').toString('base64')}`)
    },
    LONG,
  )

  test(
    'a client that sends its startup at once, or asks for GSS encryption first, is served the same',
    async () => {
      const payload = bytes(64)
      const port = await tunnel('relay')
      expect((await roundTrip(port, payload, null)).equals(xored(payload))).toBe(true)
      expect((await roundTrip(port, payload, GSSENC_REQUEST)).equals(xored(payload))).toBe(true)
    },
    LONG,
  )

  test(
    'many connections at once each keep their own stream, and the relay counts them down to none',
    async () => {
      for (const route of ['relay', 'relay-poll'] as const) {
        const port = await tunnel(route)
        const answers = await Promise.all(Array.from({ length: 8 }, (_, i) => roundTrip(port, Buffer.concat([Buffer.from(`connection ${i} `), bytes(5000 + i)]))))
        answers.forEach((answer, i) => expect(xored(answer).subarray(0, 13).toString()).toBe(`connection ${i} `))
      }
      for (let i = 0; i < 100 && relay.streams() > 0; i++) await Bun.sleep(50)
      expect(relay.streams()).toBe(0)
    },
    LONG,
  )

  test(
    'a far end with another certificate authority, another name, or no TLS is refused on every route',
    async () => {
      const other = createRunnerCa({ commonName: 'another CA' })
      for (const route of ['direct', 'relay', 'relay-poll'] as const) {
        const wrongCa = await probeRoute(route, { ...config(), db: { ...config().db, ca: other.certPem } })
        expect({ route, ok: wrongCa.ok }).toEqual({ route, ok: false })
        expect(wrongCa.why).toContain(`TLS with ${DB_NAME}`)
        const wrongName = await probeRoute(route, { ...config(), db: { ...config().db, host: 'other.tunnel.test' } })
        expect({ route, ok: wrongName.ok }).toEqual({ route, ok: false })
        expect(wrongName.why).toContain('TLS with other.tunnel.test')
        expect((await probeRoute(route, config())).ok).toBe(true)
      }
      const plain = await fakeDatabase(issueLeaf(loadRunnerCa(other.certPem, other.keyPem), { dnsName: DB_NAME, validHours: 1 }, Date.now()), 'N')
      const refused = await probeRoute('direct', { ...config(), db: { ...config().db, port: plain.port } })
      expect(refused).toMatchObject({ ok: false, why: "the far end refuses TLS, which staging's database never does" })
      await plain.close()
    },
    LONG,
  )

  test(
    'what did not work says why, without a credential',
    async () => {
      const denying = await fakeProxy({ deny: true })
      const env = { HTTPS_PROXY: `http://container_1:jwt.abc-def@127.0.0.1:${denying.port}` }
      const denied = await probeRoute('connect', config(env))
      expect(denied.ok).toBe(false)
      expect(denied.why).toBe(`the proxy 127.0.0.1:${denying.port} refused a tunnel to 127.0.0.1:${database.port}: 403 host_not_allowed`)
      const relayDenied = await probeRoute('relay', config(env))
      expect(relayDenied.why).toBe(`the proxy 127.0.0.1:${denying.port} refused a tunnel to 127.0.0.1:${relay.port}: 403 host_not_allowed`)
      await denying.close()

      expect(await probeRoute('connect', config())).toMatchObject({ ok: false, why: 'this machine names no HTTPS proxy (HTTPS_PROXY)' })
      expect(await probeRoute('relay', { ...config(), relay: null })).toMatchObject({ ok: false, why: 'no relay is configured (DATABASE_RELAY_URL of infra/dev/staging-db.env)' })
      const gone = await probeRoute('relay', { ...config(), relay: 'http://127.0.0.1:9' })
      expect(gone.ok).toBe(false)
      expect(gone.why).toContain('127.0.0.1:9')
      const noProxyThere = await probeRoute('connect', config({ HTTPS_PROXY: 'http://user:secret-pw@127.0.0.1:9' }))
      expect(noProxyThere.why).toStartWith('the proxy 127.0.0.1:9 is not reachable')
      for (const attempt of [denied, relayDenied, noProxyThere]) expect(attempt.why).not.toMatch(/jwt\.abc-def|secret-pw/)
    },
    LONG,
  )
})

describe('the relay', () => {
  test(
    'answers only its own paths, and passes nothing without a stream of its own',
    async () => {
      const made = createRunnerCa({ commonName: 'relay test CA' })
      const database = await fakeDatabase(issueLeaf(loadRunnerCa(made.certPem, made.keyPem), { dnsName: DB_NAME, validHours: 1 }, Date.now()))
      const events: Array<Record<string, unknown>> = []
      const relay = startRelay({ port: 0, hostname: '127.0.0.1', target: { host: '127.0.0.1', port: database.port }, maxStreamsPerClient: 2, pollWaitMs: 300, pollIdleMs: 600, log: e => events.push(e) })
      const base = `http://127.0.0.1:${relay.port}`
      try {
        expect(await (await fetch(`${base}/healthz`)).text()).toBe('ok')
        expect((await fetch(`${base}/v1/pg`)).status).toBe(426)
        expect((await fetch(`${base}/`)).status).toBe(404)
        expect((await fetch(`${base}/v1/poll/open`)).status).toBe(405)
        expect((await fetch(`${base}/v1/poll/${'a'.repeat(32)}/recv`, { method: 'POST' })).status).toBe(410)
        expect((await fetch(`${base}/v1/poll/${'a'.repeat(32)}/send`, { method: 'POST', body: 'x' })).status).toBe(410)
        // A path that names another address is no path of the relay
        expect((await fetch(`${base}/v1/pg/127.0.0.1:22`)).status).toBe(404)
        expect((await fetch(`${base}/v1/poll/open?host=127.0.0.1&port=22`, { method: 'POST' })).status).toBe(200)
        expect(relay.streams()).toBe(1)

        // Two streams for one address, and the third is refused until one ends
        const second = (await (await fetch(`${base}/v1/poll/open`, { method: 'POST' })).json()) as { id: string }
        expect(second.id).toMatch(/^[A-Za-z0-9_-]{32}$/)
        expect((await fetch(`${base}/v1/poll/open`, { method: 'POST' })).status).toBe(429)
        expect((await fetch(`${base}/v1/poll/${second.id}/close`, { method: 'POST' })).status).toBe(204)
        expect(relay.streams()).toBe(1)

        // The database's answer to the SSLRequest comes back through a stream, and nothing within the wait is 204
        const third = (await (await fetch(`${base}/v1/poll/open`, { method: 'POST' })).json()) as { id: string }
        expect((await fetch(`${base}/v1/poll/${third.id}/recv`, { method: 'POST' })).status).toBe(204)
        expect((await fetch(`${base}/v1/poll/${third.id}/send`, { method: 'POST', body: SSL_REQUEST })).status).toBe(204)
        const answer = await fetch(`${base}/v1/poll/${third.id}/recv`, { method: 'POST' })
        expect(answer.status).toBe(200)
        expect(await answer.text()).toBe('S')

        // A stream nobody asks about is closed
        for (let i = 0; i < 60 && relay.streams() > 0; i++) await Bun.sleep(100)
        expect(relay.streams()).toBe(0)
        expect((await fetch(`${base}/v1/poll/${third.id}/recv`, { method: 'POST' })).status).toBe(410)
        expect(events.filter(e => e.event === 'stream_opened')).toHaveLength(3)
        expect(events.filter(e => e.event === 'stream_closed')).toHaveLength(3)
        expect(JSON.stringify(events)).not.toContain('"S"')
      } finally {
        await relay.stop()
        await database.close()
      }
    },
    LONG,
  )
})
