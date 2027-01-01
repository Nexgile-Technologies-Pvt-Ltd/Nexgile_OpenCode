/**
 * GitHub's news of a repository (AUT-3), with an installation token of the App that only reads (`repository_news`). https://docs.github.com/en/rest,
 * version `GITHUB_API_VERSION`, read on 2026-12-31:
 *
 * - `GET …/pulls?state=all&sort=updated`, `…/pulls/{n}/reviews`, `…/issues/comments` (also those of pull requests) and `…/pulls/comments` (beside the code)
 * - `…/actions/runs`: the workflows. What other programs check is asked for the commits that a message named: `…/commits/{sha}/check-runs`, `…/statuses`
 * - `…/releases`, `…/issues`, and `…/issues/events` for the labels
 * - `…/deployments` with `…/statuses` needs the permission Deployments, which the App has only where its owner added it (`OPTIONAL_PERMISSIONS`)
 */
import { isEventOfWriters } from '@nexgile/shared/threads/github-events'
import type { GitHubClient } from '../../../modules/git/github/client.ts'
import {
  branchIn, idOf, list, momentOf, NEWS_MAX, NO_HINTS, numberOf, obj, person, textOf, webOf, type CheckNow, type CommentNow, type EndWord, type IssueNow, type LabelledNow, type NewsHost, type NewsPerson, type Obj,
  type PullNow, type ReviewNow, type ReviewWord,
} from '../shape.ts'

export interface GitHubNewsOptions {
  client: GitHubClient
  /** `<owner>/<name>` */
  repository: string
  /** `deployments`: a token that may read these as well. */
  token(what: 'news' | 'deployments'): Promise<string>
  rateLimitKey?: string
}

const DEPLOYMENTS_READ = 20
const REVIEWS: Readonly<Record<string, ReviewWord>> = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes_requested', COMMENTED: 'commented' }
/** `conclusion` of a workflow and of a check; one that was skipped or is stale checked nothing. */
const CONCLUSIONS: Readonly<Record<string, EndWord>> = {
  success: 'passed', neutral: 'passed', failure: 'failed', timed_out: 'failed', action_required: 'failed', startup_failure: 'failed', error: 'failed', cancelled: 'stopped',
}
const DEPLOYED: Readonly<Record<string, EndWord>> = { success: 'passed', failure: 'failed', error: 'failed' }

export const githubPerson = (v: unknown): NewsPerson | null => {
  const user = obj(v)
  return person(user.id, user.login, user.name, user.type === 'Bot' || /\[bot\]$/.test(textOf(user.login) ?? ''))
}
const labelsOf = (v: unknown): string[] => (Array.isArray(v) ? v : []).flatMap((l) => textOf(typeof l === 'string' ? l : obj(l).name) ?? [])

export function githubPull(raw: Obj): PullNow | null {
  const [base, head, number] = [obj(raw.base), obj(raw.head), numberOf(raw.number)]
  const [to, from] = [textOf(base.ref), textOf(head.ref)]
  if (!number || !to || !from) return null
  const mergedAt = momentOf(raw.merged_at)
  return {
    number, title: textOf(raw.title) ?? `#${number}`, text: textOf(raw.body) ?? '', author: githubPerson(raw.user), base: to, head: from, sha: textOf(head.sha), labels: labelsOf(raw.labels),
    isDraft: raw.draft === true, state: mergedAt ? 'merged' : raw.state === 'open' ? 'open' : 'closed',
    // the repository of a fork can be gone
    isFromFork: idOf(obj(head.repo).id) !== idOf(obj(base.repo).id), link: webOf(raw.html_url), openedAt: momentOf(raw.created_at), mergedAt, changedAt: momentOf(raw.updated_at), reviews: null,
  }
}

function issueOf(raw: Obj): IssueNow | null {
  const number = numberOf(raw.number)
  // GitHub counts pull requests among the issues
  if (!number || raw.pull_request !== undefined) return null
  return { number, title: textOf(raw.title) ?? `#${number}`, text: textOf(raw.body) ?? '', labels: labelsOf(raw.labels), author: githubPerson(raw.user), openedAt: momentOf(raw.created_at), link: webOf(raw.html_url) }
}

export function githubNews(o: GitHubNewsOptions): NewsHost {
  const repo = `/repos/${o.repository}`
  const get = async (op: string, path: string, query: Record<string, string | number> = {}, what: 'news' | 'deployments' = 'news'): Promise<unknown> =>
    (await o.client.request<unknown>({
      endpoint: `news.${op}`, path: `${repo}${path}`, query, auth: { kind: 'token', token: await o.token(what) }, ...(o.rateLimitKey ? { rateLimitKey: o.rateLimitKey } : {}),
    })).data
  const titles = new Map<number, Promise<string | null>>()

  /** The checks of a commit that no workflow of GitHub made: other programs' check runs, and the older commit statuses. */
  async function checksOfCommit(sha: string): Promise<CheckNow[]> {
    const at = `/commits/${encodeURIComponent(sha)}`
    const [runs, statuses] = await Promise.all([get('check_runs', `${at}/check-runs`, { filter: 'latest', per_page: 100 }), get('statuses', `${at}/statuses`, { per_page: 100 })])
    const newest = new Set<string>()
    // a status says nothing of a branch; the commit of a fork is the newest one of none here
    const heads = list(statuses).length === 0 ? [] : list(await get('branches_of_commit', `${at}/branches-where-head`, { per_page: 100 }))
    const branch = textOf(heads[0]?.name)
    return [
      ...list(obj(runs).check_runs).flatMap((run): CheckNow[] => {
        const [id, result, ended] = [idOf(run.id), CONCLUSIONS[textOf(run.conclusion) ?? ''], momentOf(run.completed_at)]
        const on = textOf(obj(run.check_suite).head_branch)
        if (!id || !result || !ended || obj(run.app).slug === 'github-actions') return []
        // GitHub names no branch when the commit was pushed to a fork: https://docs.github.com/en/rest/checks/runs
        return [{ id: `check:${id}`, name: textOf(run.name) ?? 'check', result, branch: on, sha, number: null, by: null, at: ended, link: webOf(run.details_url) ?? webOf(run.html_url), isOfFork: on === null }]
      }),
      ...list(statuses).flatMap((s): CheckNow[] => {
        const context = textOf(s.context) ?? 'status'
        // the newest one of each is first
        if (newest.has(context)) return []
        newest.add(context)
        const [id, result, ended] = [idOf(s.id), CONCLUSIONS[textOf(s.state) ?? ''], momentOf(s.updated_at)]
        return id && result && ended ? [{ id: `status:${id}`, name: context, result, branch, sha, number: null, by: githubPerson(s.creator), at: ended, link: webOf(s.target_url), isOfFork: branch === null }] : []
      }),
    ]
  }

  const reviewsOf = async (number: number): Promise<ReviewNow[]> =>
    list(await get('reviews', `/pulls/${number}/reviews`, { per_page: 100 })).flatMap((r) => {
      const [id, said, by] = [idOf(r.id), REVIEWS[textOf(r.state) ?? ''], githubPerson(r.user)]
      // comments beside the code come as a review without a text: they are comments
      return id && said && by && (said !== 'commented' || textOf(r.body)) ? [{ id, said, by, text: textOf(r.body) ?? '', at: momentOf(r.submitted_at) }] : []
    })

  return {
    async pulls(since, want) {
      const found = list(await get('pulls', '/pulls', { state: 'all', sort: 'updated', direction: 'desc', per_page: NEWS_MAX })).flatMap((raw) => {
        return githubPull(raw) ?? []
      })
      let left = want.newest ?? NEWS_MAX
      return Promise.all(found.map(async (pull) => (want.reviews && pull.changedAt && pull.changedAt >= since && left-- > 0 ? { ...pull, reviews: await reviewsOf(pull.number) } : pull)))
    },
    async comments(since) {
      const query = { sort: 'created', direction: 'desc', since: since.toISOString(), per_page: NEWS_MAX }
      const [below, beside] = await Promise.all([get('issue_comments', '/issues/comments', query), get('pull_comments', '/pulls/comments', query)])
      const read = (c: Obj, prefix: string, address: unknown): CommentNow[] => {
        const [id, at, link] = [idOf(c.id), momentOf(c.created_at), webOf(c.html_url)]
        const number = numberOf(Number(/\/(\d+)$/.exec(textOf(address) ?? '')?.[1]))
        return id && at && number ? [{ id: `${prefix}${id}`, on: prefix === '' && !link?.includes('/pull/') ? 'issue' : 'pull_request', number, title: null, text: textOf(c.body) ?? '', by: githubPerson(c.user), at, link }] : []
      }
      return [...list(below).flatMap((c) => read(c, '', c.issue_url)), ...list(beside).flatMap((c) => read(c, 'code:', c.pull_request_url))]
    },
    titleOf(_on, number) {
      const known = titles.get(number) ?? get('issue', `/issues/${number}`).then((raw) => textOf(obj(raw).title))
      titles.set(number, known)
      return known
    },
    async checks(_since, { commits }) {
      const runs = list(obj(await get('workflow_runs', '/actions/runs', { status: 'completed', per_page: NEWS_MAX })).workflow_runs).flatMap((run): CheckNow[] => {
        const [id, result, at] = [idOf(run.id), CONCLUSIONS[textOf(run.conclusion) ?? ''], momentOf(run.updated_at)]
        if (!id || !result || !at) return []
        return [{
          id: `${id}:${numberOf(run.run_attempt) ?? 1}`, name: textOf(run.name) ?? textOf(run.display_title) ?? 'workflow', result, branch: textOf(run.head_branch), sha: textOf(run.head_sha), number: numberOf(run.run_number),
          by: githubPerson(run.triggering_actor) ?? githubPerson(run.actor), at, link: webOf(run.html_url), isOfFork: idOf(obj(run.head_repository).id) !== idOf(obj(run.repository).id),
          ...(isEventOfWriters(run.event) ? {} : { isOfAnybody: true as const }),
        }]
      })
      const others = await Promise.all(commits.slice(0, 10).map(checksOfCommit))
      return [...runs, ...others.flat()]
    },
    releases: async () =>
      list(await get('releases', '/releases', { per_page: 30 })).flatMap((r) => {
        const [tag, at] = [textOf(r.tag_name), momentOf(r.published_at)]
        return tag && at && r.draft !== true ? [{ tag, name: textOf(r.name), text: textOf(r.body) ?? '', by: githubPerson(r.author), at, link: webOf(r.html_url) }] : []
      }),
    async deployments(_since, { newest: max = DEPLOYMENTS_READ } = NO_HINTS) {
      const newest = list(await get('deployments', '/deployments', { per_page: max }, 'deployments'))
      const read = await Promise.all(
        newest.map(async (d) => {
          const id = idOf(d.id)
          const [last] = id ? list(await get('deployment_statuses', `/deployments/${id}/statuses`, { per_page: 10 }, 'deployments')).filter((s) => DEPLOYED[textOf(s.state) ?? '']) : []
          const [result, at] = [DEPLOYED[textOf(last?.state) ?? ''], momentOf(last?.created_at)]
          const environment = textOf(d.environment)
          if (!id || !last || !result || !at || !environment) return []
          return [{ id: `${id}:${idOf(last.id) ?? result}`, environment, result, branch: branchIn(d.ref), sha: textOf(d.sha), by: githubPerson(d.creator), at, link: webOf(last.log_url) ?? webOf(last.environment_url) }]
        }),
      )
      return read.flat()
    },
    async issues(since, labelled) {
      const [changed, events] = await Promise.all([
        get('issues', '/issues', { state: 'all', sort: 'created', direction: 'desc', since: since.toISOString(), per_page: NEWS_MAX }),
        labelled ? get('issue_events', '/issues/events', { per_page: NEWS_MAX }) : [],
      ])
      return {
        opened: list(changed).flatMap((raw) => issueOf(raw) ?? []),
        labelled: list(events).flatMap((e): LabelledNow[] => {
          const [id, label, at, issue] = [idOf(e.id), textOf(obj(e.label).name), momentOf(e.created_at), issueOf(obj(e.issue))]
          return e.event === 'labeled' && id && label && at && issue ? [{ id, label, by: githubPerson(e.actor), at, issue }] : []
        }),
      }
    },
  }
}
