/**
 * Reads one pull request from its Git host for the page (PRQ-4), through the connection of the organisation. Whoever asks was let in before (access.ts).
 *
 * What the host said is kept in the database for a few seconds as the newest answer, and for longer as the one that the page shows, with its time, while
 * the host does not answer. The differences are code: they are never written down, and stay in the memory of this process for some minutes, for one commit.
 */
import { PULL_REQUEST_LIMITS, type PullRequestProblem } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { ApiError } from '../http/errors.ts'
import { sniffImage } from '../specs/attachment-inspect.ts'
import { hostUnavailable } from '../specs/repo-sync/host-refusals.ts'
import { hostFailureOf } from '../specs/repo-sync/host-errors.ts'
import type { FileToRead, RequestToRead } from '../specs/repo-sync/request-to-read.ts'
import { ownerAndName } from '../specs/repo-sync/store.ts'
import { groupsOf, readChanges, type ChangeGroup } from './changes.ts'
import type { PullRequestsEnv } from './env.ts'
import * as store from './store.ts'

/** So long an answer is the newest one: GitHub tells us what happens in between (`is_stale`), the others are asked again. */
const GOOD_MS = { github: 45_000, others: 15_000 } as const
/** A host that just gave no answer is not asked by everybody who has the page open. */
const FAILED_MS = 10_000
const CHANGES_MS = 15 * 60_000
/** Letters of differences that one process keeps, and that one pull request may have: more is like a file that is too large. */
const KEPT_CHARS = 60_000_000
const MOST_CHARS = 20_000_000

export interface Known {
  at: Date
  problem: PullRequestProblem | null
}

export interface Shown {
  row: store.PageRow
  request: RequestToRead & { headSha: string }
  known: Known
}

/** A changed file with its difference. */
export interface Change extends store.KeptFile {
  patch: string | null
  isCut: boolean
}

export interface Changes {
  head: string
  files: Change[]
  groups: ChangeGroup[]
  isMore: boolean
}

/** Another program may have grouped them in another way: what it kept is read again. */
const FILES_VERSION = 2

export const notThere = (): ApiError => new ApiError('not_found', 'There is no such pull request.')
export const headMoved = (head: string): ApiError => new ApiError('conflict', 'The pull request has a newer commit.', { details: { reason: 'head_moved', head } })

/** Null: the error is not one of a Git host. */
export function problemOf(err: unknown): { problem: PullRequestProblem; retryAt: number | null } | null {
  const f = hostFailureOf(err)
  if (!f) return null
  if (f.kind === 'rate_limited') return { problem: 'limited', retryAt: f.retryAt }
  if (f.kind === 'gone' || f.kind === 'scope') return { problem: f.kind, retryAt: null }
  if (f.kind === 'unavailable') return { problem: 'away', retryAt: f.retryAt }
  return { problem: 'refused', retryAt: null }
}

const keyOf = (orgId: string, repositoryId: string, number: number) => `${orgId}:${repositoryId}:${number}`

export class PullRequestReader {
  /** Questions that are with a host: two people who open the same page ask once. */
  private readonly asked = new Map<string, Promise<unknown>>()
  private readonly failed = new Map<string, { until: number; err: unknown }>()
  private readonly changes = new Map<string, { until: number; chars: number; value: Changes }>()
  private chars = 0

  constructor(private readonly env: PullRequestsEnv) {}

  private inOrg<T>(orgId: string, name: string, run: (tx: OrgTx) => Promise<T>): Promise<T> {
    return this.env.db.withOrg(orgId, run, { name: `pull_requests.${name}` })
  }

  private once<T>(key: string, run: () => Promise<T>): Promise<T> {
    const going = this.asked.get(key) as Promise<T> | undefined
    if (going) return going
    const next = run().finally(() => this.asked.delete(key))
    this.asked.set(key, next)
    return next
  }

  /** Asks the host, unless it gave no answer a moment ago. */
  private async ask<T>(orgId: string, repository: store.RepositoryRow, run: () => Promise<T>): Promise<T> {
    const key = `${orgId}:${repository.id}`
    const before = this.failed.get(key)
    if (before && before.until > this.env.now()) throw before.err
    try {
      return await run()
    } catch (err) {
      const problem = problemOf(err)?.problem
      if (problem === 'away' || problem === 'limited') {
        for (const [k, f] of this.failed) if (f.until <= this.env.now()) this.failed.delete(k)
        this.failed.set(key, { until: this.env.now() + FAILED_MS, err })
      }
      throw err
    }
  }

  private async readNow(orgId: string, repository: store.RepositoryRow, number: number): Promise<Shown> {
    const at = new Date(this.env.now())
    const request = await this.ask(orgId, repository, () => this.env.requests(orgId, repository).requestToRead(number))
    if (!request) {
      await this.inOrg(orgId, 'gone', (tx) => store.gonePullRequest(tx, repository.id, number))
      throw notThere()
    }
    const { headSha } = request
    if (headSha === null) throw new ApiError('unavailable', 'The Git host does not name the newest commit yet. Try again in a moment.', { details: { reason: 'host_unavailable', retryAfterSeconds: 5 } })
    const row = await this.inOrg(orgId, 'save', async (tx) => {
      const [saved] = await store.savePullRequests(tx, repository.id, [request], true, at)
      await store.savePage(tx, saved!.id, request, at)
      return (await store.pageOf(tx, repository.id, number))!
    })
    return { row, request: { ...request, headSha }, known: { at, problem: null } }
  }

  /** The pull request as the host has it now, or as it was known while the host does not answer. `isFresh`: what was read a moment ago is not enough. */
  async request(orgId: string, repository: store.RepositoryRow, number: number, isFresh = false): Promise<Shown> {
    const row = await this.inOrg(orgId, 'page', (tx) => store.pageOf(tx, repository.id, number))
    const kept = (problem: PullRequestProblem | null): Shown | null =>
      row?.page && row.pageReadAt && row.page.request.headSha !== null ? { row, request: row.page.request as Shown['request'], known: { at: row.pageReadAt, problem } } : null
    const goodMs = repository.provider === 'github' ? GOOD_MS.github : GOOD_MS.others
    if (!isFresh && row && !row.isStale && row.pageReadAt && row.pageReadAt.getTime() > this.env.now() - goodMs) {
      const shown = kept(null)
      if (shown) return shown
    }
    const key = keyOf(orgId, repository.id, number)
    try {
      // an answer that somebody else waits for may be from before what this caller just read
      if (isFresh) await this.asked.get(key)?.catch(() => {})
      return await this.once(key, () => this.readNow(orgId, repository, number))
    } catch (err) {
      const failure = problemOf(err)
      if (!failure) throw err
      if (failure.problem === 'gone') throw notThere()
      return kept(failure.problem) ?? this.notNow(err)
    }
  }

  /** The same for one commit: 409 when the pull request has another one by now. */
  async at(orgId: string, repository: store.RepositoryRow, number: number, head: string): Promise<Shown> {
    const shown = await this.request(orgId, repository, number)
    if (shown.request.headSha !== head) throw headMoved(shown.request.headSha)
    return shown
  }

  private fromHost = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run()
    } catch (err) {
      return this.notNow(err)
    }
  }

  /** The sentence for a host that gave nothing. An answer that nobody foresaw is one as well: the page offers to try again, and the host itself. */
  private notNow(err: unknown): never {
    try {
      hostUnavailable(err, this.env.now())
    } catch (said) {
      if (said instanceof ApiError || !problemOf(err)) throw said
      throw new ApiError('unavailable', 'The Git host did not answer this question. Try again later.', { details: { reason: 'host_unavailable', retryAfterSeconds: 30 }, cause: err })
    }
  }

  /** Something else of the repository, which `run` asks its host for. */
  other<T>(orgId: string, repository: store.RepositoryRow, key: string, run: () => Promise<T>): Promise<T> {
    return this.fromHost(() => this.once(`${orgId}:${repository.id}:${key}`, () => this.ask(orgId, repository, run)))
  }

  async commits(orgId: string, repository: store.RepositoryRow, number: number, head: string): Promise<NonNullable<store.KeptPage['commits']> & { known: Known }> {
    const { row, known } = await this.at(orgId, repository, number, head)
    if (row.page?.commits?.head === head) return { ...row.page.commits, known }
    return this.fromHost(() => this.once(`${keyOf(orgId, repository.id, number)}:${head}:commits`, async () => {
      const found = await this.ask(orgId, repository, () => this.env.requests(orgId, repository).commitsToRead(number, PULL_REQUEST_LIMITS.commits))
      // read by the number of the pull request, which got a new commit in this moment
      if (found.commits.length > 0 && !found.isMore && !found.commits.some((c) => c.sha === head)) throw headMoved((await this.request(orgId, repository, number, true)).request.headSha)
      await this.inOrg(orgId, 'save_commits', (tx) => store.saveCommits(tx, row.id, { head, ...found }))
      return { head, ...found, known }
    }))
  }

  /** The changed files without their differences: also while the host is away, when they were read before. */
  async files(orgId: string, repository: store.RepositoryRow, number: number, head: string): Promise<store.KeptFiles & { known: Known; row: store.PageRow }> {
    const { row, known } = await this.at(orgId, repository, number, head)
    if (row.files?.head === head && row.files.version === FILES_VERSION) return { ...row.files, known, row }
    const { files, ...rest } = await this.changesAt(orgId, repository, number, head, row)
    return { ...rest, version: FILES_VERSION, files: files.map(store.keptFile), known, row }
  }

  /** The changed files with their differences. */
  async differences(orgId: string, repository: store.RepositoryRow, number: number, head: string): Promise<Changes> {
    const { row } = await this.at(orgId, repository, number, head)
    return this.changesAt(orgId, repository, number, head, row)
  }

  private changesAt(orgId: string, repository: store.RepositoryRow, number: number, head: string, row: store.PageRow): Promise<Changes> {
    const key = `${keyOf(orgId, repository.id, number)}:${head}`
    const kept = this.changes.get(key)
    if (kept && kept.until > this.env.now()) {
      this.changes.delete(key)
      this.changes.set(key, kept)
      return Promise.resolve(kept.value)
    }
    return this.fromHost(() => this.once(`${key}:files`, async () => {
      const { files, isMore } = await this.ask(orgId, repository, () => this.env.requests(orgId, repository).filesToRead(number, PULL_REQUEST_LIMITS.files))
      // the hosts give the files of a pull request, not of a commit: only when it still has this one are they its files
      const now = await this.request(orgId, repository, number, true)
      if (now.request.headSha !== head) throw headMoved(now.request.headSha)
      const value: Changes = { head, isMore, ...changesOf(files, head) }
      this.keep(key, value)
      await this.inOrg(orgId, 'save_files', (tx) => store.saveFiles(tx, row.id, { version: FILES_VERSION, head, isMore, groups: value.groups, files: value.files.map(store.keptFile) }))
      return value
    }))
  }

  private keep(key: string, value: Changes): void {
    const chars = value.files.reduce((n, f) => n + (f.patch?.length ?? 0), 0)
    const drop = (k: string) => {
      this.chars -= this.changes.get(k)?.chars ?? 0
      this.changes.delete(k)
    }
    drop(key)
    for (const [k, c] of this.changes) if (c.until <= this.env.now() || this.chars + chars > KEPT_CHARS) drop(k)
    this.changes.set(key, { until: this.env.now() + CHANGES_MS, chars, value })
    this.chars += chars
  }

  /** The bytes of a picture that changed, as it is now or as it was before. */
  async picture(orgId: string, repository: store.RepositoryRow, number: number, head: string, place: number, side: 'old' | 'new'): Promise<{ bytes: Uint8Array; type: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' }> {
    const { request, row } = await this.at(orgId, repository, number, head)
    const files = row.files?.head === head && row.files.version === FILES_VERSION ? row.files.files : (await this.changesAt(orgId, repository, number, head, row)).files
    const file = files[place]
    if (!file?.isPicture || (side === 'old' ? file.status === 'added' : file.status === 'removed')) throw notThere()
    const found = await this.fromHost(() => this.ask(orgId, repository, async () => {
      const host = this.env.files(orgId, repository)
      const ref = { orgId, repositoryId: repository.id, ...ownerAndName(repository.fullName) }
      const commit = side === 'new' ? head : (request.baseSha ?? (await host.getBranchHead(ref, request.baseRef))?.commitSha ?? null)
      return commit === null ? null : host.readFileAt(ref, commit, side === 'old' ? (file.previousPath ?? file.path) : file.path, PULL_REQUEST_LIMITS.pictureBytes)
    }))
    if (!found) throw notThere()
    if (!found.bytes) throw new ApiError('conflict', 'The picture is too large to be shown here.', { details: { reason: 'too_large' } })
    const type = sniffImage(found.bytes)
    // the name says that it is one, the content does not: a pointer to another store, or a page that wants to be opened
    if (!type) throw new ApiError('conflict', 'The file is not a picture that can be shown here.', { details: { reason: 'not_a_picture' } })
    return { bytes: found.bytes, type }
  }
}

/** Their groups, and their differences as long as they may be here. */
export function changesOf(files: readonly FileToRead[], head: string): Pick<Changes, 'files' | 'groups'> {
  const read = readChanges(files, head)
  let left = MOST_CHARS
  return {
    groups: groupsOf(read),
    files: read.map((file) => {
      const isTooMuch = file.patch !== null && Math.min(file.patch.length, PULL_REQUEST_LIMITS.differenceChars) > left
      const isCut = file.patch !== null && !isTooMuch && file.patch.length > PULL_REQUEST_LIMITS.differenceChars
      // whole lines
      const patch = file.patch === null || isTooMuch ? null : isCut ? file.patch.slice(0, file.patch.lastIndexOf('\n', PULL_REQUEST_LIMITS.differenceChars)) : file.patch
      left -= patch?.length ?? 0
      return { ...store.keptFile(file), ...(isTooMuch ? { without: 'too_large' as const } : {}), patch, isCut }
    }),
  }
}
