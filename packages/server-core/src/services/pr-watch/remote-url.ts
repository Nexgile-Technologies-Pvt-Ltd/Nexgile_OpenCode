/**
 * Git remote URL → GitHub repository coordinates. Pure; the forms git itself accepts:
 * `git@host:owner/repo(.git)`, `ssh://[user@]host[:port]/owner/repo(.git)`,
 * `https://[user[:token]@]host/owner/repo(.git)`, `git://host/owner/repo(.git)`.
 */

export interface RepoCoordinates {
  /** Lower-cased host, e.g. `github.com` or a GitHub Enterprise host */
  host: string
  owner: string
  repo: string
}

const SCP_LIKE = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/)([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/
const URL_LIKE = /^(?:ssh|https?|git|git\+ssh):\/\/(?:[^@/\s]+@)?([^/:\s]+)(?::\d+)?\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/

export function parseRemoteUrl(url: string): RepoCoordinates | null {
  const trimmed = url.trim()
  const match = URL_LIKE.exec(trimmed) ?? SCP_LIKE.exec(trimmed)
  if (!match) return null
  const [, host, owner, repo] = match
  if (!host || !owner || !repo) return null
  return { host: host.toLowerCase(), owner, repo }
}

/** GitHub.com itself; other hosts are only used when they have a `gh` login (GitHub Enterprise). */
export function isGitHubDotCom(host: string): boolean {
  return host === 'github.com' || host === 'www.github.com'
}

/** The host's own GitHub (the cloud runner's `GITHUB_API_URL`, RUN-03): its web host and API URL. */
export interface GitHubApiBase {
  /** The lower-cased host name of its web URL, without a port, as `parseRemoteUrl` gives it */
  webHost: string
  /** `https://api.github.com`, a GitHub Enterprise Server's `https://<host>/api/v3`, or a fake's URL */
  apiUrl: string
}

let apiBase: GitHubApiBase | null = null

/** Sets (or clears, with null) the GitHub whose GraphQL the PR watcher uses for that host. The desktop never sets it. */
export function setGitHubApiBase(base: GitHubApiBase | null): void {
  apiBase = base ? { webHost: base.webHost.toLowerCase(), apiUrl: base.apiUrl.replace(/\/+$/, '') } : null
}

/**
 * GraphQL endpoint for a host: the configured GitHub's (`<api>/graphql`, or `/api/graphql` for an API URL
 * ending in `/api/v3`), github.com's, or GitHub Enterprise Server's `/api/graphql`.
 */
export function graphqlEndpoint(host: string): string {
  if (apiBase && host.toLowerCase() === apiBase.webHost) {
    return /\/api\/v3$/.test(apiBase.apiUrl) ? apiBase.apiUrl.replace(/\/api\/v3$/, '/api/graphql') : `${apiBase.apiUrl}/graphql`
  }
  return isGitHubDotCom(host) ? 'https://api.github.com/graphql' : `https://${host}/api/graphql`
}
