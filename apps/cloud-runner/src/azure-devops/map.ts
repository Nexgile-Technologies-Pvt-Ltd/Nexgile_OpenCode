/**
 * RPO-3.3 (#972): a pull request of Azure DevOps as the thread's PR card and watcher read one of GitHub (`gh pr view`'s
 * shape, `PrView`), as `gitlab/map.ts` does for a merge request.
 *
 * - `state`: `active` → open (draft when `isDraft`), `completed` → merged, `abandoned` → closed.
 * - checks and review, from the statuses, the branch policies and the votes: `@nexgile/shared/threads/host-checks`, which the
 *   platform's own reads use too.
 * - mergeable: `conflicts` → conflicting (GitHub's DIRTY); a draft → DRAFT; a required policy that isn't met → BLOCKED;
 *   `succeeded` → CLEAN; `rejectedByPolicy` and `failure` → BLOCKED; else unknown.
 * - comments: those of threads that are open or have no state; with a file, inline comments. Azure DevOps does not say what
 *   a comment's author may do, so an author counts as one who can write only in a private project, or when they approved the
 *   pull request.
 */
import { AZURE_POLICY, azureChecks, azureReview, azureUnmet, azureWants } from '@nexgile/shared/threads/host-checks'
import type { RequestJobs } from '@nexgile/shared/threads/failed-jobs'
import { checksWithJobs } from '@nexgile/shared/threads/host-jobs'
import type { PrComment, PrInlineComment, PrReview, PrView } from '@nexgile/shared/threads/pr-watch'
import type { ThreadMergeMethod } from '@nexgile/shared/threads/types'
import { watchedPrOf, type WatchedRequest } from '../host-pull-requests.ts'
import type { AzureComment, AzureMergeStrategy, AzurePolicy, AzurePr, AzureStatus } from './client.ts'

export { azureChecks as checksOf, AZURE_POLICY as POLICY }

export interface AzurePrFacts {
  pr: AzurePr
  /** The pull request's page. */
  url: string
  statuses: readonly AzureStatus[]
  policies: readonly AzurePolicy[]
  comments: readonly AzureComment[]
  /** The project's (`private`, `public`); unknown counts as public. */
  visibility: string | null
  /** Who the connection signs in as, by id, and as its comments and `viewerLogin` name it. */
  viewer: { id: string; login: string } | null
  /** PRQ-8: the jobs of the builds that failed. */
  failed?: RequestJobs
}

export const reviewDecisionOf = (pr: AzurePr, policies: readonly AzurePolicy[]): string | null => azureReview(pr.votes.map(v => v.vote), policies)

export function mergeStateOf(pr: AzurePr, policies: readonly AzurePolicy[]): { mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN'; mergeStateStatus: string } {
  if (pr.mergeStatus === 'conflicts') return { mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }
  if (pr.draft) return { mergeable: 'UNKNOWN', mergeStateStatus: 'DRAFT' }
  if (pr.mergeStatus === 'rejectedByPolicy' || pr.mergeStatus === 'failure' || azureUnmet(policies).length > 0) return { mergeable: 'UNKNOWN', mergeStateStatus: 'BLOCKED' }
  return pr.mergeStatus === 'succeeded' ? { mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' } : { mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }
}

/** How the target branch lets a pull request be merged: all four ways without a policy on it. */
export function strategiesOf(policies: readonly AzurePolicy[]): AzureMergeStrategy[] {
  const all: Array<[AzureMergeStrategy, string]> = [['noFastForward', 'allowNoFastForward'], ['squash', 'allowSquash'], ['rebase', 'allowRebase'], ['rebaseMerge', 'allowRebaseMerge']]
  const asked = policies.filter(p => p.type === AZURE_POLICY.mergeStrategy && p.blocking && p.status !== 'notApplicable').map(p => p.settings)
  // policies from before 2019 have only `useSquashMerge`
  const allows = (s: Record<string, unknown>, key: string) => (all.some(([, k]) => k in s) ? s[key] === true : s.useSquashMerge === true ? key === 'allowSquash' : true)
  return all.filter(([, key]) => asked.every(s => allows(s, key))).map(([strategy]) => strategy)
}

/** The first way GitHub's Merge button knows too that the branch allows. */
export function methodOf(strategies: readonly AzureMergeStrategy[]): ThreadMergeMethod {
  return strategies.includes('noFastForward') ? 'merge' : strategies.includes('squash') ? 'squash' : strategies.length > 0 ? 'rebase' : 'merge'
}

export function strategyOf(method: ThreadMergeMethod, strategies: readonly AzureMergeStrategy[]): AzureMergeStrategy {
  if (method === 'merge') return 'noFastForward'
  if (method === 'squash') return 'squash'
  return strategies.includes('rebase') || !strategies.includes('rebaseMerge') ? 'rebase' : 'rebaseMerge'
}

const OPEN = new Set(['active', 'pending'])
const live = (comments: readonly AzureComment[]) => comments.filter(c => (c.status === null || OPEN.has(c.status)) && c.body.trim() !== '')

const loginOf = (person: AzureComment['author'], viewer: AzurePrFacts['viewer']) => (viewer && person.id === viewer.id ? viewer.login : person.login)

function associationOf(c: AzureComment, f: AzurePrFacts): string {
  return (f.visibility ?? '').toLowerCase() === 'private' || f.pr.votes.some(v => v.vote > 0 && v.person.id === c.author.id) ? 'MEMBER' : 'NONE'
}

/** #2305: how an answer names it: a comment has a number of its own only within its thread. */
const placeOf = (c: AzureComment) => ({ ref: `${c.threadId}.${c.commentId}`, talk: String(c.threadId) })

const pageOf = (url: string, c: AzureComment) => `${url}?discussionId=${c.threadId}`

export function prViewOf(f: AzurePrFacts): PrView {
  const { pr } = f
  const merge = mergeStateOf(pr, f.policies)
  const wants = azureWants(f.policies)
  const comments: PrComment[] = live(f.comments).filter(c => c.path === null).map(c => ({
    id: `thread:${c.id}`,
    author: { login: loginOf(c.author, f.viewer), ...(c.author.program ? { is_bot: true } : {}) },
    authorAssociation: associationOf(c, f),
    body: c.body,
    url: pageOf(f.url, c),
    ...placeOf(c),
  }))
  const reviews: PrReview[] = pr.votes.filter(v => v.vote !== 0).map(v => ({ id: `vote:${v.person.id}:${v.vote}`, author: { login: v.person.login }, authorAssociation: 'MEMBER', body: '', state: v.vote > 0 ? 'APPROVED' : 'CHANGES_REQUESTED' }))
  return {
    number: pr.number,
    title: pr.title,
    url: f.url,
    state: pr.status === 'completed' ? 'MERGED' : pr.status === 'abandoned' ? 'CLOSED' : 'OPEN',
    isDraft: pr.draft,
    mergeable: merge.mergeable,
    mergeStateStatus: merge.mergeStateStatus,
    reviewDecision: reviewDecisionOf(pr, f.policies),
    statusCheckRollup: checksWithJobs(azureChecks(f), f.failed?.jobs ?? []),
    ...(f.failed?.lacks ? { logsLack: f.failed.lacks } : {}),
    comments,
    reviews,
    ...(pr.headSha ? { headRefOid: pr.headSha } : {}),
    ...(pr.baseSha ? { baseRefOid: pr.baseSha } : {}),
    baseRefName: pr.targetBranch,
    // Azure DevOps' auto-complete: Merge when ready leaves such a one to it
    autoMergeRequest: pr.autoComplete ? { by: 'azure_devops' } : null,
    ...(wants.length > 0 ? { wants } : {}),
  }
}

/** A comment's number in the thread's list of what it was told: thread and comment in one. */
const inlineId = (c: AzureComment) => c.threadId * 10_000 + c.commentId

export function inlineCommentsOf(f: AzurePrFacts): PrInlineComment[] {
  return live(f.comments).flatMap(c => (c.path === null ? [] : [{
    id: inlineId(c),
    user: { login: loginOf(c.author, f.viewer), type: c.author.program ? 'Bot' : 'User' },
    author_association: associationOf(c, f),
    body: c.body,
    path: c.path,
    line: c.line,
    html_url: pageOf(f.url, c),
    ...placeOf(c),
  }]))
}

/** The threads that are open now, each with its first and later comments. */
const openThreads = (comments: readonly AzureComment[]) => new Set(comments.filter(c => c.status !== null && OPEN.has(c.status)).map(c => c.threadId)).size

export const watchedOf = (f: AzurePrFacts): WatchedRequest => watchedPrOf(prViewOf(f), { headRef: f.pr.sourceBranch, unresolvedThreads: openThreads(f.comments) })
