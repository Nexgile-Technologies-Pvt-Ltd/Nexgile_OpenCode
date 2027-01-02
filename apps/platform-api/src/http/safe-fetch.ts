/**
 * The one helper for every outbound call to a host a customer gave (PLT-06 step 2; HND-06's and PLT-18's calls use it
 * too): a self-managed GitLab, a Git server, an identity provider.
 *
 * - `https:` only, and no user name or password in the URL.
 * - The host is resolved (`addressesOfName`, in no thread that other calls wait for, or the IP literal itself), and the call is
 *   refused when **any** address is loopback, private (RFC 1918), carrier-grade NAT (100.64.0.0/10), link-local
 *   (169.254.0.0/16, the metadata address included), Azure's 168.63.129.16, unspecified, multicast or reserved, an IPv6 unique-local,
 *   link-local, loopback or multicast address, or an IPv6 address that carries one of these (mapped, NAT64, 6to4), unless it is inside one of
 *   `allowAddresses` (CIDRs; `PLATFORM_ALLOW_PRIVATE_GIT_HOSTS` for single-tenant deployments), or of those that the installation allows for calls of this
 *   kind (`out`; `PLATFORM_ALLOW_PRIVATE_DATA_HOSTS` for the programs that people connect, CTL-10).
 * - Redirects are refused (`redirect: 'manual'`) unless the caller allows up to `maxRedirects` of them (HND-06's client
 *   metadata documents allow 3; PLT-06 and PLT-18 allow none). Each hop's URL goes through the same checks, its host
 *   is resolved and checked again, and a hop to another origin drops `Authorization`, `Cookie` and the caller's
 *   `sensitiveHeaders`. A 303, or a 301 or 302 after a POST, continues as a GET without the body; 307 and 308 keep the
 *   method and body (as the Fetch standard does).
 * - The call is given up after `timeoutMs` (10 s) for all hops together, the look-ups of their names included, and the body is read with a cap of `maxBytes`
 *   (5 MiB), or not at all with `readBody: false` (SAG-04's webhooks keep the status code only). With `stream: true`
 *   (SRC-4: files of a document system) an answer with a 2xx status keeps its body as a stream for the caller, who caps
 *   it; `timeoutMs` then ends with the headers, and the caller's `signal` ends the body.
 *
 * In an installation whose network knows no name outside (`PLATFORM_PROXY_RESOLVES`, CTL-10) a name that is not found goes to the company's proxy as it is,
 * which looks it up. A name that is found is checked as always.
 *
 * Each call says to whom it goes (`out`), and is refused while the installation keeps that kind closed (CTL-10).
 *
 * A refusal is `SafeFetchError` with a `reason` (and the refused `range` for an address), never the response.
 *
 * The connection goes to the addresses that were checked (`pinned`), and the certificate still has to be that of the name. So a name that leads
 * elsewhere a moment later changes nothing (DNS rebinding, which the egress policy of OPS-02 closes too, docs/cloud/git-hosts.md), and `fetch` looks no
 * name up by itself: it would do so in the few threads that all calls of the process share (name-addresses.ts).
 */
import { BlockList, isIP } from 'node:net'
import type { OutgoingKind } from '@nexgile/platform-client'
import { allowedInside, isClosed, proxyResolves, tellHeldBack } from '../modules/installation/gate.ts'
import { heldBack } from '../modules/installation/held-back.ts'
import { addressesOfName, firstToConnect } from './name-addresses.ts'

export const SAFE_FETCH_TIMEOUT_MS = 10_000
export const SAFE_FETCH_MAX_BYTES = 5 * 1024 * 1024
/** Most redirects a caller may allow. */
export const SAFE_FETCH_MAX_REDIRECTS = 5

export type SafeFetchReason = 'scheme' | 'userinfo' | 'invalid_url' | 'host_not_allowed' | 'address_blocked' | 'dns_failed' | 'timeout' | 'redirect' | 'too_large' | 'network' | 'closed'

export class SafeFetchError extends Error {
  override readonly name = 'SafeFetchError'
  constructor(
    readonly reason: SafeFetchReason,
    message: string,
    /** The blocked range (`address_blocked`), the redirect status (`redirect`), the kind (`closed`) or what the network here had against it (`network`); never a token or a body. */
    readonly detail?: string,
  ) {
    super(message)
  }
}

export interface SafeFetchOptions {
  /** To whom it goes (CTL-10, modules/installation/outgoing.ts): refused with `closed` while this installation lets nothing out to them. */
  out: OutgoingKind
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD'
  headers?: Record<string, string>
  /** Header names (any case) also dropped on a hop to another origin, as `Authorization` and `Cookie` are. */
  sensitiveHeaders?: readonly string[]
  body?: string | Uint8Array
  timeoutMs?: number
  maxBytes?: number
  /** false: the answer's body is not read (an empty `body`); only its status and headers count. Default true. */
  readBody?: boolean
  /** true: the body of a 2xx answer comes as `stream`, without a cap and without `timeoutMs`; `signal` ends it. */
  stream?: boolean
  /** Redirects followed, each checked like the first URL: 0 (the default) refuses every redirect; at most 5. */
  maxRedirects?: number
  /**
   * Connects to the addresses that were checked, not to what the name says a moment later: always, but with a `fetch` of the caller's own, which has to
   * ask for it. Behind a proxy (`HTTPS_PROXY`) the proxy looks the name up, so there the call is made by its name.
   */
  pinned?: boolean
  /** true: a redirect is the answer itself, with its `Location`, and nothing is followed (BLD-7: whether a repository has another name now). */
  answerRedirect?: boolean
  /** A further check of the host name (lower case, no port). */
  allowHost?: (host: string) => boolean
  /** The addresses of a host name (tests); `addressesOfName` by default. */
  resolve?: (host: string) => Promise<readonly string[]>
  /** CIDRs whose addresses are allowed although they are in a refused range. */
  allowAddresses?: readonly string[]
  /** The fetch to use (tests: a TLS fake with its own CA). */
  fetch?: (input: string, init: RequestInit) => Promise<Response>
  /**
   * RPO-9: another way than the network of this process, for a host inside a customer's network that their relay calls. Nothing is
   * looked up or called from here, so the rules for addresses do not apply; the relay calls only what its own file names.
   */
  via?: (url: URL, init: RequestInit) => Promise<Response>
  signal?: AbortSignal
}

export interface SafeResponse {
  status: number
  headers: Headers
  body: Uint8Array
  /** Only with `stream: true` and a 2xx status; the caller reads it or cancels it. */
  stream?: ReadableStream<Uint8Array>
  text(): string
  json(): unknown
}

/** The refused ranges, by family, with the name a refusal reports. */
const BLOCKED_V4: ReadonlyArray<readonly [string, number, string]> = [
  ['0.0.0.0', 8, 'unspecified'],
  ['10.0.0.0', 8, 'private'],
  ['100.64.0.0', 10, 'carrier-grade-nat'],
  ['127.0.0.0', 8, 'loopback'],
  // A public address that only machines on Azure reach: it gives a machine its settings and certificates
  ['168.63.129.16', 32, 'cloud-metadata'],
  ['169.254.0.0', 16, 'link-local'],
  ['172.16.0.0', 12, 'private'],
  ['192.0.0.0', 24, 'reserved'],
  ['192.168.0.0', 16, 'private'],
  ['198.18.0.0', 15, 'reserved'],
  ['224.0.0.0', 4, 'multicast'],
  ['240.0.0.0', 4, 'reserved'],
]
const BLOCKED_V6: ReadonlyArray<readonly [string, number, string]> = [
  ['::', 128, 'unspecified'],
  ['::1', 128, 'loopback'],
  ['fc00::', 7, 'unique-local'],
  ['fe80::', 10, 'link-local'],
  ['fec0::', 10, 'site-local'],
  ['ff00::', 8, 'multicast'],
  ['100::', 64, 'discard'],
  ['64:ff9b:1::', 48, 'local-nat64'],
  ['2001::', 32, 'teredo'],
]

function blockListOf(cidrs: ReadonlyArray<readonly [string, number, string]>, family: 'ipv4' | 'ipv6'): Array<[BlockList, string]> {
  return cidrs.map(([net, prefix, name]) => {
    const list = new BlockList()
    list.addSubnet(net, prefix, family)
    return [list, name]
  })
}
const V4 = blockListOf(BLOCKED_V4, 'ipv4')
const V6 = blockListOf(BLOCKED_V6, 'ipv6')

/** A CIDR such as `10.0.0.0/8` or `fd00::/8`, or null when it is not one. */
export function parseCidr(text: string): { network: string; prefix: number; family: 'ipv4' | 'ipv6' } | null {
  const m = /^([0-9a-fA-F:.]+)\/(\d{1,3})$/.exec(text.trim())
  if (!m) return null
  const kind = isIP(m[1]!)
  const prefix = Number(m[2])
  if (kind === 4 && prefix <= 32) return { network: m[1]!, prefix, family: 'ipv4' }
  if (kind === 6 && prefix <= 128) return { network: m[1]!.toLowerCase(), prefix, family: 'ipv6' }
  return null
}

/** The eight groups of an IPv6 address, however it is written (`::1`, `0:0:0:0:0:ffff:7f00:1`, `::ffff:127.0.0.1`, with a zone), or null. */
function groupsOf(address: string): number[] | null {
  const bare = address.split('%')[0]!.toLowerCase()
  if (isIP(bare) !== 6) return null
  const text = bare.replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_all, ...n: string[]) => `${((Number(n[0]) << 8) | Number(n[1])).toString(16)}:${((Number(n[2]) << 8) | Number(n[3])).toString(16)}`)
  const [head = '', tail] = text.split('::')
  const numbers = (part: string): number[] => (part === '' ? [] : part.split(':').map((g) => Number.parseInt(g, 16)))
  const before = numbers(head)
  const after = numbers(tail ?? '')
  return [...before, ...Array.from({ length: 8 - before.length - after.length }, () => 0), ...after]
}

/**
 * The IPv4 address an IPv6 one carries, or null: IPv4-mapped `::ffff:a.b.c.d`, IPv4-compatible `::a.b.c.d`, translated `::ffff:0:a.b.c.d`,
 * NAT64 `64:ff9b::a.b.c.d` and 6to4 `2002:<a.b.c.d>::`. `new URL` writes such an address in hexadecimal (`[::127.0.0.1]` is `::7f00:1`), so the
 * form does not count, only the bits.
 */
export function embeddedIpv4(address: string): string | null {
  const g = groupsOf(address)
  if (g === null) return null
  const dotted = (high: number, low: number): string => `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`
  const starts = (...first: number[]): boolean => first.every((group, at) => g[at] === group)
  if (starts(0x2002)) return dotted(g[1]!, g[2]!)
  // :: and ::1 are addresses of their own
  if (starts(0, 0, 0, 0, 0, 0)) return g[6] === 0 && g[7]! <= 1 ? null : dotted(g[6]!, g[7]!)
  if (starts(0, 0, 0, 0, 0, 0xffff) || starts(0, 0, 0, 0, 0xffff, 0) || starts(0x64, 0xff9b, 0, 0, 0, 0)) return dotted(g[6]!, g[7]!)
  return null
}

/** The refused range an address is in, or null when it may be called. `allow` (CIDRs) wins over every range. */
export function blockedRange(written: string, allow: readonly string[] = []): string | null {
  const address = written.split('%')[0]!
  const family = isIP(address)
  if (family === 0) return 'not-an-address'
  const allowList = new BlockList()
  for (const c of allow) {
    const p = parseCidr(c)
    if (p) allowList.addSubnet(p.network, p.prefix, p.family)
  }
  if (family === 4) {
    if (allowList.check(address, 'ipv4')) return null
    for (const [list, name] of V4) if (list.check(address, 'ipv4')) return name
    return null
  }
  if (allowList.check(address, 'ipv6')) return null
  const v4 = embeddedIpv4(address)
  if (v4 !== null) {
    if (allowList.check(v4, 'ipv4')) return null
    for (const [list, name] of V4) if (list.check(v4, 'ipv4')) return `ipv4-mapped-${name}`
  }
  for (const [list, name] of V6) if (list.check(address, 'ipv6')) return name
  return null
}

type TargetOptions = Pick<SafeFetchOptions, 'allowHost' | 'resolve' | 'allowAddresses'> & { out?: OutgoingKind }

/** Checks the URL and every address of its host; throws `SafeFetchError`. Returns the parsed URL. */
export const checkTarget = async (input: string | URL, opts: TargetOptions = {}): Promise<URL> => (await checkedTarget(input, opts)).url

/** What `signal` ends with is thrown as it is. */
async function checkedTarget(input: string | URL, opts: TargetOptions, signal?: AbortSignal): Promise<{ url: URL; addresses: readonly string[] }> {
  let url: URL
  try {
    url = new URL(String(input))
  } catch {
    throw new SafeFetchError('invalid_url', 'not a URL')
  }
  if (url.protocol !== 'https:') throw new SafeFetchError('scheme', 'only https: URLs are called')
  if (url.username || url.password) throw new SafeFetchError('userinfo', 'a URL with a user name or password is refused')
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (!host) throw new SafeFetchError('invalid_url', 'the URL has no host')
  if (opts.allowHost && !opts.allowHost(host)) throw new SafeFetchError('host_not_allowed', 'this host may not be called')
  let addresses: readonly string[]
  if (isIP(host) !== 0) addresses = [host]
  else {
    try {
      addresses = await within((opts.resolve ?? addressesOfName)(host), signal)
    } catch {
      signal?.throwIfAborted()
      // In a network that knows no name outside, the company's proxy looks it up, and refuses what it must not lead to
      if (!opts.resolve && hasProxy() && proxyResolves()) return { url, addresses: [] }
      throw new SafeFetchError('dns_failed', 'the host name does not resolve')
    }
    if (addresses.length === 0) throw new SafeFetchError('dns_failed', 'the host name does not resolve')
  }
  const allowed = [...(opts.allowAddresses ?? []), ...(opts.out ? allowedInside(opts.out) : [])]
  for (const a of addresses) {
    const range = blockedRange(a, allowed)
    if (range) throw new SafeFetchError('address_blocked', 'the host resolves to an address that may not be called', range)
  }
  return { url, addresses }
}

/** The connection was never made, so nothing was sent: the next address may be tried. */
const NOT_CONNECTED = new Set(['ConnectionRefused', 'FailedToOpenSocket', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'EADDRNOTAVAIL'])
const ADDRESSES_TRIED = 4

/** `work`, but no longer than `signal` allows. */
async function within<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return work
  const over = Promise.withResolvers<never>()
  const end = () => over.reject(signal.reason)
  if (signal.aborted) end()
  signal.addEventListener('abort', end)
  try {
    return await Promise.race([work, over.promise])
  } finally {
    signal.removeEventListener('abort', end)
  }
}

/** Where a name with several addresses answered last: that one is called first. At most `REMEMBERED` names. */
const answered = new Map<string, string>()
const REMEMBERED = 1_000

/**
 * The addresses in the order in which they are called. Of several, one may take no connection and not say so, which would use up all the time of the call: so the
 * first one is one that took a connection, now or the last time.
 */
async function inOrder(addresses: readonly string[], { host, port }: URL, signal: AbortSignal | null | undefined): Promise<string[]> {
  // IPv4 first: many machines have an address of IPv6 and no way out with it
  const all = [...addresses].sort((a, b) => isIP(a) - isIP(b)).slice(0, ADDRESSES_TRIED)
  if (all.length < 2) return all
  const last = answered.get(host)
  const first = last !== undefined && all.includes(last) ? last : await firstToConnect(all, Number(port || 443), signal)
  if (first === undefined) return all
  if (!answered.has(host) && answered.size >= REMEMBERED) answered.delete(answered.keys().next().value!)
  answered.set(host, first)
  return [first, ...all.filter((address) => address !== first)]
}

/** The call to a name, at the addresses that were looked up for it. The name stays in `Host` and in the TLS handshake. */
export async function fetchAt(addresses: readonly string[], url: URL, init: RequestInit, own?: SafeFetchOptions['fetch']): Promise<Response> {
  const doFetch = own ?? ((to: string, asked: RequestInit) => fetch(to, asked))
  const name = url.hostname
  if (isIP(name.replace(/^\[|\]$/g, '')) !== 0) return doFetch(url.href, init)
  const headers = { ...(init.headers instanceof Headers ? Object.fromEntries(init.headers) : (init.headers as Record<string, string> | undefined)), Host: url.host }
  // a name may end with a dot, and the one in a certificate never does
  const tls = { ...(init as { tls?: object }).tls, serverName: name.replace(/\.$/, '') }
  const tried = own ? [...addresses].sort((a, b) => isIP(a) - isIP(b)).slice(0, ADDRESSES_TRIED) : await inOrder(addresses, url, init.signal)
  for (const [i, address] of tried.entries()) {
    const at = new URL(url)
    at.hostname = isIP(address) === 6 ? `[${address}]` : address
    try {
      return await doFetch(at.href, { ...init, headers, tls } as RequestInit)
    } catch (err) {
      answered.delete(url.host)
      if (i === tried.length - 1 || !NOT_CONNECTED.has(String((err as { code?: unknown }).code))) throw err
    }
  }
  throw new SafeFetchError('dns_failed', 'the host name does not resolve')
}

/**
 * One call under the rules for addresses, whose answer the caller reads: for Git's own protocol, whose bodies are too large to hold. No redirect is followed.
 * Throws `SafeFetchError` for what the rules refuse, and otherwise what `fetch` throws.
 */
export async function fetchChecked(input: string | URL, init: RequestInit, opts: TargetOptions & Pick<SafeFetchOptions, 'fetch'>): Promise<Response> {
  const { url, addresses } = await checkedTarget(input, opts, init.signal ?? undefined)
  const asked: RequestInit = { ...init, redirect: 'manual' }
  return opts.fetch || hasProxy() ? (opts.fetch ?? fetch)(url.href, asked) : fetchAt(addresses, url, asked)
}

export const hasProxy = (): boolean => Boolean(process.env.HTTPS_PROXY || process.env.https_proxy)

/** Reads a body with a cap; a larger one aborts the read (`too_large`). */
async function readCapped(res: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(res.headers.get('content-length') ?? NaN)
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => {})
    throw new SafeFetchError('too_large', `the answer is larger than ${maxBytes} bytes`)
  }
  const { bytes, isWhole } = await readBeginning(res, maxBytes)
  if (!isWhole) throw new SafeFetchError('too_large', `the answer is larger than ${maxBytes} bytes`)
  return bytes
}

/** The first bytes of an answer, `maxBytes` at the most: the rest is not read. One that never stops would fill the memory that all customers share. */
export async function readBeginning(res: Response, maxBytes: number): Promise<{ bytes: Uint8Array<ArrayBuffer>; isWhole: boolean }> {
  const reader = res.body?.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  while (reader && total <= maxBytes) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    total += value.byteLength
  }
  if (total > maxBytes) await reader?.cancel().catch(() => {})
  return { bytes: new Uint8Array(Buffer.concat(chunks).subarray(0, maxBytes)), isWhole: total <= maxBytes }
}

/** One call to a customer-given host, under the rules above. */
export async function safeFetch(input: string | URL, opts: SafeFetchOptions): Promise<SafeResponse> {
  if (isClosed(opts.out)) throw new SafeFetchError('closed', 'this installation lets no calls out to this kind of host', opts.out)
  const maxRedirects = opts.maxRedirects ?? 0
  if (!Number.isInteger(maxRedirects) || maxRedirects < 0 || maxRedirects > SAFE_FETCH_MAX_REDIRECTS) {
    throw new TypeError(`safeFetch follows 0 to ${SAFE_FETCH_MAX_REDIRECTS} redirects`)
  }
  const { via } = opts
  const timeoutMs = opts.timeoutMs ?? SAFE_FETCH_TIMEOUT_MS
  // a streamed body has as long as its caller gives it: this ends with the headers
  const waited = opts.stream ? new AbortController() : null
  const timer = waited ? setTimeout(() => waited.abort(), timeoutMs) : undefined
  timer?.unref()
  const timeout = waited ? waited.signal : AbortSignal.timeout(timeoutMs)
  const signal = opts.signal ? AbortSignal.any([timeout, opts.signal]) : timeout
  const plain = opts.fetch ?? ((u: string, init: RequestInit) => fetch(u, init))
  const isPinned = (opts.pinned ?? !opts.fetch) && !via && !hasProxy()
  const doFetch = via ? (u: string, init: RequestInit) => via(new URL(u), init) : isPinned ? (u: string, init: RequestInit) => fetchAt(addresses, new URL(u), init, opts.fetch) : plain
  const timedOut = () => new SafeFetchError('timeout', `the host did not answer within ${Math.round(timeoutMs / 1000)} s`)
  const check = async (to: string | URL) => {
    try {
      return await checkedTarget(to, opts, signal)
    } catch (err) {
      if (err instanceof SafeFetchError) throw err
      if (timeout.aborted) throw timedOut()
      throw new SafeFetchError('network', 'the call was given up')
    }
  }
  let { url, addresses } = via ? { url: new URL(String(input)), addresses: [] } : await check(input)
  let method = opts.method ?? 'GET'
  let body = opts.body
  let headers = opts.headers
  let res: Response
  for (let hop = 0; ; hop += 1) {
    try {
      res = await doFetch(url.href, {
        method,
        headers,
        // the browser's types, which the web app's tests read this file with, know fewer kinds of bytes
        ...(body !== undefined ? { body: body as RequestInit['body'] } : {}),
        redirect: 'manual',
        signal,
      })
    } catch (err) {
      if (timeout.aborted) throw timedOut()
      if (err instanceof SafeFetchError) throw err
      const held = heldBack(err, url)
      if (held) tellHeldBack(url.host, held.why)
      throw new SafeFetchError('network', held?.words ?? 'the host could not be reached', held?.why)
    }
    if (res.status < 300 || res.status >= 400 || opts.answerRedirect) break
    await res.body?.cancel().catch(() => {})
    const location = res.headers.get('location')
    if (hop >= maxRedirects || !location || via) {
      throw new SafeFetchError(
        'redirect',
        maxRedirects === 0 || via ? 'the host answered with a redirect, which is not followed' : `the host answered with more than ${maxRedirects} redirects, or one without a Location`,
        String(res.status),
      )
    }
    let to: URL
    try {
      to = new URL(location, url)
    } catch {
      throw new SafeFetchError('invalid_url', 'the redirect target is not a URL')
    }
    // The next hop is checked as the first one was: https, no user name, every address of its host.
    const next = await check(to)
    if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
      method = 'GET'
      body = undefined
    }
    if (headers && next.url.origin !== url.origin) {
      const dropped = new Set(['authorization', 'cookie', ...(opts.sensitiveHeaders ?? []).map((n) => n.toLowerCase())])
      headers = Object.fromEntries(Object.entries(headers).filter(([name]) => !dropped.has(name.toLowerCase())))
    }
    ;({ url, addresses } = next)
  }
  if (opts.readBody === false) {
    await res.body?.cancel().catch(() => {})
    return { status: res.status, headers: res.headers, body: new Uint8Array(), text: () => '', json: () => JSON.parse('') as unknown }
  }
  if (opts.stream && res.status >= 200 && res.status < 300) {
    clearTimeout(timer)
    const stream = res.body ?? new Blob([]).stream()
    return { status: res.status, headers: res.headers, body: new Uint8Array(), stream, text: () => '', json: () => JSON.parse('') as unknown }
  }
  let bytes: Uint8Array
  try {
    bytes = await readCapped(res, opts.maxBytes ?? SAFE_FETCH_MAX_BYTES)
  } catch (err) {
    if (err instanceof SafeFetchError) throw err
    if (timeout.aborted) throw timedOut()
    throw new SafeFetchError('network', 'the answer could not be read')
  }
  const text = () => new TextDecoder().decode(bytes)
  return { status: res.status, headers: res.headers, body: bytes, text, json: () => JSON.parse(text()) as unknown }
}
