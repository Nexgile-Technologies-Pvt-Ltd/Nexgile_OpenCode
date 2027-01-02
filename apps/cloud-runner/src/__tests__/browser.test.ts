/**
 * RUN-06 steps 6, 7 and 9 on the runner: the browser's network (browser.ts) on real sockets, with a fake
 * egress gateway (an HTTP proxy on 127.0.0.1 that answers as RUN-09's gateway does) and name resolution
 * faked, so no test reaches the internet.
 *
 * Covers: the runner-side refusals (ports, local names, private and metadata addresses typed in), the
 * direct mode's allow-list, the browser proxy's own credential (407, nothing reaches the gateway), the
 * gateway and the browse listener as upstream (and the browse credential sent only there), the gateway's
 * refusals kept for the navigation's words (CONNECT, plain HTTP, unreachable, expiry), the direct mode's
 * address refusals, platform mode without a gateway, the counters, the log lines (host only, no path, no
 * secret), the Chromium wrapper's choice, and RUN-08's kill switch read from the heartbeat's list (with a
 * launcher that only counts, so no Chromium starts; browser-host.integration.test.ts has it on Chromium).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, setSystemTime } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, request, type IncomingMessage, type Server } from 'node:http'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BROWSER_SWITCHED_OFF, BrowserMetrics, NO_GATEWAY_MESSAGE } from '@nexgile/browser-host'
import { setRulesOfSessions } from '@nexgile/shared/rule-sets/in-force'
import { onRefusedWork, type RefusedWork } from '@nexgile/shared/rule-sets/refused-work'
import { DEV_HOST_PORTS, GATEWAY_START_ALLOW_LIST } from '../egress-allow-list.ts'
import {
  BROWSER_PORTS, BROWSER_TOOL_FEATURE, CHROMIUM_WRAPPER, chromiumExecutable, createHeadlessBrowserHost, directAllowList,
  REFUSAL_KEPT_MS, runnerSideRefusal, startRunnerBrowserNetwork, type RunnerBrowserHost, type RunnerBrowserNetwork,
} from '../browser.ts'
import type { RunnerBrowserConfig } from '../config.ts'
import { setTryOutBrowsing } from '@nexgile/server-core/browser/try-out-sessions'
import { setDisabledFeatures } from '../disabled-features.ts'
import { clearSecretValues, logEvent, setLogWriters } from '../log.ts'

// -- A fake gateway ---------------------------------------------------------------------------------------

interface Seen { method: string; target: string; auth: string | null }

/** Answers as RUN-09's gateway: serves `shop.test`, refuses the rest with its blocked headers. */
async function fakeGateway(): Promise<{ server: Server; port: number; seen: Seen[] }> {
  const seen: Seen[] = []
  const refusal: Record<string, string> = { 'blocked.test': 'not_allowed', 'inside.test': 'private_address', 'busy.test': 'limit', 'nowhere.test': 'unresolved' }
  const server = createServer((req, res) => {
    seen.push({ method: req.method ?? '', target: req.url ?? '', auth: req.headers['proxy-authorization'] ?? null })
    const host = new URL(req.url ?? '/', 'http://x').hostname
    const reason = refusal[host]
    if (reason) {
      res.writeHead(403, { 'X-Nexgile-Sandbox': 'blocked', 'X-Nexgile-Egress-Reason': reason, 'Content-Type': 'text/plain' })
      res.end('refused by the gateway')
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end('<!doctype html><title>Shop</title><h1>Fixture shop</h1>')
  })
  server.on('connect', (req: IncomingMessage, socket: net.Socket) => {
    seen.push({ method: 'CONNECT', target: req.url ?? '', auth: req.headers['proxy-authorization'] ?? null })
    const host = (req.url ?? '').split(':')[0]!
    const reason = refusal[host] ?? 'not_allowed'
    socket.end(`HTTP/1.1 403 Forbidden\r\nX-Nexgile-Sandbox: blocked\r\nX-Nexgile-Egress-Reason: ${reason}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return { server, port: (server.address() as net.AddressInfo).port, seen }
}

function gatewayConfig(port: number, mode: RunnerBrowserConfig['mode'] = 'allowlist', browsePort = 3129): RunnerBrowserConfig {
  return { mode, gateway: { url: `http://127.0.0.1:${port}/`, host: '127.0.0.1', port }, browsePort }
}

// -- Talking to the browser proxy -------------------------------------------------------------------------

function basic(user: string, password: string): string {
  return `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`
}

function credentialOf(network: RunnerBrowserNetwork): string {
  const proxy = network.network.proxy!
  return basic(proxy.username!, proxy.password!)
}

/** A plain-HTTP request through the browser proxy, as Chromium sends one. */
function get(network: RunnerBrowserNetwork, url: string, auth: string | null): Promise<{ status: number; headers: IncomingMessage['headers']; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: network.proxyPort!, method: 'GET', path: url, headers: { Host: new URL(url).host, ...(auth ? { 'Proxy-Authorization': auth } : {}) } }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk: string) => { body += chunk })
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }))
    })
    req.on('error', reject)
    req.end()
  })
}

/** A CONNECT through the browser proxy; the status line of its answer. */
function connect(network: RunnerBrowserNetwork, authority: string, auth: string | null): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(network.proxyPort!, '127.0.0.1', () => {
      socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n${auth ? `Proxy-Authorization: ${auth}\r\n` : ''}\r\n`)
    })
    let head = ''
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => {
      head += chunk
      if (head.includes('\r\n')) {
        resolve(head.split('\r\n')[0]!)
        socket.destroy()
      }
    })
    socket.on('error', reject)
    socket.on('close', () => resolve(head.split('\r\n')[0] ?? ''))
  })
}

async function until(check: () => boolean, ms = 2_000): Promise<void> {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

let lines: string[] = []
let restoreLog: () => void
beforeAll(() => { restoreLog = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) }) })
afterAll(() => { restoreLog(); clearSecretValues() })
beforeEach(() => { lines = [] })

const open: RunnerBrowserNetwork[] = []
afterEach(async () => {
  setSystemTime()
  for (const network of open.splice(0)) await network.close()
})
async function started(options: Parameters<typeof startRunnerBrowserNetwork>[0]): Promise<RunnerBrowserNetwork> {
  const network = await startRunnerBrowserNetwork(options)
  open.push(network)
  return network
}

// -- The rules --------------------------------------------------------------------------------------------

describe('what the runner refuses before any gateway', () => {
  const refused: Array<[string, string]> = [
    ['http://shop.test:8080/', 'port'],
    ['https://shop.test:8443/', 'port'],
    ['http://shop.test:22/', 'port'],
    ['http://localhost/', 'private_address'],
    ['http://app.localhost/', 'private_address'],
    ['http://0.0.0.0/', 'private_address'],
    ['http://127.0.0.1/', 'private_address'],
    ['http://127.1.2.3/', 'private_address'],
    ['http://10.1.2.3/', 'private_address'],
    ['http://192.168.0.1/', 'private_address'],
    ['http://172.16.5.4/', 'private_address'],
    ['http://169.254.169.254/latest/meta-data/', 'private_address'],
    ['http://100.100.100.200/', 'private_address'],
    ['http://168.63.129.16/machine/?comp=goalstate', 'private_address'],
    ['http://[::ffff:168.63.129.16]:32526/vmSettings', 'private_address'],
    ['http://[::1]/', 'private_address'],
    ['http://[fd00::1]/', 'private_address'],
    ['http://[fe80::1]/', 'private_address'],
    ['http://[::ffff:127.0.0.1]/', 'private_address'],
    ['http://2130706433/', 'private_address'],
    ['http://0x7f.1/', 'private_address'],
    // The issue's four: the metadata service, a private network, and the runner's own RPC and health ports
    ['http://169.254.169.254/', 'private_address'],
    ['http://10.0.0.1/', 'private_address'],
    ['http://127.0.0.1:9100/', 'private_address'],
    ['http://[::1]:9101/', 'private_address'],
    ['http://localhost:9101/', 'private_address'],
  ]
  for (const [url, reason] of refused) {
    it(`refuses ${url} (${reason})`, () => {
      const decision = runnerSideRefusal(new URL(url))
      expect(decision).toMatchObject({ allowed: false, reason })
      if (decision && !decision.allowed) expect(decision.message).not.toContain('/latest/meta-data')
    })
  }

  for (const url of ['https://example.com/', 'http://example.com/', 'https://example.com:443/', 'http://8.8.8.8/', 'https://[2606:4700:4700::1111]/', 'https://shop.test/a?b=c']) {
    it(`leaves ${url} to the gateway`, () => {
      expect(runnerSideRefusal(new URL(url))).toBeNull()
    })
  }

  it('reaches web ports only', () => {
    expect(BROWSER_PORTS).toEqual([80, 443])
  })

  // TST-4.3: the test agent opens a fixture web app the local stack's fake model front serves on 4120
  it("passes the stack's own ports of host.docker.internal in development only, as the gateway does", () => {
    for (const port of DEV_HOST_PORTS) expect(runnerSideRefusal(new URL(`http://host.docker.internal:${port}/_dev/sites/site-0123abcd/`), { development: true }), String(port)).toBeNull()
    expect(runnerSideRefusal(new URL('http://HOST.DOCKER.INTERNAL:4120/'), { development: true })).toBeNull()
    for (const url of ['http://host.docker.internal:4120/', 'http://host.docker.internal:4100/']) {
      expect(runnerSideRefusal(new URL(url))).toMatchObject({ allowed: false, reason: 'port' })
      expect(runnerSideRefusal(new URL(url), { development: false })).toMatchObject({ allowed: false, reason: 'port' })
    }
    // another port, another host, a local name or address: refused as before
    expect(runnerSideRefusal(new URL('http://host.docker.internal:5442/'), { development: true })).toMatchObject({ allowed: false, reason: 'port' })
    expect(runnerSideRefusal(new URL('http://shop.test:4120/'), { development: true })).toMatchObject({ allowed: false, reason: 'port' })
    expect(runnerSideRefusal(new URL('http://host.docker.internal.evil.test:4120/'), { development: true })).toMatchObject({ allowed: false, reason: 'port' })
    expect(runnerSideRefusal(new URL('http://127.0.0.1:4120/'), { development: true })).toMatchObject({ allowed: false, reason: 'private_address' })
    expect(runnerSideRefusal(new URL('http://localhost:4120/'), { development: true })).toMatchObject({ allowed: false, reason: 'private_address' })
  })
})

describe('the direct mode\'s allow-list', () => {
  it('is NEXGILE_EGRESS_ALLOWED_DOMAINS, else RUN-09\'s starting list', () => {
    expect(directAllowList(undefined).length).toBe(GATEWAY_START_ALLOW_LIST.length)
    expect(directAllowList(' , ').length).toBe(GATEWAY_START_ALLOW_LIST.length)
    expect(directAllowList('example.com, *.docs.test:443').map(entry => entry.name)).toEqual(['example.com', 'docs.test'])
  })

  it('leaves out an entry it cannot read', () => {
    expect(directAllowList('example.com, 1.2.3.4, https://x.test/').map(entry => entry.name)).toEqual(['example.com'])
  })
})

describe('the Chromium the host starts', () => {
  it('is the image\'s wrapper when installed, else Playwright\'s own', () => {
    expect(chromiumExecutable(path => path === CHROMIUM_WRAPPER)).toBe(CHROMIUM_WRAPPER)
    expect(chromiumExecutable(() => false)).toBeUndefined()
  })
})

// -- Platform mode without a gateway ----------------------------------------------------------------------

describe('platform mode without a gateway', () => {
  it('has no network: every address is refused with the no-gateway words, logged once', async () => {
    const metrics = new BrowserMetrics()
    const network = await started({ runnerMode: 'platform', browser: { mode: 'allowlist', gateway: null, browsePort: 3129 }, metrics })
    expect(network.proxyPort).toBeNull()
    expect(network.network.proxy).toBeUndefined()
    for (const url of ['https://example.com/', 'http://shop.test/']) {
      expect(network.network.check(new URL(url))).toEqual({ allowed: false, reason: 'no_gateway', message: NO_GATEWAY_MESSAGE })
    }
    expect(lines.filter(line => line.includes(' runner.browser_no_gateway '))).toHaveLength(1)
    expect(lines.find(line => line.includes(' runner.browser_no_gateway '))).toContain('ERROR')
  })
})

// -- Through the gateway ----------------------------------------------------------------------------------

describe('the browser proxy and the gateway', () => {
  let gateway: Awaited<ReturnType<typeof fakeGateway>>
  beforeAll(async () => { gateway = await fakeGateway() })
  afterAll(() => { gateway.server.close() })
  beforeEach(() => { gateway.seen.length = 0 })

  it('listens on 127.0.0.1 only, and Chromium is given it with its credential and no loopback bypass', async () => {
    const network = await started({ runnerMode: 'dev', browser: gatewayConfig(gateway.port), metrics: new BrowserMetrics() })
    expect(network.network.proxy).toMatchObject({ server: `http://127.0.0.1:${network.proxyPort}`, bypass: '<-loopback>', username: 'chromium' })
    expect(network.network.proxy!.password).toMatch(/^[0-9a-f]{48}$/)
    expect(network.describe).toBe('the allow-list through the gateway')
    const other = await started({ runnerMode: 'dev', browser: gatewayConfig(gateway.port), metrics: new BrowserMetrics() })
    expect(other.network.proxy!.password).not.toBe(network.network.proxy!.password)
  })

  it('answers 407 to anything without the credential, and the gateway hears nothing (an agent command that finds the port)', async () => {
    const network = await started({ runnerMode: 'dev', browser: gatewayConfig(gateway.port), metrics: new BrowserMetrics() })
    const wrong = basic('chromium', 'a'.repeat(48))
    for (const auth of [null, wrong, basic('browse', network.network.proxy!.password!)]) {
      const plain = await get(network, 'http://shop.test/', auth)
      expect(plain.status).toBe(407)
      expect(plain.headers['proxy-authenticate']).toBe('Basic realm="nexgile"')
      expect(await connect(network, 'shop.test:443', auth)).toMatch(/^HTTP\/1\.1 407/)
    }
    expect(gateway.seen).toEqual([])
    expect(lines.filter(line => line.includes(' runner.browser_proxy_refused '))).toHaveLength(6)
    expect(lines.join('\n')).not.toContain(network.network.proxy!.password!)
  })

  it('passes an allowed request on to the gateway, without the browser\'s credential', async () => {
    const network = await started({ runnerMode: 'dev', browser: gatewayConfig(gateway.port), metrics: new BrowserMetrics() })
    const page = await get(network, 'http://shop.test/products?id=7', credentialOf(network))
    expect(page.status).toBe(200)
    expect(page.body).toContain('Fixture shop')
    expect(gateway.seen).toEqual([{ method: 'GET', target: 'http://shop.test/products?id=7', auth: null }])
  })

  it("in development, passes the stack's host.docker.internal:4120 on to the gateway (TST-4.3's fixture site); elsewhere refuses it first", async () => {
    const dev = await started({ runnerMode: 'dev', environment: 'development', browser: gatewayConfig(gateway.port), metrics: new BrowserMetrics() })
    expect(dev.network.check(new URL('http://host.docker.internal:4120/_dev/sites/site-0123abcd/'))).toEqual({ allowed: true })
    const page = await get(dev, 'http://host.docker.internal:4120/_dev/sites/site-0123abcd/', credentialOf(dev))
    expect(page.status).toBe(200)
    expect(gateway.seen).toEqual([{ method: 'GET', target: 'http://host.docker.internal:4120/_dev/sites/site-0123abcd/', auth: null }])
    expect(dev.network.check(new URL('http://host.docker.internal:5442/'))).toMatchObject({ allowed: false, reason: 'port' })
    gateway.seen.length = 0
    for (const environment of ['test', 'staging', 'production'] as const) {
      const other = await started({ runnerMode: 'dev', environment, browser: gatewayConfig(gateway.port), metrics: new BrowserMetrics() })
      expect(other.network.check(new URL('http://host.docker.internal:4120/'))).toMatchObject({ allowed: false, reason: 'port' })
      expect((await get(other, 'http://host.docker.internal:4120/', credentialOf(other))).status).not.toBe(200)
    }
    expect(gateway.seen).toEqual([])
  })

  it('a chat that tries a change out gets no connection outside but to what the project allows it, and other chats go on (CWK-4)', async () => {
    const network = await started({ runnerMode: 'dev', browser: gatewayConfig(gateway.port), metrics: new BrowserMetrics(), ports: { connect: async () => null, answers: async () => false, listening: async () => false } })
    const as = (sessionId: string) => {
      const user = network.network.contextProxy!(sessionId)!
      return basic(user.username!, user.password!)
    }
    const refused: string[] = []
    setTryOutBrowsing('trying', { appOwner: 'app', folder: '/work/shop', address: 'http://localhost:4001', sites: ['shop.test'], production: ['live.test'], made: new Map(), refused: host => { refused.push(host) } })
    try {
      expect((await get(network, 'http://shop.test/fonts.css', as('trying'))).status).toBe(200)
      expect((await get(network, 'http://other.test/', as('trying'))).status).toBe(403)
      expect((await get(network, 'http://live.test/', as('trying'))).status).toBe(403)
      expect(await connect(network, 'other.test:443', as('trying'))).toMatch(/^HTTP\/1\.1 403/)
      expect((await get(network, 'http://other.test/', as('another'))).status).toBe(200)
      expect(refused).toEqual(['other.test', 'live.test', 'other.test'])
      expect(gateway.seen.map(seen => seen.target)).toEqual(['http://shop.test/fonts.css', 'http://other.test/'])
    } finally {
      setTryOutBrowsing('trying', undefined)
    }
    expect((await get(network, 'http://other.test/', as('trying'))).status).toBe(200)
  })

  it('refuses at the proxy what the runner refuses, before the gateway', async () => {
    const network = await started({ runnerMode: 'dev', browser: gatewayConfig(gateway.port), metrics: new BrowserMetrics() })
    const auth = credentialOf(network)
    expect((await get(network, 'http://shop.test:8080/', auth)).status).toBe(403)
    expect(await connect(network, '169.254.169.254:80', auth)).toMatch(/^HTTP\/1\.1 403/)
    expect(await connect(network, 'localhost:443', auth)).toMatch(/^HTTP\/1\.1 403/)
    expect(await connect(network, '10.0.0.8:443', auth)).toMatch(/^HTTP\/1\.1 403/)
    expect(await connect(network, 'shop.test:22', auth)).toMatch(/^HTTP\/1\.1 403/)
    expect(gateway.seen).toEqual([])
  })

  it('keeps a gateway refusal of a CONNECT for the navigation\'s words, counts it and logs the host only', async () => {
    const metrics = new BrowserMetrics()
    const network = await started({ runnerMode: 'dev', browser: gatewayConfig(gateway.port), metrics })
    expect(await connect(network, 'blocked.test:443', credentialOf(network))).toMatch(/^HTTP\/1\.1 (403|502)/)
    await until(() => network.network.upstreamRefusal!('blocked.test') !== null)
    const kept = network.network.upstreamRefusal!('BLOCKED.test')!
    expect(kept).toMatchObject({ allowed: false, reason: 'not_allowed' })
    if (!kept.allowed) expect(kept.message).toBe('blocked.test is not on this workspace\'s allow-list, so the network gateway refused it (403 not_allowed). Ask an organisation admin to allow it in Settings > Network access, or open a site that is on the list.')
    expect(network.network.upstreamRefusal!('shop.test')).toBeNull()
    expect(metrics.snapshot().refused).toEqual({ not_allowed: 1 })
    const line = lines.find(l => l.includes(' runner.browser_refused '))!
    expect(line).toContain('"host":"blocked.test"')
    expect(line).toContain('"reason":"not_allowed"')
    expect(line).toContain('"by":"gateway"')
  })

  it('keeps a refusal of a plain HTTP request too, and never logs its path or query', async () => {
    const metrics = new BrowserMetrics()
    const network = await started({ runnerMode: 'dev', browser: gatewayConfig(gateway.port), metrics })
    const answer = await get(network, 'http://inside.test/secret-path?token=abc', credentialOf(network))
    expect(answer.status).toBe(403)
    expect(answer.headers['x-nexgile-sandbox']).toBe('blocked')
    const kept = network.network.upstreamRefusal!('inside.test')!
    expect(kept).toMatchObject({ allowed: false, reason: 'private_address' })
    if (!kept.allowed) expect(kept.message).toContain('inside.test resolves to a private or internal address')
    for (const host of ['busy.test', 'nowhere.test']) await get(network, `http://${host}/`, credentialOf(network))
    expect(network.network.upstreamRefusal!('busy.test')).toMatchObject({ reason: 'limit' })
    expect(network.network.upstreamRefusal!('nowhere.test')).toMatchObject({ reason: 'unresolved' })
    expect(metrics.snapshot().refused).toEqual({ private_address: 1, limit: 1, unresolved: 1 })
    const all = lines.join('\n')
    expect(all).not.toContain('secret-path')
    expect(all).not.toContain('token=abc')
  })

  it('forgets a refusal after a minute', async () => {
    const network = await started({ runnerMode: 'dev', browser: gatewayConfig(gateway.port), metrics: new BrowserMetrics() })
    const at = Date.now()
    setSystemTime(new Date(at))
    await get(network, 'http://blocked.test/', credentialOf(network))
    expect(network.network.upstreamRefusal!('blocked.test')).not.toBeNull()
    setSystemTime(new Date(at + REFUSAL_KEPT_MS - 1))
    expect(network.network.upstreamRefusal!('blocked.test')).not.toBeNull()
    setSystemTime(new Date(at + REFUSAL_KEPT_MS))
    expect(network.network.upstreamRefusal!('blocked.test')).toBeNull()
  })

  it('says the gateway did not answer when it cannot be reached', async () => {
    const closed = net.createServer()
    await new Promise<void>(resolve => closed.listen(0, '127.0.0.1', resolve))
    const port = (closed.address() as net.AddressInfo).port
    await new Promise<void>(resolve => closed.close(() => resolve()))
    const metrics = new BrowserMetrics()
    const network = await started({ runnerMode: 'dev', browser: gatewayConfig(port), metrics })
    await connect(network, 'shop.test:443', credentialOf(network))
    await until(() => network.network.upstreamRefusal!('shop.test') !== null)
    const kept = network.network.upstreamRefusal!('shop.test')!
    expect(kept).toMatchObject({ allowed: false, reason: 'gateway' })
    if (!kept.allowed) expect(kept.message).toBe('The browser could not reach shop.test: the network gateway did not answer. Try again in a moment.')
    expect(metrics.snapshot().refused).toEqual({ gateway: 1 })
  })

  it('public mode goes through the browse listener with its secret, which no log line shows', async () => {
    const secret = 'b7Q2xK9mVn4Lp8Rt3Ws6Yz1Ac5De0FgHj' // gitleaks:allow: a test value, not a secret (OPS-05)
    const network = await started({ runnerMode: 'dev', browser: { mode: 'public', gateway: { url: 'http://127.0.0.1:1/', host: '127.0.0.1', port: 1 }, browsePort: gateway.port }, browseSecret: secret, metrics: new BrowserMetrics() })
    expect(network.describe).toBe('public hosts through the gateway\'s browse listener')
    expect((await get(network, 'http://shop.test/', credentialOf(network))).status).toBe(200)
    expect(gateway.seen).toEqual([{ method: 'GET', target: 'http://shop.test/', auth: basic('browse', secret) }])
    await connect(network, 'blocked.test:443', credentialOf(network))
    expect(gateway.seen.at(-1)).toEqual({ method: 'CONNECT', target: 'blocked.test:443', auth: basic('browse', secret) })
    await until(() => lines.some(l => l.includes(' runner.browser_refused ')))
    expect(lines.find(l => l.includes(' runner.browser_refused '))).toContain('"by":"gateway_browse"')
    // A line that would hold the secret has it redacted
    logEvent('runner.browser', { note: `x${secret}y` })
    expect(lines.join('\n')).not.toContain(secret)
  })
})

// -- Direct (development without a gateway) ---------------------------------------------------------------

describe('the direct mode (development, no gateway)', () => {
  it('lets out only the allow-list, resolving each name once and refusing a private answer', async () => {
    const lookups: string[] = []
    const metrics = new BrowserMetrics()
    const network = await started({
      runnerMode: 'dev',
      browser: { mode: 'allowlist', gateway: null, browsePort: 3129 },
      allowedDomains: 'listed.test,*.docs.test',
      metrics,
      lookup: async (host) => { lookups.push(host); return [{ address: host === 'listed.test' ? '10.0.0.5' : '169.254.169.254', family: 4 }] },
    })
    expect(network.describe).toBe('the allow-list, direct (development, no gateway)')
    expect(network.network.check(new URL('https://unlisted.test/'))).toMatchObject({ allowed: false, reason: 'not_allowed' })
    expect(network.network.check(new URL('https://listed.test/'))).toEqual({ allowed: true })
    expect(network.network.check(new URL('https://a.docs.test/'))).toEqual({ allowed: true })
    const auth = credentialOf(network)
    expect(await connect(network, 'unlisted.test:443', auth)).toMatch(/^HTTP\/1\.1 403/)
    expect(lookups).toEqual([])
    expect(await connect(network, 'listed.test:443', auth)).toMatch(/^HTTP\/1\.1 403/)
    expect(await connect(network, 'a.docs.test:443', auth)).toMatch(/^HTTP\/1\.1 403/)
    expect(lookups).toEqual(['listed.test', 'a.docs.test'])
    await until(() => network.network.upstreamRefusal!('a.docs.test') !== null)
    const kept = network.network.upstreamRefusal!('listed.test')!
    expect(kept).toMatchObject({ allowed: false, reason: 'private_address' })
    if (!kept.allowed) expect(kept.message).toBe('listed.test resolves to a private or internal address, which the cloud browser may not reach (the browser\'s network rules refused it: 403 private_address).')
    expect(network.network.upstreamRefusal!('a.docs.test')).toMatchObject({ reason: 'private_address' })
    expect(metrics.snapshot().refused).toEqual({ private_address: 2 })
    expect(lines.find(l => l.includes(' runner.browser_refused '))).toContain('"by":"browser_proxy"')
  })

  it('what the rules of the chat keep it from is refused before the name is looked up, and told on; what the list refuses is not (CTL-6, LST-3)', async () => {
    const lookups: string[] = []
    const told: RefusedWork[] = []
    const network = await started({
      runnerMode: 'dev',
      browser: { mode: 'allowlist', gateway: null, browsePort: 3129 },
      allowedDomains: 'listed.test,npm.test',
      metrics: new BrowserMetrics(),
      lookup: async (host) => { lookups.push(host); return [{ address: '10.0.0.5', family: 4 }] },
    })
    setRulesOfSessions(() => ({ rules: { network: ['npm.test', 'unlisted.test'] }, saidBy: { network: ['Careful'] } }))
    onRefusedWork(one => { told.push(one) })
    try {
      for (const host of ['listed.test', 'npm.test', 'unlisted.test']) expect(await connect(network, `${host}:443`, credentialOf(network))).toMatch(/^HTTP\/1\.1 403/)
      expect(lookups).toEqual(['npm.test'])
      expect(told).toEqual([{ by: 'rules', what: 'network', host: 'listed.test' }])
      // and the page says which rules
      const said = (host: string) => { const kept = network.network.upstreamRefusal!(host); return kept && !kept.allowed ? kept.message : null }
      expect(said('listed.test')).toContain('The rules that hold here do not let it reach listed.test (set of rules: Careful).')
      expect(said('npm.test')).not.toContain('rules that hold here')
    } finally {
      setRulesOfSessions(null)
      onRefusedWork(null)
    }
  })

  it('takes any public host in public mode', async () => {
    const network = await started({
      runnerMode: 'dev',
      browser: { mode: 'public', gateway: null, browsePort: 3129 },
      metrics: new BrowserMetrics(),
      lookup: async () => [{ address: '10.9.9.9', family: 4 }],
    })
    expect(network.describe).toBe('public hosts, direct (development, no gateway)')
    expect(network.network.check(new URL('https://anything.example/'))).toEqual({ allowed: true })
    expect(network.network.check(new URL('https://anything.example:8443/'))).toMatchObject({ allowed: false, reason: 'port' })
  })
})

// -- RUN-08's kill switch ----------------------------------------------------------------------------------

describe('RUN-08\'s kill switch: `cloud.browser_tool` in the heartbeat\'s disabledFeatures', () => {
  const NO_CHROMIUM = 'no Chromium in this test'
  let configDir: string
  let host: RunnerBrowserHost | null = null
  let launches = 0

  /** The host as index.ts makes it (no switch of its own), with a launcher that counts and starts nothing. */
  async function runnerHost(isSwitchedOff?: () => boolean): Promise<RunnerBrowserHost> {
    configDir = mkdtempSync(join(tmpdir(), 'runner-switch-'))
    host = await createHeadlessBrowserHost({
      configDir,
      runnerMode: 'dev',
      browser: { mode: 'allowlist', gateway: null, browsePort: 3129 },
      allowedDomains: 'listed.test',
      memberOf: () => 'member-1',
      projectFolderOf: () => null,
      log: { info: () => {}, warn: () => {}, error: () => {} },
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      launch: async () => { launches++; throw new Error(NO_CHROMIUM) },
      ...(isSwitchedOff ? { isSwitchedOff } : {}),
    })
    return host
  }

  beforeEach(() => { launches = 0 })
  afterEach(async () => {
    setDisabledFeatures([])
    await host?.shutdown()
    host = null
    rmSync(configDir, { recursive: true, force: true })
  })

  it('refuses the next call in the switched-off words and starts no Chromium; once the key goes, Chromium starts again', async () => {
    const { manager } = await runnerHost()
    const id = await manager.createForSessionAsync('chat-1')
    setDisabledFeatures([BROWSER_TOOL_FEATURE])
    await expect(manager.navigate(id, 'https://listed.test/')).rejects.toThrow(BROWSER_SWITCHED_OFF)
    await expect(manager.getAccessibilitySnapshot(id)).rejects.toThrow(BROWSER_SWITCHED_OFF)
    expect(launches).toBe(0)
    // Another key leaves the browser on
    setDisabledFeatures(['cloud.terminal'])
    await expect(manager.navigate(id, 'https://listed.test/')).rejects.toThrow(NO_CHROMIUM)
    expect(launches).toBe(1)
  })

  it('a host given its own switch does not read the heartbeat\'s list', async () => {
    let off = false
    const { manager } = await runnerHost(() => off)
    const id = await manager.createForSessionAsync('chat-1')
    setDisabledFeatures([BROWSER_TOOL_FEATURE])
    await expect(manager.navigate(id, 'https://listed.test/')).rejects.toThrow(NO_CHROMIUM)
    off = true
    await expect(manager.navigate(id, 'https://listed.test/')).rejects.toThrow(BROWSER_SWITCHED_OFF)
    expect(launches).toBe(1)
  })
})
