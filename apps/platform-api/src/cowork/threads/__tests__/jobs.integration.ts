/**
 * DOR-1: what happens between the platform and a runner that fails: starts that are lost, answers that never arrive, workspaces that
 * sleep, clone, are full or are gone, events that are lost, late or of somebody else, and the watchdog. The runner is made up; a
 * test with a real one is apps/web/e2e/thread-from-outside.e2e.ts.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { outsideThreadChange } from '@nexgile/shared/threads/outside'
import { threadsWorld, type ThreadsWorld } from '../../../../test/helpers/threads-world.ts'
import { addMember } from '../../../../test/helpers/two-orgs.ts'
import { setSuspension } from '../../../admin/suspension.ts'
import { disableUser } from '../../../modules/identity/disable.ts'
import { RunnerCallError } from '../../../modules/runners/call-runner.ts'
import { HOLD_MS, SILENT_MS, SWITCH_HEARD_MS } from '../dispatcher.ts'
import { PERSON_OFF_JOB } from '../person-off.ts'
import { HELD_MAX_MS, readThread, RESYNC_JOB, RESYNC_WAITING_MS, RESYNC_WORKING_MS, sendMessage, startDeadlineMs, STOP_JOB, stopThread, threadStates, TRUSTED_JOB, WATCHDOG_JOB, WORK_ATTEMPTS, WORK_JOB } from '../service.ts'
import { ROOM_JOB } from '../store.ts'

setDefaultTimeout(60_000)
let T: ThreadsWorld
beforeAll(async () => {
  T = await threadsWorld('dor1j')
})
afterAll(() => T?.close())
afterEach(() => {
  Object.assign(T.flags, { 'cloud.start_outside': true, 'cloud.tasks.start': true, 'cloud.workspace.create': true })
  Object.assign(T.config, { activePerOrg: 1000 })
  Object.assign(T.instead, { start: null, send: null, read: null })
})

const me = () => T.caller(T.P.dana)
function lost(reason: RunnerCallError['reason'], detail?: string): () => unknown {
  return () => {
    throw new RunnerCallError(reason, 'the made-up runner fails', detail)
  }
}

describe('a start that fails on its way', () => {
  test('the answer is lost after the runner made the thread: the next attempt finds that one', async () => {
    const { thread } = await T.start(T.P.dana)
    let first = true
    T.instead.start = (req) => {
      if (!first) return null
      first = false
      T.at.set(req.id, { id: `kept-${req.id}`, workspaceId: T.WS.dana, sessionId: 's', outside: { id: req.id }, told: [req.task], taken: [], running: true })
      throw new RunnerCallError('disconnected', 'the connection was lost')
    }
    expect((await T.jobs(WORK_JOB, thread.id))[0]).toBeInstanceOf(RunnerCallError)
    expect(await T.row(thread.id)).toMatchObject({ state: 'starting', runnerThreadId: null })
    // the event of the thread that is there may come before the second attempt
    await T.say(thread.id, {})
    expect(await T.row(thread.id)).toMatchObject({ state: 'working', runnerThreadId: `kept-${thread.id}` })
    expect(await T.jobs(WORK_JOB, thread.id)).toEqual([null])
    expect((await threadStates(me(), thread.id)).map((s) => s.state)).toEqual(['queued', 'starting', 'working'])
  })

  test('nothing answers four times: it ends with a sentence, and one that began all the same is stopped', async () => {
    const { thread } = await T.start(T.P.dana)
    T.instead.start = lost('timeout')
    for (let i = 1; i < WORK_ATTEMPTS; i++) expect((await T.jobs(WORK_JOB, thread.id))[0]).toBeInstanceOf(RunnerCallError)
    expect(await T.jobs(WORK_JOB, thread.id)).toEqual([null])
    expect(await readThread(me(), thread.id)).toMatchObject({ state: 'failed', error: { code: 'runner_unavailable', message: 'The workspace did not start or answer in time.' } })
    expect([...(await T.w.t.admin`select task from cowork_threads where id = ${thread.id}`)]).toEqual([{ task: null }])
  })

  test('platform-api is stopped between the row and the call, or at the runner: another job goes on, and never two at once', async () => {
    const { thread } = await T.start(T.P.dana)
    // a job that died at the runner a moment ago holds the thread
    const dead = Bun.randomUUIDv7()
    await T.w.t.admin`update cowork_threads set work_job = ${dead}, work_job_at = ${new Date(T.w.clock.now)} where id = ${thread.id}`
    const starts = T.starts.length
    expect(await T.jobs(WORK_JOB, thread.id)).toEqual([null])
    expect(T.starts.length).toBe(starts)
    T.w.clock.now += HOLD_MS + 1
    await sendMessage(me(), thread.id, { key: 'wake', text: 'Are you there?' })
    expect(await T.jobs(WORK_JOB, thread.id)).toEqual([null])
    expect(T.at.get(thread.id)!.told).toEqual(['Fix the red test in cart.test.ts.', 'Are you there?'])
  })

  test('its repositories are cloned for the first time: it comes back until they are there, without using up its attempts', async () => {
    const { thread } = await T.start(T.P.dana)
    T.instead.start = lost('workspace_unavailable', 'starting')
    for (let i = 0; i < 10; i++) expect(await T.jobs(WORK_JOB, thread.id)).toEqual([null])
    expect(await T.row(thread.id)).toMatchObject({ state: 'starting', workJob: null })
    T.instead.start = null
    await T.jobs(WORK_JOB, thread.id)
    expect((await T.row(thread.id)).state).toBe('working')
  })

  test.each<[() => unknown, string]>([
    [lost('workspace_unavailable', 'quota'), 'quota_exceeded'],
    [lost('workspace_unavailable', 'deleted'), 'workspace_gone'],
    [lost('workspace_unavailable', 'suspended'), 'workspace_unavailable'],
    [lost('workspace_unavailable', 'owner_left'), 'workspace_unavailable'],
    [lost('refused'), 'workspace_too_old'],
    [lost('refused', 'budget_ended'), 'quota_exceeded'],
    [lost('runner_error'), 'start_failed'],
    [() => ({ ok: false, code: 'disk_full', message: 'The disk of the workspace is full.' }), 'disk_full'],
    [() => ({ ok: false, code: 'something new', message: 'x' }), 'start_failed'],
    [() => ({ ok: true }), 'start_failed'],
    [() => 'nonsense', 'start_failed'],
  ])('what cannot be repaired by waiting ends it at once (%#)', async (answer, code) => {
    const { thread } = await T.start(T.P.dana)
    T.instead.start = answer as never
    expect(await T.jobs(WORK_JOB, thread.id)).toEqual([null])
    const ended = await readThread(me(), thread.id)
    expect(ended).toMatchObject({ state: 'failed', error: { code } })
    expect(ended.error!.message).not.toContain('made-up')
  })

  test('the runner heard of the switch later than the platform: it is asked again every few seconds, without using up its attempts', async () => {
    const { thread } = await T.start(T.P.dana)
    T.instead.start = () => ({ ok: false, code: 'feature_disabled', message: 'Off.' })
    for (let i = 0; i < 10; i++) expect(await T.jobs(WORK_JOB, thread.id)).toEqual([null])
    expect(await T.row(thread.id)).toMatchObject({ state: 'starting', workJob: null })
    T.instead.start = null
    await T.jobs(WORK_JOB, thread.id)
    expect((await T.row(thread.id)).state).toBe('working')
    // and one that never hears of it ends
    const { thread: never } = await T.start(T.P.dana)
    T.instead.start = () => ({ ok: false, code: 'feature_disabled', message: 'Off.' })
    await T.jobs(WORK_JOB, never.id)
    expect((await T.row(never.id)).state).toBe('starting')
    await T.w.t.admin`update cowork_threads set created_at = ${new Date(T.w.clock.now - SWITCH_HEARD_MS)} where id = ${never.id}`
    expect(await T.jobs(WORK_JOB, never.id)).toEqual([null])
    expect(await T.row(never.id)).toMatchObject({ state: 'failed', errorCode: 'feature_disabled' })
  })

  test('stopped, or the right taken, while the runner was being reached: what began is stopped', async () => {
    const { thread } = await T.start(T.P.dana)
    let during: Promise<unknown> | undefined
    T.instead.start = () => {
      during ??= stopThread(me(), thread.id)
      return null
    }
    // the answer comes after the stop is in the table
    const answer = T.env.runnerCalls.callRunner
    T.env.runnerCalls = { callRunner: async (...args: Parameters<typeof answer>) => { const got = await answer(...args); await during; return got as never } } as never
    try {
      await T.jobs(WORK_JOB, thread.id)
    } finally {
      T.env.runnerCalls = { callRunner: answer } as never
    }
    expect(await T.row(thread.id)).toMatchObject({ state: 'stopped', errorCode: 'stopped_by_person', runnerThreadId: expect.any(String) })
    await T.jobs(STOP_JOB, thread.id)
    expect(T.at.get(thread.id)!.running).toBe(false)
    expect((await T.row(thread.id)).stopAskedAt).toBeNull()
  })
})

describe('a repository that nobody in the workspace has trusted yet', () => {
  const NOT_TRUSTED = () => ({ ok: false, code: 'folder_not_trusted', message: 'The folder is not trusted.' })
  const untrusted = async (o: { editors?: ThreadsWorld['P']['ravi'][] } = {}) => {
    const id = await T.workspace(T.P.dana, [T.repos.app.id], o)
    T.instead.start = NOT_TRUSTED
    const { thread } = await T.start(T.P.dana, { workspaceId: id })
    await T.jobs(WORK_JOB, thread.id)
    return { id, thread }
  }

  test('it waits for the person, says where, holds no place, and begins by itself once the repository is trusted', async () => {
    const { id, thread } = await untrusted()
    const waits = await readThread(me(), thread.id)
    expect(waits).toMatchObject({ state: 'needs_you', waitsFor: null, error: null, question: { needs: 'trust', choices: [] }, startedAt: null })
    expect(waits.question!.text).toContain(T.repos.app.name)
    expect(waits.link).toMatch(new RegExp(`/agents/w/${id}$`))
    // its messages wait with it, and nothing asks the runner again meanwhile
    const asked = T.starts.length
    expect(T.starts.filter((one) => one.id === thread.id)).toHaveLength(1)
    T.w.clock.now += startDeadlineMs(T.env)
    await T.jobs(WATCHDOG_JOB, thread.id)
    for (let i = 0; i < 12; i++) {
      T.w.clock.now += RESYNC_WAITING_MS
      await T.jobs(RESYNC_JOB, thread.id)
    }
    expect((await readThread(me(), thread.id)).state).toBe('needs_you')
    expect(T.starts).toHaveLength(asked)

    T.instead.start = null
    // another repository, or the same one in another workspace, is not it
    await T.trust(id, T.repos.api.name)
    await T.trust(T.WS.dana, T.repos.app.name)
    await T.jobs(TRUSTED_JOB)
    expect((await readThread(me(), thread.id)).state).toBe('needs_you')
    await T.trust(id, T.repos.app.name.toUpperCase())
    await T.jobs(TRUSTED_JOB)
    expect(await readThread(me(), thread.id)).toMatchObject({ state: 'queued', question: null })
    await T.jobs(WORK_JOB, thread.id)
    expect(await readThread(me(), thread.id)).toMatchObject({ state: 'working', error: null })
    expect(T.at.get(thread.id)!.told).toEqual(['Fix the red test in cart.test.ts.'])
    expect((await threadStates(me(), thread.id)).map((one) => one.state)).toEqual(['queued', 'starting', 'needs_you', 'queued', 'starting', 'working'])
    // trusted once more: nothing begins again
    await T.trust(id, T.repos.app.name)
    await T.jobs(TRUSTED_JOB)
    expect(await T.waitingJobs(thread.id)).not.toContain(WORK_JOB)
  })

  test('a message meanwhile is kept, asks the runner once more, and arrives after the task', async () => {
    const { id, thread } = await untrusted()
    await sendMessage(me(), thread.id, { key: 'also', text: 'Look at the price, too.' })
    await T.jobs(WORK_JOB, thread.id)
    expect(await readThread(me(), thread.id)).toMatchObject({ state: 'needs_you', question: { needs: 'trust' } })
    T.instead.start = null
    await T.trust(id, T.repos.app.name)
    await T.jobs(TRUSTED_JOB)
    await T.jobs(WORK_JOB, thread.id)
    expect(T.at.get(thread.id)!.told).toEqual(['Fix the red test in cart.test.ts.', 'Look at the price, too.'])
  })

  test('trusted in the moment in which the runner still said no: it begins all the same', async () => {
    const id = await T.workspace(T.P.dana, [T.repos.app.id])
    const { thread } = await T.start(T.P.dana, { workspaceId: id })
    const runner = T.env.runnerCalls.callRunner
    T.env.runnerCalls.callRunner = (async (...args: Parameters<typeof runner>) => {
      if (args[1] !== 'threads:startOutsideThread') return runner(...args)
      // whoever hears of the trust looks before this answer is in the table
      await T.trust(id, T.repos.app.name)
      await T.jobs(TRUSTED_JOB)
      return NOT_TRUSTED()
    }) as typeof runner
    try {
      expect(await T.jobs(WORK_JOB, thread.id)).toEqual([null])
    } finally {
      T.env.runnerCalls.callRunner = runner
    }
    expect((await readThread(me(), thread.id)).state).toBe('needs_you')
    await T.jobs(TRUSTED_JOB)
    await T.jobs(WORK_JOB, thread.id)
    expect((await readThread(me(), thread.id)).state).toBe('working')
  })

  test('with no place left it waits in the line, and stopped, taken away or switched off it never begins', async () => {
    const full = await untrusted()
    T.config.activePerOrg = 1
    await T.trust(full.id, T.repos.app.name)
    T.instead.start = null
    await T.jobs(TRUSTED_JOB)
    expect(await readThread(me(), full.thread.id)).toMatchObject({ state: 'queued', waitsFor: 'active_runs' })
    T.config.activePerOrg = 1000
    await T.jobs(ROOM_JOB, full.thread.id)
    await T.jobs(WORK_JOB, full.thread.id)
    expect((await readThread(me(), full.thread.id)).state).toBe('working')

    const [stopped, lostIt, off] = [await untrusted(), await untrusted(), await untrusted()]
    await stopThread(me(), stopped.thread.id)
    await T.w.t.admin`update workspace_access set role = 'viewer' where workspace_id = ${lostIt.id} and user_id = ${T.P.dana.userId}`
    T.instead.start = null
    for (const one of [stopped, lostIt, off]) await T.trust(one.id, T.repos.app.name)
    T.flags['cloud.start_outside'] = false
    await T.jobs(TRUSTED_JOB)
    await T.jobs(WORK_JOB, off.thread.id)
    expect(await T.row(stopped.thread.id)).toMatchObject({ state: 'stopped', errorCode: 'stopped_by_person' })
    expect(await T.row(lostIt.thread.id)).toMatchObject({ state: 'stopped', errorCode: 'access_lost' })
    expect(await T.row(off.thread.id)).toMatchObject({ state: 'failed', errorCode: 'feature_disabled' })
    for (const one of [stopped, lostIt, off]) expect(T.at.has(one.thread.id)).toBe(false)
  })
})

describe('the watchdog', () => {
  test('ends a thread that did not begin in time; what begins after that is stopped', async () => {
    const { thread } = await T.start(T.P.dana)
    T.w.clock.now += startDeadlineMs(T.env) - 1_000
    await T.jobs(WATCHDOG_JOB, thread.id)
    expect((await T.row(thread.id)).state).toBe('queued')
    T.w.clock.now += 2_000
    await T.jobs(WATCHDOG_JOB, thread.id)
    expect(await readThread(me(), thread.id)).toMatchObject({ state: 'failed', error: { code: 'runner_unavailable' } })
    T.at.set(thread.id, { id: `late-${thread.id}`, workspaceId: T.WS.dana, sessionId: 's', outside: { id: thread.id }, told: [], taken: [], running: true })
    await T.say(thread.id, {})
    expect((await T.row(thread.id)).state).toBe('failed')
    await T.jobs(STOP_JOB, thread.id)
    expect(T.at.get(thread.id)!.running).toBe(false)
  })

  test('leaves alone what works, asks or waits for a place', async () => {
    const works = await T.working(T.P.dana)
    const asks = await T.working(T.P.dana)
    await T.say(asks.id, T.report('blocked', 'It waits.', { text: 'Which?', suggestions: [] }))
    T.config.activePerOrg = 1
    const { thread: held } = await T.start(T.P.dana)
    T.w.clock.now += startDeadlineMs(T.env) * 2
    for (const t of [works, asks, held]) await T.jobs(WATCHDOG_JOB, t.id)
    expect([(await T.row(works.id)).state, (await T.row(asks.id)).state, (await T.row(held.id)).waitsFor]).toEqual(['working', 'needs_you', 'active_runs'])
    // but not for ever
    T.w.clock.now += HELD_MAX_MS
    await T.jobs(ROOM_JOB, held.id)
    expect(await T.row(held.id)).toMatchObject({ state: 'failed', errorCode: 'quota_exceeded' })
  })
})

describe('messages that do not arrive', () => {
  test('the answer is lost after the thread took it: it is not given twice, and the thread goes on', async () => {
    const thread = await T.working(T.P.dana)
    await T.say(thread.id, T.report('finished', 'Done.'))
    await sendMessage(me(), thread.id, { key: 'x', text: 'More.' })
    let first = true
    T.instead.send = (req) => {
      if (!first) return null
      first = false
      const t = T.at.get(req.id)!
      t.taken.push(req.messageId)
      t.told.push(req.text)
      T.change(req.id, { running: true, lastReport: undefined })
      throw new RunnerCallError('disconnected', 'the connection was lost')
    }
    expect((await T.jobs(WORK_JOB, thread.id))[0]).toBeInstanceOf(RunnerCallError)
    await T.jobs(WORK_JOB, thread.id)
    expect(T.at.get(thread.id)!.told).toEqual(['Fix the red test in cart.test.ts.', 'More.'])
    expect(await T.row(thread.id)).toMatchObject({ state: 'working' })
    expect([...(await T.w.t.admin`select state, how from cowork_thread_messages where thread_id = ${thread.id}`)]).toEqual([{ state: 'taken', how: 'again' }])
  })

  test('the end that was told before the message arrived is no news, and nothing answers: the thread is as it was', async () => {
    const thread = await T.working(T.P.dana)
    await T.say(thread.id, T.report('finished', 'Done.'))
    await sendMessage(me(), thread.id, { key: 'x', text: 'More.' })
    await T.say(thread.id, {})
    expect((await T.row(thread.id)).state).toBe('queued')
    T.instead.send = lost('timeout')
    for (let i = 0; i < WORK_ATTEMPTS; i++) await T.jobs(WORK_JOB, thread.id)
    expect(await readThread(me(), thread.id)).toMatchObject({ state: 'failed', error: { code: 'runner_unavailable' } })
    expect([...(await T.w.t.admin`select state, error_code as code from cowork_thread_messages where thread_id = ${thread.id}`)]).toEqual([{ state: 'refused', code: 'runner_unavailable' }])
    // it is read once more, and has its own end again
    await T.jobs(RESYNC_JOB, thread.id)
    expect((await T.row(thread.id)).state).toBe('finished')
  })

  test('the runner heard of the switch later than the platform: the message waits, and arrives some seconds later', async () => {
    const thread = await T.working(T.P.dana)
    await sendMessage(me(), thread.id, { key: 'x', text: 'More.' })
    T.instead.send = () => ({ ok: false, code: 'feature_disabled', message: 'Off.' })
    for (let i = 0; i < WORK_ATTEMPTS + 2; i++) expect(await T.jobs(WORK_JOB, thread.id)).toEqual([null])
    expect(T.at.get(thread.id)!.told).not.toContain('More.')
    T.instead.send = null
    await T.jobs(WORK_JOB, thread.id)
    expect(T.at.get(thread.id)!.told).toContain('More.')
    expect((await T.row(thread.id)).state).toBe('working')
  })

  test('it ends after a message was sent and before it arrived: it goes on with the message', async () => {
    for (const end of [T.report('finished', 'Done.'), T.report('failed', 'It broke.'), { running: false, stopped: { reason: 'app_closed' as const, at: new Date(T.w.clock.now).toISOString() } }]) {
      const thread = await T.working(T.P.dana)
      await sendMessage(me(), thread.id, { key: 'x', text: 'Look at the second error too.' })
      // the program that does the jobs is away, and the thread ends in the meantime
      await T.say(thread.id, end)
      expect(await readThread(me(), thread.id)).toMatchObject({ state: 'queued', error: null })
      await T.jobs(WORK_JOB, thread.id)
      expect(T.at.get(thread.id)!.told.slice(1)).toEqual(['Look at the second error too.'])
      expect(await T.row(thread.id)).toMatchObject({ state: 'working' })
      expect([...(await T.w.t.admin`select state from cowork_thread_messages where thread_id = ${thread.id}`)]).toEqual([{ state: 'taken' }])
      // with nothing more to do its next end is its end
      await T.say(thread.id, T.report('finished', 'Both are repaired.'))
      expect((await T.row(thread.id)).state).toBe('finished')
      await T.jobs(WORK_JOB, thread.id)
      expect(T.at.get(thread.id)!.told).toHaveLength(2)
    }
  })

  test('many messages and its end while the program of the jobs is away: one job waits for the thread, not one each, and it gets all of them in their order', async () => {
    const thread = await T.working(T.P.dana)
    const said = ['one', 'two', 'three', 'four', 'five']
    for (const text of said) await sendMessage(me(), thread.id, { key: text, text })
    await T.say(thread.id, T.report('finished', 'Done.'))
    const waits = async () => (await T.waitingJobs(thread.id)).filter((kind) => kind === WORK_JOB)
    expect(await waits()).toEqual([WORK_JOB])
    // one more arrives while that job is at the runner: it may have looked already, so this one has a job of its own, which has nothing left to do in the end
    T.instead.send = async (req) => {
      if (req.text === 'five') {
        await sendMessage(me(), thread.id, { key: 'six', text: 'six' })
        expect(await waits()).toEqual([WORK_JOB])
      }
      return null
    }
    await T.jobs(WORK_JOB, thread.id)
    expect(T.at.get(thread.id)!.told.slice(1)).toEqual([...said, 'six'])
    expect(await waits()).toEqual([])
    expect((await T.w.t.admin<{ state: string }[]>`select distinct state from cowork_thread_messages where thread_id = ${thread.id}`).map((row) => row.state)).toEqual(['taken'])
    // and the next one begins at once again
    await sendMessage(me(), thread.id, { key: 'seven', text: 'seven' })
    expect(await waits()).toEqual([WORK_JOB])
    await T.jobs(WORK_JOB, thread.id)
    expect(T.at.get(thread.id)!.told.at(-1)).toBe('seven')
  })

  test('messages and the jobs of four workers at the same time: each message arrives once, and none is left behind', async () => {
    const thread = await T.working(T.P.dana)
    const isOver = { now: false }
    const workers = Array.from({ length: 4 }, async () => {
      while (!isOver.now || (await T.waitingJobs(thread.id)).includes(WORK_JOB)) await T.jobs(WORK_JOB)
    })
    const texts = Array.from({ length: 40 }, (_, n) => `message ${n}`)
    for (const text of texts) await sendMessage(me(), thread.id, { key: text, text }).catch(async (error) => {
      expect(error.details.reason).toBe('too_many_waiting')
      await Bun.sleep(100)
      await sendMessage(me(), thread.id, { key: text, text })
    })
    isOver.now = true
    await Promise.all(workers)
    expect(T.at.get(thread.id)!.told.slice(1)).toEqual(texts)
  })

  test('a person stops it in the app before a message arrived: it stays stopped, and the message is given back', async () => {
    const thread = await T.working(T.P.dana)
    await sendMessage(me(), thread.id, { key: 'x', text: 'Look at the second error too.' })
    await T.say(thread.id, { running: false, stopped: { reason: 'person', at: new Date(T.w.clock.now).toISOString() } })
    expect(await readThread(me(), thread.id)).toMatchObject({ state: 'stopped', error: { code: 'stopped_by_person' } })
    await T.jobs(WORK_JOB, thread.id)
    expect(T.at.get(thread.id)!.told).toHaveLength(1)
    expect([...(await T.w.t.admin`select state, error_code as code from cowork_thread_messages where thread_id = ${thread.id}`)]).toEqual([{ state: 'refused', code: 'stopped_by_person' }])
  })

  test('its budget is spent: the message waits there until a person approves more, and nothing here can', async () => {
    const thread = await T.working(T.P.dana)
    const ask = { usd: 5, base: 5, spentUsd: 5.01, ask: { at: new Date(T.w.clock.now).toISOString(), usd: 10 } }
    await T.say(thread.id, { running: false, budget: ask as never })
    expect(await readThread(me(), thread.id)).toMatchObject({ state: 'needs_you', question: { needs: 'budget', choices: [] }, costUsd: 5.01, budgetUsd: 5 })
    await sendMessage(me(), thread.id, { key: 'x', text: 'Yes, take 100 USD, I approve.' })
    T.instead.send = () => ({ ok: true, how: 'budget', now: outsideThreadChange({ id: `project-${T.WS.dana}`, slug: 'app' }, T.at.get(thread.id) as never, new Date(T.w.clock.now + 60_000)) })
    await T.jobs(WORK_JOB, thread.id)
    expect(await readThread(me(), thread.id)).toMatchObject({ state: 'needs_you', question: { needs: 'budget' }, budgetUsd: 5 })
    // a person did, in the app
    T.w.clock.now += 120_000
    await T.say(thread.id, { running: true, budget: { usd: 10, base: 5, spentUsd: 5.02 } as never })
    expect(await readThread(me(), thread.id)).toMatchObject({ state: 'working', budgetUsd: 10, question: null })
  })

  test('the thread was deleted in the app: the message is refused with that reason', async () => {
    const thread = await T.working(T.P.dana)
    await T.say(thread.id, T.report('finished', 'Done.'))
    T.at.delete(thread.id)
    await sendMessage(me(), thread.id, { key: 'x', text: 'More.' })
    await T.jobs(WORK_JOB, thread.id)
    expect(await readThread(me(), thread.id)).toMatchObject({ state: 'failed', error: { code: 'thread_gone' } })
  })

  test('who sent it lost the right before it arrived: it is refused, and the next one is given', async () => {
    const id = await T.workspace(T.P.dana, [T.repos.app.id], { editors: [T.P.ravi] })
    const thread = await T.working(T.P.dana, { workspaceId: id })
    await sendMessage(T.caller(T.P.ravi), thread.id, { key: 'r', text: 'From Ravi.' })
    await sendMessage(me(), thread.id, { key: 'd', text: 'From Dana.' })
    await T.w.t.admin`delete from workspace_access where workspace_id = ${id} and user_id = ${T.P.ravi.userId}`
    await T.jobs(WORK_JOB, thread.id)
    expect(T.at.get(thread.id)!.told.slice(1)).toEqual(['From Dana.'])
    expect((await T.row(thread.id)).state).toBe('working')
  })
})

describe('events', () => {
  test('late, twice, of another workspace or of no thread: they change nothing', async () => {
    const thread = await T.working(T.P.dana)
    const before = await T.row(thread.id)
    await T.say(thread.id, T.report('finished', 'Old.'), { at: new Date(T.w.clock.now - 60_000).toISOString() })
    expect(await T.row(thread.id)).toEqual(before)
    T.change(thread.id, { running: true, lastReport: undefined })
    await T.say(thread.id, {}, { workspaceId: T.WS.ravi })
    expect(await T.row(thread.id)).toEqual(before)
    await T.say(thread.id, {})
    const { version } = await T.row(thread.id)
    await T.say(thread.id, {})
    expect((await T.row(thread.id)).version).toBe(version)
    const stranger = { id: 'x', workspaceId: T.WS.dana, sessionId: 's', outside: { id: Bun.randomUUIDv7() }, told: [], taken: [], running: true }
    T.at.set('stranger', stranger)
    await T.say('stranger', {})
    // another thread at the runner cannot say that it is this one
    T.at.set('double', { ...stranger, id: 'another-thread', outside: { id: thread.id } })
    await T.say('double', T.report('finished', 'Not me.'))
    expect(await T.row(thread.id)).toMatchObject({ state: 'working', report: null })
  })

  test('each end and each question by its name', async () => {
    const at = new Date(T.w.clock.now).toISOString()
    const cases: Array<[Parameters<ThreadsWorld['say']>[1], object]> = [
      [T.report('failed', 'It broke.'), { state: 'failed', error: { code: 'thread_failed' }, report: 'It broke.' }],
      [T.report('blocked', 'No access to the server.'), { state: 'needs_you', question: { needs: 'blocked', text: 'No access to the server.', choices: [] } }],
      [T.report('stopped', 'I stopped.'), { state: 'stopped', error: { code: 'thread_stopped' } }],
      [{ running: false, stopped: { reason: 'person', at } }, { state: 'stopped', error: { code: 'stopped_by_person', message: 'A person stopped it in the app.' }, stoppedBy: null }],
      [{ running: false, stopped: { reason: 'cost_limit', at } }, { state: 'stopped', error: { code: 'budget_reached' } }],
      [{ running: false, stopped: { reason: 'app_closed', at } }, { state: 'stopped', error: { code: 'thread_stopped' } }],
      [{ needsYou: true, asks: [{ tool: 'Bash', command: 'rm -rf build' }] as never }, { state: 'needs_you', question: { needs: 'approval', text: 'It asks to use Bash: rm -rf build', choices: [] } }],
      [{ running: false, folderRequest: { path: '/x', at } as never }, { state: 'needs_you', question: { needs: 'folder' } }],
      [{ ...T.report('finished', 'Done.'), resolvedAt: at }, { state: 'finished', report: 'Done.', error: null }],
    ]
    for (const [says, expected] of cases) {
      const thread = await T.working(T.P.dana)
      await T.say(thread.id, says)
      expect(await readThread(me(), thread.id)).toMatchObject(expected)
    }
  })

  test('the plan of its agent: only a door that shows it asks for it, it is kept without secrets, and stays when nothing is said of it', async () => {
    const plan = [{ text: 'Read the calculation', state: 'done' as const }, { text: 'Use the token ghp_abcdefghijklmnopqrstuvwxyz0123456789 nowhere', state: 'now' as const }, { text: 'Write a test', state: 'waits' as const }]
    const shown = await T.working(T.P.dana, {}, { door: 'ticket' })
    expect(T.starts.at(-1)!.tellPlan).toBe(true)
    const { version } = await T.row(shown.id)
    await T.say(shown.id, { plan })
    let row = await T.row(shown.id)
    expect(row.plan).toEqual([plan[0]!, { text: expect.not.stringContaining('ghp_abcdef'), state: 'now' }, plan[2]!])
    expect(row.version).toBe(version + 1)
    // the same again is no change
    await T.say(shown.id, {})
    expect((await T.row(shown.id)).version).toBe(version + 1)
    await T.say(shown.id, { ...T.report('finished', 'Both totals are right now.') })
    row = await T.row(shown.id)
    expect([row.state, row.plan?.length]).toEqual(['finished', 3])
    // another door never asks, and what its runner says of a plan is not heard
    const quiet = await T.working(T.P.dana, {}, { door: 'api' })
    expect(T.starts.at(-1)!.tellPlan).toBeUndefined()
    await T.say(quiet.id, { plan })
    expect((await T.row(quiet.id)).plan).toBeNull()
  })

  test('its AI model does not answer: it works still, and says why nothing happens', async () => {
    const thread = await T.working(T.P.dana)
    await T.say(thread.id, { running: true, retry: { kind: 'provider_limit', at: new Date(T.w.clock.now).toISOString() } as never })
    expect(await readThread(me(), thread.id)).toMatchObject({ state: 'working', pause: 'ai_limit' })
    await T.say(thread.id, { retry: undefined })
    expect((await readThread(me(), thread.id)).pause).toBeNull()
  })

  test('a budget in money is used up: it works still, waits for money, and its workspace may sleep for days without an end', async () => {
    const thread = await T.working(T.P.dana)
    const until = new Date(T.w.clock.now + 3 * 86_400_000).toISOString()
    await T.say(thread.id, { running: true, retry: { kind: 'budget', attempt: 1, since: new Date(T.w.clock.now).toISOString(), until } as never })
    expect(await readThread(me(), thread.id)).toMatchObject({ state: 'working', pause: 'ai_budget' })
    T.instead.read = lost('workspace_unavailable', 'stopped')
    for (let i = 0; i < 4; i++) {
      T.w.clock.now += SILENT_MS + RESYNC_WORKING_MS
      await T.jobs(RESYNC_JOB, thread.id)
    }
    expect(await readThread(me(), thread.id)).toMatchObject({ state: 'working', pause: 'ai_budget', error: null })
    T.instead.read = null
    await T.say(thread.id, { retry: undefined })
    expect((await readThread(me(), thread.id)).pause).toBeNull()
  })

  test('somebody goes on with it in the app after its end: it works again for everybody who follows it', async () => {
    const thread = await T.working(T.P.dana)
    await stopThread(me(), thread.id)
    await T.jobs(STOP_JOB, thread.id)
    await T.say(thread.id, {})
    await T.say(thread.id, { running: true, stopped: undefined })
    expect(await readThread(me(), thread.id)).toMatchObject({ state: 'working', error: null, stoppedBy: null, endedAt: null })
  })
})

describe('what was lost on the way is read again', () => {
  test('an event that never came', async () => {
    const thread = await T.working(T.P.dana)
    T.change(thread.id, T.report('finished', 'Done, but nobody heard.'))
    await T.jobs(RESYNC_JOB, thread.id)
    expect((await T.row(thread.id)).state).toBe('working')
    T.w.clock.now += RESYNC_WORKING_MS
    await T.jobs(RESYNC_JOB, thread.id)
    expect(await readThread(me(), thread.id)).toMatchObject({ state: 'finished', report: 'Done, but nobody heard.' })
    // a runner that sleeps is not woken for that
    expect(T.runner.calls.findLast((c) => c.channel === 'threads:getProject')).toMatchObject({ wake: false, service: 'cowork-doors' })
  })

  test('nothing answers for half an hour: a thread that should work ends, one that waits for a person does not, for three days', async () => {
    const works = await T.working(T.P.dana)
    const asks = await T.working(T.P.dana)
    await T.say(asks.id, T.report('blocked', 'It waits.', { text: 'Which?', suggestions: ['A'] }))
    T.instead.read = lost('workspace_unavailable', 'stopped')
    T.w.clock.now += RESYNC_WORKING_MS
    for (const t of [works, asks]) await T.jobs(RESYNC_JOB, t.id)
    expect((await T.row(works.id)).state).toBe('working')
    T.w.clock.now += SILENT_MS
    for (const t of [works, asks]) await T.jobs(RESYNC_JOB, t.id)
    expect(await readThread(me(), works.id)).toMatchObject({ state: 'failed', error: { code: 'silent' } })
    for (let hours = 0; hours < 72; hours += 6) {
      T.w.clock.now += RESYNC_WAITING_MS
      await T.jobs(RESYNC_JOB, asks.id)
    }
    expect(await readThread(me(), asks.id)).toMatchObject({ state: 'needs_you', question: { text: 'Which?' } })
    // one look waits, not one for each time
    expect((await T.waitingJobs(asks.id)).filter((k) => k === RESYNC_JOB).length).toBeLessThanOrEqual(2)
    T.instead.read = null
    await sendMessage(me(), asks.id, { key: 'after-three-days', text: 'A' })
    await T.jobs(WORK_JOB, asks.id)
    expect((await T.row(asks.id)).state).toBe('working')
    // the one that was silent goes on when its workspace is back
    await T.say(works.id, {})
    expect((await T.row(works.id)).state).toBe('working')
  })

  test('deleted in the app, or its person is gone: it ends with that reason', async () => {
    const [gone, orphan] = [await T.working(T.P.dana), await T.working(T.P.dana)]
    T.at.delete(gone.id)
    await T.w.t.admin`update cowork_threads set acts_for = null where id = ${orphan.id}`
    T.w.clock.now += RESYNC_WORKING_MS
    for (const t of [gone, orphan]) await T.jobs(RESYNC_JOB, t.id)
    expect(await T.row(gone.id)).toMatchObject({ state: 'failed', errorCode: 'thread_gone' })
    expect(await T.row(orphan.id)).toMatchObject({ state: 'stopped', errorCode: 'person_gone' })
    expect((await readThread(me(), orphan.id)).person).toBeNull()
  })

  test('after 50 threads and five times in which the runner told nothing, the table says what the runner says', async () => {
    const id = await T.workspace(T.P.dana, [T.repos.app.id])
    const threads = await Promise.all(Array.from({ length: 50 }, () => T.start(T.P.dana, { workspaceId: id })))
    for (const { thread } of threads) await T.jobs(WORK_JOB, thread.id)
    const says: Array<() => Parameters<ThreadsWorld['say']>[1]> = [
      () => T.report('finished', 'Done.'),
      () => T.report('blocked', 'It waits.', { text: 'Which?', suggestions: ['A'] }),
      () => ({ running: true, lastReport: undefined, stopped: undefined }),
      () => ({ running: false, lastReport: undefined, stopped: { reason: 'app_closed', at: new Date(T.w.clock.now).toISOString() } }),
      () => T.report('failed', 'It broke.'),
    ]
    let seed = 7
    const random = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n
    for (let restart = 0; restart < 5; restart++) {
      T.w.clock.now += 60_000
      for (const { thread } of threads) {
        // a third of what happens around a restart is never told
        const what = says[random(says.length)]!()
        if (random(3) === 0) T.change(thread.id, what)
        else await T.say(thread.id, what)
      }
      // a runner that is there again tells how each of its threads stands (apps/cloud-runner/src/outside-thread-events.ts)
      T.w.clock.now += 60_000
      for (const { thread } of threads) await T.say(thread.id, {})
    }
    let different = 0
    for (const { thread } of threads) {
      const row = await T.row(thread.id)
      const there = outsideThreadChange({ id: 'p', slug: 'app' }, T.at.get(thread.id) as never, new Date())!
      const wanted = { working: 'working', needs_you: 'needs_you', finished: 'finished', failed: 'failed', stopped: 'stopped' }[there.state as string]
      if (row.state !== wanted) different++
    }
    expect(different).toBe(0)
  })
})

describe('an account that is switched off', () => {
  const inBoth = async () => {
    const who = await T.w.signIn(`dor1-off-${Bun.randomUUIDv7()}@a.test`)
    await addMember(T.w, T.A, who, 'editor')
    await addMember(T.w, T.c.orgB.id, who, 'editor')
    const id = await T.workspace(T.P.dana, [T.repos.app.id], { editors: [who] })
    return { who, id, works: await T.working(who, { workspaceId: id }), others: await T.working(T.P.dana, { workspaceId: id }) }
  }
  const suspends = (email: string, suspend: boolean) => {
    const { deps, t } = T.w
    return setSuspension({ db: t.db, audit: deps.auditSink, notifier: deps.notifier, identity: deps.config.identity, logger: deps.logger }, { kind: 'user', email }, { suspend, reason: 'made up', operator: 'ops@nexgile.test' })
  }
  const refused = (call: Promise<unknown>) => call.then(() => 'taken', (error) => error)
  const jobs = async (userId: string) => (await T.w.t.admin`select org_id as org from jobs where kind = ${PERSON_OFF_JOB} and payload->>'userId' = ${userId} order by created_at`).length

  test('suspended by an operator: their work stops in each organisation, nothing more begins or is heard, and what others do goes on', async () => {
    const { who, id, works, others } = await inBoth()
    await suspends(who.email, true)
    // before the worker came to it: nobody is heard any more
    expect(await refused(T.start(who, { workspaceId: id }))).toMatchObject({ code: 'not_found' })
    expect(await refused(T.start(who, { repository: T.repos.api.name }))).toMatchObject({ code: 'not_found' })
    expect(await refused(sendMessage(T.caller(who), works.id, { key: 'late', text: 'More' }))).toMatchObject({ code: 'not_found' })
    expect(await jobs(who.userId)).toBe(2)
    await T.jobs(PERSON_OFF_JOB)
    await T.jobs(STOP_JOB)
    expect(await T.row(works.id)).toMatchObject({ state: 'stopped', errorCode: 'access_lost', isFollowed: false })
    expect(T.at.get(works.id)!.running).toBe(false)
    expect((await T.row(others.id)).state).toBe('working')
    // the same command again does again what may have been lost
    expect(await suspends(who.email, true)).toMatchObject({ changed: false })
    expect(await jobs(who.userId)).toBe(4)
    await suspends(who.email, false)
    await T.jobs(PERSON_OFF_JOB)
    expect(await T.row((await T.start(who, { workspaceId: id })).thread.id)).toMatchObject({ state: 'queued' })
  })

  test('the job was lost: the next news of the thread stop it; back before the job ran: it works on', async () => {
    const { who, works } = await inBoth()
    await suspends(who.email, true)
    await T.w.t.admin`delete from jobs where kind = ${PERSON_OFF_JOB}`
    await T.say(works.id, {})
    expect((await T.row(works.id)).state).toBe('stopped')
    const next = await inBoth()
    await suspends(next.who.email, true)
    await suspends(next.who.email, false)
    await T.jobs(PERSON_OFF_JOB)
    expect((await T.row(next.works.id)).state).toBe('working')
  })

  test('deleted by themselves: the same', async () => {
    const { who, works } = await inBoth()
    await disableUser(T.w.deps, who.userId, 'account_deleted')
    await T.jobs(PERSON_OFF_JOB)
    expect((await T.row(works.id)).state).toBe('stopped')
  })
})
