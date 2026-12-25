/**
 * One answer of the model as a durable step (RTM-4). The stops, the content (SHP-3) and the limits are checked in the same
 * step as the call, right before it. What is saved is the answer with its cost, so a restart never pays for it again.
 */

import type { DurableContext, Json, ModelAnswer, ModelClient, ModelRequest, RunScope, StopQuestion, Stops } from '../contracts/index.ts'
import { LONGEST_TIMER_MS } from '../engine/settings.ts'
import { untilContinued } from '../stops/index.ts'
import { type Budgets, type CallUse, type SharedBudget, unweighable } from './budget.ts'
import type { ContentNote } from '../content-checks/note.ts'
import type { CheckedRequest } from './content-step.ts'
import { type LimitHit, limitForModelCall, moneyToBillionths, outOfTime, type StepLimits, type StepUse } from './limits.ts'
import { modelOptions, RECORD_OPTIONS } from './steps.ts'

/**
 * Waiting times before a call is tried again, when the provider names none. The client has tried for a short time
 * already; these are the longer ones, in which the run waits in the engine.
 */
const RETRY_AFTER_MS = [10_000, 60_000, 300_000]
/** A provider that asks for a longer wait gets this one: the deadline of the workflow decides about the rest. */
const LONGEST_WAIT_MS = 3_600_000
/** Waiting times before a budget is asked again in which the calls of other agents hold what is left. The last one counts for all after it. */
const CROWDED_MS = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000]
/** After its time limit, a call has this long to end before nobody waits for its rest any more. */
const GRACE_MS = 60_000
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
  /** What was taken from the shared budgets, and what the call did use. */
  taken: Array<{ id: string; cost: number; tokens: number }>
} & (
  | { kind: 'limit'; hit: LimitHit }
  | { kind: 'stopped'; stopId: string }
  /** Other agents have taken what is left of a shared budget, and may give some of it back. */
  | { kind: 'crowded' }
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
  /** `agentIds`: the agent, and the one that asked it as its helper. A stop of either holds the call. */
  who: { agentIds: readonly string[]; workflowId: string }
  request: ModelRequest
  /** The request as the model may get it, by the rules of the area. Only this one leaves the step. */
  check: (request: ModelRequest, signal: AbortSignal) => Promise<CheckedRequest>
  /** Asks a person who may let it go on. */
  ask: (key: string, note: ContentNote) => Promise<boolean>
  limits: StepLimits
  budgets: Budgets
  /** The budgets that this agent shares with others. */
  shared: readonly SharedBudget[]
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
  let crowded = 0
  let hasWaited = false
  // Which model a role means, only the client knows. When it says that this one is stopped, the next question names it
  let stopped: Pick<StopQuestion, 'model' | 'connection'> = {}
  for (let round = 1; ; round++) {
    if (until !== null && ctx.now() >= until) return { kind: 'overdue' }
    const key = round === 1 ? input.key : `${input.key}/again-${round}`
    const saved = await oneCall(input, key, stopped, hasWaited)
    addUse(use, saved)
    if (saved.taken.length > 0) await settle(input, key, saved.taken)
    if (saved.kind === 'limit') return saved
    if (saved.kind === 'crowded') {
      await ctx.sleepUntil(latest(later(ctx.now(), CROWDED_MS[Math.min(crowded++, CROWDED_MS.length - 1)]!)))
      continue
    }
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
  const { ctx, models, stops, limits, budgets, shared, use, scope, who } = input
  const leftMs = Math.max(0, limits.activeMs - use.activeMs)
  const lost = { calls: 0, cost: 0, tokens: 0 }
  const taken: SavedCall['taken'] = []
  const saved = await ctx.step(
    key,
    async (_attempt, stepSignal): Promise<Json> => {
      for (const agentId of who.agentIds) {
        const stop = await stops.covering({ areaId: scope.areaId, runId: scope.runId, agentId, workflowId: who.workflowId, ...stopped }, { scope, step: input.key, again })
        if (stop) return { kind: 'stopped', stopId: stop.stopId, ms: 0, lost, taken }
      }
      const { request, note } = await input.check(input.request, stepSignal)
      if (note.verdict !== 'pass') return { kind: 'held', note: note as unknown as Json, ms: 0, lost, taken }
      const price = await models.highestCost(request)
      const highest = {
        cost: price.kind === 'cost' ? moneyToBillionths(price.usd, 'up') : null,
        tokens: highestTokens(request, input.counted),
      }
      const hit = limitForModelCall(plus(use, { ...lost, ms: 0 }), limits, highest)
      if (hit) return { kind: 'limit', hit: { ...hit }, ms: 0, lost, taken }
      const most = { cost: highest.cost ?? 0, tokens: highest.tokens }
      if (shared.length > 0) {
        const blocked = unweighable(shared, highest)
        const answer = blocked ? ({ kind: 'reached', hit: blocked } as const) : await budgets.take({ areaId: scope.areaId, budgets: shared, most, lastsMs: leftMs + GRACE_MS })
        if (answer.kind === 'reached') return { kind: 'limit', hit: { ...answer.hit }, ms: 0, lost, taken }
        if (answer.kind === 'wait') return { kind: 'crowded', ms: 0, lost, taken }
        // until the call says what it used, it counts with the most
        taken.push({ id: answer.id, ...most })
      }

      const timer = new AbortController()
      const timeout = setTimeout(() => timer.abort(), Math.min(leftMs, LONGEST_TIMER_MS))
      const started = performance.now()
      const countAsLost = () => {
        lost.calls++
        lost.cost += most.cost
        lost.tokens += most.tokens
      }
      try {
        const answer = await models.call(request, AbortSignal.any([stepSignal, timer.signal]))
        if (taken.length > 0) Object.assign(taken.at(-1)!, useOf(answer))
        const kept = { answer, note } as unknown as { [key: string]: Json }
        return { kind: 'called', ...kept, ms: since(started), lost, taken }
      } catch (error) {
        // The call was cut off, so nobody says what it cost. It counts with the most that it can have cost.
        countAsLost()
        if (stepSignal.aborted || !timer.signal.aborted) throw error
        return { kind: 'limit', hit: { ...outOfTime(limits) }, ms: since(started), lost, taken }
      } finally {
        clearTimeout(timeout)
      }
    },
    modelOptions(leftMs),
  )
  // a version before the shared budgets saved nothing about them, and its runs go on in this one
  return { taken: [], ...(saved as object) } as unknown as SavedCall
}

function addUse(use: StepUse, saved: SavedCall): void {
  Object.assign(use, plus(use, { ...saved.lost, ms: saved.ms }))
  if (saved.kind !== 'called') return
  const { cost, tokens } = useOf(saved.answer)
  // A request that the provider turned away used nothing, so it is no call: an outage must not look like a limit.
  const calls = saved.answer.kind === 'answer' || tokens > 0 || cost > 0 ? 1 : 0
  Object.assign(use, plus(use, { calls, cost, tokens, ms: 0 }))
}

function useOf({ usage, costUsd }: ModelAnswer): CallUse {
  return {
    cost: costUsd === null ? 0 : moneyToBillionths(costUsd, 'up'),
    tokens: usage ? usage.input + usage.output + usage.cacheRead + usage.cacheWrite : 0,
  }
}

/** The shared budgets get back what the call did not need. A step of its own: when it fails, the paid answer is not lost with it. */
async function settle({ ctx, budgets, scope }: ModelStepInput, key: string, taken: SavedCall['taken']): Promise<void> {
  await ctx.step(
    `${key}/settled`,
    async () => {
      for (const { id, cost, tokens } of taken) await budgets.settle(scope.areaId, id, { cost, tokens })
      return null
    },
    RECORD_OPTIONS,
  )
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
