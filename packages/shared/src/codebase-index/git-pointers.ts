/**
 * What a repository names instead of holding it (RPO-11): files kept in Git LFS and submodules. Both are text that others
 * wrote: it is read here, by one set of rules for the runner and platform-api, and nothing it says is ever run or opened
 * as it stands.
 *
 * - **A file kept in Git LFS** is a small text file, its pointer, in Git: a version line, the content's SHA-256 and its
 *   size. `lfsPointerOf` tells it from every other file.
 * - **A submodule** is a commit of another repository at a folder. `.gitmodules` says where that repository is, in the
 *   syntax of Git's settings (`parseGitmodules`). An address is only read for the host and the path of the repository it
 *   means (`submoduleAddress`); whoever fetches it uses the address of the connected repository it is
 *   (`isConnectedAt`), never the one that is written there. A local path, a command (`ext::`) and every other protocol
 *   mean no repository. An SSH address does, as it is how many teams write it, and nothing is fetched over SSH either.
 *
 * Browser-safe and free of Node imports.
 */
import { azureAddressOf } from '../threads/azure-devops.ts'

// ── Git LFS ─────────────────────────────────────────────────────────────────

/** A pointer file is shorter than this (Git LFS' own limit). */
export const LFS_POINTER_MAX_BYTES = 1024

const LFS_VERSION_RE = /^version https:\/\/(?:git-lfs\.github\.com|hawser\.github\.com)\/spec\/v1$/

export interface LfsPointer {
  /** The content's SHA-256, 64 hex characters. */
  oid: string
  size: number
}

/** The pointer that `text`, a whole file, is; null when it is any other file. */
export function lfsPointerOf(text: string): LfsPointer | null {
  if (text.length >= LFS_POINTER_MAX_BYTES || !text.startsWith('version https://')) return null
  const lines = text.split(/\r?\n/)
  if (lines.at(-1) === '') lines.pop()
  if (!LFS_VERSION_RE.test(lines[0]!)) return null
  let oid: string | null = null
  let size: number | null = null
  for (const line of lines.slice(1)) {
    const m = /^([a-z0-9.-]+) (.+)$/.exec(line)
    if (!m) return null
    if (m[1] === 'oid') oid = /^sha256:([0-9a-f]{64})$/.exec(m[2]!)?.[1] ?? null
    else if (m[1] === 'size') size = /^\d{1,15}$/.test(m[2]!) ? Number(m[2]) : null
  }
  return oid !== null && size !== null ? { oid, size } : null
}

// ── submodules ──────────────────────────────────────────────────────────────

export const SUBMODULE_LIMITS = {
  /** Submodules of submodules are followed this far down: one of the repository itself is at 1. */
  depth: 3,
  /** The most of one repository that are looked at, those of its submodules with them. */
  perRepository: 100,
  /** A `.gitmodules` over this is not read. */
  configBytes: 64 * 1024,
  addressChars: 2_048,
  pathChars: 1_000,
} as const

export const GITMODULES_FILE = '.gitmodules'

/**
 * What became of a submodule:
 *
 * - `read`: its repository is connected, and its files at the pinned commit are read;
 * - `not_connected`: its repository is on a host the organisation has a connection to, and is not connected here;
 * - `other_host`: it is on another host;
 * - `refused`: its address is none that is followed (a local path, a command, another protocol);
 * - `no_address`: `.gitmodules` does not say where it is;
 * - `too_deep`: it is a submodule more than `SUBMODULE_LIMITS.depth` levels down;
 * - `commit_missing`: its repository does not have the pinned commit (any more);
 * - `unavailable`: its repository is connected and could not be read this time.
 */
export const SUBMODULE_STATES = ['read', 'not_connected', 'other_host', 'refused', 'no_address', 'too_deep', 'commit_missing', 'unavailable'] as const
export type SubmoduleState = (typeof SUBMODULE_STATES)[number]

/** A submodule as people and agents are told of it. */
export interface Submodule {
  /** Its folder, from the root of the repository that was asked for. */
  path: string
  /** `owner/name` (or a longer path) of its repository, as its address names it; null when the address names none. */
  repository: string | null
  /** The host of that address, when it is not the parent's own. */
  host: string | null
  state: SubmoduleState
}

/** The submodules that are not read. */
export const unreadSubmodules = <S extends Pick<Submodule, 'state'>>(submodules: readonly S[]): S[] => submodules.filter(s => s.state !== 'read')

/** A folder that a submodule may be at: relative, without `.`, `..` or `.git`, and without control characters. */
export function isSubmodulePath(path: string): boolean {
  if (path.length === 0 || path.length > SUBMODULE_LIMITS.pathChars || /[\u0000-\u001f\u007f\\]/.test(path) || path.startsWith('/')) return false
  return path.split('/').every(part => part !== '' && part !== '.' && part !== '..' && part.toLowerCase() !== '.git')
}

/** One value of a line of Git's settings, from after its `=`: quotes, escapes and comments as Git reads them. */
function settingValue(raw: string): string {
  let out = ''
  let quoted = false
  /** The length up to the last character that is no trailing space. */
  let end = 0
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]!
    if (c === '"') {
      quoted = !quoted
      end = out.length
    } else if (c === '\\') {
      const next = raw[++i]
      out += next === 'n' ? '\n' : next === 't' ? '\t' : next === 'b' ? '\b' : (next ?? '')
      end = out.length
    } else if (!quoted && (c === '#' || c === ';')) break
    else {
      out += c
      if (quoted || !/\s/.test(c)) end = out.length
    }
  }
  return out.slice(0, end).replace(/^\s+/, '')
}

/** The address of each submodule by its folder, as `.gitmodules` says it; null for one without an address. */
export function parseGitmodules(text: string): Map<string, string | null> {
  const sections = new Map<string, { path?: string; url?: string }>()
  let section: { path?: string; url?: string } | null = null
  // a line that ends with a backslash goes on in the next one
  for (const raw of text.replace(/^\ufeff/, '').replace(/(^|[^\\])((?:\\\\)*)\\\r?\n/g, '$1$2').split(/\r?\n/)) {
    let line = raw.trim()
    if (line.startsWith('[')) {
      const head = /^\[\s*([A-Za-z0-9.-]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\]/.exec(line)
      const name = head && head[1]!.toLowerCase() === 'submodule' && head[2] !== undefined ? head[2].replace(/\\(.)/g, '$1') : null
      section = null
      if (name !== null) {
        section = sections.get(name) ?? {}
        sections.set(name, section)
      }
      line = head ? line.slice(head[0].length).trim() : ''
    }
    if (!section || !line || line.startsWith('#') || line.startsWith(';')) continue
    const m = /^([A-Za-z][A-Za-z0-9-]*)\s*=(.*)$/.exec(line)
    const key = m?.[1]!.toLowerCase()
    // the last one said holds, as with every setting of Git
    if (key === 'path' || key === 'url') section[key] = settingValue(m![2]!)
  }
  const out = new Map<string, string | null>()
  for (const s of sections.values()) {
    const path = s.path?.replace(/\/+$/, '')
    if (path) out.set(path, s.url || null)
  }
  return out
}

/** Which repository an address means. */
export interface SubmoduleAddress {
  /** In lower case; with its port, except for an SSH address, whose port is not the web server's. */
  host: string
  /** The repository's path on the host, without `.git`. */
  path: string
  ssh: boolean
}

/** Names with `%20` too, as Azure DevOps has them; the path is only compared and shown. */
const PATH_RE = /^(?:[A-Za-z0-9_.~+-]|%[0-9A-Fa-f]{2})+(?:\/(?:[A-Za-z0-9_.~+-]|%[0-9A-Fa-f]{2})+)*$/
const HOST_RE = /^(?:[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?|\[[0-9a-fA-F:.]+\])(?::\d{1,5})?$/

function repositoryPath(raw: string): string | null {
  const path = raw.replace(/\/+$/, '').replace(/\.git$/i, '')
  return PATH_RE.test(path) && path.split('/').every(p => !/^(?:\.|%2e){1,2}$/i.test(p) && !/%(?:2f|5c|[01][0-9a-f]|7f)/i.test(p)) ? path : null
}

/** Azure DevOps' hosts for SSH, the second from before 2018, when an organisation's pages were at `<organisation>.visualstudio.com`. */
const AZURE_SSH_HOSTS = new Set(['ssh.dev.azure.com', 'vs-ssh.visualstudio.com'])

/**
 * The repository that the address `raw` of a submodule means, or null when it means none that is followed. A relative
 * address starts at `parent`, the clone address of the repository that has the submodule. A user name or password in an
 * address is ignored and goes nowhere.
 */
export function submoduleAddress(raw: string, parent: string): SubmoduleAddress | null {
  const address = raw.trim()
  if (address.length === 0 || address.length > SUBMODULE_LIMITS.addressChars || /[\u0000-\u0020\u007f\\]/.test(address)) return null
  if (address.startsWith('./') || address.startsWith('../')) {
    const base = submoduleAddressParts(parent)
    if (!base) return null
    const at = base.path.replace(/\/+$/, '').split('/')
    let rest = address
    while (rest.startsWith('./') || rest.startsWith('../')) {
      if (rest.startsWith('../')) {
        if (at.length === 0) return null
        at.pop()
        rest = rest.slice(3)
      } else rest = rest.slice(2)
    }
    const path = rest && repositoryPath([...at, rest].join('/'))
    return path ? { host: base.host, path, ssh: false } : null
  }
  const web = submoduleAddressParts(address)
  if (web) {
    const path = repositoryPath(web.path)
    if (!path) return null
    const old = /^([a-z0-9-]+)\.visualstudio\.com$/.exec(web.host)
    return old ? { host: 'dev.azure.com', path: `${old[1]}/${path.replace(/^DefaultCollection\//i, '')}`, ssh: false } : { host: web.host, path, ssh: false }
  }
  const ssh = /^(?:ssh|git\+ssh):\/\/(?:[A-Za-z0-9._-]+@)?([^/@:]+)(?::\d{1,5})?\/(.+)$/i.exec(address) ?? /^(?:[A-Za-z0-9._-]+@)?([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+):(?!\/|:)(.+)$/.exec(address)
  if (!ssh || !HOST_RE.test(ssh[1]!)) return null
  const path = repositoryPath(ssh[2]!)
  if (!path) return null
  // Azure DevOps has a host and a path of its own for SSH: the same repository at its web address
  const azure = AZURE_SSH_HOSTS.has(ssh[1]!.toLowerCase()) ? /^v3\/([^/]+\/[^/]+)\/([^/]+)$/i.exec(path) : null
  return azure ? { host: 'dev.azure.com', path: `${azure[1]}/_git/${azure[2]}`, ssh: false } : { host: ssh[1]!.toLowerCase(), path, ssh: true }
}

/** The host and the path of an HTTPS address (HTTP in development), as they are written; null for any other. */
function submoduleAddressParts(address: string): { host: string; path: string } | null {
  const m = /^https?:\/\/(?:[^/@?#]*@)?([^/@?#]+)\/([^?#]+)$/i.exec(address)
  return m && HOST_RE.test(m[1]!) ? { host: m[1]!.toLowerCase().replace(/:443$/, ''), path: m[2]! } : null
}

/** A connected repository, as an address is compared with it. */
export interface ConnectedAddress {
  fullName: string
  cloneUrl: string
}

/** The repository of Azure DevOps that a path of its web addresses means: a project is left out where its repository has its name. */
function azureNameOf(path: string): string | null {
  try {
    return azureAddressOf(decodeURIComponent(path))?.fullName.toLowerCase() ?? null
  } catch {
    return null
  }
}

const withoutPort = (host: string) => host.replace(/:\d+$/, '')

/** Whether `address` means the connected repository `repo`. */
export function isConnectedAt(address: SubmoduleAddress, repo: ConnectedAddress): boolean {
  const own = submoduleAddressParts(repo.cloneUrl)
  if (!own) return false
  // an SSH address has no web server's sub-path and no port of it: the name says which repository it is
  if (address.ssh) return withoutPort(own.host) === address.host && repo.fullName.toLowerCase() === address.path.toLowerCase()
  if (own.host !== address.host) return false
  const azure = azureNameOf(own.path)
  return own.path.replace(/\/+$/, '').replace(/\.git$/i, '').toLowerCase() === address.path.toLowerCase() || (azure !== null && azure === azureNameOf(address.path))
}

/** Whether one of the clone addresses `cloneUrls` is on the host of `address`. */
export function isKnownHost(address: SubmoduleAddress, cloneUrls: Iterable<string>): boolean {
  for (const url of cloneUrls) {
    const own = submoduleAddressParts(url)
    if (own && (address.ssh ? withoutPort(own.host) === address.host : own.host === address.host)) return true
  }
  return false
}

/** How a submodule's repository is named to people: its path, and the host when it is not the one of `parent`. */
export function submoduleName(address: SubmoduleAddress | null, parent: string): Pick<Submodule, 'repository' | 'host'> {
  if (!address) return { repository: null, host: null }
  return { repository: address.path, host: isKnownHost(address, [parent]) ? null : address.host }
}

/** The states of a submodule whose repository is none that is read here: told from its address and its depth alone. */
export type SubmoduleRefusal = Extract<SubmoduleState, 'not_connected' | 'other_host' | 'refused' | 'no_address' | 'too_deep'>

/**
 * Which of the connected `repositories` a submodule means, or why none: `raw` is its address in the `.gitmodules` of the
 * repository cloned from `parent` (null when it has none), and `depth` how far down it is (1 for one of the repository
 * itself).
 */
export function locateSubmodule<R extends ConnectedAddress>(
  raw: string | null,
  at: { parent: string; depth: number },
  repositories: readonly R[],
): Pick<Submodule, 'repository' | 'host'> & ({ connected: R; state: null } | { connected: null; state: SubmoduleRefusal }) {
  const address = raw === null ? null : submoduleAddress(raw, at.parent)
  const name = submoduleName(address, at.parent)
  const none = (state: SubmoduleRefusal) => ({ ...name, connected: null, state })
  if (at.depth > SUBMODULE_LIMITS.depth) return none('too_deep')
  if (raw === null) return none('no_address')
  if (!address) return none('refused')
  const connected = repositories.find(r => isConnectedAt(address, r))
  if (connected) return { ...name, connected, state: null }
  return none(isKnownHost(address, [at.parent, ...repositories.map(r => r.cloneUrl)]) ? 'not_connected' : 'other_host')
}

/** The submodule that the file or folder at `path` is in (or is), the innermost one; null when it is in none. */
export function submoduleOf<S extends Pick<Submodule, 'path'>>(submodules: readonly S[], path: string): S | null {
  let found: S | null = null
  for (const s of submodules) if ((path === s.path || path.startsWith(`${s.path}/`)) && (!found || s.path.length > found.path.length)) found = s
  return found
}
