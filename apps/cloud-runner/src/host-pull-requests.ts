/**
 * RPO-3.3, RPO-4: a thread's pull request at a host whose requests the runner opens, reads and merges itself (Azure DevOps,
 * Bitbucket), with the token of the repository's connection and never the agent's. `ThreadPullRequests` makes the calls that
 * `ThreadGitHub` makes with `gh` and `ThreadGitLab` with GitLab's API, so the threads runner, its PR card and its watcher
 * work as for those; `PullRequestHost` is what differs between the hosts.
 *
 * - `prForBranch`: the open pull request of the branch, else the newest; `prCreate`: opens one (an open one of the branch is
 *   answered instead); `branchOnRemote`: `git ls-remote` as for GitHub.
 * - `prView`: the pull request in `gh pr view`'s shape; `prInlineComments`: the comments on lines, from the read `prView`
 *   just made when it is at most 15 s old.
 * - `prMerge`: merges at the head that was read, so a push after the read is never merged unread.
 * - `prJobs` and `prJobLog` (PRQ-8): the jobs of the checks of the newest commit, and why one of them failed.
 * - `prAnswer` (#2305): writes answers below the comments that stand on the pull request now.
 * - `checkAt` (AUT-7): one check of a commit, by its name.
 * - `prTemplate` (PRQ-11): the team's template, a file of the repository. The default description that a Bitbucket repository has in its settings is
 *   told by no address that Atlassian describes, so a team that wants it here has it as `.bitbucket/pull_request_template.md`.
 * - `requestsBy`: the host: the thread has no command line for it.
 *
 * Each error is an `Error` whose message the card shows ("Could not open a pull request from <branch>: …").
 */
import { repositoryTemplate, writeAnswers, type AnswerWritten, type CommandRunner, type PrAddress, type RequestAnswer, type TemplateFor, type ThreadGitHost } from '@nexgile/server-core/github-host-hooks'
import type { ChecksRollup, MergeState, PrState, ReviewDecision } from '@nexgile/shared/protocol'
import type { CheckAt } from '@nexgile/shared/threads/check-at'
import type { LogReader } from '@nexgile/shared/threads/check-logs'
import type { FailedTest, HostJob, JobLog, LogLines, RequestJobs } from '@nexgile/shared/threads/failed-jobs'
import { linkComments } from '@nexgile/shared/threads/pr-reviews'
import { checkFailed, summarizePr, type BaseFailures, type PrInlineComment, type PrView } from '@nexgile/shared/threads/pr-watch'
import { HOST_WORDS, type RequestHost, type RequestsBy } from '@nexgile/shared/threads/pull-requests'
import type { PrTemplate } from '@nexgile/shared/threads/pr-template'
import { readJobLog } from '@nexgile/shared/threads/read-job-log'
import type { ThreadMergeMethod, ThreadPr } from '@nexgile/shared/threads/types'
import { HostRequestError, type HostStreamed } from './host-rest.ts'

export const READ_FRESH_MS = 15_000
/** How long the failed jobs that a card names are kept, while its checks say the same. */
export const FAILED_FRESH_MS = 5 * 60_000
const SHA = /^[0-9a-f]{40}$/

/** `R` names a repository, `F` is a pull request with all that is shown of it. */
export interface PullRequestHost<R extends { fullName: string }, F> {
  readonly name: RequestHost
  /** What a failed call says on the card: `what`, then why (never a token). */
  failed(error: unknown, what: string): HostRequestError
  /** Whether a merge failed because the branch has other commits than those that were read. */
  moved(error: unknown): boolean
  /** The open pull request of a branch, else the newest; undefined for none. */
  forBranch(r: R, branch: string): Promise<F | undefined>
  /** Opens a pull request, into the default branch without `target`; an open one of the branch is answered instead. */
  open(r: R, o: { source: string; target?: string; title: string; description: string }): Promise<F>
  read(r: R, number: number): Promise<F>
  descriptionOf(r: R, number: number): Promise<string>
  describe(r: R, number: number, description: string): Promise<void>
  /** PRQ-10: lets an open pull request go into another branch. */
  retarget(r: R, number: number, target: string): Promise<void>
  /** PRQ-10: opens a closed pull request again. */
  reopen(r: R, number: number): Promise<void>
  /** Who the connection signs in as, by the name that its comments have. */
  viewerLogin(r: R): Promise<string>
  /** #2305: writes a comment below the pull request, or below the comment `to` (its `ref` in `map.ts`) in its conversation; answers its address. */
  comment(r: R, number: number, body: string, to?: string): Promise<string | undefined>
  /** The first way that the target branch allows, of those that GitHub's Merge button knows too. */
  mergeMethod(r: R, number: number): Promise<ThreadMergeMethod>
  /** Merges at the commit `head` or not at all. A rule of the branch is never overridden. */
  merge(r: R, number: number, o: { method: ThreadMergeMethod; head: string }): Promise<void>
  /** PRQ-8: the jobs of the newest runs of the pull request's newest commit, read now. */
  jobs(r: R, facts: F): Promise<RequestJobs>
  /** AUT-7: how one check of a commit of `branch` ended. */
  checkAt(r: R, sha: string, name: string, branch?: string): Promise<CheckAt>
  log(r: R, job: HostJob, open: () => LogReader): Promise<HostStreamed<LogReader>>
  /** The failed tests of the report that the host keeps of a job; none without a report. */
  failedTests(r: R, job: HostJob): Promise<FailedTest[]>
  /** The right that a refused read of jobs, logs or tests lacks, as the host's settings name it; null for another failure. */
  lacks(error: unknown): string | null
  viewOf(facts: F): PrView
  inlineCommentsOf(facts: F): PrInlineComment[]
  /** As the chat's chip shows it. */
  watchedOf(facts: F): WatchedRequest
}

export interface ThreadPullRequestsOptions<R extends { fullName: string }, F> {
  /** Shared with the chat's chip, so what it keeps is read once. */
  host: PullRequestHost<R, F>
  /** The repository at a remote or a pull request's address, when a connection of the workspace serves it. */
  repositoryOf(url: string): R | null
  /** `git` with no shell in a folder (`ThreadGitHub`'s runner). */
  run: CommandRunner
  /** `git ls-remote` for a branch (`ThreadGitHub.branchOnRemote`). */
  branchOnRemote(cwd: string, branch: string): Promise<boolean>
  now?: () => Date
}

/** The card's record of a pull request; `fullName`: the repository's. */
export function threadPrOf(view: PrView, fullName: string, at: string): ThreadPr {
  return summarizePr(view, { number: view.number!, url: view.url!, repo: fullName, title: view.title ?? '', state: 'open', checks: 'none', review: 'none', at }, at)
}

const MERGE_STATES: Readonly<Record<string, MergeState>> = { CLEAN: 'clean', DIRTY: 'conflicting', DRAFT: 'draft', BLOCKED: 'blocked' }

/** A pull request as the chat chip's watcher shows it (`WatchedPr`). */
export interface WatchedRequest {
  number: number
  title: string
  url: string
  state: PrState
  headRef: string
  baseRef: string
  checks: ChecksRollup
  reviewDecision: ReviewDecision
  mergeState: MergeState
  unresolvedThreads: number
  headOid: string
}

export function watchedPrOf(view: PrView, more: { headRef: string; unresolvedThreads: number }): WatchedRequest {
  const pr = threadPrOf(view, '', '')
  return {
    number: pr.number,
    title: pr.title ?? '',
    url: pr.url,
    state: pr.state,
    headRef: more.headRef,
    baseRef: view.baseRefName ?? '',
    checks: (view.statusCheckRollup ?? []).some(checkFailed) ? 'failure' : pr.checks === 'pending' ? 'pending' : pr.checks === 'passing' ? 'success' : 'none',
    reviewDecision: pr.review,
    mergeState: MERGE_STATES[view.mergeStateStatus ?? ''] ?? 'unknown',
    unresolvedThreads: more.unresolvedThreads,
    headOid: view.headRefOid ?? '',
  }
}

/** What the runner keeps of a value read from a host for a while; a failed read is not kept. */
export class Kept<T> {
  private readonly values = new Map<string, { at: number; value: Promise<T> }>()
  constructor(private readonly forMs: number, private readonly now: () => number) {}

  get(key: string, read: () => Promise<T>): Promise<T> {
    const hit = this.values.get(key)
    if (hit && this.now() - hit.at < this.forMs) return hit.value
    const now = this.now()
    for (const [k, v] of this.values) if (now - v.at >= this.forMs) this.values.delete(k)
    const value = read()
    this.values.set(key, { at: now, value })
    value.catch(() => this.values.delete(key))
    return value
  }
}

type Commented = Pick<PrInlineComment, 'ref' | 'talk' | 'body'> & { url?: string }

/** #2305: the comments that stand open on a request, as `writeAnswers` looks them up. `sent`: how the host keeps the words that it is given. */
export function openComments(view: PrView, inline: readonly PrInlineComment[], sent: (body: string) => string = body => body): { comment(to: string): Commented | undefined; words(body: string): string; isThere(body: string, at: Commented | undefined): boolean } {
  const below: Commented[] = view.comments ?? []
  const all = [...below, ...inline.map(c => ({ ...c, url: c.html_url }))]
  // the address of a comment at Azure DevOps names its thread only: then the newest one there
  const comment = (to: string) => all.find(c => c.ref === to) ?? all.findLast(c => c.talk === to)
  return {
    comment,
    words: body => linkComments(body, ref => comment(ref)?.url),
    isThere: (body, at) => (at ? all.filter(c => c.talk === at.talk) : below).some(c => c.body?.trim() === sent(body).trim()),
  }
}

export class ThreadPullRequests<R extends { fullName: string }, F> implements ThreadGitHost {
  private readonly now: () => Date
  private readonly host: PullRequestHost<R, F>
  /** What `prView` read last, by the pull request's address. */
  private readonly last = new Map<string, { at: number; facts: F }>()

  constructor(private readonly o: ThreadPullRequestsOptions<R, F>) {
    this.now = o.now ?? (() => new Date())
    this.host = o.host
  }

  /** The repository of the folder's `origin`. */
  async repositoryAt(cwd: string): Promise<R> {
    const r = await this.o.run('git', ['remote', 'get-url', 'origin'], { cwd, timeoutMs: 10_000 })
    const repository = r.code === 0 ? this.o.repositoryOf(r.stdout.trim()) : null
    if (!repository) throw new HostRequestError('Pull requests are not available for this Git host.')
    return repository
  }

  private repositoryOfPr(pr: PrAddress): R {
    const repository = this.o.repositoryOf(pr.url)
    if (!repository || !Number.isInteger(pr.number) || pr.number <= 0) throw new HostRequestError(`"${pr.url}" is not a pull request the runner can read.`)
    return repository
  }

  /** As the host writes a pull request's number. */
  private named(pr: PrAddress): string {
    return `${HOST_WORDS[this.host.name].sign}${pr.number}`
  }

  private async saying<T>(what: string, call: () => Promise<T>): Promise<T> {
    try {
      return await call()
    } catch (error) {
      throw error instanceof HostRequestError ? error : this.host.failed(error, what)
    }
  }

  private record(r: R, facts: F): ThreadPr {
    return threadPrOf(this.host.viewOf(facts), r.fullName, this.now().toISOString())
  }

  async prForBranch(cwd: string, branch: string): Promise<ThreadPr | undefined> {
    const r = await this.repositoryAt(cwd)
    const facts = await this.saying(`Could not read the pull requests of ${branch}`, () => this.host.forBranch(r, branch))
    return facts && this.record(r, facts)
  }

  async prCreate(cwd: string, options: { head: string; base?: string; title: string; body: string }): Promise<ThreadPr> {
    const { head, base, title, body } = options
    if (!head || head.startsWith('-') || /\s/.test(head)) throw new HostRequestError(`"${head}" is not a branch name.`)
    const r = await this.repositoryAt(cwd)
    return this.record(r, await this.saying(`Could not open a pull request from ${head}`, () => this.host.open(r, { source: head, ...(base ? { target: base } : {}), title, description: body })))
  }

  branchOnRemote(cwd: string, branch: string): Promise<boolean> {
    return this.o.branchOnRemote(cwd, branch)
  }

  async prBody(_cwd: string, pr: PrAddress): Promise<string> {
    const r = this.repositoryOfPr(pr)
    return this.saying(`Could not read the description of ${this.named(pr)}`, () => this.host.descriptionOf(r, pr.number))
  }

  async prEditBody(_cwd: string, pr: PrAddress, body: string): Promise<void> {
    const r = this.repositoryOfPr(pr)
    await this.saying(`Could not change the description of ${this.named(pr)}`, () => this.host.describe(r, pr.number, body))
  }

  async prSetBase(_cwd: string, pr: PrAddress, base: string): Promise<void> {
    const r = this.repositoryOfPr(pr)
    if (!base || base.startsWith('-') || /\s/.test(base)) throw new HostRequestError(`"${base}" is not a branch name.`)
    await this.saying(`${this.named(pr)} could not be changed to go into ${base}`, () => this.host.retarget(r, pr.number, base))
  }

  async prReopen(_cwd: string, pr: PrAddress): Promise<void> {
    const r = this.repositoryOfPr(pr)
    await this.saying(`${this.named(pr)} could not be opened again`, () => this.host.reopen(r, pr.number))
  }

  private async factsOf(pr: PrAddress, what: string): Promise<F> {
    const r = this.repositoryOfPr(pr)
    const facts = await this.saying(what, () => this.host.read(r, pr.number))
    this.last.set(pr.url, { at: this.now().getTime(), facts })
    return facts
  }

  async prView(_cwd: string, pr: PrAddress): Promise<PrView> {
    return this.host.viewOf(await this.factsOf(pr, `Could not read pull request ${this.named(pr)}`))
  }

  async prInlineComments(_cwd: string, pr: PrAddress): Promise<PrInlineComment[]> {
    const last = this.last.get(pr.url)
    const fresh = last && this.now().getTime() - last.at <= READ_FRESH_MS
    return this.host.inlineCommentsOf(fresh ? last.facts : await this.factsOf(pr, `Could not read the review comments of ${this.named(pr)}`))
  }

  async prAnswer(_cwd: string, pr: PrAddress, answers: readonly RequestAnswer[]): Promise<AnswerWritten[]> {
    const r = this.repositoryOfPr(pr)
    const facts = await this.factsOf(pr, `Could not read the comments of ${this.named(pr)}`)
    try {
      return await writeAnswers(answers, {
        ...openComments(this.host.viewOf(facts), this.host.inlineCommentsOf(facts)),
        write: (body, at) => this.host.comment(r, pr.number, body, at?.ref),
        why: error => (error instanceof HostRequestError ? error : this.host.failed(error, 'It was not written')).message,
      })
    } finally {
      this.last.delete(pr.url)
    }
  }

  async viewerLogin(_cwd: string, pr: PrAddress): Promise<string> {
    const r = this.repositoryOfPr(pr)
    return this.saying(`Could not tell who the ${HOST_WORDS[this.host.name].name} connection signs in as`, () => this.host.viewerLogin(r))
  }

  async mergeMethod(_cwd: string, pr: PrAddress): Promise<ThreadMergeMethod> {
    const r = this.repositoryOfPr(pr)
    return this.saying(`Could not read how ${pr.repo} merges pull requests`, () => this.host.mergeMethod(r, pr.number))
  }

  async prMerge(_cwd: string, pr: PrAddress, options: { method: ThreadMergeMethod; head: string }): Promise<void> {
    const r = this.repositoryOfPr(pr)
    if (!['merge', 'squash', 'rebase'].includes(options.method) || !SHA.test(options.head)) throw new HostRequestError(`${this.named(pr)} cannot be merged at "${options.head}" with "${options.method}".`)
    const not = `Pull request ${this.named(pr)} was not merged`
    try {
      await this.host.merge(r, pr.number, options)
    } catch (error) {
      throw this.host.failed(error, this.host.moved(error) ? `${not}: its branch changed after it was read, so it was left for the next read` : not)
    }
  }

  async prJobs(_cwd: string, pr: PrAddress): Promise<RequestJobs> {
    const r = this.repositoryOfPr(pr)
    return this.saying(`Could not read the checks of ${this.named(pr)}`, async () => this.host.jobs(r, await this.host.read(r, pr.number)))
  }

  async prJobLog(_cwd: string, pr: PrAddress, job: HostJob, lines?: LogLines): Promise<JobLog> {
    const r = this.repositoryOfPr(pr)
    return readJobLog({ host: HOST_WORDS[this.host.name].name, log: open => this.host.log(r, job, open), failedTests: () => this.host.failedTests(r, job), lacks: error => this.host.lacks(error) }, job, lines)
  }

  async checkAt(cwd: string, sha: string, name: string, branch?: string): Promise<CheckAt> {
    if (!SHA.test(sha)) throw new HostRequestError(`"${sha}" is not a commit.`)
    const r = await this.repositoryAt(cwd)
    return this.saying(`Could not read the check "${name}"`, () => this.host.checkAt(r, sha, name, branch))
  }

  prTemplate(cwd: string, change: TemplateFor): Promise<PrTemplate | undefined> {
    return repositoryTemplate(this.o.run, cwd, this.host.name, change)
  }

  /** What fails on the base branch is not read (no call): none known. */
  async baseFailingChecks(_cwd: string, _pr: PrAddress, branch: string): Promise<BaseFailures> {
    return { branch, sha: '', names: [] }
  }

  async requestsBy(): Promise<RequestsBy> {
    return this.host.name
  }
}
