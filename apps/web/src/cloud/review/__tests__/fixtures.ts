/** PRQ-1: what the platform says of a pull request, for the unit tests. */
import { PlatformApiError, type PullRequestReview, type PullRequestReviewAnswer, type ReviewFinding, type ReviewFix } from '@nexgile/platform-client'
import type { ReviewClient } from '../review-store'

export const ORG = '00000000-0000-4000-8000-0000000000a1'
export const REPOSITORY = '00000000-0000-4000-8000-0000000000b1'
export const PR_URL = 'https://github.com/acme/shop/pull/214'
const AT = '2026-12-31T00:00:00.000Z'
const SHA = '9f3ab21'.padEnd(40, '0')

let next = 0
export const newId = (): string => `00000000-0000-4000-8000-${(++next).toString(16).padStart(12, '0')}`

export const findingOf = (over: Partial<ReviewFinding> = {}): ReviewFinding => ({
  id: newId(), path: 'src/cart/total.ts', side: 'new', line: 43, startLine: null, code: '  return round(sum - voucher.amount)', severity: 'must', category: 'correctness', certainty: 'sure',
  title: 'A basket without a voucher crashes.', reason: '`voucher` may be missing, line 43 reads `.amount` of it.', failure: 'checkout.ts:88 calls it that way.',
  suggestion: '  return round(sum - (voucher?.amount ?? 0))', status: 'open', statusAt: AT, solvedSha: null, url: `${PR_URL}#discussion_r7`, fix: null, ...over,
})
export const fixOf = (over: Partial<ReviewFix> = {}): ReviewFix => ({ threadId: newId(), state: 'working', link: 'https://app.nexgile.test/o/acme/w/1', pullRequest: null, ...over })
export const reviewOf = (over: Partial<PullRequestReview> = {}): PullRequestReview => ({
  id: newId(), prNumber: 214, headSha: SHA, status: 'completed', step: 'write', reason: null, summary: 'Rounds once instead of per line, which repairs the cent that was missing.',
  counts: { must: 1, should: 0, note: 0, solved: 0, dropped: 0, files: 3, filesRead: 3, lines: 20 }, notRead: [], model: 'fake', costUsd: 0.34, maxCostUsd: 2, hostError: null, createdAt: AT, finishedAt: AT, ...over,
})
export const answerOf = (over: Partial<PullRequestReviewAnswer> = {}): PullRequestReviewAnswer => ({ repositoryId: REPOSITORY, isOn: true, review: reviewOf(), findings: [findingOf()], ...over })

export const refusal = (status: number, code: string, details?: Record<string, unknown>): PlatformApiError => new PlatformApiError({ status, code: code as never, message: code, ...(details ? { details } : {}) } as never)

/** Answers each route from the test's queue; the last answer repeats. */
export function reviewClient(answers: Record<string, unknown[]>): { client: ReviewClient; calls: Array<{ route: string; input: unknown }>; count(route: string): number } {
  const calls: Array<{ route: string; input: unknown }> = []
  const count = (route: string) => calls.filter((c) => c.route === route).length
  const call = async (route: string, input: unknown) => {
    calls.push({ route, input })
    const queue = answers[route]
    if (!queue) throw new Error(`no answer for ${route}`)
    const answer = queue[Math.min(count(route), queue.length) - 1]
    const value = typeof answer === 'function' ? await (answer as () => unknown)() : answer
    if (value instanceof Error) throw value
    return value
  }
  return { client: { call } as unknown as ReviewClient, calls, count }
}
