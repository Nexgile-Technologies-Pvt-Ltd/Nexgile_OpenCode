/**
 * RPO-4 (#973): the pull requests of Bitbucket for a thread's card, its watcher and the chat's chip
 * (`host-pull-requests.ts`), through the client of the repository's product (`client.ts`):
 *
 * - read with the build statuses of the newest commit, Bitbucket's own merge checks and the comments, and shown as `map.ts`
 *   says. Bitbucket Cloud gives a token 1,000 calls an hour and the watcher reads every two minutes, so the comments are
 *   read again only when the pull request says that there is something new, and every 10 minutes;
 * - PRQ-8: the steps of the pipelines of the newest commit, of which the card names the failed ones. That needs the permission
 *   "Pipelines: Read". Data Center has no pipelines of its own: there the address of each build is all there is;
 * - merged in the way that the target branch offers first, and only while its newest commit is the one that was read: it is
 *   read again right before, because Bitbucket takes no commit with a merge. Merge checks are never bypassed.
 */
import type { CheckAt } from '@nexgile/shared/threads/check-at'
import type { LogReader } from '@nexgile/shared/threads/check-logs'
import type { FailedTest, HostJob, RequestJobs } from '@nexgile/shared/threads/failed-jobs'
import { jobsOfChecks, runOfAddress } from '@nexgile/shared/threads/host-jobs'
import { checkFailed } from '@nexgile/shared/threads/pr-watch'
import type { ThreadMergeMethod } from '@nexgile/shared/threads/types'
import { FAILED_FRESH_MS, Kept, type PullRequestHost } from '../host-pull-requests.ts'
import { HostRequestError, type HostStreamed } from '../host-rest.ts'
import { BitbucketApiError, type BitbucketClient, type BitbucketComment, type BitbucketPerson, type BitbucketPr, type BitbucketRepoRef } from './client.ts'
import { checksOf, inlineCommentsOf, methodOf, prViewOf, strategyOf, watchedOf, type BitbucketPrFacts } from './map.ts'

export const BITBUCKET_FRESH_MS = 10 * 60_000

/** What the card says when the token may not open or merge pull requests. */
export const BITBUCKET_WRITE_MISSING = 'The connection may not open or merge pull requests (its token needs the permission "Pull requests: Write").'

/** The right that reading a pipeline needs, as Bitbucket names it. */
export const BITBUCKET_PIPELINES_RIGHT = 'the permission "Pipelines: Read"'

export class BitbucketPullRequests implements PullRequestHost<BitbucketRepoRef, BitbucketPrFacts> {
  readonly name = 'bitbucket'
  private readonly visibility: Kept<boolean>
  private readonly viewers: Kept<BitbucketPerson | null>
  private readonly comments: Kept<BitbucketComment[]>
  private readonly failedJobs: Kept<RequestJobs>

  constructor(private readonly clients: Readonly<Record<BitbucketRepoRef['product'], BitbucketClient>>, now: () => number = Date.now) {
    this.visibility = new Kept(BITBUCKET_FRESH_MS, now)
    this.viewers = new Kept(BITBUCKET_FRESH_MS, now)
    this.comments = new Kept(BITBUCKET_FRESH_MS, now)
    this.failedJobs = new Kept(FAILED_FRESH_MS, now)
  }

  private of(r: BitbucketRepoRef): BitbucketClient {
    return this.clients[r.product]
  }

  private async facts(r: BitbucketRepoRef, pr: BitbucketPr): Promise<BitbucketPrFacts> {
    const client = this.of(r)
    const name = `${r.apiBase} ${r.fullName}`.toLowerCase()
    const [isPrivate, builds, checks, comments] = await Promise.all([
      this.visibility.get(name, () => client.isPrivate(r)),
      pr.headSha ? client.builds(r, pr.headSha) : [],
      pr.state === 'open' ? client.mergeChecks(r, pr.number) : null,
      this.comments.get(`${name} ${pr.number} ${pr.commentsAt}`, () => client.comments(r, pr.number)),
    ])
    const facts: BitbucketPrFacts = { pr, builds, checks, comments, private: isPrivate }
    const failing = checksOf(builds).filter(checkFailed).flatMap(c => runOfAddress(c.targetUrl) ?? [])
    if (failing.length === 0 || !client.pipelines) return facts
    return { ...facts, failed: await this.failedJobs.get(`${name} ${pr.headSha} ${JSON.stringify(builds)}`, () => this.jobs(r, facts)) }
  }

  async jobs(r: BitbucketRepoRef, { pr, builds }: BitbucketPrFacts): Promise<RequestJobs> {
    const { pipelines } = this.of(r)
    const checks = checksOf(builds)
    if (!pipelines || !pr.headSha) return { jobs: jobsOfChecks(checks) }
    try {
      return { jobs: [...(await pipelines.jobs(r, pr.headSha)), ...jobsOfChecks(checks.filter(c => runOfAddress(c.detailsUrl ?? c.targetUrl) === null))] }
    } catch (error) {
      const lacks = this.lacks(error)
      if (!lacks) throw error
      return { jobs: jobsOfChecks(checks), lacks }
    }
  }

  /** A step of a pipeline by its name, which says how long it took; else a build status. */
  async checkAt(r: BitbucketRepoRef, sha: string, name: string): Promise<CheckAt> {
    const client = this.of(r)
    let refused: string | null = null
    try {
      const step = await client.pipelines?.stepAt(r, sha, name)
      if (step && step.state !== 'none') return step
    } catch (error) {
      refused = this.lacks(error)
      if (!refused) throw error
    }
    const status = await client.statusAt(r, sha, name)
    if (refused && status.state === 'none') throw new Error(`the connection lacks ${refused}`)
    return status
  }

  async log(r: BitbucketRepoRef, job: HostJob, open: () => LogReader): Promise<HostStreamed<LogReader>> {
    const { pipelines } = this.of(r)
    if (!pipelines) throw new BitbucketApiError('job_log', 404, 'There is no log.')
    return pipelines.log(r, job, open)
  }

  async failedTests(r: BitbucketRepoRef, job: HostJob): Promise<FailedTest[]> {
    return (job.at?.step && (await this.of(r).pipelines?.failedTests(r, job))) || []
  }

  lacks(error: unknown): string | null {
    return error instanceof BitbucketApiError && (error.code === 'scope' || error.status === 403) ? BITBUCKET_PIPELINES_RIGHT : null
  }

  failed(error: unknown, what: string): HostRequestError {
    if (!(error instanceof BitbucketApiError)) return new HostRequestError(`${what}: ${error instanceof Error ? error.message : String(error)}`)
    return new HostRequestError(`${what}: ${error.code === 'scope' && error.message.includes('pullrequest:write') ? BITBUCKET_WRITE_MISSING : error.message}`, error.status)
  }

  moved(error: unknown): boolean {
    return error instanceof BitbucketApiError && error.code === 'moved'
  }

  async forBranch(r: BitbucketRepoRef, branch: string): Promise<BitbucketPrFacts | undefined> {
    const pr = await this.of(r).pullRequestForBranch(r, branch)
    return pr && this.facts(r, pr)
  }

  async open(r: BitbucketRepoRef, o: { source: string; target?: string; title: string; description: string }): Promise<BitbucketPrFacts> {
    const known = await this.of(r).pullRequestForBranch(r, o.source)
    return this.facts(r, known?.state === 'open' ? known : await this.of(r).createPullRequest(r, o))
  }

  async read(r: BitbucketRepoRef, number: number): Promise<BitbucketPrFacts> {
    return this.facts(r, await this.of(r).pullRequest(r, number))
  }

  async descriptionOf(r: BitbucketRepoRef, number: number): Promise<string> {
    return (await this.of(r).pullRequest(r, number)).description
  }

  describe(r: BitbucketRepoRef, number: number, description: string): Promise<void> {
    return this.of(r).updateDescription(r, number, description)
  }

  comment(r: BitbucketRepoRef, number: number, body: string, to?: string): Promise<string | undefined> {
    return this.of(r).addComment(r, number, body, to === undefined ? undefined : Number(to))
  }

  retarget(r: BitbucketRepoRef, number: number, target: string): Promise<void> {
    return this.of(r).setTargetBranch(r, number, target)
  }

  reopen(r: BitbucketRepoRef, number: number): Promise<void> {
    return this.of(r).reopen(r, number)
  }

  /** Empty for an access token, whose account has no name that it may read; its comments count as a program's. */
  async viewerLogin(r: BitbucketRepoRef): Promise<string> {
    return (await this.viewers.get(`${r.apiBase} ${r.fullName}`.toLowerCase(), () => this.of(r).viewer(r)))?.login ?? ''
  }

  async mergeMethod(r: BitbucketRepoRef, number: number): Promise<ThreadMergeMethod> {
    return methodOf(r.product, await this.of(r).pullRequest(r, number))
  }

  async merge(r: BitbucketRepoRef, number: number, o: { method: ThreadMergeMethod; head: string }): Promise<void> {
    const pr = await this.of(r).pullRequest(r, number)
    if (pr.state !== 'open') throw new BitbucketApiError('pr_merge', 400, pr.state === 'merged' ? 'it is merged already' : 'it was declined')
    if (pr.headSha !== o.head) throw new BitbucketApiError('pr_merge', 409, 'its branch has other commits', 'moved')
    await this.of(r).merge(r, pr, strategyOf(r.product, o.method, pr))
  }

  readonly viewOf = prViewOf
  readonly inlineCommentsOf = inlineCommentsOf
  readonly watchedOf = watchedOf
}
