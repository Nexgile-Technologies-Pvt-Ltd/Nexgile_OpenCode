/**
 * MCH-9 (#2334): the egress gateway on a machine that a customer connected: the list of its administrator only takes away, a listed name leads into the
 * company's network only where the administrator opened it, the company's proxy is used where it is needed, and the runner reaches the platform through a Unix socket.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startEgressProxy, type EgressProxy } from '@nexgile/shared/sandbox/egress-proxy'
import { gatewayAddressRefusal, gatewayAnswer, parseNetwork, readEgressRules, type EgressRules } from '../egress-allow-list.ts'
import { readGatewayConfig, startEgressGateway, type EgressGateway, type GatewayDeps } from '../egress-gateway.ts'
import { setLogWriters } from '../log.ts'

const rulesOf = (env: Record<string, string>, own: string[] = []): EgressRules => {
  const { rules, problems } = readEgressRules({ NEXGILE_ENV: 'production', ...env })
  if (!rules) throw new Error(problems.join('\n'))
  if (rules.machine) rules.machine.own = own.map(text => parseNetwork(text)!)
  return rules
}

describe('the list of a machine', () => {
  it('only takes away: a host has to stand on the organisation\'s list and on this one', () => {
    const rules = rulesOf({ NEXGILE_EGRESS_ALLOWED_DOMAINS: 'git.firm.test,*.build.test', NEXGILE_EGRESS_MACHINE_ONLY: 'git.firm.test, *.a.build.test, elsewhere.test, api.anthropic.com' })
    expect(gatewayAnswer(rules, 'git.firm.test', 443)).toBe('allowed')
    expect(gatewayAnswer(rules, 'one.a.build.test', 443)).toBe('allowed')
    expect(gatewayAnswer(rules, 'one.b.build.test', 443)).toBe('machine_list')
    expect(gatewayAnswer(rules, 'api.anthropic.com', 443)).toBe('allowed')
    // what every workspace reaches without it
    expect(gatewayAnswer(rules, 'github.com', 443)).toBe('machine_list')
    // on this one only: it opens nothing
    expect(gatewayAnswer(rules, 'elsewhere.test', 443)).toBe('not_allowed')
    expect(gatewayAnswer(rules, 'git.firm.test', 22)).toBe('port')
  })

  it('that is empty lets nothing out, and none at all narrows nothing', () => {
    expect(gatewayAnswer(rulesOf({ NEXGILE_EGRESS_MACHINE_ONLY: '' }), 'github.com', 443)).toBe('machine_list')
    expect(gatewayAnswer(rulesOf({ NEXGILE_EGRESS_MACHINE_NETWORKS: '' }), 'github.com', 443)).toBe('allowed')
    expect(rulesOf({}).machine).toBeNull()
  })

  it('with an address or a word that is no host stops the gateway', () => {
    expect(readGatewayConfig({ NEXGILE_ENV: 'production', NEXGILE_EGRESS_MACHINE_ONLY: 'ok.test,10.0.0.1' }).problems).toEqual(['NEXGILE_EGRESS_MACHINE_ONLY: allow-list entry "10.0.0.1" is an IP address; name a host'])
  })
})

describe('the networks of the company', () => {
  const refusal = (rules: EgressRules, address: string) => gatewayAddressRefusal(rules, address, 'git.firm.test', 443)

  it('are closed until the administrator opens a part of them, and then only that part', () => {
    expect(refusal(rulesOf({}), '10.20.3.4')).toBe('private_address')
    const rules = rulesOf({ NEXGILE_EGRESS_MACHINE_NETWORKS: '10.20.0.0/16, 192.168.7.0/25, fd12:3456::/32' })
    for (const open of ['10.20.3.4', '10.20.255.255', '192.168.7.127', 'fd12:3456::9', '::ffff:10.20.3.4']) expect(refusal(rules, open), open).toBeNull()
    for (const closed of ['10.21.0.1', '10.19.255.255', '192.168.7.128', '172.16.0.1', 'fd12:3457::9', '::ffff:10.21.0.1']) expect(refusal(rules, closed), closed).toBe('private_address')
    expect(refusal(rules, '93.184.216.34')).toBeNull()
  })

  it('never hold a metadata service, this machine, its neighbours on the cable, or the containers beside the gateway', () => {
    const rules = rulesOf({ NEXGILE_EGRESS_MACHINE_NETWORKS: '10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10,fc00::/7' }, ['172.18.0.5/16', '127.0.0.1/8'])
    for (const address of ['169.254.169.254', '100.100.100.200', '168.63.129.16', 'fd00:ec2::254', 'fd20:ce::254']) expect(refusal(rules, address), address).toBe('metadata')
    for (const address of ['127.0.0.1', '::1', '0.0.0.0', '169.254.9.9', 'fe80::1', '224.0.0.1', '255.255.255.255', '172.18.0.1', '172.18.9.9', '64:ff9b::a14:304']) expect(refusal(rules, address), address).toBe('private_address')
    expect(refusal(rules, '172.19.0.1')).toBeNull()
  })

  for (const [text, says] of [['0.0.0.0/0', 'not inside a private range'], ['169.254.0.0/16', 'not inside a private range'], ['127.0.0.0/8', 'not inside a private range'], ['10.0.0.0/7', 'not inside a private range'], ['10.0.0.0/33', 'is not a network'], ['10.0.0.1', 'is not a network'], ['git.firm.test/8', 'is not a network'], ['::/0', 'not inside a private range']] as const) {
    it(`cannot be ${text}`, () => {
      expect(readGatewayConfig({ NEXGILE_ENV: 'production', NEXGILE_EGRESS_MACHINE_NETWORKS: text }).problems[0]).toContain(says)
    })
  }
})

interface Target { server: Server; port: number; hits: string[] }
const listening = async (server: Server | net.Server, at: { port: number } | { path: string }): Promise<number> => {
  await new Promise<void>(resolve => server.listen({ ...at, ...('port' in at ? { host: '127.0.0.1' } : {}) }, resolve))
  const address = server.address()
  return typeof address === 'object' && address ? address.port : 0
}

async function web(at: { port: number } | { path: string } = { port: 0 }): Promise<Target> {
  const hits: string[] = []
  const server = createServer((req, res) => {
    hits.push(`${req.method} ${req.headers.host} ${req.url}`)
    res.end(`target ${req.url}`)
  })
  return { server, port: await listening(server, at), hits }
}

/** The proxy of a company, which wants a name and a password. */
async function companyProxy(to: () => number): Promise<Target & { refuse: Set<string> }> {
  const hits: string[] = []
  const refuse = new Set<string>()
  const isKnown = (req: IncomingMessage) => req.headers['proxy-authorization'] === `Basic ${btoa('machine:p@ss word')}`
  const server = createServer((req, res) => {
    hits.push(`${req.method} ${req.url} ${isKnown(req) ? 'known' : 'unknown'}`)
    res.writeHead(isKnown(req) ? 200 : 407).end('from the company')
  })
  server.on('connect', (req, client: net.Socket) => {
    hits.push(`CONNECT ${req.url} ${isKnown(req) ? 'known' : 'unknown'}`)
    if (!isKnown(req) || refuse.has(req.url!)) return void client.end(`HTTP/1.1 ${isKnown(req) ? 403 : 407} No\r\n\r\n`)
    const out = net.connect(to(), '127.0.0.1', () => client.write('HTTP/1.1 200 OK\r\n\r\n'))
    out.on('error', () => client.destroy())
    client.on('error', () => out.destroy())
    client.pipe(out).pipe(client)
  })
  return { server, port: await listening(server, { port: 0 }), hits, refuse }
}

function ask(port: number, request: string): Promise<string> {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1')
    let text = ''
    const done = () => { clearTimeout(late); socket.destroy(); resolve(text) }
    const late = setTimeout(done, 3000)
    socket.on('data', d => { text += d })
    socket.on('end', done)
    socket.on('error', done)
    socket.write(request)
  })
}
const tunnelled = (authority: string) => `CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\nGET /through HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`
const plain = (url: string) => `GET ${url} HTTP/1.1\r\nHost: other.test\r\nConnection: close\r\n\r\n`

describe('the gateway on a machine', () => {
  let target: Target
  let company: Awaited<ReturnType<typeof companyProxy>>
  let gateway: EgressGateway | null = null
  let proxy: EgressProxy | null = null
  let restoreLog: () => void
  const lines: string[] = []
  const answers: Record<string, string[]> = {}
  const lookup: GatewayDeps['lookup'] = async host => (answers[host] ?? []).map(address => ({ address, family: net.isIP(address) }))

  beforeAll(async () => {
    target = await web()
    company = await companyProxy(() => target.port)
    restoreLog = setLogWriters({ info: line => lines.push(line), warn: line => lines.push(line), error: line => lines.push(line) })
  })
  afterAll(() => {
    restoreLog()
    target.server.close()
    company.server.close()
  })
  afterEach(async () => {
    await gateway?.close()
    await proxy?.close()
    gateway = proxy = null
    lines.length = company.hits.length = target.hits.length = 0
    company.refuse.clear()
    for (const name of Object.keys(answers)) delete answers[name]
  })

  const start = async (env: Record<string, string>): Promise<EgressGateway> => {
    const { config, problems } = readGatewayConfig({ NEXGILE_ENV: 'production', NEXGILE_EGRESS_HOST: '127.0.0.1', NEXGILE_EGRESS_PORT: '0', NEXGILE_EGRESS_WORKSPACE_ID: 'ws', ...env })
    if (!config) throw new Error(problems.join('\n'))
    return (gateway = await startEgressGateway(config, { lookup }))
  }
  const upstream = () => `http://machine:p%40ss%20word@127.0.0.1:${company.port}`

  it('says that it was the machine\'s list, to the command and in the log', async () => {
    const { port } = await start({ NEXGILE_EGRESS_ALLOWED_DOMAINS: 'git.firm.test', NEXGILE_EGRESS_MACHINE_ONLY: 'other.firm.test' })
    const text = await ask(port, tunnelled('git.firm.test:443'))
    expect(text).toStartWith('HTTP/1.1 403')
    expect(text).toContain('X-Nexgile-Egress-Reason: machine_list')
    expect(text).toContain('its administrator does not allow git.firm.test')
    expect(lines.join('\n')).toContain('"reason":"machine_list"')
  })

  it('goes through the company\'s proxy with its password, also for a name that only the proxy knows', async () => {
    const { port } = await start({ NEXGILE_EGRESS_ALLOWED_DOMAINS: 'outside.test,known.test', NEXGILE_EGRESS_UPSTREAM: upstream() })
    answers['known.test'] = ['93.184.216.34']
    for (const host of ['outside.test', 'known.test']) expect(await ask(port, tunnelled(`${host}:443`))).toContain('target /through')
    expect(await ask(port, plain('http://outside.test/page?q=1'))).toContain('from the company')
    expect(company.hits).toEqual(['CONNECT outside.test:443 known', 'CONNECT known.test:443 known', 'GET http://outside.test/page?q=1 known'])
    expect(lines.join('\n')).not.toContain('p%40ss')
  })

  it('refuses before the proxy hears of it: what is not listed, and a name that leads into the company\'s network', async () => {
    const { port } = await start({ NEXGILE_EGRESS_ALLOWED_DOMAINS: 'outside.test', NEXGILE_EGRESS_UPSTREAM: upstream() })
    answers['outside.test'] = ['10.1.2.3']
    expect(await ask(port, tunnelled('evil.test:443'))).toContain('Reason: not_allowed')
    expect(await ask(port, tunnelled('outside.test:443'))).toContain('Reason: private_address')
    answers['outside.test'] = ['93.184.216.34', '169.254.169.254']
    expect(await ask(port, plain('http://outside.test/'))).toContain('Reason: metadata')
    expect(company.hits).toEqual([])
  })

  it('passes on that the company\'s proxy refused, and that it is not there', async () => {
    const { port } = await start({ NEXGILE_EGRESS_ALLOWED_DOMAINS: 'outside.test', NEXGILE_EGRESS_UPSTREAM: upstream() })
    company.refuse.add('outside.test:443')
    expect(await ask(port, tunnelled('outside.test:443'))).toStartWith('HTTP/1.1 403')
    expect(lines.filter(l => l.includes('egress.company_proxy_refused')).join()).toContain('"status":403')
    await gateway!.close()
    const free = await web()
    free.server.close()
    const away = await start({ NEXGILE_EGRESS_ALLOWED_DOMAINS: 'outside.test', NEXGILE_EGRESS_UPSTREAM: `http://127.0.0.1:${free.port}` })
    expect(await ask(away.port, tunnelled('outside.test:443'))).toStartWith('HTTP/1.1 502')
  })

  it('goes straight to what the company names, and to an address of its own network', async () => {
    const checked = { url: upstream(), noProxy: '.near.test', isNear: (address: string) => address === '127.0.0.1' }
    proxy = await startEgressProxy({ port: 0 }, { isAllowed: () => true, checkAddress: () => null, checkedUpstream: checked, lookup: lookup! })
    answers['git.firm.test'] = ['127.0.0.1']
    answers['a.near.test'] = ['127.0.0.1']
    for (const host of ['git.firm.test', 'a.near.test']) {
      expect(await ask(proxy.port!, tunnelled(`${host}:${target.port}`))).toContain('target /through')
      expect(await ask(proxy.port!, plain(`http://${host}:${target.port}/x`))).toContain('target /x')
    }
    expect(company.hits).toEqual([])
    // the checked name is what the server hears, not the one that the command wrote
    expect(target.hits).toContain(`GET git.firm.test:${target.port} /x`)
    // named as near, and nobody here knows it: not a question for the proxy
    expect(await ask(proxy.port!, tunnelled('b.near.test:443'))).toStartWith('HTTP/1.1 502')
    expect(company.hits).toEqual([])
  })

  it('without a container, leads the platform\'s name to its door on this machine: past every list, limit and proxy, and without a line in the log', async () => {
    const seen: string[] = []
    const door = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      async fetch(request) {
        seen.push(`${request.method} ${new URL(request.url).pathname} ${request.headers.get('host')} ${await request.text()}`)
        return new Response('the platform')
      },
    })
    try {
      const { port } = await start({ NEXGILE_EGRESS_PLATFORM: `platform.machine.internal:4101=${door.port}`, NEXGILE_EGRESS_MACHINE_ONLY: '', NEXGILE_EGRESS_UPSTREAM: upstream(), NEXGILE_EGRESS_MAX_NEW_PER_SECOND: '1' })
      const through = (url: string, init: RequestInit = {}) => fetch(url, { ...init, proxy: `http://127.0.0.1:${port}` } as RequestInit)
      for (const body of ['a', 'b', 'c']) expect(await (await through('http://platform.machine.internal:4101/internal/v1/x', { method: 'POST', body })).text()).toBe('the platform')
      expect(seen).toEqual(['a', 'b', 'c'].map(body => `POST /internal/v1/x platform.machine.internal:4101 ${body}`))
      expect(await ask(port, tunnelled('platform.machine.internal:4101'))).toContain('the platform')
      expect([company.hits, lines]).toEqual([[], []])
      // another port of that name, the name below it, and the door's own address are as any other
      for (const other of ['platform.machine.internal', 'a.platform.machine.internal:4101', `127.0.0.1:${door.port}`]) expect(await ask(port, plain(`http://${other}/`))).toStartWith('HTTP/1.1 403')
      await door.stop(true)
      expect((await through('http://platform.machine.internal:4101/internal/v1/x')).status).toBe(502)
    } finally {
      await door.stop(true)
    }
  })

  it('takes a door only as the name of a closed network and a port of this machine', () => {
    for (const wrong of ['platform.machine.internal=1', 'api.github.com:443=4101', 'platform.machine.internal:4101=10.0.0.1:4101', 'platform.machine.internal:0=4101', 'platform.machine.internal:4101=70000']) {
      expect(readGatewayConfig({ NEXGILE_ENV: 'production', NEXGILE_EGRESS_PLATFORM: wrong }).problems).toEqual(['NEXGILE_EGRESS_PLATFORM must be <host>.internal:<port>=<port of this computer>'])
    }
  })

  it('takes a proxy only as http://, and never prints it', () => {
    for (const url of ['https://u:secret@proxy.test:3128', 'socks5://u:secret@proxy.test', 'u:secret@proxy.test']) {
      const { problems } = readGatewayConfig({ NEXGILE_ENV: 'production', NEXGILE_EGRESS_UPSTREAM: url })
      expect(problems).toEqual(['NEXGILE_EGRESS_UPSTREAM must be a proxy as http://host:port'])
    }
  })

  // The gateway runs in containers alone, and those are Linux
  it.skipIf(process.platform === 'win32')('leads a port to a Unix socket, and to one that is made anew', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'egress-'))
    const path = join(folder, 'platform.sock')
    try {
      const free = await web()
      free.server.close()
      let door = await web({ path })
      const { relayPorts } = await start({ NEXGILE_EGRESS_RELAYS: `${free.port}=unix:${path}` })
      expect(relayPorts).toEqual([free.port])
      expect(await (await fetch(`http://127.0.0.1:${free.port}/a`, { keepalive: false })).text()).toBe('target /a')
      door.server.closeAllConnections()
      await new Promise(resolve => door.server.close(resolve))
      expect(await fetch(`http://127.0.0.1:${free.port}/b`, { keepalive: false }).then(() => 'answered', () => 'nobody')).toBe('nobody')
      door = await web({ path })
      expect(await (await fetch(`http://127.0.0.1:${free.port}/c`, { keepalive: false })).text()).toBe('target /c')
      door.server.close()
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
    for (const bad of ['4101=unix:relative.sock', '4101=unix:', '0=unix:/run/x', '4101=unix:/run/a b']) expect(readGatewayConfig({ NEXGILE_ENV: 'production', NEXGILE_EGRESS_RELAYS: bad }).problems, bad).toHaveLength(1)
  })
})
