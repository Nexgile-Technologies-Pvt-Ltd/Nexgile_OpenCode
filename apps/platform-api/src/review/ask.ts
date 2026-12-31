/**
 * One question to an agent that only reads (PRQ-1; the searches of repositories, SCN-2, ask here too): `specs:runAgentJob` on the runner of the review's workspace, with the newest commit of
 * the pull request checked out. The session only reads: no source, no secret, no write (packages/server-core, spec-agent-jobs.ts).
 *
 * The number of the question is the same however often it is put: a runner that knows it goes on with the turn it has, or gives the answer that
 * nobody took. So a lost connection, and another copy of the service that takes over, cost nothing twice.
 */
import type { SpecAgentJobRequest, SpecAgentJobResult, SpecAgentJobStart, SpecAgentJobStop } from '@nexgile/spec-model'
import type { PlatformCallActingFor } from '@nexgile/platform-client/internal'
import { SPEC_AGENT_BUDGET_ENDED } from '@nexgile/shared/specs/agent-chat-runner'
import { RunnerCallError, type RunnerCallTarget } from '../modules/runners/call-runner.ts'
import { BUDGET_ENDED } from '../modules/usage/runner-spending.ts'
import { CHECKOUT_CALL_TIMEOUT_MS, resultOfPush } from '../specs/agent-jobs/dispatcher.ts'
import { forgetRunnerWorkspace, isUnreachableForGood, runnerWorkspaceId, unreachableCode } from '../specs/agent-jobs/runner-workspace.ts'
import type { ReviewEnv } from './env.ts'

export const REVIEW_AUTOMATION: PlatformCallActingFor = { automation: 'auto-review' }
const SERVICE = 'specs-agent'
/** The runner ends a turn at its time; one that says nothing this long after that is given up. */
const LATE_MS = 30_000
/** How often the same question is put to a runner whose connection was lost. */
const ROUNDS = 4

export interface Usage {
  inputTokens: number
  outputTokens: number
  costUsd: number
  model: string | null
}

export interface Question {
  target: RunnerCallTarget
  jobId: string
  prompt: string
  maxCostUsd: number
  timeoutMs: number
  /** For a runner that still gets its repository. */
  startingMs: number
  repositoryPath: string
  ref: string
  /** This commit of the ref, and not its newest one (SCN-2). */
  commit?: string
  /** In whose name it is asked; left out: the automatic review. */
  actingFor?: PlatformCallActingFor
  /** Aborted: nobody waits for the answer here any more. */
  signal: AbortSignal
  /** Whether the runner should stop the turn then: not when another copy of the service goes on with it. */
  stops(): boolean
  /** The agent began to read. */
  began(): Promise<void>
}

/**
 * `model`: the answer is of no use, and another try may bring one. `runner`: it was not reached. `host`: the runner did not reach the code host.
 * `wait`: no room now. `end`: trying again helps nobody.
 */
export type NoAnswerKind = 'model' | 'runner' | 'host' | 'wait' | 'end'

export class NoAnswer extends Error {
  override name = 'NoAnswer'
  constructor(
    readonly kind: NoAnswerKind,
    /** What the review says of it: a key of `reasonWords`. */
    readonly reason: string,
    /** For the log: a short code. */
    readonly detail: string | null = null,
    readonly usage: Usage | null = null,
  ) {
    super(`no answer: ${reason}${detail ? ` (${detail})` : ''}`)
  }
}

/** Nobody waits for it: the review is over, or another copy of the service has it. */
export class NotWanted extends Error {
  override name = 'NotWanted'
  constructor(readonly usage: Usage | null = null) {
    super('nobody waits for the answer')
  }
}

const count = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? Math.max(0, n) : 0)
export function usageOf(u: Partial<SpecAgentJobResult['usage']> | null | undefined): Usage | null {
  if (!u || typeof u !== 'object') return null
  return { inputTokens: Math.round(count(u.inputTokens)), outputTokens: Math.round(count(u.outputTokens)), costUsd: Math.round(count(u.costUsd) * 10_000) / 10_000, model: typeof u.model === 'string' && u.model ? u.model.replace(/[^A-Za-z0-9_.:/ -]/g, '_').slice(0, 200) : null }
}

/** The service has as many runners as it may have; one may stop in a minute. */
const isFull = (err: unknown): boolean => {
  const e = err as { code?: unknown; reason?: unknown; detail?: unknown } | null
  return e?.code === 'capacity_full' || e?.reason === 'capacity' || e?.detail === 'capacity'
}

/** Why a workspace cannot be had, or a runner not be reached. */
export function noAnswerOf(err: unknown): NoAnswer {
  const detail = err instanceof RunnerCallError ? `${err.reason}${err.detail ? `:${err.detail}` : ''}`.slice(0, 200) : err instanceof Error ? err.name : 'error'
  if (err instanceof RunnerCallError && err.detail === BUDGET_ENDED) return new NoAnswer('end', BUDGET_ENDED, detail)
  const reason = unreachableCode(err)
  if (reason === 'running_limit' || isFull(err)) return new NoAnswer('wait', 'running_limit', detail)
  if (err instanceof RunnerCallError && err.reason === 'runner_error') return new NoAnswer(/no_room|memory/i.test(`${err.detail} ${err.message}`) ? 'wait' : 'runner', 'runner_unavailable', detail)
  return new NoAnswer(isUnreachableForGood(err) ? 'end' : 'runner', reason, detail)
}

const isLost = (err: unknown): boolean => err instanceof RunnerCallError && (err.reason === 'disconnected' || err.reason === 'timeout' || err.reason === 'workspace_unavailable') && unreachableCode(err) === 'runner_unavailable'

/** The workspace was given up or deleted: asking again there only takes time, and the next try gets a new one. */
const isGone = (err: unknown): boolean => err instanceof RunnerCallError && err.reason === 'workspace_unavailable' && (err.detail === 'failed' || err.detail === 'not_found')

const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    if (signal.aborted) done()
    else signal.addEventListener('abort', done, { once: true })
  })

/** The agent's answer with the commit that it read. Rejects with {@link NoAnswer} or {@link NotWanted}. */
export async function ask(env: Pick<ReviewEnv, 'runnerCalls' | 'logger'> & { pauseMs?: number; lateMs?: number }, q: Question): Promise<{ reply: string; commit: string | null; usage: Usage | null }> {
  for (let round = 1; ; round++) {
    try {
      return await put(env, q)
    } catch (err) {
      if (err instanceof NoAnswer || err instanceof NotWanted) throw err
      if (q.signal.aborted) throw new NotWanted()
      if (!isLost(err) || isGone(err) || round >= ROUNDS) throw noAnswerOf(err)
      env.logger.warn('A review asks its runner again', { event: 'review.ask_again', org_id: q.target.orgId, workspace_id: q.target.workspaceId, job_id: q.jobId, round, error: noAnswerOf(err).detail })
      await pause((env.pauseMs ?? 5_000) * round, q.signal)
    }
  }
}

async function put(env: Pick<ReviewEnv, 'runnerCalls' | 'logger'> & { lateMs?: number }, q: Question): Promise<{ reply: string; commit: string | null; usage: Usage | null }> {
  const { target, signal } = q
  const by = { service: SERVICE, actingFor: q.actingFor ?? REVIEW_AUTOMATION } as const
  const { id: workspace } = await runnerWorkspaceId(env.runnerCalls, target, { ...by, startingMs: q.startingMs, signal })
  if (signal.aborted) throw new NotWanted()

  const listening = new AbortController()
  const pushes = env.runnerCalls.subscribeRunner(target, 'specs:agentJobFinished', { ...by, signal: listening.signal })[Symbol.asyncIterator]()
  // open before the question is put, so that an answer cannot come before it
  const finished = (async (): Promise<SpecAgentJobResult> => {
    for (;;) {
      const next = await pushes.next()
      if (next.done) throw new RunnerCallError('disconnected', 'the runner does not say any more when it is done', 'subscription_closed')
      const result = resultOfPush(next.value)
      if (result?.jobId === q.jobId) return result
    }
  })()
  finished.catch(() => {})
  const aborted = Promise.withResolvers<'aborted'>()
  const onAbort = () => aborted.resolve('aborted')
  if (signal.aborted) onAbort()
  else signal.addEventListener('abort', onAbort, { once: true })
  let timer: ReturnType<typeof setTimeout> | undefined
  const stop = async (): Promise<Usage | null> => {
    const answer = await env.runnerCalls.callRunner<Partial<SpecAgentJobStop> | null>(target, 'specs:cancelAgentJob', [workspace, q.jobId], { ...by, wake: false, timeoutMs: 10_000 }).catch(() => null)
    return usageOf(answer?.usage)
  }
  const request: SpecAgentJobRequest = { jobId: q.jobId, prompt: q.prompt, maxCostUsd: q.maxCostUsd, timeoutMs: q.timeoutMs, checkout: { repositoryPath: q.repositoryPath, ref: q.ref, ...(q.commit ? { commit: q.commit } : {}) } }
  const begun = env.runnerCalls.callRunner<SpecAgentJobStart | null>(target, 'specs:runAgentJob', [workspace, request], { ...by, timeoutMs: CHECKOUT_CALL_TIMEOUT_MS })
  begun.catch(() => {})
  try {
    const first = await Promise.race([begun, aborted.promise])
    if (first === 'aborted') {
      // it may only be getting the commit yet: it is stopped once it began
      if (q.stops()) {
        await stop()
        await begun.catch(() => null)
        throw new NotWanted(await stop())
      }
      throw new NotWanted()
    }
    if (first && 'checkout' in first && first.checkout && 'error' in first.checkout) {
      const error = String(first.checkout.error).slice(0, 40)
      throw new NoAnswer(error === 'fetch_failed' ? 'host' : 'model', 'checkout_failed', error)
    }
    const session = first as { sessionId?: unknown; checkout?: { commit?: unknown } } | null
    if (typeof session?.sessionId !== 'string') throw new RunnerCallError('runner_error', 'specs:runAgentJob answered no session', 'no_session')
    await q.began()
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => resolve('late'), q.timeoutMs + (env.lateMs ?? LATE_MS))
    })
    const result = await Promise.race([finished, aborted.promise, late])
    if (result === 'aborted') throw new NotWanted(q.stops() ? await stop() : null)
    if (result === 'late') throw new NoAnswer('model', 'timeout', 'no_word', await stop())
    const usage = usageOf(result.usage)
    if (result.ok && typeof result.reply === 'string') return { reply: result.reply, commit: result.checkout?.commit ?? (typeof session.checkout?.commit === 'string' ? session.checkout.commit : null), usage }
    const reason = result.error ?? 'turn_failed'
    if (reason === 'cost_limit') throw new NoAnswer('end', reason, result.detail ?? null, usage)
    if (result.detail === SPEC_AGENT_BUDGET_ENDED) throw new NoAnswer('end', SPEC_AGENT_BUDGET_ENDED, null, usage)
    if (reason === 'timeout') throw new NoAnswer('model', reason, result.detail ?? null, usage)
    throw new NoAnswer('model', 'turn_failed', result.detail ?? reason, usage)
  } catch (err) {
    if (err instanceof RunnerCallError && err.reason === 'runner_error' && /workspace not found/i.test(err.message)) forgetRunnerWorkspace(target.workspaceId)
    throw err
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', onAbort)
    listening.abort()
    void pushes.return?.()?.catch(() => {})
  }
}
