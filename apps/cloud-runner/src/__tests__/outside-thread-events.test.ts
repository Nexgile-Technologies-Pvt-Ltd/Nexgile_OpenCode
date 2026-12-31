/**
 * DOR-1 (#2306): a change of a thread from outside becomes the runner event `outside_thread.changed`, as platform-api's schema takes it. One too
 * long for an event is cut; one that the schema would refuse is logged (thread and state only) and not sent.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { RUNNER_EVENT_DATA_MAX_BYTES, RUNNER_EVENT_TYPES, runnerEventDataBytes } from '@nexgile/platform-client/internal'
import type { OutsideThreadChange } from '@nexgile/shared/threads/outside'
import { THREAD_STATES } from '@nexgile/shared/threads/state'
import type { RunnerEventEntry } from '../events-outbox.ts'
import { setLogWriters } from '../log.ts'
import { OUTSIDE_THREAD_EVENT, outsideThreadEvent, outsideThreadNotifier } from '../outside-thread-events.ts'

let lines: string[]
let restoreLog: () => void
beforeEach(() => {
  lines = []
  restoreLog = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
})
afterEach(() => restoreLog())

const NOW = Date.parse('2026-12-30T10:00:05.000Z')
const OUTSIDE_ID = '7d1f5b0c-3a2e-4c1d-9f00-0a1b2c3d4e5f'
const change = (over: Partial<OutsideThreadChange> = {}): OutsideThreadChange => ({
  outsideId: OUTSIDE_ID,
  projectId: 'prj_1',
  projectSlug: 'acme-shop',
  threadId: 'thr_abc',
  state: 'needs_you',
  question: { needs: 'question', text: 'Which queue?', choices: ['jobs', 'jobs-eu'] },
  report: 'The cause is a wrong queue.',
  pr: { url: 'https://github.com/acme/shop/pull/7', number: 7, state: 'open', checks: 'passing' },
  branch: 'nexgile/thread-ab12cd34/repair-the-build',
  spentUsd: 0.42,
  at: '2026-12-30T10:00:04.000Z',
  ...over,
} as OutsideThreadChange)
const accepted = (data: unknown) => RUNNER_EVENT_TYPES[OUTSIDE_THREAD_EVENT].safeParse(data).success

describe('outsideThreadEvent', () => {
  it('is the runner event that platform-api takes, about the thread', () => {
    const event = outsideThreadEvent(change(), () => NOW)!
    expect(event).toMatchObject({ type: 'outside_thread.changed', at: '2026-12-30T10:00:05.000Z', threadId: 'thr_abc' })
    expect(event.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(event.data).toEqual({ ...change() })
    expect(accepted(event.data)).toBe(true)
  })

  it('is taken in every state, with what the thread does not have yet left out', () => {
    const bare = { question: undefined, report: undefined, pr: undefined, branch: undefined }
    for (const state of THREAD_STATES) {
      expect(outsideThreadEvent(change({ ...bare, state } as never), () => NOW)?.data).toMatchObject({ state })
    }
    expect(outsideThreadEvent(change({ ...bare, state: 'stopped', stopReason: 'cost_limit' } as never), () => NOW)?.data).toMatchObject({ state: 'stopped', stopReason: 'cost_limit' })
    expect(lines).toEqual([])
  })

  it('cuts a report that is too long for an event, in any script, and sends it', () => {
    const report = '界'.repeat(4_000)
    expect(runnerEventDataBytes(change({ report }) as never)).toBeGreaterThan(RUNNER_EVENT_DATA_MAX_BYTES)
    const event = outsideThreadEvent(change({ report }), () => NOW)!
    expect(runnerEventDataBytes(event.data)).toBeLessThanOrEqual(RUNNER_EVENT_DATA_MAX_BYTES)
    expect((event.data as { report: string }).report).toStartWith('界界界')
    expect(event.data).toMatchObject({ question: { text: 'Which queue?' }, spentUsd: 0.42 })
  })

  it('is not sent when the schema would refuse it, and the log names the thread and the state only', () => {
    for (const bad of [change({ state: 'exploded' as never }), change({ outsideId: '' }), change({ spentUsd: -1 })]) expect(outsideThreadEvent(bad, () => NOW)).toBeNull()
    expect(lines).toHaveLength(3)
    expect(lines.every(l => l.includes('outside_change_not_sent') && l.includes('thr_abc'))).toBe(true)
    expect(lines.join('\n')).not.toContain('queue')
  })
})

describe('outsideThreadNotifier', () => {
  it('hands each change to the outbox as one event, and nothing for one that is refused', () => {
    const batches: RunnerEventEntry[][] = []
    const notify = outsideThreadNotifier({ emit: events => { batches.push(events) }, now: () => NOW })
    notify({ change: change({ state: 'working' }) })
    notify({ change: change({ state: 'nonsense' as never }) })
    notify({ change: change() })
    expect(batches.map(b => b.map(e => (e.data as { state: string }).state))).toEqual([['working'], ['needs_you']])
  })
})
