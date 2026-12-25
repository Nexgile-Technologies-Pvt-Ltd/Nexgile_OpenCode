/**
 * One answer of the model as a durable step (RTM-4). The stops, the content (SHP-3) and the limits are checked in the same
 * step as the call, right before it. What is saved is the answer with its cost, so a restart never pays for it again.
 */

import type { DurableContext, Json, ModelAnswer, ModelClient, ModelRequest, RunScope, StopQuestion, Stops } from '../contracts/index.ts'
import { LONGEST_TIMER_MS } from '../engine/settings.ts'
import { untilContinued } from '../stops/index.ts'
import type { CheckedRequest, ContentNote } from './content-step.ts'
import { type LimitHit, limitForModelCall, moneyToBillionths, outOfTime, type StepLimits, type StepUse } from './limits.ts'
import { modelOptions } from './steps.ts'

/**
 * Waiting times before a call is tried again, when the provider names none. The client has tried for a short time
 * already; these are the longer ones, in which the run waits in the engine.
 */
const RETRY_AFTER_MS = [10_000, 60_000, 300_000]
/** A provider that asks for a longer wait gets this one: the deadline of the workflow decides about the rest. */
const LONGEST_WAIT_MS = 3_600_000
/** Failures that can be over in a minute. Every other one gives the same answer again. */
const RETRIED = new Set(['no_connection', 'rate_limited', 'server_error', 'broken_answer'])

type Answered = Extract<ModelAnswer, { kind: 'answer' }>
type Failed = Extract<ModelAnswer, { kind: 'failed' }>

/** What is saved of one call. */
type SavedCall = {
  /** Time at work. */
  ms: number
  /** Calls whose cost nobody told us, with the most that they can have used. */
  lost: { calls: number; cost: number; tokens: number }
} & (
  | { kind: 'limit'; hit: LimitHit }
  | { kind: 'stopped'; stopId: string }
  /** The rules of the area hold the request back. */
  | { kind: 'held'; note: ContentNote }
  | { kind: 'called'; answer: ModelAnswer; note: ContentNote }
)

export interface ModelStepInput {
  ctx: DurableContext
  models: ModelClient
  stops: Stops
  key: string
  scope: RunScope
  who: { agentId: string; workflowId: string }
  request: ModelRequest
  /** The request as the model may get it, by the rules of the area. Only this one leaves the step. */
  check: (request: ModelRequest, signal: AbortSignal) => Promise<CheckedRequest>
  /** Asks a person who may let it go on. */
  ask: (key: string, note: ContentNote) => Promise<boolean>
  limits: StepLimits
  /** When the time of the run is over: no call begins after it. */
  until: Date | null
  /** Is changed by the call: what it used is added. */
  use: StepUse
  /** The messages whose tokens the provider has counted already. */
  counted: { messages: number; tokens: number }
  /**
   * Writes down what was found in the request and what the call used; `answer` is null when there was no call. A step of its
   * own: when it fails, the paid answer is not lost with it.
   */
  report: (key: string, answer: ModelAnswer | null, note: ContentNote) => Promise<void>
}

export type ModelStepResult =
  | { kind: 'answered'; answer: Answered }
  | { kind: 'limit'; hit: LimitHit }
  | { kind: 'held'; note: ContentNote }
  | { kind: 'overdue' }
  | { kind: 'failed'; answer: Failed; triedOften: boolean }

export async function callModel(input: ModelStepInput): Promise<ModelStepResult> {
  const { ctx, use, report, until } = input
  const latest = (time: Date) => (until !== null && until < time ? until : time)
  let retries = 0
  let hasWaited = false
  // Which model a role means, only the client knows. When it says that this one is stopped, the next question names it
  let stopped: Pick<StopQuestion, 'model' | 'connection'> = {}
  for (let round = 1; ; round++) {
    if (until !== null && ctx.now() >= until) return { kind: 'overdue' }
    const key = round === 1 ? input.key : `${input.key}/again-${round}`
    const saved = await oneCall(input, key, stopped, hasWaited)
    addUse(use, saved)
    if (saved.kind === 'limit') return saved
    if (saved.kind === 'stopped') {
      await untilContinued(ctx, saved.stopId, input.key, until)
      hasWaited = true
      continue
    }
    if (saved.kind === 'held') {
      await report(key, null, saved.note)
      if (saved.note.verdict === 'ask' && (await input.ask(key, saved.note))) continue
      return { kind: 'held', note: saved.note }
    }
    const { answer } = saved
    hasWaited = false
    await report(key, answer, saved.note)
    if (answer.kind === 'answer') return { kind: 'answered', answer }
    if (answer.code === 'stopped') {
      // The next question names the model and finds the stop. When it finds none, the client could not ask, and may ask again after a while
      if (stopped.model !== undefined || answer.model === null) await ctx.sleepUntil(latest(later(ctx.now(), RETRY_AFTER_MS[0]!)))
      stopped = answer.model ? { model: answer.model.model, connection: answer.model.connection } : {}
      continue
    }
    if (!RETRIED.has(answer.code)) return { kind: 'failed', answer, triedOften: false }
    const wait = RETRY_AFTER_MS[retries++]
    if (wait === undefined) return { kind: 'failed', answer, triedOften: true }
    await ctx.sleepUntil(latest(later(ctx.now(), retryWait(wait, answer.retryAfterMs))))
  }
}

async function oneCall(input: ModelStepInput, key: string, stopped: Pick<StopQuestion, 'model' | 'connection'>, again: boolean): Promise<SavedCall> {
  const { ctx, models, stops, limits, use, scope, who } = input
  const leftMs = Math.max(0, limits.activeMs - use.activeMs)
  const lost = { calls: 0, cost: 0, tokens: 0 }
  const saved = await ctx.step(
    key,
    async (_attempt, stepSignal): Promise<Json> => {
      const stop = await stops.covering({ areaId: scope.areaId, runId: scope.runId, ...who, ...stopped }, { scope, step: input.key, again })
      if (stop) return { kind: 'stopped', stopId: stop.stopId, ms: 0, lost }
      const { request, note } = await input.check(input.request, stepSignal)
      if (note.verdict !== 'pass') return { kind: 'held', note: note as unknown as Json, ms: 0, lost }
      const price = await models.highestCost(request)
      const highest = {
        cost: price.kind === 'cost' ? moneyToBillionths(price.usd, 'up') : null,
        tokens: highestTokens(request, input.counted),
      }
      const hit = limitForModelCall(plus(use, { ...lost, ms: 0 }), limits, highest)
      if (hit) return { kind: 'limit', hit: { ...hit }, ms: 0, lost }

      const timer = new AbortController()
      const timeout = setTimeout(() => timer.abort(), Math.min(leftMs, LONGEST_TIMER_MS))
      const started = performance.now()
      const countAsLost = () => {
        lost.calls++
        lost.cost += highest.cost ?? 0
        lost.tokens += highest.tokens
      }
      try {
        const answer = await models.call(request, AbortSignal.any([stepSignal, timer.signal]))
        const kept = { answer, note } as unknown as { [key: string]: Json }
        return { kind: 'called', ...kept, ms: since(started), lost }
      } catch (error) {
        // The call was cut off, so nobody says what it cost. It counts with the most that it can have cost.
        countAsLost()
        if (stepSignal.aborted || !timer.signal.aborted) throw error
        return { kind: 'limit', hit: { ...outOfTime(limits) }, ms: since(started), lost }
      } finally {
        clearTimeout(timeout)
      }
    },
    modelOptions(leftMs),
  )
  return saved as unknown as SavedCall
}

function addUse(use: StepUse, saved: SavedCall): void {
  Object.assign(use, plus(use, { ...saved.lost, ms: saved.ms }))
  if (saved.kind !== 'called') return
  const { usage, costUsd } = saved.answer
  const tokens = usage ? usage.input + usage.output + usage.cacheRead + usage.cacheWrite : 0
  const cost = costUsd === null ? 0 : moneyToBillionths(costUsd, 'up')
  // A request that the provider turned away used nothing, so it is no call: an outage must not look like a limit.
  const calls = saved.answer.kind === 'answer' || tokens > 0 || cost > 0 ? 1 : 0
  Object.assign(use, plus(use, { calls, cost, tokens, ms: 0 }))
}

function plus(use: StepUse, more: { calls: number; cost: number; tokens: number; ms: number }): StepUse {
  return {
    ...use,
    modelCalls: use.modelCalls + more.calls,
    cost: use.cost + more.cost,
    tokens: use.tokens + more.tokens,
    activeMs: use.activeMs + more.ms,
  }
}

/**
 * The most tokens that a call can use. What the provider has counted is taken as it is. For the rest, one token for
 * two bytes: real texts have three to four bytes for each token, also in Arabic and Chinese.
 */
export function highestTokens(request: ModelRequest, counted: { messages: number; tokens: number }): number {
  const rest =
    counted.messages === 0
      ? [request.instructions, request.tools, request.messages]
      : request.messages.slice(counted.messages)
  return counted.tokens + Math.ceil(Buffer.byteLength(JSON.stringify(rest)) / 2) + request.maxOutputTokens
}

export function retryWait(waitMs: number, askedMs: number | null): number {
  return Math.min(Math.max(waitMs, askedMs ?? 0), LONGEST_WAIT_MS)
}

function later(now: Date, ms: number): Date {
  return new Date(now.getTime() + ms)
}

function since(started: number): number {
  return Math.round(performance.now() - started)
}
