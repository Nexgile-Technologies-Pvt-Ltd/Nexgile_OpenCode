/** A repository that the organisation has connected (LIB-2), as a place where skills stand. */
import type { OrgTx } from '@nexgile/db'
import { ApiError } from '../../http/errors.ts'
import { blobUpTo, type GitHostClient, type GitTreeEntry, type RepoRef } from '../../specs/repo-sync/git-host.ts'
import { commitPage } from '../../specs/repo-sync/host-pages.ts'
import { hostUnavailable } from '../../specs/repo-sync/host-refusals.ts'
import type { RepositoryPlace } from '../../specs/repo-sync/hosts.ts'
import type { LastChange, OpenTree } from '../../specs/repo-sync/open-git.ts'
import { ownerAndName, syncsWith } from '../../specs/repo-sync/store.ts'
import type { Behind, HostKind } from './from/address.ts'
import { FilesTooLarge, type Chosen, type ReadLimits, type SkillPlace } from './place.ts'

export interface RepositoryEnv {
  host: (orgId: string, repo: RepositoryPlace) => GitHostClient
  /** Refuses a host that is not set up here, or switched off for the person. Without a person: for the organisation. */
  assertHost: (who: { orgId: string; userId?: string }, provider: string) => void
  now: () => number
}

export interface Repository extends RepositoryPlace {
  fullName: string
  htmlUrl: string
  defaultBranch: string | null
}

const AT_ONCE = 8
/** Folders of which the host is asked when they changed last: it is asked for each one alone. */
const CHANGES_MAX = 20
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const conflict = (reason: string, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })
const COLUMNS = (tx: OrgTx) => tx.fragment`installation_id as "installationId", provider, full_name as "fullName", html_url as "htmlUrl", default_branch as "defaultBranch"`

export async function repositoryOf(tx: OrgTx, id: string): Promise<Repository> {
  const [repo] = await tx.named('studio.skills.repository')<Omit<Repository, 'gitRepositoryId'> & { removed: boolean }>`
    select ${COLUMNS(tx)}, (removed_at is not null) as removed from repositories where org_id = ${tx.orgId} and id = ${id}`
  if (!repo) throw new ApiError('not_found', 'This repository does not exist.')
  if (repo.removed) throw conflict('repository_removed', 'This repository is not connected to the organisation any more.')
  if (!syncsWith(repo.provider)) throw conflict('provider_not_supported', 'The files of repositories on this Git host are not read.', { provider: repo.provider })
  return { ...repo, gitRepositoryId: id }
}

/** The connected repository with this page, when there is one whose files can be read. An address is read as `https`; a Git server inside a company may speak only `http`. */
export async function connectedAt(tx: OrgTx, page: string): Promise<Repository | null> {
  const rows = await tx.named('studio.skills.connected_at')<Repository>`
    select id as "gitRepositoryId", ${COLUMNS(tx)} from repositories where org_id = ${tx.orgId} and removed_at is null and lower(html_url) = any(${[page, page.replace(/^https:/i, 'http:')].map((one) => one.toLowerCase())}) order by (html_url ilike 'https:%') desc, id`
  return rows.find(({ provider }) => syncsWith(provider)) ?? null
}

const HOSTS: Readonly<Record<string, HostKind>> = { github: 'github', gitlab: 'gitlab', bitbucket: 'bitbucket', azure_devops: 'azure_devops' }

export class ConnectedPlace implements SkillPlace {
  readonly isConnected = true
  readonly name: string
  readonly url: string
  readonly host: HostKind | null
  private readonly client: GitHostClient
  private readonly ref: RepoRef
  private readonly roots = new Map<string, string>()

  constructor(private readonly env: RepositoryEnv, who: { orgId: string; userId?: string }, private readonly repo: Repository) {
    env.assertHost(who, repo.provider)
    this.client = env.host(who.orgId, repo)
    this.ref = { orgId: who.orgId, repositoryId: repo.gitRepositoryId, ...ownerAndName(repo.fullName) }
    this.name = repo.fullName
    this.url = repo.htmlUrl
    this.host = HOSTS[repo.provider] ?? null
  }

  readonly pageOf = (commit: string): string | null => commitPage(this.repo, commit)

  /** The commit of a branch or a tag, when there is one. */
  private async at(kind: 'branch' | 'tag', name: string): Promise<string | null> {
    const found = await this.asked(() => (kind === 'branch' ? this.client.getBranchHead(this.ref, name) : this.client.getReleaseCommit(this.ref, { type: 'tag', name })))
    if (found) this.roots.set(found.commitSha, found.treeSha)
    return found?.commitSha ?? null
  }

  async choose(behind: Behind): Promise<Chosen> {
    const gone = async (said: string | null): Promise<never> => {
      // the host's own 404 when it is the repository that is gone
      await this.asked(async () => this.client.assertReadable?.(this.ref))
      throw new ApiError('not_found', said === null ? 'The default branch of this repository is gone.' : `This repository has no branch, tag or commit "${said}".`, { details: { reason: 'no_ref' } })
    }
    const ofDefault = async (path: string): Promise<Chosen> => {
      const name = this.repo.defaultBranch
      if (!name) throw conflict('no_branch', 'This repository has no branch yet.')
      const commit = await this.at('branch', name)
      return commit === null ? gone(null) : { ref: { kind: 'default', name }, commit, path }
    }
    if (behind.is === 'nothing') return ofDefault('')
    if (behind.is === 'ref') {
      const { kind, name, path } = behind
      const commit = kind === 'commit' ? (COMMIT.test(name) ? await this.commit(name) : null) : await this.at(kind, name)
      return commit === null ? gone(name) : { ref: { kind, name }, commit, path }
    }
    const parts = behind.words.split('/')
    if (parts[0] === 'HEAD' && behind.kind === null) return ofDefault(parts.slice(1).join('/'))
    // the longest name first: a branch "a/b" cannot stand beside a branch "a"
    for (let many = parts.length; many > 0; many--) {
      const name = parts.slice(0, many).join('/')
      for (const kind of ['branch', 'tag'] as const) {
        if (behind.kind !== null && behind.kind !== kind) continue
        const commit = await this.at(kind, name)
        if (commit !== null) return { ref: { kind, name }, commit, path: parts.slice(many).join('/') }
      }
    }
    return gone(behind.words)
  }

  /** The commit that this branch, tag or whole id names: all of it is the name. Without a word, the default branch. */
  async chooseNamed(said: string | undefined): Promise<Omit<Chosen, 'path'>> {
    if (said === undefined) return this.choose({ is: 'nothing' })
    if (COMMIT.test(said)) return this.choose({ is: 'ref', kind: 'commit', name: said, path: '' })
    const branch = await this.at('branch', said)
    return branch === null ? this.choose({ is: 'ref', kind: 'tag', name: said, path: '' }) : { ref: { kind: 'branch', name: said }, commit: branch }
  }

  private async commit(sha: string): Promise<string | null> {
    const found = await this.asked(() => this.client.getCommit(this.ref, sha))
    if (found) this.roots.set(found.commitSha, found.treeSha)
    return found?.commitSha ?? null
  }

  async tree(commit: string, folder: string): Promise<OpenTree> {
    if (!this.roots.has(commit) && (await this.commit(commit)) === null) throw new ApiError('not_found', `This repository has no branch, tag or commit "${commit}".`, { details: { reason: 'no_ref' } })
    const { entries, truncated } = await this.asked(() => this.client.readTreeListing(this.ref, this.roots.get(commit)!, folder === '' ? undefined : [folder]))
    if (truncated) throw conflict('repository_too_large', 'This repository has more files than its host lists at once. Name the folder of the skill.')
    if (folder === '') return { entries, above: [], tree: commit, isFile: false }
    const own = entries.filter(({ path }) => path.startsWith(`${folder}/`))
    return { entries: own, above: [], tree: own.length > 0 ? commit : null, isFile: entries.some(({ path, type }) => path === folder && type !== 'tree') }
  }

  async files(_commit: string, entries: readonly GitTreeEntry[], { each, all }: ReadLimits): Promise<Map<string, Uint8Array | null>> {
    if (entries.reduce((sum, { size }) => sum + Math.min(size ?? 0, each), 0) > all) throw new FilesTooLarge()
    const out = new Map<string, Uint8Array | null>()
    const rest = [...new Map(entries.map((one) => [one.sha, one])).values()]
    const work = async () => {
      for (let next; (next = rest.shift()); ) {
        const { sha, size } = next
        out.set(sha, (size ?? 0) > each ? null : await this.asked(() => blobUpTo(this.client, this.ref, sha, each)))
      }
    }
    await Promise.all(Array.from({ length: AT_ONCE }, work))
    return out
  }

  /** Good to know and no more: a host that does not say it, or not now, leaves it open. */
  async changes(commit: string, folders: readonly string[]): Promise<Map<string, LastChange>> {
    const out = new Map<string, LastChange>()
    if (!this.client.lastChangeOf || folders.length > CHANGES_MAX) return out
    const rest = [...folders]
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let folder = rest.shift(); folder !== undefined; folder = rest.shift()) {
        const last = await this.client.lastChangeOf!(this.ref, commit, folder).catch(() => null)
        if (last?.at) out.set(folder, { at: last.at, isOlder: false })
      }
    }))
    return out
  }

  /** The hosts of connected repositories are not asked for it: nobody but the organisation writes there. */
  isAbove(): Promise<null> {
    return Promise.resolve(null)
  }

  private async asked<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call()
    } catch (err) {
      return hostUnavailable(err, this.env.now())
    }
  }
}
