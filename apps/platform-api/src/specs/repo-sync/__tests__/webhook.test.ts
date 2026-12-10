/**
 * The webhook follow-up (SPC-13 step 8), the parts that need no database: which deliveries are a closed pull request,
 * and that a pull request of a branch this service did not create is never looked up.
 */
import { describe, expect, test } from 'bun:test'
import type { Db } from '@nexgile/db'
import type { GitEvent } from '../../../modules/git/event-bus.ts'
import { closedMergeRequest, closedPullRequest, followPullRequest } from '../webhook.ts'

const SHA = 'f'.repeat(40)
const event = (payload: unknown, action: string | null = 'closed', name = 'pull_request'): GitEvent => ({
  provider: 'github',
  orgId: '01a2273d-97a2-7000-9e62-000000000001',
  repositoryId: '01a2273d-97a2-7000-9e62-0000000000c1',
  event: name,
  action,
  deliveryId: 'd-1',
  payload,
})
const pr = (branch: string, merged: boolean, extra: Record<string, unknown> = {}) => ({ number: 7, pull_request: { number: 7, merged, merge_commit_sha: merged ? SHA : null, head: { ref: branch } }, ...extra })

describe('closedPullRequest', () => {
  test('a merged or closed pull request', () => {
    expect(closedPullRequest(event(pr('nexgile/specs/nex-20261203-0900', true)))).toEqual({ number: 7, branch: 'nexgile/specs/nex-20261203-0900', merged: true, mergeCommitSha: SHA })
    expect(closedPullRequest(event(pr('nexgile/specs/nex-20261203-0900', false)))).toEqual({ number: 7, branch: 'nexgile/specs/nex-20261203-0900', merged: false, mergeCommitSha: null })
  })

  test('another action, another event, or a body without a number or head branch: null', () => {
    expect(closedPullRequest(event(pr('nexgile/specs/x', true), 'opened'))).toBeNull()
    expect(closedPullRequest(event(pr('nexgile/specs/x', true), null, 'push'))).toBeNull()
    expect(closedPullRequest(event({ pull_request: { merged: true, head: { ref: 'nexgile/specs/x' } } }))).toBeNull()
    expect(closedPullRequest(event({ number: 7, pull_request: { merged: true } }))).toBeNull()
    expect(closedPullRequest(event(null))).toBeNull()
    // a merge commit that is not a sha is left out
    expect(closedPullRequest(event({ number: 7, pull_request: { merged: true, merge_commit_sha: 'main; rm -rf /', head: { ref: 'nexgile/specs/x' } } }))?.mergeCommitSha).toBeNull()
  })
})

describe('closedMergeRequest (RUN-19, a GitLab Merge Request Hook)', () => {
  const SQUASH = 'e'.repeat(40)
  const LAST = 'd'.repeat(40)
  const hook = (action: string | null, attributes: Record<string, unknown>) => ({ ...event({ object_kind: 'merge_request', object_attributes: attributes }, action, 'Merge Request Hook'), provider: 'gitlab' as const })
  const mr = (extra: Record<string, unknown> = {}) => ({ id: 90_001, iid: 12, source_branch: 'nexgile/specs/nex-20261204-0900', target_branch: 'main', ...extra })

  test('merged: the iid (not the global id), the source branch and the merge commit, else the squash commit, else the last commit', () => {
    expect(closedMergeRequest(hook('merge', mr({ merge_commit_sha: SHA, squash_commit_sha: SQUASH, last_commit: { id: LAST } })))).toEqual({ number: 12, branch: 'nexgile/specs/nex-20261204-0900', merged: true, mergeCommitSha: SHA })
    expect(closedMergeRequest(hook('merge', mr({ merge_commit_sha: null, squash_commit_sha: SQUASH, last_commit: { id: LAST } })))?.mergeCommitSha).toBe(SQUASH)
    // a fast-forward merge: the merge request's last commit is what the target branch now holds
    expect(closedMergeRequest(hook('merge', mr({ merge_commit_sha: null, last_commit: { id: LAST } })))?.mergeCommitSha).toBe(LAST)
    expect(closedMergeRequest(hook('merge', mr({ merge_commit_sha: 'main; rm -rf /' })))?.mergeCommitSha).toBeNull()
    // closedPullRequest hands a GitLab delivery to it
    expect(closedPullRequest(hook('merge', mr({ merge_commit_sha: SHA })))).toEqual({ number: 12, branch: 'nexgile/specs/nex-20261204-0900', merged: true, mergeCommitSha: SHA })
  })

  test('closed unmerged: no commit; any other action, event or shape: null', () => {
    expect(closedMergeRequest(hook('close', mr({ merge_commit_sha: SHA })))).toEqual({ number: 12, branch: 'nexgile/specs/nex-20261204-0900', merged: false, mergeCommitSha: null })
    for (const action of ['open', 'update', 'approved', 'reopen', null]) expect(closedMergeRequest(hook(action, mr()))).toBeNull()
    expect(closedMergeRequest({ ...hook('merge', mr()), event: 'Push Hook' })).toBeNull()
    for (const bad of [mr({ iid: '12' }), mr({ iid: 0 }), mr({ iid: 1.5 }), mr({ source_branch: null }), {}]) expect(closedMergeRequest(hook('merge', bad))).toBeNull()
    expect(closedMergeRequest({ ...hook('merge', {}), payload: null })).toBeNull()
    // a GitHub-shaped body sent as a GitLab delivery is not read as a pull request
    expect(closedPullRequest({ ...event(pr('nexgile/specs/x', true)), provider: 'gitlab' })).toBeNull()
  })
})

describe('followPullRequest', () => {
  /** A database that fails the test when it is used. */
  const untouched = { withOrg: () => Promise.reject(new Error('the database was used')) } as unknown as Db
  const logger = { info: () => {}, warn: () => {} }

  test('a pull request of a branch this service did not create, or a delivery without a repository, changes nothing', async () => {
    expect(await followPullRequest({ db: untouched, logger }, event(pr('feature/login', true)))).toBe(0)
    expect(await followPullRequest({ db: untouched, logger }, event(pr('nexgile/specsx', true)))).toBe(0)
    expect(await followPullRequest({ db: untouched, logger }, { ...event(pr('nexgile/specs/nex-1', true)), repositoryId: null })).toBe(0)
    expect(await followPullRequest({ db: untouched, logger }, event(pr('nexgile/specs/nex-1', true), 'synchronize'))).toBe(0)
  })

  test("a GitLab merge request of a branch this service did not create, or one only updated, changes nothing", async () => {
    const gl = (action: string, branch: string) => ({ ...event({ object_attributes: { iid: 3, source_branch: branch, merge_commit_sha: SHA } }, action, 'Merge Request Hook'), provider: 'gitlab' as const })
    expect(await followPullRequest({ db: untouched, logger }, gl('merge', 'feature/login'))).toBe(0)
    expect(await followPullRequest({ db: untouched, logger }, gl('update', 'nexgile/specs/nex-1'))).toBe(0)
  })
})
