/**
 * The way outside: a proxy that asks for a login and opens TLS with the certificate of the customer's own authority, as
 * many companies have one. Each call runs in a process of its own (`call-through-proxy.ts`). The made-up proxy answers
 * for every host itself, so no request leaves the machine, whatever address a vendor's client takes.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import net, { type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import tls from 'node:tls'
import { madeUpEnv, KINDS } from '../../models/__tests__/setup.ts'
import { startVendors, type MadeUpVendors } from '../../testing/vendors.ts'
import { networkSettings, NetworkProblem, openNetwork } from '../index.ts'

const PASSWORD = 'p@ss:MARKER-7d2/word'
const LOGIN = `runtime:${PASSWORD}`
const NAMES = ['models.example.test', 'api.anthropic.com', 'bedrock-runtime.eu-central-1.amazonaws.com', 'europe-west4-aiplatform.googleapis.com', 'oauth2.googleapis.com']

const openssl = Bun.which('openssl')
let dir: string
let vendors: MadeUpVendors
let proxy: http.Server
let proxyAddress: string
/** What the proxy was asked to connect to, and whether the login was right. */
const asked: Array<{ host: string; allowed: boolean }> = []

function certificates(): { key: string; cert: string } {
  const run = (...args: string[]) => {
    const result = Bun.spawnSync([openssl!, ...args], { cwd: dir, stdout: 'ignore', stderr: 'pipe' })
    if (result.exitCode !== 0) throw new Error(result.stderr.toString())
  }
  // The configuration of this test alone, so that every openssl makes the same certificates
  writeFileSync(
    join(dir, 'test.cnf'),
    '[req]\ndistinguished_name = dn\n[dn]\n[authority]\nbasicConstraints = critical,CA:TRUE\nkeyUsage = critical,keyCertSign,cRLSign\nsubjectKeyIdentifier = hash\n' +
      `[server]\nsubjectAltName = ${NAMES.map(name => `DNS:${name}`).join(',')},IP:127.0.0.1\nbasicConstraints = CA:FALSE\nextendedKeyUsage = serverAuth\nauthorityKeyIdentifier = keyid\n`,
  )
  run('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'ca.key')
  run('req', '-config', 'test.cnf', '-x509', '-new', '-sha256', '-key', 'ca.key', '-subj', '/CN=Made-up company authority', '-days', '2', '-extensions', 'authority', '-out', 'ca.pem')
  run('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'server.key')
  run('req', '-config', 'test.cnf', '-new', '-sha256', '-key', 'server.key', '-subj', '/CN=models.example.test', '-out', 'server.csr')
  run('x509', '-req', '-sha256', '-in', 'server.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '2', '-extfile', 'test.cnf', '-extensions', 'server', '-out', 'server.pem')
  return { key: readFileSync(join(dir, 'server.key'), 'utf8'), cert: readFileSync(join(dir, 'server.pem'), 'utf8') }
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'nexgile-network-'))
  if (!openssl) return
  vendors = await startVendors(certificates())
  const behind = Number(new URL(vendors.address).port)
  proxy = http.createServer((_request, response) => response.writeHead(400).end())
  proxy.on('connect', (request, socket) => {
    socket.on('error', () => {})
    const allowed = request.headers['proxy-authorization'] === `Basic ${Buffer.from(LOGIN).toString('base64')}`
    asked.push({ host: request.url ?? '', allowed })
    if (!allowed) return void socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="made-up"\r\nContent-Length: 0\r\n\r\n')
    const onwards = net.connect(behind, '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection established\r\n\r\n')
      socket.pipe(onwards).pipe(socket)
    })
    onwards.on('error', () => socket.destroy())
    socket.on('close', () => onwards.destroy())
  })
  await new Promise<void>(resolve => proxy.listen(0, '127.0.0.1', resolve))
  proxyAddress = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`
})

afterAll(async () => {
  proxy?.closeAllConnections()
  proxy?.close()
  await vendors?.close()
  rmSync(dir, { recursive: true, force: true })
})

beforeEach(() => {
  asked.length = 0
  vendors?.reset()
})

/** The usual addresses of the vendors, where they have one. */
const CONNECTIONS: Record<(typeof KINDS)[number], Record<string, unknown>> = {
  chat: { kind: 'openai-compatible', address: 'https://models.example.test/v1', key: { env: 'CHAT_KEY' } },
  responses: { kind: 'openai-compatible', address: 'https://models.example.test/v1', api: 'responses', key: { env: 'CHAT_KEY' } },
  anthropic: { kind: 'anthropic', key: { env: 'CLAUDE_KEY' } },
  azure: { kind: 'azure-openai', address: 'https://models.example.test/openai/v1', key: { env: 'AZURE_KEY' } },
  bedrock: { kind: 'amazon-bedrock', region: 'eu-central-1', access: { key: { env: 'BEDROCK_KEY' } } },
  'bedrock-keys': { kind: 'amazon-bedrock', region: 'eu-central-1', access: { accessKeyId: { env: 'AWS_ID' }, secretAccessKey: { env: 'AWS_SECRET' } } },
  vertex: { kind: 'google-vertex', project: 'made-up-project', location: 'europe-west4', access: { serviceAccount: { env: 'GOOGLE_ACCOUNT' } } },
}

type Printed = Record<string, { kind: string; code?: string; message: string | { text: string } }>

async function callAll(network: unknown, connections: Record<string, unknown> = CONNECTIONS, more: Record<string, string> = {}): Promise<{ answers: Printed; all: string }> {
  const env = madeUpEnv(vendors)
  env.GOOGLE_ACCOUNT = JSON.stringify({ ...(JSON.parse(env.GOOGLE_ACCOUNT!) as object), token_uri: 'https://oauth2.googleapis.com/token' })
  const child = Bun.spawn([process.execPath, join(import.meta.dir, 'call-through-proxy.ts')], {
    // Nothing of this machine's own environment, whose proxy would answer instead
    env: { PATH: process.env.PATH ?? '', ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }), ...env, PROXY_LOGIN: LOGIN, ...more },
    stdin: new Blob([JSON.stringify({ network, connections })]),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [out, errors, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (code !== 0) throw new Error(errors)
  return { answers: JSON.parse(out) as Printed, all: out + errors }
}

describe.skipIf(!openssl)('a proxy with a login that opens TLS with its own certificate', () => {
  const network = () => ({ proxy: proxyAddress, proxyLogin: { env: 'PROXY_LOGIN' }, certificates: [join(dir, 'ca.pem')] })

  test('every kind of vendor answers through it, at its usual address', async () => {
    const { answers, all } = await callAll(network())
    for (const kind of KINDS) expect([kind, answers[kind]!.kind, answers[kind]!.message]).toEqual([kind, 'answer', expect.objectContaining({ role: 'assistant' })])
    expect(new Set(asked.map(one => one.host))).toEqual(new Set(NAMES.map(name => `${name}:443`)))
    expect(asked.every(one => one.allowed)).toBe(true)
    expect(all).not.toContain('MARKER')
  }, 60_000)

  test('a wrong login: the call fails with a sentence, and neither login is in it', async () => {
    const { answers, all } = await callAll(network(), CONNECTIONS, { PROXY_LOGIN: 'runtime:another-p@ss' })
    for (const kind of KINDS) expect([kind, answers[kind]!.kind]).toEqual([kind, 'failed'])
    expect(vendors.seen).toHaveLength(0)
    expect(all).not.toContain('another-p')
    expect(all).not.toContain(Buffer.from('runtime:another-p@ss').toString('base64'))
  }, 60_000)

  test('without the certificate of the authority, no key goes to a server that nobody knows', async () => {
    const { answers } = await callAll({ ...network(), certificates: [] })
    for (const kind of KINDS) expect([kind, answers[kind]!.kind, answers[kind]!.code]).toEqual([kind, 'failed', 'no_connection'])
    expect(vendors.seen).toHaveLength(0)
  }, 60_000)

  test('a host in noProxy is reached without it', async () => {
    const { answers } = await callAll({ ...network(), noProxy: ['127.0.0.1'] }, { direct: { ...CONNECTIONS.chat, address: `${vendors.address}/v1` }, 'direct-bedrock': { ...CONNECTIONS.bedrock, address: vendors.address }, chat: CONNECTIONS.chat })
    expect([answers.direct!.kind, answers['direct-bedrock']!.kind, answers.chat!.kind]).toEqual(['answer', 'answer', 'answer'])
    expect(asked.map(one => one.host)).toEqual(['models.example.test:443'])
  }, 60_000)

  test('without settings, the proxy of the environment holds', async () => {
    const address = new URL(proxyAddress)
    address.username = 'runtime'
    address.password = encodeURIComponent(PASSWORD)
    const { answers } = await callAll({ certificates: [join(dir, 'ca.pem')] }, { chat: CONNECTIONS.chat, bedrock: CONNECTIONS.bedrock }, { HTTPS_PROXY: address.href })
    expect([answers.chat!.kind, answers.bedrock!.kind]).toEqual(['answer', 'answer'])
    expect(asked).toHaveLength(2)
  }, 60_000)
})

describe('openNetwork', () => {
  const open = (settings: unknown, files: Record<string, string> = {}, env: Record<string, string | undefined> = {}) =>
    openNetwork({
      settings: networkSettings.parse(settings),
      secret: async () => files.login ?? LOGIN,
      readFile: async path => {
        if (files[path] === undefined) throw new Error('ENOENT')
        return files[path]
      },
      env,
    })

  test('writes the proxy in capitals and in small letters, and never sends the calls of the machine to it', async () => {
    const env: Record<string, string | undefined> = { NO_PROXY: 'old.example.test' }
    const { secrets } = await open({ proxy: 'http://proxy.example.test:3128', proxyLogin: { env: 'X' }, noProxy: ['.internal.example.test'] }, {}, env)
    expect(env.HTTPS_PROXY).toBe(`http://runtime:${encodeURIComponent(PASSWORD)}@proxy.example.test:3128/`)
    for (const name of ['https_proxy', 'HTTP_PROXY', 'http_proxy']) expect(env[name]).toBe(env.HTTPS_PROXY!)
    expect(env.no_proxy).toBe(env.NO_PROXY!)
    expect(env.NO_PROXY!.split(',')).toEqual(expect.arrayContaining(['localhost', '127.0.0.1', '169.254.169.254', 'metadata.google.internal', '.internal.example.test']))
    expect(secrets).toContain(PASSWORD)
  })

  test('no settings change nothing', async () => {
    const env: Record<string, string | undefined> = { HTTPS_PROXY: 'http://other.example.test' }
    const before = tls.getCACertificates('default').length
    await open({}, {}, env)
    expect(env).toEqual({ HTTPS_PROXY: 'http://other.example.test' })
    expect(tls.getCACertificates('default')).toHaveLength(before)
  })

  test.skipIf(!openssl)('the certificates of the settings count for every call, and a caller who names an authority of its own trusts that one alone', async () => {
    const before = tls.getCACertificates('default')
    try {
      const { fetch } = await open({ certificates: ['ca'] }, { ca: readFileSync(join(dir, 'ca.pem'), 'utf8') })
      const call = async (init?: object) => (await fetch(`${vendors.address}/v1/chat/completions`, { method: 'POST', body: '{}', ...init })).ok
      expect(await call()).toBe(true)
      expect(await call({ tls: {} })).toBe(true)
      await expect(call({ tls: { ca: tls.rootCertificates[0] } })).rejects.toThrow()
    } finally {
      tls.setDefaultCACertificates(before)
    }
  })

  const fieldOf = (work: Promise<unknown>) => work.then(() => 'none', (error: unknown) => (error instanceof NetworkProblem ? `${error.field}: ${error.message}` : String(error)))

  test('each mistake names its field and never the login', async () => {
    expect(await fieldOf(open({ proxyLogin: { env: 'X' } }))).toStartWith('network.proxyLogin: ')
    const noColon = await fieldOf(open({ proxy: 'http://proxy.example.test', proxyLogin: { env: 'X' } }, { login: 'MARKER-only' }))
    expect(noColon).toStartWith('network.proxyLogin: ')
    expect(noColon).not.toContain('MARKER')
    expect(await fieldOf(open({ certificates: ['/a.pem'] }))).toBe('network.certificates.0: the file /a.pem cannot be read')
    expect(await fieldOf(open({ certificates: ['/a.pem'] }, { '/a.pem': 'not a certificate' }))).toStartWith('network.certificates.0: ')
    const damaged = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n'
    expect(await fieldOf(open({ certificates: ['/a.pem'] }, { '/a.pem': damaged }))).toBe('network.certificates.0: certificate 1 in the file /a.pem cannot be read')
    const key = ['-----BEGIN PRIVATE KEY-----', 'MIIE', '-----END PRIVATE KEY-----'].join('\n')
    expect(await fieldOf(open({ certificates: ['/a.pem'] }, { '/a.pem': damaged + key }))).toContain('holds a private key')
  })

  test('a proxy with a login in its address, or another kind of proxy, is refused', () => {
    for (const proxy of ['http://name:word@proxy.example.test', 'socks5://proxy.example.test', 'proxy.example.test:3128', '']) {
      expect([proxy, networkSettings.safeParse({ proxy }).success]).toEqual([proxy, false])
    }
    expect(networkSettings.safeParse({ noProxy: ['a,b'] }).success).toBe(false)
    expect(networkSettings.safeParse({ proxyy: 'http://proxy.example.test' }).success).toBe(false)
  })
})
