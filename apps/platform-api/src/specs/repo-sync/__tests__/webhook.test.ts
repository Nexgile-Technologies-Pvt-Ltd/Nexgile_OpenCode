/**
 * The webhook follow-up (SPC-13 step 8), the parts that need no database: which deliveries are a closed pull request,
 * and that a pull request of a branch this service did not create is never looked up.
 */
import { describe, expect, test } from 'bun:test'
import type { Db } from '@nexgile/db'
import type { GitEvent } from '../../../modules/git/event-bus.ts'
import { closedPullRequest, followPullRequest } from '../webhook.ts'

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
})
