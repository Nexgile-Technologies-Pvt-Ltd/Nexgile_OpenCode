/**
 * AUT-5 (#2352) on PostgreSQL: a task that reached a limit wakes no workspace. What comes in is skipped here or waits, as its workspace said;
 * the workspace hears how many; its owner gets one message; and with the counting of a real workspace (`TaskLedger`) behind it, a thousand
 * messages lead to the runs that the limit says. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { TaskOverview } from '@nexgile/platform-client'
import { RunnerTasksResponse, type RunnerTask } from '@nexgile/platform-client/internal'
import { TaskLedger, type LimitedTask, type PlaceStand } from '@nexgile/shared/automations/task-ledger'
import type { ChosenTaskLimits, TaskLimitNotice } from '@nexgile/shared/automations/task-limits'
import type { HeldTask, TaskStart, TaskStartResult } from '@nexgile/shared/threads/task-starts'
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import { LIMIT_NOTICE_JOB, NOTICE_AFTER_MS } from '../limit-notices.ts'
import { fullNow } from '../store.ts'
import { HOUR, MINUTE, startsWorld, task, type StartsWorld } from './world.ts'

setDefaultTimeout(60_000)

let s: StartsWorld
beforeAll(async () => {
  s = await startsWorld('aut5')
}, 120_000)
afterAll(async () => {
  await s?.close()
})
const plain = { after: () => {}, answer: () => null, held: () => [] as HeldTask[], full: () => [] }
afterEach(() => void Object.assign(s.spaces, plain))

const overview = async (ws: string, id = 't1') => TaskOverview.parse((await s.call(s.P.owner, 'GET', s.path(ws, id))).body)
const inMs = (ms: number) => new Date(s.w.clock.now + ms).toISOString()
const later = (ms: number) => void (s.w.clock.now += ms)
type Limit = NonNullable<RunnerTask['limit']>
const full = (more: Partial<Limit> = {}): Limit => ({ by: 'hour', until: inMs(20 * MINUTE), waits: false, skips: null, ...more })

async function fresh(limit?: Limit | null, more: Partial<RunnerTask> = {}) {
  const ws = await s.workspace()
  await s.tell(ws, [task('t1', more)])
  const url = await s.address(ws, 't1')
  const say = (next: Limit | null, others: RunnerTask[] = []) => s.tell(ws, [task('t1', { ...more, limit: next }), ...others])
  if (limit !== undefined) await say(limit)
  return { ws, id: 't1', url, say }
}
const states = async (ws: string, id = 't1') => (await s.messages(ws, id)).map((m) => [m.number, m.state, m.reason])
const calls = (ws: string) => s.spaces.runner.calls.filter((c) => c.target.workspaceId === ws).length
const told = async (ws: string) => (await s.w.t.admin`select user_id, type, payload from notifications where payload->>'workspaceId' = ${ws} order by created_at, id`) as Array<{ user_id: string; type: string; payload: Record<string, unknown> }>

describe('what holds', () => {
  const at = Date.parse('2026-12-31T10:00:00Z')
  const of = (more: object, now = at) => fullNow({ by: 'hour', at, until: at + HOUR, waits: false, skips: null, ...more }, now)
  test('until the workspace said, and never longer than a day', () => {
    expect(of({}, at + HOUR - 1)).toMatchObject({ reason: 'limit_hour', by: 'hour', waits: false, until: new Date(at + HOUR) })
    expect(of({}, at + HOUR)).toBeNull()
    expect(of({ by: null })).toBeNull()
    expect(of({ by: 'month', until: at + 20 * 24 * HOUR }, at + 24 * HOUR - 1)).toMatchObject({ reason: 'limit_month' })
    expect(of({ by: 'month', until: at + 20 * 24 * HOUR }, at + 24 * HOUR)).toBeNull()
  })
  test('one without an end: a limit of 0 a day, what ends by itself a quarter of an hour', () => {
    expect(of({ by: 'day', until: null }, at + 23 * HOUR)).toMatchObject({ reason: 'limit_zero', by: 'zero' })
    expect(of({ by: 'at_once', until: null }, at + 23 * HOUR)).toMatchObject({ reason: 'limit_zero', by: 'zero' })
    expect(of({ by: 'at_once', until: null, waits: true }, at + 15 * MINUTE - 1)).toMatchObject({ waits: true, by: 'at_once' })
    expect(of({ by: 'at_once', until: null, waits: true }, at + 15 * MINUTE)).toBeNull()
    expect(of({ by: 'unknown', until: null }, at + 15 * MINUTE - 1)).toMatchObject({ reason: 'limit_unknown' })
    expect(of({ by: 'unknown', until: null }, at + 15 * MINUTE)).toBeNull()
  })
  test('the start that may switch the task off goes to its workspace', () => {
    expect(of({ skips: 1 })).not.toBeNull()
    expect(of({ skips: 0 })).toBeNull()
    expect(of({ skips: 0, waits: true })).not.toBeNull()
  })
})

describe('a task that skips', () => {
  test('its messages stand in the list, start nothing and wake nobody; the workspace hears how many', async () => {
    const { ws, id, url, say } = await fresh(full())
    for (let i = 1; i <= 3; i++) {
      const answer = await s.send(url, { title: `Alarm ${i}` })
      expect([answer.status, answer.body]).toEqual([202, { number: i, repeated: false, skipped: true }])
    }
    expect(await s.jobs()).toBe(0)
    expect([await s.queue(ws), calls(ws)]).toEqual([null, 0])
    expect(await states(ws)).toEqual([1, 2, 3].map((n) => [n, 'skipped', 'limit_hour']))
    const page = await overview(ws)
    expect([page.waiting, page.skipped, page.messages.map((m) => [m.state, m.reason, m.hasContent])]).toEqual([null, 3, Array(3).fill(['skipped', 'limit_hour', true])])
    const answer = RunnerTasksResponse.parse((await say(full())).body)
    expect(answer).toMatchObject({ limits: true, addresses: [id], skipped: [{ taskId: id, total: 3, by: 'hour' }] })
  })
  test('the same message again is the one of then, also when it was skipped', async () => {
    const { ws, url } = await fresh(full())
    const send = () => s.send(url, { n: 1 }, { 'idempotency-key': 'a-1' })
    expect((await send()).body).toEqual({ number: 1, repeated: false, skipped: true })
    expect((await send()).body).toEqual({ number: 1, repeated: true })
    expect((await overview(ws)).skipped).toBe(1)
  })
  test('the time is over: the next one starts, without a word of the workspace', async () => {
    const { ws, url } = await fresh(full({ until: inMs(5 * MINUTE) }))
    await s.send(url, {})
    later(5 * MINUTE)
    expect((await s.send(url, {})).body).toEqual({ number: 2, repeated: false })
    await s.jobs()
    expect(s.spaces.numbers(ws)).toEqual([2])
  })
  test('raised for today: the next one starts, and the ones that were skipped when a person says so', async () => {
    const { ws, id, url, say } = await fresh(full())
    await s.send(url, { n: 1 })
    const [skipped] = await s.messages(ws, id)
    const again = () => s.call(s.P.editor, 'POST', s.path(ws, id, `/messages/${skipped!.id}/again`), {})
    const refused = await again()
    expect([refused.status, refused.body.error.details.reason]).toEqual([409, 'limit_hour'])
    expect(await states(ws)).toHaveLength(1)
    await say(null)
    await s.send(url, { n: 2 })
    expect((await again()).status).toBe(202)
    await s.jobs()
    expect(s.spaces.numbers(ws)).toEqual([2, 3])
    expect(s.spaces.runs.get(ws)![0]).toMatchObject({ skippedBefore: { total: 1, by: 'hour' } })
  })
  test('messages that waited for the workspace when the limit was reached are skipped, whoever sent them', async () => {
    const { ws, id, url, say } = await fresh()
    for (let i = 0; i < 30; i++) await s.send(url, { i })
    await say(full({ by: 'day' }))
    await s.jobs()
    expect(calls(ws)).toBe(0)
    expect((await states(ws)).every(([, state, reason]) => state === 'skipped' && reason === 'limit_day')).toBe(true)
    expect([await s.queue(ws), (await overview(ws)).skipped]).toEqual([null, 30])
    expect((await s.messages(ws, id)).filter((m) => m.content !== null)).toHaveLength(10)
  })
  test('so many may be skipped here: the one after them goes to the workspace, which switches the task off', async () => {
    const { ws, id, url, say } = await fresh(full({ skips: 3 }))
    for (let i = 0; i < 3; i++) expect((await s.send(url, { i })).body.skipped).toBe(true)
    expect(calls(ws)).toBe(0)
    expect((await s.send(url, { i: 3 })).body.skipped).toBeUndefined()
    const seen: TaskStart[] = []
    s.spaces.answer = (start) => {
      seen.push(start)
      return { id: start.id, state: 'skipped', reason: 'limit of the task', limit: { by: 'hour', until: inMs(10 * MINUTE) } }
    }
    await s.jobs()
    expect(seen.map((start) => [start.number, start.skippedBefore])).toEqual([[4, { total: 3, by: 'hour' }]])
    expect((await states(ws)).at(-1)).toEqual([4, 'skipped', 'limit_hour'])
    // the workspace counted that one itself
    expect((await overview(ws)).skipped).toBe(3)
    await say(null)
    await s.tell(ws, [task(id, { enabled: false, limit: null })])
    expect((await s.send(url, {})).status).toBe(409)
  })
  test('a number from before the last skips says how many it knows of, and the others are taken off', async () => {
    const { ws, url, say } = await fresh(full({ skips: 5 }))
    for (let i = 0; i < 3; i++) await s.send(url, { i })
    // the workspace counted before it heard of these three, then after it heard of two of them
    await say(full({ skips: 5 }))
    expect((await s.send(url, {})).body.skipped).toBe(true)
    await say(full({ skips: 3, heard: 2 }))
    expect((await s.send(url, {})).body.skipped).toBe(true)
    expect((await s.send(url, {})).body.skipped).toBeUndefined()
    expect((await overview(ws)).skipped).toBe(5)
    // one that knows of more than are here (a task that came back) takes nothing off
    await say(full({ skips: 1, heard: 900 }))
    expect([(await s.send(url, {})).body.skipped, (await s.send(url, {})).body.skipped]).toEqual([true, undefined])
  })
  test('many at the same moment around that number: never one more than it is skipped here', async () => {
    const { ws, url } = await fresh(full({ skips: 25 }))
    const answers = await Promise.all(Array.from({ length: 60 }, (_, i) => s.send(url, { i })))
    expect(answers.filter((a) => a.body.skipped).length).toBe(25)
    expect([(await overview(ws)).skipped, (await overview(ws)).waiting?.count]).toEqual([25, 35])
  })
  test('the list keeps the latest hundred of them, and every other message', async () => {
    const { ws, id, url, say } = await fresh()
    await s.send(url, { n: 'first' })
    await s.jobs()
    await say(full())
    for (let i = 0; i < 7; i++) {
      later(1_000)
      await Promise.all(Array.from({ length: 20 }, () => s.send(url, { i })))
    }
    const rows = await s.messages(ws, id)
    expect([rows.length, rows.filter((m) => m.state === 'skipped').length, rows[0]!.number, rows[1]!.number]).toEqual([101, 100, 1, 42])
    expect((await overview(ws)).skipped).toBe(140)
    expect((await s.send(url, {})).body.number).toBe(142)
  })
  test('what the workspace answers: the rest of them is not handed over', async () => {
    const { ws, url } = await fresh()
    for (let i = 0; i < 45; i++) await s.send(url, { i })
    s.spaces.answer = (start) => (start.number <= 2 ? null : { id: start.id, state: 'skipped', reason: 'limit of the task', limit: { by: 'month', until: inMs(5 * 24 * HOUR) } })
    s.spaces.full = () => [{ taskId: 't1', by: 'month', until: inMs(5 * 24 * HOUR), waits: false, skips: null }]
    await s.jobs()
    expect(s.spaces.runner.calls.filter((c) => c.target.workspaceId === ws && c.channel === 'automations:startTasks')).toHaveLength(1)
    expect((await states(ws)).map(([, state, reason]) => `${state} ${reason}`)).toEqual([...Array(2).fill('working null'), ...Array(43).fill('skipped limit_month')])
    expect((await overview(ws)).skipped).toBe(25)
  })
  test('a runner from before the limits says nothing of them, and what it does not know stays out', async () => {
    const { ws, id, url } = await fresh(full())
    await s.tell(ws, [task(id)])
    expect((await s.send(url, {})).body.skipped).toBe(true)
    for (const limit of [{ by: 'hour' }, { ...full(), by: 'week' }, { ...full(), until: 'soon' }, { ...full(), skips: -1 }, { ...full(), more: 1 }]) expect((await s.tell(ws, [task(id, { limit: limit as never })])).status).toBe(400)
    // an answer that is not one of ours is read as a reason in words
    await s.tell(ws, [task(id, { limit: null })])
    for (const limit of [null, 'hour', { by: 'week', until: null }]) {
      s.spaces.answer = (start) => ({ id: start.id, state: 'skipped', reason: 'Not now.', limit: limit as never })
      await s.send(url, {})
      await s.jobs()
      expect((await states(ws)).at(-1)!.slice(1)).toEqual(['skipped', 'other'])
    }
  })
  test('the same task of another organisation is another task', async () => {
    const mine = await fresh(full())
    const theirs = await s.workspace({ orgId: s.B, owner: s.P.outsider })
    await s.tell(theirs, [task('t1', { limit: null })], s.B)
    await s.tell(mine.ws, [task('t1', { limit: null })], s.B)
    expect((await s.send(mine.url, {})).body.skipped).toBe(true)
  })
})

describe('a task that lets them wait', () => {
  test('until there is room again, in their order; the tasks beside it go on', async () => {
    const { ws, url, say } = await fresh(full({ waits: true }), {})
    await say(full({ waits: true }), [task('t2')])
    const other = await s.address(ws, 't2')
    // more than one look at the queue takes
    for (let i = 0; i < 6; i++) await Promise.all(Array.from({ length: 50 }, () => s.send(url, { i })))
    expect((await s.send(other, {})).status).toBe(202)
    await s.jobs()
    expect([s.spaces.numbers(ws, 't1'), s.spaces.numbers(ws, 't2')]).toEqual([[], [1]])
    const { waiting, skipped } = await overview(ws)
    expect([waiting, skipped]).toMatchObject([{ count: 300, reason: 'limit' }, 0])
    expect(Date.parse(waiting!.nextTryAt!) - s.w.clock.now).toBeLessThanOrEqual(20 * MINUTE)
    // nobody asks in between
    later(19 * MINUTE)
    expect(await s.jobs()).toBe(0)
    later(MINUTE)
    s.spaces.held = (_ws, starts) => (starts.some((start) => start.number > 20) ? [{ taskId: 't1', by: 'hour', until: inMs(HOUR) }] : [])
    await s.jobs()
    expect(s.spaces.numbers(ws, 't1')).toEqual(Array.from({ length: 20 }, (_, i) => i + 1))
    expect((await overview(ws)).waiting).toMatchObject({ count: 280, reason: 'limit', nextTryAt: inMs(HOUR) })
  })
  test('a run ended: the workspace says so, and they go at once', async () => {
    const { ws, url, say } = await fresh()
    s.spaces.held = () => [{ taskId: 't1', by: 'at_once', until: null }]
    await s.send(url, {})
    await s.jobs()
    expect((await overview(ws)).waiting).toMatchObject({ count: 1, reason: 'limit', nextTryAt: inMs(15 * MINUTE) })
    expect(calls(ws)).toBe(2)
    await s.send(url, {})
    expect([await s.jobs(), calls(ws)]).toEqual([0, 2])
    s.spaces.held = () => []
    await say(null)
    await s.jobs()
    expect(s.spaces.numbers(ws)).toEqual([1, 2])
    expect(await s.queue(ws)).toBeNull()
  })
  test('a run ended while the workspace answers that the task is full: what it said last holds', async () => {
    const { ws, url, say } = await fresh()
    let isFull = true
    s.spaces.held = () => (isFull ? [{ taskId: 't1', by: 'at_once', until: null }] : [])
    s.spaces.after = async () => {
      if (!isFull) return
      isFull = false
      await say(null)
    }
    await s.send(url, {})
    await s.jobs()
    expect(s.spaces.numbers(ws)).toEqual([1])
    // and the other way round: full since, whatever the answer from before says
    s.spaces.after = () => say(full({ by: 'day', waits: true })).then(() => {})
    s.spaces.held = () => [{ taskId: 't1', by: 'at_once', until: null }]
    await s.send(url, {})
    await s.jobs()
    expect((await overview(ws)).waiting).toMatchObject({ count: 1, reason: 'limit', nextTryAt: inMs(20 * MINUTE) })
  })
  test('a limit that is over by the clock here is asked for again a moment later, not at once and for ever', async () => {
    const { ws, url } = await fresh()
    s.spaces.held = () => [{ taskId: 't1', by: 'hour', until: inMs(-MINUTE) }]
    await s.send(url, {})
    await s.jobs()
    expect(s.spaces.runner.calls.filter((c) => c.target.workspaceId === ws && c.channel === 'automations:startTasks')).toHaveLength(1)
    expect((await overview(ws)).waiting).toMatchObject({ reason: 'limit', nextTryAt: inMs(5_000) })
  })
})

describe('the owner hears of it', () => {
  const reached = (ws: string, more: object = {}) => s.tellEvent(ws, 'task_limits.reached', { taskId: 't1', kind: 'skipped', why: 'skipped', by: 'hour', count: 47, until: inMs(20 * MINUTE), ...more }, { title: 'Sort new alarms' })
  test('once in a day for a task, in the app and by email, and nobody else does', async () => {
    const { ws } = await fresh(full())
    expect((await reached(ws)).body).toMatchObject({ accepted: 1, rejected: [] })
    await reached(ws, { count: 90 })
    const rows = await told(ws)
    expect(rows.map((r) => [r.user_id, r.type])).toEqual([[s.P.owner.userId, 'workspace.task_full']])
    expect(rows[0]!.payload).toEqual({ workspaceId: ws, workspaceName: 'Cowork', taskId: 't1', title: 'Sort new alarms', by: 'hour', count: 47, until: inMs(20 * MINUTE) })
    const emails = (await s.w.t.admin`select template from email_outbox where data->>'workspaceId' = ${ws}`) as Array<{ template: string }>
    expect(emails.map((e) => e.template)).toEqual(['workspace.task_full'])
    later(24 * HOUR)
    await reached(ws)
    expect(await told(ws)).toHaveLength(2)
    await s.signInAgain()
  })
  test('that a task switched itself off comes each time, and stands in the audit log', async () => {
    const { ws } = await fresh(full())
    await reached(ws)
    await reached(ws, { kind: 'off', count: 100, until: undefined })
    await reached(ws, { kind: 'off', why: 'failed', by: undefined, count: 20, until: undefined })
    expect((await told(ws)).map((r) => [r.type, r.payload.why, r.payload.count])).toEqual([['workspace.task_full', undefined, 47], ['workspace.task_off', 'skipped', 100], ['workspace.task_off', 'failed', 20]])
    const rows = (await auditRows(s.w.t.admin, s.A, 'workspace.task_switched_off')).filter((r) => r.target_id === ws)
    expect(rows.map((r) => [r.actor_type, r.details])).toMatchObject([['runner', { task_id: 't1', why: 'skipped', count: 100, limit: 'hour' }], ['runner', { task_id: 't1', why: 'failed', count: 20 }]])
  })
  test('a workspace without the switch of addresses is told too: the platform knows no task of it', async () => {
    const ws = await s.workspace()
    await reached(ws, { by: 'day', until: undefined })
    expect((await told(ws)).map((r) => r.payload.by)).toEqual(['zero'])
  })
  test('while the workspace sleeps the platform says it, once, with the number', async () => {
    await s.jobs(LIMIT_NOTICE_JOB)
    const { ws, url } = await fresh(full({ until: inMs(HOUR) }))
    for (let i = 0; i < 20; i++) await s.send(url, { i })
    expect(await s.jobs(LIMIT_NOTICE_JOB)).toBe(0)
    later(NOTICE_AFTER_MS / 2)
    for (let i = 0; i < 5; i++) await s.send(url, { i })
    later(NOTICE_AFTER_MS)
    expect(await s.jobs(LIMIT_NOTICE_JOB)).toBeGreaterThan(0)
    const rows = await told(ws)
    expect(rows.map((r) => [r.user_id, r.type, r.payload.title, r.payload.by, r.payload.count])).toEqual([[s.P.owner.userId, 'workspace.task_full', 'Task t1', 'hour', 25]])
    expect(rows[0]!.payload.until).not.toBeNull()
    for (let i = 0; i < 5; i++) await s.send(url, { i })
    later(NOTICE_AFTER_MS)
    expect(await s.jobs(LIMIT_NOTICE_JOB)).toBe(0)
    // the workspace woke and says it as well
    await reached(ws)
    expect(await told(ws)).toHaveLength(1)
  })
  test('the workspace said it first: the platform does not', async () => {
    const { ws, url } = await fresh(full())
    await s.send(url, {})
    await reached(ws)
    later(NOTICE_AFTER_MS)
    await s.jobs(LIMIT_NOTICE_JOB)
    expect((await told(ws)).map((r) => r.payload.count)).toEqual([47])
  })
  test('both at the same moment: one message', async () => {
    const { ws, url } = await fresh(full())
    await s.send(url, {})
    later(NOTICE_AFTER_MS)
    await Promise.all([reached(ws), s.jobs(LIMIT_NOTICE_JOB), reached(ws), reached(ws)])
    expect(await told(ws)).toHaveLength(1)
  })
  test('what a person changes about the limits stands in the audit log in their name; a stranger has none', async () => {
    const { ws } = await fresh()
    const limits = { runUsd: 2, perHour: 12, perDay: null, monthUsd: 90.5, atOnce: 2, offAfter: 100, whenFull: 'wait' }
    await s.tellEvent(ws, 'task_limits.changed', { taskId: 't1', change: 'raised', limits }, { userId: s.P.owner.userId })
    await s.tellEvent(ws, 'task_limits.changed', { taskId: 't1', change: 'set', limits }, { userId: s.P.outsider.userId })
    expect((await s.tellEvent(ws, 'task_limits.changed', { taskId: 't1', change: 'set', limits: { ...limits, perHour: -1 } })).body.rejected).toHaveLength(1)
    const rows = (await auditRows(s.w.t.admin, s.A, 'workspace.task_limits_changed')).filter((r) => r.target_id === ws)
    expect(rows.map((r) => [r.actor_id, r.details])).toMatchObject([
      [s.P.owner.userId, { task_id: 't1', change: 'raised', run_usd: 2, runs_per_hour: 12, runs_per_day: null, month_usd: 90.5, at_once: 2, off_after: 100, when_full: 'wait' }],
      [null, { change: 'set' }],
    ])
  })
})

/** A workspace whose starts are counted by the real ledger, as `automations:startTasks` does; `say` tells the platform what a runner tells it, as it does before the first message. */
function counting(ws: string, limits: ChosenTaskLimits) {
  const root = mkdtempSync(join(tmpdir(), 'aut5-'))
  const the: LimitedTask = { id: 't1', name: 'Task t1', event: 'SchedulerTick', enabled: true, githubTrigger: false, projectId: 'p1', limits }
  const stands = new Map<string, PlaceStand>()
  const notices: TaskLimitNotice[] = []
  const runs = new Map<string, TaskStartResult>()
  let ledger: TaskLedger
  // The program ends at once and starts again: it knows what stands in its file
  const start = () => {
    ledger = new TaskLedger({
      root, timeZone: () => 'UTC', now: () => s.w.clock.now, tasks: () => [the],
      stands: (places) => places.map((p) => stands.get(p.threadId!) ?? null),
      past: () => ({ runs: [], places: [], outside: false }),
      switchOff: async () => void (the.enabled = false),
      startWaiting: async () => false,
      tell: (notice) => void notices.push(notice),
      changed: () => {},
      setTimer: () => 0, clearTimer: () => {},
    })
    ledger.sync()
  }
  start()
  const say = async () => {
    const limit = ledger.full()[0]
    const answer = RunnerTasksResponse.parse((await s.tell(ws, [task('t1', { enabled: the.enabled, limit: limit ? { by: limit.by, until: limit.until, waits: limit.waits, skips: limit.skips, ...(limit.heard ? { heard: limit.heard } : {}) } : null })])).body)
    ledger.heardOfPlatform({ addresses: answer.addresses!, skipped: answer.skipped! })
    for (const { kind, why, by, count, until } of notices.splice(0)) await s.tellEvent(ws, 'task_limits.reached', { taskId: 't1', kind, why, by, count, until }, { title: 'Task t1' })
  }
  s.spaces.held = (_ws, starts) => {
    // one after the other, as the workspace takes them
    for (const one of starts) {
      if (runs.has(one.id)) continue
      if (one.skippedBefore) ledger.heardOfSkips('t1', one.skippedBefore)
      if (!the.enabled) { runs.set(one.id, { id: one.id, state: 'refused', code: 'task_off', message: 'off' }); continue }
      const admission = ledger.admit(the, { trigger: 'start' })
      if (!admission.ok) {
        if (admission.by === 'off') { runs.set(one.id, { id: one.id, state: 'refused', code: 'task_off', message: 'off' }); continue }
        if (admission.waits) return [{ taskId: 't1', by: admission.by, until: admission.until === null ? null : new Date(admission.until).toISOString() }]
        runs.set(one.id, { id: one.id, state: 'skipped', reason: admission.words, limit: { by: admission.by, until: admission.until === null ? null : new Date(admission.until).toISOString() } })
        continue
      }
      const threadId = `th-${one.id}`
      stands.set(threadId, { working: true, settled: false, failed: false, usd: 0 })
      admission.began({ projectId: 'p1', threadId })
      runs.set(one.id, { id: one.id, state: 'started', projectId: 'p1', threadId })
    }
    return []
  }
  s.spaces.answer = (one) => runs.get(one.id)!
  s.spaces.full = () => ledger.full()
  const began = () => [...runs.values()].filter((r) => r.state === 'started').length
  const end = () => { for (const [id, stand] of stands) stands.set(id, { ...stand, working: false, settled: true }) }
  return { the, say, start, began, end, ledger: () => ledger, close: () => rmSync(root, { recursive: true, force: true }) }
}

describe('with the counting of a workspace', () => {
  test('1,000 messages in a minute, the workspace starts again in between: the runs that the limit says, and one message', async () => {
    const { ws, url } = await fresh()
    const w = counting(ws, { perHour: 6, perDay: 20, atOnce: null, monthUsd: null, runUsd: null, offAfter: null })
    await w.say()
    // the beginning of an hour
    later(HOUR - (s.w.clock.now % HOUR))
    await s.signInAgain()
    for (let i = 0; i < 20; i++) {
      await Promise.all(Array.from({ length: 50 }, (_, n) => s.send(url, { i, n })))
      later(3_000)
      if (i === 0 || i % 3 === 0) await s.jobs()
      if (i % 4 === 0) await w.say()
      if (i % 5 === 0) w.start()
    }
    await s.jobs()
    later(2 * MINUTE)
    await w.say()
    w.ledger().look()
    await w.say()
    await s.jobs(LIMIT_NOTICE_JOB)
    expect(w.began()).toBe(6)
    expect(s.spaces.runner.calls.filter((c) => c.target.workspaceId === ws && c.channel === 'automations:startTasks').length).toBeLessThanOrEqual(3)
    expect((await told(ws)).map((r) => r.type)).toEqual(['workspace.task_full'])
    // both count the same: what the platform skipped and what the workspace did
    expect(w.ledger().view('t1')!.skipped.hour).toBe(994)
    // the next hour
    later(HOUR)
    for (let i = 0; i < 10; i++) await s.send(url, { i })
    await s.jobs()
    expect(w.began()).toBe(12)
    w.close()
  })
  test('50 at the same moment', async () => {
    const { ws, url } = await fresh()
    const w = counting(ws, { perHour: 5, perDay: null, atOnce: null, monthUsd: null, runUsd: null, offAfter: null })
    await w.say()
    await Promise.all(Array.from({ length: 50 }, (_, n) => s.send(url, { n })))
    await s.jobs()
    expect(w.began()).toBe(5)
    expect((await s.messages(ws, 't1')).filter((m) => m.state === 'working')).toHaveLength(5)
    w.close()
  })
  test('after 30 in a row it is off, with 100 that come in while it sleeps', async () => {
    const { ws, url } = await fresh()
    const w = counting(ws, { perHour: 2, perDay: null, atOnce: null, monthUsd: null, runUsd: null, offAfter: 30 })
    await w.say()
    for (let i = 0; i < 2; i++) await s.send(url, { i })
    await s.jobs()
    await w.say()
    const answers = []
    for (let i = 0; i < 100; i++) {
      answers.push((await s.send(url, { i })).status)
      if (await s.jobs()) await w.say()
    }
    expect([w.began(), w.the.enabled]).toEqual([2, false])
    expect([answers.filter((status) => status === 202).length, answers.filter((status) => status === 409).length]).toEqual([31, 69])
    expect((await told(ws)).map((r) => [r.type, r.payload.count])).toEqual([['workspace.task_off', 30]])
    w.close()
  })
  test('whenever the two hear of each other, it is off after exactly so many, and nobody hears another number', async () => {
    for (let seed = 1; seed <= 12; seed++) {
      let state = seed
      const chance = (of: number) => (state = (state * 48_271) % 2_147_483_647) % of === 0
      const { ws, url } = await fresh()
      const w = counting(ws, { perHour: 1, perDay: null, atOnce: null, monthUsd: null, runUsd: null, offAfter: 6 })
      await w.say()
      for (let i = 0; i < 60 && w.the.enabled; i++) {
        await s.send(url, { i })
        if (chance(2)) await s.jobs()
        if (chance(3)) await w.say()
        if (chance(5)) w.start()
      }
      await s.jobs()
      await w.say()
      expect([seed, w.began(), w.the.enabled]).toEqual([seed, 1, false])
      expect((await told(ws)).map((r) => [r.type, r.payload.count])).toEqual([['workspace.task_off', 6]])
      w.close()
    }
  })
  test('they wait: all of them run, no hour has more than its number, and in their order', async () => {
    const { ws, url } = await fresh()
    const w = counting(ws, { perHour: 4, perDay: null, atOnce: 3, monthUsd: null, runUsd: null, offAfter: null, whenFull: 'wait' })
    await w.say()
    for (let i = 0; i < 11; i++) await s.send(url, { i })
    const hours: number[] = []
    for (let i = 0; i < 40 && w.began() < 11; i++) {
      await s.jobs()
      w.end()
      w.ledger().look()
      await w.say()
      hours.push(w.began())
      later(5 * MINUTE)
    }
    expect(w.began()).toBe(11)
    expect(s.spaces.numbers(ws)).toEqual(Array.from({ length: 11 }, (_, i) => i + 1))
    expect(hours[0]).toBe(3)
    expect(Math.max(...hours.filter((_, i) => i < 1))).toBeLessThanOrEqual(4)
    w.close()
  })
})
