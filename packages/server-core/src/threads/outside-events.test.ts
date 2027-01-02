/**
 * DOR-1 (#2306): when a thread from outside tells the platform how it stands.
 *
 * - Each change goes out once, at most one every two seconds for a thread, and then the latest; what it spent alone every fifteen seconds.
 * - That it finished waits a moment for the pull request that the app still asks the code host for.
 * - That it finished is said before that it was resolved by itself.
 * - After a restart each thread says once how it stands; one that the stop cut off gets a minute to go on by itself.
 * - A thread from inside the app is never told, and a host that fails takes nothing down.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject, loadWorkspaceProjects } from '@nexgile/shared/projects'
import { readThreadsIndex, updateThreadsIndex, type ThreadRecord } from '@nexgile/shared/threads'
import { OUTSIDE_EVENT_MIN_MS, OUTSIDE_PR_LOOKUP_MS, OUTSIDE_RESOLVED_TOLD_MS, OUTSIDE_RESUME_MS, OUTSIDE_SPEND_MIN_MS, OutsideThreadEvents, type OutsideThreadChanged } from './outside-events'
import type { WorkItemEventTimers } from './work-item-events'

class FakeTimers implements WorkItemEventTimers {
  t = Date.parse('2026-12-30T10:00:00.000Z')
  private queue: Array<{ at: number; fn: () => void; id: number }> = []
  private next = 1
  now(): number { return this.t }
  setTimeout(fn: () => void, ms: number): unknown {
    const id = this.next++
    this.queue.push({ at: this.t + ms, fn, id })
    return id
  }
  clearTimeout(handle: unknown): void { this.queue = this.queue.filter(q => q.id !== handle) }
  get waiting(): number { return this.queue.length }
  advance(ms: number): void {
    const end = this.t + ms
    for (;;) {
      const due = this.queue.filter(q => q.at <= end).sort((a, b) => a.at - b.at)[0]
      if (!due) break
      this.queue = this.queue.filter(q => q !== due)
      this.t = due.at
      due.fn()
    }
    this.t = end
  }
}

let root: string
let projectId: string
let slug: string
let timers: FakeTimers
let told: OutsideThreadChanged[]
let warned: string[]
let events: OutsideThreadEvents
let failing: boolean

const made = () => new OutsideThreadEvents({
  project: (_ws, id) => (id === projectId ? { root, slug } : null),
  emit: changed => {
    if (failing) throw new Error('the outbox is full')
    told.push(changed)
  },
  log: { warn: line => { warned.push(line) } },
  timers,
})

const iso = (ago = 0) => new Date(timers.t - ago).toISOString()
const outside = { id: 'o1', door: 'api', person: { id: 'eddie', name: 'Eddie Editor' }, text: 'Repair the build.' }
function thread(over: Partial<ThreadRecord> = {}): ThreadRecord {
  return { id: 't1', title: 'Repair the build', task: 'Repair the build.', folder: '/data/shop', isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [], createdAt: iso(), startedBy: 'person', budget: { usd: 5, base: 5, spentUsd: 0 }, outside, ...over } as ThreadRecord
}
async function put(...threads: ThreadRecord[]): Promise<void> {
  await updateThreadsIndex(root, slug, index => { index.threads = threads })
}
/** The thread changes, and the service says so. */
async function change(over: Partial<ThreadRecord>, id = 't1'): Promise<void> {
  await updateThreadsIndex(root, slug, index => { Object.assign(index.threads.find(th => th.id === id)!, over) })
  events.changed('ws', projectId)
}
const states = () => told.map(t => t.change.state)
const report = (over: Record<string, unknown> = {}) => ({ at: iso(), report: { outcome: 'finished', summary: 'The build is green.', asked: 'Repair it', did: 'Repaired it', assumed: [], couldNotReach: [], doneWhen: [], ...over } }) as never

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'dor1-events-'))
  createProject(root, { name: 'acme/shop' })
  const [project] = loadWorkspaceProjects(root)
  projectId = project!.config.id
  slug = project!.config.slug
  timers = new FakeTimers()
  told = []
  warned = []
  failing = false
  events = made()
  await put(thread({ running: true }))
})
afterEach(() => {
  events.dispose()
  rmSync(root, { recursive: true, force: true })
})

describe('what the platform is told', () => {
  it('is each change once, with the thread that the door knows and the workspace', async () => {
    events.changed('ws', projectId)
    events.changed('ws', projectId)
    expect(told).toEqual([{ workspaceId: 'ws', change: expect.objectContaining({ outsideId: 'o1', projectId, projectSlug: slug, threadId: 't1', state: 'working', spentUsd: 0, at: iso() }) }])
    timers.advance(60_000)
    events.changed('ws', projectId)
    expect(told).toHaveLength(1)
    expect(timers.waiting).toBe(0)
  })

  it('is nothing about a thread from inside the app, nor about a workstream that is gone', async () => {
    await put(thread({ outside: undefined, running: true }))
    events.changed('ws', projectId)
    events.changed('ws', 'another')
    expect(told).toEqual([])
  })

  it('leaves two seconds between two changes of a thread, and then says the latest', async () => {
    events.changed('ws', projectId)
    timers.advance(500)
    await change({ branch: 'nexgile/one' })
    await change({ branch: 'nexgile/two' })
    expect(told).toHaveLength(1)
    timers.advance(OUTSIDE_EVENT_MIN_MS - 501)
    expect(told).toHaveLength(1)
    timers.advance(1)
    expect(told.map(t => t.change.branch)).toEqual([undefined, 'nexgile/two'])
    expect(timers.waiting).toBe(0)
  })

  it('goes out at once when the last change was long ago, for each thread by itself', async () => {
    await put(thread({ running: true }), thread({ id: 't2', outside: { ...outside, id: 'o2' }, running: true }))
    events.changed('ws', projectId)
    expect(told.map(t => t.change.outsideId)).toEqual(['o1', 'o2'])
    timers.advance(OUTSIDE_EVENT_MIN_MS)
    await change({ branch: 'nexgile/two' }, 't2')
    expect(told.map(t => t.change.outsideId)).toEqual(['o1', 'o2', 'o2'])
  })

  it('says what was spent every fifteen seconds, and does not let a real change wait for that', async () => {
    events.changed('ws', projectId)
    timers.advance(3_000)
    await change({ budget: { usd: 5, base: 5, spentUsd: 0.1 } })
    await change({ budget: { usd: 5, base: 5, spentUsd: 0.2 } })
    expect(told).toHaveLength(1)
    expect(timers.waiting).toBe(1)
    timers.advance(OUTSIDE_SPEND_MIN_MS - 3_000)
    expect(told.map(t => t.change.spentUsd)).toEqual([0, 0.2])

    timers.advance(3_000)
    await change({ budget: { usd: 5, base: 5, spentUsd: 0.3 } })
    await change({ branch: 'nexgile/one' })
    expect(told.at(-1)!.change).toMatchObject({ branch: 'nexgile/one', spentUsd: 0.3 })
    expect(told).toHaveLength(3)
    expect(timers.waiting).toBe(0)
  })

  it('says that it finished before that it was resolved by itself', async () => {
    events.changed('ws', projectId)
    timers.advance(10_000)
    await change({ running: false, lastReport: report(), resolvedAt: iso(), resolvedBy: 'auto' } as never)
    expect(states()).toEqual(['working', 'finished'])
    expect(told.at(-1)!.change.report).toBe('The build is green.')
    timers.advance(OUTSIDE_EVENT_MIN_MS)
    expect(states()).toEqual(['working', 'finished', 'resolved'])
    timers.advance(60_000)
    expect(states()).toHaveLength(3)
  })

  const pr: ThreadRecord['pr'] = { number: 7, url: 'https://github.test/acme/shop/pull/7', repo: 'acme/shop', state: 'open', checks: 'none', review: 'none', at: '2026-12-30T10:00:00.000Z' }
  const reported = (over: Partial<ThreadRecord> = {}) => ({ running: undefined, lastReport: report(), prLookup: 0, ...over }) as Partial<ThreadRecord>

  it('says that it finished together with the pull request that is still looked for', async () => {
    events.changed('ws', projectId)
    timers.advance(60_000)
    await change(reported())
    timers.advance(3_000)
    events.changed('ws', projectId)
    expect(states()).toEqual(['working'])
    await change({ pr, prLookup: undefined })
    expect(told.map(t => [t.change.state, !!t.change.report, t.change.pr?.number])).toEqual([['working', false, undefined], ['finished', true, 7]])
    expect(timers.waiting).toBe(0)
  })

  it('says it at once when there is none, and after 20 seconds when the code host does not answer; the pull request then comes with a change of its own', async () => {
    events.changed('ws', projectId)
    timers.advance(60_000)
    await change(reported())
    await change({ prLookup: undefined })
    expect(states()).toEqual(['working', 'finished'])

    await change({ running: true, lastReport: undefined })
    timers.advance(60_000)
    await change(reported())
    await change({ prLookup: 1 })
    timers.advance(OUTSIDE_PR_LOOKUP_MS - 1)
    expect(states()).toEqual(['working', 'finished', 'working'])
    timers.advance(1)
    expect(states()).toEqual(['working', 'finished', 'working', 'finished'])
    // it is said to have finished: a later look says no more than what it finds
    await change({ prLookup: 2 })
    expect(told).toHaveLength(4)
    timers.advance(60_000)
    await change({ pr, prLookup: undefined })
    expect(told.at(-1)!.change).toMatchObject({ state: 'finished', pr: { number: 7 } })
    expect(told).toHaveLength(5)
  })

  it('goes on at once with a thread that works again while its pull request is looked for', async () => {
    events.changed('ws', projectId)
    timers.advance(60_000)
    await change(reported())
    await change({ running: true, branch: 'nexgile/next' })
    expect(told.map(t => [t.change.state, t.change.branch])).toEqual([['working', undefined], ['working', 'nexgile/next']])
    timers.advance(OUTSIDE_PR_LOOKUP_MS)
    expect(told).toHaveLength(2)
  })

  it('says only that it was resolved when a person did it, or when Finished was said before', async () => {
    await put(thread({ lastReport: report(), resolvedAt: iso(), resolvedBy: 'person' } as never))
    events.changed('ws', projectId)
    expect(states()).toEqual(['resolved'])

    await put(thread({ id: 't2', outside: { ...outside, id: 'o2' }, lastReport: report() } as never))
    events.changed('ws', projectId)
    timers.advance(5_000)
    await change({ resolvedAt: iso(), resolvedBy: 'auto' } as never, 't2')
    expect(states()).toEqual(['resolved', 'finished', 'resolved'])
  })

  it('lets nothing out that a host refuses, says so without the words, and goes on with the next change', async () => {
    failing = true
    events.changed('ws', projectId)
    expect(warned).toHaveLength(1)
    expect(warned[0]).toContain('t1')
    expect(warned[0]).not.toContain('Repair')
    failing = false
    timers.advance(5_000)
    await change({ branch: 'nexgile/one' })
    expect(told).toHaveLength(1)
  })
})

describe('after a restart', () => {
  it('each thread says once how it stands', async () => {
    events.changed('ws', projectId)
    events.dispose()
    events = made()
    events.changed('ws', projectId)
    events.changed('ws', projectId)
    expect(states()).toEqual(['working', 'working'])
  })

  it('one that was resolved over a day ago has nothing to say, and one within the day does', async () => {
    await put(
      thread({ resolvedAt: iso(OUTSIDE_RESOLVED_TOLD_MS + 1), resolvedBy: 'person' } as never),
      thread({ id: 't2', outside: { ...outside, id: 'o2' }, resolvedAt: iso(OUTSIDE_RESOLVED_TOLD_MS - 1_000), resolvedBy: 'person' } as never),
    )
    events.changed('ws', projectId)
    expect(told.map(t => t.change.outsideId)).toEqual(['o2'])
  })

  it('one that the stop cut off is not said to have stopped when it goes on within the minute', async () => {
    await put(thread({ stopped: { reason: 'app_closed', at: iso() } } as never))
    events.changed('ws', projectId)
    expect(told).toEqual([])
    timers.advance(OUTSIDE_RESUME_MS - 1_000)
    await change({ running: true, stopped: undefined })
    expect(states()).toEqual(['working'])
    timers.advance(OUTSIDE_RESUME_MS)
    expect(states()).toEqual(['working'])
  })

  it('and is said to have stopped after the minute, however often it was looked at', async () => {
    await put(thread({ stopped: { reason: 'app_closed', at: iso() } } as never))
    for (let i = 0; i < 5; i++) {
      events.changed('ws', projectId)
      timers.advance(10_000)
    }
    expect(told).toEqual([])
    timers.advance(10_000)
    expect(told.map(t => [t.change.state, t.change.stopReason])).toEqual([['stopped', 'app_closed']])
  })

  it('one that waited for an answer when the stop came says after the minute that any words carry it on (#2305)', async () => {
    await put(thread({ stopped: { reason: 'app_closed', at: iso(), waited: true } } as never))
    events.changed('ws', projectId)
    expect(told).toEqual([])
    timers.advance(OUTSIDE_RESUME_MS)
    expect(told.map(t => [t.change.state, t.change.question?.needs, t.change.question?.text])).toEqual([['needs_you', 'question', expect.stringContaining('Write anything here')]])
  })

  it('a thread that a person stopped says so at once', async () => {
    await put(thread({ stopped: { reason: 'person', at: iso() } } as never))
    events.changed('ws', projectId)
    expect(told.map(t => [t.change.state, t.change.stopReason])).toEqual([['stopped', 'person']])
  })

  it('nothing goes out after the service has ended', async () => {
    events.changed('ws', projectId)
    await change({ branch: 'nexgile/one' })
    events.dispose()
    expect(timers.waiting).toBe(0)
    timers.advance(60_000)
    expect(told).toHaveLength(1)
  })
})
