/**
 * AUT-1, the runner's half (`src/task-starts.ts`): when the platform is told which tasks there are, what is sent of them, and the event by which a run
 * says how it stands. The platform is a stand-in for `PlatformApi`; the schemas are the platform's own.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { TASK_START_LIMITS } from '@nexgile/platform-client'
import { RUNNER_EVENT_TYPES, RUNNER_MAX_BODY_BYTES, RunnerTasksRequest } from '@nexgile/platform-client/internal'
import type { StartableTask, TaskRunChange } from '@nexgile/shared/threads/task-starts'
import { resetDisabledFeatures, setDisabledFeatures } from '../disabled-features.ts'
import type { RunnerEventEntry } from '../events-outbox.ts'
import { PlatformApiError, type PlatformApi } from '../platform-api.ts'
import { createTaskStarts, type OpenTaskRun, TASK_START_EVENT, type TaskStarts, taskRunEvent, taskRunNotifier, tasksBody } from '../task-starts.ts'

const task = (id: string, extra: Partial<StartableTask> = {}): StartableTask => ({ id, name: `Task ${id}`, enabled: true, runs: 'thread', uses: ['title'], project: { id: 'prj_1', slug: 'shop', name: 'Shop' }, ...extra })

/** One second of the module is one millisecond here. */
const SCALE = 1 / 1_000
const START_ID = '0b7f0d1e-6c4e-4c63-9d1a-2f5d1c8b9a10'
const open: OpenTaskRun = { startId: START_ID, taskId: 'a', threadId: 'thr_1' }

interface Call {
  route: string
  method: string
  token: string | undefined
  body: { tasks: StartableTask[] }
}
let calls: Call[]
let answers: Array<() => Promise<unknown>>
let made: TaskStarts[]
let tasks: StartableTask[] | null
let told: OpenTaskRun[][]

const api = {
  call: async (options: { route: string; method: string; token?: string; body: unknown }) => {
    calls.push({ route: options.route, method: options.method, token: options.token, body: options.body as Call['body'] })
    return (answers.shift() ?? (async () => ({ open: [] })))()
  },
} as unknown as PlatformApi

const starts = (): TaskStarts => {
  const one = createTaskStarts({ api, token: () => 'nrs_now', tasks: () => tasks, tellRuns: async (runs) => void told.push(runs), timeScale: SCALE })
  made.push(one)
  return one
}
const until = async (done: () => boolean) => {
  for (let i = 0; i < 500 && !done(); i++) await Bun.sleep(2)
  expect(done()).toBe(true)
}

beforeEach(() => {
  ;[calls, answers, made, told, tasks] = [[], [], [], [], [task('a')]]
  resetDisabledFeatures()
})
afterEach(() => {
  for (const one of made) one.stop()
  resetDisabledFeatures()
})

describe('telling the tasks', () => {
  it('at the start, with the token of now, and nothing before', async () => {
    const one = starts()
    one.changed()
    await Bun.sleep(10)
    expect(calls).toEqual([])
    one.start()
    await until(() => calls.length === 1)
    expect(calls[0]).toMatchObject({ route: 'tasks', method: 'POST', token: 'nrs_now' })
    expect(calls[0]!.body.tasks.map((t) => t.id)).toEqual(['a'])
  })

  it('once for many changes at a time, with the tasks of then', async () => {
    const one = starts()
    one.start()
    await until(() => calls.length === 1)
    for (let i = 0; i < 20; i++) one.changed()
    tasks = [task('a'), task('b', { enabled: false })]
    await until(() => calls.length === 2)
    await Bun.sleep(15)
    expect(calls.length).toBe(2)
    expect(calls[1]!.body.tasks.map((t) => [t.id, t.enabled])).toEqual([['a', true], ['b', false]])
  })

  it('a change while a call is under way is told after it, and never two calls at once', async () => {
    let finish!: () => void
    let under = 0
    let most = 0
    const slow = async () => {
      most = Math.max(most, ++under)
      await new Promise<void>((resolve) => (finish = resolve))
      under--
      return { open: [] }
    }
    answers = [slow, slow]
    const one = starts()
    one.start()
    await until(() => calls.length === 1)
    tasks = [task('b')]
    one.changed()
    one.changed()
    await Bun.sleep(15)
    expect(calls.length).toBe(1)
    finish()
    await until(() => calls.length === 2)
    expect(calls[1]!.body.tasks.map((t) => t.id)).toEqual(['b'])
    finish()
    expect(most).toBe(1)
  })

  it('all of them again every five minutes', async () => {
    starts().start()
    // 300 s are 0.3 s here
    await until(() => calls.length >= 3)
  })

  it('after an answer that did not come it is told again soon; a platform of before is asked after an hour', async () => {
    answers = [async () => { throw new PlatformApiError('tasks', 503, undefined, 'away') }]
    starts().start()
    await until(() => calls.length === 2)
    calls = []
    answers = [async () => { throw new PlatformApiError('tasks', 404, undefined, 'no such route') }]
    const old = starts()
    made[0]!.stop()
    old.start()
    await until(() => calls.length === 1)
    await Bun.sleep(400)
    expect(calls.length).toBe(1)
  })

  it('tasks that cannot be read are not told: an empty list would take their addresses away', async () => {
    tasks = null
    starts().start()
    await Bun.sleep(50)
    expect(calls).toEqual([])
    tasks = [task('a')]
    await until(() => calls.length === 1)
  })

  it('nothing while the switch is off, at once when it goes on, and nothing after it goes off', async () => {
    setDisabledFeatures(['cloud.task_starts'])
    const one = starts()
    one.start()
    one.changed()
    await Bun.sleep(20)
    expect(calls).toEqual([])
    setDisabledFeatures([])
    await until(() => calls.length === 1)
    setDisabledFeatures(['cloud.task_starts'])
    one.changed()
    await Bun.sleep(350)
    expect(calls.length).toBe(1)
  })

  it('nothing after the end', async () => {
    const one = starts()
    one.start()
    await until(() => calls.length === 1)
    one.stop()
    one.changed()
    setDisabledFeatures(['cloud.task_starts'])
    setDisabledFeatures([])
    await Bun.sleep(350)
    expect(calls.length).toBe(1)
  })

  it('the runs that the platform asks about are told, and one that fails does not end the telling', async () => {
    answers = [async () => ({ open: [open] }), async () => ({ open: [open] })]
    let fails = true
    const one = createTaskStarts({
      api, token: () => 'nrs_now', tasks: () => tasks, timeScale: SCALE,
      tellRuns: async (runs) => {
        if (fails) {
          fails = false
          throw new Error('the store is away')
        }
        told.push(runs)
      },
    })
    made.push(one)
    one.start()
    await until(() => told.length === 1)
    expect(told).toEqual([[open]])
  })
})

describe('what is sent', () => {
  it('names as the platform takes them: one line, no signs that turn it round, never empty', () => {
    const body = tasksBody([
      task('a', { name: 'Night\u202Eload\nof\tthe  shop\u0000' }),
      task('b', { name: ' \n ' }),
      task('c', { name: 'x'.repeat(500), project: { id: 'p', slug: 'shop', name: '\u2066\n' } }),
      task('d', { name: `${'x'.repeat(298)}👩‍💻👩‍💻`, project: undefined }),
    ])
    expect(body.tasks.map((t) => t.name.length <= 300 && t.name)).toEqual(['Nightload of the shop', 'b', `${'x'.repeat(299)}…`, expect.stringMatching(/^x{298}.*…$/u)])
    expect(body.tasks[2]!.project!.name).toBe('shop')
    expect(RunnerTasksRequest.safeParse(JSON.parse(JSON.stringify(body))).error).toBeUndefined()
  })

  it('at most as many tasks and bytes as the platform takes', () => {
    const many = tasksBody(Array.from({ length: TASK_START_LIMITS.tasks + 5 }, (_, i) => task(`t${i}`)))
    expect(many.tasks.length).toBe(TASK_START_LIMITS.tasks)
    const long = tasksBody(Array.from({ length: 200 }, (_, i) => task(`t${i}`, { uses: Array.from({ length: 300 }, (_, k) => `${k}-${'f'.repeat(190)}`) })))
    expect(Buffer.byteLength(JSON.stringify(long))).toBeLessThan(RUNNER_MAX_BODY_BYTES)
    expect(long.tasks.length).toBe(200)
    expect(RunnerTasksRequest.safeParse(long).success).toBe(true)
    // the largest list of plain tasks still fits
    expect(Buffer.byteLength(JSON.stringify(many))).toBeLessThan(RUNNER_MAX_BODY_BYTES)
  })
})

describe('how a run stands', () => {
  const change: TaskRunChange = { startId: START_ID, taskId: 'a', threadId: 'thr_1', projectId: 'prj_1', state: 'working', spentUsd: 0.02, at: '2026-12-30T10:00:00.000Z' }

  it('is an event that the platform takes', () => {
    const event = taskRunEvent(change, () => Date.parse('2026-12-30T10:00:01.000Z'))!
    expect(event).toMatchObject({ type: TASK_START_EVENT, at: '2026-12-30T10:00:01.000Z', threadId: 'thr_1', data: change })
    expect(RUNNER_EVENT_TYPES[TASK_START_EVENT].parse(event.data)).toEqual(change as never)
    const chat = taskRunEvent({ startId: START_ID, taskId: 'a', sessionId: 's1', state: 'finished', nothingNew: true, spentUsd: 0, at: change.at })!
    expect(chat).toMatchObject({ sessionId: 's1', data: { nothingNew: true } })
    expect('threadId' in chat).toBe(false)
  })

  it('one that the platform would refuse is not sent', () => {
    expect(taskRunEvent({ ...change, spentUsd: Number.NaN })).toBeNull()
    expect(taskRunEvent({ ...change, state: 'dancing' as never })).toBeNull()
  })

  it('goes out only while the switch is on', () => {
    const sent: RunnerEventEntry[][] = []
    const notify = taskRunNotifier({ emit: (events) => void sent.push(events) })
    notify(change)
    setDisabledFeatures(['cloud.task_starts'])
    notify(change)
    setDisabledFeatures([])
    notify({ ...change, state: 'dancing' as never })
    expect(sent.map((events) => events.map((e) => e.type))).toEqual([[TASK_START_EVENT]])
  })
})
