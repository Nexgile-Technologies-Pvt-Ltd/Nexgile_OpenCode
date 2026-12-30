/**
 * What a link to a skill says (BLD-7), without asking anybody: which repository it is, and what stands behind it, a branch, a tag, a commit, a folder
 * or a file. A person copies it from the browser, so it looks as each host writes it, or as `git clone` takes it.
 *
 * - **GitHub**, `github.com/o/r/tree/<ref>/<path>`, also `raw.githubusercontent.com`. **GitLab**, `gitlab.com/g/sub/r/-/tree/<ref>/<path>`.
 *   **Bitbucket**, `bitbucket.org/w/r/src/<ref>/<path>?at=<branch>`. **Azure DevOps**, `dev.azure.com/o/p/_git/r?path=/<path>&version=GB<branch>`, also
 *   `<o>.visualstudio.com`.
 * - **Any other server** by the shape of its links: GitLab, GitHub Enterprise, Azure DevOps Server, Bitbucket Data Center, Gitea and Forgejo of a
 *   company look like the ones above. An address without a known shape is that of the repository itself.
 *
 * A name with a slash and the path behind it look the same: `tree/feature/new/skills` may be the branch `feature` or `feature/new`. Which one it is only
 * the names that the repository has can say (`placeIn`).
 */

/** How the pages of a host look. `null`: nobody knows, and nothing links to them. */
export type HostKind = 'github' | 'gitlab' | 'bitbucket' | 'azure_devops'

export const REF_KINDS = ['default', 'branch', 'tag', 'commit'] as const
export type RefKind = (typeof REF_KINDS)[number]

/** What a link names behind its repository. */
export type Behind =
  /** The default branch, and all of it. */
  | { is: 'nothing' }
  | { is: 'ref'; kind: Exclude<RefKind, 'default'>; name: string; path: string }
  /** The name and the path, not yet told apart. `kind`: the link says whether it is a branch or a tag. */
  | { is: 'words'; kind: 'branch' | 'tag' | null; words: string }

export interface SkillAddress {
  host: HostKind | null
  /** The page of the repository, as it is written everywhere: `https://github.com/acme/skills`. */
  repository: string
  /** What a person calls it: `acme/skills`. */
  name: string
  /** Where Git reads it. The second one is tried when the first one is none. */
  cloneUrls: readonly string[]
  behind: Behind
}

export type AddressProblem =
  /** No address of a page or a repository. */
  | 'no_address'
  /** A password or a token stands in it. */
  | 'password'
  /** It names a person or a company, and no repository. */
  | 'no_repository'
  /** A page of the repository that is none of its files, such as an issue. */
  | 'other_page'

export type AddressRead = { ok: true; address: SkillAddress } | { ok: false; why: AddressProblem }

export const ADDRESS_MAX = 2_000

const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i
const no = (why: AddressProblem): AddressRead => ({ ok: false, why })
const NOTHING: Behind = { is: 'nothing' }

const tidy = (path: string): string => path.split('/').filter((part) => part !== '' && part !== '.').join('/')
const commitAt = (id: string, path = ''): Behind => ({ is: 'ref', kind: 'commit', name: id.toLowerCase(), path: tidy(path) })
const wordsAt = (words: readonly string[], kind: 'branch' | 'tag' | null = null): Behind => {
  const text = tidy(words.join('/'))
  const [, said, rest] = /^refs\/(heads|tags)\/(.+)$/.exec(text) ?? []
  if (rest !== undefined) return { is: 'words', kind: said === 'tags' ? 'tag' : 'branch', words: rest }
  if (text === '' || (kind === null && /^HEAD(?:\/|$)/.test(text))) return text.length > 5 ? { is: 'words', kind: null, words: text } : NOTHING
  const [first, ...path] = text.split('/') as [string, ...string[]]
  return kind === null && COMMIT.test(first) ? commitAt(first, path.join('/')) : { is: 'words', kind, words: text }
}
const refAt = (kind: 'branch' | 'tag', name: string, path = ''): Behind => ({ is: 'ref', kind, name: name.replace(/^refs\/(?:heads|tags)\//, ''), path: tidy(path) })

const encoded = (parts: readonly string[]): string => parts.map(encodeURIComponent).join('/')

interface Link {
  origin: string
  /** Its parts, decoded. */
  parts: readonly string[]
  query: URLSearchParams
}
/** What a host's own rules say about a link. Undefined: it has another shape. */
type Shape = (link: Link) => AddressRead | undefined

function found(host: HostKind | null, origin: string, names: readonly string[], behind: Behind | null, clone: readonly string[] = [`${origin}/${encoded(names)}.git`]): AddressRead {
  if (names.some((name) => name === '' || name.includes('/') || name === '.' || name === '..')) return no('no_address')
  return behind === null ? no('other_page') : { ok: true, address: { host, repository: `${origin}/${encoded(names)}`, name: names.join('/'), cloneUrls: clone, behind } }
}
const withoutGit = (name: string): string => name.replace(/\.git$/i, '')

// ── each host ────────────────────────────────────────────────────────────────

/** Pages of GitHub, and of Gitea with one word more, that are about a repository and none of its files. */
const PAGES_OF_ALL = new Set(['branches', 'tags', 'releases', 'commits', 'settings', 'activity', 'stargazers', 'watchers', 'forks', 'network', 'graphs', 'pulse'])

function behindGitHub([page, ...rest]: readonly string[]): Behind | null {
  if (page === undefined) return NOTHING
  if (['tree', 'blob', 'raw', 'blame', 'edit', 'commits'].includes(page) && rest.length > 0) return wordsAt(rest)
  if (page === 'commit' && rest[0] !== undefined) return commitAt(rest[0])
  if (page === 'releases' && rest[0] === 'tag' && rest.length > 1) return refAt('tag', rest.slice(1).join('/'))
  if (page === 'releases' && rest[0] === 'latest') return null
  return PAGES_OF_ALL.has(page) && rest.length === 0 ? NOTHING : null
}
const github = (origin: string, [owner, repo, ...rest]: readonly string[]): AddressRead => (owner === undefined || repo === undefined ? no('no_repository') : found('github', origin, [owner, withoutGit(repo)], behindGitHub(rest)))

/** GitLab: a repository can stand in groups of groups, and `/-/` ends its name. Links from before 2019 have none. */
function gitlab({ origin, parts, query }: Link): AddressRead {
  const at = parts.indexOf('-')
  const old = at < 0 ? parts.findIndex((part, index) => index >= 2 && ['tree', 'blob', 'raw', 'commit', 'commits', 'tags'].includes(part)) : -1
  const names = parts.slice(0, at >= 0 ? at : old >= 0 ? old : undefined)
  if (names.length < 2) return no('no_repository')
  const own = [...names.slice(0, -1), withoutGit(names.at(-1)!)]
  const [page, ...rest] = parts.slice(at >= 0 ? at + 1 : names.length)
  const type = query.get('ref_type')
  const kind = type === 'tags' ? 'tag' : type === 'heads' ? 'branch' : null
  const behind = (): Behind | null => {
    if (page === undefined) return NOTHING
    if (['tree', 'blob', 'raw', 'blame', 'edit', 'commits'].includes(page) && rest.length > 0) return wordsAt(rest, kind)
    if (page === 'commit' && rest[0] !== undefined) return commitAt(rest[0])
    if ((page === 'tags' || page === 'releases') && rest.length > 0) return rest[0] === 'permalink' ? null : refAt('tag', rest.join('/'))
    return ['tree', 'branches', 'tags', 'releases', 'commits'].includes(page) && rest.length === 0 ? NOTHING : null
  }
  return found('gitlab', origin, own, behind())
}

/** Bitbucket Cloud. A branch with a slash stands in `at`, and the commit that it was at then in the path. */
function bitbucket({ origin, parts: [workspace, repo, page, ...rest], query }: Link): AddressRead {
  if (workspace === undefined || repo === undefined) return no('no_repository')
  const at = query.get('at')
  const behind = (): Behind | null => {
    if (page === undefined) return NOTHING
    if (page === 'src' || page === 'raw' || page === 'annotate') {
      if (rest.length === 0) return NOTHING
      if (!at) return wordsAt(rest)
      // `at` may name a commit too
      return COMMIT.test(at) ? commitAt(at, rest.slice(1).join('/')) : { is: 'words', kind: null, words: tidy([at.replace(/^refs\/(?:heads|tags)\//, ''), ...rest.slice(1)].join('/')) }
    }
    if (page === 'branch' && rest.length > 0) return refAt('branch', rest.join('/'))
    if (page === 'commits') {
      if (rest.length === 0) return NOTHING
      if (rest[0] === 'branch' || rest[0] === 'tag') return rest.length > 1 ? refAt(rest[0], rest.slice(1).join('/')) : null
      return COMMIT.test(rest[0]!) || /^[0-9a-f]{7,}$/i.test(rest[0]!) ? commitAt(rest[0]!) : wordsAt(rest)
    }
    return ['branches', 'downloads', 'tags'].includes(page) && rest.length === 0 ? NOTHING : null
  }
  return found('bitbucket', origin, [workspace, withoutGit(repo)], behind())
}

/** Azure DevOps, and its server. Where stands in the query: `path`, and `version` with two letters before the name. */
function azure({ origin, parts, query }: Link): AddressRead | undefined {
  const at = parts.findIndex((part) => part.toLowerCase() === '_git')
  if (at < 0) return undefined
  const [before, [repo, page, id]] = [parts.slice(0, at), parts.slice(at + 1)]
  if (repo === undefined || before.length === 0) return no('no_repository')
  const own = [...before, '_git', repo]
  const path = query.get('path') ?? ''
  const version = query.get('version') ?? ''
  const name = version.slice(2)
  const behind = (): Behind | null => {
    if (page === 'commit' && id !== undefined) return commitAt(id, path)
    if (page !== undefined && !['branches', 'tags', 'commits', 'pushes'].includes(page)) return null
    if (version.startsWith('GB') && name !== '') return refAt('branch', name, path)
    if (version.startsWith('GT') && name !== '') return refAt('tag', name, path)
    if (version.startsWith('GC') && name !== '') return commitAt(name, path)
    return tidy(path) === '' ? NOTHING : { is: 'words', kind: null, words: `HEAD/${tidy(path)}` }
  }
  const url = `${origin}/${encoded(own)}`
  const read = found('azure_devops', origin, own, behind(), [url])
  // what a person calls it leaves out the word between, and a project that is called like its repository
  return read.ok ? { ok: true, address: { ...read.address, name: [...before.filter((part) => part !== repo), repo].join('/') } } : read
}

/** Bitbucket Data Center: `/projects/KEY/repos/name/browse/<path>?at=<ref>`, for a person `/users/name/repos/…`, and `/scm/KEY/name.git` for Git. */
function bitbucketServer({ origin, parts, query }: Link): AddressRead | undefined {
  const scm = parts.findIndex((part) => part === 'scm')
  if (scm >= 0 && parts.length === scm + 3) {
    const [key, repo] = [parts[scm + 1]!, withoutGit(parts[scm + 2]!)]
    const page = key.startsWith('~') ? ['users', key.slice(1)] : ['projects', key]
    return serverAt(origin, parts.slice(0, scm), page as [string, string], repo, NOTHING)
  }
  const at = parts.findIndex((part, index) => (part === 'projects' || part === 'users') && parts[index + 2] === 'repos')
  if (at < 0 || parts[at + 3] === undefined) return undefined
  const [page, ...rest] = parts.slice(at + 4)
  const ref = query.get('at') ?? query.get('until')
  const behind = (): Behind | null => {
    if (page === 'commits' && rest[0] !== undefined) return commitAt(rest[0])
    if (page !== undefined && !['browse', 'raw', 'commits', 'branches'].includes(page)) return null
    const path = page === 'browse' || page === 'raw' ? rest.join('/') : ''
    if (!ref) return path === '' ? NOTHING : { is: 'words', kind: null, words: `HEAD/${tidy(path)}` }
    if (COMMIT.test(ref)) return commitAt(ref, path)
    if (/^refs\/(?:heads|tags)\//.test(ref)) return refAt(ref.startsWith('refs/tags/') ? 'tag' : 'branch', ref, path)
    return { is: 'words', kind: null, words: tidy(`${ref}/${path}`) }
  }
  return serverAt(origin, parts.slice(0, at), [parts[at]!, parts[at + 1]!], parts[at + 3]!, behind())
}
function serverAt(origin: string, below: readonly string[], [kind, key]: [string, string], repo: string, behind: Behind | null): AddressRead {
  const root = below.length === 0 ? origin : `${origin}/${encoded(below)}`
  const read = found('bitbucket', origin, [...below, kind, key, 'repos', repo], behind, [`${root}/scm/${encoded([kind === 'users' ? `~${key}` : key, repo])}.git`])
  return read.ok ? { ok: true, address: { ...read.address, name: `${kind === 'users' ? '~' : ''}${key}/${repo}` } } : read
}

/** Gitea and Forgejo say in the link whether it is a branch, a tag or a commit. */
function gitea({ origin, parts: [owner, repo, page, kind, ...rest] }: Link): AddressRead | undefined {
  if (!owner || !repo || (page !== 'src' && page !== 'raw' && page !== 'media') || (kind !== 'branch' && kind !== 'tag' && kind !== 'commit') || rest.length === 0) return undefined
  return found('github', origin, [owner, withoutGit(repo)], kind === 'commit' ? commitAt(rest[0]!, rest.slice(1).join('/')) : wordsAt(rest, kind))
}

/** A server of a company: its links have the shape of one of the hosts. */
const SHAPES: readonly Shape[] = [
  azure, bitbucketServer, gitea,
  (link) => (link.parts.includes('-') ? gitlab(link) : undefined),
  ({ origin, parts }) => (parts.length > 3 && ['tree', 'blob', 'raw', 'blame', 'commit', 'commits', 'releases'].includes(parts[2]!) ? github(origin, parts) : undefined),
]

function elsewhere(link: Link): AddressRead {
  for (const shape of SHAPES) {
    const read = shape(link)
    if (read) return read
  }
  const { origin, parts } = link
  if (parts.length === 0) return no('no_repository')
  const said = `${origin}/${encoded(parts)}`
  const own = [...parts.slice(0, -1), withoutGit(parts.at(-1)!)]
  return found(null, origin, own, NOTHING, /\.git$/i.test(said) ? [said] : [`${said}.git`, said])
}

// ── a link ───────────────────────────────────────────────────────────────────

/** `git@github.com:acme/skills.git` and `git@ssh.dev.azure.com:v3/o/p/r`, as an address of the web. */
function withoutSsh(text: string): string {
  const [, host, path] = /^(?:ssh:\/\/)?(?:[\w.-]+@)?([\w.-]+\.[a-z][\w-]*)(?::\d+(?=\/))?[:/](?!\/)(.+)$/i.exec(text) ?? []
  if (host === undefined || path === undefined) return text
  if (/^(?:ssh\.dev\.azure\.com|vs-ssh\.visualstudio\.com)$/i.test(host)) {
    const [, owner, project, repo] = path.split('/')
    return `https://dev.azure.com/${owner}/${project}/_git/${repo}`
  }
  return `https://${host}/${path}`
}

export function readAddress(said: string): AddressRead {
  const text = said.trim().replace(/^<(.*)>$/, '$1').replace(/^git\+(?=https?:|ssh:)/i, '')
  // a sign that nobody sees may hide another address
  if (text === '' || text.length > ADDRESS_MAX || /[\s\p{Cc}\p{Cf}\\]/u.test(text)) return no('no_address')
  const isSsh = /^ssh:\/\//i.test(text) || /^[\w.-]+@[\w.-]+:(?!\/\/)/.test(text)
  const whole = isSsh ? withoutSsh(text) : /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`
  if (!/^https?:\/\//i.test(whole) || !URL.canParse(whole)) return no('no_address')
  const url = new URL(whole)
  if (url.password !== '' || /^(?:gh[a-z]_|github_pat_|glpat-|ATATT|ATBB)/.test(url.username)) return no('password')
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (!host.includes('.') && !host.startsWith('[')) return no('no_address')
  let parts: string[]
  try {
    parts = url.pathname.split('/').filter((part) => part !== '').map(decodeURIComponent)
  } catch {
    return no('no_address')
  }
  if (parts.some((part) => /[\p{Cc}\\]/u.test(part) || part === '..')) return no('no_address')
  const link: Link = { origin: `https://${host}${url.port && url.port !== '80' ? `:${url.port}` : ''}`, parts, query: url.searchParams }
  switch (host) {
    case 'github.com': case 'www.github.com': return github('https://github.com', parts)
    case 'raw.githubusercontent.com': return parts.length > 2 ? github('https://github.com', [parts[0]!, parts[1]!, 'raw', ...parts.slice(2)]) : no('no_repository')
    case 'gitlab.com': case 'www.gitlab.com': return gitlab({ ...link, origin: 'https://gitlab.com' })
    case 'bitbucket.org': case 'www.bitbucket.org': return bitbucket({ ...link, origin: 'https://bitbucket.org' })
    case 'dev.azure.com': return azure(link) ?? no('no_repository')
    default: {
      const [, owner] = /^([a-z0-9-]+)\.visualstudio\.com$/.exec(host) ?? []
      if (owner === undefined) return elsewhere(link)
      const own = parts[0]?.toLowerCase() === 'defaultcollection' ? parts.slice(1) : parts
      // one project that is called like its repository is left out of the old address
      return azure({ ...link, origin: 'https://dev.azure.com', parts: [owner, ...own] }) ?? no('no_repository')
    }
  }
}

// ── the place in the repository ──────────────────────────────────────────────

/** A name that a repository has: a branch, a tag, or its default branch. */
export interface KnownRef {
  /** `refs/heads/main`, `refs/tags/v1`, or `HEAD`. */
  name: string
  sha: string
  /** Of `HEAD`: the branch that it stands for. */
  target: string | null
}
export interface PlaceSaid {
  ref: { kind: RefKind; /** Null for a default branch that has no name. */ name: string | null }
  commit: string
  path: string
}

/** The names that have to be asked for, so that `placeIn` can tell the name from the path. */
export function namesNeeded(behind: Behind): string[] {
  if (behind.is === 'nothing' || (behind.is === 'ref' && behind.kind === 'commit')) return ['HEAD']
  if (behind.is === 'ref') return ['HEAD', `refs/${behind.kind === 'tag' ? 'tags' : 'heads'}/${behind.name}`]
  const [first] = behind.words.split('/') as [string]
  return ['HEAD', ...(behind.kind === 'tag' ? [] : [`refs/heads/${first}`]), ...(behind.kind === 'branch' ? [] : [`refs/tags/${first}`])]
}

/**
 * The commit and the path that a link means, with the names of the repository. Null: it has no such branch, tag or commit. Where a branch and a tag
 * have one name it is the branch, and of two that both fit it is the longer one, because the shorter one cannot be there beside it.
 */
export function placeIn(behind: Behind, refs: readonly KnownRef[]): PlaceSaid | null {
  const byName = new Map(refs.map((ref) => [ref.name, ref]))
  const head = byName.get('HEAD')
  const ofHead = (path: string): PlaceSaid | null => (head ? { ref: { kind: 'default', name: head.target?.replace(/^refs\/heads\//, '') ?? null }, commit: head.sha, path } : null)
  if (behind.is === 'nothing') return ofHead('')
  if (behind.is === 'ref') {
    const { kind, name, path } = behind
    if (kind === 'commit') return COMMIT.test(name) ? { ref: { kind, name }, commit: name, path } : null
    const ref = byName.get(`refs/${kind === 'tag' ? 'tags' : 'heads'}/${name}`)
    return ref ? { ref: { kind, name }, commit: ref.sha, path } : null
  }
  const parts = behind.words.split('/')
  for (let many = parts.length; many > 0; many--) {
    const [name, path] = [parts.slice(0, many).join('/'), parts.slice(many).join('/')]
    for (const kind of ['branch', 'tag'] as const) {
      if (behind.kind !== null && behind.kind !== kind) continue
      const ref = byName.get(`refs/${kind === 'tag' ? 'tags' : 'heads'}/${name}`)
      if (ref) return { ref: { kind, name }, commit: ref.sha, path }
    }
  }
  if (behind.kind !== null) return null
  if (parts[0] === 'HEAD') return ofHead(parts.slice(1).join('/'))
  return null
}

// ── what an organisation allows ──────────────────────────────────────────────

/** Whether one line of the list, such as `github.com/acme` or `git.acme.example`, is this repository or something above it. */
export function isBelow(line: string, repository: string): boolean {
  const wordsOf = (address: string): string => {
    const [host, ...path] = address.replace(/^https:\/\//, '').split('/')
    const below = decodeURIComponent(path.join('/'))
    // these four take capital and small letters for the same. On another server two people can differ in nothing else
    return `${host!.toLowerCase()}/${SAME_LETTERS.has(host!.toLowerCase()) ? below.toLowerCase() : below}`.replace(/\/$/, '')
  }
  const [own, asked] = [wordsOf(line), wordsOf(repository)]
  return asked === own || asked.startsWith(`${own}/`)
}
const SAME_LETTERS = new Set(['github.com', 'gitlab.com', 'bitbucket.org', 'dev.azure.com'])

/** One line of the list as it is kept: a server, and maybe what stands on it. Null: it is none. */
export function allowedLine(said: string): string | null {
  const text = said.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '')
  if (text === '' || text.length > 300 || /[\s\p{Cc}\p{Cf}\\?#@*]/u.test(text) || !URL.canParse(`https://${text}`)) return null
  const url = new URL(`https://${text}`)
  const host = url.hostname.toLowerCase()
  if (!host.includes('.') || url.pathname.split('/').some((part) => part === '..')) return null
  return `${host}${url.port ? `:${url.port}` : ''}${url.pathname.replace(/\/+$/, '').replace(/\.git$/i, '')}`
}
