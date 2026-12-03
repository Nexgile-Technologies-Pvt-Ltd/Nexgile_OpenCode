/**
 * SAG-07 M2: which pushes refresh the code index (the parts that need no database; the integration test covers the
 * rest through the webhook route).
 */
import { describe, expect, test } from 'bun:test'
import type { Db } from '@nexgile/db'
import { InMemoryGitEventBus, type GitEvent } from '../../modules/git/event-bus.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { CODE_INDEX_PUSH_SUBSCRIBER, payloadDefaultBranch, pushedDefaultCommit, refreshDedupeKey, refreshesForPush, registerCodeIndexPushes } from '../push-events.ts'

const SHA1 = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
const SHA256 = 'ab'.repeat(32)

/** A database no test here may reach. */
const noDb = {
  withOrg: () => {
    throw new Error('the database was used')
  },
} as unknown as Db

const event = (over: Partial<GitEvent> & { payload?: unknown } = {}): GitEvent =>
  ({
    provider: 'github',
    orgId: '0190f5b2-6f1e-7c1d-9a5e-1f2b3c4d5e6f',
    repositoryId: '0190f5b2-6f1e-7c1d-9a5e-1f2b3c4d5e70',
    event: 'push',
    action: null,
    deliveryId: 'delivery-1',
    payload: { ref: 'refs/heads/main', after: SHA1, repository: { default_branch: 'main' } },
    ...over,
  }) as GitEvent

describe('pushedDefaultCommit', () => {
  test('a push to the default branch gives its commit, lower-cased', () => {
    expect(pushedDefaultCommit({ ref: 'refs/heads/main', after: SHA1 }, 'main')).toBe(SHA1)
    expect(pushedDefaultCommit({ ref: 'refs/heads/main', after: SHA1.toUpperCase() }, 'main')).toBe(SHA1)
    expect(pushedDefaultCommit({ ref: 'refs/heads/trunk', after: SHA256 }, 'trunk')).toBe(SHA256)
  })

  test('another branch, a tag, a deletion or a bad payload gives nothing', () => {
    expect(pushedDefaultCommit({ ref: 'refs/heads/feature', after: SHA1 }, 'main')).toBeNull()
    expect(pushedDefaultCommit({ ref: 'refs/heads/main-2', after: SHA1 }, 'main')).toBeNull()
    expect(pushedDefaultCommit({ ref: 'refs/tags/main', after: SHA1 }, 'main')).toBeNull()
    expect(pushedDefaultCommit({ ref: 'main', after: SHA1 }, 'main')).toBeNull()
    expect(pushedDefaultCommit({ ref: 'refs/heads/main', after: '0'.repeat(40) }, 'main')).toBeNull()
    expect(pushedDefaultCommit({ ref: 'refs/heads/main', after: SHA1, deleted: true }, 'main')).toBeNull()
    expect(pushedDefaultCommit({ ref: 'refs/heads/main', after: 'abc123' }, 'main')).toBeNull()
    expect(pushedDefaultCommit({ ref: 'refs/heads/main', after: `${SHA1}\n` }, 'main')).toBeNull()
    expect(pushedDefaultCommit({ ref: 'refs/heads/main' }, 'main')).toBeNull()
    expect(pushedDefaultCommit({ ref: 'refs/heads/main', after: SHA1 }, null)).toBeNull()
    expect(pushedDefaultCommit(null, 'main')).toBeNull()
    expect(pushedDefaultCommit('push', 'main')).toBeNull()
  })

  test("the payload's default branch is GitHub's at the time of the push", () => {
    expect(payloadDefaultBranch({ repository: { default_branch: 'develop' } })).toBe('develop')
    expect(payloadDefaultBranch({ repository: { default_branch: '' } })).toBeNull()
    expect(payloadDefaultBranch({ repository: { default_branch: 'x'.repeat(256) } })).toBeNull()
    expect(payloadDefaultBranch({ repository: {} })).toBeNull()
    expect(payloadDefaultBranch(null)).toBeNull()
  })

  test('the dedupe key is per workspace, repository and commit', () => {
    expect(refreshDedupeKey('w', 'r', SHA1)).toBe(`code-index:w:r:${SHA1}`)
    expect(refreshDedupeKey('w', 'r', SHA1)).not.toBe(refreshDedupeKey('w2', 'r', SHA1))
  })
})

describe('refreshesForPush without the database', () => {
  test('GitLab, other events, installation events and tags are left alone before the switch is read', async () => {
    const log = createCapturingLogger()
    let reads = 0
    const o = { bus: new InMemoryGitEventBus(), db: noDb, logger: log.logger, enabled: () => (reads++, true) }
    expect(await refreshesForPush(o, event({ provider: 'gitlab' }))).toEqual([])
    expect(await refreshesForPush(o, event({ event: 'pull_request' }))).toEqual([])
    expect(await refreshesForPush(o, event({ repositoryId: null }))).toEqual([])
    expect(await refreshesForPush(o, event({ payload: { ref: 'refs/tags/v1', after: SHA1 } }))).toEqual([])
    expect(await refreshesForPush(o, event({ payload: null }))).toEqual([])
    expect(reads).toBe(0)
    expect(log.lines).toEqual([])
  })

  test('with specs.code_index off a branch push is logged as skipped and nothing is read or enqueued', async () => {
    const log = createCapturingLogger()
    const o = { bus: new InMemoryGitEventBus(), db: noDb, logger: log.logger, enabled: () => false }
    expect(await refreshesForPush(o, event())).toEqual([])
    const entries = log.entries()
    expect(entries.map((e) => e.event)).toEqual(['code_index.refresh_skipped'])
    expect(entries[0]).toMatchObject({ reason: 'disabled', repository_id: event().repositoryId })
    expect(log.lines.join('\n')).not.toContain('refs/heads')
  })
})

describe('registerCodeIndexPushes', () => {
  test('subscribes once per bus: registering again replaces the earlier subscription, and removing is idempotent', () => {
    const bus = new InMemoryGitEventBus()
    const o = { bus, db: noDb, logger: createCapturingLogger().logger, enabled: () => false }
    const first = registerCodeIndexPushes(o)
    expect(bus.names()).toEqual([CODE_INDEX_PUSH_SUBSCRIBER])
    const second = registerCodeIndexPushes(o)
    expect(bus.names()).toEqual([CODE_INDEX_PUSH_SUBSCRIBER])
    first()
    expect(bus.names()).toEqual([CODE_INDEX_PUSH_SUBSCRIBER])
    second()
    second()
    expect(bus.names()).toEqual([])
  })
})
