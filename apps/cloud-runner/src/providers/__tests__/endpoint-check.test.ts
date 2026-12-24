/**
 * RUN-11 step 4: the runner's check of a provider address before any request with it leaves the runner. The text
 * rules are WEB-06's (`checkCloudEndpointUrl`), then the hosts the runner reaches directly, the name's DNS answers
 * (a name resolving to a metadata address is refused, an unresolved one is left to the gateway) and the gateway's
 * allow-list ("Ask an organisation admin to allow <host> ..."). `NEXGILE_DEV_ENDPOINT_HOSTS` entries skip it all.
 */
import { describe, expect, it } from 'bun:test'
import { parseAllowEntry, type AllowEntry } from '../../egress-allow-list.ts'
import {
  askAdminMessage,
  CLOSED_PORT_MESSAGE,
  endpointRefusal,
  gatewayAllowList,
  INVALID_ADDRESS_MESSAGE,
  IP_ADDRESS_MESSAGE,
  NOT_HTTPS_MESSAGE,
  NOT_REACHABLE_MESSAGE,
  type EndpointCheckOptions,
} from '../endpoint-check.ts'

const entries = (...texts: string[]): AllowEntry[] => texts.map(text => {
  const entry = parseAllowEntry(text)
  if ('problem' in entry) throw new Error(entry.problem)
  return entry
})

/** A check with no network: names resolve from `dns`, the allow-list is `allow`, nothing is reached directly. */
function offline(dns: Record<string, string[]> = {}, allow: AllowEntry[] = entries('api.example.com', '*.models.example.net', 'gateway.example.org:8443')): EndpointCheckOptions & { looked: string[] } {
  const looked: string[] = []
  return {
    looked,
    allowList: () => allow,
    directHosts: () => [],
    lookup: async host => {
      looked.push(host)
      const answer = dns[host]
      if (!answer) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND' })
      return answer
    },
  }
}

describe('endpointRefusal: the text of the address', () => {
  it('refuses what is not a usable https address, with the words WEB-06 uses', async () => {
    for (const url of ['', 'api.example.com', 'https://', 'https://user:pw@api.example.com', 'https://api.example.com/?key=1', 'https://api.example.com/#x', ` https://api.example.com`, `https://api.example.com/${'a'.repeat(2048)}`]) {
      const refused = await endpointRefusal(url, offline())
      expect(refused, url).toMatchObject({ reason: 'invalid', reasonKey: 'cloud.ai.url.invalid', message: INVALID_ADDRESS_MESSAGE })
    }
    expect(await endpointRefusal('http://api.example.com/v1', offline())).toEqual({ reason: 'not_https', reasonKey: 'cloud.ai.url.notHttps', message: NOT_HTTPS_MESSAGE, host: 'api.example.com' })
    expect(await endpointRefusal('ftp://api.example.com', offline())).toMatchObject({ reason: 'not_https' })
  })

  it('refuses local and private addresses in every spelling, before any lookup', async () => {
    const options = offline()
    const local = ['http://localhost:8080', 'https://127.0.0.1', 'https://[::1]/v1', 'https://0x7f000001', 'https://2130706433']
    const priv = ['https://10.0.0.5', 'https://192.168.1.1:8443', 'https://172.16.0.1', 'https://169.254.169.254/latest', 'https://[fd00:ec2::254]', 'https://[::ffff:a9fe:a9fe]', 'https://100.100.100.200', 'https://metadata.google.internal', 'https://printer.local']
    for (const url of local) expect(await endpointRefusal(url, options), url).toMatchObject({ reason: 'local_address', reasonKey: 'cloud.ai.url.localAddress', message: NOT_REACHABLE_MESSAGE })
    for (const url of priv) expect(await endpointRefusal(url, options), url).toMatchObject({ reason: 'private_address', reasonKey: 'cloud.ai.url.privateAddress', message: NOT_REACHABLE_MESSAGE })
    expect(options.looked).toEqual([])
  })

  it('names the host in the refusal (lower case, IPv6 without brackets)', async () => {
    expect((await endpointRefusal('https://[FD00:EC2::254]', offline()))?.host).toBe('fd00:ec2::254')
    expect((await endpointRefusal('http://API.Example.COM', offline()))?.host).toBe('api.example.com')
    expect((await endpointRefusal('not a url', offline()))?.host).toBeNull()
  })
})

describe('endpointRefusal: hosts the runner reaches without the gateway', () => {
  it('refuses the platform, JWKS and telemetry hosts and NO_PROXY entries as not reachable', async () => {
    const options = { ...offline({ 'platform.example.com': ['93.184.216.34'] }, entries('platform.example.com', 'api.example.com')), directHosts: () => ['platform.example.com', '.corp.example.com', 'otel.example.com:4318'] }
    expect(await endpointRefusal('https://platform.example.com/v1', options)).toEqual({ reason: 'direct_host', reasonKey: 'cloud.ai.url.privateAddress', message: NOT_REACHABLE_MESSAGE, host: 'platform.example.com' })
    expect(await endpointRefusal('https://llm.corp.example.com', options)).toMatchObject({ reason: 'direct_host' })
    expect(await endpointRefusal('https://otel.example.com', options)).toMatchObject({ reason: 'direct_host' })
    expect(await endpointRefusal('https://api.example.com', options)).toBeNull()
  })

  it('reads the process environment by default', async () => {
    const before = { NO_PROXY: process.env.NO_PROXY, no_proxy: process.env.no_proxy }
    // Deleted first: on Windows no_proxy and NO_PROXY are one variable (names are case-insensitive)
    delete process.env.no_proxy
    process.env.NO_PROXY = 'internal-llm.example.com'
    try {
      const { directHosts: _, ...rest } = offline()
      expect(await endpointRefusal('https://internal-llm.example.com', rest)).toMatchObject({ reason: 'direct_host' })
    } finally {
      for (const [key, value] of Object.entries(before)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  })
})

describe('endpointRefusal: what the name resolves to', () => {
  it('refuses a name that resolves to a metadata, private or local address', async () => {
    const options = offline({
      'evil.example.com': ['169.254.169.254'],
      'mixed.example.com': ['93.184.216.34', '10.0.0.1'],
      'v6.example.com': ['2606:4700::1', '::1'],
      'mapped.example.com': ['::ffff:192.168.0.1'],
      'api.example.com': ['93.184.216.34'],
    }, entries('evil.example.com', 'mixed.example.com', 'v6.example.com', 'mapped.example.com', 'api.example.com'))
    for (const host of ['evil.example.com', 'mixed.example.com', 'v6.example.com', 'mapped.example.com']) {
      expect(await endpointRefusal(`https://${host}/v1`, options), host).toEqual({ reason: 'private_address', reasonKey: 'cloud.ai.url.privateAddress', message: NOT_REACHABLE_MESSAGE, host })
    }
    expect(await endpointRefusal('https://api.example.com/v1', options)).toBeNull()
  })

  it('checks the DNS answer before the allow-list, so a listed name pointing inside is still not reachable', async () => {
    const options = offline({ 'api.example.com': ['169.254.169.254'] })
    expect(await endpointRefusal('https://api.example.com', options)).toMatchObject({ reason: 'private_address' })
  })

  it('leaves a name that does not resolve, or not in time, to the gateway (then the allow-list)', async () => {
    const options = offline()
    expect(await endpointRefusal('https://api.example.com', options)).toBeNull()
    expect(await endpointRefusal('https://nowhere.example.com', options)).toMatchObject({ reason: 'not_allowed' })
    expect(options.looked).toEqual(['api.example.com', 'nowhere.example.com'])

    const slow: EndpointCheckOptions = { ...offline(), lookup: () => new Promise(() => {}), lookupTimeoutMs: 20 }
    const started = Date.now()
    expect(await endpointRefusal('https://api.example.com', slow)).toBeNull()
    expect(Date.now() - started).toBeLessThan(1_000)
  })

  it('does not look up an IP address, and refuses a public one that is not on the list', async () => {
    const options = offline()
    expect(await endpointRefusal('https://93.184.216.34/v1', options)).toEqual({ reason: 'not_allowed', reasonKey: 'cloud.ai.url.ipAddress', message: IP_ADDRESS_MESSAGE, host: '93.184.216.34' })
    expect(options.looked).toEqual([])
  })
})

describe('endpointRefusal: the workspace allow-list', () => {
  it('lets through a host, a *.domain entry and a host:port entry, and asks an admin for anything else', async () => {
    const options = offline()
    expect(await endpointRefusal('https://api.example.com/v1/chat', options)).toBeNull()
    expect(await endpointRefusal('https://eu.models.example.net', options)).toBeNull()
    expect(await endpointRefusal('https://gateway.example.org:8443/openai', options)).toBeNull()
    expect(await endpointRefusal('https://other.example.com', options)).toEqual({
      reason: 'not_allowed',
      reasonKey: 'cloud.ai.url.notAllowed',
      message: 'Ask an organisation admin to allow other.example.com in Settings > Network access.',
      host: 'other.example.com',
    })
    // The domain itself is not under *.models.example.net, and a listed host's other port is not allowed
    expect(await endpointRefusal('https://models.example.net', options)).toMatchObject({ reason: 'not_allowed' })
    expect(await endpointRefusal('https://api.example.com:8443', options)).toMatchObject({ reason: 'not_allowed', reasonKey: 'cloud.ai.url.closedPort', message: CLOSED_PORT_MESSAGE })
    expect(await endpointRefusal('https://gateway.example.org', options)).toMatchObject({ reason: 'not_allowed' })
  })

  it('refuses everything when the list is empty (a list that could not be read lets nothing through)', async () => {
    expect(await endpointRefusal('https://api.anthropic.com', offline({}, []))).toMatchObject({ reason: 'not_allowed' })
  })
})

describe('gatewayAllowList', () => {
  it('is the gateway\'s starting list, the provider hosts and NEXGILE_EGRESS_ALLOWED_DOMAINS', () => {
    const list = gatewayAllowList({ NEXGILE_ENV: 'production', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'llm.acme.example, *.ai.acme.example' })
    const names = list.map(entry => `${entry.wildcard ? '*.' : ''}${entry.name}`)
    for (const name of ['api.anthropic.com', 'api.github.com', 'api.deepseek.com', 'api.openai.com', 'openrouter.ai', 'llm.acme.example', '*.ai.acme.example']) expect(names, name).toContain(name)
    expect(gatewayAllowList({ NEXGILE_ENV: 'production', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'llm.acme.example, *.ai.acme.example' })).toBe(list)
  })

  it('is empty when the variables do not parse, so nothing is let through', () => {
    expect(gatewayAllowList({ NEXGILE_ENV: 'production', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'https://llm.acme.example/v1' })).toEqual([])
    expect(gatewayAllowList({ NEXGILE_ENV: 'production', NEXGILE_EGRESS_ALLOWED_DOMAINS: '10.0.0.1' })).toEqual([])
    expect(gatewayAllowList({ NEXGILE_ENV: 'nowhere' })).toEqual([])
    expect(gatewayAllowList({ NEXGILE_ENV: 'production', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'host.docker.internal' })).toEqual([])
    expect(gatewayAllowList({ NEXGILE_ENV: 'development', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'host.docker.internal' }).some(entry => entry.name === 'host.docker.internal')).toBe(true)
  })

  it('is what endpointRefusal uses without an allowList option', async () => {
    const before = { NEXGILE_ENV: process.env.NEXGILE_ENV, NEXGILE_EGRESS_ALLOWED_DOMAINS: process.env.NEXGILE_EGRESS_ALLOWED_DOMAINS }
    process.env.NEXGILE_ENV = 'production'
    process.env.NEXGILE_EGRESS_ALLOWED_DOMAINS = 'llm.acme.example'
    try {
      const { allowList: _, ...rest } = offline({ 'api.deepseek.com': ['93.184.216.34'], 'llm.acme.example': ['93.184.216.35'] })
      expect(await endpointRefusal('https://api.deepseek.com', rest)).toBeNull()
      expect(await endpointRefusal('https://llm.acme.example/v1', rest)).toBeNull()
      expect(await endpointRefusal('https://llm.other.example', rest)).toMatchObject({ reason: 'not_allowed' })
    } finally {
      for (const [key, value] of Object.entries(before)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  })
})

describe('endpointRefusal: NEXGILE_DEV_ENDPOINT_HOSTS', () => {
  it('lets the local stack\'s fake model through on its exact host:port, and nothing else', async () => {
    const options = { ...offline(), devHosts: ['127.0.0.1:4120', 'host.docker.internal:4120'] }
    expect(await endpointRefusal('http://127.0.0.1:4120/v1', options)).toBeNull()
    expect(await endpointRefusal('http://host.docker.internal:4120', options)).toBeNull()
    expect(options.looked).toEqual([])
    expect(await endpointRefusal('http://127.0.0.1:4121/v1', options)).toMatchObject({ reason: 'local_address' })
    expect(await endpointRefusal('http://127.0.0.1/v1', options)).toMatchObject({ reason: 'local_address' })
    expect(await endpointRefusal('http://host.docker.internal:4121', options)).toMatchObject({ reason: 'private_address' })
    // A dev host never excuses a user name, a query or a fragment
    expect(await endpointRefusal('http://u:p@127.0.0.1:4120/v1', options)).toMatchObject({ reason: 'invalid' })
    expect(await endpointRefusal('http://127.0.0.1:4120/v1?x=1', options)).toMatchObject({ reason: 'invalid' })
  })
})
