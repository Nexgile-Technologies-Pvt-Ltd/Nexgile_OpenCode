/**
 * RPO-4 (#973): the pull requests of Bitbucket Cloud for a thread, over its REST API 2.0 at `https://api.bitbucket.org`
 * (https://developer.atlassian.com/cloud/bitbucket/rest/api-group-pullrequests/, read 2026-12-23):
 *
 * - A pull request names its commits by 12 characters: the whole id is asked for once for each.
 * - Its merge has no parameter for the commit that was read, so the pull request is read right before
 *   (`pull-requests.ts`); Bitbucket itself refuses (409) when a branch moves while it merges.
 * - A merge may take longer than one call, and one into a branch with a merge queue does: Bitbucket then gives the address
 *   of a task, which is read until it ends or 20 seconds have passed. The next look at the pull request shows how it ended.
 * - Whether it can be merged comes from Bitbucket's own list of checks, which has a limit of calls of its own. Without an
 *   answer nobody knows, and nothing is merged by itself.
 * - PRQ-8: the steps of a commit's pipelines, their logs and reports of tests need the scope `pipeline`
 *   (https://developer.atlassian.com/cloud/bitbucket/rest/api-group-pipelines/, read 2026-12-31). A log that is kept for long is at
 *   another address, which gets no token.
 */
import { bitbucketStatusAt, bitbucketStepAt, type CheckAt } from '@nexgile/shared/threads/check-at'
import { bitbucketBuildsOf, bitbucketCloudMergeChecksOf } from '@nexgile/shared/threads/host-checks'
import type { FailedTest, HostJob } from '@nexgile/shared/threads/failed-jobs'
import { bitbucketFailedCasesOf, bitbucketPipelinesOf, bitbucketReasonOf, bitbucketStepsOf, type BitbucketPipeline } from '@nexgile/shared/threads/host-jobs'
import { cutText, type HostAnswer, type HostMethod, type HostTextReader } from '../host-rest.ts'
import {
  BITBUCKET_DESCRIPTION_CUT, BITBUCKET_DESCRIPTION_MAX, BITBUCKET_MERGE_READS, BITBUCKET_TITLE_MAX, BitbucketApiError, obj, text, valuesOf,
  type BitbucketBuild, type BitbucketClient, type BitbucketComment, type BitbucketMergeChecks, type BitbucketPerson, type BitbucketPr, type BitbucketRepoRef, type BitbucketRest,
} from './client.ts'

const enc = encodeURIComponent
const WHOLE = /^[0-9a-f]{40}$/
const STATES = { OPEN: 'open', MERGED: 'merged', DECLINED: 'closed', SUPERSEDED: 'closed' } as const
/** Pages of 100 comments that are read of one pull request: the newest ones. */
const COMMENT_PAGES = 3
/** The whole ids of commits that are kept. */
const COMMITS_KEPT = 1_000
/** Pipelines of one commit whose steps are read, and failed tests whose reason is asked for. */
const PIPELINES_READ = 5
const REASONS_READ = 10

const numberOf = (number: number): number => {
  if (!Number.isInteger(number) || number <= 0) throw new BitbucketApiError('pr', null, `#${number} is not a pull request.`)
  return number
}

function personOf(v: unknown): BitbucketPerson {
  const o = obj(v)
  return { id: text(o.uuid) ?? '', login: text(o.nickname) ?? text(o.display_name) ?? 'somebody', program: o.type !== 'user' }
}

const stepAt = (job: HostJob): string => `/pipelines/${enc(String(job.at?.run))}/steps/${enc(job.at?.step ?? '')}`

/** A text of a query, in quotes. */
const quoted = (value: string) => `"${value.replace(/[\\"]/g, '\\$&')}"`

export class BitbucketCloudClient implements BitbucketClient {
  private readonly commits = new Map<string, string>()

  constructor(private readonly api: BitbucketRest) {}

  async pullRequestForBranch(r: BitbucketRepoRef, branch: string): Promise<BitbucketPr | undefined> {
    const q = `source.branch.name=${quoted(branch)} AND (state="OPEN" OR state="MERGED" OR state="DECLINED" OR state="SUPERSEDED")`
    const a = await this.request('pr_for_branch', r, 'GET', `/pullrequests?q=${enc(q)}&sort=-created_on&pagelen=50&fields=${enc('values.id,values.state,values.source.branch.name,values.source.repository.full_name')}`)
    const own = valuesOf(a.json).filter(p => {
      const source = obj(p.source)
      return typeof p.id === 'number' && obj(source.branch).name === branch && text(obj(source.repository).full_name)?.toLowerCase() === r.fullName.toLowerCase()
    })
    const found = own.find(p => p.state === 'OPEN') ?? own.sort((x, y) => Number(y.id) - Number(x.id))[0]
    // the list leaves out who approved it and how it may be merged
    return found && this.pullRequest(r, Number(found.id))
  }

  async createPullRequest(r: BitbucketRepoRef, o: { source: string; target?: string; title: string; description: string }): Promise<BitbucketPr> {
    const a = await this.request('pr_create', r, 'POST', '/pullrequests', {
      title: o.title.slice(0, BITBUCKET_TITLE_MAX).replace(/[\uD800-\uDBFF]$/, ''),
      description: cutText(o.description, BITBUCKET_DESCRIPTION_MAX, BITBUCKET_DESCRIPTION_CUT),
      source: { branch: { name: o.source } },
      ...(o.target ? { destination: { branch: { name: o.target } } } : {}),
      close_source_branch: false,
    })
    return this.prOf('pr_create', r, a)
  }

  async pullRequest(r: BitbucketRepoRef, number: number): Promise<BitbucketPr> {
    return this.prOf('pr_get', r, await this.request('pr_get', r, 'GET', `/pullrequests/${numberOf(number)}`))
  }

  updateDescription(r: BitbucketRepoRef, number: number, description: string): Promise<void> {
    return this.change(r, number, () => ({ description: cutText(description, BITBUCKET_DESCRIPTION_MAX, BITBUCKET_DESCRIPTION_CUT) }))
  }

  setTargetBranch(r: BitbucketRepoRef, number: number, branch: string): Promise<void> {
    return this.change(r, number, pr => ({ description: text(pr.description) ?? '', destination: { branch: { name: branch } } }))
  }

  async reopen(): Promise<void> {
    throw new BitbucketApiError('pr_update', null, 'Bitbucket does not open a declined pull request again. Open a new one from the branch.')
  }

  private async change(r: BitbucketRepoRef, number: number, fields: (pr: Record<string, unknown>) => Record<string, unknown>): Promise<void> {
    const path = `/pullrequests/${numberOf(number)}`
    const pr = obj((await this.request('pr_get', r, 'GET', path)).json)
    // what is not sent is taken away
    const reviewers = (Array.isArray(pr.reviewers) ? pr.reviewers : []).flatMap(p => (text(obj(p).uuid) ? [{ uuid: obj(p).uuid }] : []))
    await this.request('pr_update', r, 'PUT', path, { title: pr.title, reviewers, ...fields(pr) })
  }

  async builds(r: BitbucketRepoRef, sha: string): Promise<BitbucketBuild[]> {
    const a = await this.request('pr_statuses', r, 'GET', `/commit/${sha}/statuses?pagelen=100`)
    return bitbucketBuildsOf(a.json)
  }

  async statusAt(r: BitbucketRepoRef, sha: string, name: string): Promise<CheckAt> {
    return bitbucketStatusAt((await this.request('commit_statuses', r, 'GET', `/commit/${enc(sha)}/statuses?pagelen=100`)).json, name)
  }

  async mergeChecks(r: BitbucketRepoRef, number: number): Promise<BitbucketMergeChecks | null> {
    try {
      return bitbucketCloudMergeChecksOf((await this.request('pr_checks', r, 'GET', `/pullrequests/${numberOf(number)}/mergeability/checks`, undefined, 'checks')).json)
    } catch (error) {
      if (error instanceof BitbucketApiError && error.code !== 'sign_in' && error.code !== 'no_token') return null
      throw error
    }
  }

  async comments(r: BitbucketRepoRef, number: number): Promise<BitbucketComment[]> {
    const found: Array<Record<string, unknown>> = []
    let path: string | null = `/pullrequests/${numberOf(number)}/comments?pagelen=100&sort=-created_on`
    for (let page = 0; path !== null && page < COMMENT_PAGES; page++) {
      const { json } = await this.request('pr_comments', r, 'GET', path)
      found.push(...valuesOf(json))
      const [next, own] = [text(obj(json).next), `${r.apiBase}${this.at(r)}`]
      path = next?.startsWith(`${own}/`) ? next.slice(own.length) : null
    }
    const byId = new Map(found.map(c => [c.id, c]))
    const firstOf = (c: Record<string, unknown>): Record<string, unknown> => {
      for (let at = c, steps = 0; ; steps++) {
        const parent = byId.get(obj(at.parent).id)
        if (!parent || steps > 100) return at
        at = parent
      }
    }
    return found.reverse().flatMap((c): BitbucketComment[] => {
      const body = text(obj(c.content).raw)
      if (typeof c.id !== 'number' || c.deleted === true || c.pending === true || !body) return []
      const first = firstOf(c)
      const inline = obj(first.inline)
      const line = inline.to ?? inline.from
      return [{
        id: c.id,
        author: personOf(c.user),
        // a person is named by an id in braces
        body: body.replace(/@\{[0-9a-fA-F:-]{8,64}\}/g, '@somebody'),
        threadId: typeof first.id === 'number' ? first.id : c.id,
        resolved: Object.keys(obj(first.resolution)).length > 0,
        path: text(inline.path),
        line: typeof line === 'number' ? line : null,
        url: text(obj(obj(c.links).html).href),
      }]
    })
  }

  /** https://developer.atlassian.com/cloud/bitbucket/rest/api-group-pullrequests/#api-repositories-workspace-repo-slug-pullrequests-pull-request-id-comments-post */
  async addComment(r: BitbucketRepoRef, number: number, body: string, to?: number): Promise<string | undefined> {
    const { json } = await this.request('pr_comment_create', r, 'POST', `/pullrequests/${numberOf(number)}/comments`, { content: { raw: body }, ...(to === undefined ? {} : { parent: { id: to } }) })
    return text(obj(obj(obj(json).links).html).href) ?? undefined
  }

  async merge(r: BitbucketRepoRef, pr: BitbucketPr, strategy: string): Promise<void> {
    const a = await this.request('pr_merge', r, 'POST', `/pullrequests/${pr.number}/merge`, { type: 'pullrequest_merge_parameters', close_source_branch: false, merge_strategy: strategy })
    const task = a.status === 202 ? a.headers.get('location') : null
    const own = `${r.apiBase}${this.at(r)}`
    if (!task?.startsWith(`${own}/`)) return
    for (let read = 0; read < BITBUCKET_MERGE_READS; read++) {
      await this.api.rest.sleep(1_000)
      const { json } = await this.request('pr_merge_task', r, 'GET', task.slice(own.length))
      if (obj(json).task_status !== 'PENDING') return
    }
  }

  async isPrivate(r: BitbucketRepoRef): Promise<boolean> {
    return obj((await this.request('repository', r, 'GET', '?fields=is_private')).json).is_private === true
  }

  /** Only a person's token may ask: the access token of a repository, a project or a workspace has not the scope. */
  async viewer(r: BitbucketRepoRef): Promise<BitbucketPerson | null> {
    try {
      return personOf((await this.api.request('current_user', r, 'GET', '/user')).json)
    } catch (error) {
      if (error instanceof BitbucketApiError && (error.code === 'scope' || error.status === 403)) return null
      throw error
    }
  }

  /** The steps of the newest pipelines of a commit, the newest pipeline first. */
  private async stepsAt(r: BitbucketRepoRef, sha: string): Promise<Array<{ of: BitbucketPipeline; json: unknown }>> {
    const a = await this.request('pipelines', r, 'GET', `/pipelines?target.commit.hash=${enc(sha)}&sort=-created_on&pagelen=50`)
    return Promise.all(bitbucketPipelinesOf(a.json).slice(0, PIPELINES_READ).map(async of => ({ of, json: (await this.request('pipeline_steps', r, 'GET', `/pipelines/${enc(of.uuid)}/steps?pagelen=100`)).json })))
  }

  readonly pipelines = {
    jobs: async (r: BitbucketRepoRef, sha: string): Promise<HostJob[]> => (await this.stepsAt(r, sha)).flatMap(({ of, json }) => bitbucketStepsOf(json, of, `https://bitbucket.org/${r.fullName}/pipelines/results/${of.number}`)),
    stepAt: async (r: BitbucketRepoRef, sha: string, name: string): Promise<CheckAt> => (await this.stepsAt(r, sha)).map(({ json }) => bitbucketStepAt(json, name)).find(step => step.state !== 'none') ?? { state: 'none' },
    log: <T extends HostTextReader>(r: BitbucketRepoRef, job: HostJob, open: () => T) => this.api.stream('job_log', r, `${this.at(r)}${stepAt(job)}/log`, open),
    failedTests: async (r: BitbucketRepoRef, job: HostJob): Promise<FailedTest[]> => {
      let cases: ReturnType<typeof bitbucketFailedCasesOf>
      try {
        cases = bitbucketFailedCasesOf((await this.request('test_cases', r, 'GET', `${stepAt(job)}/test_reports/test_cases?pagelen=100`)).json)
      } catch (error) {
        // a step without a report
        if (error instanceof BitbucketApiError && error.status === 404) return []
        throw error
      }
      return Promise.all(cases.map(async (c, i) => {
        const why = c.uuid && i < REASONS_READ
          ? await this.request('test_reasons', r, 'GET', `${stepAt(job)}/test_reports/test_cases/${enc(c.uuid)}/test_case_reasons`).then(a => bitbucketReasonOf(a.json), () => null)
          : null
        return { name: c.name, ...(why ? { message: why } : {}) }
      }))
    },
  }

  private async prOf(op: string, r: BitbucketRepoRef, a: HostAnswer): Promise<BitbucketPr> {
    const o = obj(a.json)
    const [source, target] = [obj(o.source), obj(o.destination)]
    const state = STATES[o.state as keyof typeof STATES]
    const [sourceBranch, targetBranch] = [text(obj(source.branch).name), text(obj(target.branch).name)]
    if (typeof o.id !== 'number' || !state || !sourceBranch || !targetBranch) throw new BitbucketApiError(op, a.status, 'Bitbucket answered an unreadable pull request.')
    const head = text(obj(source.commit).hash)
    const participants = Array.isArray(o.participants) ? o.participants.map(obj) : []
    const { merge_strategies: strategies, default_merge_strategy: defaultStrategy } = obj(target.branch)
    return {
      number: o.id,
      title: text(o.title) ?? '',
      description: text(o.description) ?? '',
      state,
      draft: o.draft === true,
      url: `https://bitbucket.org/${r.fullName}/pull-requests/${o.id}`,
      sourceBranch,
      targetBranch,
      headSha: head && (await this.wholeId(r, head)),
      baseSha: text(obj(target.commit).hash),
      strategies: Array.isArray(strategies) ? strategies.filter((s): s is string => typeof s === 'string') : [],
      defaultStrategy: text(defaultStrategy),
      verdicts: participants.flatMap(p => (p.approved === true || p.state === 'changes_requested' ? [{ person: personOf(p.user), approved: p.state !== 'changes_requested' }] : [])),
      reviewers: participants.flatMap(p => (p.role === 'REVIEWER' ? [personOf(p.user).id] : [])),
      commentsAt: `${String(o.updated_on)} ${String(o.comment_count)} ${String(o.task_count)}`,
    }
  }

  private async wholeId(r: BitbucketRepoRef, id: string): Promise<string | null> {
    if (WHOLE.test(id)) return id
    const key = `${r.fullName.toLowerCase()} ${id}`
    const known = this.commits.get(key)
    if (known) return known
    let whole: string | null
    try {
      whole = text(obj((await this.request('commit', r, 'GET', `/commit/${enc(id)}?fields=hash`)).json).hash)
    } catch (error) {
      // of a fork, or of a branch that is gone for long
      if (error instanceof BitbucketApiError && error.status === 404) return null
      throw error
    }
    if (whole === null || !WHOLE.test(whole)) return null
    if (this.commits.size >= COMMITS_KEPT) this.commits.clear()
    this.commits.set(key, whole)
    return whole
  }

  private at(r: BitbucketRepoRef): string {
    return `/repositories/${r.fullName.split('/').map(enc).join('/')}`
  }

  private request(op: string, r: BitbucketRepoRef, method: HostMethod, path: string, body?: unknown, limit?: string): Promise<HostAnswer> {
    return this.api.request(op, r, method, `${this.at(r)}${path}`, body, limit)
  }
}
