/**
 * HND-02 (#411) step 3: a work item thread's change becomes PLT-15's runner event `work_item_thread.changed`, as
 * platform-api's schema takes it; a change the schema would refuse is logged (thread id and state only) and not sent.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { RUNNER_EVENT_TYPES } from '@nexgile/platform-client/internal'
import type { RunnerEventEntry } from '../events-outbox.ts'
import { setLogWriters } from '../log.ts'
import { runnerEventDataBytes, RUNNER_EVENT_DATA_MAX_BYTES } from '@nexgile/platform-client/internal'
import { WORK_ITEM_STEPS_EVENT, WORK_ITEM_THREAD_EVENT, WORK_ITEM_TRIED_EVENT, workItemStepsEvent, workItemStepsNotifier, workItemThreadEvent, workItemThreadNotifier, workItemTriedEvent, workItemTriedNotifier, type WorkItemThreadChangedInput, type WorkItemThreadStepsInput, type WorkItemThreadTriedInput } from '../work-item-events.ts'

let lines: string[]
let restoreLog: () => void
beforeEach(() => {
  lines = []
  restoreLog = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
})
afterEach(() => restoreLog())

const NOW = Date.parse('2026-12-02T10:00:05.000Z')
const change = (over: Partial<WorkItemThreadChangedInput> = {}): WorkItemThreadChangedInput => ({
  workspaceId: 'ws_local',
  projectId: 'prj_1',
  runId: '7d1f5b0c-3a2e-4c1d-9f00-0a1b2c3d4e5f',
  threadId: 'thr_abc',
  state: 'finished',
  pr: { url: 'https://github.com/acme/shop/pull/7', number: 7, state: 'open' },
  branch: 'nexgile/thread-ab12cd34/nex-3-add-a-health-check',
  summary: 'Added GET /health; tests pass.',
  spentUsd: 0.42,
  at: '2026-12-02T10:00:04.000Z',
  ...over,
})

describe('workItemThreadEvent', () => {
  it('is the runner event platform-api takes, about the thread, without the local workspace or project', () => {
    const event = workItemThreadEvent(change(), () => NOW)!
    expect(event).toMatchObject({ type: WORK_ITEM_THREAD_EVENT, at: '2026-12-02T10:00:05.000Z', threadId: 'thr_abc' })
    expect(event.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(event.data).toEqual({
      runId: '7d1f5b0c-3a2e-4c1d-9f00-0a1b2c3d4e5f',
      threadId: 'thr_abc',
      state: 'finished',
      pr: { url: 'https://github.com/acme/shop/pull/7', number: 7, state: 'open' },
      branch: 'nexgile/thread-ab12cd34/nex-3-add-a-health-check',
      summary: 'Added GET /health; tests pass.',
      spentUsd: 0.42,
      at: '2026-12-02T10:00:04.000Z',
    })
    expect(RUNNER_EVENT_TYPES[WORK_ITEM_THREAD_EVENT].safeParse(event.data).success).toBe(true)
    expect(JSON.stringify(event)).not.toContain('ws_local')
    expect(JSON.stringify(event)).not.toContain('prj_1')
  })

  it('names the budget a person raised', () => {
    const event = workItemThreadEvent(change({ state: 'working', budgetUsd: 10 }), () => NOW)!
    expect(event.data).toMatchObject({ state: 'working', budgetUsd: 10 })
  })

  it('leaves out what the thread does not have yet', () => {
    const event = workItemThreadEvent(change({ state: 'queued', pr: undefined, branch: undefined, summary: undefined, spentUsd: 0 }), () => NOW)!
    expect(event.data).toEqual({ runId: change().runId, threadId: 'thr_abc', state: 'queued', spentUsd: 0, at: '2026-12-02T10:00:04.000Z' })
  })

  it('a stopped thread carries its stop code', () => {
    expect(workItemThreadEvent(change({ state: 'stopped', stopReason: 'cost_limit' }), () => NOW)!.data).toMatchObject({ state: 'stopped', stopReason: 'cost_limit' })
  })

  it('one the schema would refuse is not sent, and the log names the thread and state only', () => {
    for (const bad of [change({ state: 'exploded' }), change({ summary: 'x'.repeat(4_001) }), change({ spentUsd: -1 })]) {
      expect(workItemThreadEvent(bad, () => NOW)).toBeNull()
    }
    expect(lines).toHaveLength(3)
    expect(lines.every(l => l.includes('work_item_change_not_sent') && l.includes('thr_abc'))).toBe(true)
    expect(lines.join('\n')).not.toContain('xxxxxxxxxx')
  })
})

describe('workItemThreadNotifier', () => {
  it('hands each change to the outbox as one event, and nothing for one that is refused', () => {
    const batches: RunnerEventEntry[][] = []
    const notify = workItemThreadNotifier({ emit: events => { batches.push(events) }, now: () => NOW })
    notify(change({ state: 'working', pr: undefined }))
    notify(change({ state: 'nonsense' }))
    notify(change())
    expect(batches.map(b => b.map(e => (e.data as { state: string }).state))).toEqual([['working'], ['finished']])
  })
})

describe('workItemStepsEvent (CWK-2)', () => {
  const steps = (over: Partial<WorkItemThreadStepsInput> = {}): WorkItemThreadStepsInput => ({
    workspaceId: 'ws', projectId: 'proj', runId: 'run_1', threadId: 'thr_1', round: 1, spentUsd: 1.4, at: new Date(NOW).toISOString(),
    steps: [
      { step: 'plan', state: 'done', startedAt: new Date(NOW).toISOString(), endedAt: new Date(NOW).toISOString(), seconds: 240, summary: 'Two agents read.', numbers: { readers: 2, filesRead: 38 }, costUsd: 0.4 },
      { step: 'tests', state: 'not_possible', reason: 'no_tests', seconds: 0, costUsd: 0 },
    ],
    ...over,
  })

  it('is what the platform takes, without the workspace and the project of the engine', () => {
    const event = workItemStepsEvent(steps({ plan: '1. A form' }), () => NOW)!
    expect(event).toMatchObject({ type: WORK_ITEM_STEPS_EVENT, threadId: 'thr_1' })
    expect(event.data).toEqual((({ workspaceId: _w, projectId: _p, ...rest }) => rest)(steps({ plan: '1. A form' })) as never)
  })

  it('what the checks left goes with the steps, and is cut before it is too long for an event: how many there are is still said', () => {
    const line = { weight: 'should' as const, place: 'src/a.ts:1', text: '🧺'.repeat(300) }
    const left = { at: new Date(NOW).toISOString(), lines: [{ weight: 'stops' as const, criterion: 1, text: 'It is gone.' }, ...Array.from({ length: 19 }, () => line)] }
    expect(workItemStepsEvent(steps({ left: { ...left, lines: left.lines.slice(0, 1) } }), () => NOW)!.data).toMatchObject({ left: { lines: [{ weight: 'stops', criterion: 1, text: 'It is gone.' }] } })
    const event = workItemStepsEvent(steps({ left }), () => NOW)!
    expect(runnerEventDataBytes(event.data)).toBeLessThanOrEqual(RUNNER_EVENT_DATA_MAX_BYTES)
    const told = (event.data as { left: { lines: unknown[]; more?: number }; steps: unknown[] })
    expect(told.steps).toHaveLength(steps().steps.length)
    expect(told.left.lines.length + (told.left.more ?? 0)).toBe(20)
    expect(told.left.lines[0]).toEqual(left.lines[0])
  })

  it('a plan that is too long for an event is cut, also one in letters of three bytes; the steps stay whole', () => {
    const event = workItemStepsEvent(steps({ plan: '計'.repeat(3500) }), () => NOW)!
    expect(runnerEventDataBytes(event.data)).toBeLessThanOrEqual(RUNNER_EVENT_DATA_MAX_BYTES)
    expect((event.data as { plan: string }).plan).toMatch(/^計{2000,}\n\n\[The plan is longer\.\]$/)
    expect((event.data as { steps: unknown[] }).steps).toEqual(steps().steps)
  })

  it('steps that the platform would refuse are not sent, and the next ones are', () => {
    const batches: unknown[][] = []
    const notify = workItemStepsNotifier({ emit: events => { batches.push(events) }, now: () => NOW })
    notify(steps({ steps: [{ step: 'plan', state: 'nearly' as never, seconds: 0, costUsd: 0 }] }))
    notify(steps({ round: 99 }))
    notify(steps({ round: 2 }))
    expect(batches).toHaveLength(1)
  })

  it('a later round is named in the change of the thread too', () => {
    expect(workItemThreadEvent(change({ round: 2 }), () => NOW)!.data).toMatchObject({ round: 2 })
  })
})

describe('workItemTriedEvent (CWK-4)', () => {
  const tried = (over: Partial<WorkItemThreadTriedInput> = {}): WorkItemThreadTriedInput => ({
    workspaceId: 'ws', projectId: 'proj', runId: 'run_1', threadId: 'thr_1', round: 1, time: 1, state: 'tried', kind: 'web',
    lines: [{ line: 1, text: 'The basket stays', result: 'holds', sentence: 'It did.', second: 14 }], extras: [], phone: true, refused: [], recordingSeconds: 60, at: new Date(NOW).toISOString(),
    ...over,
  })

  it('is what the platform takes, without the workspace and the project of the engine', () => {
    const event = workItemTriedEvent(tried(), () => NOW)!
    expect(event).toMatchObject({ type: WORK_ITEM_TRIED_EVENT, threadId: 'thr_1' })
    expect(event.data).toEqual((({ workspaceId: _w, projectId: _p, ...rest }) => rest)(tried()) as never)
  })

  it('its film stays out of the event, which only says how long it is (CWK-5)', () => {
    const film = { folder: '/workspace/try-outs/thr_1', width: 1280, height: 720, video: { file: 'film.webm', seconds: 60, bytes: 9 }, pictures: [], steps: [{ second: 1, did: 'open' as const }] }
    const event = workItemTriedEvent(tried({ film }), () => NOW)!
    expect(event.data).toEqual(workItemTriedEvent(tried(), () => NOW)!.data)
    expect(event.data).toMatchObject({ recordingSeconds: 60 })
  })

  it('twenty long lines fit into an event, also in letters of four bytes: the texts are cut, the results and seconds stay', () => {
    const lines = Array.from({ length: 20 }, (_, i) => ({ line: i + 1, text: '🧺'.repeat(250), result: i % 2 ? 'holds' as const : 'does_not_hold' as const, sentence: '🧺'.repeat(150), second: i }))
    const event = workItemTriedEvent(tried({ lines, extras: Array.from({ length: 3 }, () => ({ what: 'x'.repeat(500), result: 'holds' as const, sentence: 'y'.repeat(300) })) }), () => NOW)!
    expect(runnerEventDataBytes(event.data)).toBeLessThanOrEqual(RUNNER_EVENT_DATA_MAX_BYTES)
    const told = (event.data as { lines: typeof lines }).lines
    expect(told.map(line => [line.line, line.result, line.second])).toEqual(lines.map(line => [line.line, line.result, line.second]))
    expect(told[0]!.sentence).toMatch(/^🧺+…$/u)
  })

  it('one that the platform would refuse is not sent, without its words in the log', () => {
    const batches: unknown[][] = []
    const notify = workItemTriedNotifier({ emit: events => { batches.push(events) }, now: () => NOW })
    notify(tried({ state: 'nearly' as never, why: 'SECRET-WORDS' }))
    notify(tried({ time: 2 }))
    expect(batches).toHaveLength(1)
    expect(lines.at(-1)).toContain('work_item_try_not_sent')
    expect(lines.join('\n')).not.toContain('SECRET-WORDS')
  })
})
