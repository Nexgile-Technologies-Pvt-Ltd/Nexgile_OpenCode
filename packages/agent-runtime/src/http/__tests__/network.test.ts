/**
 * The way outside: a proxy that asks for a login and opens TLS with the certificate of the customer's own authority, as
 * many companies have one (`testing/company-network.ts`). Each call runs in a process of its own (`call-through-proxy.ts`).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import tls from 'node:tls'
import { madeUpEnv, KINDS } from '../../models/__tests__/setup.ts'
import { startVendors, type MadeUpVendors } from '../../testing/vendors.ts'
import { byWay, networkSettings, NetworkProblem, openNetwork, wayTo } from '../index.ts'
import { hasOpenssl, openCompany, type Company } from '../../testing/index.ts'

const PASSWORD = 'p@ss:MARKER-7d2/word'
const LOGIN = `runtime:${PASSWORD}`
const NAMES = ['models.example.test', 'api.anthropic.com', 'bedrock-runtime.eu-central-1.amazonaws.com', 'europe-west4-aiplatform.googleapis.com', 'oauth2.googleapis.com', 'login.microsoftonline.com']

let company: Company | null
let dir: string
let vendors: MadeUpVendors
let proxyAddress: string
let asked: Company['asked'] = []

beforeAll(async () => {
  company = await openCompany({ names: NAMES, login: LOGIN })
  if (!company) return
  ;({ dir, asked, address: proxyAddress } = company)
  vendors = await startVendors(company.server)
  company.leadTo(Number(new URL(vendors.address).port))
})

afterAll(async () => {
  await vendors?.close()
  company?.close()
})

beforeEach(() => {
  asked.length = 0
  vendors?.reset()
})

const VERTEX = { kind: 'google-vertex', project: 'made-up-project', location: 'europe-west4', access: { serviceAccount: { env: 'GOOGLE_ACCOUNT' } } }
/** The usual addresses of the vendors, where they have one. */
const CONNECTIONS: Record<(typeof KINDS)[number], Record<string, unknown>> = {
  chat: { kind: 'openai-compatible', address: 'https://models.example.test/v1', key: { env: 'CHAT_KEY' } },
  responses: { kind: 'openai-compatible', address: 'https://models.example.test/v1', api: 'responses', key: { env: 'CHAT_KEY' } },
  anthropic: { kind: 'anthropic', key: { env: 'CLAUDE_KEY' } },
  azure: { kind: 'azure-openai', address: 'https://models.example.test/openai/v1', key: { env: 'AZURE_KEY' } },
  'azure-token': { kind: 'azure-openai', address: 'https://models.example.test/openai/v1', access: { tenant: 'made-up-tenant', clientId: 'made-up-client', secret: { env: 'AZURE_KEY' } } },
  'azure-chat': { kind: 'azure-openai', address: 'https://models.example.test/openai/v1', key: { env: 'AZURE_KEY' }, api: 'chat' },
  'azure-claude': { kind: 'azure-openai', address: 'https://models.example.test', key: { env: 'AZURE_KEY' }, api: 'messages' },
  bedrock: { kind: 'amazon-bedrock', region: 'eu-central-1', access: { key: { env: 'BEDROCK_KEY' } } },
  'bedrock-keys': { kind: 'amazon-bedrock', region: 'eu-central-1', access: { accessKeyId: { env: 'AWS_ID' }, secretAccessKey: { env: 'AWS_SECRET' } } },
  vertex: VERTEX,
  'vertex-claude': VERTEX,
  'vertex-mistral': VERTEX,
  'vertex-llama': VERTEX,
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

describe.skipIf(!hasOpenssl)('a proxy with a login that opens TLS with its own certificate', () => {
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
    for (const kind of KINDS) expect([kind, answers[kind]!.kind, answers[kind]!.code]).toEqual([kind, 'failed', kind === 'azure-token' ? 'server_error' : 'no_connection'])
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

  const fieldOf = (work: Promise<unknown>) => work.then(() => 'none', (error: unknown) => (error instanceof NetworkProblem ? `${error.field}: ${error.message}` : String(error)))

  test('writes the proxy in capitals and in small letters, and never sends the calls of the machine to it', async () => {
    const env: Record<string, string | undefined> = { NO_PROXY: 'old.example.test' }
    const { secrets } = await open({ proxy: 'http://proxy.example.test:3128', proxyLogin: { env: 'X' }, noProxy: ['.internal.example.test'] }, {}, env)
    expect(env.HTTPS_PROXY).toBe(`http://runtime:${encodeURIComponent(PASSWORD)}@proxy.example.test:3128/`)
    for (const name of ['https_proxy', 'HTTP_PROXY', 'http_proxy']) expect(env[name]).toBe(env.HTTPS_PROXY!)
    expect(env.no_proxy).toBe(env.NO_PROXY!)
    expect(env.NO_PROXY!.split(',')).toEqual(expect.arrayContaining(['localhost', '127.0.0.1', '169.254.169.254', '169.254.170.23', 'metadata.google.internal', '.internal.example.test']))
    expect(secrets).toContain(PASSWORD)
  })

  test('a read forbids every cache on the way to answer, also with authorities of the company; a write and what the caller says stay as they are', async () => {
    const seen: Array<[string, string | null, string | null]> = []
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: ({ method, headers }) => (seen.push([method, headers.get('cache-control'), headers.get('x-api-key')]), new Response()) })
    const { href } = server.url
    const own = { 'x-api-key': 'made-up' }
    try {
      for (const settings of [{}, { certificates: ['authority'] }]) {
        const { fetch } = await open(settings, { authority: tls.rootCertificates[0]! })
        seen.length = 0
        await fetch(href)
        await fetch(server.url, { headers: own })
        await fetch(href, { method: 'head', headers: Object.entries(own) })
        await fetch(new Request(href, { headers: own }))
        await fetch(new Request(href, { method: 'POST', headers: own }))
        await fetch(href, { method: 'POST', headers: own })
        await fetch(href, { method: 'DELETE', headers: own })
        await fetch(href, { headers: { ...own, 'Cache-Control': 'max-age=60' } })
        const fresh = 'no-cache, no-store'
        expect(seen).toEqual([['GET', fresh, null], ['GET', fresh, 'made-up'], ['HEAD', fresh, 'made-up'], ['GET', fresh, 'made-up'], ['POST', null, 'made-up'], ['POST', null, 'made-up'], ['DELETE', null, 'made-up'], ['GET', 'max-age=60', 'made-up']])
      }
    } finally {
      await server.stop(true)
    }
  })

  test('with `only`, another host hears nothing, whoever asks and however it is written', async () => {
    const seen: string[] = []
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: ({ url }) => (seen.push(new URL(url).pathname), new Response('yes')) })
    try {
      const { fetch, socket } = await open({ only: ['.example.test', `127.0.0.1:${server.port}`] })
      for (const address of [`${server.url}a`, new URL('/b', server.url), new Request(`${server.url}c`)]) expect(await (await fetch(address)).text()).toBe('yes')
      expect(seen).toEqual(['/a', '/b', '/c'])
      const refused = (host: string) => `network.only: ${host} is no host that this Runtime may call`
      const { port } = server
      for (const [address, host] of [['https://example.test.elsewhere.example/', 'example.test.elsewhere.example'], [`http://localhost:${port}/d`, `localhost:${port}`], ['http://127.0.0.1:1/', '127.0.0.1:1'], ['https://EXAMPLE.org/', 'example.org']] as const) {
        expect(await fieldOf(Promise.resolve(fetch(address)))).toBe(refused(host))
        expect(await fieldOf(Promise.resolve(fetch(new Request(address))))).toBe(refused(host))
      }
      expect(() => socket('wss://elsewhere.example/')).toThrow('elsewhere.example is no host')
      expect(seen).toHaveLength(3)
      expect(await fieldOf((await open({ only: [] })).fetch(server.url))).toBe(refused(server.url.host))
    } finally {
      await server.stop(true)
    }
  })

  test('a call to the number that was looked at counts as one to its host: for `only`, and for the proxy that this host has', async () => {
    const seen: string[] = []
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: ({ url, headers }) => (seen.push(`${headers.get('host')}${new URL(url).pathname}`), new Response('direct')) })
    const proxy = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: ({ url }) => (seen.push(url), new Response('through')) })
    const call = async (address: string, network: Awaited<ReturnType<typeof open>>, numbers = ['127.0.0.1']) => {
      const way = await wayTo(new URL(address), { insideHosts: ['.example.test'], lookup: async () => numbers, isOverProxy: network.isOverProxy })
      if (way.kind === 'closed') return way.why
      return network.fetch(way.url, byWay(way, {})).then((answer) => answer.text(), (error: Error) => error.message)
    }
    try {
      const [shop, other] = [`http://shop.example.test:${server.port}/a`, `http://other.example.test:${server.port}/a`]
      const only = await open({ only: ['shop.example.test'] })
      expect([await call(shop, only), await call(other, only)]).toEqual(['direct', `other.example.test:${server.port} is no host that this Runtime may call`])
      const some = await open({ otherProxies: [{ hosts: ['other.example.test'], proxy: proxy.url.origin }] })
      // the proxy knows a name that nobody here knows
      expect([await call(shop, some), await call(other, some, []), await call(shop, some, [])]).toEqual(['direct', 'through', 'unknown'])
      expect(seen).toEqual([`shop.example.test:${server.port}/a`, `shop.example.test:${server.port}/a`, other])
    } finally {
      await Promise.all([server.stop(true), proxy.stop(true)])
    }
  })

  test('no settings change nothing', async () => {
    const env: Record<string, string | undefined> = { HTTPS_PROXY: 'http://other.example.test' }
    const before = tls.getCACertificates('default').length
    await open({}, {}, env)
    expect(env).toEqual({ HTTPS_PROXY: 'http://other.example.test' })
    expect(tls.getCACertificates('default')).toHaveLength(before)
  })

  test.skipIf(!hasOpenssl)('the certificates of the settings count for every call, and a caller who names an authority of its own trusts that one alone', async () => {
    const before = tls.getCACertificates('default')
    try {
      const { fetch } = await open({ certificates: ['ca'] }, { ca: readFileSync(join(dir, 'ca.pem'), 'utf8') })
      const call = async (init?: object) => (await fetch(`${vendors.address}/v1/chat/completions`, { method: 'POST', body: '{"messages":[{"role":"user","content":"Hi"}]}', ...init })).ok
      expect(await call()).toBe(true)
      expect(await call({ tls: {} })).toBe(true)
      await expect(call({ tls: { ca: tls.rootCertificates[0] } })).rejects.toThrow()
    } finally {
      tls.setDefaultCACertificates(before)
    }
  })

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

  test('some hosts have another proxy than the rest, and who opens a line of its own hears which', async () => {
    const seen: string[] = []
    const proxy = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: ({ url }) => (seen.push(url), new Response('through')) })
    const direct = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('direct') })
    const otherProxies = [{ hosts: ['.example.test', 'one.example.com'], proxy: proxy.url.origin }]
    try {
      for (const settings of [{ otherProxies }, { otherProxies, certificates: ['authority'] }]) {
        seen.length = 0
        const { fetch, proxyOf } = await open(settings, { authority: tls.rootCertificates[0]! })
        // An address in a test, which nobody asks over a network (OPS-05 sast).
        // nosemgrep: react-insecure-request
        expect(await (await fetch('http://customs.example.test/a?b=1')).text()).toBe('through')
        expect(await (await fetch(new Request('http://ONE.example.com/'))).text()).toBe('through')
        expect(await (await fetch(direct.url)).text()).toBe('direct')
        expect(seen).toEqual(['http://customs.example.test/a?b=1', 'http://one.example.com/'])
        expect(['customs.example.test', 'example.test', 'notexample.test', 'one.example.com', 'two.one.example.com', 'EXAMPLE.test.'].map(proxyOf)).toEqual([proxy.url.origin, proxy.url.origin, null, proxy.url.origin, null, proxy.url.origin])
      }
      const { proxyOf } = await open({ proxy: 'http://proxy.example.com:3128', noProxy: ['.corp'], otherProxies }, {}, {})
      expect(['customs.example.test', 'news.example.net', 'wiki.corp', '127.0.0.1'].map(proxyOf)).toEqual([proxy.url.origin, 'http://proxy.example.com:3128/', null, null])
    } finally {
      await Promise.all([proxy.stop(true), direct.stop(true)])
    }
    for (const wrong of [{ hosts: [], proxy: 'http://proxy.example.com' }, { hosts: ['*.example.com'], proxy: 'http://proxy.example.com' }, { hosts: ['example.com'], proxy: 'http://a:b@proxy.example.com' }, { hosts: ['example.com'], proxy: 'socks5://proxy.example.com' }]) {
      expect([wrong, networkSettings.safeParse({ otherProxies: [wrong] }).success]).toEqual([wrong, false])
    }
  })

  test('a proxy with a login in its address, or another kind of proxy, is refused', () => {
    for (const proxy of ['http://name:word@proxy.example.test', 'socks5://proxy.example.test', 'proxy.example.test:3128', '']) {
      expect([proxy, networkSettings.safeParse({ proxy }).success]).toEqual([proxy, false])
    }
    expect(networkSettings.safeParse({ noProxy: ['a,b'] }).success).toBe(false)
    expect(networkSettings.safeParse({ proxyy: 'http://proxy.example.test' }).success).toBe(false)
  })
})
