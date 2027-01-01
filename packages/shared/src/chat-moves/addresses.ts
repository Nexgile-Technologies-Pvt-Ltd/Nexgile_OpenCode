/**
 * Whether two addresses name the same repository of a Git host (CLI-5): on the computer a repository often has the address for
 * SSH, in a workspace always the one for HTTPS. Browser-safe.
 */

interface RepositoryAddress {
  host: string
  /** Of a web address that has its own; an address for SSH does not say which one the pages have. */
  port: string | null
  /** The whole way on the host, small, without `.git`. */
  path: string
}

/** Hosts that have another name for SSH. */
const SSH_NAMES: Readonly<Record<string, string>> = { 'ssh.github.com': 'github.com', 'altssh.gitlab.com': 'gitlab.com', 'altssh.bitbucket.org': 'bitbucket.org', 'ssh.dev.azure.com': 'dev.azure.com', 'vs-ssh.visualstudio.com': 'dev.azure.com' }

export function repositoryAddress(remote: string): RepositoryAddress | null {
  const text = remote.trim()
  let host: string
  let port: string | null = null
  let path: string
  const scp = /^(?:[^@/\s]+@)?([^:/\\\s]{2,}):(?!\/\/)(\S+)$/.exec(text)
  if (scp && !/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    host = scp[1]!
    path = scp[2]!
  } else {
    let url: URL
    try {
      url = new URL(text)
    } catch {
      return null
    }
    const isWeb = url.protocol === 'https:' || url.protocol === 'http:'
    if (!isWeb && !['ssh:', 'git:', 'git+ssh:', 'ssh+git:'].includes(url.protocol)) return null
    host = url.hostname
    if (isWeb) port = url.port
    path = url.pathname
  }
  try {
    path = decodeURIComponent(path)
  } catch {
    // A percent sign that stands for itself
  }
  host = SSH_NAMES[host.toLowerCase()] ?? host.toLowerCase()
  const parts = path.replace(/\.git\/?$/i, '').split('/').filter(Boolean).map(part => part.toLowerCase())
  if (parts.length < 2 || parts.some(part => part === '.' || part === '..')) return null
  return { host: azureHost(host, parts), port, path: parts.join('/') }
}

/** Azure DevOps writes one repository in four ways; all of them become `organisation/project/repository`. */
function azureHost(host: string, parts: string[]): string {
  const old = /^([^.]+)\.visualstudio\.com$/.exec(host)
  if (old) {
    parts.unshift(old[1]!)
    if (parts[1] === 'defaultcollection') parts.splice(1, 1)
  } else if (host !== 'dev.azure.com') return host
  if (parts[0] === 'v3') parts.shift()
  const git = parts.indexOf('_git')
  // `organisation/_git/shop` is short for a project and a repository of the same name
  if (git === 1) parts.splice(1, 1, parts[2] ?? '')
  else if (git > 1) parts.splice(git, 1)
  return 'dev.azure.com'
}

export function isSameRepository(one: string, other: string): boolean {
  const [a, b] = [repositoryAddress(one), repositoryAddress(other)]
  if (!a || !b || a.host !== b.host) return false
  if (a.port !== null && b.port !== null) return a.port === b.port && a.path === b.path
  if (a.path === b.path) return true
  // Only the web address of a server of one's own can have a folder in front (`/scm`, `/git`): the one for SSH leaves it out
  if ((a.port === null) === (b.port === null)) return false
  const [web, ssh] = a.port !== null ? [a.path, b.path] : [b.path, a.path]
  return web.endsWith(`/${ssh}`) && !PUBLIC_HOSTS.has(a.host)
}

/**
 * For comparing repositories without telling their addresses (CTL-14): the one who asks says a checksum of this key, and the one who knows a repository by its
 * web address has the checksums of `keysOfRepository`. The key is among them exactly when `isSameRepository` says yes.
 */
export function repositoryKey(remote: string): string | null {
  const at = repositoryAddress(remote)
  if (!at) return null
  if (PUBLIC_HOSTS.has(at.host)) return `${at.host}/${at.path}`
  return at.port === null ? `ssh ${at.host}/${at.path}` : `web ${at.host}:${at.port}/${at.path}`
}

export function keysOfRepository(webAddress: string): string[] {
  const own = repositoryKey(webAddress)
  const at = repositoryAddress(webAddress)
  if (!own || !at) return []
  if (PUBLIC_HOSTS.has(at.host)) return [own]
  const parts = at.path.split('/')
  return [own, ...parts.slice(0, -1).map((_, from) => `ssh ${at.host}/${parts.slice(from).join('/')}`)]
}

const PUBLIC_HOSTS: ReadonlySet<string> = new Set(['github.com', 'gitlab.com', 'bitbucket.org', 'dev.azure.com'])
