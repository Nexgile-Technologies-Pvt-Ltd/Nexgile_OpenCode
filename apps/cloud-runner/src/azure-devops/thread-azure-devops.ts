/**
 * RPO-3.3 (#972): a thread's pull request at Azure DevOps, through the runner's client (`client.ts`) with the token of the
 * repository's connection (never the agent's). The same calls as `ThreadGitHub` makes with `gh` and `ThreadGitLab` with
 * GitLab's API, so the threads runner, its PR card and its watcher work as for those:
 *
 * - `prForBranch`: the active pull request of the branch, else the newest; `prCreate`: opens one (an active one of the
 *   branch is answered instead); `branchOnRemote`: `git ls-remote` as for GitHub.
 * - `prView`: the pull request with its statuses, its branch policies and its comments in `gh pr view`'s shape (`map.ts`);
 *   `prInlineComments`: the comments on lines, from the read `prView` just made when it is at most 15 s old.
 * - `mergeMethod`: the first way the target branch's policy "Limit merge types" allows; `prMerge`: completes the pull
 *   request at the head that was read, so a push after the read is never merged unread. Policies are never bypassed.
 * - `requestsBy`: `host_pr`: the thread has no command line for Azure DevOps, so the runner opens and merges them.
 *
 * Each error is an `Error` whose message the card shows ("Could not open a pull request from <branch>: …").
 */
import type { CommandRunner, PrAddress, ThreadGitHost } from '@nexgile/server-core/github-host-hooks'
import type { BaseFailures, PrInlineComment, PrView } from '@nexgile/shared/threads/pr-watch'
import type { RequestsBy } from '@nexgile/shared/threads/pull-requests'
import type { ThreadMergeMethod, ThreadPr } from '@nexgile/shared/threads/types'
import { HostRequestError } from '../host-rest.ts'
import { AzureApiError, type AzureDevOpsClient, type AzurePolicy, type AzurePr, type AzureRepoRef, type AzureRepository } from './client.ts'
import { inlineCommentsOf, methodOf, prViewOf, strategiesOf, strategyOf, threadPrOf, type AzurePrFacts } from './map.ts'
import { azureWebUrl } from '@nexgile/shared/threads/azure-devops'

export const READ_FRESH_MS = 15_000
export const REPOSITORY_FRESH_MS = 10 * 60_000
const SHA = /^[0-9a-f]{40}$/

export interface ThreadAzureDevOpsOptions {
  /** Reads and changes pull requests; the chat's chip reads with the same one, so what it keeps is read once. */
  pulls: AzurePullRequests
  /** The repository at a remote or a pull request's address, when an Azure DevOps connection of the workspace serves it. */
  repositoryOf(url: string): AzureRepoRef | null
  /** `git` with no shell in a folder (`ThreadGitHub`'s runner). */
  run: CommandRunner
  /** `git ls-remote` for a branch (`ThreadGitHub.branchOnRemote`). */
  branchOnRemote(cwd: string, branch: string): Promise<boolean>
  now?: () => Date
}

/** What the card says when the connection may not open or complete pull requests (`TF401027`). */
export const AZURE_CONTRIBUTE_MISSING = 'The connection may not open or merge pull requests (it needs the permission "Contribute to pull requests").'

/** What a failed call says on the card: `what`, then Azure DevOps' words without their number (never a token). */
function said(error: unknown, what: string): HostRequestError {
  if (error instanceof HostRequestError) return error
  if (!(error instanceof AzureApiError)) return new HostRequestError(`${what}: ${error instanceof Error ? error.message : String(error)}`)
  const why = error.code === 'TF401027' && error.message.includes('PullRequestContribute') ? AZURE_CONTRIBUTE_MISSING : error.message.replace(/^(?:TF|VS)\d+:\s*/, '')
  return new HostRequestError(`${what}: ${why}`, error.status)
}

/** What the runner keeps of a value read from Azure DevOps for a while; a failed read is not kept. */
class Kept<T> {
  private readonly values = new Map<string, { at: number; value: Promise<T> }>()
  constructor(private readonly forMs: number, private readonly now: () => number) {}

  get(key: string, read: () => Promise<T>): Promise<T> {
    const hit = this.values.get(key)
    if (hit && this.now() - hit.at < this.forMs) return hit.value
    const value = read()
    this.values.set(key, { at: this.now(), value })
    value.catch(() => this.values.delete(key))
    return value
  }
}

/** Reads a pull request with all that its card, the watcher and the chat's chip show. */
export class AzurePullRequests {
  private readonly repositories: Kept<AzureRepository>
  private readonly viewers: Kept<{ id: string; login: string }>

  constructor(readonly client: AzureDevOpsClient, now: () => number = Date.now) {
    this.repositories = new Kept(REPOSITORY_FRESH_MS, now)
    this.viewers = new Kept(REPOSITORY_FRESH_MS, now)
  }

  repository(r: AzureRepoRef): Promise<AzureRepository> {
    return this.repositories.get(`${r.webBase}\n${r.fullName}`.toLowerCase(), () => this.client.repository(r))
  }

  viewer(r: AzureRepoRef): Promise<{ id: string; login: string }> {
    return this.viewers.get(r.webBase.toLowerCase(), () => this.client.currentUser(r.webBase))
  }

  async policies(r: AzureRepoRef, number: number): Promise<AzurePolicy[]> {
    return this.client.policies(r, (await this.repository(r)).projectId, number)
  }

  async facts(r: AzureRepoRef, pr: AzurePr): Promise<AzurePrFacts> {
    const [repository, viewer, statuses, policies, comments] = await Promise.all([this.repository(r), this.viewer(r).catch(() => null), this.client.statuses(r, pr.number), this.policies(r, pr.number), this.client.comments(r, pr.number)])
    return { pr, url: `${azureWebUrl(r.webBase, r)}/pullrequest/${pr.number}`, statuses, policies, comments, visibility: repository.visibility, viewer }
  }
}

export class ThreadAzureDevOps implements ThreadGitHost {
  private readonly now: () => Date
  private readonly pulls: AzurePullRequests
  private readonly client: AzureDevOpsClient
  /** What `prView` read last, by the pull request's address. */
  private readonly read = new Map<string, { at: number; facts: AzurePrFacts }>()

  constructor(private readonly o: ThreadAzureDevOpsOptions) {
    this.now = o.now ?? (() => new Date())
    this.pulls = o.pulls
    this.client = o.pulls.client
  }

  /** The repository of the folder's `origin`. */
  async repositoryAt(cwd: string): Promise<AzureRepoRef> {
    const r = await this.o.run('git', ['remote', 'get-url', 'origin'], { cwd, timeoutMs: 10_000 })
    const repository = r.code === 0 ? this.o.repositoryOf(r.stdout.trim()) : null
    if (!repository) throw new HostRequestError('Pull requests are not available for this Git host.')
    return repository
  }

  private repositoryOfPr(pr: PrAddress): AzureRepoRef {
    const repository = this.o.repositoryOf(pr.url)
    if (!repository || !Number.isInteger(pr.number) || pr.number <= 0) throw new HostRequestError(`"${pr.url}" is not a pull request the runner can read.`)
    return repository
  }

  async prForBranch(cwd: string, branch: string): Promise<ThreadPr | undefined> {
    const r = await this.repositoryAt(cwd)
    try {
      const pr = await this.client.pullRequestForBranch(r, branch)
      return pr && threadPrOf(await this.pulls.facts(r, pr), r.fullName, this.now().toISOString())
    } catch (error) {
      throw said(error, `Could not read the pull requests of ${branch}`)
    }
  }

  async prCreate(cwd: string, options: { head: string; base?: string; title: string; body: string }): Promise<ThreadPr> {
    const head = options.head
    if (!head || head.startsWith('-') || /\s/.test(head)) throw new HostRequestError(`"${head}" is not a branch name.`)
    const r = await this.repositoryAt(cwd)
    try {
      const open = await this.client.pullRequestForBranch(r, head)
      const target = options.base ?? (await this.pulls.repository(r)).defaultBranch ?? 'main'
      const pr = open?.status === 'active' ? open : await this.client.createPullRequest(r, { source: head, target, title: options.title, description: options.body })
      return threadPrOf(await this.pulls.facts(r, pr), r.fullName, this.now().toISOString())
    } catch (error) {
      throw said(error, `Could not open a pull request from ${head}`)
    }
  }

  branchOnRemote(cwd: string, branch: string): Promise<boolean> {
    return this.o.branchOnRemote(cwd, branch)
  }

  async prBody(_cwd: string, pr: PrAddress): Promise<string> {
    const r = this.repositoryOfPr(pr)
    try {
      return (await this.client.getPullRequest(r, pr.number)).description
    } catch (error) {
      throw said(error, `Could not read the description of !${pr.number}`)
    }
  }

  async prEditBody(_cwd: string, pr: PrAddress, body: string): Promise<void> {
    const r = this.repositoryOfPr(pr)
    try {
      await this.client.updateDescription(r, pr.number, body)
    } catch (error) {
      throw said(error, `Could not change the description of !${pr.number}`)
    }
  }

  private async factsOf(pr: PrAddress, what: string): Promise<AzurePrFacts> {
    const r = this.repositoryOfPr(pr)
    try {
      const facts = await this.pulls.facts(r, await this.client.getPullRequest(r, pr.number))
      this.read.set(pr.url, { at: this.now().getTime(), facts })
      return facts
    } catch (error) {
      throw said(error, what)
    }
  }

  async prView(_cwd: string, pr: PrAddress): Promise<PrView> {
    return prViewOf(await this.factsOf(pr, `Could not read pull request !${pr.number}`))
  }

  async prInlineComments(_cwd: string, pr: PrAddress): Promise<PrInlineComment[]> {
    const read = this.read.get(pr.url)
    if (read && this.now().getTime() - read.at <= READ_FRESH_MS) return inlineCommentsOf(read.facts)
    return inlineCommentsOf(await this.factsOf(pr, `Could not read the review comments of !${pr.number}`))
  }

  async viewerLogin(_cwd: string, pr: PrAddress): Promise<string> {
    const r = this.repositoryOfPr(pr)
    try {
      return (await this.pulls.viewer(r)).login
    } catch (error) {
      throw said(error, 'Could not tell who the Azure DevOps connection signs in as')
    }
  }

  async mergeMethod(_cwd: string, pr: PrAddress): Promise<ThreadMergeMethod> {
    const r = this.repositoryOfPr(pr)
    try {
      return methodOf(strategiesOf(await this.pulls.policies(r, pr.number)))
    } catch (error) {
      throw said(error, `Could not read how ${pr.repo} merges pull requests`)
    }
  }

  async prMerge(_cwd: string, pr: PrAddress, options: { method: ThreadMergeMethod; head: string }): Promise<void> {
    const r = this.repositoryOfPr(pr)
    if (!['merge', 'squash', 'rebase'].includes(options.method) || !SHA.test(options.head)) throw new HostRequestError(`!${pr.number} cannot be merged at "${options.head}" with "${options.method}".`)
    const not = `Pull request !${pr.number} was not merged`
    try {
      const strategy = strategyOf(options.method, options.method === 'rebase' ? strategiesOf(await this.pulls.policies(r, pr.number)) : [])
      await this.client.complete(r, pr.number, { sha: options.head, strategy })
    } catch (error) {
      if (!(error instanceof AzureApiError) || error.status !== 409 || error.code === 'not_merged') throw said(error, not)
      throw said(error, `${not}: its branch changed after it was read, so it was left for the next read`)
    }
  }

  /** What fails on the base branch is not read (no call): none known. */
  async baseFailingChecks(_cwd: string, _pr: PrAddress, branch: string): Promise<BaseFailures> {
    return { branch, sha: '', names: [] }
  }

  async requestsBy(): Promise<RequestsBy> {
    return 'host_pr'
  }
}
