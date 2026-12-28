/**
 * Skills that stand in a repository of the organisation (LIB-2). A person names the repository, a branch, tag or commit, and a folder, and sees
 * what is there before anything comes in. What comes in is read again at the commit that was looked at, so a push meanwhile changes nothing.
 */
import type { OrgTx } from '@nexgile/db'
import type { StudioSkillSource } from '@nexgile/platform-client'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { skillsAmong, type FoundSkill, type SkillEntry } from '@nexgile/agent-spec/skills'
import { ApiError } from '../../http/errors.ts'
import { blobUpTo, type GitHostClient, type GitTreeEntry, type RepoRef } from '../../specs/repo-sync/git-host.ts'
import { commitPage } from '../../specs/repo-sync/host-pages.ts'
import { hostUnavailable } from '../../specs/repo-sync/host-refusals.ts'
import { ownerAndName, syncsWith } from '../../specs/repo-sync/store.ts'
import type { RepositoryPlace } from '../../specs/repo-sync/hosts.ts'

export interface RepositoryEnv {
  host: (orgId: string, repo: RepositoryPlace) => GitHostClient
  /** Refuses a host that is not set up here, or switched off for the person. */
  assertHost: (who: { orgId: string; userId: string }, provider: string) => void
  now: () => number
}

export interface Repository extends RepositoryPlace {
  fullName: string
  htmlUrl: string
  defaultBranch: string | null
}

/** So many files, and bytes of them, are read for one look. What is beyond waits for a look at a folder nearer to it. */
export const LOOK_LIMITS = { files: 600, bytes: 40 * 1024 * 1024 } as const
const AT_ONCE = 8
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
/** A file that Git LFS keeps elsewhere: only its address stands in the repository. */
const KEPT_ELSEWHERE = 'version https://git-lfs.github.com/spec/'

const conflict = (reason: string, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })

export async function repositoryOf(tx: OrgTx, id: string): Promise<Repository> {
  const [repo] = await tx.named('studio.skills.repository')<Omit<Repository, 'gitRepositoryId'> & { removed: boolean }>`
    select installation_id as "installationId", provider, full_name as "fullName", html_url as "htmlUrl", default_branch as "defaultBranch", (removed_at is not null) as removed
    from repositories where org_id = ${tx.orgId} and id = ${id}`
  if (!repo) throw new ApiError('not_found', 'This repository does not exist.')
  if (repo.removed) throw conflict('repository_removed', 'This repository is not connected to the organisation any more.')
  if (!syncsWith(repo.provider)) throw conflict('provider_not_supported', 'The files of repositories on this Git host are not read.', { provider: repo.provider })
  return { ...repo, gitRepositoryId: id }
}

export class SkillsInRepository {
  private readonly host: GitHostClient
  private readonly ref: RepoRef

  constructor(private readonly env: RepositoryEnv, who: { orgId: string; userId: string }, private readonly repo: Repository) {
    env.assertHost(who, repo.provider)
    this.host = env.host(who.orgId, repo)
    this.ref = { orgId: who.orgId, repositoryId: repo.gitRepositoryId, ...ownerAndName(repo.fullName) }
  }

  /** The commit that this branch, tag or id names. */
  async commitOf(said: string | undefined): Promise<{ commitSha: string; treeSha: string }> {
    const name = said ?? this.repo.defaultBranch
    if (!name) throw conflict('no_branch', 'This repository has no branch yet.')
    const found = await this.asked(async () => {
      if (COMMIT.test(name)) return this.host.getCommit(this.ref, name)
      return (await this.host.getBranchHead(this.ref, name)) ?? (await this.host.getReleaseCommit(this.ref, { type: 'tag', name }))
    })
    if (found) return found
    // the host's own 404 when it is the repository that is gone
    await this.asked(async () => this.host.assertReadable?.(this.ref))
    throw new ApiError('not_found', said === undefined ? 'The default branch of this repository is gone.' : `This repository has no branch, tag or commit "${said}".`, { details: { reason: 'no_ref' } })
  }

  /** The skills in a folder, at most `most` of them. */
  async skills(commit: { treeSha: string }, folder: string, most: number): Promise<{ skills: FoundSkill[]; isMore: boolean }> {
    const { entries, truncated } = await this.asked(() => this.host.readTreeListing(this.ref, commit.treeSha, folder === '' ? undefined : [folder]))
    if (truncated) throw conflict('repository_too_large', 'This repository has more files than its host lists at once. Name the folder of the skill.')
    const before = folder === '' ? '' : `${folder}/`
    const own = entries.filter(({ path, type }) => type !== 'tree' && path.startsWith(before))
    // which folders are skills says the listing alone: nothing is read yet
    const texts = own.filter(({ path }) => /(?:^|\/)skill\.md$/i.test(path)).map((entry) => ({ ...entryOf(entry, before), size: 0, read: () => new Uint8Array() }))
    const seen = skillsAmong(texts)
    if (!seen.ok) throw new ApiError('not_found', folder === '' ? 'This repository has no file "SKILL.md".' : `There is no file "SKILL.md" in the folder "${folder}".`, { details: { reason: 'no_skill' } })
    const found = seen.skills.map((skill) => `${before}${skill.folder}`.replace(/\/$/, ''))
    const wanted = this.withinReach(found, own).slice(0, most)
    const skills: FoundSkill[] = []
    for (const at of wanted) skills.push(await this.skillAt(at, inFolder(own, at)))
    return { skills, isMore: wanted.length < found.length }
  }

  private async skillAt(folder: string, entries: readonly GitTreeEntry[]): Promise<FoundSkill> {
    const read = await this.read(entries, folder === '' ? '' : `${folder}/`)
    const found = skillsAmong(read)
    // other files of a repository stand beside a skill at its top
    const own = found.ok ? found.skills.find((skill) => skill.folder === '') : undefined
    const wrong = !found.ok && found.why === 'leaves' ? { file: found.file, message: 'This name leads out of the folder of the skill.' } : { file: '', message: 'Nobody can read this folder as a skill.' }
    const skill = own ?? { folder: '', name: 'skill', description: '', files: new Map<string, Uint8Array>(), notes: [], mistakes: [wrong] }
    const elsewhere = [...skill.files].filter(([, bytes]) => isKeptElsewhere(bytes)).map(([file]) => ({ file, message: 'Git LFS keeps this file elsewhere, and only its address stands in the repository. Take the skill in as a zip.' }))
    return { ...skill, folder, mistakes: [...skill.mistakes, ...elsewhere] }
  }

  source(commit: string, folder: string): StudioSkillSource {
    return { kind: 'git', repository: this.repo.fullName, commit, folder, url: this.pageOf(commit) }
  }
  readonly pageOf = (commit: string): string | null => commitPage(this.repo, commit)

  /** The first folders whose files can be read in one go. The first of all is always among them: its own limits say what is too much. */
  private withinReach(folders: readonly string[], entries: readonly GitTreeEntry[]): string[] {
    let [files, bytes] = [0, 0]
    const reach: string[] = []
    for (const folder of folders) {
      const own = inFolder(entries, folder)
      files += own.length
      bytes += own.reduce((sum, { size }) => sum + Math.min(size ?? 0, PACKAGE_LIMITS.fileBytes), 0)
      if (reach.length > 0 && (files > LOOK_LIMITS.files || bytes > LOOK_LIMITS.bytes)) break
      reach.push(folder)
    }
    return reach
  }

  /** What the files hold. One that is too large, or that nobody can read, says so by its size. */
  private async read(entries: readonly GitTreeEntry[], before: string): Promise<SkillEntry[]> {
    // of a folder that has far too many files only their number counts
    const isTooMuch = entries.length > LOOK_LIMITS.files
    const out: SkillEntry[] = []
    const rest = [...entries.entries()]
    const work = async () => {
      for (let next; (next = rest.shift()); ) {
        const [at, entry] = next
        const as = entryOf(entry, before)
        const isTooLarge = (entry.size ?? 0) > PACKAGE_LIMITS.fileBytes
        const bytes = as.kind !== 'file' || isTooLarge || isTooMuch ? null : await this.asked(() => blobUpTo(this.host, this.ref, entry.sha, PACKAGE_LIMITS.fileBytes))
        const size = bytes?.byteLength ?? (as.kind === 'file' ? Math.max(entry.size ?? 0, isTooMuch ? 0 : PACKAGE_LIMITS.fileBytes + 1) : 0)
        out[at] = { ...as, size, read: () => bytes ?? new Uint8Array() }
      }
    }
    await Promise.all(Array.from({ length: AT_ONCE }, work))
    return out
  }

  private async asked<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call()
    } catch (err) {
      return hostUnavailable(err, this.env.now())
    }
  }
}

const inFolder = (entries: readonly GitTreeEntry[], folder: string): GitTreeEntry[] => (folder === '' ? [...entries] : entries.filter(({ path }) => path.startsWith(`${folder}/`)))
const entryOf = ({ path, type, mode }: GitTreeEntry, before: string): Pick<SkillEntry, 'name' | 'kind'> => ({
  name: path.slice(before.length), kind: type === 'commit' || mode === '120000' ? 'link' : 'file',
})

/** What stands in Git in place of a large file. */
export const isKeptElsewhere = (bytes: Uint8Array): boolean => bytes.byteLength < 1024 && new TextDecoder().decode(bytes.subarray(0, KEPT_ELSEWHERE.length)) === KEPT_ELSEWHERE
