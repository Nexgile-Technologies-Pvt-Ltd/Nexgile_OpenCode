/**
 * RPO-4 (#973): a pull request of Bitbucket as the thread's PR card and watcher read one of GitHub (`gh pr view`'s shape,
 * `PrView`), as `azure-devops/map.ts` does for Azure DevOps.
 *
 * - `state`: open (draft when it is one), merged, or closed when it was declined or another took its place.
 * - checks: the build statuses of the newest commit. `SUCCESSFUL` passes, `FAILED` fails, `STOPPED` and `CANCELLED` are done
 *   without failing, as a cancelled check of GitHub is, and `INPROGRESS` or an unknown one is pending.
 * - review: somebody asked for changes → changes requested; approvals that a merge check asks for are missing → review
 *   required; somebody approved → approved; else none.
 * - mergeable: conflicts → DIRTY; a draft → DRAFT; a merge check in the way → BLOCKED; no conflicts → CLEAN; else unknown,
 *   also when Bitbucket did not tell.
 * - comments: those whose thread is not resolved; on a line, inline comments. Bitbucket does not say what a comment's author
 *   may do, so an author counts as one who can write only in a private repository, or when they are a reviewer of the pull
 *   request. The account of a token or an app does not, and what Nexgile wrote itself (its drift check) is left out.
 */
import type { PrCheck, PrComment, PrInlineComment, PrReview, PrView } from '@nexgile/shared/threads/pr-watch'
import type { ThreadMergeMethod } from '@nexgile/shared/threads/types'
import { watchedPrOf, type WatchedRequest } from '../host-pull-requests.ts'
import type { BitbucketBuild, BitbucketComment, BitbucketMergeChecks, BitbucketPerson, BitbucketPr, BitbucketRepoRef } from './client.ts'

export interface BitbucketPrFacts {
  pr: BitbucketPr
  builds: readonly BitbucketBuild[]
  /** Null for one that is closed, and when Bitbucket did not tell. */
  checks: BitbucketMergeChecks | null
  comments: readonly BitbucketComment[]
  /** The repository is private; unknown counts as public. */
  private: boolean
}

/** How each way of GitHub's Merge button is called, the closest first. */
const STRATEGIES: Readonly<Record<BitbucketRepoRef['product'], Record<ThreadMergeMethod, readonly string[]>>> = {
  cloud: { merge: ['merge_commit'], squash: ['squash', 'squash_fast_forward'], rebase: ['rebase_fast_forward', 'fast_forward', 'rebase_merge'] },
  data_center: { merge: ['no-ff'], squash: ['squash', 'squash-ff-only'], rebase: ['rebase-ff-only', 'ff-only', 'ff', 'rebase-no-ff'] },
}

/** The strategy for a way of merging; one that the target branch does not allow is refused by Bitbucket. */
export function strategyOf(product: BitbucketRepoRef['product'], method: ThreadMergeMethod, pr: Pick<BitbucketPr, 'strategies'>): string {
  const names = STRATEGIES[product][method]
  return names.find(s => pr.strategies.includes(s)) ?? names[0]!
}

/** The way that Bitbucket offers first, else the first that the target branch allows. */
export function methodOf(product: BitbucketRepoRef['product'], pr: Pick<BitbucketPr, 'strategies' | 'defaultStrategy'>): ThreadMergeMethod {
  const ways = Object.entries(STRATEGIES[product]) as Array<[ThreadMergeMethod, readonly string[]]>
  const allowed = (s: string) => pr.strategies.length === 0 || pr.strategies.includes(s)
  const { defaultStrategy: first } = pr
  return (first && allowed(first) ? ways.find(([, names]) => names.includes(first)) : undefined)?.[0] ?? ways.find(([, names]) => names.some(allowed))?.[0] ?? 'merge'
}

const STATUS_STATE: Readonly<Record<string, string | undefined>> = { SUCCESSFUL: 'SUCCESS', FAILED: 'FAILURE' }
const STOPPED = new Set(['STOPPED', 'CANCELLED'])

export const checksOf = (builds: readonly BitbucketBuild[]): PrCheck[] =>
  builds.map((b): PrCheck => (STOPPED.has(b.state)
    ? { __typename: 'CheckRun', name: b.name, status: 'COMPLETED', conclusion: 'CANCELLED', detailsUrl: b.url }
    : { __typename: 'StatusContext', context: b.name, state: STATUS_STATE[b.state] ?? 'PENDING', targetUrl: b.url }))

export function reviewDecisionOf(f: Pick<BitbucketPrFacts, 'pr' | 'checks'>): string | null {
  if (f.pr.verdicts.some(v => !v.approved)) return 'CHANGES_REQUESTED'
  if (f.checks?.approvalsMissing) return 'REVIEW_REQUIRED'
  return f.pr.verdicts.length > 0 ? 'APPROVED' : null
}

export function mergeStateOf(f: Pick<BitbucketPrFacts, 'pr' | 'checks'>): { mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN'; mergeStateStatus: string } {
  if (f.checks?.conflicts) return { mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }
  if (f.pr.draft) return { mergeable: 'UNKNOWN', mergeStateStatus: 'DRAFT' }
  if (f.checks?.blocked) return { mergeable: 'UNKNOWN', mergeStateStatus: 'BLOCKED' }
  return f.checks?.conflicts === false ? { mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' } : { mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }
}

/** What Nexgile's own comments begin with (`drift/connected-host.ts`). */
const OWN_MARK = '[//]: # (nexgile-'
const live = (comments: readonly BitbucketComment[]) => comments.filter(c => !c.resolved && c.body.trim() !== '' && !c.body.includes(OWN_MARK))

const associationOf = (person: BitbucketPerson, f: BitbucketPrFacts): string => (!person.program && (f.private || f.pr.reviewers.includes(person.id)) ? 'MEMBER' : 'NONE')

export function prViewOf(f: BitbucketPrFacts): PrView {
  const { pr } = f
  const comments: PrComment[] = live(f.comments).filter(c => c.path === null).map(c => ({
    id: `comment:${c.id}`,
    author: { login: c.author.login, ...(c.author.program ? { is_bot: true } : {}) },
    authorAssociation: associationOf(c.author, f),
    body: c.body,
    url: c.url ?? pr.url,
  }))
  const reviews: PrReview[] = pr.verdicts.map(v => ({
    id: `verdict:${v.person.id}:${v.approved ? 'approved' : 'changes_requested'}`,
    author: { login: v.person.login, ...(v.person.program ? { is_bot: true } : {}) },
    authorAssociation: associationOf(v.person, f),
    body: '',
    state: v.approved ? 'APPROVED' : 'CHANGES_REQUESTED',
  }))
  return {
    number: pr.number,
    title: pr.title,
    url: pr.url,
    state: pr.state === 'merged' ? 'MERGED' : pr.state === 'closed' ? 'CLOSED' : 'OPEN',
    isDraft: pr.draft,
    ...mergeStateOf(f),
    reviewDecision: reviewDecisionOf(f),
    statusCheckRollup: checksOf(f.builds),
    comments,
    reviews,
    ...(pr.headSha ? { headRefOid: pr.headSha } : {}),
    ...(pr.baseSha ? { baseRefOid: pr.baseSha } : {}),
    baseRefName: pr.targetBranch,
    autoMergeRequest: null,
  }
}

export function inlineCommentsOf(f: BitbucketPrFacts): PrInlineComment[] {
  return live(f.comments).flatMap(c => (c.path === null ? [] : [{
    id: c.id,
    user: { login: c.author.login, type: c.author.program ? 'Bot' : 'User' },
    author_association: associationOf(c.author, f),
    body: c.body,
    path: c.path,
    line: c.line,
    html_url: c.url ?? f.pr.url,
  }]))
}

/** The threads on lines that are open now, each with its first and later comments. */
const openThreads = (comments: readonly BitbucketComment[]) => new Set(live(comments).filter(c => c.path !== null).map(c => c.threadId)).size

export const watchedOf = (f: BitbucketPrFacts): WatchedRequest => watchedPrOf(prViewOf(f), { headRef: f.pr.sourceBranch, unresolvedThreads: openThreads(f.comments) })
