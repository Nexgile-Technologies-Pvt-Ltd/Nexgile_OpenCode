/**
 * RPO-11: the submodules of a connected repository, as its Git host tells them. A submodule is a folder that names a
 * commit of another repository; `.gitmodules` says which repository. That text is only read for the repository it means
 * (`locateSubmodule` of `@nexgile/shared/codebase-index/git-pointers`, the rules the runners have too): nothing is
 * asked of an address in it. The files of a submodule are read from the repository the project is connected to under
 * that name, with that connection's own access, at the commit that is pinned; of any other submodule only its folder and
 * its repository's name are known, and why it is not read (`SubmoduleState`).
 *
 * - `submodulesOf` lists them, those of submodules three levels down and at most 100 of a repository
 *   (`SUBMODULE_LIMITS`): two calls for each submodule that is read (the commit, its own `.gitmodules`), kept by the
 *   commit (`TreeCache`), and the list of files only of one that has submodules itself.
 * - `linksIntoSubmodules` checks document links that lead into them. A link whose file is there belongs to the
 *   submodule's own repository from then on (`spec_document_links.submodule_repository_id`, `submodule_path`): the code
 *   coverage, the drift checks and the lookups of linked documents count it there (link-repository.ts).
 *
 * `specs.submodules` (a kill switch) off: nothing of a submodule is read, and a link into one is `unchecked`.
 *
 * Logs: `specs.submodules.unavailable` (the connection, the error and the host's status code); never paths or addresses.
 */
import type { DocumentLinkStatus } from '@nexgile/platform-client'
import { GITMODULES_FILE, isSubmodulePath, locateSubmodule, parseGitmodules, SUBMODULE_LIMITS, submoduleOf, type Submodule, type SubmoduleState } from '@nexgile/shared/codebase-index/git-pointers'
import type { Logger } from '../../observability/logger.ts'
import { blobUpTo, type GitHostClient, type GitTreeEntry, type RepoRef } from '../repo-sync/git-host.ts'
import { hostFailureOf } from '../repo-sync/host-errors.ts'
import type { ConnectedRepository } from '../repo-sync/store.ts'
import { treeOf, type PinnedCommit, type RepositoryTree, type TreeCache } from './tree-cache.ts'
import { knownBlob } from './tree-store.ts'

/** A repository of the project, with the address that tells which submodules mean it. */
export type SubmoduleRepository = ConnectedRepository & { cloneUrl: string }

export interface SubmodulesEnv {
  host: (orgId: string, repo: ConnectedRepository) => GitHostClient
  trees: TreeCache
  logger: Pick<Logger, 'warn'>
  /** `specs.submodules` for the organisation; on when not given (unit tests). */
  submodules?: (orgId: string) => boolean
}

export interface PlacedSubmodule extends Submodule {
  /** Where its files are; null for one that is not read. */
  at: { repository: SubmoduleRepository; commitSha: string; treeSha: string } | null
}

export interface SubmodulesOptions {
  /** Whether a connected repository may be read now (its host's switch, and whether the agent may read it: BRN-4). */
  readable: (repo: SubmoduleRepository) => boolean
  /** Only the submodules that one of these paths is in, or is. */
  within?: readonly string[]
  /** Throws a failure of a host that is worth trying again, instead of saying `unavailable`. */
  strict?: boolean
}

/** Submodules looked at at once. */
const AT_ONCE = 8
/** Folders of a submodule that are listed for links, where the host lists a tree in pages (GitLab). */
const FOLDERS_LISTED = 100
/** Paths that are asked for one by one, where the host's one list of a large repository is cut (GitHub). */
const PATHS_ASKED = 200

const refOf = (orgId: string, repo: ConnectedRepository): RepoRef => ({ orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name })
const parentOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')))

interface Pin {
  /** From the root of the repository that has the submodule. */
  path: string
  commitSha: string
}

/** The folder of the submodule that `path` is in, or is, in a repository's own list of files; null when it is in none. */
export function submoduleFolderOf(tree: Pick<RepositoryTree, 'files'>, path: string): string | null {
  for (let i = path.indexOf('/'); i > 0; i = path.indexOf('/', i + 1)) if (tree.files.get(path.slice(0, i))?.type === 'commit') return path.slice(0, i)
  return tree.files.get(path)?.type === 'commit' ? path : null
}

/** The submodules of `parent` at the commit of `tree` (see the file comment), by path. */
export async function submodulesOf(
  env: SubmodulesEnv,
  orgId: string,
  parent: SubmoduleRepository,
  tree: RepositoryTree,
  repositories: readonly SubmoduleRepository[],
  opts: SubmodulesOptions,
): Promise<PlacedSubmodule[]> {
  if (env.submodules && !env.submodules(orgId)) return []
  const wanted = (path: string) => !opts.within || opts.within.some((w) => w === path || w.startsWith(`${path}/`))
  const pins = [...tree.files].flatMap(([path, f]) => (f.type === 'commit' && isSubmodulePath(path) && wanted(path) ? [{ path, commitSha: f.sha }] : []))
  if (pins.length === 0) return []
  const out: PlacedSubmodule[] = []
  const host = env.host(orgId, parent)
  const ref = refOf(orgId, parent)

  const pinned = async (repo: SubmoduleRepository, commitSha: string): Promise<PinnedCommit | null> => {
    const known = env.trees.pinned(repo.id, commitSha)
    if (known) return known
    const of = env.host(orgId, repo)
    const commit = await of.getCommit(refOf(orgId, repo), commitSha)
    if (!commit) return null
    const file = await of.readFileAt(refOf(orgId, repo), commitSha, GITMODULES_FILE, SUBMODULE_LIMITS.configBytes)
    const found: PinnedCommit = { treeSha: commit.treeSha, gitmodules: file === null ? null : file.bytes ? new TextDecoder().decode(file.bytes) : '' }
    env.trees.putPinned(repo.id, commitSha, found)
    return found
  }

  /** The submodules at one level: `config` is the `.gitmodules` of the repository that has them. */
  const level = async (at: { repository: SubmoduleRepository; prefix: string; depth: number }, found: readonly Pin[], config: string): Promise<void> => {
    const addresses = parseGitmodules(config)
    const room = found.slice(0, SUBMODULE_LIMITS.perRepository - out.length)
    for (let i = 0; i < room.length; i += AT_ONCE) {
      const placed = await Promise.all(
        room.slice(i, i + AT_ONCE).map(async (pin) => {
          const { connected, state, ...name } = locateSubmodule(addresses.get(pin.path) ?? null, { parent: at.repository.cloneUrl, depth: at.depth }, repositories)
          const say = (s: SubmoduleState, where: PlacedSubmodule['at'] = null, commit: PinnedCommit | null = null) => ({ submodule: { path: at.prefix + pin.path, ...name, state: s, at: where }, commit })
          if (!connected) return say(state)
          if (!opts.readable(connected)) return say('unavailable')
          try {
            const commit = await pinned(connected, pin.commitSha)
            return commit ? say('read', { repository: connected, commitSha: pin.commitSha, treeSha: commit.treeSha }, commit) : say('commit_missing')
          } catch (err) {
            const f = hostFailureOf(err)
            if (opts.strict && retriable(err)) throw err
            env.logger.warn('A submodule could not be read', { event: 'specs.submodules.unavailable', repository_id: connected.id, error: f?.kind ?? (err instanceof Error ? err.name : 'unknown'), status: f?.status ?? null })
            return say('unavailable')
          }
        }),
      )
      out.push(...placed.map((p) => p.submodule))
      for (const { submodule, commit } of placed) {
        if (!submodule.at || !commit?.gitmodules || out.length >= SUBMODULE_LIMITS.perRepository) continue
        const { repository } = submodule.at
        const prefix = `${submodule.path}/`
        try {
          const inner = (await pinsIn(env, orgId, submodule.at, commit.gitmodules)).filter((p) => wanted(prefix + p.path))
          if (inner.length > 0) await level({ repository, prefix, depth: at.depth + 1 }, inner, commit.gitmodules)
        } catch (err) {
          if (opts.strict) throw err
          // its own files can still be read: only its submodules are not known this time
          env.logger.warn('The submodules of a submodule could not be listed', { event: 'specs.submodules.unavailable', repository_id: repository.id, error: hostFailureOf(err)?.kind ?? 'unknown', status: hostFailureOf(err)?.status ?? null })
        }
      }
    }
  }

  // a list made from a comparison does not say which commit a submodule that changed is pinned to
  const known = await pinsKnown(host, ref, tree, pins)
  await level({ repository: parent, prefix: '', depth: 1 }, known, await gitmodulesOf(env.trees, host, ref, tree))
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

/** Whether the job should read again later: the host is busy, limits calls or does not answer. */
function retriable(err: unknown): boolean {
  const f = hostFailureOf(err)
  return f?.kind === 'rate_limited' || (f?.kind === 'unavailable' && f.retry)
}

async function gitmodulesOf(trees: TreeCache, host: GitHostClient, ref: RepoRef, tree: RepositoryTree): Promise<string> {
  const file = await knownBlob(host, ref, tree, GITMODULES_FILE)
  if (!file?.sha || file.type !== 'blob' || file.link || (file.size !== null && file.size > SUBMODULE_LIMITS.configBytes)) return ''
  const known = trees.text(file.sha)
  if (known !== undefined) return known
  const bytes = await blobUpTo(host, ref, file.sha, SUBMODULE_LIMITS.configBytes)
  const text = bytes ? new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) : ''
  trees.putText(file.sha, text)
  return text
}

/** The pins with the commit of each; one whose commit nobody tells is left out. */
async function pinsKnown(host: GitHostClient, ref: RepoRef, tree: RepositoryTree, pins: readonly Pin[]): Promise<Pin[]> {
  const folders = new Map<string, Promise<GitTreeEntry[] | null>>()
  const known = await Promise.all(
    pins.map(async (pin) => {
      if (pin.commitSha || !host.readFolder) return pin
      const folder = parentOf(pin.path)
      if (!folders.has(folder)) folders.set(folder, host.readFolder(ref, tree.commitSha, folder))
      const entry = (await folders.get(folder)!)?.find((e) => e.path === pin.path && e.type === 'commit')
      if (entry) tree.files.set(pin.path, { ...tree.files.get(pin.path)!, sha: entry.sha })
      return { path: pin.path, commitSha: entry?.sha ?? '' }
    }),
  )
  return known.filter((p) => p.commitSha !== '')
}

/** The submodules of a submodule: from its list of files, or from the folders that its `.gitmodules` names. */
async function pinsIn(env: SubmodulesEnv, orgId: string, at: NonNullable<PlacedSubmodule['at']>, gitmodules: string): Promise<Pin[]> {
  const host = env.host(orgId, at.repository)
  const paths = [...parseGitmodules(gitmodules).keys()].filter(isSubmodulePath).slice(0, SUBMODULE_LIMITS.perRepository)
  if (!host.readFolder) {
    const tree = await treeAt(env.trees, host, refOf(orgId, at.repository), at, [])
    return [...tree.files].flatMap(([path, f]) => (f.type === 'commit' && isSubmodulePath(path) ? [{ path, commitSha: f.sha }] : []))
  }
  const entries = await foldersOf(host, refOf(orgId, at.repository), at.commitSha, paths)
  return entries.flatMap((e) => (e.type === 'commit' && paths.includes(e.path) ? [{ path: e.path, commitSha: e.sha }] : []))
}

/** The entries of the folders that `paths` are in. */
async function foldersOf(host: GitHostClient, ref: RepoRef, commitSha: string, paths: readonly string[]): Promise<GitTreeEntry[]> {
  const folders = [...new Set(paths.map(parentOf))].slice(0, FOLDERS_LISTED)
  const out: GitTreeEntry[] = []
  for (let i = 0; i < folders.length; i += AT_ONCE) {
    for (const entries of await Promise.all(folders.slice(i, i + AT_ONCE).map((folder) => host.readFolder!(ref, commitSha, folder)))) out.push(...(entries ?? []))
  }
  return out
}

/**
 * The files of a repository at a commit that is not its default branch's (a submodule's pinned one, a release's: RPO-10):
 * the whole list where the host gives it in one call (kept like the others), else those of the folders that `paths` are
 * in, which is no list of the repository and is not kept. A list that GitHub cut is kept as it is, and what it does not
 * have of `paths` is asked for.
 */
export async function treeAt(trees: TreeCache, host: GitHostClient, ref: RepoRef, at: { commitSha: string; treeSha: string }, paths: readonly string[]): Promise<RepositoryTree> {
  const known = trees.tree(ref.repositoryId, at.commitSha)
  // a list that was cut says less than the folders that are asked for
  if (known && !(known.truncated && host.readFolder)) return withAsked(host, ref, known, paths)
  if (host.readFolder) return treeOf(ref.repositoryId, at.commitSha, { entries: await foldersOf(host, ref, at.commitSha, paths), truncated: new Set(paths.map(parentOf)).size > FOLDERS_LISTED })
  const tree = treeOf(ref.repositoryId, at.commitSha, await host.readTreeListing(ref, at.treeSha))
  trees.putTree(tree)
  return withAsked(host, ref, tree, paths)
}

const depthOf = (path: string): number => path.split('/').length

/**
 * `tree`, when it was cut, with what the host has at those of `paths` that it does not list: the deepest first, because one that is there says
 * that its folders are. It is whole for these paths then, unless there are more than `PATHS_ASKED`.
 */
async function withAsked(host: GitHostClient, ref: RepoRef, tree: RepositoryTree, paths: readonly string[]): Promise<RepositoryTree> {
  if (!tree.truncated || !host.pathAt) return tree
  const listed = (of: RepositoryTree, path: string) => of.files.has(path) || of.folders.has(path)
  const absent = [...new Set(paths)].filter((p) => !listed(tree, p)).sort((a, b) => depthOf(b) - depthOf(a))
  if (absent.length === 0) return tree
  const found: GitTreeEntry[] = []
  let there = treeOf(tree.repositoryId, tree.commitSha, { entries: [], truncated: false })
  let asked = 0
  for (let i = 0; i < absent.length && asked < PATHS_ASKED; ) {
    // one depth at a time: what was found there is known before its folders are asked for
    const depth = depthOf(absent[i]!)
    const next: string[] = []
    for (; i < absent.length && next.length < AT_ONCE && depthOf(absent[i]!) === depth; i++) if (!listed(there, absent[i]!)) next.push(absent[i]!)
    asked += next.length
    for (const entry of await Promise.all(next.map((path) => host.pathAt!(ref, tree.commitSha, path)))) if (entry) found.push(entry)
    there = treeOf(tree.repositoryId, tree.commitSha, { entries: found, truncated: false })
    if (asked >= PATHS_ASKED && i < absent.length) return { ...merged(tree, there), truncated: true }
  }
  return { ...merged(tree, there), truncated: false }
}

const merged = (a: RepositoryTree, b: RepositoryTree): RepositoryTree => ({ ...a, files: new Map([...a.files, ...b.files]), folders: new Set([...a.folders, ...b.folders]) })

/** `paths` and the folders above each, the paths first: what `treeAt` needs to know whether a folder on the way is a submodule. */
export function withFoldersAbove(paths: readonly string[]): string[] {
  const out = new Set(paths)
  for (const path of paths) for (let i = path.lastIndexOf('/'); i > 0; i = path.lastIndexOf('/', i - 1)) out.add(path.slice(0, i))
  return [...out]
}

// ── links ───────────────────────────────────────────────────────────────────

/** Where the file of a link into a submodule is: the project's connection to its repository, and the path there (`''` for the submodule's whole folder). */
export interface LinkThroughSubmodule {
  repositoryId: string
  path: string
}

export interface SubmoduleLink {
  href: string
  targetPath: string
}

/**
 * The status of each link that is in a submodule (or is one), and where its file is. `check` gives the statuses of links
 * against the files of one repository: their `targetPath` is the path there.
 */
export async function linksIntoSubmodules<L extends SubmoduleLink & { lineFrom: number | null }>(
  env: SubmodulesEnv,
  orgId: string,
  links: readonly L[],
  submodules: readonly PlacedSubmodule[],
  check: (repo: SubmoduleRepository, tree: RepositoryTree, links: readonly L[]) => Promise<ReadonlyMap<string, DocumentLinkStatus>>,
): Promise<Map<string, { status: DocumentLinkStatus; through: LinkThroughSubmodule | null }>> {
  const out = new Map<string, { status: DocumentLinkStatus; through: LinkThroughSubmodule | null }>()
  const inside = new Map<PlacedSubmodule, L[]>()
  for (const link of links) {
    const submodule = submoduleOf(submodules, link.targetPath)
    const at = submodule?.at ?? null
    if (submodule?.path === link.targetPath || !submodule) {
      // the folder itself is there, whether or not its files are read; one that is not listed is past the 100
      const whole = submodule?.path === link.targetPath
      out.set(link.href, { status: whole && link.lineFrom === null ? 'ok' : 'unchecked', through: whole && at ? { repositoryId: at.repository.id, path: '' } : null })
    } else if (!at) out.set(link.href, { status: 'unchecked', through: null })
    else inside.set(submodule, [...(inside.get(submodule) ?? []), { ...link, targetPath: link.targetPath.slice(submodule.path.length + 1) }])
  }
  for (const [submodule, own] of inside) {
    const { repository } = submodule.at!
    const tree = await treeAt(env.trees, env.host(orgId, repository), refOf(orgId, repository), submodule.at!, own.map((l) => l.targetPath))
    const statuses = await check(repository, tree, own)
    for (const l of own) {
      const status = statuses.get(l.href) ?? 'unchecked'
      out.set(l.href, { status, through: status === 'ok' ? { repositoryId: repository.id, path: l.targetPath } : null })
    }
  }
  return out
}
