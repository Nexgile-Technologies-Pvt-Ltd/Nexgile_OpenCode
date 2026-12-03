/**
 * SPC-12 step 3: which pull requests a GitHub delivery concerns (the subscriber of `pr-sync.ts`). The database side
 * (one read per window, duplicates, the kill switch, the jobs) is `pr-sync.integration.ts`.
 */
import { describe, expect, it } from 'bun:test'
import { PR_SYNC_EVENTS, PULL_REQUEST_ACTIONS, pullRequestNumbersOf, statusBranchesOf } from '../pr-sync.ts'

const pr = (n: number, baseRepoId?: number) => ({ number: n, ...(baseRepoId !== undefined ? { base: { repo: { id: baseRepoId } } } : {}) })

describe('pullRequestNumbersOf', () => {
  it('reads the pull request of the actions that can change a link', () => {
    for (const action of PULL_REQUEST_ACTIONS) expect(pullRequestNumbersOf({ event: 'pull_request', action, payload: { number: 7, pull_request: { number: 7 } } })).toEqual([7])
  })

  it('ignores the pull request actions that change nothing a link shows', () => {
    for (const action of ['labeled', 'assigned', 'review_requested', 'locked', null]) {
      expect(pullRequestNumbersOf({ event: 'pull_request', action, payload: { number: 7, pull_request: { number: 7 } } })).toEqual([])
    }
  })

  it('reads the pull request of a review', () => {
    expect(pullRequestNumbersOf({ event: 'pull_request_review', action: 'submitted', payload: { pull_request: { number: 9 } } })).toEqual([9])
    expect(pullRequestNumbersOf({ event: 'pull_request_review', action: 'submitted', payload: {} })).toEqual([])
  })

  it("reads the pull requests a check suite or check run names, of the delivery's repository only, once each", () => {
    const repository = { id: 501 }
    expect(pullRequestNumbersOf({ event: 'check_suite', action: 'completed', payload: { repository, check_suite: { pull_requests: [pr(3, 501), pr(4, 777), pr(3, 501), pr(5)] } } })).toEqual([3, 5])
    expect(pullRequestNumbersOf({ event: 'check_run', action: 'completed', payload: { repository, check_run: { pull_requests: [pr(8, 501)] } } })).toEqual([8])
    expect(pullRequestNumbersOf({ event: 'check_suite', action: 'completed', payload: { repository, check_suite: { pull_requests: [] } } })).toEqual([])
  })

  it('refuses numbers that are not positive whole numbers', () => {
    expect(pullRequestNumbersOf({ event: 'pull_request', action: 'opened', payload: { number: '7', pull_request: { number: -1 } } })).toEqual([])
    expect(pullRequestNumbersOf({ event: 'check_run', action: 'completed', payload: { check_run: { pull_requests: [{ number: 1.5 }, { number: 0 }, { number: 2 }] } } })).toEqual([2])
  })

  it('names no pull request for status (it names branches) or any other event', () => {
    expect(pullRequestNumbersOf({ event: 'status', action: null, payload: { branches: [{ name: 'main' }] } })).toEqual([])
    expect(pullRequestNumbersOf({ event: 'push', action: null, payload: { number: 1 } })).toEqual([])
    expect(pullRequestNumbersOf({ event: 'pull_request', action: 'opened', payload: null })).toEqual([])
  })
})

describe('statusBranchesOf', () => {
  it("reads the branches' names", () => {
    expect(statusBranchesOf({ branches: [{ name: 'nex-12-lockout' }, { name: 'main' }] })).toEqual(['nex-12-lockout', 'main'])
  })

  it('skips what is not a branch name and keeps at most 100', () => {
    expect(statusBranchesOf({ branches: [{ name: '' }, { name: 3 }, null, { name: 'x'.repeat(256) }, { name: 'ok' }] })).toEqual(['ok'])
    expect(statusBranchesOf({ branches: Array.from({ length: 150 }, (_, i) => ({ name: `b${i}` })) })).toHaveLength(100)
    expect(statusBranchesOf(null)).toEqual([])
    expect(statusBranchesOf({ branches: 'main' })).toEqual([])
  })
})

describe('the subscription', () => {
  it('reads the pull request, review, check and status events and the installation changes', () => {
    expect([...PR_SYNC_EVENTS].sort()).toEqual(['check_run', 'check_suite', 'installation', 'installation_repositories', 'pull_request', 'pull_request_review', 'status'])
  })
})
