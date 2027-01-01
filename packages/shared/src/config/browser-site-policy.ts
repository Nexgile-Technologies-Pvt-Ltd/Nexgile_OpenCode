/**
 * Site allow-list and block-list for the built-in browser (issue #16, CW-54).
 *
 * Pure, browser-safe logic: parsing the patterns the user types in Settings and deciding whether a
 * URL may be opened. The Electron main process enforces the decision on every page and frame
 * navigation of the built-in browser (address bar, links, redirects, popups and agent control).
 *
 * Pattern format (one per line in Settings; blank lines and lines starting with `#` are ignored):
 *
 * | Pattern                     | Matches                                                        |
 * |-----------------------------|----------------------------------------------------------------|
 * | `example.com`               | example.com and every subdomain (www.example.com, a.b.example.com) |
 * | `*.example.com`             | subdomains of example.com only, not example.com itself         |
 * | `example.com:8080`          | example.com (and subdomains) on port 8080 only                 |
 * | `example.com/docs`          | pages under /docs on example.com and its subdomains            |
 * | `https://example.com/docs`  | URL prefix: that scheme, exactly that host, pages under /docs  |
 * | `*`                         | every site                                                     |
 *
 * Hosts are compared case-insensitively, IDNs in their punycode form. A path matches at a segment
 * boundary: `/docs` matches `/docs`, `/docs/`, `/docs/a` and `/docs?x`, not `/docsearch`.
 *
 * Rules:
 * - Only web addresses (http and https) are checked. The app's own pages (the new-tab page,
 *   about:blank, data: and file: pages) are not sites and are never blocked.
 * - The block-list wins: a URL that matches a block-list entry is refused even if it is also on
 *   the allow-list.
 * - When the allow-list has at least one entry, only URLs that match an allow-list entry open.
 *   An empty allow-list allows every site that is not blocked.
 * - Loopback addresses (`localhost`, `*.localhost`, `127.0.0.0/8`, `[::1]`) always open, whatever
 *   the allow-list says, so a local dev server can be checked (as in the Coding Agent: "localhost
 *   always allowed"). A block-list entry that names one still refuses it: the block-list wins.
 */

export interface BrowserSitePolicy {
  /** When non-empty, only these sites open in the built-in browser. */
  allowList: string[]
  /** These sites never open in the built-in browser. Wins over the allow-list. */
  blockList: string[]
}

export const EMPTY_BROWSER_SITE_POLICY: BrowserSitePolicy = { allowList: [], blockList: [] }

/** A parsed site pattern. */
export interface SitePattern {
  /** The pattern as the user typed it (trimmed). */
  raw: string
  /** Scheme without the colon (`https`), or null for any web scheme. */
  scheme: 'http' | 'https' | null
  /** Lower-case (punycode) host without a leading `*.`; `*` matches every host. */
  host: string
  /** `exact`: only `host`; `self-and-subdomains`: host and subdomains; `subdomains`: subdomains only. */
  hostMatch: 'exact' | 'self-and-subdomains' | 'subdomains' | 'any'
  /** Port as a string, or null for any port. */
  port: string | null
  /** Path prefix (starts with `/`), or null for any path. */
  path: string | null
}

export type SitePatternParseResult = { ok: true; pattern: SitePattern } | { ok: false; raw: string; error: string }

const HOST_LABEL = /^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?$/i

/** Normalize a host the way URL parsing does (lower case, punycode), or null if it is not a valid host. */
function normalizeHost(host: string): string | null {
  if (!host) return null
  try {
    const parsed = new URL(`http://${host}/`)
    // `new URL` accepts things like `a b` → error, `a%20b` → host with percent; reject anything odd.
    const normalized = parsed.hostname
    if (!normalized) return null
    if (normalized.startsWith('[')) return normalized // IPv6 literal
    const labels = normalized.split('.')
    if (labels.some((label) => !HOST_LABEL.test(label))) return null
    return normalized
  } catch {
    return null
  }
}

/** Parse one line of the allow-list or block-list. */
export function parseSitePattern(input: string): SitePatternParseResult {
  const raw = input.trim()
  if (!raw) return { ok: false, raw, error: 'Empty pattern' }
  if (/\s/.test(raw)) return { ok: false, raw, error: 'A pattern cannot contain spaces' }

  if (raw === '*') {
    return { ok: true, pattern: { raw, scheme: null, host: '*', hostMatch: 'any', port: null, path: null } }
  }

  let rest = raw
  let scheme: SitePattern['scheme'] = null
  const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\//i.exec(rest)
  if (schemeMatch) {
    const s = schemeMatch[1]!.toLowerCase()
    if (s !== 'http' && s !== 'https') {
      return { ok: false, raw, error: `Only http:// and https:// addresses can be listed (got ${s}://)` }
    }
    scheme = s
    rest = rest.slice(schemeMatch[0].length)
  }

  // Split host[:port] from the path (and drop any query or fragment: patterns match by path).
  const pathStart = rest.search(/[/?#]/)
  let hostPort = pathStart === -1 ? rest : rest.slice(0, pathStart)
  let path: string | null = null
  if (pathStart !== -1 && rest[pathStart] === '/') {
    const pathAndMore = rest.slice(pathStart)
    const cut = pathAndMore.search(/[?#]/)
    path = cut === -1 ? pathAndMore : pathAndMore.slice(0, cut)
    if (path === '/') path = null
  }

  if (hostPort.includes('@')) return { ok: false, raw, error: 'A pattern cannot contain a user name or password' }

  let port: string | null = null
  const portMatch = /^(.*?)(?::(\d{1,5}))?$/.exec(hostPort)
  if (portMatch && portMatch[2] !== undefined && !hostPort.endsWith(']')) {
    hostPort = portMatch[1]!
    port = portMatch[2]
    const n = Number(port)
    if (n < 1 || n > 65535) return { ok: false, raw, error: `Invalid port ${port}` }
  } else if (/:\d*$/.test(hostPort) && !hostPort.endsWith(']')) {
    return { ok: false, raw, error: 'Invalid port' }
  }

  let hostMatch: SitePattern['hostMatch'] = scheme ? 'exact' : 'self-and-subdomains'
  let hostPart = hostPort
  if (hostPart.startsWith('*.')) {
    hostMatch = 'subdomains'
    hostPart = hostPart.slice(2)
  } else if (hostPart.includes('*')) {
    return { ok: false, raw, error: 'A wildcard is only allowed as "*" or at the start, as in "*.example.com"' }
  }

  const host = normalizeHost(hostPart)
  if (!host) return { ok: false, raw, error: `"${hostPart || raw}" is not a valid site` }

  // Normalize the path the way URL parsing would (percent-encoding etc.).
  if (path) {
    try {
      path = new URL(`http://x${path}`).pathname
    } catch {
      return { ok: false, raw, error: 'Invalid path' }
    }
  }

  return { ok: true, pattern: { raw, scheme, host, hostMatch, port, path } }
}

/** Parse a list of patterns; blank lines and `#` comments are skipped. */
export function parseSitePatternList(lines: readonly string[]): { patterns: SitePattern[]; errors: Array<{ raw: string; error: string }> } {
  const patterns: SitePattern[] = []
  const errors: Array<{ raw: string; error: string }> = []
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const result = parseSitePattern(trimmed)
    if (result.ok) patterns.push(result.pattern)
    else errors.push({ raw: result.raw, error: result.error })
  }
  return { patterns, errors }
}

/** Split the text of a Settings textarea into list entries (one per line, also accepting commas). */
export function splitSiteListText(text: string): string[] {
  return text
    .split(/[\n,]/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

/** Clean up a stored policy: trim entries, drop blanks and duplicates, keep comments. */
export function normalizeBrowserSitePolicy(policy: Partial<BrowserSitePolicy> | null | undefined): BrowserSitePolicy {
  const clean = (list: unknown): string[] => {
    if (!Array.isArray(list)) return []
    const seen = new Set<string>()
    const out: string[] = []
    for (const entry of list) {
      if (typeof entry !== 'string') continue
      const trimmed = entry.trim()
      if (!trimmed || seen.has(trimmed.toLowerCase())) continue
      seen.add(trimmed.toLowerCase())
      out.push(trimmed)
    }
    return out
  }
  return { allowList: clean(policy?.allowList), blockList: clean(policy?.blockList) }
}

/** Validate a policy; returns the entries that are not valid patterns. */
export function validateBrowserSitePolicy(policy: BrowserSitePolicy): Array<{ list: 'allow' | 'block'; raw: string; error: string }> {
  return [
    ...parseSitePatternList(policy.allowList).errors.map((e) => ({ list: 'allow' as const, ...e })),
    ...parseSitePatternList(policy.blockList).errors.map((e) => ({ list: 'block' as const, ...e })),
  ]
}

/**
 * Whether `hostname` (as `URL.hostname` gives it) is this machine: `localhost` and its subdomains,
 * any `127.x.x.x` address, and IPv6 `[::1]` (also written as an IPv4-mapped 127 address).
 */
export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (/^127(?:\.\d{1,3}){3}$/.test(host)) return true
  // `new URL` writes IPv6 hosts in brackets and in their shortest form.
  const v6 = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
  if (v6 === '::1') return true
  // IPv4-mapped: ::ffff:127.0.0.1 is normalized to ::ffff:7f00:1 … ::ffff:7fff:ffff.
  return /^::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}$/.test(v6)
}

/** Whether `url` is an `http:` or `https:` address of a loopback host, `0.0.0.0` (as dev servers print it) among them. */
export function isLoopbackUrl(url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url.trim())
  } catch {
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '')
  return host === '0.0.0.0' || isLoopbackHost(host)
}

function defaultPort(protocol: string): string {
  return protocol === 'https:' ? '443' : protocol === 'http:' ? '80' : ''
}

/** Whether a parsed URL matches one pattern. */
export function siteMatchesPattern(url: URL, pattern: SitePattern): boolean {
  const scheme = url.protocol.replace(/:$/, '')
  if (scheme !== 'http' && scheme !== 'https') return false
  if (pattern.scheme && pattern.scheme !== scheme) return false

  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  switch (pattern.hostMatch) {
    case 'any':
      break
    case 'exact':
      if (host !== pattern.host) return false
      break
    case 'self-and-subdomains':
      if (host !== pattern.host && !host.endsWith(`.${pattern.host}`)) return false
      break
    case 'subdomains':
      if (!host.endsWith(`.${pattern.host}`)) return false
      break
  }

  if (pattern.port !== null) {
    const port = url.port || defaultPort(url.protocol)
    if (port !== pattern.port) return false
  }

  if (pattern.path) {
    const prefix = pattern.path
    const path = url.pathname
    if (prefix.endsWith('/')) {
      if (!path.startsWith(prefix) && path !== prefix.slice(0, -1)) return false
    } else if (path !== prefix && !path.startsWith(`${prefix}/`)) {
      return false
    }
  }
  return true
}

export type SitePolicyDecision =
  | { allowed: true }
  | {
      allowed: false
      /** `blocked`: matches a block-list entry; `not-allowed`: an allow-list is set and nothing on it matches; `file`: a file of the computer that the page may not have. */
      reason: 'blocked' | 'not-allowed' | 'file'
      /** The block-list entry that matched (for `blocked`). */
      rule?: string
      /** The host that was refused. */
      host: string
      /** A sentence for the user and the agent. */
      message: string
    }

/** A policy with its patterns parsed once, for checking many URLs. */
export interface CompiledSitePolicy {
  allow: SitePattern[]
  block: SitePattern[]
}

export function compileBrowserSitePolicy(policy: BrowserSitePolicy | null | undefined): CompiledSitePolicy {
  const normalized = normalizeBrowserSitePolicy(policy)
  return {
    allow: parseSitePatternList(normalized.allowList).patterns,
    block: parseSitePatternList(normalized.blockList).patterns,
  }
}

/** Whether the policy restricts anything at all. */
export function isSitePolicyActive(policy: CompiledSitePolicy): boolean {
  return policy.allow.length > 0 || policy.block.length > 0
}

/**
 * Decide whether the built-in browser may open `rawUrl`. Non-web URLs (about:, data:, file:,
 * blob:, the app's own pages) are always allowed; so are strings that are not URLs.
 */
export function evaluateSitePolicy(rawUrl: string, policy: CompiledSitePolicy): SitePolicyDecision {
  if (!isSitePolicyActive(policy)) return { allowed: true }
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return { allowed: true }
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { allowed: true }

  const host = url.hostname.toLowerCase()
  const blockedBy = policy.block.find((pattern) => siteMatchesPattern(url, pattern))
  if (blockedBy) {
    return {
      allowed: false,
      reason: 'blocked',
      rule: blockedBy.raw,
      host,
      message: `${host} is blocked by the browser's site block-list (entry "${blockedBy.raw}"). Change the list in Settings > Browser > Sites.`,
    }
  }
  if (policy.allow.length > 0 && !isLoopbackHost(host) && !policy.allow.some((pattern) => siteMatchesPattern(url, pattern))) {
    return {
      allowed: false,
      reason: 'not-allowed',
      host,
      message: `${host} is not on the browser's site allow-list, so it cannot be opened. Add it in Settings > Browser > Sites.`,
    }
  }
  return { allowed: true }
}
