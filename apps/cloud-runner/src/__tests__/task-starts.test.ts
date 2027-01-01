/**
 * AUT-1, the runner's half (`src/task-starts.ts`): when the platform is told which tasks there are, what is sent of them, and the event by which a run
 * says how it stands. The platform is a stand-in for `PlatformApi`; the schemas are the platform's own.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { TASK_START_LIMITS } from '@nexgile/platform-client'
import { RUNNER_EVENT_DATA_MAX_BYTES, RUNNER_EVENT_TYPES, RUNNER_MAX_BODY_BYTES, RunnerTasksRequest, TASK_EVENT_KINDS } from '@nexgile/platform-client/internal'
import type { FullTask, TaskLimitNotice } from '@nexgile/shared/automations/task-limits'
import { type GitHubEvent, GITHUB_EVENT_KINDS } from '@nexgile/shared/threads/github-events'
import type { StartableTask, TaskRunChange } from '@nexgile/shared/threads/task-starts'
import { resetDisabledFeatures, setDisabledFeatures } from '../disabled-features.ts'
import type { RunnerEventEntry } from '../events-outbox.ts'
import { PlatformApiError, type PlatformApi } from '../platform-api.ts'
import {
  createTaskStarts,
  type OpenTaskRun,
  TASK_EVENT_SEEN,
  TASK_LIMITS_CHANGED_EVENT,
  TASK_LIMITS_REACHED_EVENT,
  TASK_START_EVENT,
  type TaskStarts,
  taskEventNotifier,
  taskLimitNotifier,
  taskLimitsSetNotifier,
  taskRunEvent,
  taskRunNotifier,
  tasksBody,
  type ToldOfTasks,
} from '../task-starts.ts'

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

describe('the limits of the tasks (AUT-5)', () => {
  const until20 = '2026-12-31T10:20:00.000Z'
  const hour: FullTask = { taskId: 'a', by: 'hour', until: until20, waits: false, skips: 40 }
  let full: FullTask[] | null
  let heard: ToldOfTasks[]
  const takes = (more: object = {}) => async () => ({ open: [], limits: true, addresses: ['a'], skipped: [], ...more })
  const limited = (): TaskStarts => {
    const one = createTaskStarts({ api, token: () => 'nrs_now', tasks: () => tasks, tellRuns: async () => {}, full: () => full, heard: async (said) => void heard.push(said), timeScale: SCALE })
    made.push(one)
    return one
  }
  const said = () => calls.map((c) => c.body.tasks.map((t) => (t as { limit?: unknown }).limit))
  beforeEach(() => void ([full, heard, tasks] = [[hour], [], [task('a'), task('b')]]))

  it('are told only to a platform that said that it takes them, and then at once', async () => {
    answers = [takes()]
    const one = limited()
    one.start()
    await until(() => calls.length === 2)
    expect(said()).toEqual([[undefined, undefined], [{ by: 'hour', until: until20, waits: false, skips: 40 }, null]])
    expect(RunnerTasksRequest.parse(calls[1]!.body).tasks[0]!.limit).toEqual({ by: 'hour', until: until20, waits: false, skips: 40 })
    expect(heard).toEqual([{ addresses: ['a'], skipped: [] }])
    // that answer said nothing of limits: a release before
    one.changed()
    await until(() => calls.length === 3)
    expect(said()[2]).toEqual([undefined, undefined])
  })

  it('at once when a person changed one: resolves when the platform heard it, after a call that is under way', async () => {
    let slow = () => {}
    const slowly = async () => { await new Promise<void>((resolve) => { slow = resolve }); return takes()() }
    answers = [takes(), takes(), slowly, slowly, takes()]
    const one = limited()
    one.start()
    await until(() => calls.length === 2)
    await Bun.sleep(5)
    one.changed()
    await until(() => calls.length === 3)
    full = [{ ...hour, heard: 7 }]
    let isTold = false
    const telling = one.tell().then(() => void (isTold = true))
    await Bun.sleep(10)
    expect([isTold, calls.length]).toEqual([false, 3])
    slow()
    await until(() => calls.length === 4)
    await Bun.sleep(10)
    expect(isTold).toBe(false)
    slow()
    await telling
    expect(said()[3]).toEqual([{ by: 'hour', until: until20, waits: false, skips: 40, heard: 7 }, null])
    RunnerTasksRequest.parse(calls[3]!.body)
    // one that is stopped tells nothing, and holds nobody up
    one.stop()
    await one.tell()
    expect(calls.length).toBe(4)
  })

  it('nothing is told a second time when no task is full', async () => {
    full = []
    answers = [takes()]
    limited().start()
    await until(() => calls.length === 1)
    await Bun.sleep(40)
    expect(calls.length).toBe(1)
  })

  it('a platform that refuses them gets the tasks without them', async () => {
    answers = [takes(), async () => { throw new PlatformApiError('tasks', 400, undefined, 'unknown field') }]
    limited().start()
    await until(() => calls.length === 3)
    expect(said().map((all) => all[0])).toEqual([undefined, expect.anything(), undefined])
  })

  it('while the platform skips messages it is asked every 15 seconds, and heard each time', async () => {
    let total = 5
    answers = Array.from({ length: 6 }, () => () => takes({ skipped: [{ taskId: 'a', total: (total += 5), by: 'hour' }] })())
    answers.push(...Array.from({ length: 5 }, () => takes({ skipped: [{ taskId: 'a', total: 35, by: 'hour' }] })))
    limited().start()
    // 15 s are 15 ms here, five minutes are 300 ms
    await until(() => calls.length >= 7)
    await Bun.sleep(100)
    expect(calls.length).toBe(7)
    expect(heard.map((h) => h.skipped[0]!.total)).toEqual([10, 15, 20, 25, 30, 35, 35])
  })

  it('that cannot be known are not told: null would say that there is room', async () => {
    full = null
    answers = [takes(), takes()]
    const one = limited()
    one.start()
    await until(() => calls.length === 1)
    one.changed()
    await until(() => calls.length === 2)
    expect(said()[1]).toEqual([undefined, undefined])
  })

  it('one that was reached is an event that the platform takes, with the name of the task', () => {
    const sent: RunnerEventEntry[] = []
    const tell = taskLimitNotifier({ emit: (events) => void sent.push(...events), now: () => Date.parse(until20) })
    const notice: TaskLimitNotice = { taskId: 'a', taskName: 'Sort\n\u202Enew alarms', projectSlug: 'shop', kind: 'skipped', why: 'skipped', by: 'hour', count: 47, until: until20 }
    tell(notice)
    tell({ taskId: 'a', taskName: '', kind: 'off', why: 'failed', count: 20 })
    tell({ ...notice, count: -1 })
    expect(sent).toMatchObject([
      { type: TASK_LIMITS_REACHED_EVENT, at: until20, title: 'Sort new alarms', projectSlug: 'shop', data: { taskId: 'a', kind: 'skipped', why: 'skipped', by: 'hour', count: 47, until: until20 } },
      { type: TASK_LIMITS_REACHED_EVENT, title: 'a', data: { taskId: 'a', kind: 'off', why: 'failed', count: 20 } },
    ])
    expect(sent).toHaveLength(2)
    for (const event of sent) RUNNER_EVENT_TYPES[TASK_LIMITS_REACHED_EVENT].parse(event.data)
  })

  it('what a person changed goes in their name', () => {
    const sent: RunnerEventEntry[] = []
    const tell = taskLimitsSetNotifier({ emit: (events) => void sent.push(...events) })
    const limits = { runUsd: 2, perHour: 12, perDay: 100, monthUsd: 60, atOnce: 1, offAfter: 100, whenFull: 'skip' as const }
    tell({ taskId: 'a', change: 'raised', limits, by: '01a2273d-97a2-7000-9e62-918f72541c99' })
    tell({ taskId: 'a', change: 'set', limits: { ...limits, more: 'x' } as never })
    expect(sent.map((e) => [e.type, e.userId, e.data])).toEqual([
      [TASK_LIMITS_CHANGED_EVENT, '01a2273d-97a2-7000-9e62-918f72541c99', { taskId: 'a', change: 'raised', limits }],
      [TASK_LIMITS_CHANGED_EVENT, undefined, { taskId: 'a', change: 'set', limits }],
    ])
  })
})

describe('the checks (AUT-4)', () => {
  const seen: GitHubEvent = {
    key: 'pr_opened:12', kind: 'pr_opened', at: '2026-12-31T19:00:00Z', ref: '#12', url: 'https://github.com/acme/shop/pull/12', title: 'Fix the total', author: 'mia-acme', body: 'It was wrong.',
    fields: { author: 'mia-acme', base: 'main', head: 'fix', labels: ['bug'], draft: 'false' }, writeAccess: true,
  }

  it('the answer says which tasks have one', async () => {
    answers = [async () => ({ open: [], checked: ['a'] })]
    const one = starts()
    one.start()
    expect([await one.hasCheck('a'), await one.hasCheck('b')]).toEqual([true, false])
    // one that takes it away
    answers = [async () => ({ open: [] })]
    await one.tell()
    expect(await one.hasCheck('a')).toBe(false)
  })

  it('an event right after the start waits for the first answer; when none comes, the platform is asked all the same', async () => {
    let answer!: (value: unknown) => void
    answers = [() => new Promise((done) => { answer = done })]
    const one = starts()
    one.start()
    const asked = one.hasCheck('a')
    expect(await Promise.race([asked, Bun.sleep(15).then(() => 'waits')])).toBe('waits')
    answer({ open: [], checked: [] })
    expect(await asked).toBe(false)
    // 60 seconds are 60 ms here
    answers = [() => new Promise(() => undefined)]
    const other = starts()
    other.start()
    const began = performance.now()
    expect(await other.hasCheck('a')).toBe(true)
    expect(performance.now() - began).toBeGreaterThan(40)
  })

  it('a platform of before has none; while the switch is off a check that is known holds its task back, and after the end there is none', async () => {
    answers = [async () => { throw new PlatformApiError('tasks', 404, undefined, 'no such route') }]
    const one = starts()
    one.start()
    expect(await one.hasCheck('a')).toBe(false)
    answers = [async () => ({ open: [], checked: ['a'] })]
    const other = starts()
    other.start()
    expect(await other.hasCheck('a')).toBe(true)
    setDisabledFeatures(['cloud.task_starts'])
    expect([await other.hasCheck('a'), await other.hasCheck('b')]).toEqual([true, false])
    resetDisabledFeatures()
    other.stop()
    expect(await other.hasCheck('a')).toBe(false)
  })

  it('what such a task saw goes to the platform, and what another saw stays here', async () => {
    const sent: RunnerEventEntry[] = []
    const tell = taskEventNotifier({ emit: (events) => void sent.push(...events), hasCheck: async (taskId) => taskId === 'a' })
    expect(await tell({ taskId: 'b', event: seen })).toBe(false)
    expect(sent).toHaveLength(0)
    expect(await tell({ taskId: 'a', event: seen })).toBe(true)
    const data = RUNNER_EVENT_TYPES[TASK_EVENT_SEEN].parse(sent[0]!.data)
    expect(data).toMatchObject({ taskId: 'a', kind: 'pr_opened', key: 'pr_opened:12', title: 'Fix the total' })
    expect(data.mark).toContain('acme/shop')
    expect(data.fields).toMatchObject({ number: '12', author: 'mia-acme', text: 'It was wrong.', host: 'github', repository: 'acme/shop' })
  })

  it('an event of any size and with odd texts is one that the platform takes', async () => {
    for (const event of [{ ...seen, body: '😀'.repeat(90_000), title: 't'.repeat(5_000) }, { ...seen, title: '', body: '\u0000\ud800' }, { ...seen, key: 'k'.repeat(900), url: undefined }] as GitHubEvent[]) {
      const sent: RunnerEventEntry[] = []
      expect(await taskEventNotifier({ emit: (events) => void sent.push(...events), hasCheck: async () => true })({ taskId: 'a', event })).toBe(true)
      expect(RUNNER_EVENT_TYPES[TASK_EVENT_SEEN].safeParse(sent[0]?.data).success).toBe(true)
      expect(Buffer.byteLength(JSON.stringify(sent[0]!.data))).toBeLessThanOrEqual(RUNNER_EVENT_DATA_MAX_BYTES)
    }
  })

  it('both sides know the same kinds of event', () => {
    expect([...TASK_EVENT_KINDS].sort()).toEqual([...GITHUB_EVENT_KINDS].sort())
  })
})
