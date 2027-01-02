/**
 * Git remote URL → GitHub repository coordinates. Pure; the forms git itself accepts:
 * `git@host:owner/repo(.git)`, `ssh://[user@]host[:port]/owner/repo(.git)`,
 * `https://[user[:token]@]host/owner/repo(.git)`, `git://host/owner/repo(.git)`.
 */
import { azureAddressOf } from '@nexgile/shared/threads/azure-devops'
import { BITBUCKET_CLOUD_HOST, bitbucketAddressOf } from '@nexgile/shared/threads/bitbucket'
import { remoteHost } from '@nexgile/shared/slash-commands/batch'

/** RUN-19, RPO-3.3: the hosts besides GitHub whose requests the cloud runner reads. */
export type ExtraHostKind = 'gitlab' | 'azure_devops' | 'bitbucket'

export interface RepoCoordinates {
  /** Lower-cased host, e.g. `github.com` or a GitHub Enterprise host */
  host: string
  owner: string
  repo: string
  /**
   * RUN-19: a GitLab project (`owner` is its namespace, `group/sub`); RPO-3.3: a repository of Azure DevOps (`owner` is
   * `organisation/project`, the names as people see them); RPO-4: one of Bitbucket (`owner` is the workspace or the project's
   * key); absent for GitHub.
   */
  kind?: ExtraHostKind
}

/** RUN-19, RPO-3.3, RPO-4: a Git host whose remotes the watcher reads (the cloud runner's connections). */
export interface ExtraRemoteHost {
  /** Lower-cased host name without the port, as `parseRemoteUrl` gives it. */
  host: string
  /**
   * The ports of the server's HTTP(S) addresses, `''` for the protocol's own (#1839). An HTTP(S) remote with another port is
   * not this server's: a GitHub server can have the same host name. Absent: any port.
   */
  ports?: readonly string[]
  /** The server's sub-path, without leading or trailing slash (`''` at the root); on Azure DevOps the organisation, on Bitbucket Cloud the workspace. */
  pathPrefix: string
  kind: ExtraHostKind
}

let extraHosts: ExtraRemoteHost[] = []

/**
 * RUN-19: GitLab servers whose remotes `parseRemoteUrl` reads with any number of path segments after the sub-path
 * (`group/sub/project`), as `{ owner: 'group/sub', repo: 'project', kind: 'gitlab' }`, and organisations of Azure DevOps,
 * whose `https://dev.azure.com/<organisation>/<project>/_git/<repository>` is `{ owner: 'organisation/project', repo,
 * kind: 'azure_devops' }`; and Bitbucket's workspaces and servers, as `{ owner: 'workspace', repo, kind: 'bitbucket' }`.
 * Null clears them. The desktop never sets it.
 */
export function setExtraRemoteHosts(hosts: ExtraRemoteHost[] | null): void {
  extraHosts = (hosts ?? []).map(h => ({ host: h.host.toLowerCase(), ...(h.ports ? { ports: [...h.ports] } : {}), pathPrefix: h.pathPrefix.replace(/^\/+|\/+$/g, ''), kind: h.kind }))
}

/** #2305: whether one is connected, so that an agent can work on a request that it has no command line for. */
export const hasExtraRemoteHosts = (): boolean => extraHosts.length > 0

const ANY_SCP = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/)(\S+?)\/?$/
const ANY_URL = /^(?:ssh|https?|git|git\+ssh):\/\/(?:[^@/\s]+@)?([^/:\s]+)(?::\d+)?\/(\S+?)\/?$/

/** A web address's port as the connections name it: `''` when it is the protocol's own. */
const webPort = (secure: boolean, port: string | undefined) => (!port || port === (secure ? '443' : '80') ? '' : port)

/**
 * The host, the port and the decoded path of an HTTPS remote (SSH ones of Azure DevOps and Bitbucket are not read: the
 * runner has no key).
 */
function webRemote(url: string): { host: string; port: string; path: string } | null {
  const match = /^http(s?):\/\/(?:[^@/\s]+@)?([^/:\s]+)(?::(\d+))?\/(\S+)$/i.exec(url)
  if (!match) return null
  try {
    return { host: match[2]!.toLowerCase(), port: webPort(!!match[1], match[3]), path: decodeURIComponent(match[4]!) }
  } catch {
    return null
  }
}

/** Whether a remote on `port` can be the connection's: `null` is a remote that is no web address, whose port says nothing. */
const onPort = (extra: ExtraRemoteHost, port: string | null) => port === null || !extra.ports || extra.ports.includes(port)

const isConnected = (kind: ExtraHostKind, host: string, port: string, prefix: string) =>
  extraHosts.some(e => e.kind === kind && e.host === host && onPort(e, port) && e.pathPrefix.toLowerCase() === prefix.toLowerCase())

/** A remote of a connected organisation of Azure DevOps. */
function parseAzure({ host, port, path }: { host: string; port: string; path: string }): RepoCoordinates | null {
  const at = azureAddressOf(path)
  if (!at || at.pullRequest !== null || !isConnected('azure_devops', host, port, at.organisation)) return null
  return { host, owner: `${at.organisation}/${at.project}`, repo: at.repository, kind: 'azure_devops' }
}

/** A remote of a connected workspace of Bitbucket Cloud or of a connected Data Center server. */
function parseBitbucket({ host, port, path }: { host: string; port: string; path: string }): RepoCoordinates | null {
  const at = bitbucketAddressOf(host, path)
  if (!at || at.pullRequest !== null) return null
  const [owner, repo] = at.fullName.split('/') as [string, string]
  return isConnected('bitbucket', host, port, host === BITBUCKET_CLOUD_HOST ? owner : at.pathPrefix) ? { host, owner, repo, kind: 'bitbucket' } : null
}

function parseExtra(url: string): RepoCoordinates | null {
  if (extraHosts.length === 0) return null
  const web = webRemote(url)
  const known = web && (parseAzure(web) ?? parseBitbucket(web))
  if (known) return known
  const scp = !/^[a-z][a-z0-9+.-]*:\/\//i.test(url)
  const match = (scp ? ANY_SCP : ANY_URL).exec(url)
  if (!match) return null
  const host = match[1]!.toLowerCase()
  const path = match[2]!.replace(/\.git$/i, '')
  for (const extra of extraHosts) {
    if (extra.host !== host || extra.kind !== 'gitlab' || !onPort(extra, web ? web.port : null)) continue
    let rest = path
    // An SSH remote names the project without the HTTPS sub-path
    if (extra.pathPrefix && !scp && !/^(?:ssh|git\+ssh):/i.test(url)) {
      if (!rest.toLowerCase().startsWith(`${extra.pathPrefix.toLowerCase()}/`)) continue
      rest = rest.slice(extra.pathPrefix.length + 1)
    }
    const segments = rest.split('/')
    if (segments.length < 2 || segments.some(s => !s || s === '.' || s === '..' || /[\s%?#]/.test(s))) continue
    return { host, owner: segments.slice(0, -1).join('/'), repo: segments.at(-1)!, kind: extra.kind }
  }
  return null
}

const SCP_LIKE = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/)([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/
const URL_LIKE = /^(?:ssh|https?|git|git\+ssh):\/\/(?:[^@/\s]+@)?([^/:\s]+)(?::\d+)?\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/

export function parseRemoteUrl(url: string): RepoCoordinates | null {
  const trimmed = url.trim()
  const extra = parseExtra(trimmed)
  if (extra) return extra
  const match = URL_LIKE.exec(trimmed) ?? SCP_LIKE.exec(trimmed)
  if (!match) return null
  const [, host, owner, repo] = match
  if (!host || !owner || !repo) return null
  return { host: host.toLowerCase(), owner, repo }
}

const HOST_NAMES: Readonly<Record<ExtraHostKind, string>> = { gitlab: 'GitLab', azure_devops: 'Azure DevOps', bitbucket: 'Bitbucket' }

/**
 * The name of the Git host a remote is on when that is surely not GitHub: a connected one (the cloud runner's), or one
 * known by its address. Null for GitHub, for a server that does not tell (GitHub Enterprise under any name), and for a folder.
 */
export function otherHostName(url: string): string | null {
  const kind = parseRemoteUrl(url)?.kind
  if (kind) return HOST_NAMES[kind]
  const host = remoteHost(url)
  if (!host) return null
  if (/(?:^|\.)gitlab\./.test(host)) return HOST_NAMES.gitlab
  if (/(?:^|\.)bitbucket\./.test(host)) return HOST_NAMES.bitbucket
  return /(?:^|\.)dev\.azure\.com$|\.visualstudio\.com$/.test(host) ? HOST_NAMES.azure_devops : null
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
