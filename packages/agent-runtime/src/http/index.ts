/**
 * How the Runtime reaches the outside: the customer's proxy and the customer's own certificate authorities, for every
 * call of the process.
 *
 * `openNetwork` is called once, when the program starts. It writes the proxy into the environment of the process and the
 * certificates into the defaults of Node's TLS, because some clients (the AWS SDK) take nothing else, and gives back a
 * `fetch` that uses both.
 */
import { X509Certificate } from 'node:crypto'
import tls from 'node:tls'
import { z } from 'zod'
import { isNamed, overHttpsProxy, overProxy, plainHost } from './addresses.ts'
import { HostNotNamed, NetworkProblem, ProxyProblem } from './problem.ts'

export { isNamed, type Judgement, judge, type Known, overHttpsProxy, overProxy, type Place, placeOf, placeOfName, plainHost } from './addresses.ts'
export { encodedPath, encodedQuery, signedForAws } from './aws.ts'
export * from './inside.ts'
export { whyHeldBack } from './broken.ts'
export { HostNotNamed, NetworkProblem, ProxyProblem, whyNotNamed } from './problem.ts'
export { NUMBER_THERE_IN_TEXT, numberThere, saidNumberThere } from './number-there.ts'

export const networkSettings = z.strictObject({
  /** Without it, the variables HTTPS_PROXY, HTTP_PROXY and NO_PROXY of the environment hold. */
  proxy: z
    .url({ protocol: /^https?$/, error: 'use an address such as http://proxy.example.com:3128' })
    .refine(text => !URL.canParse(text) || (new URL(text).username === '' && new URL(text).password === ''), 'take the name and the password out of the address and use "proxyLogin"')
    .optional(),
  /** Where "name:password" for the proxy lies. */
  proxyLogin: z.union([z.strictObject({ env: z.string().min(1) }), z.strictObject({ file: z.string().min(1) })]).optional(),
  /** Hosts that are reached without the proxy: a name, or `.example.com` for all below it. */
  noProxy: z.array(z.string().regex(/^[^\s,]+$/, 'use the name of a host, or .example.com for all below it')).max(500).default([]),
  /** Hosts of the own network that people may name on a page, or programs with a request, as an address to be called: as in `noProxy`, or with a port. */
  insideHosts: z.array(z.string().regex(/^[^\s,/*]+$/, 'use the name of a host, erp.example.com:8443, or .example.com for all below it')).max(500).default([]),
  /**
   * Hosts that are reached through another proxy than the rest, such as the sites of the internet through the one of a filter: as in `noProxy`.
   * It holds for services over HTTP, for pages of the web and for the browser. The login stands in no address, so such a proxy asks for none.
   */
  otherProxies: z
    .array(z.strictObject({
      hosts: z.array(z.string().regex(/^[^\s,/*:]+$/, 'use the name of a host, or .example.com for all below it')).min(1).max(500),
      proxy: z.url({ protocol: /^https?$/, error: 'use an address such as http://proxy.example.com:3128' }).refine((text) => !URL.canParse(text) || (new URL(text).username === '' && new URL(text).password === ''), 'take the name and the password out of the address'),
    }))
    .max(20)
    .default([]),
  /** The only hosts that the Runtime calls at all, written as those of `insideHosts`; everything else is refused before anything is sent. Without it, it calls every host. */
  only: z.array(z.string().regex(/^[^\s,/*]+$/, 'use the name of a host, erp.example.com:8443, or .example.com for all below it')).max(500).nullish(),
  /** PEM files with certificate authorities that are trusted beside the usual ones. */
  certificates: z.array(z.string().min(1)).max(50).default([]),
})
export type NetworkSettings = z.output<typeof networkSettings>

export { type LookUp, lookUp, type NotOutside, type Reach, whereItLeads, whyNotOutside } from './outside.ts'

export type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

export interface Network {
  fetch: Fetch
  /** Texts that must never be seen outside, such as the login of the proxy. */
  secrets: string[]
}

/** Opens a line to an address with "wss:", by the same way as every call. */
export type OpenSocket = (address: string) => WebSocket
export { beginningOf, wholeText } from './beginning.ts'

export type MayCall = (host: string, port: number) => boolean

export interface OpenNetwork extends Network {
  socket: OpenSocket
  /** The proxy that finds this host. Null: the program goes there itself. */
  proxyOf(host: string): string | null
  /** Whether a call to this address goes through a proxy, for the rule for addresses (`InsideRules`). */
  isOverProxy(url: URL): boolean
  /** Whether the settings let this program call the host, for a line that is not opened by `fetch` or `socket`: to a database, to a server for files. */
  mayCall: MayCall
  /** The company's own certificate authorities, as PEM, for a program that is not this one. Empty: it has none. */
  authorities: string
}

export interface NetworkInput {
  settings: NetworkSettings
  /** Reads a secret by its place (`secrets/local.ts`). */
  secret(place: { env: string } | { file: string }): Promise<string>
  readFile(path: string): Promise<string>
  /** Only tests pass another one: Bun's `fetch` and the AWS SDK read the environment of the process. */
  env?: Record<string, string | undefined>
}

/** These never go to a proxy: the machine itself, and the address where a cloud machine asks for its own role. The last two are those of a pod of Amazon EKS (EKS Pod Identity). */
const ALWAYS_DIRECT = ['localhost', '127.0.0.1', '::1', '169.254.169.254', '169.254.170.2', 'metadata.google.internal', '169.254.170.23', 'fd00:ec2::23']

export async function openNetwork(input: NetworkInput): Promise<OpenNetwork> {
  const all = await openToAll(input)
  const network: OpenNetwork = { ...all, fetch: (url, init) => orByTheProxy(url, init, all) }
  const { only } = input.settings
  if (!only) return network
  const look = (url: URL): void => {
    if (!isNamed(only, url)) throw new HostNotNamed(url.host)
  }
  return {
    ...network,
    async fetch(url, init) {
      look(new URL(askedAt(url, init)))
      return network.fetch(url, init)
    },
    socket(address) {
      look(new URL(address))
      return network.socket(address)
    },
    mayCall: (host, port) => isNamed(only, { hostname: host, host: `${host}:${port}` }),
  }
}

/**
 * A proxy that does not let a call through says so in two ways. For `https:` it opens no tunnel, and `fetch` rejects. For `http:` it answers in the
 * place of the system: a page would then ask for a sign-in, and a system would take our key no more. Here both become the same.
 */
async function orByTheProxy(url: string | URL | Request, init: RequestInit | undefined, { fetch, isOverProxy }: OpenNetwork): Promise<Response> {
  const isOver = (at = new URL(askedAt(url, init)), only?: string): boolean => (init as { proxy?: unknown } | undefined)?.proxy !== false && (only === undefined || at.protocol === only) && isOverProxy(at)
  let answer: Response
  try {
    answer = await fetch(url, init)
  } catch (error) {
    // through a proxy nobody but the proxy is called from here
    if (NO_LINE.test(String((error as { code?: unknown } | null)?.code ?? '')) && isOver()) throw new ProxyProblem('away')
    throw error
  }
  const { status, headers } = answer
  const isByProxy = status === 407 || (status === 403 && OF_A_PROXY.some((name) => headers.has(name)))
  if (!isByProxy || !isOver(undefined, 'http:')) return answer
  void answer.body?.cancel().catch(() => {})
  throw new ProxyProblem(status, headers)
}
const NO_LINE = /^(?:ECONNREFUSED|ConnectionRefused|ENOTFOUND|EAI_\w+|EHOSTUNREACH|ENETUNREACH|FailedToOpenSocket)$/
/** What a proxy writes on a refusal of its own: Squid, those that keep to RFC 9209, and the one in front of a Runtime that Nexgile runs. */
const OF_A_PROXY = ['x-squid-error', 'proxy-status', 'x-nexgile-egress-reason']

async function openToAll(input: NetworkInput): Promise<OpenNetwork> {
  const { settings } = input
  const env = input.env ?? process.env
  const secrets: string[] = []

  if (settings.proxy !== undefined) {
    const proxy = new URL(settings.proxy)
    if (settings.proxyLogin) {
      const login = await input.secret(settings.proxyLogin)
      const colon = login.indexOf(':')
      if (colon < 1) throw new NetworkProblem('network.proxyLogin', 'write the login of the proxy as name:password')
      proxy.username = encodeURIComponent(login.slice(0, colon))
      proxy.password = encodeURIComponent(login.slice(colon + 1))
      secrets.push(login, login.slice(colon + 1), proxy.password)
    }
    setBoth(env, 'HTTPS_PROXY', proxy.href)
    setBoth(env, 'HTTP_PROXY', proxy.href)
    setBoth(env, 'NO_PROXY', [...new Set([...ALWAYS_DIRECT, ...settings.noProxy])].join(','))
  } else if (settings.proxyLogin) {
    throw new NetworkProblem('network.proxyLogin', 'there is a login and no proxy: set network.proxy too')
  } else if (settings.noProxy.length > 0) {
    const known = (env.NO_PROXY ?? env.no_proxy ?? '').split(',').map(host => host.trim()).filter(host => host !== '')
    setBoth(env, 'NO_PROXY', [...new Set([...ALWAYS_DIRECT, ...known, ...settings.noProxy])].join(','))
  }

  const otherOf = (host: string): string | null => settings.otherProxies.find(({ hosts }) => hosts.some((one) => isBelow(host, one)))?.proxy ?? null
  const ofAll = (): string | null => env.HTTPS_PROXY || env.https_proxy || null
  const proxyOf = (host: string): string | null => otherOf(host) ?? (overHttpsProxy(host, env) ? ofAll() : null)
  const ofLine = ({ hostname, host }: URL): string | null => otherOf(hostname) ?? (overProxy({ protocol: 'https:', hostname, host }, env) ? ofAll() : null)
  const isOverProxy = (url: URL): boolean => otherOf(url.hostname) !== null || overProxy(url, env)
  const through = (url: string | URL | Request, init: RequestInit | undefined): RequestInit | undefined => {
    const proxy = settings.otherProxies.length === 0 ? null : otherOf(new URL(askedAt(url, init)).hostname)
    return proxy === null ? init : ({ ...init, proxy } as RequestInit)
  }

  if (settings.certificates.length === 0) return { fetch: (url, init) => fetch(url, through(url, fresh(url, init))), socket: socketsBy(ofLine), secrets, proxyOf, isOverProxy, mayCall: () => true, authorities: '' }

  const own: string[] = []
  for (const [index, path] of settings.certificates.entries()) {
    own.push(...(await certificatesOf(input, path, `network.certificates.${index}`)))
  }
  const trusted = [...new Set([...tls.getCACertificates('default'), ...own])]
  tls.setDefaultCACertificates(trusted)
  return {
    // Bun's fetch does not read the defaults of Node's TLS
    // A caller who names an authority of its own trusts that one alone
    fetch: (url, init) => fetch(url, { ...through(url, fresh(url, init)), tls: { ca: trusted, ...(init as { tls?: object } | undefined)?.tls } } as RequestInit),
    socket: socketsBy(ofLine, trusted),
    secrets,
    proxyOf,
    isOverProxy,
    mayCall: () => true,
    authorities: `${own.join('\n')}\n`,
  }
}

/** The address that somebody asked for. One that was looked at (`wayTo`) is called by its number, and names it beside. */
const askedAt = (url: string | URL | Request, init: RequestInit | undefined): string => (init as { asked?: string } | undefined)?.asked ?? (url instanceof Request ? url.url : String(url))

/** `example.com` is this one host, `.example.com` is all below it and the host itself, as in NO_PROXY. */
function isBelow(host: string, named: string): boolean {
  const [one, wanted] = [plainHost(host), named.toLowerCase().replace(/^\./, '')]
  return one === wanted || (named.startsWith('.') && one.endsWith(`.${wanted}`))
}

/** A line reads neither the environment nor the defaults of Node's TLS, so it hears of both here. */
const socketsBy = (proxyOf: (at: URL) => string | null, ca?: string[]): OpenSocket => (address) => {
  const at = new URL(address)
  const proxy = at.protocol === 'wss:' ? proxyOf(at) : null
  // Bun takes these where a browser takes the names of protocols
  return new WebSocket(address, { ...(proxy !== null && { proxy }), ...(ca && { tls: { ca } }) } as unknown as string[])
}

/**
 * A read reaches the system itself. The company's proxy may have a cache, and it answers for days in place of a system that says nothing about
 * caches: then the look right before a payment would see the state of last week. What a package sets itself stays.
 */
function fresh(url: string | URL | Request, init?: RequestInit): RequestInit | undefined {
  const asked = url instanceof Request ? url : undefined
  if (!/^(?:get|head)$/i.test(init?.method ?? asked?.method ?? 'GET')) return init
  const headers = new Headers(init?.headers ?? asked?.headers)
  if (!headers.has('cache-control')) headers.set('cache-control', 'no-cache, no-store')
  return { ...init, headers }
}

async function certificatesOf(input: NetworkInput, path: string, field: string): Promise<string[]> {
  let text: string
  try {
    text = await input.readFile(path)
  } catch {
    throw new NetworkProblem(field, `the file ${path} cannot be read`)
  }
  const found = text.match(/-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----/g)
  if (!found) throw new NetworkProblem(field, `the file ${path} holds no certificate in PEM form ("-----BEGIN CERTIFICATE-----")`)
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text)) {
    throw new NetworkProblem(field, `the file ${path} holds a private key. Give only the certificate of the authority`)
  }
  for (const [index, one] of found.entries()) {
    try {
      new X509Certificate(one)
    } catch {
      throw new NetworkProblem(field, `certificate ${index + 1} in the file ${path} cannot be read`)
    }
  }
  return found
}

/** Some clients read the name in small letters, some in capitals. */
function setBoth(env: Record<string, string | undefined>, name: string, value: string): void {
  env[name] = value
  env[name.toLowerCase()] = value
}
