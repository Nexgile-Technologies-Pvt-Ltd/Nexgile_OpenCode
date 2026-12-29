/**
 * PLT-05 step 7 and the removal hook: the Git event bus (filters, order, a throwing subscriber fails the delivery with
 * its name and stops the rest, unsubscribe, unique names) and `registerRepositoriesRemovedHook`. The webhook job's
 * use of both against PostgreSQL is in github-webhooks.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import type { Db } from '@nexgile/db'
import { createCapturingLogger } from '../../observability/logger.ts'
import { GitEventHandlerError, InMemoryGitEventBus, type GitEvent } from './event-bus.ts'
import { registerRepositoriesRemovedHook, runRepositoriesRemovedHooks, type RepositoriesRemoved } from './hooks.ts'

const event = (e: Partial<GitEvent> = {}): GitEvent => ({
  provider: 'github',
  orgId: '0192f000-0000-7000-8000-000000000001',
  repositoryId: '0192f000-0000-7000-8000-000000000101',
  event: 'push',
  action: null,
  deliveryId: 'd-1',
  payload: { ref: 'refs/heads/main' },
  ...e,
})

describe('InMemoryGitEventBus', () => {
  test('a subscriber gets the events of its filter, in registration order', async () => {
    const bus = new InMemoryGitEventBus()
    const seen: string[] = []
    bus.subscribe('spc-12', { events: ['pull_request'] }, async (e) => void seen.push(`spc-12:${e.event}:${e.action}`))
    bus.subscribe('sag-06', { provider: 'github', events: ['check_run', 'pull_request'] }, async (e) => void seen.push(`sag-06:${e.event}`))
    bus.subscribe('all', {}, async (e) => void seen.push(`all:${e.event}`))
    bus.subscribe('gitlab-only', { provider: 'gitlab' }, async (e) => void seen.push(`gitlab:${e.event}`))
    await bus.publish(event({ event: 'pull_request', action: 'opened' }))
    await bus.publish(event({ event: 'push' }))
    await bus.publish(event({ event: 'check_run', action: 'rerequested' }))
    await bus.publish(event({ provider: 'gitlab', event: 'push' }))
    expect(seen).toEqual(['spc-12:pull_request:opened', 'sag-06:pull_request', 'all:pull_request', 'all:push', 'sag-06:check_run', 'all:check_run', 'all:push', 'gitlab:push'])
    expect(bus.names()).toEqual(['spc-12', 'sag-06', 'all', 'gitlab-only'])
  })

  test('a subscriber that throws fails the publish with its name; the ones after it do not run; a retry runs all again', async () => {
    const bus = new InMemoryGitEventBus()
    const seen: string[] = []
    let fail = true
    bus.subscribe('first', {}, async (e) => void seen.push(`first:${e.deliveryId}`))
    bus.subscribe('flaky', {}, async () => {
      if (fail) throw new Error('database is down')
    })
    bus.subscribe('last', {}, async (e) => void seen.push(`last:${e.deliveryId}`))
    const err = await bus.publish(event()).catch((e) => e)
    expect(err).toBeInstanceOf(GitEventHandlerError)
    expect(err.subscriber).toBe('flaky')
    expect(err.message).toBe('Git event subscriber "flaky" failed: database is down')
    // the payload is not in the message (it ends up in the job's last_error)
    expect(err.message).not.toContain('refs/heads/main')
    expect(seen).toEqual(['first:d-1'])
    fail = false
    await bus.publish(event())
    // the retry: "first" sees the same delivery id twice, so subscribers are idempotent by deliveryId
    expect(seen).toEqual(['first:d-1', 'first:d-1', 'last:d-1'])
  })

  test('unsubscribe removes only that subscription; a name is unique; the filter is copied', async () => {
    const bus = new InMemoryGitEventBus()
    const events = ['push']
    const seen: string[] = []
    const off = bus.subscribe('a', { events }, async () => void seen.push('a'))
    bus.subscribe('b', {}, async () => void seen.push('b'))
    expect(() => bus.subscribe('a', {}, async () => {})).toThrow('already registered')
    expect(() => bus.subscribe('', {}, async () => {})).toThrow()
    events.push('pull_request')
    await bus.publish(event({ event: 'pull_request' }))
    expect(seen).toEqual(['b'])
    off()
    off()
    await bus.publish(event())
    expect(seen).toEqual(['b', 'b'])
    expect(bus.names()).toEqual(['b'])
  })

  test('a subscriber that unsubscribes while a publish runs does not change that publish', async () => {
    const bus = new InMemoryGitEventBus()
    const seen: string[] = []
    let offB = () => {}
    bus.subscribe('a', {}, async () => {
      seen.push('a')
      offB()
    })
    offB = bus.subscribe('b', {}, async () => void seen.push('b'))
    await bus.publish(event())
    await bus.publish(event())
    expect(seen).toEqual(['a', 'b', 'a'])
  })
})

describe('registerRepositoriesRemovedHook', () => {
  const ctx = { db: {} as Db, log: createCapturingLogger().logger }
  const removed = (r: Partial<RepositoriesRemoved> = {}): RepositoriesRemoved => ({
    orgId: '0192f000-0000-7000-8000-000000000001',
    installationId: '0192f000-0000-7000-8000-0000000000a1',
    repositoryIds: ['0192f000-0000-7000-8000-000000000101'],
    removedAt: new Date('2026-12-29T00:00:00Z'),
    byUserId: null,
    reason: 'detached',
    ...r,
  })

  test('hooks run in order with the event; none run for an empty list; a name is unique; the remover removes it', async () => {
    const seen: string[] = []
    const offA = registerRepositoriesRemovedHook('unit.a', async (e) => void seen.push(`a:${e.reason}:${e.repositoryIds.length}`))
    const offB = registerRepositoriesRemovedHook('unit.b', async (e) => void seen.push(`b:${e.reason}`))
    try {
      expect(() => registerRepositoriesRemovedHook('unit.a', async () => {})).toThrow('already registered')
      await runRepositoriesRemovedHooks(removed({ reason: 'uninstalled' }), ctx)
      await runRepositoriesRemovedHooks(removed({ repositoryIds: [] }), ctx)
      expect(seen).toEqual(['a:uninstalled:1', 'b:uninstalled'])
    } finally {
      offA()
      offB()
    }
    await runRepositoriesRemovedHooks(removed(), ctx)
    expect(seen.length).toBe(2)
  })

  test('a hook that throws fails the run with its name', async () => {
    const off = registerRepositoriesRemovedHook('unit.broken', async () => {
      throw new Error('workspaces table locked')
    })
    try {
      const err = await runRepositoriesRemovedHooks(removed(), ctx).catch((e) => e)
      expect(err.message).toBe('repositories-removed hook "unit.broken" failed: workspaces table locked')
    } finally {
      off()
    }
  })

  test("a remover of an old registration does not remove a newer hook of the same name", async () => {
    const seen: string[] = []
    const off1 = registerRepositoriesRemovedHook('unit.same', async () => void seen.push('1'))
    off1()
    const off2 = registerRepositoriesRemovedHook('unit.same', async () => void seen.push('2'))
    off1()
    try {
      await runRepositoriesRemovedHooks(removed(), ctx)
      expect(seen).toEqual(['2'])
    } finally {
      off2()
    }
  })
})
