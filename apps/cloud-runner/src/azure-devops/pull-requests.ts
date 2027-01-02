/**
 * RPO-3.3 (#972): the pull requests of Azure DevOps for a thread's card, its watcher and the chat's chip
 * (`host-pull-requests.ts`), through the runner's client (`client.ts`):
 *
 * - read with their statuses, their branch policies and their comments, and shown as `map.ts` says;
 * - PRQ-8: the jobs of the builds that the policies and statuses name, or without one of the builds of the newest commit. That
 *   needs "Build (Read)", and the failed tests "Test Management (Read)": without them the card names the build alone;
 * - merged in the first way that the target branch's policy "Limit merge types" allows; policies are never bypassed.
 */
import { azureWebUrl } from '@nexgile/shared/threads/azure-devops'
import type { CheckAt } from '@nexgile/shared/threads/check-at'
import type { LogReader } from '@nexgile/shared/threads/check-logs'
import type { FailedTest, HostJob, RequestJobs } from '@nexgile/shared/threads/failed-jobs'
import { jobsOfChecks, runOfAddress } from '@nexgile/shared/threads/host-jobs'
import { checkFailed, type PrCheck } from '@nexgile/shared/threads/pr-watch'
import type { ThreadMergeMethod } from '@nexgile/shared/threads/types'
import { FAILED_FRESH_MS, Kept, type PullRequestHost } from '../host-pull-requests.ts'
import { HostRequestError, type HostStreamed } from '../host-rest.ts'
import { AzureApiError, type AzureDevOpsClient, type AzurePolicy, type AzurePr, type AzureRepoRef, type AzureRepository } from './client.ts'
import { checksOf, inlineCommentsOf, methodOf, prViewOf, strategiesOf, strategyOf, watchedOf, type AzurePrFacts } from './map.ts'

export const REPOSITORY_FRESH_MS = 10 * 60_000

/** What the card says when the connection may not open or complete pull requests (`TF401027`). */
export const AZURE_CONTRIBUTE_MISSING = 'The connection may not open or merge pull requests (it needs the permission "Contribute to pull requests").'

/** The rights that reading a build needs, as Azure DevOps names them for a token. */
export const AZURE_BUILD_RIGHT = 'the permission "View builds" (a personal token: the scope "Build (Read)")'

const buildsOf = (checks: readonly PrCheck[]): number[] => [...new Set(checks.flatMap(c => runOfAddress(c.detailsUrl ?? c.targetUrl) ?? []))].map(Number)

export class AzurePullRequests implements PullRequestHost<AzureRepoRef, AzurePrFacts> {
  readonly name = 'azure_devops'
  private readonly repositories: Kept<AzureRepository>
  private readonly viewers: Kept<{ id: string; login: string }>
  private readonly failedJobs: Kept<RequestJobs>

  constructor(readonly client: AzureDevOpsClient, now: () => number = Date.now) {
    this.failedJobs = new Kept(FAILED_FRESH_MS, now)
    this.repositories = new Kept(REPOSITORY_FRESH_MS, now)
    this.viewers = new Kept(REPOSITORY_FRESH_MS, now)
  }

  repository(r: AzureRepoRef): Promise<AzureRepository> {
    return this.repositories.get(`${r.webBase}\n${r.fullName}`.toLowerCase(), () => this.client.repository(r))
  }

  private viewer(r: AzureRepoRef): Promise<{ id: string; login: string }> {
    return this.viewers.get(r.webBase.toLowerCase(), () => this.client.currentUser(r.webBase))
  }

  private async policies(r: AzureRepoRef, number: number): Promise<AzurePolicy[]> {
    return this.client.policies(r, (await this.repository(r)).projectId, number)
  }

  private async facts(r: AzureRepoRef, pr: AzurePr): Promise<AzurePrFacts> {
    const [repository, viewer, statuses, policies, comments] = await Promise.all([this.repository(r), this.viewer(r).catch(() => null), this.client.statuses(r, pr.number), this.policies(r, pr.number), this.client.comments(r, pr.number)])
    const facts: AzurePrFacts = { pr, url: `${azureWebUrl(r.webBase, r)}/pullrequest/${pr.number}`, statuses, policies, comments, visibility: repository.visibility, viewer }
    const failing = buildsOf(checksOf(facts).filter(checkFailed))
    if (failing.length === 0) return facts
    return { ...facts, failed: await this.failedJobs.get(`${r.webBase} ${failing.join()} ${pr.headSha}`, () => this.jobsOf(r, failing, checksOf(facts))) }
  }

  private async jobsOf(r: AzureRepoRef, builds: readonly number[], checks: readonly PrCheck[]): Promise<RequestJobs> {
    // what no build of Azure Pipelines stands behind: the status of another program
    const others = jobsOfChecks(checks.filter(c => runOfAddress(c.detailsUrl ?? c.targetUrl) === null))
    try {
      return { jobs: [...(await Promise.all(builds.map(b => this.client.jobs(r, b)))).flat(), ...others] }
    } catch (error) {
      const lacks = this.lacks(error)
      if (!lacks) throw error
      return { jobs: jobsOfChecks(checks), lacks }
    }
  }

  async jobs(r: AzureRepoRef, facts: AzurePrFacts): Promise<RequestJobs> {
    const checks = checksOf(facts)
    let builds = buildsOf(checks)
    if (builds.length === 0 && facts.pr.headSha) {
      try {
        builds = await this.client.buildsOfCommit(r, (await this.repository(r)).id, facts.pr.sourceBranch, facts.pr.headSha)
      } catch (error) {
        const lacks = this.lacks(error)
        if (!lacks) throw error
        return { jobs: jobsOfChecks(checks), lacks }
      }
    }
    return this.jobsOf(r, builds, checks)
  }

  /** A pipeline by its name, else a status that a program posted. */
  async checkAt(r: AzureRepoRef, sha: string, name: string, branch?: string): Promise<CheckAt> {
    let refused: string | null = null
    try {
      const build = await this.client.buildAt(r, (await this.repository(r)).id, sha, name, branch)
      if (build.state !== 'none') return build
    } catch (error) {
      refused = this.lacks(error)
      if (!refused) throw error
    }
    const status = await this.client.statusAt(r, sha, name)
    if (refused && status.state === 'none') throw new Error(`the connection lacks ${refused}`)
    return status
  }

  log(r: AzureRepoRef, job: HostJob, open: () => LogReader): Promise<HostStreamed<LogReader>> {
    return this.client.log(r, Number(job.at?.run), Number(job.at?.step), open)
  }

  async failedTests(r: AzureRepoRef, job: HostJob): Promise<FailedTest[]> {
    return job.at ? this.client.failedTests(r, Number(job.at.run), job.name) : []
  }

  /** Azure DevOps answers 401 or its sign-in page for a token without the permission, and 403 for an account without it. */
  lacks(error: unknown): string | null {
    return error instanceof AzureApiError && (error.code === 'sign_in' || error.status === 403) ? AZURE_BUILD_RIGHT : null
  }

  /** Azure DevOps' words come without their number. */
  failed(error: unknown, what: string): HostRequestError {
    if (!(error instanceof AzureApiError)) return new HostRequestError(`${what}: ${error instanceof Error ? error.message : String(error)}`)
    const why = error.code === 'TF401027' && error.message.includes('PullRequestContribute') ? AZURE_CONTRIBUTE_MISSING : error.message.replace(/^(?:TF|VS)\d+:\s*/, '')
    return new HostRequestError(`${what}: ${why}`, error.status)
  }

  moved(error: unknown): boolean {
    return error instanceof AzureApiError && error.status === 409 && error.code !== 'not_merged'
  }

  async forBranch(r: AzureRepoRef, branch: string): Promise<AzurePrFacts | undefined> {
    const pr = await this.client.pullRequestForBranch(r, branch)
    return pr && this.facts(r, pr)
  }

  async open(r: AzureRepoRef, o: { source: string; target?: string; title: string; description: string }): Promise<AzurePrFacts> {
    const known = await this.client.pullRequestForBranch(r, o.source)
    return this.facts(r, known?.status === 'active' ? known : await this.client.createPullRequest(r, { ...o, target: o.target ?? (await this.repository(r)).defaultBranch ?? 'main' }))
  }

  async read(r: AzureRepoRef, number: number): Promise<AzurePrFacts> {
    return this.facts(r, await this.client.getPullRequest(r, number))
  }

  async descriptionOf(r: AzureRepoRef, number: number): Promise<string> {
    return (await this.client.getPullRequest(r, number)).description
  }

  describe(r: AzureRepoRef, number: number, description: string): Promise<void> {
    return this.client.updateDescription(r, number, description)
  }

  async comment(r: AzureRepoRef, number: number, body: string, to?: string): Promise<string | undefined> {
    const thread = await this.client.addComment(r, number, body, to === undefined ? undefined : Number(to.split('.')[0]))
    return thread === null ? undefined : `${azureWebUrl(r.webBase, r)}/pullrequest/${number}?discussionId=${thread}`
  }

  retarget(r: AzureRepoRef, number: number, target: string): Promise<void> {
    return this.client.setTargetBranch(r, number, target)
  }

  reopen(r: AzureRepoRef, number: number): Promise<void> {
    return this.client.reactivate(r, number)
  }

  async viewerLogin(r: AzureRepoRef): Promise<string> {
    return (await this.viewer(r)).login
  }

  async mergeMethod(r: AzureRepoRef, number: number): Promise<ThreadMergeMethod> {
    return methodOf(strategiesOf(await this.policies(r, number)))
  }

  async merge(r: AzureRepoRef, number: number, o: { method: ThreadMergeMethod; head: string }): Promise<void> {
    await this.client.complete(r, number, { sha: o.head, strategy: strategyOf(o.method, o.method === 'rebase' ? strategiesOf(await this.policies(r, number)) : []) })
  }

  readonly viewOf = prViewOf
  readonly inlineCommentsOf = inlineCommentsOf
  readonly watchedOf = watchedOf
}
