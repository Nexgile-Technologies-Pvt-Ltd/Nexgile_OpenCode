/**
 * RUN-19 step 4: a thread's merge request on GitLab, through the runner's GitLab client (`client.ts`) with the token
 * of the project's connection (never the agent's). The same calls as `ThreadGitHub` makes with `gh`, so the threads
 * runner, its PR card and its watcher work as for GitHub:
 *
 * - `prForBranch`: the open merge request of the branch, else the newest (with its approvals); `prCreate`: opens one
 *   (an open one of the branch is answered instead); `branchOnRemote`: `git ls-remote` as for GitHub.
 * - `prBody` / `prEditBody`: the description. `prView`: the merge request, its approvals and its discussion in
 *   `gh pr view`'s shape (`map.ts`); `prInlineComments`: the discussion's diff notes, from the read `prView` just made
 *   when it is at most 15 s old, so a watcher read makes at most 3 calls (the project's settings, for `mergeMethod`
 *   and who may comment, are read once in 10 minutes).
 * - `viewerLogin`: the token's user (`GET /user`, its bot); `mergeMethod`: `squash` when the project requires it
 *   (`squash_option: always`), else `merge`; `prMerge`: `PUT …/merge` with the head that was read, so a push after the
 *   read is never merged unread (GitLab answers 409).
 * - `requestsBy`: `host`: the thread has no CLI for merge requests, so the runner opens and merges them.
 *
 * Each error is an `Error` whose message the card shows ("Could not open a merge request from <branch>: …").
 */
import type { CommandRunner, PrAddress, ThreadGitHost } from '@nexgile/server-core/github-host-hooks'
import type { BaseFailures, PrInlineComment, PrView } from '@nexgile/shared/threads/pr-watch'
import type { ThreadMergeMethod, ThreadPr } from '@nexgile/shared/threads/types'
import { GitLabApiError, type GitLabApprovals, type GitLabClient, type GitLabNote, type GitLabProjectRef } from './client.ts'
import { inlineCommentsOf, prViewOf, threadPrOfMr } from './map.ts'

export const NOTES_FRESH_MS = 15_000
export const PROJECT_FRESH_MS = 10 * 60_000
const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/

export class GitLabRequestError extends Error {
  constructor(message: string, readonly status: number | null = null) {
    super(message)
    this.name = 'GitLabRequestError'
  }
}

export interface ThreadGitLabOptions {
  client: GitLabClient
  /** The GitLab project at a remote or merge request address, when a GitLab connection of the workspace serves it. */
  projectOf(url: string): GitLabProjectRef | null
  /** `git` with no shell in a folder (`ThreadGitHub`'s runner). */
  run: CommandRunner
  /** `git ls-remote` for a branch (`ThreadGitHub.branchOnRemote`). */
  branchOnRemote(cwd: string, branch: string): Promise<boolean>
  now?: () => Date
}

/** What the card says for GitLab's `insufficient_scope`, as the spec export dialog does (a token without `api`). */
export const GITLAB_API_SCOPE_MISSING = 'This GitLab token cannot open merge requests (needs the api scope).'

/** What a failed call says on the card: `what`, then GitLab's words (never a token); a missing scope in plain words. */
function said(error: unknown, what: string): GitLabRequestError {
  if (error instanceof GitLabRequestError) return error
  if (error instanceof GitLabApiError) return new GitLabRequestError(`${what}: ${error.code === 'insufficient_scope' ? GITLAB_API_SCOPE_MISSING : error.message}`, error.status)
  return new GitLabRequestError(`${what}: ${error instanceof Error ? error.message : String(error)}`)
}

export class ThreadGitLab implements ThreadGitHost {
  private readonly now: () => Date
  /** The last discussion read by `prView`, by merge request address. */
  private readonly notes = new Map<string, { at: number; notes: GitLabNote[]; approvals: GitLabApprovals; visibility: string | null }>()
  private readonly projects = new Map<string, { at: number; value: Promise<{ squashOption: string; defaultBranch: string | null; visibility: string | null }> }>()
  private readonly viewers = new Map<string, { at: number; value: Promise<string> }>()

  constructor(private readonly o: ThreadGitLabOptions) {
    this.now = o.now ?? (() => new Date())
  }

  /** The project of the folder's `origin`. */
  async projectAt(cwd: string): Promise<GitLabProjectRef> {
    const r = await this.o.run('git', ['remote', 'get-url', 'origin'], { cwd, timeoutMs: 10_000 })
    const project = r.code === 0 ? this.o.projectOf(r.stdout.trim()) : null
    if (!project) throw new GitLabRequestError('Merge requests are not available for this Git host.')
    return project
  }

  /** The project of a merge request's address. */
  private projectOfPr(pr: PrAddress): GitLabProjectRef {
    const project = this.o.projectOf(pr.url)
    if (!project || !Number.isInteger(pr.number) || pr.number <= 0) throw new GitLabRequestError(`"${pr.url}" is not a merge request the runner can read.`)
    return project
  }

  private projectInfo(p: GitLabProjectRef) {
    const key = `${p.apiBase}\n${p.projectPath.toLowerCase()}`
    const hit = this.projects.get(key)
    if (hit && this.now().getTime() - hit.at < PROJECT_FRESH_MS) return hit.value
    const value = this.o.client.project(p)
    this.projects.set(key, { at: this.now().getTime(), value })
    value.catch(() => this.projects.delete(key))
    return value
  }

  async prForBranch(cwd: string, branch: string): Promise<ThreadPr | undefined> {
    const p = await this.projectAt(cwd)
    try {
      const mr = await this.o.client.mergeRequestForBranch(p, branch)
      if (!mr) return undefined
      const approvals = await this.o.client.approvals(p, mr.iid)
      return threadPrOfMr(mr, p.projectPath, this.now().toISOString(), approvals)
    } catch (error) {
      throw said(error, `Could not read the merge requests of ${branch}`)
    }
  }

  async prCreate(cwd: string, options: { head: string; base?: string; title: string; body: string }): Promise<ThreadPr> {
    const head = options.head
    if (!head || head.startsWith('-') || /\s/.test(head)) throw new GitLabRequestError(`"${head}" is not a branch name.`)
    const existing = await this.prForBranch(cwd, head)
    if (existing && (existing.state === 'open' || existing.state === 'draft')) return existing
    const p = await this.projectAt(cwd)
    try {
      const target = options.base ?? (await this.projectInfo(p)).defaultBranch ?? 'main'
      const mr = await this.o.client.createMergeRequest(p, { source: head, target, title: options.title, description: options.body })
      return threadPrOfMr(mr, p.projectPath, this.now().toISOString())
    } catch (error) {
      throw said(error, `Could not open a merge request from ${head}`)
    }
  }

  branchOnRemote(cwd: string, branch: string): Promise<boolean> {
    return this.o.branchOnRemote(cwd, branch)
  }

  async prBody(_cwd: string, pr: PrAddress): Promise<string> {
    const p = this.projectOfPr(pr)
    try {
      return (await this.o.client.getMergeRequest(p, pr.number)).description ?? ''
    } catch (error) {
      throw said(error, `Could not read the description of !${pr.number}`)
    }
  }

  async prEditBody(_cwd: string, pr: PrAddress, body: string): Promise<void> {
    const p = this.projectOfPr(pr)
    try {
      await this.o.client.updateDescription(p, pr.number, body)
    } catch (error) {
      throw said(error, `Could not change the description of !${pr.number}`)
    }
  }

  async prView(_cwd: string, pr: PrAddress): Promise<PrView> {
    const p = this.projectOfPr(pr)
    try {
      const info = await this.projectInfo(p)
      const mr = await this.o.client.getMergeRequest(p, pr.number)
      const [approvals, notes] = await Promise.all([this.o.client.approvals(p, pr.number), this.o.client.discussions(p, pr.number)])
      this.notes.set(pr.url, { at: this.now().getTime(), notes, approvals, visibility: info.visibility })
      return prViewOf(mr, approvals, notes, { visibility: info.visibility })
    } catch (error) {
      throw said(error, `Could not read merge request !${pr.number}`)
    }
  }

  async prInlineComments(_cwd: string, pr: PrAddress): Promise<PrInlineComment[]> {
    const p = this.projectOfPr(pr)
    const read = this.notes.get(pr.url)
    if (read && this.now().getTime() - read.at <= NOTES_FRESH_MS) return inlineCommentsOf({ web_url: pr.url }, read.notes, read.approvals, { visibility: read.visibility })
    try {
      const [info, approvals, notes] = await Promise.all([this.projectInfo(p), this.o.client.approvals(p, pr.number), this.o.client.discussions(p, pr.number)])
      return inlineCommentsOf({ web_url: pr.url }, notes, approvals, { visibility: info.visibility })
    } catch (error) {
      throw said(error, `Could not read the review comments of !${pr.number}`)
    }
  }

  async viewerLogin(_cwd: string, pr: PrAddress): Promise<string> {
    const p = this.projectOfPr(pr)
    const hit = this.viewers.get(p.apiBase)
    if (hit && this.now().getTime() - hit.at < PROJECT_FRESH_MS) return hit.value
    const value = this.o.client.currentUser(p.apiBase).then(u => u.username)
    this.viewers.set(p.apiBase, { at: this.now().getTime(), value })
    value.catch(() => this.viewers.delete(p.apiBase))
    try {
      return await value
    } catch (error) {
      throw said(error, 'Could not tell who the GitLab token belongs to')
    }
  }

  async mergeMethod(_cwd: string, pr: PrAddress): Promise<ThreadMergeMethod> {
    const p = this.projectOfPr(pr)
    try {
      return (await this.projectInfo(p)).squashOption === 'always' ? 'squash' : 'merge'
    } catch (error) {
      throw said(error, `Could not read how ${pr.repo} merges merge requests`)
    }
  }

  async prMerge(_cwd: string, pr: PrAddress, options: { method: ThreadMergeMethod; head: string }): Promise<void> {
    const p = this.projectOfPr(pr)
    if (!['merge', 'squash'].includes(options.method) || !SHA.test(options.head)) {
      throw new GitLabRequestError(`!${pr.number} cannot be merged at "${options.head}" with "${options.method}".`)
    }
    try {
      await this.o.client.merge(p, pr.number, { sha: options.head, squash: options.method === 'squash' })
    } catch (error) {
      const status = error instanceof GitLabApiError ? error.status : null
      const why = status === 409 ? 'its branch changed after it was read, so it was left for the next read' : status === 406 ? 'it conflicts with its target branch' : status === 405 ? 'GitLab cannot merge it now (a draft, a pipeline or approvals it still needs, or closed)' : null
      throw said(error, why ? `Merge request !${pr.number} was not merged: ${why}` : `Merge request !${pr.number} was not merged`)
    }
  }

  /** GitLab: what fails on the base branch is not read (no call): none known. */
  async baseFailingChecks(_cwd: string, _pr: PrAddress, branch: string): Promise<BaseFailures> {
    return { branch, sha: '', names: [] }
  }

  async requestsBy(): Promise<'agent' | 'host'> {
    return 'host'
  }
}
