/**
 * SAG-07 M2: which pushes refresh the code index (the parts that need no database; the integration test covers the
 * rest through the webhook route).
 */
import { describe, expect, test } from 'bun:test'
import type { Db } from '@nexgile/db'
import { InMemoryGitEventBus, type GitEvent } from '../../modules/git/event-bus.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { CODE_INDEX_PUSH_SUBSCRIBER, refreshDedupeKey, refreshesForPush, registerCodeIndexPushes } from '../push-events.ts'

const SHA1 = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'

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

describe('refreshesForPush without the database', () => {
  test('a message that is no push of its host, other events, installation events and tags are left alone before the switch is read', async () => {
    const log = createCapturingLogger()
    let reads = 0
    const o = { bus: new InMemoryGitEventBus(), db: noDb, logger: log.logger, enabled: () => (reads++, true) }
    expect(await refreshesForPush(o, event({ provider: 'gitlab' }))).toEqual([])
    expect(await refreshesForPush(o, event({ event: 'pull_request' }))).toEqual([])
    expect(await refreshesForPush(o, event({ repositoryId: null }))).toEqual([])
    expect(await refreshesForPush(o, event({ payload: { ref: 'refs/tags/v1', after: SHA1 } }))).toEqual([])
    expect(await refreshesForPush(o, event({ payload: null }))).toEqual([])
    const project = { id: 7, default_branch: 'main' }
    expect(await refreshesForPush(o, event({ provider: 'gitlab', event: 'Tag Push Hook', payload: { object_kind: 'tag_push', ref: 'refs/tags/v1', after: SHA1, project } }))).toEqual([])
    expect(await refreshesForPush(o, event({ provider: 'gitlab', event: 'Merge Request Hook', payload: { object_kind: 'merge_request', project } }))).toEqual([])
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

  test('RPO-2.2: a push to GitLab is one, from its webhook and found by the look', async () => {
    const log = createCapturingLogger()
    const o = { bus: new InMemoryGitEventBus(), db: noDb, logger: log.logger, enabled: () => false }
    const hook = { object_kind: 'push', ref: 'refs/heads/main', before: 'b'.repeat(40), after: SHA1, project: { id: 7, default_branch: 'main' } }
    await refreshesForPush(o, event({ provider: 'gitlab', event: 'Push Hook', payload: hook }))
    const push = { branch: 'main', tag: null, change: 'updated' as const, forced: null, before: 'b'.repeat(40), after: SHA1, files: [], complete: false, defaultBranch: 'main' }
    await refreshesForPush(o, event({ provider: 'gitlab', event: 'Push Hook', payload: null, push }))
    expect(log.entries().map((e) => e.event)).toEqual(['code_index.refresh_skipped', 'code_index.refresh_skipped'])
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
