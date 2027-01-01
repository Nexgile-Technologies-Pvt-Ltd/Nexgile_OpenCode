/**
 * RUN-09 step 3 and 4: the egress gateway's rules (egress-allow-list.ts) and the gateway itself
 * (egress-gateway.ts) on real sockets, with the name resolution faked so no test reaches the internet.
 *
 * Covers: entry syntax and exit 78 (gateway and runner), the development exception both ways, the
 * staging exception, private, link-local, metadata and IPv6 forms after resolution, no DNS query for a
 * refused name, no second resolution (rebinding), one decision line per connection without paths or
 * bodies, 403 within 1 s, the limits (open, per second, idle) and the byte counts.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { createServer, type Server } from 'node:http'
import net from 'node:net'
import { join } from 'node:path'
import { DEFAULT_ALLOWED_DOMAINS } from '@nexgile/shared/sandbox'
import {
  addressRefusal, allowListAnswer, DEV_HOST_ONLY_IN_DEVELOPMENT, DEV_HOST_PORTS, GATEWAY_START_ALLOW_LIST, gatewayAddressRefusal,
  parseAllowEntry, PRIVATE_ALLOW_ONLY_STAGING, readEgressRules, type EgressRules,
} from '../egress-allow-list.ts'
import { BROWSE_PORT, readGatewayConfig, startEgressGateway, type EgressGateway, type GatewayConfig } from '../egress-gateway.ts'
import { setLogWriters } from '../log.ts'
import { parseRunnerLine, RUNNER_DIR, runnerDirs, runnerMustExit } from './helpers/runner-process.ts'

const rulesFor = (env: Record<string, string | undefined>): EgressRules => {
  const { rules, problems } = readEgressRules(env)
  if (!rules) throw new Error(problems.join('\n'))
  return rules
}

describe('allow-list entries', () => {
  it('starts from the sandbox defaults plus the GitHub and Anthropic APIs', () => {
    for (const host of DEFAULT_ALLOWED_DOMAINS) expect(GATEWAY_START_ALLOW_LIST).toContain(host)
    expect(GATEWAY_START_ALLOW_LIST).toEqual(expect.arrayContaining(['api.github.com', 'api.anthropic.com']))
    expect(GATEWAY_START_ALLOW_LIST).toHaveLength(DEFAULT_ALLOWED_DOMAINS.length + 2)
  })

  const refused: Array<[string, RegExp]> = [
    ['1.2.3.4', /IP address/],
    ['1.2.3.4:443', /IP address/],
    ['[::1]:443', /IP address/],
    ['::1', /IP address/],
    ['2130706433', /IP address/],
    ['0177.0.0.1', /IP address/],
    ['0x7f.1', /IP address/],
    ['github.com/git', /scheme or a path/],
    ['https://github.com', /scheme or a path/],
    ['user@github.com', /scheme or a path/],
    ['*.com', /top-level domain/],
    ['*', /not a host/],
    ['foo.*.com', /not a host/],
    ['a b.com', /not a host/],
    ['-x.com', /not a host/],
    [`${'a'.repeat(64)}.com`, /not a host/],
    [`${'abcdefghi.'.repeat(26)}com`, /not a host/],
    ['x.com:0', /outside 1 to 65535/],
    ['x.com:65536', /outside 1 to 65535/],
    ['x.com:', /outside 1 to 65535/],
    ['x.com:80:81', /not a host/],
  ]
  for (const [entry, problem] of refused) {
    it(`refuses ${JSON.stringify(entry)}, naming it`, () => {
      const parsed = parseAllowEntry(entry)
      expect('problem' in parsed).toBe(true)
      expect((parsed as { problem: string }).problem).toMatch(problem)
      expect((parsed as { problem: string }).problem).toContain(JSON.stringify(entry))
    })
  }

  it('reads names as the gateway compares them: case, trailing dot, IDN', () => {
    expect(parseAllowEntry(' GitHub.COM. ')).toMatchObject({ name: 'github.com', wildcard: false, port: null })
    expect(parseAllowEntry('bücher.de')).toMatchObject({ name: 'xn--bcher-kva.de' })
    expect(parseAllowEntry('*.Example.org:8443')).toMatchObject({ name: 'example.org', wildcard: true, port: 8443 })
  })

  it('allows a host on 80 and 443, *.domain on any subdomain but not the domain, host:port on that port only', () => {
    const allow = rulesFor({ NEXGILE_ENV: 'production', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'example.org, *.corp.example, git.example:22, ,git.example:22' }).allow
    expect(allowListAnswer(allow, 'example.org', 443)).toBe('allowed')
    expect(allowListAnswer(allow, 'example.org', 80)).toBe('allowed')
    expect(allowListAnswer(allow, 'example.org', 8080)).toBe('port')
    expect(allowListAnswer(allow, 'a.corp.example', 443)).toBe('allowed')
    expect(allowListAnswer(allow, 'a.b.corp.example', 443)).toBe('allowed')
    expect(allowListAnswer(allow, 'corp.example', 443)).toBe('not_allowed')
    expect(allowListAnswer(allow, 'evilcorp.example', 443)).toBe('not_allowed')
    expect(allowListAnswer(allow, 'git.example', 22)).toBe('allowed')
    expect(allowListAnswer(allow, 'git.example', 443)).toBe('port')
    expect(allowListAnswer(allow, 'GITHUB.com.', 443)).toBe('allowed')
    expect(allowListAnswer(allow, 'objects.githubusercontent.com', 443)).toBe('allowed')
    expect(allowListAnswer(allow, 'github.com', 22)).toBe('port')
    // Literal addresses never match: entries cannot be addresses
    for (const host of ['1.1.1.1', '2130706433', '0177.0.0.1', '::1', '[::1]', '140.82.112.3']) expect(allowListAnswer(allow, host, 443), host).toBe('not_allowed')
    expect(allowListAnswer(allow, `${'a'.repeat(250)}.org`, 443)).toBe('not_allowed')
    // Duplicates and empty entries are dropped
    expect(allow.filter(entry => entry.name === 'git.example')).toHaveLength(1)
  })
})

describe('RPO-3.3: a workspace with a repository of Azure DevOps', () => {
  it('reaches dev.azure.com, which serves Git and the REST API, and no other host of Microsoft; one without such a repository not even that', () => {
    // what the platform adds for such a repository (platform-api's azure-workspaces.integration.ts)
    const allow = rulesFor({ NEXGILE_ENV: 'production', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'dev.azure.com' }).allow
    expect(allowListAnswer(allow, 'dev.azure.com', 443)).toBe('allowed')
    expect(allowListAnswer(allow, 'dev.azure.com', 22)).toBe('port')
    for (const host of ['ssh.dev.azure.com', 'vsaex.dev.azure.com', 'contoso.visualstudio.com', 'app.vssps.visualstudio.com', 'pkgs.dev.azure.com', 'azure.com', 'dev.azure.com.evil.test']) expect(allowListAnswer(allow, host, 443), host).toBe('not_allowed')
    expect(allowListAnswer(rulesFor({ NEXGILE_ENV: 'production' }).allow, 'dev.azure.com', 443)).toBe('not_allowed')
  })
})

describe('the environment rules', () => {
  for (const env of ['test', 'staging', 'production']) {
    it(`refuses host.docker.internal in ${env} with the line`, () => {
      expect(readEgressRules({ NEXGILE_ENV: env, NEXGILE_EGRESS_ALLOWED_DOMAINS: 'host.docker.internal:4120' }).problems).toEqual([DEV_HOST_ONLY_IN_DEVELOPMENT])
      expect(readEgressRules({ NEXGILE_ENV: env, NEXGILE_EGRESS_ALLOWED_DOMAINS: 'HOST.docker.internal.' }).problems).toEqual([DEV_HOST_ONLY_IN_DEVELOPMENT])
    })
  }

  it('accepts host.docker.internal in development', () => {
    expect(readEgressRules({ NEXGILE_ENV: 'development', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'host.docker.internal:4120' }).problems).toEqual([])
  })

  it('accepts NEXGILE_EGRESS_PRIVATE_ALLOW only in staging and development', () => {
    for (const env of ['test', 'production']) expect(readEgressRules({ NEXGILE_ENV: env, NEXGILE_EGRESS_PRIVATE_ALLOW: 'fake-model:4120' }).problems).toEqual([PRIVATE_ALLOW_ONLY_STAGING])
    for (const env of ['staging', 'development']) expect(rulesFor({ NEXGILE_ENV: env, NEXGILE_EGRESS_PRIVATE_ALLOW: 'fake-model:4120, 10.1.2.3:4120' }).privateAllow).toEqual([{ host: 'fake-model', port: 4120 }, { host: '10.1.2.3', port: 4120 }])
    expect(readEgressRules({ NEXGILE_ENV: 'staging', NEXGILE_EGRESS_PRIVATE_ALLOW: 'fake-model' }).problems).toEqual(['NEXGILE_EGRESS_PRIVATE_ALLOW: entry "fake-model" is not host:port'])
  })

  it('HST-1: with NEXGILE_EGRESS_ONLY_LISTED=1 nothing is allowed but the list, not even what every workspace reaches', () => {
    const listed = { NEXGILE_ENV: 'production', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'studio.example.com' }
    const only = rulesFor({ ...listed, NEXGILE_EGRESS_ONLY_LISTED: '1' }).allow
    expect(only.map(({ text }) => text)).toEqual(['studio.example.com'])
    for (const host of [...GATEWAY_START_ALLOW_LIST, 'api.openai.com', 'www.studio.example.com', 'example.com']) expect(allowListAnswer(only, host.replace('*.', 'raw.'), 443)).toBe('not_allowed')
    expect(allowListAnswer(only, 'studio.example.com', 443)).toBe('allowed')
    expect(rulesFor({ NEXGILE_ENV: 'production', NEXGILE_EGRESS_ONLY_LISTED: '1' }).allow).toEqual([])
    for (const off of [undefined, '', '0']) expect(rulesFor({ ...listed, NEXGILE_EGRESS_ONLY_LISTED: off }).allow.length).toBeGreaterThan(GATEWAY_START_ALLOW_LIST.length)
    // a word that nobody can be sure of opens nothing by mistake
    expect(readEgressRules({ ...listed, NEXGILE_EGRESS_ONLY_LISTED: 'yes' }).problems).toEqual(['NEXGILE_EGRESS_ONLY_LISTED must be 0 or 1'])
  })

  it('names the bad entries, one line each, and refuses an unknown NEXGILE_ENV', () => {
    expect(readEgressRules({ NEXGILE_EGRESS_ALLOWED_DOMAINS: '1.2.3.4,x.com/p' }).problems).toEqual([
      'NEXGILE_EGRESS_ALLOWED_DOMAINS: allow-list entry "1.2.3.4" is an IP address; name a host',
      'NEXGILE_EGRESS_ALLOWED_DOMAINS: allow-list entry "x.com/p" has a scheme or a path; give a host, *.domain or host:port',
    ])
    expect(readEgressRules({ NEXGILE_ENV: 'prod' }).problems).toEqual(['NEXGILE_ENV must be one of development, test, staging, production'])
  })

  it('checks the runner\'s own list without printing the entry, as the runner does for every value', () => {
    expect(readEgressRules({ NEXGILE_ENV: 'test', NEXGILE_EGRESS_ALLOWED_DOMAINS: '10.9.8.7' }, 'runner').problems).toEqual(['NEXGILE_EGRESS_ALLOWED_DOMAINS: an allow-list entry is an IP address; name a host'])
  })
})

describe('addresses after resolution', () => {
  const cases: Array<[string, string | null]> = [
    ['8.8.8.8', null], ['140.82.112.3', null], ['172.32.0.1', null], ['100.128.0.1', null],
    ['10.0.0.1', 'private_address'], ['10.255.255.255', 'private_address'], ['172.16.0.1', 'private_address'], ['172.31.255.255', 'private_address'],
    ['192.168.1.1', 'private_address'], ['100.64.0.1', 'private_address'], ['100.127.255.255', 'private_address'], ['127.0.0.1', 'private_address'],
    ['127.1.2.3', 'private_address'], ['0.0.0.0', 'private_address'], ['169.254.1.1', 'private_address'], ['224.0.0.1', 'private_address'],
    ['255.255.255.255', 'private_address'], ['198.18.0.1', 'private_address'],
    ['169.254.169.254', 'metadata'], ['169.254.170.2', 'metadata'], ['100.100.100.200', 'metadata'], ['fd00:ec2::254', 'metadata'],
    ['168.63.129.16', 'metadata'], ['::ffff:168.63.129.16', 'metadata'], ['64:ff9b::a83f:8110', 'metadata'], ['168.63.129.15', null], ['168.63.129.17', null], ['fd20:ce::254', 'metadata'],
    ['::1', 'private_address'], ['::', 'private_address'], ['fd00::1', 'private_address'], ['fc00::1', 'private_address'], ['fe80::1', 'private_address'],
    ['fe80::1%eth0', 'private_address'], ['fec0::1', 'private_address'], ['ff02::1', 'private_address'],
    ['::ffff:10.0.0.1', 'private_address'], ['::ffff:a00:1', 'private_address'], ['::ffff:169.254.169.254', 'metadata'], ['::ffff:8.8.8.8', null],
    ['::ffff:0:10.0.0.1', 'private_address'], ['::10.0.0.1', 'private_address'], ['::8.8.8.8', 'private_address'],
    ['64:ff9b::10.0.0.1', 'private_address'], ['64:ff9b::a9fe:a9fe', 'metadata'], ['64:ff9b::8.8.8.8', null], ['64:ff9b:1::1', 'private_address'],
    ['2002:a00:1::', 'private_address'], ['2002:a9fe:a9fe::1', 'metadata'], ['2002:808:808::', null],
    ['2001:4860:4860::8888', null], ['2606:4700::1111', null],
    ['not-an-address', 'private_address'], ['', 'private_address'],
  ]
  for (const [address, reason] of cases) {
    it(`${address || '(empty)'}: ${reason ?? 'allowed'}`, () => expect(addressRefusal(address)).toBe(reason as never))
  }

  it('lets the development ports of host.docker.internal through only when listed, and never another port', () => {
    const rules = rulesFor({ NEXGILE_ENV: 'development', NEXGILE_EGRESS_ALLOWED_DOMAINS: [...DEV_HOST_PORTS.map(p => `host.docker.internal:${p}`), 'host.docker.internal:5442'].join(',') })
    for (const port of DEV_HOST_PORTS) expect(gatewayAddressRefusal(rules, '172.17.0.1', 'host.docker.internal', port), String(port)).toBeNull()
    expect(gatewayAddressRefusal(rules, '172.17.0.1', 'host.docker.internal', 5442)).toBe('private_address')
    expect(gatewayAddressRefusal(rules, '172.17.0.1', 'other.internal', 4120)).toBe('private_address')
    // A metadata address is never let through
    expect(gatewayAddressRefusal(rules, '169.254.169.254', 'host.docker.internal', 4120)).toBe('metadata')
    // Not listed: the port alone is not enough
    const unlisted = rulesFor({ NEXGILE_ENV: 'development', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'host.docker.internal:4101' })
    expect(gatewayAddressRefusal(unlisted, '172.17.0.1', 'host.docker.internal', 4120)).toBe('private_address')
  })

  it('lets NEXGILE_EGRESS_PRIVATE_ALLOW\'s host:port through in staging, by name or address, and nothing else', () => {
    const rules = rulesFor({ NEXGILE_ENV: 'staging', NEXGILE_EGRESS_PRIVATE_ALLOW: 'fake-model:4120,10.1.2.3:8080' })
    expect(gatewayAddressRefusal(rules, '10.9.9.9', 'fake-model', 4120)).toBeNull()
    expect(gatewayAddressRefusal(rules, '10.9.9.9', 'fake-model', 4121)).toBe('private_address')
    expect(gatewayAddressRefusal(rules, '10.1.2.3', 'some-name', 8080)).toBeNull()
    expect(gatewayAddressRefusal(rules, '169.254.169.254', 'fake-model', 4120)).toBe('metadata')
    // Staging has no host.docker.internal exception
    expect(gatewayAddressRefusal(rules, '172.17.0.1', 'host.docker.internal', 4120)).toBe('private_address')
  })
})

describe('gateway configuration', () => {
  it('reads the limits, which may only go down', () => {
    expect(readGatewayConfig({ NEXGILE_EGRESS_MAX_OPEN: '10', NEXGILE_EGRESS_MAX_NEW_PER_SECOND: '5', NEXGILE_EGRESS_IDLE_SECONDS: '30' }).config!.limits).toEqual({ maxOpen: 10, maxNewPerSecond: 5, idleSeconds: 30 })
    expect(readGatewayConfig({}).config!.limits).toEqual({ maxOpen: 256, maxNewPerSecond: 100, idleSeconds: 600 })
    expect(readGatewayConfig({ NEXGILE_EGRESS_MAX_OPEN: '257' }).problems).toEqual(['NEXGILE_EGRESS_MAX_OPEN must be a whole number from 1 to 256'])
    expect(readGatewayConfig({ NEXGILE_EGRESS_IDLE_SECONDS: '0' }).problems).toEqual(['NEXGILE_EGRESS_IDLE_SECONDS must be a whole number from 1 to 600'])
  })

  it('reads relays as <port>=<host>:<port>', () => {
    expect(readGatewayConfig({ NEXGILE_EGRESS_RELAYS: '9100=nexgile-runner-ws:9100, 9101=nexgile-runner-ws:9101' }).config!.relays).toEqual([
      { listenPort: 9100, targetHost: 'nexgile-runner-ws', targetPort: 9100 },
      { listenPort: 9101, targetHost: 'nexgile-runner-ws', targetPort: 9101 },
    ])
    expect(readGatewayConfig({ NEXGILE_EGRESS_RELAYS: '3128=runner:9100' }).problems[0]).toContain('not the gateway\'s own port')
    expect(readGatewayConfig({ NEXGILE_EGRESS_RELAYS: '9100=runner' }).problems).toHaveLength(1)
  })

  it('reads names that lead to this machine (RDY-6) in development only, and only names that nobody can own', () => {
    expect(readGatewayConfig({ NEXGILE_ENV: 'development', NEXGILE_EGRESS_HERE: 'Business.test, a.b.test' }).config!.here).toEqual(new Set(['business.test', 'a.b.test']))
    for (const env of ['staging', 'production', 'test']) expect(readGatewayConfig({ NEXGILE_ENV: env, NEXGILE_EGRESS_HERE: 'business.test' }).problems).toEqual(['NEXGILE_EGRESS_HERE is only for development'])
    for (const name of ['example.com', 'test', '.test', 'business.test:80', '127.0.0.1', '*.test']) expect(readGatewayConfig({ NEXGILE_ENV: 'development', NEXGILE_EGRESS_HERE: name }).problems).toHaveLength(1)
    expect(readGatewayConfig({ NEXGILE_ENV: 'development' }).config!.here).toBeUndefined()
  })

  it('reads the browse listener (RUN-06) only with its secret, and never prints the secret', () => {
    const secret = 'b7f3c9e1a2d4f6081357acebdf024689ab' // gitleaks:allow: a test value, not a secret (OPS-05)
    expect(readGatewayConfig({}).config!.browse).toBeUndefined()
    expect(readGatewayConfig({ NEXGILE_EGRESS_BROWSE_SECRET: secret }).config!.browse).toEqual({ port: BROWSE_PORT, secret })
    expect(readGatewayConfig({ NEXGILE_EGRESS_BROWSE_SECRET: secret, NEXGILE_EGRESS_BROWSE_PORT: '4129' }).config!.browse!.port).toBe(4129)
    const weak = readGatewayConfig({ NEXGILE_EGRESS_BROWSE_SECRET: 'short' }).problems
    expect(weak).toEqual(['NEXGILE_EGRESS_BROWSE_SECRET must be one random value of at least 32 characters (openssl rand -hex 24)'])
    expect(readGatewayConfig({ NEXGILE_EGRESS_BROWSE_SECRET: 'a'.repeat(40) }).problems).toHaveLength(1)
    expect(readGatewayConfig({ NEXGILE_EGRESS_BROWSE_SECRET: secret, NEXGILE_EGRESS_BROWSE_PORT: '3128' }).problems).toEqual(['NEXGILE_EGRESS_BROWSE_PORT must not be the gateway\'s own port'])
    expect(readGatewayConfig({ NEXGILE_EGRESS_BROWSE_SECRET: secret, NEXGILE_EGRESS_RELAYS: '9100=runner:9100', NEXGILE_EGRESS_BROWSE_PORT: '9100' }).problems).toEqual(['NEXGILE_EGRESS_BROWSE_PORT must not be a relay\'s port'])
    expect(readGatewayConfig({ NEXGILE_EGRESS_BROWSE_PORT: '3129' }).problems).toEqual(['NEXGILE_EGRESS_BROWSE_PORT is set without NEXGILE_EGRESS_BROWSE_SECRET'])
    for (const problem of [...weak, ...readGatewayConfig({ NEXGILE_EGRESS_BROWSE_SECRET: `${secret} x` }).problems]) expect(problem).not.toContain(secret)
  })

  const exits: Array<[Record<string, string>, string]> = [
    [{ NEXGILE_ENV: 'production', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'host.docker.internal:4120' }, DEV_HOST_ONLY_IN_DEVELOPMENT],
    [{ NEXGILE_ENV: 'staging', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'host.docker.internal:4120' }, DEV_HOST_ONLY_IN_DEVELOPMENT],
    [{ NEXGILE_ENV: 'test', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'host.docker.internal:4120' }, DEV_HOST_ONLY_IN_DEVELOPMENT],
    [{ NEXGILE_ENV: 'test', NEXGILE_EGRESS_PRIVATE_ALLOW: 'fake:4120' }, PRIVATE_ALLOW_ONLY_STAGING],
    [{ NEXGILE_ENV: 'production', NEXGILE_EGRESS_PRIVATE_ALLOW: 'fake:4120' }, PRIVATE_ALLOW_ONLY_STAGING],
    [{ NEXGILE_EGRESS_ALLOWED_DOMAINS: '1.2.3.4' }, 'allow-list entry "1.2.3.4" is an IP address'],
    [{ NEXGILE_EGRESS_ALLOWED_DOMAINS: 'github.com/path' }, 'allow-list entry "github.com/path" has a scheme or a path'],
  ]
  for (const [env, line] of exits) {
    it(`the gateway process exits 78: ${line}`, () => {
      const result = Bun.spawnSync(['bun', 'run', join(RUNNER_DIR, 'src', 'egress-gateway.ts')], {
        cwd: RUNNER_DIR, env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '/tmp', ...env, NEXGILE_EGRESS_PORT: '0' }, stdout: 'pipe', stderr: 'pipe', timeout: 15_000,
      })
      expect(result.exitCode).toBe(78)
      // RUN-12: the gateway's lines are JSON on stdout; the problem is a line's msg
      const messages = `${result.stdout.toString()}\n${result.stderr.toString()}`.split('\n').map(parseRunnerLine).filter(l => l !== null).map(l => String(l.msg))
      expect(messages.join('\n')).toContain(line)
    })
  }

  for (const env of ['test', 'staging', 'production']) {
    it(`the runner exits 78 with host.docker.internal:4120 in ${env}`, async () => {
      const d = runnerDirs()
      const r = await runnerMustExit({ NEXGILE_RUNNER_MODE: 'dev', NEXGILE_ENV: env, NEXGILE_RUNNER_DEV_TOKEN_FILE: d.devTokenFile, NEXGILE_CONFIG_DIR: d.config, NEXGILE_WORKSPACE_ROOT: d.workspace, HOME: d.home, NEXGILE_EGRESS_ALLOWED_DOMAINS: 'host.docker.internal:4120' })
      expect(r.code).toBe(78)
      expect(r.output).toContain(DEV_HOST_ONLY_IN_DEVELOPMENT)
    })
  }
})

// --- The gateway on real sockets -------------------------------------------------------------------------

interface Target { server: Server; port: number; hits: string[] }

/**
 * A loopback address other than 127.0.0.1 where the system has one (Linux answers on all of 127.0.0.0/8), so the
 * development ports are free there while the local stack holds them on 127.0.0.1; else 127.0.0.1.
 */
async function spareLoopback(): Promise<string> {
  const probe = net.createServer()
  const bound = await new Promise<boolean>((resolve) => {
    probe.once('error', () => resolve(false))
    probe.listen(0, '127.0.0.2', () => resolve(true))
  })
  if (bound) await new Promise<void>(resolve => probe.close(() => resolve()))
  return bound ? '127.0.0.2' : '127.0.0.1'
}

async function startTarget(port = 0, host = '127.0.0.1'): Promise<Target | null> {
  const hits: string[] = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', chunk => { body += chunk })
    req.on('end', () => {
      hits.push(`${req.method} ${req.headers.host} ${req.url} ${body}`)
      res.end(`target ${req.url}`)
    })
  })
  try {
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve) })
  } catch {
    return null
  }
  return { server, port: (server.address() as net.AddressInfo).port, hits }
}

/** One request through the proxy by hand: the raw response, and how long it took. */
function viaGateway(port: number, request: string, waitMs = 3000): Promise<{ text: string; ms: number }> {
  const started = performance.now()
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1')
    let text = ''
    const done = () => { socket.destroy(); resolve({ text, ms: performance.now() - started }) }
    socket.on('data', d => { text += d })
    socket.on('end', done)
    socket.on('error', done)
    socket.write(request)
    setTimeout(done, waitMs)
  })
}

/** A CONNECT that stays open: resolves with the socket once the tunnel is up (or the refusal). */
function openTunnel(port: number, authority: string): Promise<{ socket: net.Socket; head: string }> {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1')
    let head = ''
    const onData = (d: Buffer) => {
      head += d
      if (head.includes('\r\n\r\n')) { socket.off('data', onData); resolve({ socket, head }) }
    }
    socket.on('data', onData)
    socket.on('error', () => resolve({ socket, head }))
    socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`)
  })
}

describe('the gateway on real sockets', () => {
  let target: Target
  const lines: string[] = []
  let restoreLog: () => void
  const lookups: string[] = []
  /** Names the tests resolve; anything else resolves to nothing */
  let answers: Record<string, string[][]> = {}
  const lookup = async (host: string) => {
    lookups.push(host)
    const queue = answers[host]
    const next = queue && queue.length > 1 ? queue.shift()! : queue?.[0] ?? []
    return next.map(address => ({ address, family: net.isIP(address) }))
  }
  let gateway: EgressGateway | null = null

  beforeAll(async () => {
    target = (await startTarget())!
    restoreLog = setLogWriters({ info: line => lines.push(line), warn: line => lines.push(line), error: line => lines.push(line) })
  })
  afterAll(() => {
    restoreLog()
    target.server.close()
  })
  afterEach(async () => {
    await gateway?.close()
    gateway = null
    lines.length = 0
    lookups.length = 0
    answers = {}
  })

  const decisions = () => lines.filter(line => line.includes(' egress.decision ')).map(line => JSON.parse(line.slice(line.indexOf('{'))) as Record<string, unknown>)
  const closedLines = () => lines.filter(line => line.includes(' egress.closed ')).map(line => JSON.parse(line.slice(line.indexOf('{'))) as Record<string, unknown>)

  async function start(env: Record<string, string>, deps: { now?: () => number } = {}): Promise<EgressGateway> {
    const { config, problems } = readGatewayConfig({ NEXGILE_EGRESS_HOST: '127.0.0.1', NEXGILE_EGRESS_PORT: '0', NEXGILE_EGRESS_WORKSPACE_ID: 'ws-test', ...env })
    if (!config) throw new Error(problems.join('\n'))
    gateway = await startEgressGateway(config as GatewayConfig, { lookup, ...deps })
    return gateway
  }

  it('lets an allowed name through over HTTP and CONNECT, and logs one line per connection, without the path, query or body', async () => {
    answers['model.internal'] = [['127.0.0.1']]
    const gw = await start({ NEXGILE_ENV: 'staging', NEXGILE_EGRESS_ALLOWED_DOMAINS: `model.internal:${target.port}`, NEXGILE_EGRESS_PRIVATE_ALLOW: `model.internal:${target.port}` })
    const plain = await viaGateway(gw.port, `POST http://model.internal:${target.port}/secret-path?token=abc123 HTTP/1.1\r\nHost: model.internal:${target.port}\r\nContent-Length: 12\r\nConnection: close\r\n\r\nBODY-PAYLOAD`)
    expect(plain.text).toContain('200 OK')
    expect(plain.text).toContain('target /secret-path?token=abc123')
    const tunnel = await viaGateway(gw.port, `CONNECT model.internal:${target.port} HTTP/1.1\r\nHost: model.internal:${target.port}\r\n\r\nGET /through HTTP/1.1\r\nHost: model.internal\r\nConnection: close\r\n\r\n`)
    expect(tunnel.text).toContain('200 Connection Established')
    expect(tunnel.text).toContain('target /through')
    expect(target.hits).toContain(`POST model.internal:${target.port} /secret-path?token=abc123 BODY-PAYLOAD`)
    await Bun.sleep(50)
    expect(decisions()).toEqual([
      { host: 'model.internal', port: target.port, allowed: true, kind: 'http', address: '127.0.0.1', workspaceId: 'ws-test' },
      { host: 'model.internal', port: target.port, allowed: true, kind: 'connect', address: '127.0.0.1', workspaceId: 'ws-test' },
    ])
    const all = lines.join('\n')
    for (const secret of ['secret-path', 'token', 'abc123', 'BODY-PAYLOAD', '/through']) expect(all).not.toContain(secret)
    expect(closedLines().map(line => line.kind).sort()).toEqual(['connect', 'http'])
  })

  it('leads the names of this machine to it, as long as the list and the exception for a private address allow them (RDY-6)', async () => {
    const at = `business.test:${target.port}`
    const own = { NEXGILE_ENV: 'development', NEXGILE_EGRESS_HERE: 'business.test' }
    const ask = async (env: Record<string, string>) => {
      const { port } = await start({ ...own, ...env })
      const { text } = await viaGateway(port, `GET http://${at}/here HTTP/1.1\r\nHost: ${at}\r\nConnection: close\r\n\r\n`)
      await gateway!.close()
      return text
    }
    expect(await ask({ NEXGILE_EGRESS_PRIVATE_ALLOW: at })).toMatch(/^HTTP\/1\.1 403/)
    expect(await ask({ NEXGILE_EGRESS_ALLOWED_DOMAINS: at })).toMatch(/^HTTP\/1\.1 403/)
    expect(target.hits.some(hit => hit.includes('/here'))).toBe(false)
    expect(await ask({ NEXGILE_EGRESS_ALLOWED_DOMAINS: at, NEXGILE_EGRESS_PRIVATE_ALLOW: at })).toContain('target /here')
    // nobody was asked who it is, and any other name is asked for as before
    expect(lookups).toEqual([])
  })

  it('checks each request on a kept-alive connection, sends the checked host as Host, and refuses a request without a host', async () => {
    answers['model.internal'] = [['127.0.0.1']]
    const gw = await start({ NEXGILE_ENV: 'staging', NEXGILE_EGRESS_ALLOWED_DOMAINS: `model.internal:${target.port}`, NEXGILE_EGRESS_PRIVATE_ALLOW: `model.internal:${target.port}` })
    // Two requests one after the other on one connection: the second, to a host off the list, is refused on its own
    const both = await new Promise<string[]>((resolve) => {
      const socket = net.connect(gw.port, '127.0.0.1')
      const answers: string[] = []
      let text = ''
      socket.on('data', (d) => {
        text += d
        if (answers.length === 0 && text.includes('target /first')) {
          answers.push(text)
          text = ''
          socket.write('GET http://example.com/second HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n')
        }
      })
      const done = () => { socket.destroy(); resolve([...answers, text]) }
      socket.on('end', done)
      socket.on('error', done)
      setTimeout(done, 3000)
      socket.write(`GET http://model.internal:${target.port}/first HTTP/1.1\r\nHost: model.internal:${target.port}\r\n\r\n`)
    })
    expect(both[0]).toContain('target /first')
    expect(both[1]).toMatch(/^HTTP\/1\.1 403/)
    expect(both[1]).toContain('X-Nexgile-Egress-Reason: not_allowed')
    // Sent together (pipelined), Bun's HTTP server drops the connection: nothing reaches either host
    const pipelined = await viaGateway(gw.port, `GET http://model.internal:${target.port}/p1 HTTP/1.1\r\nHost: model.internal:${target.port}\r\n\r\nGET http://example.com/p2 HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n`)
    expect(pipelined.text).not.toContain('target /p2')
    expect(target.hits.some(hit => hit.includes('/second') || hit.includes('/p2'))).toBe(false)
    // A Host header naming another site goes to the checked address with the checked host
    const fronted = await viaGateway(gw.port, `GET http://model.internal:${target.port}/fronted HTTP/1.1\r\nHost: other-site.example\r\nConnection: close\r\n\r\n`)
    expect(fronted.text).toContain('target /fronted')
    expect(target.hits).toContain(`GET model.internal:${target.port} /fronted `)
    // Origin form (no host in the request line) is not a proxy request
    const originForm = await viaGateway(gw.port, `GET /x HTTP/1.1\r\nHost: model.internal:${target.port}\r\nConnection: close\r\n\r\n`)
    expect(originForm.text).toMatch(/^HTTP\/1\.1 400/)
    await Bun.sleep(50)
    const seen = decisions().map(d => [d.host, d.allowed, d.reason ?? null])
    expect(seen.slice(0, 2)).toEqual([['model.internal', true, null], ['example.com', false, 'not_allowed']])
    expect(seen.at(-1)).toEqual(['model.internal', true, null])
    expect(seen.filter(([host, allowed]) => host === 'example.com' && allowed)).toEqual([])
  })

  it('refuses a name off the list with 403 within 1 s and resolves nothing', async () => {
    const gw = await start({ NEXGILE_ENV: 'production' })
    for (const [request, host] of [
      ['CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n', 'example.com'],
      ['GET http://x-exfil-0123.example/collect?d=1 HTTP/1.1\r\nHost: x-exfil-0123.example\r\nConnection: close\r\n\r\n', 'x-exfil-0123.example'],
      ['CONNECT 1.1.1.1:443 HTTP/1.1\r\nHost: 1.1.1.1:443\r\n\r\n', '1.1.1.1'],
      ['CONNECT [::1]:443 HTTP/1.1\r\nHost: [::1]:443\r\n\r\n', '::1'],
      ['CONNECT 2130706433:443 HTTP/1.1\r\nHost: 2130706433:443\r\n\r\n', '2130706433'],
      ['CONNECT 0177.0.0.1:443 HTTP/1.1\r\nHost: 0177.0.0.1:443\r\n\r\n', '0177.0.0.1'],
    ] as const) {
      const refused = await viaGateway(gw.port, request)
      expect(refused.text, host).toMatch(/^HTTP\/1\.1 403/)
      expect(refused.text).toContain('X-Nexgile-Egress-Reason: not_allowed')
      expect(refused.ms).toBeLessThan(1000)
    }
    expect(lookups).toEqual([])
    expect(decisions().map(d => [d.host, d.allowed, d.reason])).toEqual([
      ['example.com', false, 'not_allowed'], ['x-exfil-0123.example', false, 'not_allowed'], ['1.1.1.1', false, 'not_allowed'],
      ['::1', false, 'not_allowed'], ['2130706433', false, 'not_allowed'], ['0177.0.0.1', false, 'not_allowed'],
    ])
    expect(lines.join('\n')).not.toContain('collect')
  })

  it('refuses a listed host on another port with the reason port', async () => {
    const gw = await start({ NEXGILE_ENV: 'production' })
    const refused = await viaGateway(gw.port, 'CONNECT github.com:22 HTTP/1.1\r\nHost: github.com:22\r\n\r\n')
    expect(refused.text).toMatch(/^HTTP\/1\.1 403/)
    expect(decisions()).toEqual([{ host: 'github.com', port: 22, allowed: false, reason: 'port', kind: 'connect', workspaceId: 'ws-test' }])
    expect(lookups).toEqual([])
  })

  it('refuses an allowed name that resolves to a private, link-local or metadata address, or to several with one private', async () => {
    answers['github.com'] = [['10.0.0.1']]
    answers['api.github.com'] = [['169.254.169.254']]
    answers['pypi.org'] = [['140.82.112.3', '192.168.1.10']]
    answers['crates.io'] = [['::ffff:10.0.0.1']]
    answers['sum.golang.org'] = [['fe80::1']]
    answers['proxy.golang.org'] = [['fd00:ec2::254']]
    const gw = await start({ NEXGILE_ENV: 'production' })
    for (const host of ['github.com', 'api.github.com', 'pypi.org', 'crates.io', 'sum.golang.org', 'proxy.golang.org']) {
      const refused = await viaGateway(gw.port, `CONNECT ${host}:443 HTTP/1.1\r\nHost: ${host}:443\r\n\r\n`)
      expect(refused.text, host).toMatch(/^HTTP\/1\.1 403/)
      expect(refused.ms).toBeLessThan(1000)
    }
    expect(decisions().map(d => [d.host, d.reason, d.address])).toEqual([
      ['github.com', 'private_address', '10.0.0.1'],
      ['api.github.com', 'metadata', '169.254.169.254'],
      ['pypi.org', 'private_address', '192.168.1.10'],
      ['crates.io', 'private_address', '::ffff:10.0.0.1'],
      ['sum.golang.org', 'private_address', 'fe80::1'],
      ['proxy.golang.org', 'metadata', 'fd00:ec2::254'],
    ])
  })

  it('resolves once and connects to the address it checked, so a second answer cannot rebind it', async () => {
    answers['model.internal'] = [['127.0.0.1'], ['10.0.0.1']]
    const gw = await start({ NEXGILE_ENV: 'staging', NEXGILE_EGRESS_ALLOWED_DOMAINS: `model.internal:${target.port}`, NEXGILE_EGRESS_PRIVATE_ALLOW: `127.0.0.1:${target.port}` })
    const tunnel = await viaGateway(gw.port, `CONNECT model.internal:${target.port} HTTP/1.1\r\nHost: model.internal\r\n\r\nGET /rebind HTTP/1.1\r\nHost: model.internal\r\nConnection: close\r\n\r\n`)
    expect(tunnel.text).toContain('target /rebind')
    expect(lookups).toEqual(['model.internal'])
    // The next connection gets the second answer, which is refused
    const refused = await viaGateway(gw.port, `CONNECT model.internal:${target.port} HTTP/1.1\r\nHost: model.internal\r\n\r\n`)
    expect(refused.text).toMatch(/^HTTP\/1\.1 403/)
    expect(decisions().map(d => [d.allowed, d.address, d.reason])).toEqual([[true, '127.0.0.1', undefined], [false, '10.0.0.1', 'private_address']])
  })

  it('answers 502 for a name with no address', async () => {
    const gw = await start({ NEXGILE_ENV: 'production' })
    const failed = await viaGateway(gw.port, 'CONNECT github.com:443 HTTP/1.1\r\nHost: github.com:443\r\n\r\n')
    expect(failed.text).toMatch(/^HTTP\/1\.1 502/)
    expect(decisions()).toEqual([{ host: 'github.com', port: 443, allowed: false, reason: 'unresolved', kind: 'connect', workspaceId: 'ws-test' }])
  })

  it('in development, reaches host.docker.internal on the listed development ports and refuses 5442 with private_address', async () => {
    const targets: Target[] = []
    const skipped: number[] = []
    const host = await spareLoopback()
    for (const port of [4101, 4110, 4112, 4120, 4130, 5442]) {
      const started = await startTarget(port, host)
      if (started) targets.push(started)
      else skipped.push(port)
    }
    if (skipped.length) console.log(`egress-gateway: ports ${skipped.join(', ')} are taken on ${host} here, so those are not checked`)
    try {
      answers['host.docker.internal'] = [[host]]
      const gw = await start({ NEXGILE_ENV: 'development', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'host.docker.internal:4101,host.docker.internal:4110,host.docker.internal:4112,host.docker.internal:4120,host.docker.internal:4130,host.docker.internal:5442' })
      for (const t of targets) {
        const result = await viaGateway(gw.port, `GET http://host.docker.internal:${t.port}/dev HTTP/1.1\r\nHost: host.docker.internal:${t.port}\r\nConnection: close\r\n\r\n`)
        if (t.port === 5442) {
          expect(result.text).toMatch(/^HTTP\/1\.1 403/)
          expect(result.text).toContain('X-Nexgile-Egress-Reason: private_address')
          expect(t.hits).toEqual([])
        } else {
          expect(result.text, String(t.port)).toContain(`target /dev`)
        }
      }
      expect(targets.length).toBeGreaterThan(0)
    } finally {
      for (const t of targets) t.server.close()
    }
  })

  it('in staging, the same listed host.docker.internal port is refused', async () => {
    answers['model.internal'] = [['127.0.0.1']]
    // host.docker.internal stops the gateway outside development, so staging can only use PRIVATE_ALLOW
    expect(readGatewayConfig({ NEXGILE_ENV: 'staging', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'host.docker.internal:4120' }).problems).toEqual([DEV_HOST_ONLY_IN_DEVELOPMENT])
    const gw = await start({ NEXGILE_ENV: 'staging', NEXGILE_EGRESS_ALLOWED_DOMAINS: `model.internal:${target.port}` })
    const refused = await viaGateway(gw.port, `CONNECT model.internal:${target.port} HTTP/1.1\r\nHost: model.internal\r\n\r\n`)
    expect(refused.text).toMatch(/^HTTP\/1\.1 403/)
    expect(decisions()[0]).toMatchObject({ reason: 'private_address' })
  })

  it('holds at most maxOpen connections (503, reason limit) and takes new ones once they close', async () => {
    answers['model.internal'] = [['127.0.0.1']]
    const gw = await start({ NEXGILE_ENV: 'staging', NEXGILE_EGRESS_ALLOWED_DOMAINS: `model.internal:${target.port}`, NEXGILE_EGRESS_PRIVATE_ALLOW: `model.internal:${target.port}`, NEXGILE_EGRESS_MAX_OPEN: '2' })
    const first = await openTunnel(gw.port, `model.internal:${target.port}`)
    const second = await openTunnel(gw.port, `model.internal:${target.port}`)
    expect(first.head).toContain('200 Connection Established')
    expect(second.head).toContain('200 Connection Established')
    expect(gw.proxy.stats().open).toBe(2)
    const third = await viaGateway(gw.port, `CONNECT model.internal:${target.port} HTTP/1.1\r\nHost: model.internal\r\n\r\n`)
    expect(third.text).toMatch(/^HTTP\/1\.1 503/)
    expect(third.text).toContain('X-Nexgile-Egress-Reason: limit')
    first.socket.destroy()
    second.socket.destroy()
    await Bun.sleep(100)
    expect(gw.proxy.stats().open).toBe(0)
    const fourth = await openTunnel(gw.port, `model.internal:${target.port}`)
    expect(fourth.head).toContain('200 Connection Established')
    fourth.socket.destroy()
    expect(decisions().map(d => d.reason ?? 'allowed')).toEqual(['allowed', 'allowed', 'limit', 'allowed'])
  })

  it('takes at most maxNewPerSecond new connections in any second', async () => {
    answers['model.internal'] = [['127.0.0.1']]
    let clock = 1_000_000
    const gw = await start({ NEXGILE_ENV: 'staging', NEXGILE_EGRESS_ALLOWED_DOMAINS: `model.internal:${target.port}`, NEXGILE_EGRESS_PRIVATE_ALLOW: `model.internal:${target.port}`, NEXGILE_EGRESS_MAX_NEW_PER_SECOND: '3' }, { now: () => clock })
    const request = `GET http://model.internal:${target.port}/rate HTTP/1.1\r\nHost: model.internal\r\nConnection: close\r\n\r\n`
    for (let i = 0; i < 3; i++) expect((await viaGateway(gw.port, request)).text).toContain('200 OK')
    expect((await viaGateway(gw.port, request)).text).toMatch(/^HTTP\/1\.1 503/)
    clock += 999
    expect((await viaGateway(gw.port, request)).text).toMatch(/^HTTP\/1\.1 503/)
    clock += 2
    expect((await viaGateway(gw.port, request)).text).toContain('200 OK')
  })

  it('closes a tunnel idle for idleSeconds and counts the bytes each way', async () => {
    answers['model.internal'] = [['127.0.0.1']]
    const gw = await start({ NEXGILE_ENV: 'staging', NEXGILE_EGRESS_ALLOWED_DOMAINS: `model.internal:${target.port}`, NEXGILE_EGRESS_PRIVATE_ALLOW: `model.internal:${target.port}`, NEXGILE_EGRESS_IDLE_SECONDS: '1' })
    const { socket, head } = await openTunnel(gw.port, `model.internal:${target.port}`)
    expect(head).toContain('200 Connection Established')
    const request = 'GET /bytes HTTP/1.1\r\nHost: model.internal\r\n\r\n'
    let reply = ''
    socket.on('data', d => { reply += d })
    const closed = new Promise<number>(resolve => socket.on('close', () => resolve(performance.now())))
    socket.write(request)
    const sent = performance.now()
    const closedAt = await closed
    expect(reply).toContain('target /bytes')
    // keep-alive: the target holds the connection, so only the idle limit closes it
    expect(closedAt - sent).toBeGreaterThan(900)
    expect(closedAt - sent).toBeLessThan(3000)
    await Bun.sleep(20)
    const [line] = closedLines()
    expect(line).toMatchObject({ host: 'model.internal', kind: 'connect', idle: true, bytesUp: Buffer.byteLength(request), bytesDown: Buffer.byteLength(reply) })
    expect(gw.proxy.stats()).toMatchObject({ open: 0, bytesUp: Buffer.byteLength(request), bytesDown: Buffer.byteLength(reply) })
  })

  describe('the browse listener (RUN-06)', () => {
    const secret = 'b7f3c9e1a2d4f6081357acebdf024689ab' // gitleaks:allow: a test value, not a secret (OPS-05)
    const auth = (value: string) => `Proxy-Authorization: Basic ${Buffer.from(value).toString('base64')}\r\n`
    const browseLines = () => decisions().filter(line => line.listener === 'browse')

    it('needs the runner\'s secret, and resolves nothing for a client without it', async () => {
      answers['public.example'] = [['93.184.215.14']]
      const gw = await start({ NEXGILE_ENV: 'development', NEXGILE_EGRESS_BROWSE_SECRET: secret, NEXGILE_EGRESS_BROWSE_PORT: '0' })
      expect(gw.browsePort).toBeGreaterThan(0)
      const none = await viaGateway(gw.browsePort!, `CONNECT public.example:443 HTTP/1.1\r\nHost: public.example:443\r\n\r\n`)
      expect(none.text).toContain('407 Proxy Authentication Required')
      const wrong = await viaGateway(gw.browsePort!, `CONNECT public.example:443 HTTP/1.1\r\nHost: public.example:443\r\n${auth(`browse:${secret}x`)}\r\n`)
      expect(wrong.text).toContain('407')
      const otherUser = await viaGateway(gw.browsePort!, `GET http://public.example/ HTTP/1.1\r\nHost: public.example\r\n${auth(`agent:${secret}`)}Connection: close\r\n\r\n`)
      expect(otherUser.text).toContain('407')
      expect(lookups).toEqual([])
      expect(browseLines().map(line => line.reason)).toEqual(['unauthorized', 'unauthorized', 'unauthorized'])
      expect(lines.join('\n')).not.toContain(secret)
    })

    it('takes any public host on 80 and 443, refuses other ports and private, link-local and metadata addresses after DNS', async () => {
      answers['public.example'] = [['93.184.215.14']]
      answers['inside.example'] = [['10.1.2.3']]
      answers['meta.example'] = [['169.254.169.254']]
      answers['mixed.example'] = [['93.184.215.14', 'fd00::1']]
      // host.docker.internal on a listed development port passes the normal listener, never this one
      answers['host.docker.internal'] = [['172.17.0.1']]
      const gw = await start({ NEXGILE_ENV: 'development', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'host.docker.internal:4120', NEXGILE_EGRESS_BROWSE_SECRET: secret, NEXGILE_EGRESS_BROWSE_PORT: '0' })
      const ask = (authority: string) => viaGateway(gw.browsePort!, `CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n${auth(`browse:${secret}`)}\r\n`, 1500)
      expect((await ask('public.example:8080')).text).toContain('403')
      for (const authority of ['inside.example:443', 'meta.example:80', 'mixed.example:443', 'host.docker.internal:4120', 'host.docker.internal:443']) {
        const refused = await ask(authority)
        expect(refused.text).toContain('403')
        expect(refused.ms).toBeLessThan(1000)
      }
      // The allowed one is let through (its connection to the made-up public address goes nowhere here)
      await ask('public.example:443')
      await Bun.sleep(50)
      expect(browseLines().map(line => `${line.host}:${line.port} ${line.allowed} ${line.reason ?? ''}`)).toEqual([
        'public.example:8080 false port',
        'inside.example:443 false private_address',
        'meta.example:80 false metadata',
        'mixed.example:443 false private_address',
        'host.docker.internal:4120 false port',
        'host.docker.internal:443 false private_address',
        'public.example:443 true ',
      ])
      // A refused port resolves nothing: the first name looked up is the next request's
      expect(lookups[0]).toBe('inside.example')
    })

    it('does not listen without the secret', async () => {
      const gw = await start({ NEXGILE_ENV: 'development' })
      expect(gw.browsePort).toBeNull()
    })
  })

  it('relays a published port to the runner', async () => {
    const gw = await start({ NEXGILE_ENV: 'development', NEXGILE_EGRESS_RELAYS: `0=127.0.0.1:${target.port}` }).catch(e => e as Error)
    // Port 0 is refused: a relay needs a real port, so take a free one
    expect(gw).toBeInstanceOf(Error)
    const free = await new Promise<number>((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)) }) })
    const relayed = await start({ NEXGILE_ENV: 'development', NEXGILE_EGRESS_RELAYS: `${free}=127.0.0.1:${target.port}` })
    expect(relayed.relayPorts).toEqual([free])
    const response = await fetch(`http://127.0.0.1:${free}/relayed`)
    expect(await response.text()).toBe('target /relayed')
  })
})
