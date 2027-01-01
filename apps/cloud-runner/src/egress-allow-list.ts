/**
 * The egress rules of RUN-09 step 3 (infra/runner/security/README.md, "Network"): the allow-list's entry
 * syntax, the addresses no connection may reach, and the two private-address exceptions.
 *
 * Pure and free of engine imports, so config.ts (which must not load `@nexgile/shared`) can check the
 * runner's own `NEXGILE_EGRESS_ALLOWED_DOMAINS` with the same rules the gateway applies.
 */
import { isIP } from 'node:net'
import { domainToASCII } from 'node:url'
import providerHostsFile from '../../../infra/runner/security/provider-hosts.json' with { type: 'json' }

/**
 * `DEFAULT_ALLOWED_DOMAINS` of packages/shared/src/sandbox/settings.ts (a test keeps the two equal), plus
 * the GitHub API and the Anthropic API. The other AI provider hosts are {@link PROVIDER_HOSTS} (RUN-11).
 */
export const GATEWAY_START_ALLOW_LIST: readonly string[] = [
  'registry.npmjs.org',
  'registry.yarnpkg.com',
  'pypi.org',
  'files.pythonhosted.org',
  'crates.io',
  'static.crates.io',
  'index.crates.io',
  'proxy.golang.org',
  'sum.golang.org',
  'github.com',
  '*.githubusercontent.com',
  'api.github.com',
  'api.anthropic.com',
]

/**
 * The AI provider hosts (RUN-11 step 3): every preset's public host, Azure and Foundry tenants (`*.` entries),
 * Bedrock and Vertex AI per region, and the hosts the sign-ins and the usage display call. Generated into
 * `infra/runner/security/provider-hosts.json` by `scripts/cloud-availability/provider-hosts.ts`; the gateway
 * allows them for every runner, after its starting list.
 */
export const PROVIDER_HOSTS: readonly string[] = Object.freeze([...providerHostsFile.hosts])

export const DEV_HOST = 'host.docker.internal'
/**
 * The ports of `host.docker.internal` that pass the address check in development when the allow-list names
 * that `host:port` (RUN-09 step 3, exception (a)): OPS-01's local `/mcp` (4100), platform-api's internal
 * listener (4101), fake GitHub (4110, and 4112 for `gh` over HTTPS), RUN-19's fake GitLab (4111), the fake
 * LLM (4120), WEB-16's fake OAuth MCP server (4130) and MCH-13's made-up clouds (4146). A constant, not configuration.
 */
export const DEV_HOST_PORTS: readonly number[] = [4100, 4101, 4110, 4111, 4112, 4120, 4130, 4146]
/** Those of them that an organisation opens with the bare name of the host: WEB-16's fake OAuth MCP server and MCH-13's made-up clouds. */
export const DEV_SERVICE_PORTS: readonly number[] = [4130, 4146]

export const ENVIRONMENTS = ['development', 'test', 'staging', 'production'] as const
export type EgressEnvironment = (typeof ENVIRONMENTS)[number]

export const DEV_HOST_ONLY_IN_DEVELOPMENT = 'host.docker.internal is allowed only in development'
export const PRIVATE_ALLOW_ONLY_STAGING = 'NEXGILE_EGRESS_PRIVATE_ALLOW is accepted only when NEXGILE_ENV is staging or development'

/** One allow-list entry: `host` (80 and 443), `*.domain` (any subdomain, not the domain) or either with `:port`. */
export interface AllowEntry {
  text: string
  /** The host, or the domain under `*.` */
  name: string
  wildcard: boolean
  /** null: 80 and 443 */
  port: number | null
}

const WEB_PORTS = [80, 443]
const LABEL = /^(?!-)[a-z0-9_-]{1,63}(?<!-)$/

/** A host name as the gateway compares it: lower case, no trailing dot, IDN in punycode; null if not a name. */
export function normalizeHostName(raw: string): string | null {
  let host = raw.trim().toLowerCase()
  if (host.endsWith('.')) host = host.slice(0, -1)
  if (!host || host.length > 253 || isIP(host.replace(/^\[|\]$/g, ''))) return null
  if (/[^\x21-\x7e]/.test(host)) {
    host = domainToASCII(host)
    if (!host) return null
  }
  const labels = host.split('.')
  if (!labels.every(label => LABEL.test(label))) return null
  // A last label of digits only is read as an IPv4 address by resolvers and URL parsers (2130706433, 0x7f.1)
  if (/^(\d+|0x[0-9a-f]*)$/.test(labels[labels.length - 1]!)) return null
  return host
}

function parsePort(text: string): number | null {
  if (!/^\d{1,5}$/.test(text)) return null
  const port = Number(text)
  return port >= 1 && port <= 65535 ? port : null
}

/** One entry, or the problem with it (the line names the entry). */
export function parseAllowEntry(raw: string): AllowEntry | { problem: string } {
  const text = raw.trim()
  const quoted = JSON.stringify(text)
  if (/[/?#@\\]/.test(text) || text.includes('://')) return { problem: `allow-list entry ${quoted} has a scheme or a path; give a host, *.domain or host:port` }
  if (/^\[[^\]]*\](?::\d*)?$/.test(text) || isIP(text) || isIP(text.replace(/:\d+$/, ''))) return { problem: `allow-list entry ${quoted} is an IP address; name a host` }
  const match = /^(\*\.)?([^:\s]+)(?::([^:]*))?$/.exec(text)
  if (!match) return { problem: `allow-list entry ${quoted} is not a host, *.domain or host:port` }
  const wildcard = Boolean(match[1])
  if (isIP(match[2]!)) return { problem: `allow-list entry ${quoted} is an IP address; name a host` }
  const name = normalizeHostName(match[2]!)
  if (!name) {
    return /^[\d.]+$|^0x/i.test(match[2]!)
      ? { problem: `allow-list entry ${quoted} is an IP address; name a host` }
      : { problem: `allow-list entry ${quoted} is not a host, *.domain or host:port` }
  }
  if (wildcard && !name.includes('.')) return { problem: `allow-list entry ${quoted} covers a whole top-level domain` }
  let port: number | null = null
  if (match[3] !== undefined) {
    port = parsePort(match[3])
    if (port === null) return { problem: `allow-list entry ${quoted} has a port outside 1 to 65535` }
  }
  return { text, name, wildcard, port }
}

export interface PrivateAllowEntry {
  host: string
  port: number
}

export interface EgressRules {
  environment: EgressEnvironment
  allow: AllowEntry[]
  privateAllow: PrivateAllowEntry[]
  /** MCH-9: on a customer's own machine, what its administrator says. Null everywhere else. */
  machine: MachineRules | null
}

/** MCH-9: the program on the machine sets these variables (apps/own-machine/src/egress.ts), never the platform. */
export interface MachineRules {
  /** `NEXGILE_EGRESS_MACHINE_ONLY`: a host has to stand here too, whatever the organisation allows. Null: this machine narrows nothing. */
  only: AllowEntry[] | null
  /** `NEXGILE_EGRESS_MACHINE_NETWORKS`: the parts of the company's network that a listed name may lead to. */
  networks: Network[]
  /** Of the gateway itself: the network of the containers on this machine, where nobody has business. */
  own: Network[]
}

/** `10.20.0.0/16`, or an IPv6 one. */
export interface Network {
  text: string
  groups: readonly number[]
  bits: number
}

/** The ranges that companies number their own networks from (RFC 1918, 4193 and 6598). Nothing else can be opened on a machine: not itself, not its neighbours on the cable, not a metadata service. */
const COMPANY_RANGES = ['10.0.0.0/8', '100.64.0.0/10', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7'] as const

/** An address as 8 groups of 16 bits; an IPv4 one in its mapped form. */
function groupsOf(address: string): number[] | null {
  const v4 = ipv4Number(address)
  if (v4 !== null) return [0, 0, 0, 0, 0, 0xffff, v4 >>> 16, v4 & 0xffff]
  return isIP(address) === 6 ? ipv6Groups(address) : null
}

export function parseNetwork(text: string): Network | null {
  const [address = '', bitsText = '', ...more] = text.trim().split('/')
  const groups = groupsOf(address)
  const width = isIP(address) === 4 ? 32 : 128
  if (!groups || more.length > 0 || !/^\d{1,3}$/.test(bitsText) || Number(bitsText) > width) return null
  return { text: text.trim().toLowerCase(), groups, bits: Number(bitsText) + 128 - width }
}

export function isInNetwork(address: string, { groups, bits }: Network): boolean {
  const given = groupsOf(address)
  if (!given) return false
  return given.every((group, i) => {
    const kept = Math.min(16, Math.max(0, bits - i * 16))
    const mask = (0xffff << (16 - kept)) & 0xffff
    return (group & mask) === (groups[i]! & mask)
  })
}

const COMPANY = COMPANY_RANGES.map(text => parseNetwork(text)!)

/** What an administrator of a machine wrote, and what is wrong with it. */
export function readMachineNetworks(texts: readonly string[]): { networks: Network[]; problems: string[] } {
  const networks: Network[] = []
  const problems: string[] = []
  for (const text of texts) {
    const network = parseNetwork(text)
    if (!network) problems.push(`${JSON.stringify(text)} is not a network such as 10.20.0.0/16`)
    else if (!COMPANY.some(range => range.bits <= network.bits && isInNetwork(network.text.split('/')[0]!, range))) problems.push(`${JSON.stringify(text)} is not inside a private range (${COMPANY_RANGES.join(', ')})`)
    else networks.push(network)
  }
  return { networks, problems }
}

function readMachineRules(env: Record<string, string | undefined>, problems: string[]): MachineRules | null {
  const names = ['NEXGILE_EGRESS_MACHINE_ONLY', 'NEXGILE_EGRESS_MACHINE_NETWORKS'] as const
  if (names.every(name => env[name] === undefined)) return null
  const [onlyTexts, networkTexts] = names.map(name => (env[name] ?? '').split(',').map(entry => entry.trim()).filter(Boolean)) as [string[], string[]]
  const only: AllowEntry[] = []
  for (const text of onlyTexts) {
    const entry = parseAllowEntry(text)
    if ('problem' in entry) problems.push(`NEXGILE_EGRESS_MACHINE_ONLY: ${entry.problem}`)
    else only.push(entry)
  }
  const { networks, problems: wrong } = readMachineNetworks(networkTexts)
  problems.push(...wrong.map(problem => `NEXGILE_EGRESS_MACHINE_NETWORKS: ${problem}`))
  return { only: env.NEXGILE_EGRESS_MACHINE_ONLY === undefined ? null : only, networks, own: [] }
}

/**
 * The gateway's rules from its environment, or every problem (each a line to print before exit 78).
 * `role: 'runner'` checks only what the runner itself reads (`NEXGILE_EGRESS_ALLOWED_DOMAINS`).
 * `NEXGILE_EGRESS_ONLY_LISTED=1` (the machine of a trial, HST-1): that list is all there is, without the starting list and the provider hosts.
 */
export function readEgressRules(env: Record<string, string | undefined>, role: 'gateway' | 'runner' = 'gateway'): { rules?: EgressRules; problems: string[] } {
  const problems: string[] = []
  const envRaw = env.NEXGILE_ENV?.trim() || 'development'
  const environment = (ENVIRONMENTS as readonly string[]).includes(envRaw) ? envRaw as EgressEnvironment : undefined
  if (!environment) problems.push(`NEXGILE_ENV must be one of ${ENVIRONMENTS.join(', ')}`)

  const allow: AllowEntry[] = []
  const extra = (env.NEXGILE_EGRESS_ALLOWED_DOMAINS ?? '').split(',').map(entry => entry.trim()).filter(Boolean)
  const seen = new Set<string>()
  const only = env.NEXGILE_EGRESS_ONLY_LISTED?.trim() ?? ''
  if (only !== '' && only !== '0' && only !== '1') problems.push('NEXGILE_EGRESS_ONLY_LISTED must be 0 or 1')
  for (const text of role === 'gateway' && only !== '1' ? [...GATEWAY_START_ALLOW_LIST, ...PROVIDER_HOSTS, ...extra] : extra) {
    const entry = parseAllowEntry(text)
    if ('problem' in entry) {
      // The gateway names the entry (RUN-09); the runner names only the variable, as all its config lines do
      const line = role === 'gateway' ? entry.problem : entry.problem.replace(`allow-list entry ${JSON.stringify(text)}`, 'an allow-list entry')
      if (!problems.includes(`NEXGILE_EGRESS_ALLOWED_DOMAINS: ${line}`)) problems.push(`NEXGILE_EGRESS_ALLOWED_DOMAINS: ${line}`)
      continue
    }
    if (entry.name === DEV_HOST && environment && environment !== 'development') {
      if (!problems.includes(DEV_HOST_ONLY_IN_DEVELOPMENT)) problems.push(DEV_HOST_ONLY_IN_DEVELOPMENT)
      continue
    }
    const key = `${entry.wildcard ? '*.' : ''}${entry.name}:${entry.port ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    allow.push(entry)
  }

  const privateAllow: PrivateAllowEntry[] = []
  if (role === 'gateway') {
    const raw = (env.NEXGILE_EGRESS_PRIVATE_ALLOW ?? '').split(',').map(entry => entry.trim()).filter(Boolean)
    if (raw.length && (environment === 'test' || environment === 'production')) problems.push(PRIVATE_ALLOW_ONLY_STAGING)
    else {
      for (const text of raw) {
        const match = /^(?:\[([^\]]+)\]|([^:\s]+)):(\d{1,5})$/.exec(text)
        const port = match ? parsePort(match[3]!) : null
        const rawHost = match ? (match[1] ?? match[2]!) : ''
        const host = isIP(rawHost) ? rawHost.toLowerCase() : normalizeHostName(rawHost)
        if (!match || port === null || !host) {
          problems.push(`NEXGILE_EGRESS_PRIVATE_ALLOW: entry ${JSON.stringify(text)} is not host:port`)
          continue
        }
        privateAllow.push({ host, port })
      }
    }
  }
  const machine = role === 'gateway' ? readMachineRules(env, problems) : null
  if (problems.length || !environment) return { problems }
  return { rules: { environment, allow, privateAllow, machine }, problems }
}

export type AllowListAnswer = 'allowed' | 'not_allowed' | 'port'

/** Whether host:port is on the list; `port` when the host is but that port is not (the decision's reason). */
export function allowListAnswer(allow: readonly AllowEntry[], rawHost: string, port: number): AllowListAnswer {
  const host = normalizeHostName(rawHost)
  if (!host) return 'not_allowed'
  let hostListed = false
  for (const entry of allow) {
    const matches = entry.wildcard ? host.endsWith(`.${entry.name}`) : host === entry.name
    if (!matches) continue
    hostListed = true
    if (entry.port === null ? WEB_PORTS.includes(port) : entry.port === port) return 'allowed'
  }
  return hostListed ? 'port' : 'not_allowed'
}

/** What the gateway says of host:port: the organisation's list, and on a customer's own machine that one's list, which only takes away (`machine_list`). */
export function gatewayAnswer(rules: Pick<EgressRules, 'allow' | 'machine'>, host: string, port: number): AllowListAnswer | 'machine_list' {
  const answer = allowListAnswer(rules.allow, host, port)
  return answer === 'allowed' && rules.machine?.only && allowListAnswer(rules.machine.only, host, port) !== 'allowed' ? 'machine_list' : answer
}

/**
 * Why the gateway refuses an address, for the words a person reads. `host`: the organisation can allow it in Settings >
 * Network access. It cannot allow the other two: an entry there names a host (never an IP `address`) and opens its
 * ports 80 and 443 only (another `port`).
 */
export type HostRefusal = 'host' | 'port' | 'address'

/** {@link HostRefusal} of host:port; null when the gateway lets it through. */
export function hostRefusal(allow: readonly AllowEntry[], host: string, port: number): HostRefusal | null {
  if (allowListAnswer(allow, host, port) === 'allowed') return null
  if (WEB_PORTS.includes(port)) return 'host'
  // The local stack opens its own servers' ports with the bare name (`developmentSourceHosts` in platform-api)
  return normalizeHostName(host) === DEV_HOST && DEV_SERVICE_PORTS.includes(port) ? 'host' : 'port'
}

/**
 * Cloud metadata services: AWS (IPv4 and IPv6), ECS and EKS credentials, GCP (IPv4 and IPv6), Azure and Oracle (169.254.169.254), Alibaba. Azure's
 * 168.63.129.16 is a public address that only its own machines reach: it gives a machine its settings and certificates.
 */
export const METADATA_ADDRESSES: readonly string[] = [
  '169.254.169.254', '169.254.170.2', '169.254.170.23', '100.100.100.200', '168.63.129.16', 'fd00:ec2::254', 'fd00:ec2::23', 'fd20:ce::254',
]

function ipv4Number(address: string): number | null {
  const parts = address.split('.')
  if (parts.length !== 4 || parts.some(part => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return null
  return parts.reduce((total, part) => total * 256 + Number(part), 0)
}

/** IPv6 text to its 8 groups (an embedded dotted IPv4 tail included); null if it is not IPv6. */
function ipv6Groups(address: string): number[] | null {
  let text = address.toLowerCase().replace(/%.*$/, '')
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(text)
  if (dotted) {
    const v4 = ipv4Number(dotted[1]!)
    if (v4 === null) return null
    text = `${text.slice(0, -dotted[1]!.length)}${(v4 >>> 16).toString(16)}:${(v4 & 0xffff).toString(16)}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const head = halves[0] ? halves[0].split(':') : []
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const missing = 8 - head.length - tail.length
  if (halves.length === 1 ? head.length !== 8 : missing < 1) return null
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...tail]
  if (!groups.every(group => /^[0-9a-f]{1,4}$/.test(group))) return null
  return groups.map(group => parseInt(group, 16))
}

const V4_PRIVATE: Array<[string, number]> = [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, with the metadata address
  ['172.16.0.0', 12],
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.168.0.0', 16],
  ['198.18.0.0', 15], // benchmarking
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, and 255.255.255.255
]

function inV4(value: number, [base, bits]: [string, number]): boolean {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0
  return ((value & mask) >>> 0) === ((ipv4Number(base)! & mask) >>> 0)
}

function classifyV4(value: number): 'private_address' | 'metadata' | null {
  const text = [24, 16, 8, 0].map(shift => (value >>> shift) & 255).join('.')
  if (METADATA_ADDRESSES.includes(text)) return 'metadata'
  return V4_PRIVATE.some(range => inV4(value, range)) ? 'private_address' : null
}

/**
 * Why no connection may go to this address (`metadata`, `private_address`), or null for a public one.
 * IPv6 forms that carry an IPv4 address (mapped, compatible, NAT64, 6to4) are judged by that address.
 * Anything that is not an IP address is refused.
 */
export function addressRefusal(address: string): 'private_address' | 'metadata' | null {
  const family = isIP(address)
  if (family === 4) return classifyV4(ipv4Number(address)!)
  if (family !== 6) return 'private_address'
  const groups = ipv6Groups(address)
  if (!groups) return 'private_address'
  const canonical = groups.map(group => group.toString(16)).join(':')
  if (METADATA_ADDRESSES.some(meta => isIP(meta) === 6 && ipv6Groups(meta)!.map(g => g.toString(16)).join(':') === canonical)) return 'metadata'
  const embedded = (high: number, low: number) => ((high << 16) >>> 0) + low
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [number, number, number, number, number, number, number, number]
  // :: and ::1
  if (groups.slice(0, 7).every(group => group === 0) && g7 <= 1) return 'private_address'
  // ::ffff:a.b.c.d (mapped) and ::a.b.c.d (compatible)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && (g5 === 0xffff || g5 === 0)) return classifyV4(embedded(g6, g7)) ?? (g5 === 0 ? 'private_address' : null)
  // ::ffff:0:a.b.c.d (SIIT)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) return classifyV4(embedded(g6, g7))
  // 64:ff9b::/96 (NAT64) carries an IPv4 address; 64:ff9b:1::/48 is local-use
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return classifyV4(embedded(g6, g7))
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 1) return 'private_address'
  // 2002::/16 (6to4) carries an IPv4 address in its next 32 bits
  if (g0 === 0x2002) return classifyV4(embedded(g1, g2))
  if ((g0 & 0xfe00) === 0xfc00) return 'private_address' // fc00::/7, unique local (fd00::/8 among it)
  if ((g0 & 0xffc0) === 0xfe80) return 'private_address' // fe80::/10, link-local
  if ((g0 & 0xffc0) === 0xfec0) return 'private_address' // fec0::/10, old site-local
  if ((g0 & 0xff00) === 0xff00) return 'private_address' // multicast
  if (g0 === 0x100 && g1 === 0 && g2 === 0 && g3 === 0) return 'private_address' // 100::/64, discard
  return null
}

/**
 * The gateway's address check: the reason to refuse `address` (resolved from `host`, for `port`), or null.
 * The exceptions never let a metadata address through.
 */
export function gatewayAddressRefusal(rules: EgressRules, address: string, rawHost: string, port: number): string | null {
  const refusal = addressRefusal(address)
  if (refusal !== 'private_address') return refusal
  const host = normalizeHostName(rawHost) ?? rawHost.toLowerCase()
  if (rules.environment === 'development' && host === DEV_HOST && DEV_HOST_PORTS.includes(port)
    && rules.allow.some(entry => !entry.wildcard && entry.name === DEV_HOST && entry.port === port)) return null
  if ((rules.environment === 'staging' || rules.environment === 'development')
    && rules.privateAllow.some(entry => entry.port === port && (entry.host === host || entry.host === address.toLowerCase()))) return null
  return isNear(rules, address) ? null : refusal
}

/** MCH-9: an address of the company's network that its administrator opened on this machine. */
export function isNear({ machine }: Pick<EgressRules, 'machine'>, address: string): boolean {
  const isIn = (networks: readonly Network[]) => networks.some(network => isInNetwork(address, network))
  return machine !== null && addressRefusal(address) === 'private_address' && isIn(machine.networks) && isIn(COMPANY) && !isIn(machine.own)
}
