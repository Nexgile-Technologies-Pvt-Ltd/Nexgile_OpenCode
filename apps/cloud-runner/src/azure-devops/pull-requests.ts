/**
 * RPO-3.3 (#972): the pull requests of Azure DevOps for a thread's card, its watcher and the chat's chip
 * (`host-pull-requests.ts`), through the runner's client (`client.ts`):
 *
 * - read with their statuses, their branch policies and their comments, and shown as `map.ts` says;
 * - merged in the first way that the target branch's policy "Limit merge types" allows; policies are never bypassed.
 */
import { azureWebUrl } from '@nexgile/shared/threads/azure-devops'
import type { ThreadMergeMethod } from '@nexgile/shared/threads/types'
import { Kept, type PullRequestHost } from '../host-pull-requests.ts'
import { HostRequestError } from '../host-rest.ts'
import { AzureApiError, type AzureDevOpsClient, type AzurePolicy, type AzurePr, type AzureRepoRef, type AzureRepository } from './client.ts'
import { inlineCommentsOf, methodOf, prViewOf, strategiesOf, strategyOf, watchedOf, type AzurePrFacts } from './map.ts'

export const REPOSITORY_FRESH_MS = 10 * 60_000

/** What the card says when the connection may not open or complete pull requests (`TF401027`). */
export const AZURE_CONTRIBUTE_MISSING = 'The connection may not open or merge pull requests (it needs the permission "Contribute to pull requests").'

export class AzurePullRequests implements PullRequestHost<AzureRepoRef, AzurePrFacts> {
  readonly name = 'azure_devops'
  private readonly repositories: Kept<AzureRepository>
  private readonly viewers: Kept<{ id: string; login: string }>

  constructor(readonly client: AzureDevOpsClient, now: () => number = Date.now) {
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
    return { pr, url: `${azureWebUrl(r.webBase, r)}/pullrequest/${pr.number}`, statuses, policies, comments, visibility: repository.visibility, viewer }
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
