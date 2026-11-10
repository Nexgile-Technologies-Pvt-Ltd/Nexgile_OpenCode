/**
 * An environment's network settings (BRW-12), as the browser applies them: `network` in
 * `.nexgile/browser.json`, ported from the reference's `environmentNetworkOptions`.
 *
 * - `basicAuth` answers the site's sign-in challenge (HTTP basic or digest), for its own origin only
 *   (`site`, else the environment's address): never another site's challenge.
 * - `trustCertificates` accepts the environment's certificates that do not check out (a self-signed
 *   staging server), for its own hosts only.
 * - `clientCertificates` are the certificates the browser offers to a site that asks for one.
 * - `proxy` sends the environment's hosts through a proxy (`direct` for none; `system` or nothing
 *   leaves the app's proxy setting alone). Every other site keeps the app's setting.
 *
 * A password or passphrase is always a ref (`secret:`, `env:`, `op://`, a vault), resolved here by
 * the caller's resolver; a value that cannot be read is a problem, never a guess.
 */

import { resolve as resolvePath } from 'node:path'
import { parseSecretRef, type BrowserEnvironment } from './browser-project-file.ts'

export interface EnvironmentClientCertificate {
  origin: string
  certPath?: string
  keyPath?: string
  pfxPath?: string
  passphrase?: string
}

export interface EnvironmentNetwork {
  environment: string
  /** The hosts the environment's pages are on, as `shExpMatch` globs. */
  hosts: string[]
  trustCertificates: boolean
  /** `direct`, a proxy server (`host:port`, `http://host:port`, `socks5://host:port`), or none. */
  proxy?: string
  clientCertificates: EnvironmentClientCertificate[]
  basicAuth?: { origin: string; username: string; password: string }
  /** What could not be applied, for the log and the agent; never a value. */
  problems: string[]
}

/** Reads one ref; `undefined` when it cannot be read. */
export type NetworkSecretResolver = (ref: string, purpose: string) => Promise<string | undefined>

/** The origin of a site written as an address or a host (`staging.example.com` is https). */
export function exactSiteOrigin(site: string | undefined): string | undefined {
  const text = site?.trim()
  if (!text || text.includes('*')) return undefined
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
    return url.origin
  } catch {
    return undefined
  }
}

/** A site entry (`https://api.example.com`, `*.example.com:8443/x`, `!ads.example.com`) as a host glob. */
function hostGlob(site: string): string | undefined {
  const text = site.trim()
  if (!text || text.startsWith('!')) return undefined
  const withoutScheme = text.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
  const host = withoutScheme.split(/[/?#]/)[0]!.replace(/:\d+$/, '').toLowerCase()
  return host || undefined
}

/** The hosts of an environment: its address and its sites. */
export function environmentHosts(environment: Pick<BrowserEnvironment, 'url' | 'sites'>): string[] {
  const hosts = new Set<string>()
  if (environment.url) {
    try {
      hosts.add(new URL(environment.url).hostname.toLowerCase())
    } catch {
      // checked when the file was read
    }
  }
  for (const site of environment.sites ?? []) {
    const glob = hostGlob(site)
    if (glob) hosts.add(glob)
  }
  return [...hosts]
}

/** Whether `host` is one of the globs (`*` matches any run of characters, as `shExpMatch`). */
export function hostMatches(host: string, globs: readonly string[]): boolean {
  const lower = host.toLowerCase().replace(/^\[|\]$/g, '')
  return globs.some(glob => {
    const pattern = new RegExp(`^${glob.replace(/[.+^${}()|[\]\\?]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i')
    return pattern.test(lower) || (glob.startsWith('*.') && lower === glob.slice(2))
  })
}

/** The environment's network settings, resolved. `folder` is the project (relative certificate paths). */
export async function resolveEnvironmentNetwork(
  environment: Pick<BrowserEnvironment, 'name' | 'url' | 'sites' | 'network'>,
  folder: string,
  resolveSecret: NetworkSecretResolver,
): Promise<EnvironmentNetwork> {
  const network = environment.network
  const problems: string[] = []
  const result: EnvironmentNetwork = {
    environment: environment.name,
    hosts: environmentHosts(environment),
    trustCertificates: network?.trustCertificates === true,
    clientCertificates: [],
    problems,
  }

  const proxy = network?.proxy?.trim()
  if (proxy && proxy !== 'system') result.proxy = proxy

  // A user name may be written as itself; a password or passphrase is always a ref.
  const read = async (ref: string | undefined, purpose: string, username = false): Promise<string | undefined> => {
    if (ref === undefined) return undefined
    const parsed = parseSecretRef(ref, username ? 'username' : 'network')
    if (parsed.ok && parsed.ref.kind === 'literal') return parsed.ref.value
    let value: string | undefined
    try {
      value = await resolveSecret(ref, purpose)
    } catch {
      value = undefined
    }
    if (value === undefined || value === '') {
      const where = parsed.ok && parsed.ref.kind === 'secret' ? ' (set it in Settings > Browser > Test accounts)' : ''
      problems.push(`${environment.name}'s ${purpose} (${ref}) could not be read${where}.`)
      return undefined
    }
    return value
  }

  for (const certificate of network?.clientCertificates ?? []) {
    const origin = exactSiteOrigin(certificate.site)
    if (!origin) {
      problems.push(`${environment.name}'s client certificate for "${certificate.site}" names no single site; it is not offered.`)
      continue
    }
    const passphrase = await read(certificate.passphrase, `client certificate passphrase for ${origin}`)
    if (certificate.passphrase !== undefined && passphrase === undefined) continue
    result.clientCertificates.push({
      origin,
      ...(certificate.cert ? { certPath: resolvePath(folder, certificate.cert) } : {}),
      ...(certificate.key ? { keyPath: resolvePath(folder, certificate.key) } : {}),
      ...(certificate.pfx ? { pfxPath: resolvePath(folder, certificate.pfx) } : {}),
      ...(passphrase !== undefined ? { passphrase } : {}),
    })
  }

  const basicAuth = network?.basicAuth
  if (basicAuth) {
    const origin = basicAuth.site ? exactSiteOrigin(basicAuth.site) : exactSiteOrigin(environment.url)
    const site = origin ?? 'its site'
    const username = await read(basicAuth.username, `sign-in user name for ${site}`, true)
    const password = await read(basicAuth.password, `sign-in password for ${site}`)
    // Never without an origin: it would answer every site's challenge.
    if (!origin) problems.push(`${environment.name}'s basicAuth names no single site; it is not used.`)
    else if (username !== undefined && password !== undefined) result.basicAuth = { origin, username, password }
  }

  return result
}

/** Loopback never goes through an environment's proxy. */
const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '::1', '*.localhost']

/** A proxy as a PAC answer: `direct` is DIRECT; `socks5://h:p` is SOCKS5; `http(s)://h:p` or `h:p` is PROXY / HTTPS. */
export function pacProxyAnswer(proxy: string): string | undefined {
  const text = proxy.trim()
  if (!text) return undefined
  if (text === 'direct' || text === 'direct://') return 'DIRECT'
  const match = /^(?:([a-z0-9]+):\/\/)?([^/\s]+?)\/?$/i.exec(text)
  if (!match) return undefined
  const scheme = (match[1] ?? 'http').toLowerCase()
  const hostPort = match[2]!
  if (scheme === 'http') return `PROXY ${hostPort}`
  if (scheme === 'https') return `HTTPS ${hostPort}`
  if (scheme === 'socks5' || scheme === 'socks') return `SOCKS5 ${hostPort}`
  if (scheme === 'socks4') return `SOCKS ${hostPort}`
  return undefined
}

/**
 * The app's proxy setting (Electron's `ProxyConfig`) as the PAC answer for every other site:
 * `fixed_servers` with one proxy, else DIRECT. `system` and `auto_detect` cannot be said in PAC.
 */
export function pacFallbackAnswer(config: { mode?: string; proxyRules?: string } | null | undefined): { answer: string; exact: boolean } {
  if (!config || config.mode === 'direct' || (!config.mode && !config.proxyRules)) return { answer: 'DIRECT', exact: true }
  if ((config.mode === 'fixed_servers' || !config.mode) && config.proxyRules) {
    const rules = config.proxyRules.split(';').map(rule => rule.trim()).filter(Boolean)
    const single = rules.length === 1 && !rules[0]!.includes('=') ? pacProxyAnswer(rules[0]!) : undefined
    if (single) return { answer: `${single}; DIRECT`, exact: true }
  }
  return { answer: 'DIRECT', exact: false }
}

/** A PAC script: each environment's hosts through its proxy (loopback never), the rest `fallback`. */
export function environmentProxyPac(entries: ReadonlyArray<{ hosts: readonly string[]; proxy: string }>, fallback: string): string | undefined {
  const lines: string[] = []
  for (const entry of entries) {
    const answer = pacProxyAnswer(entry.proxy)
    if (!answer || entry.hosts.length === 0) continue
    const test = entry.hosts.map(host => `shExpMatch(h, ${JSON.stringify(host)})`).join(' || ')
    lines.push(`  if (${test}) return ${JSON.stringify(answer)};`)
  }
  if (lines.length === 0) return undefined
  const loopback = LOOPBACK_HOSTS.map(host => `shExpMatch(h, ${JSON.stringify(host)})`).join(' || ')
  return [
    'function FindProxyForURL(url, host) {',
    '  var h = host.toLowerCase();',
    `  if (${loopback}) return ${JSON.stringify(fallback)};`,
    ...lines,
    `  return ${JSON.stringify(fallback)};`,
    '}',
  ].join('\n')
}
