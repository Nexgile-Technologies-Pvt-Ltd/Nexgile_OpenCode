/**
 * RPO-3.3 (#972): the runner's Azure DevOps client: the pull request calls of its REST API 7.1, with the token of the
 * repository's connection from `GitHostTokens` (the runner's memory; never asked of the credential socket).
 *
 * - Every call goes to `https://dev.azure.com/<organisation>/<project>/_apis/...`, the host that serves Git too. A service
 *   principal's access token is a `Bearer` token, a personal access token the password of `Basic`.
 * - Timeouts, tries after 429 and 5xx, and at most 4 calls in flight per runner: `host-rest.ts`. Azure DevOps also holds a
 *   caller back with an answer of status 200 that has `Retry-After`: the organisation's next call then waits, and one that
 *   would wait longer than 30 s fails with the time instead of being sent.
 * - A refused sign-in is 401, 203 with the sign-in page, or a redirect to it: the entries are read again at the next call.
 * - Errors are `AzureApiError` with Azure DevOps' status, its text and the number at its start (`TF401179`).
 * - Each try is one `azure_devops.request` line, counted in `runner_azure_devops_requests_total{op,result}`.
 *
 * The documentation of each call is listed in `apps/cloud-runner/README.md`, "Azure DevOps" (checked 2026-12-22).
 */
import { azureBuildAt, azureStatusAt, type CheckAt } from '@nexgile/shared/threads/check-at'
import { azureLastIterationOf, azureNewestStatuses, azurePoliciesOf, azureStatusesOf, type AzurePolicy, type AzureStatus } from '@nexgile/shared/threads/host-checks'
import type { FailedTest, HostJob } from '@nexgile/shared/threads/failed-jobs'
import { azureJobsOf, azureTestRunsOf, failedTestsOfAzure } from '@nexgile/shared/threads/host-jobs'
import { cutText, HostRest, HostWaits, retryAfterMs, type HostAnswer, type HostMethod, type HostRestOptions, type HostRules, type HostStreamed, type HostTextReader } from '../host-rest.ts'

export const AZURE_API_VERSION = '7.1'
/** What Azure DevOps takes at most. */
export const AZURE_TITLE_MAX = 400
export const AZURE_DESCRIPTION_MAX = 4_000
export const DESCRIPTION_CUT = '_This text is cut: Azure DevOps takes 4,000 characters here._'
/** Reads of a pull request whose merge Azure DevOps has begun, a second apart. */
export const MERGE_READS = 20
/** Runs of tests that are read of one build. */
const TEST_RUNS_READ = 10
const HEADS = 'refs/heads/'

/** A repository as the client addresses it. */
export interface AzureRepoRef {
  /** `https://dev.azure.com/<organisation>`. */
  webBase: string
  project: string
  repository: string
  /** `organisation/project/repository`, as the connection's entry lists it. */
  fullName: string
}

export interface AzureRepository {
  id: string
  projectId: string
  /** Without `refs/heads/`; null for an empty repository. */
  defaultBranch: string | null
  /** The project's: `private` or `public`. */
  visibility: string | null
}

export interface AzurePerson {
  id: string
  /** The e-mail address or the name. */
  login: string
  /** An app or a build service of the organisation. */
  program: boolean
}

export interface AzurePr {
  number: number
  title: string
  description: string
  status: 'active' | 'completed' | 'abandoned'
  draft: boolean
  sourceBranch: string
  targetBranch: string
  headSha: string | null
  baseSha: string | null
  /** `succeeded`, `conflicts`, `queued`, `rejectedByPolicy`, `failure` or `notSet`. */
  mergeStatus: string
  mergeFailure: string | null
  /** 10 approved, 5 with suggestions, 0 none, -5 waiting for the author, -10 rejected. */
  votes: Array<{ person: AzurePerson; vote: number }>
  /** Somebody told Azure DevOps to complete it by itself. */
  autoComplete: boolean
}

export type { AzurePolicy, AzureStatus }

export interface AzureComment {
  id: string
  threadId: number
  commentId: number
  author: AzurePerson
  body: string
  /** `active`, `pending`, `fixed`, `wontFix`, `closed`, `byDesign`, or null for a comment without a state. */
  status: string | null
  path: string | null
  line: number | null
}

export type AzureMergeStrategy = 'noFastForward' | 'squash' | 'rebase' | 'rebaseMerge'

export class AzureApiError extends Error {
  constructor(
    readonly op: string,
    /** Azure DevOps' status; null when it was not asked or never answered. */
    readonly status: number | null,
    message: string,
    /** `TF401179`, or `sign_in`, `busy`, `timeout`, `unreachable`, `no_token`. */
    readonly code?: string,
  ) {
    super(message)
    this.name = 'AzureApiError'
  }
}

const obj = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const listOf = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(obj(v).value) ? (obj(v).value as unknown[]).map(obj) : [])
const sha = (v: unknown): string | null => (typeof v === 'string' && /^[0-9a-f]{40}$/.test(v) ? v : null)
const branchOf = (v: unknown): string => (typeof v === 'string' && v.startsWith(HEADS) ? v.slice(HEADS.length) : '')
const enc = encodeURIComponent
const buildAt = (r: AzureRepoRef, build: number): string => `/${enc(r.project)}/_apis/build/builds/${build}`

const SIGN_IN_REFUSED = "Azure DevOps refused the connection's sign-in: an owner or admin must check the connection in Settings."

const RULES: HostRules<AzureApiError> = {
  name: 'Azure DevOps',
  event: 'azure_devops.request',
  failed: (op, status, message, code) => new AzureApiError(op, status, message, code),
  refusal(status, json) {
    if (status === 401 || status === 203 || (status >= 300 && status < 400)) return { message: SIGN_IN_REFUSED, code: 'sign_in' }
    if (status >= 200 && status < 300) return null
    const said = text(obj(json).message) ?? `Azure DevOps answered ${status}`
    const [, code] = /^((?:TF|VS)\d{3,})\b/.exec(said) ?? []
    return { message: said.slice(0, 500), ...(code ? { code } : {}) }
  },
}

export interface AzureToken {
  token: string
  authScheme: 'basic' | 'bearer'
}

export const cutDescription = (body: string, max = AZURE_DESCRIPTION_MAX): string => cutText(body, max, DESCRIPTION_CUT)

function personOf(v: unknown): AzurePerson {
  const o = obj(v)
  return { id: (text(o.id) ?? '').toLowerCase(), login: text(o.uniqueName) ?? text(o.displayName) ?? '', program: /^(?:svc|aadsp|s2s)\./.test(text(o.descriptor) ?? '') }
}

function prOf(op: string, status: number, json: unknown): AzurePr {
  const o = obj(json)
  if (typeof o.pullRequestId !== 'number' || !['active', 'completed', 'abandoned'].includes(String(o.status)) || !branchOf(o.sourceRefName)) throw new AzureApiError(op, status, 'Azure DevOps answered an unreadable pull request.')
  return {
    number: o.pullRequestId,
    title: text(o.title) ?? '',
    description: text(o.description) ?? '',
    status: o.status as AzurePr['status'],
    draft: o.isDraft === true,
    sourceBranch: branchOf(o.sourceRefName),
    targetBranch: branchOf(o.targetRefName),
    headSha: sha(obj(o.lastMergeSourceCommit).commitId),
    baseSha: sha(obj(o.lastMergeTargetCommit).commitId),
    mergeStatus: text(o.mergeStatus) ?? 'notSet',
    mergeFailure: text(o.mergeFailureMessage),
    votes: (Array.isArray(o.reviewers) ? o.reviewers : []).map(r => ({ person: personOf(r), vote: typeof obj(r).vote === 'number' ? (obj(r).vote as number) : 0 })),
    autoComplete: Object.keys(obj(o.autoCompleteSetBy)).length > 0,
  }
}

const numberOf = (number: number): number => {
  if (!Number.isInteger(number) || number <= 0) throw new AzureApiError('pr', null, `!${number} is not a pull request.`)
  return number
}

export interface AzureClientOptions extends HostRestOptions {
  /** Azure DevOps refused a token: the entries are read again at the next lookup. */
  onRefused?: () => void
}

export class AzureDevOpsClient {
  private readonly rest: HostRest<AzureApiError>
  /** By an organisation's address. */
  private readonly waits: HostWaits<AzureApiError>

  /** `getToken`: the connection's token for a repository (or any of an organisation), or null when there is none. */
  constructor(
    private readonly getToken: (webBase: string, fullName?: string) => Promise<AzureToken | null>,
    private readonly opts: AzureClientOptions = {},
  ) {
    this.rest = new HostRest(RULES, opts)
    this.waits = new HostWaits(RULES.name, this.rest, RULES.failed)
  }

  /** Who the connection signs in as. */
  async currentUser(webBase: string): Promise<{ id: string; login: string; name: string; email: string | null }> {
    const a = await this.request('current_user', webBase, 'GET', '/_apis/connectionData?connectOptions=none&api-version=7.1-preview.1')
    const user = obj(obj(a.json).authenticatedUser)
    const id = text(user.id)?.toLowerCase()
    if (!id) throw new AzureApiError('current_user', a.status, 'Azure DevOps did not say who the connection signs in as.')
    const account = text(obj(obj(user.properties).Account).$value)
    const name = text(user.customDisplayName) ?? text(user.providerDisplayName) ?? 'Nexgile Cloud'
    return { id, login: account ?? name, name, email: account?.includes('@') ? account : null }
  }

  async repository(r: AzureRepoRef): Promise<AzureRepository> {
    const a = await this.request('repository', r.webBase, 'GET', this.at(r, r.repository), r)
    const o = obj(a.json)
    const [id, projectId] = [text(o.id), text(obj(o.project).id)]
    if (!id || !projectId) throw new AzureApiError('repository', a.status, 'Azure DevOps answered an unreadable repository.')
    return { id, projectId, defaultBranch: branchOf(o.defaultBranch) || null, visibility: text(obj(o.project).visibility) }
  }

  /** The active pull request of a branch of this repository, else the newest; undefined for none. */
  async pullRequestForBranch(r: AzureRepoRef, branch: string): Promise<AzurePr | undefined> {
    const a = await this.request('pr_for_branch', r.webBase, 'GET', this.at(r, r.repository, `/pullrequests?searchCriteria.status=all&searchCriteria.sourceRefName=${enc(HEADS + branch)}&$top=50`), r)
    const own = listOf(a.json).filter(p => p.sourceRefName === HEADS + branch && Object.keys(obj(p.forkSource)).length === 0).map(p => prOf('pr_for_branch', a.status, p))
    return own.find(p => p.status === 'active') ?? own.sort((x, y) => y.number - x.number)[0]
  }

  /**
   * Opens a pull request. Azure DevOps refuses a second active one for the same two branches (409, `TF401179`): that one is
   * answered instead.
   */
  async createPullRequest(r: AzureRepoRef, o: { source: string; target: string; title: string; description: string }): Promise<AzurePr> {
    const title = o.title.slice(0, AZURE_TITLE_MAX).replace(/[\uD800-\uDBFF]$/, '')
    try {
      const a = await this.request('pr_create', r.webBase, 'POST', this.at(r, r.repository, '/pullrequests'), r, { sourceRefName: HEADS + o.source, targetRefName: HEADS + o.target, title, description: cutDescription(o.description) })
      return prOf('pr_create', a.status, a.json)
    } catch (error) {
      if (!(error instanceof AzureApiError) || error.status !== 409) throw error
      const open = await this.pullRequestForBranch(r, o.source)
      if (open?.status === 'active') return open
      throw error
    }
  }

  async getPullRequest(r: AzureRepoRef, number: number): Promise<AzurePr> {
    const a = await this.request('pr_get', r.webBase, 'GET', this.at(r, r.repository, `/pullrequests/${numberOf(number)}`), r)
    return prOf('pr_get', a.status, a.json)
  }

  async updateDescription(r: AzureRepoRef, number: number, description: string): Promise<void> {
    await this.request('pr_update', r.webBase, 'PATCH', this.at(r, r.repository, `/pullrequests/${numberOf(number)}`), r, { description: cutDescription(description) })
  }

  /** PRQ-10: an active pull request takes another target branch (`targetRefName`). */
  async setTargetBranch(r: AzureRepoRef, number: number, branch: string): Promise<void> {
    await this.request('pr_update', r.webBase, 'PATCH', this.at(r, r.repository, `/pullrequests/${numberOf(number)}`), r, { targetRefName: HEADS + branch })
  }

  /** PRQ-10: an abandoned pull request is active again. */
  async reactivate(r: AzureRepoRef, number: number): Promise<void> {
    await this.request('pr_update', r.webBase, 'PATCH', this.at(r, r.repository, `/pullrequests/${numberOf(number)}`), r, { status: 'active' })
  }

  /** The newest status of each name, of the last push to the branch: one of an earlier push says nothing about the files now. */
  async statuses(r: AzureRepoRef, number: number): Promise<AzureStatus[]> {
    const a = await this.request('pr_statuses', r.webBase, 'GET', this.at(r, r.repository, `/pullRequests/${numberOf(number)}/statuses`), r)
    const all = azureStatusesOf(a.json)
    if (!all.some(s => s.iteration !== null)) return azureNewestStatuses(all, 0)
    const b = await this.request('pr_iterations', r.webBase, 'GET', this.at(r, r.repository, `/pullRequests/${number}/iterations`), r)
    return azureNewestStatuses(all, azureLastIterationOf(b.json))
  }

  /** How the branch policies stand for a pull request; none when the connection may not read them. */
  async policies(r: AzureRepoRef, projectId: string, number: number): Promise<AzurePolicy[]> {
    const artifact = `vstfs:///CodeReview/CodeReviewId/${projectId}/${numberOf(number)}`
    let a: HostAnswer
    try {
      a = await this.request('pr_policies', r.webBase, 'GET', `/${enc(r.project)}/_apis/policy/evaluations?artifactId=${enc(artifact)}&api-version=7.1-preview.1`, r)
    } catch (error) {
      if (error instanceof AzureApiError && error.status === 403) return []
      throw error
    }
    return azurePoliciesOf(a.json)
  }

  /** What people and programs wrote on a pull request, the oldest thread first; not what Azure DevOps notes itself. */
  async comments(r: AzureRepoRef, number: number): Promise<AzureComment[]> {
    const a = await this.request('pr_threads', r.webBase, 'GET', this.at(r, r.repository, `/pullRequests/${numberOf(number)}/threads`), r)
    return listOf(a.json).flatMap(t => {
      if (t.isDeleted === true || typeof t.id !== 'number' || !Array.isArray(t.comments)) return []
      const where = obj(t.threadContext)
      const line = obj(where.rightFileStart).line ?? obj(where.leftFileStart).line
      return t.comments.map(obj).flatMap((c): AzureComment[] => {
        if (c.isDeleted === true || c.commentType === 'system' || typeof c.id !== 'number') return []
        return [{
          id: `${t.id}:${c.id}`,
          threadId: t.id as number,
          commentId: c.id,
          author: personOf(c.author),
          // a person is named by an id in angle brackets
          body: (text(c.content) ?? '').replace(/@<[0-9a-fA-F-]{36}>/g, '@somebody'),
          status: text(t.status),
          path: text(where.filePath)?.replace(/^\//, '') ?? null,
          line: typeof line === 'number' ? line : null,
        }]
      })
    })
  }

  /**
   * #2305: an answer in a thread, or a thread of its own below the pull request, which is closed from the start: an open one can hold the merge where a policy
   * wants every comment resolved (https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-thread-comments/create, read 31 December 2026).
   */
  async addComment(r: AzureRepoRef, number: number, body: string, threadId?: number): Promise<number | null> {
    const said = { parentCommentId: threadId === undefined ? 0 : 1, content: body, commentType: 'text' }
    const threads = `/pullRequests/${numberOf(number)}/threads`
    const a = threadId === undefined
      ? await this.request('pr_thread_create', r.webBase, 'POST', this.at(r, r.repository, threads), r, { comments: [said], status: 'closed' })
      : await this.request('pr_comment_create', r.webBase, 'POST', this.at(r, r.repository, `${threads}/${threadId}/comments`), r, said)
    const id = threadId ?? obj(a.json).id
    return typeof id === 'number' ? id : null
  }

  /**
   * Completes a pull request at the commit that was read; Azure DevOps refuses it when the branch moved since. It merges
   * after it answered, so the pull request is read until it is done. The source branch stays.
   */
  async complete(r: AzureRepoRef, number: number, o: { sha: string; strategy: AzureMergeStrategy }): Promise<void> {
    const path = this.at(r, r.repository, `/pullrequests/${numberOf(number)}`)
    const a = await this.request('pr_merge', r.webBase, 'PATCH', path, r, { status: 'completed', lastMergeSourceCommit: { commitId: o.sha }, completionOptions: { mergeStrategy: o.strategy, deleteSourceBranch: false } })
    let pr = prOf('pr_merge', a.status, a.json)
    for (let read = 0; pr.status !== 'completed'; read++) {
      const why = pr.status === 'abandoned' ? 'it was abandoned'
        : pr.mergeStatus === 'conflicts' ? 'it conflicts with its target branch'
        : pr.mergeStatus === 'rejectedByPolicy' ? "a policy of its target branch isn't met"
        : pr.mergeStatus === 'failure' ? (pr.mergeFailure ?? 'Azure DevOps could not merge it')
        : null
      if (why) throw new AzureApiError('pr_merge', 409, why, 'not_merged')
      // still at work: the next look at the pull request shows how it ended
      if (read >= MERGE_READS) return
      await this.rest.sleep(1_000)
      pr = await this.getPullRequest(r, number)
    }
  }

  // ─── PRQ-8: the jobs of a build (checked 2026-12-31) ────────────────────────────────────────────────────────────

  /** The jobs of a build of the repository's project, of its timeline. */
  async jobs(r: AzureRepoRef, build: number): Promise<HostJob[]> {
    const a = await this.request('build_jobs', r.webBase, 'GET', `${buildAt(r, build)}/timeline?api-version=${AZURE_API_VERSION}`, r)
    return azureJobsOf(a.json, build, `${r.webBase}/${enc(r.project)}/_build/results?buildId=${build}`)
  }

  /** The builds of a commit of this repository, the newest of each pipeline. */
  async buildsOfCommit(r: AzureRepoRef, repositoryId: string, branch: string, commit: string): Promise<number[]> {
    const q = new URLSearchParams({ repositoryId, repositoryType: 'TfsGit', branchName: HEADS + branch, $top: '50', queryOrder: 'queueTimeDescending', 'api-version': AZURE_API_VERSION })
    const a = await this.request('commit_builds', r.webBase, 'GET', `/${enc(r.project)}/_apis/build/builds?${q}`, r)
    const seen = new Set<unknown>()
    return listOf(a.json).flatMap(b => {
      const pipeline = obj(b.definition).id
      if (typeof b.id !== 'number' || b.sourceVersion !== commit || seen.has(pipeline)) return []
      seen.add(pipeline)
      return [b.id]
    })
  }

  /** AUT-7: the newest build of the pipeline `name` at a commit. The list cannot be asked for a commit: the newest 200 of the branch are read. */
  async buildAt(r: AzureRepoRef, repositoryId: string, commit: string, name: string, branch?: string): Promise<CheckAt> {
    const q = new URLSearchParams({ repositoryId, repositoryType: 'TfsGit', ...(branch ? { branchName: HEADS + branch } : {}), $top: '200', queryOrder: 'queueTimeDescending', 'api-version': AZURE_API_VERSION })
    return azureBuildAt((await this.request('commit_builds', r.webBase, 'GET', `/${enc(r.project)}/_apis/build/builds?${q}`, r)).json, commit, name)
  }

  /** AUT-7: the newest status of this name (or `genre/name`) that a program posted at a commit. */
  async statusAt(r: AzureRepoRef, commit: string, name: string): Promise<CheckAt> {
    return azureStatusAt((await this.request('commit_statuses', r.webBase, 'GET', this.at(r, r.repository, `/commits/${enc(commit)}/statuses?latestOnly=true`), r)).json, name)
  }

  async log<T extends HostTextReader>(r: AzureRepoRef, build: number, log: number, open: () => T): Promise<HostStreamed<T>> {
    const { headers, hooks } = await this.access('job_log', r.webBase, r)
    return this.rest.stream('job_log', `${r.webBase}${buildAt(r, build)}/logs/${log}?api-version=${AZURE_API_VERSION}`, headers, open, hooks)
  }

  /** The failed tests that a build published. `job`: of the job with this name, where the runs of tests say which one they are of. */
  async failedTests(r: AzureRepoRef, build: number, job: string | null): Promise<FailedTest[]> {
    const runs = await this.request('test_runs', r.webBase, 'GET', `/${enc(r.project)}/_apis/test/runs?buildUri=${enc(`vstfs:///Build/Build/${build}`)}&includeRunDetails=true&api-version=${AZURE_API_VERSION}`, r)
    const own = azureTestRunsOf(runs.json).filter(run => job === null || run.job === null || run.job === job).slice(0, TEST_RUNS_READ)
    const results = await Promise.all(own.map(run => this.request('test_results', r.webBase, 'GET', `/${enc(r.project)}/_apis/test/Runs/${run.id}/results?outcomes=Failed&$top=100&api-version=${AZURE_API_VERSION}`, r)))
    return results.flatMap(a => failedTestsOfAzure(a.json))
  }

  private at(r: AzureRepoRef, repository: string, rest = ''): string {
    const path = `/${enc(r.project)}/_apis/git/repositories/${enc(repository)}${rest}`
    return `${path}${path.includes('?') ? '&' : '?'}api-version=${AZURE_API_VERSION}`
  }

  private async request(op: string, webBase: string, method: HostMethod, path: string, r?: AzureRepoRef, body?: unknown): Promise<HostAnswer> {
    const { headers, hooks } = await this.access(op, webBase, r)
    try {
      return await this.rest.request(op, method, `${webBase}${path}`, headers, body, hooks)
    } catch (error) {
      if (error instanceof AzureApiError && error.code === 'sign_in') this.opts.onRefused?.()
      throw error
    }
  }

  private async access(op: string, webBase: string, r?: AzureRepoRef) {
    const access = await this.getToken(webBase, r?.fullName)
    if (!access) throw new AzureApiError(op, null, 'Azure DevOps access is not available for this repository.', 'no_token')
    const authorization = access.authScheme === 'bearer' ? `Bearer ${access.token}` : `Basic ${Buffer.from(`:${access.token}`).toString('base64')}`
    return {
      headers: { authorization, 'x-tfs-fedauthredirect': 'Suppress', 'user-agent': 'nexgile-runner' },
      hooks: {
        before: () => this.waits.waited(op, webBase),
        answered: (_status: number, headers: Headers) => this.waits.hold(webBase, retryAfterMs(headers.get('retry-after'), this.rest.now(), Number.MAX_SAFE_INTEGER)),
      },
    }
  }
}
