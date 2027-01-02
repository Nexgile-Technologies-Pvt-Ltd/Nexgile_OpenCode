/**
 * DPH-5: an agent job that asks its agent several times (`AgentJobRequestPlan.converse`), for work whose next question depends on the answer
 * before it. To everybody else it is one job: one place among those that work at once, one count in the day, one cost, one Stop.
 *
 * - Each question is a turn of its own at the runner (`specs:runAgentJob`), under an id of its own, `<job>-<try>-<n>`: a session without a tool
 *   and without the words of the question before. `TURNS_AT_ONCE` of them run beside each other.
 * - What a turn cost is added to the job when it is known, so that a stopped job does not hide it; of a lost instance only the turns that ran
 *   in that moment are not counted. A turn gets what is left
 *   of the job's money and time; without any, the question is not asked (`TurnNotAnswered`).
 * - When the job is over (stopped, the switch went off) or another instance goes on with it, the turns that run are stopped and every question
 *   ends in `TurnsOver`. What is finished by then must be stored already: the next instance begins `converse` anew.
 * - A runner whose memory is taken by other turns begins none. That is no answer: the question waits for its room, as an answer in a chat does.
 *   That wait is not time of the job ({@link ROOM_AT_MOST_MS}): three agents that write take the room of the check of what they wrote, and a
 *   check that waited its ten minutes away had closed no gap.
 * - NXT-2: a question may name its own model and its own time (`askOne`). One that is silent past its time is given up alone; the others go on.
 * - The instance that works on the job has a watchdog of its own, which it puts off again and again ({@link signOfLife}). When it is gone
 *   without a word (killed, no memory left), that comes after `STILL_THERE_MS` and gives the job to the next instance, `LOST_AT_MOST` times.
 */
import { createJobQueue } from '@nexgile/db'
import { SPEC_AGENT_CHAT_NO_ROOM } from '@nexgile/shared/specs/agent-chat-runner'
import type { SpecAgentJobResult, SpecAgentJobStop, SpecAgentThinking } from '@nexgile/spec-model'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import type { NamedModel } from '../agent-chat/models.ts'
import { turnUsage, WATCHDOG_JOB, type AgentJobOutcome, type AgentJobsEnv, type FinishInput } from './service.ts'
import type { AgentJobRow } from './store.ts'
import { jobWatch } from './watch.ts'

export const TURNS_AT_ONCE = 4
/** How often a question is put to a runner that is not reached, and how long after. The same id again never asks twice. */
const TRIES = 3
const TRY_AGAIN_MS = 3_000
/** With less than this a turn does not begin: it would end without an answer, and cost what it cost. */
const LEAST_USD = 0.002
export const LEAST_MS = 10_000
/** The time in which questions wait for the runner's memory does not count for the job, up to so much in all: something that never gives it back must not hold the job for ever. */
export const ROOM_AT_MOST_MS = 20 * 60_000
/** An instance that gave no sign of life for this long is gone. The database may be away for a minute without that. */
export const STILL_THERE_MS = 120_000
/** Whoever takes the instance down each time is not tried for ever. */
export const LOST_AT_MOST = 3
/** The runner ends a turn at its time; one that says nothing this long after that is given up. */
const LATE_MS = 30_000
/** The same for a question with a time of its own. */
const SILENT_MS = 5_000

export type TurnProblem = 'cost_limit' | 'timeout' | 'turn_failed' | 'runner_unavailable'

/** This question has no answer; the job goes on, and may ask others. */
export class TurnNotAnswered extends Error {
  constructor(
    readonly problem: TurnProblem,
    readonly detail: string | null = null,
    /** What it cost all the same. */
    readonly costUsd = 0,
  ) {
    super(`turn not answered: ${problem}`)
    this.name = 'TurnNotAnswered'
  }
}

/** Nobody waits for the job here any more: nothing is asked and nothing written. */
export class TurnsOver extends Error {
  constructor() {
    super('the job is over')
    this.name = 'TurnsOver'
  }
}

export interface OneQuestion {
  prompt: string
  /** Absent: the job's own. */
  model?: NamedModel | undefined
  thinking?: SpecAgentThinking | undefined
  /** At most what is left of the job's time. */
  timeoutMs?: number | undefined
  /** Nobody waits for this answer any more: it is stopped, and ends like one that took too long. */
  signal?: AbortSignal | undefined
}

export interface OneReply {
  reply: string
  costUsd: number
  /** As the runner names it. */
  model: string | null
}

export interface JobTurns {
  /** The agent's answer. Rejects with {@link TurnNotAnswered} or {@link TurnsOver}. */
  ask(prompt: string): Promise<string>
  /** The same with what it took. */
  askOne(question: OneQuestion): Promise<OneReply>
}

/** The runner, for the turns of one job. */
export interface TurnRunner {
  /** `specs:runAgentJob` for this turn; the session. */
  begin(turn: { jobId: string; prompt: string; maxCostUsd: number; timeoutMs: number; thinking?: SpecAgentThinking } & Partial<NamedModel>): Promise<unknown>
  /** `specs:cancelAgentJob`. */
  stop(turnId: string): Promise<Partial<SpecAgentJobStop> | null>
  /** The pushes of the runner, as results. */
  results: AsyncIterator<SpecAgentJobResult | null>
}

/** The job as the instance holds it (dispatcher.ts). */
export interface TurnsHold {
  answered: boolean
  handedOn: boolean
  abort: AbortController
}

interface Waiting {
  answer(result: SpecAgentJobResult): void
  fail(error: Error): void
}

const roundUsd = (n: number) => Math.round(n * 10_000) / 10_000

/** Adds what a turn cost to its job, whether that has ended or not. */
export async function addJobUsage(env: Pick<AgentJobsEnv, 'db' | 'logger'>, job: Pick<AgentJobRow, 'id' | 'orgId'>, usage: NonNullable<FinishInput['usage']>): Promise<void> {
  const count = (n: number) => Math.max(0, Math.round(n))
  try {
    await env.db.withOrg(
      job.orgId,
      (tx) => tx.named('specs.agent_jobs.add_usage')`
        update agent_jobs set model = coalesce(model, ${usage.model ? usage.model.replace(/[^A-Za-z0-9_.:/ -]/g, '_').slice(0, 200) : null}),
          input_tokens = coalesce(input_tokens, 0) + ${count(usage.inputTokens)}::int, output_tokens = coalesce(output_tokens, 0) + ${count(usage.outputTokens)}::int,
          cost_usd = coalesce(cost_usd, 0) + ${roundUsd(Math.max(0, usage.costUsd))}::numeric
        where id = ${job.id} and org_id = ${tx.orgId}`,
      { name: 'specs.agent_jobs.add_usage' },
    )
  } catch (err) {
    env.logger.warn('Agent job: what a turn cost could not be written down', { event: 'specs.agent_job.usage_lost', job_id: job.id, org_id: job.orgId, cost_usd: usage.costUsd, error: err instanceof Error ? err.name : 'error' })
  }
}

/**
 * Says at once and then every quarter of the time that this instance is still there, until it is told to end. `lost`: how often the job was
 * lost before. `mark` tells this wait from the ones before and after it: the session of a job that asks several times, and the start of any
 * other one, whose next instance joins the same session.
 */
export function signOfLife(env: Pick<AgentJobsEnv, 'db' | 'logger' | 'now' | 'stillThereMs'>, job: Pick<AgentJobRow, 'id' | 'orgId'>, { mark, lost }: { mark: { turns: string } | { since: string }; lost: number }): () => void {
  const ms = env.stillThereMs ?? STILL_THERE_MS
  const queue = createJobQueue(env.db)
  const dedupeKey = `agent-job-watchdog:${job.id}:${'turns' in mark ? mark.turns : mark.since}`
  let isWatched = false
  let isOver = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const say = async () => {
    try {
      const runAt = new Date(env.now() + ms)
      await env.db.withOrg(job.orgId, async (tx) => void (isWatched ? await queue.putOff(dedupeKey, runAt, tx) : await queue.enqueue({ kind: WATCHDOG_JOB, payload: { jobId: job.id, ...mark, lost }, dedupeKey, maxAttempts: 3, runAt }, tx)), { name: 'specs.agent_jobs.sign_of_life' })
      isWatched = true
    } catch (err) {
      // the next one is soon; when the database stays away, another instance goes on, and this one hears of it (`jobWatch`)
      env.logger.warn('Agent job: its instance could not say that it is still there', { event: 'specs.agent_job.sign_of_life_failed', job_id: job.id, org_id: job.orgId, error: err instanceof Error ? err.name : 'error' })
    }
    if (!isOver) timer = setTimeout(() => void say(), ms / 4)
  }
  void say()
  return () => {
    isOver = true
    clearTimeout(timer)
  }
}

const PROBLEMS: Readonly<Record<string, TurnProblem>> = { cost_limit: 'cost_limit', timeout: 'timeout' }

/** How the job ends, or null when that is somebody else's: it ended already, or another instance goes on with it. */
export async function runTurns(env: AgentJobsEnv, job: AgentJobRow, runner: TurnRunner, hold: TurnsHold, converse: (turns: JobTurns) => Promise<AgentJobOutcome>): Promise<{ outcome: AgentJobOutcome } | { end: FinishInput } | null> {
  const attempt = crypto.randomUUID().slice(0, 8)
  const begunAt = Date.now()
  const running = new Map<string, Waiting & { mostUsd: number }>()
  const line: Array<() => void> = []
  // `converse` begins anew after a restart: the turns of the instance before count
  const state: { taken: number; asked: number; spentUsd: number; over: Error | null; end: FinishInput | null; isDone: boolean } = { taken: 0, asked: 0, spentUsd: job.costUsd ?? 0, over: null, end: null, isDone: false }

  /** Questions that wait for their room now, since when, and how long somebody waited before. */
  const room = { waiting: 0, since: 0, beforeMs: 0 }
  const waitForRoom = (isWaiting: boolean) => {
    if (isWaiting && room.waiting++ === 0) room.since = Date.now()
    if (!isWaiting && --room.waiting === 0) room.beforeMs += Date.now() - room.since
  }
  /** When the job's time is over, as it looks now: it does not run while a question waits for its room. */
  const deadline = () => begunAt + env.config.jobTimeoutMs + Math.min(ROOM_AT_MOST_MS, room.beforeMs + (room.waiting > 0 ? Date.now() - room.since : 0))

  const leave = (error: Error) => {
    if (state.over) return
    state.over = error
    for (const w of [...running.values()]) w.fail(error)
    for (const next of line.splice(0)) next()
  }
  const place = async () => {
    if (state.taken >= TURNS_AT_ONCE) await new Promise<void>((resolve) => line.push(resolve))
    else state.taken++
  }
  const free = () => {
    const next = line.shift()
    if (next) next()
    else state.taken--
  }
  /** What the next turn may cost: its share of what is left, so that all of them together never cost more than the job may. */
  const shareUsd = () => {
    const given = [...running.values()].reduce((sum, t) => sum + t.mostUsd, 0)
    return roundUsd((job.maxCostUsd - state.spentUsd - given) / Math.max(1, TURNS_AT_ONCE - running.size))
  }
  /** `ownMs`: the question has a time of its own, which goes on while it waits. */
  const begin = async (turn: Omit<Parameters<TurnRunner['begin']>[0], 'timeoutMs'>, ownMs: number | undefined) => {
    const ownEnd = ownMs === undefined ? Number.POSITIVE_INFINITY : Date.now() + ownMs
    const leftMs = () => Math.min(ownEnd, deadline()) - Date.now()
    // from the first try on: the runner looks for room by itself for a while before it says that there is none
    waitForRoom(true)
    try {
      for (let n = 1; ; ) {
        try {
          return void (await runner.begin({ ...turn, timeoutMs: Math.min(ownMs ?? Number.POSITIVE_INFINITY, Math.max(LEAST_MS, leftMs())) }))
        } catch (err) {
          if (state.over) throw state.over
          if (err instanceof RunnerCallError && err.message.includes(SPEC_AGENT_CHAT_NO_ROOM)) {
            // nobody waits for it any more, or it would have no time left to answer
            if (!running.has(turn.jobId) || leftMs() < LEAST_MS) throw new TurnNotAnswered('timeout', 'no_room')
            await Bun.sleep(env.waitPollMs ?? TRY_AGAIN_MS)
            continue
          }
          const isAway = err instanceof RunnerCallError && err.reason !== 'runner_error' && err.reason !== 'refused'
          if (!isAway) throw new TurnNotAnswered('turn_failed', err instanceof RunnerCallError ? (err.detail ?? err.reason) : 'begin')
          if (n++ >= TRIES) throw new TurnNotAnswered('runner_unavailable', err.detail ?? err.reason)
          await Bun.sleep(env.waitPollMs ?? TRY_AGAIN_MS)
        }
      }
    } finally {
      waitForRoom(false)
    }
  }
  const spend = async (usage: NonNullable<FinishInput['usage']>) => {
    state.spentUsd += usage.costUsd
    await addJobUsage(env, job, usage)
  }
  const askOne = async ({ prompt, model, thinking, timeoutMs: ownMs, signal }: OneQuestion): Promise<OneReply> => {
    await place()
    let turnId: string | null = null
    let late: ReturnType<typeof setTimeout> | undefined
    const giveUp = () => running.get(turnId ?? '')?.fail(new TurnNotAnswered('timeout', 'not_waited_for'))
    try {
      if (state.over) throw state.over
      if (signal?.aborted) throw new TurnNotAnswered('timeout', 'not_waited_for')
      const mostUsd = shareUsd()
      if (mostUsd < LEAST_USD) throw new TurnNotAnswered('cost_limit')
      const leftMs = deadline() - Date.now()
      if (leftMs < LEAST_MS) throw new TurnNotAnswered('timeout')
      const id = `${job.id}-${attempt}-${++state.asked}`
      turnId = id
      const answered = new Promise<SpecAgentJobResult>((answer, fail) => running.set(id, { answer, fail, mostUsd }))
      answered.catch(() => {})
      signal?.addEventListener('abort', giveUp)
      if (ownMs !== undefined) late = setTimeout(() => running.get(id)?.fail(new TurnNotAnswered('timeout', 'no_answer')), Math.min(leftMs, ownMs) + (env.waitPollMs ?? SILENT_MS))
      const [result] = await Promise.all([answered, Promise.race([begin({ jobId: id, prompt, maxCostUsd: mostUsd, ...model, ...(thinking ? { thinking } : {}) }, ownMs), answered])])
      turnId = null
      running.delete(id)
      const usage = turnUsage(result.usage)
      await spend(usage)
      if (state.over) throw state.over
      if (!result.ok || typeof result.reply !== 'string') throw new TurnNotAnswered((result.error && PROBLEMS[result.error]) || 'turn_failed', result.detail ?? null, usage.costUsd)
      return { reply: result.reply, costUsd: usage.costUsd, model: usage.model ?? null }
    } finally {
      clearTimeout(late)
      signal?.removeEventListener('abort', giveUp)
      if (turnId !== null) {
        running.delete(turnId)
        const stopped = await runner.stop(turnId).catch(() => null)
        if (stopped?.usage && typeof stopped.usage === 'object') await spend(turnUsage(stopped.usage))
      }
      free()
    }
  }

  const listening = (async () => {
    for (;;) {
      const next = await runner.results.next()
      if (next.done) return leave(hold.handedOn ? new TurnsOver() : new TurnNotAnswered('runner_unavailable', 'subscription_closed'))
      if (next.value) running.get(next.value.jobId)?.answer(next.value)
    }
  })().catch(() => leave(new TurnNotAnswered('runner_unavailable', 'subscription_lost')))

  const watch = jobWatch(env, job)
  void (async () => {
    while (!state.isDone && !state.over) {
      await Bun.sleep(env.waitPollMs ?? 2_000)
      if (state.isDone || state.over || hold.handedOn) return
      if (Date.now() > deadline() + LATE_MS) return leave(new TurnNotAnswered('timeout', 'no_answer'))
      const what = await watch()
      if (!what) continue
      if (what === 'feature_disabled' || what === 'project_read_only') state.end = { status: 'canceled', errorCode: what }
      leave(new TurnsOver())
    }
  })().catch((err: unknown) => leave(err instanceof Error ? err : new Error('watch')))

  try {
    const outcome = await converse({ ask: async (prompt) => (await askOne({ prompt })).reply, askOne })
    if (state.end) return { end: state.end }
    return hold.handedOn ? null : { outcome }
  } catch (err) {
    if (state.end) return { end: state.end }
    if (hold.handedOn || err instanceof TurnsOver) return null
    if (err instanceof TurnNotAnswered) return { end: { status: 'failed', errorCode: err.problem, errorDetail: err.detail } }
    throw err
  } finally {
    hold.answered = true
    state.isDone = true
    // turns that nobody waits for any more
    leave(new TurnsOver())
    hold.abort.abort()
    void runner.results.return?.().catch(() => {})
    await listening
  }
}
