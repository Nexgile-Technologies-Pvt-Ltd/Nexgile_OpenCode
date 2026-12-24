/**
 * BRN-3.1: which pushes re-check code links, and the recheck job's payload (the parts that need no database;
 * link-check.integration.ts covers the rest through the webhook route).
 */
import { describe, expect, test } from 'bun:test'
import type { Db } from '@nexgile/db'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { InMemoryGitEventBus, type GitEvent } from '../../../modules/git/event-bus.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { keepsOwners } from '../../code-owners/pushes.ts'
import {
  LINK_PUSH_SUBSCRIBER,
  LINK_RECHECK_JOB,
  LINK_RECHECK_MAX_ATTEMPTS,
  linkRechecksForPush,
  pushCheckDedupeKey,
  recheckDedupeKey,
  recheckPayloadOf,
  registerLinkRecheckJobs,
  registerLinkRecheckPushes,
} from '../push-rechecks.ts'

const SHA1 = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
const PROJECT = '0190f5b2-6f1e-7c1d-9a5e-1f2b3c4d5e71'
const CONNECTION = '0190f5b2-6f1e-7c1d-9a5e-1f2b3c4d5e72'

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

describe('linkRechecksForPush', () => {
  test('another provider, another event or an installation event never reads the switch or the database', async () => {
    const log = createCapturingLogger({ env: 'test', version: 'test' })
    let asked = 0
    const o = { bus: new InMemoryGitEventBus(), db: noDb, logger: log.logger, enabled: () => (asked++, true) }
    expect(await linkRechecksForPush(o, event({ provider: 'gitlab', event: 'Push Hook' }))).toEqual([])
    expect(await linkRechecksForPush(o, event({ event: 'pull_request' }))).toEqual([])
    expect(await linkRechecksForPush(o, event({ repositoryId: null }))).toEqual([])
    expect(await linkRechecksForPush(o, event({ payload: { after: SHA1 } }))).toEqual([])
    expect(await linkRechecksForPush(o, event({ payload: null }))).toEqual([])
    expect(asked).toBe(0)
    expect(log.lines).toEqual([])
  })

  test('RPO-10: a tag is of use for the documents of a release only: with either switch off nothing is read or said', async () => {
    const log = createCapturingLogger({ env: 'test', version: 'test' })
    const tag = event({ payload: { ref: 'refs/tags/v1', after: SHA1 } })
    for (const [enabled, releases] of [[false, true], [true, false], [false, false]] as const) {
      expect(await linkRechecksForPush({ bus: new InMemoryGitEventBus(), db: noDb, logger: log.logger, enabled: () => enabled, releases: () => releases }, tag)).toEqual([])
    }
    expect(log.lines).toEqual([])
    // with both on the database is asked for the documents of the tag
    await expect(linkRechecksForPush({ bus: new InMemoryGitEventBus(), db: noDb, logger: log.logger, enabled: () => true, releases: () => true }, tag)).rejects.toThrow()
  })

  test('with specs.repo_sync off, a push to a branch queues nothing and says so, without reading the database', async () => {
    const log = createCapturingLogger({ env: 'test', version: 'test' })
    const e = event()
    expect(await linkRechecksForPush({ bus: new InMemoryGitEventBus(), db: noDb, logger: log.logger, enabled: () => false }, e)).toEqual([])
    expect(log.entries()).toEqual([expect.objectContaining({ event: 'specs.links.recheck_skipped', org_id: e.orgId, repository_id: e.repositoryId, reason: 'disabled' })])
  })
})

describe('the recheck job', () => {
  test('its payload: a project, its connection and a full commit; anything else is no recheck', () => {
    expect(recheckPayloadOf({ projectId: PROJECT, repositoryId: CONNECTION, commit: SHA1 })).toEqual({ projectId: PROJECT, repositoryId: CONNECTION, commit: SHA1 })
    expect(recheckPayloadOf({ projectId: PROJECT, repositoryId: CONNECTION, commit: 'ab'.repeat(32) })).not.toBeNull()
    expect(recheckPayloadOf({ projectId: PROJECT, repositoryId: CONNECTION })).toBeNull()
    expect(recheckPayloadOf({ projectId: PROJECT, repositoryId: CONNECTION, commit: 'abc123' })).toBeNull()
    expect(recheckPayloadOf({ projectId: PROJECT, repositoryId: CONNECTION, commit: SHA1.toUpperCase() })).toBeNull()
    expect(recheckPayloadOf({ projectId: 'nope', repositoryId: CONNECTION, commit: SHA1 })).toBeNull()
    expect(recheckPayloadOf({ projectId: PROJECT, repositoryId: 42, commit: SHA1 })).toBeNull()
    expect(recheckPayloadOf({})).toBeNull()
    expect(recheckPayloadOf({ projectId: PROJECT, repositoryId: CONNECTION, commit: SHA1, sameOwners: true })).toEqual({ projectId: PROJECT, repositoryId: CONNECTION, commit: SHA1, sameOwners: true })
  })

  test('a push says that the code owners stayed the same only when it lists every file', () => {
    expect(keepsOwners({ files: ['src/a.ts', 'src/CODEOWNERS'], complete: true })).toBe(true)
    expect(keepsOwners({ files: ['src/a.ts'], complete: false })).toBe(false)
    for (const place of ['CODEOWNERS', '.github/CODEOWNERS', '.gitlab/CODEOWNERS', 'docs/CODEOWNERS']) expect(keepsOwners({ files: ['src/a.ts', place], complete: true })).toBe(false)
  })

  test('one per project, connection and commit; one check per document and commit', () => {
    expect(recheckDedupeKey(PROJECT, CONNECTION, SHA1)).toBe(`specs-links-recheck:${PROJECT}:${CONNECTION}:${SHA1}`)
    expect(pushCheckDedupeKey(PROJECT, SHA1)).toBe(`specs-links:${PROJECT}:p:${SHA1}`)
    // the longest (two ids and a SHA-256 commit) fits PLT-02's 300 characters
    expect(recheckDedupeKey(PROJECT, CONNECTION, 'ab'.repeat(32)).length).toBeLessThanOrEqual(300)
  })

  test('registered once, with 5 attempts; switched off, or with a bad payload, it reads nothing', async () => {
    const registry = new JobRegistry()
    let on = false
    registerLinkRecheckJobs(registry, { enabled: () => on })
    registerLinkRecheckJobs(registry, { enabled: () => true })
    const def = registry.get(LINK_RECHECK_JOB)!
    expect(def.maxAttempts).toBe(LINK_RECHECK_MAX_ATTEMPTS)
    const log = createCapturingLogger({ env: 'test', version: 'test' })
    const ctx = { jobId: 'j', kind: LINK_RECHECK_JOB, orgId: '0190f5b2-6f1e-7c1d-9a5e-1f2b3c4d5e6f', attempt: 1, maxAttempts: 5, log: log.logger, signal: new AbortController().signal, db: noDb, now: () => new Date() } as unknown as JobContext
    await def.handler({ projectId: PROJECT, repositoryId: CONNECTION, commit: SHA1 }, ctx)
    on = true
    await def.handler({ projectId: PROJECT, repositoryId: CONNECTION, commit: 'nope' }, ctx)
    await def.handler({ projectId: PROJECT, repositoryId: CONNECTION, commit: SHA1 }, { ...ctx, orgId: null } as JobContext)
    // with the switch on and a good payload it reads the database (here: the one no test may reach)
    await expect(def.handler({ projectId: PROJECT, repositoryId: CONNECTION, commit: SHA1 }, ctx)).rejects.toThrow('the database was used')
  })
})

describe('registerLinkRecheckPushes', () => {
  test('subscribes to GitHub pushes once per bus; registering again replaces it; the returned function removes it', async () => {
    const bus = new InMemoryGitEventBus()
    const log = createCapturingLogger({ env: 'test', version: 'test' })
    const o = { bus, db: noDb, logger: log.logger, enabled: () => false }
    const first = registerLinkRecheckPushes(o)
    expect(bus.names()).toEqual([LINK_PUSH_SUBSCRIBER])
    const second = registerLinkRecheckPushes(o)
    expect(bus.names()).toEqual([LINK_PUSH_SUBSCRIBER])
    first()
    expect(bus.names()).toEqual([LINK_PUSH_SUBSCRIBER])
    // a push reaches it (switched off here: logged, nothing read); an event that is no push of its host does not
    await bus.publish(event())
    await bus.publish(event({ provider: 'gitlab', event: 'Push Hook' }))
    expect(log.entries().filter((e) => e.event === 'specs.links.recheck_skipped')).toHaveLength(1)
    second()
    expect(bus.names()).toEqual([])
  })
})
