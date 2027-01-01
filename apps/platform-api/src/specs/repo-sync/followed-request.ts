/**
 * What the work items that follow a pull request show of it (SPC-12), read from GitLab, Azure DevOps or Bitbucket. Each host's client
 * reads its own answers into this one shape (`followedRequest`, `followedRequests`); the words for checks and reviews are those of
 * the cloud runner's PR cards (`@nexgile/shared/threads/host-checks`). GitHub's come from its GraphQL query (`specs/github/queries.ts`).
 */
import type { HostReviewDecision } from '@nexgile/shared/threads/host-checks'
import { summarizePr, type PrCheck } from '@nexgile/shared/threads/pr-watch'

/** A pull request, or a merge request, with its checks and its review as they are now. */
export interface FollowedRequest {
  number: number
  title: string
  body: string
  url: string
  state: 'open' | 'draft' | 'merged' | 'closed'
  checks: 'none' | 'pending' | 'passing' | 'failing'
  review: 'none' | 'review_required' | 'changes_requested' | 'approved'
  headRef: string
  /** The person who opened it, by the name the host shows. */
  author: string | null
  /** ISO. Null where the host does not say when it last changed (Azure DevOps, of one that is open). */
  updatedAt: string | null
  mergedAt: string | null
}

/** One of a list: enough to see which work items it names. */
export type ListedRequest = Pick<FollowedRequest, 'number' | 'title' | 'body' | 'headRef'>

/** Which pull requests a list has: the open ones, or those merged, or closed without that, since a day. */
export type RequestsWanted = { state: 'open' } | { state: 'merged' | 'closed'; since: Date }

export interface FollowedHost {
  /**
   * Null when the repository has none of that number. `wanted` is asked once its text is read: for one that names nothing of ours the
   * answer is null too, without the calls for its checks and its review.
   */
  followedRequest(number: number, wanted?: (pr: ListedRequest) => boolean): Promise<FollowedRequest | null>
  /** At most `max`, those that changed last first where the host sorts so, each with its whole description. */
  followedRequests(wanted: RequestsWanted, max: number): Promise<ListedRequest[]>
}

/** Pull requests of one page of a list. */
export const REQUESTS_PAGE = 100

/** GitHub's words for the checks and the review, as `summarizePr` reads them for every host. */
export function followedOf(v: {
  number: number
  title: string
  body: string
  url: string
  state: 'open' | 'closed' | 'merged'
  draft: boolean
  headRef: string
  author: string | null
  updatedAt: Date | null
  mergedAt: Date | null
  checks: PrCheck[]
  review: HostReviewDecision | null
}): FollowedRequest {
  const { state, checks, review } = summarizePr(
    { state: v.state, isDraft: v.draft, reviewDecision: v.review, statusCheckRollup: v.checks },
    { number: v.number, url: v.url, repo: '', state: 'open', checks: 'none', review: 'none', at: '' },
    '',
  )
  return {
    number: v.number,
    title: v.title,
    body: v.body,
    url: v.url,
    state,
    checks,
    review,
    headRef: v.headRef,
    author: v.author,
    updatedAt: v.updatedAt?.toISOString() ?? null,
    mergedAt: v.mergedAt?.toISOString() ?? null,
  }
}

/** The day of an answer: an ISO text or milliseconds; null for anything else. */
export function whenOf(v: unknown): Date | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null
  const at = new Date(v)
  return Number.isNaN(at.getTime()) || at.getTime() <= 0 ? null : at
}
