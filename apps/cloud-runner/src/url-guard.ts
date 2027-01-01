/**
 * The composer's `#url` on a runner (follow-up to RUN-10): fetch public web pages only.
 *
 * On the desktop `#url` fetches any address, local ones included, because the person typed the link on
 * their own machine (`packages/server-core/src/services/chat-context/url.ts`). On a runner the fetch
 * comes from the runner's network, which can reach its own health port, platform-api's internal
 * listener and whatever else its network allows. So the runner resolves `#url` itself, with a fetch
 * that checks every address before it is requested, the first one and each redirect (followed by hand,
 * at most 5), and refuses:
 *
 * - a scheme other than `http` and `https`;
 * - `localhost` and names under `.localhost`, and `metadata.google.internal`;
 * - the hosts the runner reaches without its egress gateway: the platform URL, the JWKS URL, the
 *   OpenTelemetry endpoint and every `NO_PROXY` entry (RUN-09 step 3);
 * - an address, typed or resolved, that is not public: loopback, RFC 1918, carrier-grade NAT,
 *   link-local (the cloud metadata address), multicast, reserved and documentation ranges, and the
 *   IPv6 equivalents, including IPv4 addresses inside IPv6 ones (`::ffff:127.0.0.1`, NAT64, 6to4).
 *
 * A name that does not resolve here is left to the proxy when one applies (RUN-09's gateway resolves
 * names itself and refuses private addresses); without a proxy it is refused. A name whose DNS answer
 * changes between the check and the fetch (DNS rebinding) is not caught here when no proxy applies:
 * this is defense in depth, and RUN-09's network rules are the boundary.
 */
import { lookup as dnsLookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { resolveUrlContext } from '@nexgile/server-core/services/chat-context'
import type { ChatContextResolveResult } from '@nexgile/shared/protocol'
import type { ChannelOverride } from './channel-guard.ts'
import { logEvent } from './log.ts'

export type UrlRefusal = 'scheme' | 'local_name' | 'direct_host' | 'private_address' | 'unresolved'

const REFUSAL_TEXT: Record<UrlRefusal, string> = {
  scheme: 'only http and https links',
  local_name: 'it names this machine',
  direct_host: 'it is one of the runner\'s own platform hosts',
  private_address: 'it is a local or private address',
  unresolved: 'the name does not resolve',
}

/** The words a refused `#url` answers with. */
export function urlRefusalMessage(reason: UrlRefusal): string {
  return `in the cloud, #url fetches public web pages only (${REFUSAL_TEXT[reason]})`
}

// ---------------------------------------------------------------------------
// Addresses
// ---------------------------------------------------------------------------

function ipv4ToNumber(ip: string): number | null {
  const parts = ip.split('.')
  if (parts.length !== 4 || !parts.every(p => /^\d{1,3}$/.test(p))) return null
  const octets = parts.map(Number)
  if (octets.some(o => o > 255)) return null
  return ((octets[0]! << 24) >>> 0) + (octets[1]! << 16) + (octets[2]! << 8) + octets[3]!
}

/** IPv4 ranges that are not public (IANA special-purpose registry, the parts a fetch must not reach). */
const V4_RANGES: ReadonlyArray<readonly [string, number]> = [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['168.63.129.16', 32], // what gives a machine on Azure its settings and certificates
  ['169.254.0.0', 16], // link-local, the cloud metadata address
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relay
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved and broadcast
]
const V4_PARSED = V4_RANGES.map(([base, prefix]) => [ipv4ToNumber(base)!, prefix] as const)

function inV4Range(n: number, base: number, prefix: number): boolean {
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0
  return ((n & mask) >>> 0) === ((base & mask) >>> 0)
}

function isLocalV4(n: number): boolean {
  return V4_PARSED.some(([base, prefix]) => inV4Range(n, base, prefix))
}

/** An IPv6 address as a 128-bit number (a zone id is dropped, a trailing dotted IPv4 is read). */
export function ipv6ToBigInt(ip: string): bigint | null {
  let text = ip.split('%')[0]!.toLowerCase()
  const lastColon = text.lastIndexOf(':')
  if (lastColon < 0) return null
  const last = text.slice(lastColon + 1)
  if (last.includes('.')) {
    const v4 = ipv4ToNumber(last)
    if (v4 === null) return null
    text = `${text.slice(0, lastColon + 1)}${(v4 >>> 16).toString(16)}:${(v4 & 0xffff).toString(16)}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const head = halves[0] ? halves[0].split(':') : []
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  let groups = head
  if (halves.length === 2) {
    const missing = 8 - head.length - tail.length
    if (missing < 1) return null
    groups = [...head, ...Array<string>(missing).fill('0'), ...tail]
  }
  if (groups.length !== 8) return null
  let n = 0n
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null
    n = (n << 16n) | BigInt(Number.parseInt(group, 16))
  }
  return n
}

const v6 = (text: string): bigint => ipv6ToBigInt(text)!
const inV6Range = (n: bigint, base: bigint, prefix: number): boolean => (n >> BigInt(128 - prefix)) === (base >> BigInt(128 - prefix))

/** IPv6 ranges that are not public. */
const V6_RANGES: ReadonlyArray<readonly [bigint, number]> = [
  [v6('::'), 128], // unspecified
  [v6('::1'), 128], // loopback
  [v6('100::'), 64], // discard
  [v6('2001:db8::'), 32], // documentation
  [v6('64:ff9b:1::'), 48], // local-use NAT64
  [v6('fc00::'), 7], // unique local
  [v6('fe80::'), 10], // link-local
  [v6('fec0::'), 10], // site-local (deprecated)
  [v6('ff00::'), 8], // multicast
]

/** IPv6 ranges that carry an IPv4 address: the range, its prefix, and where the IPv4 bits start from the right. */
const V6_EMBEDDING: ReadonlyArray<readonly [bigint, number, number]> = [
  [v6('::ffff:0:0'), 96, 0], // IPv4-mapped
  [v6('::'), 96, 0], // IPv4-compatible (deprecated)
  [v6('::ffff:0:0:0'), 96, 0], // IPv4-translated
  [v6('64:ff9b::'), 96, 0], // NAT64
  [v6('2002::'), 16, 80], // 6to4
]

function isLocalV6(n: bigint): boolean {
  if (V6_RANGES.some(([base, prefix]) => inV6Range(n, base, prefix))) return true
  for (const [base, prefix, shift] of V6_EMBEDDING) {
    if (inV6Range(n, base, prefix) && isLocalV4(Number((n >> BigInt(shift)) & 0xffffffffn))) return true
  }
  return false
}

/** Whether an IP address is not a public one. Anything that is not an IP address counts as local. */
export function isLocalAddress(ip: string): boolean {
  const bare = ip.replace(/^\[|\]$/g, '').split('%')[0]!
  const kind = isIP(bare)
  if (kind === 4) return isLocalV4(ipv4ToNumber(bare)!)
  if (kind === 6) {
    const n = ipv6ToBigInt(bare)
    return n === null || isLocalV6(n)
  }
  return true
}

// ---------------------------------------------------------------------------
// Hosts
// ---------------------------------------------------------------------------

function hostOf(value: string | undefined): string | null {
  if (!value) return null
  try {
    return normalizeHost(new URL(value).hostname)
  } catch {
    return null
  }
}

function normalizeHost(host: string): string {
  return host.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '')
}

/**
 * Whether `host` matches one `NO_PROXY`-style entry: `host`, `host:port`, `.domain` and `*.domain`
 * (the domain and every name under it, as curl reads them), an IP address, or an IPv4 CIDR.
 * `*` (no proxy for anything) matches nothing here.
 */
export function matchesHostEntry(host: string, rawEntry: string): boolean {
  let entry = rawEntry.trim().toLowerCase()
  if (!entry || entry === '*') return false
  if (entry.startsWith('[')) entry = entry.slice(1, entry.indexOf(']') > 0 ? entry.indexOf(']') : undefined)
  else if (!entry.includes('/') && /^[^:]+:\d+$/.test(entry)) entry = entry.slice(0, entry.lastIndexOf(':'))
  entry = entry.replace(/\.$/, '')
  if (entry.includes('/')) {
    const [base, bits] = entry.split('/')
    const n = ipv4ToNumber(host)
    const baseN = ipv4ToNumber(base ?? '')
    const prefix = Number(bits)
    return n !== null && baseN !== null && Number.isInteger(prefix) && prefix >= 0 && prefix <= 32 && inV4Range(n, baseN, prefix)
  }
  if (entry.startsWith('*.')) entry = entry.slice(1)
  const domain = entry.startsWith('.') ? entry.slice(1) : entry
  if (!domain) return false
  return host === domain || host.endsWith(`.${domain}`)
}

/** The hosts this runner reaches without its egress gateway: its platform hosts and every `NO_PROXY` entry. */
export function directHostEntries(env: NodeJS.ProcessEnv = process.env): string[] {
  const platform = [env.NEXGILE_PLATFORM_URL, env.NEXGILE_RUNNER_JWKS_URL, env.NEXGILE_RUNNER_OTLP_ENDPOINT].map(hostOf).filter((h): h is string => !!h)
  const noProxy = `${env.NO_PROXY ?? ''},${env.no_proxy ?? ''}`.split(',').map(e => e.trim()).filter(Boolean)
  return [...new Set([...platform, ...noProxy])]
}

/** Whether a request for this URL goes through a proxy (Bun's fetch reads these variables). */
export function proxiedByEnv(url: URL, env: NodeJS.ProcessEnv = process.env): boolean {
  const proxy = url.protocol === 'https:' ? (env.HTTPS_PROXY ?? env.https_proxy) : (env.HTTP_PROXY ?? env.http_proxy)
  return !!proxy?.trim()
}

export interface UrlGuardOptions {
  /** Every address a name resolves to. Default: `dns.lookup` with `all: true`. */
  lookup?: (host: string) => Promise<string[]>
  /** `NO_PROXY`-style entries refused by name. Default: `directHostEntries()`, read at each check. */
  directHosts?: () => readonly string[]
  /** Whether a proxy applies to the URL. Default: `proxiedByEnv`. */
  proxied?: (url: URL) => boolean
}

const defaultLookup = async (host: string): Promise<string[]> => (await dnsLookup(host, { all: true, verbatim: true })).map(a => a.address)

/** Why a URL may not be fetched from the runner, or null when it may. */
export async function urlRefusal(url: URL, options: UrlGuardOptions = {}): Promise<UrlRefusal | null> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'scheme'
  const host = normalizeHost(url.hostname)
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host === 'metadata.google.internal') return 'local_name'
  const direct = (options.directHosts ?? directHostEntries)()
  if (direct.some(entry => matchesHostEntry(host, entry))) return 'direct_host'
  if (isIP(host)) return isLocalAddress(host) ? 'private_address' : null
  let addresses: string[]
  try {
    addresses = await (options.lookup ?? defaultLookup)(host)
  } catch {
    addresses = []
  }
  if (addresses.length === 0) return (options.proxied ?? proxiedByEnv)(url) ? null : 'unresolved'
  return addresses.some(isLocalAddress) ? 'private_address' : null
}

// ---------------------------------------------------------------------------
// The fetch and the override
// ---------------------------------------------------------------------------

export const MAX_URL_REDIRECTS = 5
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

export class UrlRefusedError extends Error {
  constructor(readonly reason: UrlRefusal) {
    super(urlRefusalMessage(reason))
    this.name = 'UrlRefusedError'
  }
}

/**
 * A fetch that checks every address before requesting it and follows redirects itself, checking each
 * one (`redirect` in `init` is ignored). Throws `UrlRefusedError` for a refused address.
 */
export function guardedFetch(options: UrlGuardOptions & { fetchImpl?: typeof fetch; maxRedirects?: number } = {}): typeof fetch {
  const base = options.fetchImpl ?? fetch
  const maxRedirects = options.maxRedirects ?? MAX_URL_REDIRECTS
  const run = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    let current = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
    for (let hop = 0; ; hop++) {
      const refusal = await urlRefusal(current, options)
      if (refusal) throw new UrlRefusedError(refusal)
      const response = await base(current.toString(), { ...init, redirect: 'manual' })
      const location = REDIRECT_STATUSES.has(response.status) ? response.headers.get('location') : null
      if (!location) return response
      await response.body?.cancel().catch(() => {})
      if (hop >= maxRedirects) throw new Error(`more than ${maxRedirects} redirects`)
      current = new URL(location, current)
    }
  }
  return Object.assign(run, { preconnect: () => {} }) as unknown as typeof fetch
}

/**
 * `chatContext:resolve` with `provider: 'url'`: resolved by the runner with `guardedFetch`; every other
 * provider goes to core's handler. A refusal answers `{ ok: false, error }` like any `#url` failure and
 * logs `rpc.url_refused` (the reason and `principal.sub`, never the link).
 */
export function urlContextOverride(options: UrlGuardOptions & { fetchImpl?: typeof fetch } = {}): ChannelOverride {
  return core => async (ctx, request: unknown, ...rest: unknown[]) => {
    const fields = request && typeof request === 'object' ? request as Record<string, unknown> : {}
    if (fields.provider !== 'url') return core(ctx, request, ...rest)
    const doFetch = guardedFetch(options)
    let refused: UrlRefusal | null = null
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      try {
        return await doFetch(input, init)
      } catch (error) {
        if (error instanceof UrlRefusedError) refused = error.reason
        throw error
      }
    }) as unknown as typeof fetch
    try {
      const item = await resolveUrlContext(typeof fields.argument === 'string' ? fields.argument : undefined, { fetchImpl })
      return { ok: true, item } satisfies ChatContextResolveResult
    } catch (error) {
      if (refused) logEvent('rpc.url_refused', { reason: refused, sub: ctx.principal?.sub ?? null }, 'warn')
      return { ok: false, error: error instanceof Error ? error.message : String(error) } satisfies ChatContextResolveResult
    }
  }
}
