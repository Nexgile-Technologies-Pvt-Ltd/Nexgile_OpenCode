/**
 * The cloud's check of an AI provider address (RUN-11 step 4). Browser-safe: no Node imports, so the web app's
 * provider setup (WEB-06) hides what the runner refuses with the same function, and the two never disagree.
 *
 * `checkCloudEndpointUrl(url)` answers `{ ok: true }` or the reason a runner cannot use the address:
 *
 * - `cloud.ai.url.invalid`: not a URL, longer than 2,048 characters, a user name or password in it (so no
 *   credential is ever stored or logged as part of an address), a query string or a fragment (no preset base
 *   URL has one);
 * - `cloud.ai.url.localAddress`: `localhost`, a name under `.localhost`, a loopback or unspecified address;
 * - `cloud.ai.url.privateAddress`: a private, carrier-grade NAT, link-local (the cloud metadata address
 *   `169.254.169.254` included), multicast, reserved or documentation address, the IPv6 equivalents (unique
 *   local, link-local, and IPv4 addresses inside IPv6 ones: `::ffff:10.0.0.1`, NAT64, 6to4), names under
 *   `.internal`, `.local` and `.home.arpa`, and a name of one label (an intranet name);
 * - `cloud.ai.url.notHttps`: a scheme other than `https:`;
 * - `cloud.ai.url.closedPort`, `cloud.ai.url.ipAddress`: another port than 80 and 443, or an IP address instead of a
 *   name. RUN-09's gateway lets no workspace reach either, and no admin can allow it.
 *
 * The address reasons come before the scheme, so `http://10.0.0.5:8000/v1` says why it can never work rather
 * than asking for https. The URL parser reads every IPv4 spelling (`2130706433`, `0x7f.1`, `127.1`) as the
 * dotted address first, so those are caught too.
 *
 * This is a usability check on the text: RUN-09's gateway enforces the address rules after DNS on every
 * connection, so a name that resolves to a public address now and a private one later is still refused there.
 *
 * `allowHosts` is for the local stack only: exact `host:port` entries (lower case, port required). A URL whose
 * host and port equal an entry skips the `notHttps`, `localAddress`, `privateAddress`, `closedPort` and
 * `ipAddress` refusals and nothing else. An entry with `*`, a range, a scheme or no port throws a `TypeError`. The web app passes it only in
 * development builds, the runner only when `NEXGILE_ENV` is `development` or `test` (`NEXGILE_DEV_ENDPOINT_HOSTS`).
 */

export type CloudEndpointUrlReason =
  | 'cloud.ai.url.notHttps'
  | 'cloud.ai.url.localAddress'
  | 'cloud.ai.url.privateAddress'
  | 'cloud.ai.url.closedPort'
  | 'cloud.ai.url.ipAddress'
  | 'cloud.ai.url.invalid'

export type CloudEndpointUrlCheck = { ok: true } | { ok: false; reasonKey: CloudEndpointUrlReason }

export interface CloudEndpointUrlOptions {
  /** Exact `host:port` entries of the local stack's endpoints (development and test only). */
  allowHosts?: readonly string[]
}

/** The longest address accepted. */
export const CLOUD_ENDPOINT_URL_MAX_LENGTH = 2048

/** The ports RUN-09's gateway lets a workspace reach. */
const OPEN_PORTS: ReadonlySet<string> = new Set(['80', '443'])

/** Names that are never public: the machine itself, and suffixes that name a private network. */
const LOCAL_NAME = /(^|\.)localhost$/
const PRIVATE_NAME_SUFFIX = /\.(internal|local|home\.arpa|localdomain)$/

function ipv4ToNumber(text: string): number | null {
  const parts = text.split('.')
  if (parts.length !== 4 || parts.some(part => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return null
  return parts.reduce((total, part) => total * 256 + Number(part), 0)
}

const v4 = (text: string) => ipv4ToNumber(text)!

/** [base, prefix] of IPv4 ranges a runner must not reach, split by the reason given. */
const V4_LOCAL: ReadonlyArray<readonly [number, number]> = [
  [v4('0.0.0.0'), 8], // "this" network, the unspecified address
  [v4('127.0.0.0'), 8], // loopback
]
const V4_PRIVATE: ReadonlyArray<readonly [number, number]> = [
  [v4('10.0.0.0'), 8],
  [v4('100.64.0.0'), 10], // carrier-grade NAT
  [v4('168.63.129.16'), 32], // what gives a machine on Azure its settings and certificates
  [v4('169.254.0.0'), 16], // link-local, the cloud metadata address
  [v4('172.16.0.0'), 12],
  [v4('192.0.0.0'), 24], // IETF protocol assignments
  [v4('192.0.2.0'), 24], // documentation
  [v4('192.88.99.0'), 24], // 6to4 relay
  [v4('192.168.0.0'), 16],
  [v4('198.18.0.0'), 15], // benchmarking
  [v4('198.51.100.0'), 24], // documentation
  [v4('203.0.113.0'), 24], // documentation
  [v4('224.0.0.0'), 4], // multicast
  [v4('240.0.0.0'), 4], // reserved and broadcast
]

function inV4(n: number, ranges: ReadonlyArray<readonly [number, number]>): boolean {
  return ranges.some(([base, prefix]) => Math.floor(n / 2 ** (32 - prefix)) === Math.floor(base / 2 ** (32 - prefix)))
}

type AddressClass = 'local' | 'private' | 'public'

function classifyV4(n: number): AddressClass {
  if (inV4(n, V4_LOCAL)) return 'local'
  if (inV4(n, V4_PRIVATE)) return 'private'
  return 'public'
}

/** IPv6 text (no brackets) to its 8 groups; an embedded dotted IPv4 tail is read too. Null if it is not IPv6. */
function ipv6Groups(text: string): number[] | null {
  let address = text.toLowerCase().replace(/%.*$/, '')
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(address)
  if (dotted) {
    const n = ipv4ToNumber(dotted[1]!)
    if (n === null) return null
    address = `${address.slice(0, -dotted[1]!.length)}${Math.floor(n / 65536).toString(16)}:${(n % 65536).toString(16)}`
  }
  const halves = address.split('::')
  if (halves.length > 2) return null
  const parse = (part: string) => (part === '' ? [] : part.split(':'))
  const head = parse(halves[0]!)
  const tail = halves.length === 2 ? parse(halves[1]!) : []
  if (![...head, ...tail].every(group => /^[0-9a-f]{1,4}$/.test(group))) return null
  const missing = 8 - head.length - tail.length
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null
  return [...head, ...Array(missing).fill('0'), ...tail].map(group => parseInt(group, 16))
}

function classifyV6(groups: number[]): AddressClass {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [number, number, number, number, number, number, number, number]
  const tailV4 = g6 * 65536 + g7
  const zeroUpTo = (n: number) => groups.slice(0, n).every(g => g === 0)
  if (zeroUpTo(7) && (g7 === 0 || g7 === 1)) return 'local' // :: and ::1
  if (zeroUpTo(5) && g5 === 0xffff) return classifyV4(tailV4) // IPv4-mapped
  if (zeroUpTo(6)) return classifyV4(tailV4) // IPv4-compatible (deprecated)
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return classifyV4(tailV4) // NAT64
  if (g0 === 0x2002) return classifyV4(g1 * 65536 + g2) // 6to4 carries its IPv4 address in groups 1 and 2
  if ((g0 & 0xfe00) === 0xfc00) return 'private' // unique local fc00::/7
  if ((g0 & 0xffc0) === 0xfe80) return 'private' // link-local fe80::/10
  if ((g0 & 0xffc0) === 0xfec0) return 'private' // site-local (deprecated) fec0::/10
  if ((g0 & 0xff00) === 0xff00) return 'private' // multicast
  if (g0 === 0x2001 && g1 === 0x0db8) return 'private' // documentation
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return 'private' // discard-only 100::/64
  return 'public'
}

/** Whether a host as `URL.hostname` gives it (IPv6 in brackets) names this machine, a private network or neither. */
function classifyHost(hostname: string): AddressClass {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  if (host.startsWith('[') && host.endsWith(']')) {
    const groups = ipv6Groups(host.slice(1, -1))
    return groups ? classifyV6(groups) : 'private'
  }
  const n = ipv4ToNumber(host)
  if (n !== null) return classifyV4(n)
  if (host === '' || LOCAL_NAME.test(host)) return 'local'
  if (PRIVATE_NAME_SUFFIX.test(host) || !host.includes('.')) return 'private'
  return 'public'
}

/** `URL.port` is empty for the scheme's default port. */
function portOf(url: URL): string {
  if (url.port) return url.port
  return url.protocol === 'https:' ? '443' : url.protocol === 'http:' ? '80' : ''
}

/** The `allowHosts` entries, checked: an entry that is not an exact lower-case `host:port` throws. */
export function parseAllowHosts(entries: readonly string[]): Set<string> {
  const out = new Set<string>()
  for (const entry of entries) {
    if (typeof entry !== 'string') throw new TypeError('allowHosts entries must be strings')
    const match = /^(\[[0-9a-f:.]+\]|[a-z0-9._-]+):(\d{1,5})$/.exec(entry)
    const port = match ? Number(match[2]) : 0
    if (!match || port < 1 || port > 65535 || entry.includes('*')) {
      throw new TypeError(`allowHosts entry ${JSON.stringify(entry)} must be an exact lower-case host:port`)
    }
    out.add(entry)
  }
  return out
}

/** Parses `url` as the runner would use it, or null when it is not a usable address (`cloud.ai.url.invalid`). */
function parseEndpoint(url: string): URL | null {
  if (typeof url !== 'string' || url.length === 0 || url.length > CLOUD_ENDPOINT_URL_MAX_LENGTH) return null
  if (url !== url.trim() || /[\u0000-\u001f\u007f\s]/.test(url)) return null
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.username || parsed.password || /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/i.test(url)) return null
  if (url.includes('?') || url.includes('#')) return null
  if (!parsed.hostname) return null
  return parsed
}

export function checkCloudEndpointUrl(url: string, opts: CloudEndpointUrlOptions = {}): CloudEndpointUrlCheck {
  const allowed = opts.allowHosts ? parseAllowHosts(opts.allowHosts) : new Set<string>()
  const parsed = parseEndpoint(url)
  if (!parsed) return { ok: false, reasonKey: 'cloud.ai.url.invalid' }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return { ok: false, reasonKey: 'cloud.ai.url.notHttps' }
  if (allowed.has(`${parsed.hostname.toLowerCase()}:${portOf(parsed)}`)) return { ok: true }
  const kind = classifyHost(parsed.hostname)
  if (kind === 'local') return { ok: false, reasonKey: 'cloud.ai.url.localAddress' }
  if (kind === 'private') return { ok: false, reasonKey: 'cloud.ai.url.privateAddress' }
  if (parsed.protocol !== 'https:') return { ok: false, reasonKey: 'cloud.ai.url.notHttps' }
  if (cloudAddressClass(parsed.hostname.replace(/^\[|\]$/g, '')) !== null) return { ok: false, reasonKey: 'cloud.ai.url.ipAddress' }
  if (!OPEN_PORTS.has(portOf(parsed))) return { ok: false, reasonKey: 'cloud.ai.url.closedPort' }
  return { ok: true }
}

/**
 * Whether an IP address (as DNS answers it, IPv6 without brackets) is one a runner must not reach: the same
 * ranges as above. For the runner's check after resolving a name; null when `address` is not an IP address.
 */
export function cloudAddressClass(address: string): 'local' | 'private' | 'public' | null {
  const n = ipv4ToNumber(address)
  if (n !== null) return classifyV4(n)
  const groups = ipv6Groups(address)
  return groups ? classifyV6(groups) : null
}

/** The host of an address that passed {@link checkCloudEndpointUrl}, lower case, IPv6 without brackets. */
export function cloudEndpointHost(url: string): string | null {
  const parsed = parseEndpoint(url)
  return parsed ? parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '') : null
}

/** The port of an address (443 or 80 when none is written). */
export function cloudEndpointPort(url: string): number | null {
  const parsed = parseEndpoint(url)
  const port = parsed ? Number(portOf(parsed)) : NaN
  return Number.isInteger(port) && port > 0 ? port : null
}
