/**
 * The URLs of a token connection (PLT-06 step 3), normalised before anything is called or stored:
 *
 * - `baseUrl`: at most 2048 characters, `https:`, no user info, query or fragment, the host in lower case, no trailing
 *   slash; a path is kept (a GitLab installed under a sub-path, `https://example.com/gitlab`).
 * - a clone URL: the same rules, on the same host and port as `baseUrl`, with a path; at most 50 in one request.
 *
 * `host` is `hostname`, or `hostname:port` when the port is not 443: what the runner's egress list and its credential
 * helper match on (PLT-15, RUN-03).
 */
export const BASE_URL_MAX = 2048
export const CLONE_URLS_MAX = 50
/** A host name, with its port when that is not 443. */
export const HOST_MAX = 253

export type UrlProblem = { problem: string }

export interface NormalisedBase {
  baseUrl: string
  host: string
}

function parseHttps(text: string, max: number): URL | UrlProblem {
  if (text.length === 0 || text.length > max) return { problem: `must be 1 to ${max} characters` }
  if (/[\u0000- \u007f]/.test(text)) return { problem: 'must not contain spaces or control characters' }
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return { problem: 'is not a URL' }
  }
  if (url.protocol !== 'https:') return { problem: 'must start with https://' }
  if (url.username || url.password) return { problem: 'must not contain a user name or password' }
  if (url.search || text.includes('?')) return { problem: 'must not contain a query' }
  if (url.hash || text.includes('#')) return { problem: 'must not contain a fragment' }
  if (!url.hostname) return { problem: 'has no host' }
  return url
}

const hostOf = (url: URL) => (url.port && url.port !== '443' ? `${url.hostname.toLowerCase()}:${url.port}` : url.hostname.toLowerCase())

/** The connection's base URL, or the problem with it. */
export function normaliseBaseUrl(text: string): NormalisedBase | UrlProblem {
  const url = parseHttps(text.trim(), BASE_URL_MAX)
  if ('problem' in url) return url
  const path = url.pathname.replace(/\/+$/, '')
  const host = hostOf(url)
  if (host.length > HOST_MAX) return { problem: `has a host longer than ${HOST_MAX} characters` }
  return { baseUrl: `https://${host}${path}`, host }
}

/** A clone URL of the connection's host, or the problem with it. */
export function normaliseCloneUrl(text: string, base: NormalisedBase): { cloneUrl: string; path: string } | UrlProblem {
  const url = parseHttps(text.trim(), BASE_URL_MAX)
  if ('problem' in url) return url
  if (hostOf(url) !== base.host) return { problem: `must be on ${base.host}` }
  const path = url.pathname.replace(/\/+$/, '')
  if (path.length < 2 || path.split('/').some((seg) => seg === '..' || seg === '.')) return { problem: 'must name a repository' }
  return { cloneUrl: `https://${base.host}${path}`, path: path.slice(1) }
}

/** The repository's name as people read it: the clone URL's path without `.git`. */
export function repositoryNameOf(path: string): string {
  return path.replace(/\.git$/i, '')
}
