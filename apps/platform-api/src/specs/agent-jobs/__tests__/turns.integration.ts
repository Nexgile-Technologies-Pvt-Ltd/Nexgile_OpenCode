/**
 * DPH-5 on PostgreSQL: an agent job that asks its agent several times (turns.ts), with a kind of these tests and a runner that a script speaks
 * for. One job to everybody else (one cost that adds up, one Stop, one end), the turns side by side and never more than its money and time
 * allow, a turn that fails, a runner that is away, the switch, a deployment in the middle, and an instance that is killed.
 * Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue } from '@nexgile/db'
import { SPEC_AGENT_CHAT_NO_ROOM } from '@nexgile/shared/specs/agent-chat-runner'
import type { SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/spec-model'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { scriptedJobs, type ScriptedJobs } from '../../../../test/helpers/scripted-jobs.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { RunnerCallError } from '../../../modules/runners/call-runner.ts'
import { createProject, DEFAULT_SPECS_LIMITS } from '../../store.ts'
import { JobRegistry } from '../../../jobs/registry.ts'
import { agentJobWaitsIdle, handOnAgentJobs, killAgentJobWaitsForTests, registerAgentJobJobs, resetAgentJobShutdownForTests } from '../dispatcher.ts'
import { agentJobsEnv, cancelAgentJobWith, configureAgentJobs, createAgentJobWith, registerAgentJobKind, WATCHDOG_JOB, type AgentJobOutcome } from '../service.ts'
import { readJob, type AgentJobRow } from '../store.ts'
import { LEAST_MS, LOST_AT_MOST, ROOM_AT_MOST_MS, STILL_THERE_MS, TurnNotAnswered, TURNS_AT_ONCE, type JobTurns } from '../turns.ts'

setDefaultTimeout(60_000)

const KIND = 'turns_of_a_test'
const ENGINE_WS = 'engine-ws-scripted'
let w: OrgsWorld
let c: TwoOrgContext
let agent: ScriptedJobs
let editor: Person
let projectId = ''

/** What the kind does with its turns, and how the runner answers one (null: it works on). */
let converse: (turns: JobTurns) => Promise<AgentJobOutcome> = async () => ({ suggestionCount: 0, skippedCount: 0 })
let answer: (req: SpecAgentJobRequest) => Partial<SpecAgentJobResult> | null = () => ({ reply: 'ok' })
let begun: SpecAgentJobRequest[] = []
let stopped: string[] = []
/** What the runner says that a stopped turn had cost. */
let stopUsage: number | null = null
let isAway = 0
/** How often the runner has no memory for a turn. */
let noRoom = 0

const usage = (costUsd: number) => ({ model: 'fake-model', inputTokens: 100, outputTokens: 50, costUsd })
const push = (jobId: string, result: Partial<SpecAgentJobResult>) => agent.runner.push('specs:agentJobFinished', [ENGINE_WS, { jobId, sessionId: `s-${jobId}`, ok: true, usage: usage(0.01), ...result }])
const until = async (what: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 400; i++) {
    if (await what()) return
    await Bun.sleep(10)
  }
  throw new Error('it never came')
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'turns')
  editor = c.members.A.owner
  await shareAiConnection(w.app(), editor, c.orgA.id)
  agent = await scriptedJobs(w, () =>
    registerAgentJobKind({
      kind: KIND,
      authorize: async () => ({ specId: null, documentId: null, target: null, baseVersions: [] }),
      buildRequest: async () => ({ prompt: '', context: null, noFiles: true, thinking: 'off', converse: (turns) => converse(turns) }),
      onResult: async () => {
        throw new Error('never asked')
      },
    }),
  )
  agent.runner.onCall('specs:runAgentJob', (args) => {
    if (isAway-- > 0) throw new RunnerCallError('disconnected', 'away')
    if (noRoom-- > 0) throw new RunnerCallError('runner_error', SPEC_AGENT_CHAT_NO_ROOM, 'handler_error')
    const req = args[1] as SpecAgentJobRequest
    begun.push(req)
    const result = answer(req)
    if (result) setTimeout(() => push(req.jobId, result), 5)
    return { sessionId: `s-${req.jobId}` }
  })
  agent.runner.onCall('specs:cancelAgentJob', (args) => {
    stopped.push(args[1] as string)
    return { stopped: true, ...(stopUsage === null ? {} : { usage: usage(stopUsage) }) }
  })
  const ctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  projectId = (await w.t.db.withOrg(c.orgA.id, (tx) => createProject(tx, ctx, { userId: editor.userId, source: 'person' }, { name: 'Turns', key: 'TRN', description: '', visibility: 'private' }), { userId: editor.userId })).id
}, 120_000)

afterAll(async () => {
  resetAgentJobShutdownForTests()
  await agent?.close()
  await w?.close()
}, 60_000)

beforeEach(async () => {
  await agent.reset()
  begun = []
  stopped = []
  stopUsage = null
  isAway = 0
  noRoom = 0
  answer = () => ({ reply: 'ok' })
})

const inOrg = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(c.orgA.id, fn, { userId: editor.userId })
const job = (maxCostUsd = 1) => inOrg((tx) => createAgentJobWith(agentJobsEnv(), tx, { projectId, kind: KIND, requestedBy: editor.userId, source: 'person', maxCostUsd }))
const read = (id: string) => inOrg((tx) => readJob(tx, id)) as Promise<AgentJobRow>

describe('an agent job that asks several times (DPH-5)', () => {
  test('is one job: each question has an id of its own, and what the turns cost adds up', async () => {
    const heard: string[] = []
    answer = (req) => ({ reply: `to ${req.prompt}`, usage: usage(0.03) })
    converse = async ({ ask }) => {
      heard.push(await ask('one'))
      heard.push(...(await Promise.all([ask('two'), ask('three')])))
      return { suggestionCount: 4, skippedCount: 1 }
    }
    const { id } = await job()
    await agent.settle()
    expect(heard).toEqual(['to one', 'to two', 'to three'])
    expect(await read(id)).toMatchObject({ status: 'succeeded', suggestionCount: 4, skippedCount: 1, costUsd: 0.09, inputTokens: 300, outputTokens: 150, model: 'fake-model' })
    expect(new Set(begun.map((r) => r.jobId)).size).toBe(3)
    for (const r of begun) {
      expect(r.jobId).toMatch(new RegExp(`^${id}-[0-9a-f]{8}-\\d+$`))
      expect(r.jobId.length).toBeLessThanOrEqual(100)
      // a turn without a tool: no folder, no checkout, no server
      expect(Object.keys(r).filter((k) => k === 'mcp' || k === 'workingDirectory' || k === 'checkout')).toEqual([])
      expect(r.thinking).toBe('off')
    }
    expect(stopped).toEqual([])
  })

  test(`at most ${TURNS_AT_ONCE} turns run at once, and all together never cost more than the job may`, async () => {
    const waiting: string[] = []
    answer = (req) => (waiting.push(req.jobId), null)
    converse = async ({ ask }) => {
      await Promise.all(Array.from({ length: 7 }, (_, i) => ask(`q${i}`)))
      return { suggestionCount: 0, skippedCount: 0 }
    }
    const { id } = await job(0.4)
    const settled = agent.settle()
    await until(() => waiting.length === TURNS_AT_ONCE)
    await Bun.sleep(50)
    expect(begun).toHaveLength(TURNS_AT_ONCE)
    expect(begun.map((r) => r.maxCostUsd)).toEqual([0.1, 0.1, 0.1, 0.1])
    for (let n = 0; n < 7; n++) {
      await until(() => waiting.length > n)
      push(waiting[n]!, { reply: 'ok', usage: usage(0.05) })
      // what is given to the turns that run and what is spent stay within the job's money
      await Bun.sleep(30)
      const running = begun.slice(n + 1)
      expect(running.reduce((sum, r) => sum + r.maxCostUsd, 0) + (n + 1) * 0.05).toBeLessThanOrEqual(0.4001)
    }
    await settled
    expect(await read(id)).toMatchObject({ status: 'succeeded', costUsd: 0.35 })
  })

  test('without money or time left a question is not asked, and the job decides what that means', async () => {
    answer = () => ({ reply: 'ok', usage: usage(0.05) })
    const problems: string[] = []
    converse = async ({ ask }) => {
      await ask('one')
      await ask('two').catch((err: unknown) => problems.push(err instanceof TurnNotAnswered ? err.problem : 'other'))
      return { suggestionCount: 1, skippedCount: 0 }
    }
    const { id } = await job(0.05)
    await agent.settle()
    expect(problems).toEqual(['cost_limit'])
    expect(begun).toHaveLength(1)
    expect(await read(id)).toMatchObject({ status: 'succeeded', suggestionCount: 1, costUsd: 0.05 })

    const env = agentJobsEnv()
    configureAgentJobs({ ...env, config: { ...env.config, jobTimeoutMs: 5_000 } })
    try {
      converse = async ({ ask }) => ({ suggestionCount: (await ask('one')).length, skippedCount: 0 })
      const late = await job()
      await agent.settle()
      expect(await read(late.id)).toMatchObject({ status: 'failed', errorCode: 'timeout', costUsd: null })
      expect(begun).toHaveLength(1)
    } finally {
      configureAgentJobs(env)
    }
  })

  test('a turn that fails says so to the job; one that nobody catches ends it with its code', async () => {
    answer = (req) => (req.prompt === 'bad' ? { ok: false, error: 'cost_limit', usage: usage(0.02) } : { reply: 'ok', usage: usage(0.01) })
    converse = async ({ ask }) => {
      const all = await Promise.allSettled([ask('good'), ask('bad'), ask('good')])
      return { suggestionCount: all.filter((a) => a.status === 'fulfilled').length, skippedCount: all.filter((a) => a.status === 'rejected').length }
    }
    const caught = await job()
    await agent.settle()
    expect(await read(caught.id)).toMatchObject({ status: 'succeeded', suggestionCount: 2, skippedCount: 1, costUsd: 0.04 })
    converse = async ({ ask }) => ({ suggestionCount: (await ask('bad')).length, skippedCount: 0 })
    const let_through = await job()
    await agent.settle()
    expect(await read(let_through.id)).toMatchObject({ status: 'failed', errorCode: 'cost_limit', costUsd: 0.02 })
    converse = async () => {
      throw new TypeError('a mistake of the kind')
    }
    const broken = await job()
    await agent.settle()
    expect(await read(broken.id)).toMatchObject({ status: 'failed', errorCode: 'lost', errorDetail: 'wait:TypeError' })
  })

  test('the turns that still run are stopped when the job is over without them, and what they cost counts', async () => {
    stopUsage = 0.004
    answer = (req) => (req.prompt === 'slow' ? null : { ok: false, error: 'turn_failed', usage: usage(0.01) })
    converse = async ({ ask }) => {
      await Promise.all([ask('slow'), ask('bad')])
      return { suggestionCount: 0, skippedCount: 0 }
    }
    const { id } = await job()
    await agent.settle()
    await until(() => stopped.length === 1)
    await Bun.sleep(50)
    expect(stopped).toEqual([begun.find((r) => r.prompt === 'slow')!.jobId])
    expect(await read(id)).toMatchObject({ status: 'failed', errorCode: 'turn_failed', costUsd: 0.014 })
  })

  test('Stop ends every turn, asks nothing more and writes nothing', async () => {
    stopUsage = 0.01
    answer = () => null
    const ended: string[] = []
    converse = async ({ ask }) => {
      const asks = ['one', 'two', 'three', 'four', 'five'].map((q) => ask(q).catch((err: Error) => (ended.push(err.name), Promise.reject(err))))
      await Promise.all(asks)
      ended.push('went on')
      return { suggestionCount: 9, skippedCount: 0 }
    }
    const { id } = await job()
    const settled = agent.settle()
    await until(() => begun.length === TURNS_AT_ONCE)
    await inOrg((tx) => cancelAgentJobWith(agentJobsEnv(), tx, id, { userId: editor.userId }))
    await settled
    await until(() => stopped.length === TURNS_AT_ONCE)
    await Bun.sleep(50)
    expect(ended).toEqual(Array(5).fill('TurnsOver'))
    expect(begun).toHaveLength(TURNS_AT_ONCE)
    expect(await read(id)).toMatchObject({ status: 'canceled', errorCode: 'canceled', suggestionCount: 0, costUsd: 0.04 })
  })

  test('the switch of the agent jobs goes off: the job ends feature_disabled', async () => {
    answer = () => null
    converse = async ({ ask }) => ({ suggestionCount: (await ask('one')).length, skippedCount: 0 })
    const { id } = await job()
    const settled = agent.settle()
    await until(() => begun.length === 1)
    agent.isOn = false
    await settled
    expect(await read(id)).toMatchObject({ status: 'canceled', errorCode: 'feature_disabled' })
    expect(stopped).toHaveLength(1)
  })

  test('a runner that is away for a moment is asked again under the same id; one that stays away ends the question', async () => {
    isAway = 2
    converse = async ({ ask }) => ({ suggestionCount: (await ask('one')).length, skippedCount: 0 })
    const back = await job()
    await agent.settle()
    expect(await read(back.id)).toMatchObject({ status: 'succeeded', suggestionCount: 2 })
    isAway = 3
    const gone = await job()
    await agent.settle()
    expect(await read(gone.id)).toMatchObject({ status: 'failed', errorCode: 'runner_unavailable' })
    // and so does a connection that is lost while an answer is awaited
    isAway = 0
    answer = () => null
    const lost = await job()
    const settled = agent.settle()
    await until(() => begun.length === 2)
    agent.runner.end('specs:agentJobFinished')
    await settled
    expect(await read(lost.id)).toMatchObject({ status: 'failed', errorCode: 'runner_unavailable', errorDetail: 'subscription_lost' })
  })

  test('WLK-1: while other turns take the memory of the runner a question waits for its room, and is not given up as one without an answer', async () => {
    noRoom = 7
    converse = async ({ ask }) => ({ suggestionCount: (await Promise.all(['one', 'two', 'three'].map(ask))).length, skippedCount: 0 })
    const waited = await job()
    await agent.settle()
    expect(await read(waited.id)).toMatchObject({ status: 'succeeded', suggestionCount: 3 })
    expect(new Set(begun.map((r) => r.jobId)).size).toBe(3)

    // one with a time of its own is given up at that time, and nobody asks for it any more
    noRoom = 1_000
    let problem: unknown = null
    converse = async ({ askOne }) => {
      problem = await askOne({ prompt: 'soon', timeoutMs: 30 }).catch((err: unknown) => err)
      return { suggestionCount: 0, skippedCount: 0 }
    }
    const late = await job()
    await agent.settle()
    expect(problem).toMatchObject({ problem: 'timeout' })
    expect(await read(late.id)).toMatchObject({ status: 'succeeded' })
    const left = noRoom
    await Bun.sleep(100)
    expect(noRoom).toBe(left)
  })

  test('WLK-1: the time in which a question waits for the memory of the runner is not time of the job, whose next questions are asked all the same', async () => {
    const env = agentJobsEnv()
    const timeoutMs = LEAST_MS + 400
    configureAgentJobs({ ...env, config: { ...env.config, jobTimeoutMs: timeoutMs } })
    try {
      // the runner says no for longer than the job had left: 3 questions beside each other, which wait together, and one after them
      const from = Date.now()
      const isFull = () => Date.now() - from < 1_200
      answer = () => ({ reply: 'ok' })
      converse = async ({ ask }) => {
        noRoom = Number.POSITIVE_INFINITY
        const opens = setInterval(() => { if (!isFull()) noRoom = 0 }, 10)
        try {
          await Promise.all(['one', 'two', 'three'].map(ask))
          return { suggestionCount: (await ask('four')).length, skippedCount: 0 }
        } finally {
          clearInterval(opens)
        }
      }
      const { id } = await job()
      await agent.settle()
      expect(Date.now() - from).toBeGreaterThan(1_200)
      expect(await read(id)).toMatchObject({ status: 'succeeded', suggestionCount: 2 })
      expect(begun.map((r) => r.prompt).sort()).toEqual(['four', 'one', 'three', 'two'])
      // and each has the time to answer that it would have had without the wait
      for (const r of begun) expect(r.timeoutMs).toBeGreaterThan(LEAST_MS)
      for (const r of begun) expect(r.timeoutMs).toBeLessThanOrEqual(timeoutMs)
    } finally {
      configureAgentJobs(env)
    }
  })

  test('a deployment in the middle: the turns stop, the job is queued again and begins anew with what it had spent', async () => {
    const stored: string[] = []
    answer = (req) => (req.prompt === 'two' && begun.filter((r) => r.prompt === 'two').length === 1 ? null : { reply: 'ok', usage: usage(0.05) })
    converse = async ({ ask }) => {
      for (const q of ['one', 'two', 'three'].filter((q) => !stored.includes(q))) {
        await ask(q)
        stored.push(q)
      }
      return { suggestionCount: stored.length, skippedCount: 0 }
    }
    const { id } = await job(0.2)
    const settled = agent.settle()
    await until(() => begun.some((r) => r.prompt === 'two'))
    await handOnAgentJobs()
    await agentJobWaitsIdle()
    const handed = await read(id)
    expect(['queued', 'dispatched', 'running']).toContain(handed.status)
    expect(handed).toMatchObject({ finishedAt: null, costUsd: 0.05 })
    expect(stopped).toEqual([begun.find((r) => r.prompt === 'two')!.jobId])
    resetAgentJobShutdownForTests()
    await settled
    await agent.settle()
    expect(await read(id)).toMatchObject({ status: 'succeeded', suggestionCount: 3, costUsd: 0.15 })
    // the next instance asks under other ids, so that no answer of before is taken for its own
    const twos = begun.filter((r) => r.prompt === 'two').map((r) => r.jobId)
    expect(twos).toHaveLength(2)
    expect(new Set(twos).size).toBe(2)
    // 0.15 was left of 0.2
    expect(begun.at(-2)!.maxCostUsd).toBeCloseTo(0.15 / TURNS_AT_ONCE, 3)
  })

  /** The watchdogs that look whether an instance is still there, the last one last. */
  const watchdogs = async (id: string) => (await w.t.admin`select id, payload, dedupe_key as "key", run_at as "runAt", status from jobs where kind = ${WATCHDOG_JOB} and payload ->> 'jobId' = ${id} and payload ? 'turns' order by created_at, id`) as Array<{ id: string; payload: Record<string, unknown>; key: string; runAt: Date; status: string }>
  const registry = new JobRegistry()
  registerAgentJobJobs(registry)
  const comes = async ({ id, payload }: { id: string; payload: Record<string, unknown> }) => {
    const { logger: log, db } = agentJobsEnv()
    await registry.get(WATCHDOG_JOB)!.handler(payload, { jobId: id, kind: WATCHDOG_JOB, orgId: c.orgA.id, attempt: 1, maxAttempts: 3, log, signal: new AbortController().signal, db, queue: createJobQueue(db), now: () => new Date(w.clock.now) })
  }

  test('its instance is killed: two minutes later the next one goes on with what is stored; killed every time, the job ends', async () => {
    const stored: string[] = []
    answer = (req) => (req.prompt === 'two' && begun.filter((r) => r.prompt === 'two').length === 1 ? null : { reply: 'ok', usage: usage(0.05) })
    converse = async ({ ask }) => {
      for (const q of ['one', 'two', 'three'].filter((q) => !stored.includes(q))) {
        await ask(q)
        stored.push(q)
      }
      return { suggestionCount: stored.length, skippedCount: 0 }
    }
    const { id } = await job()
    const settled = agent.settle()
    await until(() => begun.some((r) => r.prompt === 'two'))
    await killAgentJobWaitsForTests()
    await settled
    expect(await read(id)).toMatchObject({ status: 'running', costUsd: 0.05 })
    const [first] = await watchdogs(id)
    expect(first!.runAt.getTime()).toBe(w.clock.now + STILL_THERE_MS)
    w.clock.now += STILL_THERE_MS
    await comes(first!)
    expect(await read(id)).toMatchObject({ status: 'queued', startedAt: null, finishedAt: null })
    // a watchdog of the instance that is gone says nothing about the next one
    answer = () => null
    const again = agent.settle()
    await until(() => begun.filter((r) => r.prompt === 'two').length === 2)
    await comes(first!)
    expect(await read(id)).toMatchObject({ status: 'running' })
    push(begun.at(-1)!.jobId, { reply: 'ok', usage: usage(0.05) })
    await until(() => begun.at(-1)!.prompt === 'three')
    push(begun.at(-1)!.jobId, { reply: 'ok', usage: usage(0.05) })
    await again
    expect(begun.map((r) => r.prompt)).toEqual(['one', 'two', 'two', 'three'])
    expect(await read(id)).toMatchObject({ status: 'succeeded', suggestionCount: 3, costUsd: 0.15 })

    converse = async ({ ask }) => ({ suggestionCount: (await ask('it takes the server down')).length, skippedCount: 0 })
    answer = () => null
    begun = []
    const bad = await job()
    for (let n = 1; n <= LOST_AT_MOST + 1; n++) {
      const turn = agent.settle()
      await until(() => begun.length === n)
      await killAgentJobWaitsForTests()
      await turn
      w.clock.now += STILL_THERE_MS
      const all = await watchdogs(bad.id)
      expect(all).toHaveLength(n)
      await comes(all.at(-1)!)
    }
    expect(await read(bad.id)).toMatchObject({ status: 'failed', errorCode: 'lost', errorDetail: 'every_time' })
  })

  test('an instance that works puts its watchdog off; one that was silent for too long hears that another one goes on, and stops', async () => {
    const env = agentJobsEnv()
    configureAgentJobs({ ...env, stillThereMs: 200 })
    try {
      answer = () => null
      converse = async ({ ask }) => ({ suggestionCount: (await ask('long')).length, skippedCount: 0 })
      const { id } = await job()
      const settled = agent.settle()
      // it says so beside the first question, not before it
      await until(async () => begun.length === 1 && (await watchdogs(id)).length === 1)
      const [before] = await watchdogs(id)
      w.clock.now += 60_000
      await Bun.sleep(150)
      const [after] = await watchdogs(id)
      expect([after!.id, after!.runAt.getTime()]).toEqual([before!.id, w.clock.now + 200])
      expect(await read(id)).toMatchObject({ status: 'running' })
      // as if the database had not answered this instance for a while
      await comes(after!)
      await until(() => stopped.length === 1)
      expect(stopped).toEqual([begun[0]!.jobId])
      expect(await read(id)).toMatchObject({ finishedAt: null })
      await until(() => begun.length === 2)
      push(begun[1]!.jobId, { reply: 'ok' })
      await settled
      expect(await read(id)).toMatchObject({ status: 'succeeded', suggestionCount: 2 })
      expect((await watchdogs(id)).map((d) => d.payload.lost)).toEqual([0, 1])
    } finally {
      configureAgentJobs(env)
    }
  })

  test('WLK-1: the watchdog of the job knows that its questions may have waited for their room', async () => {
    const { config } = agentJobsEnv()
    answer = () => null
    converse = async ({ ask }) => ({ suggestionCount: (await ask('long')).length, skippedCount: 0 })
    const { id } = await job()
    const settled = agent.settle()
    await until(() => begun.length === 1)
    const ofJob = async () => comes({ id, payload: { jobId: id, deadline: 0 } })
    w.clock.now += config.jobTimeoutMs + 2 * 60_000
    await ofJob()
    expect(await read(id)).toMatchObject({ status: 'running', finishedAt: null })
    w.clock.now += ROOM_AT_MOST_MS
    await ofJob()
    expect(await read(id)).toMatchObject({ status: 'failed', errorCode: 'lost' })
    await settled
  })
})
