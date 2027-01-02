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
 *   and who may comment, are read once in 10 minutes). Of an internal or a public project also whether each author of a note may push,
 *   once in 10 minutes for each (#2305): without that nobody's comment counted there but an approver's.
 * - `prAnswer` (#2305): notes in the discussions of the comments that they answer.
 * - `viewerLogin`: the token's user (`GET /user`, its bot); `mergeMethod`: `squash` when the project requires it
 *   (`squash_option: always`), else `merge`; `prMerge`: `PUT …/merge` with the head that was read, so a push after the
 *   read is never merged unread (GitLab answers 409).
 * - `prJobs` and `prJobLog` (PRQ-8): the jobs of the head pipeline and of the pipelines that it started, and why one failed. Of a
 *   failed pipeline the card names the failed jobs, which are read once for each state of it.
 * - `checkAt` (AUT-7): one job of a commit, by its name.
 * - `prTemplate` (PRQ-11): the description of the project's settings, else a file of the repository, else a template of its groups.
 * - `requestsBy`: `gitlab`: the thread has no CLI for merge requests, so the runner opens and merges them.
 *
 * Each error is an `Error` whose message the card shows ("Could not open a merge request from <branch>: …").
 */
import { repositoryTemplate, writeAnswers, type AnswerWritten, type CommandRunner, type PrAddress, type RequestAnswer, type TemplateFor, type ThreadGitHost } from '@nexgile/server-core/github-host-hooks'
import type { CheckAt } from '@nexgile/shared/threads/check-at'
import { isToRepair, type HostJob, type JobLog, type LogLines, type RequestJobs } from '@nexgile/shared/threads/failed-jobs'
import { gitlabChecks } from '@nexgile/shared/threads/host-checks'
import { jobsOfChecks } from '@nexgile/shared/threads/host-jobs'
import type { BaseFailures, PrInlineComment, PrView } from '@nexgile/shared/threads/pr-watch'
import { templatePath, type PrTemplate } from '@nexgile/shared/threads/pr-template'
import type { ThreadMergeMethod, ThreadPr } from '@nexgile/shared/threads/types'
import { readJobLog } from '@nexgile/shared/threads/read-job-log'
import { Kept, openComments } from '../host-pull-requests.ts'
import { HostRequestError } from '../host-rest.ts'
import { GitLabApiError, noteText, type GitLabApprovals, type GitLabClient, type GitLabMr, type GitLabNote, type GitLabProjectRef } from './client.ts'
import { authorsToAsk, inlineCommentsOf, prStateOf, prViewOf, threadPrOfMr, trainOf, type MrPeople } from './map.ts'

export const NOTES_FRESH_MS = 15_000
export const PROJECT_FRESH_MS = 10 * 60_000
/** Of so many people who commented on a project that is not private GitLab is asked what they may do. */
const AUTHORS_ASKED_MAX = 30
/** How deep pipelines may start others at GitLab, and how many of them are read. */
const PIPELINES_DEEP = 3
const PIPELINES_READ = 12
const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/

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

/** The right that a refused read of jobs lacks, by GitLab's own name for it; null for another failure. */
export function gitlabLacks(error: unknown): string | null {
  if (!(error instanceof GitLabApiError) || (error.status !== 401 && error.status !== 403)) return null
  return error.code === 'insufficient_scope' ? 'the scope "read_api"' : 'the role "Reporter" in the project'
}

/** What a failed call says on the card: `what`, then GitLab's words (never a token); a missing scope in plain words. */
function said(error: unknown, what: string): HostRequestError {
  if (error instanceof HostRequestError) return error
  if (error instanceof GitLabApiError) return new HostRequestError(`${what}: ${error.code === 'insufficient_scope' ? GITLAB_API_SCOPE_MISSING : error.message}`, error.status)
  return new HostRequestError(`${what}: ${error instanceof Error ? error.message : String(error)}`)
}

export class ThreadGitLab implements ThreadGitHost {
  private readonly now: () => Date
  /** The last discussion read by `prView`, by merge request address. */
  private readonly notes = new Map<string, { at: number; notes: GitLabNote[]; approvals: GitLabApprovals; people: MrPeople }>()
  private readonly projects = new Map<string, { at: number; value: ReturnType<GitLabClient['project']> }>()
  private readonly viewers = new Map<string, { at: number; value: Promise<string> }>()
  private readonly writers: Kept<boolean | null>
  private readonly failed: Kept<RequestJobs>

  constructor(private readonly o: ThreadGitLabOptions) {
    this.now = o.now ?? (() => new Date())
    this.failed = new Kept(PROJECT_FRESH_MS, () => this.now().getTime())
    this.writers = new Kept(PROJECT_FRESH_MS, () => this.now().getTime())
  }

  /** The project of the folder's `origin`. */
  async projectAt(cwd: string): Promise<GitLabProjectRef> {
    const r = await this.o.run('git', ['remote', 'get-url', 'origin'], { cwd, timeoutMs: 10_000 })
    const project = r.code === 0 ? this.o.projectOf(r.stdout.trim()) : null
    if (!project) throw new HostRequestError('Merge requests are not available for this Git host.')
    return project
  }

  /** The project of a merge request's address. */
  private projectOfPr(pr: PrAddress): GitLabProjectRef {
    const project = this.o.projectOf(pr.url)
    if (!project || !Number.isInteger(pr.number) || pr.number <= 0) throw new HostRequestError(`"${pr.url}" is not a merge request the runner can read.`)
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

  /** #2305: the notes, and who of their authors may push where the project is open to more people than those who work on it. */
  private async discussion(p: GitLabProjectRef, iid: number, visibility: string | null): Promise<{ notes: GitLabNote[]; people: MrPeople }> {
    const notes = await this.o.client.discussions(p, iid)
    const asked = authorsToAsk(notes, visibility).slice(-AUTHORS_ASKED_MAX)
    const key = `${p.apiBase}\n${p.projectPath.toLowerCase()}`
    // one that GitLab does not tell about now counts as a stranger until the next look
    const may = await Promise.all(asked.map(id => this.writers.get(`${key}\n${id}`, () => this.o.client.mayPush(p, id)).catch(() => null)))
    return { notes, people: { visibility, writers: new Set(asked.filter((_, i) => may[i] === true)) } }
  }

  async prAnswer(_cwd: string, pr: PrAddress, answers: readonly RequestAnswer[]): Promise<AnswerWritten[]> {
    const p = this.projectOfPr(pr)
    this.notes.delete(pr.url)
    const view = await this.prView(_cwd, pr)
    const inline = await this.prInlineComments(_cwd, pr)
    try {
      return await writeAnswers(answers, {
        ...openComments(view, inline, noteText),
        write: async (body, at) => {
          const id = await this.o.client.addNote(p, pr.number, body, at?.talk)
          return id === null ? undefined : `${pr.url}#note_${id}`
        },
        why: error => said(error, 'It was not written').message,
      })
    } finally {
      this.notes.delete(pr.url)
    }
  }

  async prForBranch(cwd: string, branch: string): Promise<ThreadPr | undefined> {
    const p = await this.projectAt(cwd)
    try {
      const mr = await this.o.client.mergeRequestForBranch(p, branch)
      if (!mr) return undefined
      const [approvals, { jobs }] = await Promise.all([this.o.client.approvals(p, mr.iid), this.failedJobs(p, mr)])
      return threadPrOfMr(mr, p.projectPath, this.now().toISOString(), approvals, jobs)
    } catch (error) {
      throw said(error, `Could not read the merge requests of ${branch}`)
    }
  }

  async prCreate(cwd: string, options: { head: string; base?: string; title: string; body: string }): Promise<ThreadPr> {
    const head = options.head
    if (!head || head.startsWith('-') || /\s/.test(head)) throw new HostRequestError(`"${head}" is not a branch name.`)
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

  async prSetBase(_cwd: string, pr: PrAddress, base: string): Promise<void> {
    const p = this.projectOfPr(pr)
    try {
      await this.o.client.setTargetBranch(p, pr.number, base)
    } catch (error) {
      throw said(error, `!${pr.number} could not be changed to go into ${base}`)
    }
  }

  async prReopen(_cwd: string, pr: PrAddress): Promise<void> {
    const p = this.projectOfPr(pr)
    try {
      await this.o.client.reopenMergeRequest(p, pr.number)
    } catch (error) {
      throw said(error, `!${pr.number} could not be opened again`)
    }
  }

  async prView(_cwd: string, pr: PrAddress): Promise<PrView> {
    const p = this.projectOfPr(pr)
    try {
      const info = await this.projectInfo(p)
      const mr = await this.o.client.getMergeRequest(p, pr.number)
      const hasTrain = info.hasTrains && prStateOf(mr) === 'OPEN'
      const [approvals, { notes, people }, { jobs, lacks }, isInTrain] = await Promise.all([
        this.o.client.approvals(p, pr.number), this.discussion(p, pr.number, info.visibility), this.failedJobs(p, mr),
        // a token that may not see the train: as if there were none, and GitLab says so when it merges
        hasTrain ? this.o.client.isInTrain(p, pr.number).catch(() => undefined) : undefined,
      ])
      this.notes.set(pr.url, { at: this.now().getTime(), notes, approvals, people })
      return { ...prViewOf(mr, approvals, notes, people, jobs, isInTrain === undefined ? undefined : trainOf(isInTrain, notes)), ...(lacks ? { logsLack: lacks } : {}) }
    } catch (error) {
      throw said(error, `Could not read merge request !${pr.number}`)
    }
  }

  async prInlineComments(_cwd: string, pr: PrAddress): Promise<PrInlineComment[]> {
    const p = this.projectOfPr(pr)
    const read = this.notes.get(pr.url)
    if (read && this.now().getTime() - read.at <= NOTES_FRESH_MS) return inlineCommentsOf({ web_url: pr.url }, read.notes, read.approvals, read.people)
    try {
      const { visibility } = await this.projectInfo(p)
      const [approvals, { notes, people }] = await Promise.all([this.o.client.approvals(p, pr.number), this.discussion(p, pr.number, visibility)])
      return inlineCommentsOf({ web_url: pr.url }, notes, approvals, people)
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

  async prMerge(_cwd: string, pr: PrAddress, options: { method: ThreadMergeMethod; head: string }): Promise<void | 'queued'> {
    const p = this.projectOfPr(pr)
    if (!['merge', 'squash'].includes(options.method) || !SHA.test(options.head)) {
      throw new HostRequestError(`!${pr.number} cannot be merged at "${options.head}" with "${options.method}".`)
    }
    try {
      const at = { sha: options.head, squash: options.method === 'squash' }
      if ((await this.projectInfo(p)).hasTrains) {
        // asked twice: it waits there already
        if (!(await this.o.client.isInTrain(p, pr.number))) await this.o.client.addToTrain(p, pr.number, at)
        return 'queued'
      }
      await this.o.client.merge(p, pr.number, at)
    } catch (error) {
      const status = error instanceof GitLabApiError ? error.status : null
      const why = status === 409 ? 'its branch changed after it was read, so it was left for the next read' : status === 406 ? 'it conflicts with its target branch' : status === 405 ? 'GitLab cannot merge it now (a draft, a pipeline or approvals it still needs, or closed)' : null
      throw said(error, why ? `Merge request !${pr.number} was not merged: ${why}` : `Merge request !${pr.number} was not merged`)
    }
  }

  /** The jobs of a failed head pipeline, read once for each state of it: a job that is started again changes that. */
  private async failedJobs(p: GitLabProjectRef, mr: Pick<GitLabMr, 'head_pipeline'>): Promise<RequestJobs> {
    const pipeline = mr.head_pipeline
    if (pipeline?.status !== 'failed') return { jobs: [] }
    return this.failed.get(`${p.apiBase} ${pipeline.id} ${pipeline.updated_at ?? this.now().toISOString()}`, () => this.jobsOf(p, mr))
  }

  /** The jobs of the head pipeline. Of a pipeline that one of them started and waited for, its own jobs stand for that one. */
  private async jobsOf(p: GitLabProjectRef, mr: Pick<GitLabMr, 'head_pipeline'>): Promise<RequestJobs> {
    const top = mr.head_pipeline
    if (!top) return { jobs: [] }
    let left = PIPELINES_READ
    const read = async (project: string | number, pipeline: number, deep: number): Promise<HostJob[]> => {
      left--
      const [own, children] = await Promise.all([this.o.client.jobs(p, project, pipeline), this.o.client.children(p, project, pipeline)])
      const below: HostJob[] = []
      for (const child of children) {
        const { job } = child
        const isOpen = job.state === 'failed' || job.state === 'running'
        // one of another project may be closed to this token: then the job that started it is all there is to tell
        const jobs = child.pipeline && isOpen && deep < PIPELINES_DEEP && left > 0 ? await read(child.pipeline.project, child.pipeline.id, deep + 1).catch(() => []) : []
        const counted = jobs.map(j => ({ ...j, stage: j.stage ? `${job.name} / ${j.stage}` : job.name, ...(job.isAllowedToFail ? { isAllowedToFail: true as const } : {}) }))
        below.push(...(job.state === 'failed' && !counted.some(isToRepair) && !job.isAllowedToFail ? [job, ...counted] : counted.length > 0 ? counted : [job]))
      }
      return [...own, ...below]
    }
    try {
      return { jobs: (await read(p.projectPath, top.id, 1)).map(j => ({ ...j, check: String(top.id) })) }
    } catch (error) {
      const lacks = gitlabLacks(error)
      if (!lacks) throw error
      return { jobs: jobsOfChecks(gitlabChecks(top)), lacks }
    }
  }

  /** As GitLab chooses the text of a new merge request; what cannot be asked is taken as not there. */
  async prTemplate(cwd: string, change: TemplateFor): Promise<PrTemplate | undefined> {
    const p = await this.projectAt(cwd)
    const set = (await this.projectInfo(p).catch(() => null))?.mergeRequestsTemplate
    if (set) return { text: set, from: 'the settings of the project' }
    const own = await repositoryTemplate(this.o.run, cwd, 'gitlab', change)
    if (own) return own
    const names = await this.o.client.mergeRequestTemplates(p).catch(() => [])
    const folder = '.gitlab/merge_request_templates/'
    const found = templatePath(names.map(name => `${folder}${name}.md`), 'gitlab', { title: change.title })
    const key = found?.path.slice(folder.length, -'.md'.length)
    const text = key === undefined ? null : await this.o.client.mergeRequestTemplate(p, key).catch(() => null)
    return text === null ? undefined : { text, from: `${key} of the group`, ...(found?.isChosen ? { isChosen: true as const } : {}) }
  }

  async prJobs(_cwd: string, pr: PrAddress): Promise<RequestJobs> {
    const p = this.projectOfPr(pr)
    try {
      return await this.jobsOf(p, await this.o.client.getMergeRequest(p, pr.number))
    } catch (error) {
      throw said(error, `Could not read the pipeline of !${pr.number}`)
    }
  }

  async prJobLog(_cwd: string, pr: PrAddress, job: HostJob, lines?: LogLines): Promise<JobLog> {
    const p = this.projectOfPr(pr)
    const { project = p.projectPath, run } = job.at ?? {}
    return readJobLog({
      host: 'GitLab',
      log: open => this.o.client.trace(p, project, Number(job.id), open),
      failedTests: () => (run === undefined ? Promise.resolve([]) : this.o.client.failedTests(p, project, Number(run), job.name)),
      lacks: gitlabLacks,
    }, job, lines)
  }

  /** AUT-7: a job, or a status that a program outside posted, of a commit of `branch`. */
  async checkAt(cwd: string, sha: string, name: string, branch?: string): Promise<CheckAt> {
    if (!SHA.test(sha)) throw new HostRequestError(`"${sha}" is not a commit.`)
    const p = await this.projectAt(cwd)
    try {
      return await this.o.client.checkAt(p, sha, name, branch)
    } catch (error) {
      throw said(error, `Could not read the check "${name}"`)
    }
  }

  /** GitLab: what fails on the base branch is not read (no call): none known. */
  async baseFailingChecks(_cwd: string, _pr: PrAddress, branch: string): Promise<BaseFailures> {
    return { branch, sha: '', names: [] }
  }

  async requestsBy(): Promise<'agent' | 'gitlab'> {
    return 'gitlab'
  }
}
