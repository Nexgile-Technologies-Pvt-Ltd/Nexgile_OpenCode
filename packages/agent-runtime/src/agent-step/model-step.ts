/**
 * One answer of the model as a durable step (RTM-4). The stops, the content (SHP-3) and the limits are checked in the same
 * step as the call, right before it. What is saved is the answer with its cost, so a restart never pays for it again.
 */

import { type Decimal, type DurableContext, IN_LINE, type Json, type ModelAnswer, type ModelClient, type ModelName, type ModelRequest, type ModelWatch, RunCanceled, type RunScope, type StopQuestion, type Stops } from '../contracts/index.ts'
import { LONGEST_TIMER_MS } from '../engine/settings.ts'
import { untilContinued } from '../stops/index.ts'
import { type Budgets, type CallUse, type SharedBudget, unweighable } from './budget.ts'
import type { ContentNote } from '../content-checks/note.ts'
import { type CallRecord, wasSent } from './call-record.ts'
import type { CheckedRequest, OpenedForModel } from './content-step.ts'
import { asMoney, type HighestUse, type LimitHit, limitForModelCall, moneyToBillionths, outOfTime, type StepLimits, type StepUse } from './limits.ts'
import type { AnswerEnd } from './pi-messages.ts'
import { allPictures, type ShownFile, withPictures } from './pictures.ts'
import { type CallRoom, roomSignal } from './room.ts'
import type { SentList } from './short-lists.ts'
import { modelOptions, RECORD_OPTIONS } from './steps.ts'

/**
 * Waiting times before a call is tried again, when the provider names none. The client has tried for a short time
 * already; these are the longer ones, in which the run waits in the engine.
 */
export const RETRY_AFTER_MS = [10_000, 60_000, 300_000]
/** While somebody looks at the page and waits for the answer. Then they hear that there is none, and can ask for it again. */
const WATCHED_RETRY_AFTER_MS = [3_000, 10_000]
/** A provider that wants a longer pause than this gives no answer to somebody who waits. */
export const LONGEST_WATCHED_MS = 20_000
/** A provider that asks for a longer wait gets this one: the deadline of the workflow decides about the rest. */
const LONGEST_WAIT_MS = 3_600_000
/** So often a question comes back to the line of its vendor after it was refused there. Then the waiting times above hold for it. */
const MOST_REFUSED = 6
/** Waiting times before a budget is asked again in which the calls of other agents hold what is left. The last one counts for all after it. */
export const CROWDED_MS = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000]
/** After its time limit, a call has this long to end before nobody waits for its rest any more. */
export const GRACE_MS = 60_000
/** Failures that can be over in a minute. Every other one gives the same answer again. */
const RETRIED = new Set(['no_connection', 'rate_limited', 'server_error', 'broken_answer'])
/** Those of them in which the vendor did no work, so that asking costs nothing. An answer that breaks off is paid each time. */
const AWAY = new Set(['no_connection', 'rate_limited', 'server_error'])
/**
 * What an administrator repairs in the settings or at the vendor, and is told: the key is refused, the role has no model, the vendor has none of
 * this name, nobody says what the model costs or what the currency of a budget is worth, or the model lacks a label that the agent asks for. It
 * costs nothing to ask until then.
 */
export const TO_REPAIR = ['not_allowed', 'not_set_up', 'model_gone', 'price_unknown', 'not_for_agent'] as const
export type ToRepair = (typeof TO_REPAIR)[number]
/** Between two calls of a model that is away for longer: a quarter of the time that it has been away, and not less or more than this. */
const AWAY_PAUSE_MS = { least: 300_000, most: 1_800_000 }

type Answered = Extract<ModelAnswer, { kind: 'answer' }> & { ended: AnswerEnd }
type Failed = Extract<ModelAnswer, { kind: 'failed' }>

/** What is saved of one call. */
type SavedCall = {
  /** Time at work. */
  ms: number
  /** Calls whose cost nobody told us, with the most that they can have used. In the middle of each `interrupted` one, the program stopped. */
  lost: { calls: number; interrupted?: number; cost: number; tokens: number }
  /** What was taken from the shared budgets, and what the call did use. */
  taken: Array<{ id: string; cost: number; tokens: number }>
} & (
  /** `cut`: the call that was at work when the time of the step was over. */
  | { kind: 'limit'; hit: LimitHit; cut?: { answer: ModelAnswer; note: ContentNote; isCounted?: true } }
  | { kind: 'stopped'; stopId: string }
  /** Other agents have taken what is left of a shared budget, and may give some of it back. */
  | { kind: 'crowded' }
  /** A budget of the area has no room for the call. `until` null: the step does not wait for it. */
  | { kind: 'no_room'; until: string | null; message: string }
  /** The vendor takes only so many questions in a minute, and others stand before this one: when to come back. Nothing was asked. */
  | { kind: 'in_line'; until: string }
  /** The person has stopped the answer before the model was asked. */
  | { kind: 'not_wanted' }
  /** The rules of the area hold the request back. */
  | { kind: 'held'; note: ContentNote }
  | { kind: 'called'; answer: ModelAnswer; note: ContentNote; /** A budget of the area counts it as on its way. */ isCounted?: true; /** Somebody has read a part of it. */ isShown?: true; /** Of which files the model could see pages as pictures. */ shown?: ShownFile[]; lists?: { all: SentList[]; savedUsd: Decimal | null } }
)

export type Watch = ModelWatch & {
  /** Somebody has read a part of the answer. */
  hasShown(): boolean
  /** Waits until all of it is shown that can be. */
  ends(answer: ModelAnswer): Promise<void>
  /** The call was cut off: nothing more is shown. */
  drop(): void
  /** Does something beside the call for as long as it runs. */
  during?<T>(call: () => Promise<T>): Promise<T>
}

export interface ModelStepInput {
  ctx: DurableContext
  models: ModelClient
  stops: Stops
  /** The budgets of the area that are asked before each call. Left out: none is. */
  room?: CallRoom
  key: string
  /** The step, as in the record. */
  step: string
  scope: RunScope
  /** `agentIds`: the agent, and the one that asked it as its helper. A stop of either holds the call. Empty: a step of the workflow asks by itself. */
  who: { agentIds: readonly string[]; workflowId: string }
  request: ModelRequest
  /** How many signs at the end of its instructions the Runtime has added by itself: what they cost does not count in the limits of the step. */
  ofRuntime?: number
  /** The request as the model may get it, by the rules of the area. Only this one leaves the step. */
  check: (request: ModelRequest, signal: AbortSignal) => Promise<CheckedRequest>
  /** The answer as it may be written down (`cleanAnswer`). `opened`: what the model could read of the values that a step has opened. */
  clean: (answer: ModelAnswer, signal: AbortSignal, opened?: OpenedForModel) => Promise<ModelAnswer>
  /** Asks a person who may let it go on. */
  ask: (key: string, note: ContentNote) => Promise<boolean>
  limits: StepLimits
  budgets: Budgets
  /** The budgets that this agent shares with others. */
  shared: readonly SharedBudget[]
  /** When the time of the run is over: no call begins after it. */
  until: Date | null
  /** While the model is away, the step waits for it until then, and does not give up after some minutes. Without an end, it never does. */
  waitsForModel: boolean
  /** It waits in the same way for whoever repairs one of these. */
  waitsForRepair: readonly ToRepair[]
  /** A person waits for the answer at this moment. */
  isWatched: boolean
  /** The step can go on without this answer, so nobody waits until the model can be asked again. */
  isAskedOnce?: boolean
  /** When this model gives no answer or is stopped, the step asks another one at once (MDL-3). It still waits for its budgets. */
  goesElsewhere?: boolean
  /** Asked for each time that a model is about to be called. It shows them the words, and says when they want no more of the answer. */
  watch?(): Promise<Watch>
  /** Is changed by the call: what it used is added. */
  use: StepUse
  /** The messages whose tokens the provider has counted already. */
  counted: { messages: number; tokens: number }
  /**
   * Writes down what was found in the request and what the call used; `answer` is null when there was no call. A step of its
   * own: when it fails, the paid answer is not lost with it.
   */
  report: (key: string, answer: ModelAnswer | null, note: ContentNote, more?: Reported) => Promise<void>
  /** Keeps the call while it is on its way, for a run that is canceled in its middle. Left out: nobody does. */
  atWork?: Pick<CallRecord, 'begins' | 'breaksOff'>
}
/** `over`: is told when the call stands in the record. The step does not wait for what comes of it. */
export interface Reported {
  shown?: readonly ShownFile[]
  /** The lists that the model has read in this call, and what their short form has saved. */
  lists?: { all: readonly SentList[]; savedUsd: Decimal | null }
  over?(): void
}

export type ModelStepResult =
  | { kind: 'answered'; answer: Answered }
  | { kind: 'limit'; hit: LimitHit }
  | { kind: 'held'; note: ContentNote }
  | { kind: 'overdue' }
  | { kind: 'not_wanted' }
  /** `isShown`: somebody has read the beginning of an answer that broke off. */
  | { kind: 'failed'; answer: Failed; triedOften: boolean; isShown?: true }

/** Since when a step waits, and for what: a vendor that is away, or a repair. */
interface Waiting {
  for: 'vendor' | 'repair' | null
  since: Date
  /** How often it has waited. */
  times: number
}

export async function callModel(input: ModelStepInput): Promise<ModelStepResult> {
  const { ctx, use, report, until } = input
  const latest = (time: Date) => (until !== null && until < time ? until : time)
  let retries = 0
  const waiting: Waiting = { for: null, since: ctx.now(), times: 0 }
  const waitsFor = (code: string): typeof waiting.for =>
    until === null || input.goesElsewhere ? null : input.waitsForModel && AWAY.has(code) ? 'vendor' : input.waitsForRepair.some((one) => one === code) ? 'repair' : null
  const pauseFor = (what: 'vendor' | 'repair'): number => {
    if (waiting.for !== what) Object.assign(waiting, { for: what, since: ctx.now(), times: 0 })
    return RETRY_AFTER_MS[waiting.times++] ?? awayPauseMs(ctx.now().getTime() - waiting.since.getTime())
  }
  /** Nobody gives this signal: by its name, the page of the run says what it waits for. */
  const waitInLine = (time: Date) => ctx.waitFor(IN_LINE + input.key, { until: latest(time) })
  let refusedInLine = 0
  let crowded = 0
  let hasWaited = false
  let hasWaitedForRoom = false
  // Which model a role means, only the client knows. When it says that this one is stopped, the next question names it
  let stopped: Pick<StopQuestion, 'model' | 'connection'> = {}
  for (let round = 1; ; round++) {
    if (until !== null && ctx.now() >= until) return { kind: 'overdue' }
    const key = round === 1 ? input.key : `${input.key}/again-${round}`
    const saved = await oneCall(input, key, stopped, { again: hasWaited, forRoom: hasWaitedForRoom }, waiting)
    addUse(use, saved, input.waitsForModel)
    if (saved.taken.length > 0) await settle(input, key, saved.taken)
    const over = () => void input.room!.endCall({ areaId: input.scope.areaId, runId: input.scope.runId, callKey: key }).catch(() => {})
    if (saved.kind === 'limit') {
      const { hit, cut } = saved
      if (cut) await report(key, cut.answer, cut.note, cut.isCounted && { over })
      const what = waitsFor(hit.code)
      if (what === null) return { kind: 'limit', hit }
      await ctx.sleepUntil(latest(later(ctx.now(), pauseFor(what))))
      continue
    }
    if (saved.kind === 'not_wanted') return saved
    if (saved.kind === 'crowded') {
      if (input.isAskedOnce) return { kind: 'limit', hit: { code: 'budget_reached', message: 'Other agents have taken what is left of a shared budget.' } }
      await ctx.sleepUntil(latest(later(ctx.now(), CROWDED_MS[Math.min(crowded++, CROWDED_MS.length - 1)]!)))
      continue
    }
    if (saved.kind === 'no_room') {
      if (saved.until === null || input.isAskedOnce) return { kind: 'limit', hit: { code: 'budget_over', message: saved.message } }
      await ctx.waitFor(roomSignal(input.key), { until: latest(new Date(saved.until)) })
      hasWaitedForRoom = true
      continue
    }
    if (saved.kind === 'in_line') {
      // the vendor answers: nothing is away, and no time of waiting for that is used up
      waiting.for = null
      await waitInLine(new Date(saved.until))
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
    const { isCounted, shown, lists } = saved
    await report(key, answer, saved.note, { ...(shown && { shown }), ...(lists && { lists }), ...(isCounted && { over }) })
    if (answer.kind === 'answer') return answer.ended === 'enough' ? { kind: 'not_wanted' } : { kind: 'answered', answer: { ...answer, ended: answer.ended } }
    if (answer.code === 'stopped' && !input.goesElsewhere) {
      // The next question names the model and finds the stop. When it finds none, the client could not ask, and may ask again after a while
      if (stopped.model !== undefined || answer.model === null) await ctx.sleepUntil(latest(later(ctx.now(), RETRY_AFTER_MS[0]!)))
      stopped = answer.model ? { model: answer.model.model, connection: answer.model.connection } : {}
      continue
    }
    // they have read the beginning of an answer that broke off: another one would take it back, so they decide
    if (saved.isShown) return { kind: 'failed', answer, triedOften: false, isShown: true }
    if (input.goesElsewhere) return { kind: 'failed', answer, triedOften: false }
    // one question that is refused again and again, while the vendor takes those of others, is too much for the account by itself
    if (answer.inLine && canComeBack(input) && ++refusedInLine < MOST_REFUSED) {
      waiting.for = null
      await waitInLine(later(ctx.now(), retryWait(0, answer.retryAfterMs)))
      continue
    }
    const what = waitsFor(answer.code)
    if (what === null && !RETRIED.has(answer.code)) return { kind: 'failed', answer, triedOften: false }
    if (what === null) waiting.for = null
    const isTooLong = input.isWatched && (answer.retryAfterMs ?? 0) > LONGEST_WATCHED_MS
    const wait = what !== null ? pauseFor(what) : isTooLong || input.isAskedOnce ? undefined : (input.isWatched ? WATCHED_RETRY_AFTER_MS : RETRY_AFTER_MS)[retries++]
    if (wait === undefined) return { kind: 'failed', answer, triedOften: true }
    await ctx.sleepUntil(latest(later(ctx.now(), retryWait(wait, answer.retryAfterMs))))
  }
}

/**
 * It may wait for its turn at a vendor that takes only so many questions in a minute, and holds no place and no budget meanwhile. Somebody in front of a screen hears soon that
 * there is no answer, and where another model can be asked, that one is.
 */
const canComeBack = ({ isWatched, isAskedOnce, goesElsewhere }: ModelStepInput): boolean => !isWatched && !isAskedOnce && !goesElsewhere

async function oneCall(input: ModelStepInput, key: string, stopped: Pick<StopQuestion, 'model' | 'connection'>, { again, forRoom }: { again: boolean; forRoom: boolean }, waiting: Waiting): Promise<SavedCall> {
  const { ctx, models, stops, room, limits, budgets, shared, use, scope, who, atWork } = input
  const leftMs = Math.max(0, limits.activeMs - use.activeMs)
  const lost = { calls: 0, interrupted: 0, cost: 0, tokens: 0 }
  const taken: SavedCall['taken'] = []
  let model: ModelName | null = null
  /** What came of the call that this program has made, until the engine has it. */
  let answered: ModelAnswer | null = null
  const step = ctx.step(
    key,
    async (_attempt, stepSignal, interrupted): Promise<Json> => {
      // the run would go on with what it began with, while somebody has repaired it or has given the area another model for one that stays away
      if (waiting.for === 'repair' || waiting.times > RETRY_AFTER_MS.length) await models.takeRepair?.(input.request)
      const mostOf = async (request: ModelRequest, pictureTokens: number) => {
        const price = await models.highestCost(request)
        model = price.model ?? null
        const tokens = highestTokens(request, input.counted, pictureTokens)
        const ofOne: HighestUse = { cost: price.kind === 'cost' ? moneyToBillionths(price.usd, 'up') : null, tokens }
        if (input.ofRuntime) {
          const without = { ...request, instructions: request.instructions.slice(0, -input.ofRuntime) }
          const less = await models.highestCost(without)
          const more = Buffer.byteLength(request.instructions.slice(-input.ofRuntime))
          ofOne.ofRuntime = { cost: ofOne.cost !== null && less.kind === 'cost' ? Math.max(0, ofOne.cost - moneyToBillionths(less.usd, 'up')) : 0, tokens: Math.ceil(more / 2) }
        }
        // a model can be left for the next one of its list after it began to work, and then two are paid
        const ofTwo = price.kind === 'cost' && price.usdOfTwo !== undefined ? { cost: moneyToBillionths(price.usdOfTwo, 'up'), tokens: 2 * tokens } : null
        const highest = ofTwo ?? ofOne
        // A program that stopped in the middle of the call has paid for it, and could not write down how much. It is no call of the agent: a
        // new version of the Runtime must not take one from it
        if (interrupted > lost.interrupted) {
          lost.interrupted = interrupted
          lost.cost += interrupted * (highest.cost ?? 0)
          lost.tokens += interrupted * highest.tokens
        }
        return { ofOne, ofTwo }
      }
      if (interrupted > 0) {
        const pictures = allPictures(input.request).map((one) => ({ ...one, jpeg: '' }))
        await mostOf(withPictures(input.request, pictures), pictures.length === 0 ? 0 : ((await models.takesPictures?.(input.request)) ?? 0))
      }
      const watch = await input.watch?.()
      if (watch?.enough.aborted) return { kind: 'not_wanted', ms: 0, lost, taken }
      // a step that asks by itself has no agent: a stop of the area, of its workflow or of the model holds it all the same
      for (const agentId of who.agentIds.length === 0 ? [undefined] : who.agentIds) {
        const stop = await stops.covering({ areaId: scope.areaId, runId: scope.runId, ...(agentId !== undefined && { agentId }), workflowId: who.workflowId, ...stopped }, { scope, step: input.key, again })
        if (stop) return { kind: 'stopped', stopId: stop.stopId, ms: 0, lost, taken }
      }
      const backIn = canComeBack(input) ? ((await models.comesBackIn?.(input.request)) ?? null) : null
      if (backIn !== null) return { kind: 'in_line', until: later(ctx.now(), backIn).toISOString(), ms: 0, lost, taken }
      const checked = await input.check(input.request, stepSignal)
      const { note, pictureTokens = 0, open } = checked
      /** What leaves. Whatever is written down of the call is `request`. */
      const asSent = (one: ModelRequest) => (open ? open.read(one) : one)
      if (note.verdict !== 'pass') return { kind: 'held', note: note as unknown as Json, ms: 0, lost, taken }
      let { request } = checked
      const weigh = async () => {
        const { ofOne, ofTwo } = await mostOf(asSent(request), pictureTokens)
        // no money for two is no reason to stop: then the model that is asked keeps its time
        const highest = ofTwo !== null && limitForModelCall(withLost(use, lost), limits, ofTwo) === null ? ofTwo : ofOne
        return { ofOne, ofTwo, highest, hit: limitForModelCall(withLost(use, lost), limits, highest) }
      }
      let weight = await weigh()
      // the text of the pages is there too, so no step ends because of its pictures
      const goesWithout = async () => {
        if (allPictures(request).length === 0) return false
        request = withPictures(request, [])
        weight = await weigh()
        return true
      }
      if (weight.hit) await goesWithout()
      if (weight.hit) return { kind: 'limit', hit: { ...weight.hit }, ms: 0, lost, taken }
      let { highest } = weight
      let most = { cost: highest.cost ?? 0, tokens: highest.tokens }
      if (shared.length > 0) {
        const blocked = unweighable(shared, highest)
        const take = (next: HighestUse) => {
          highest = next
          // whoever has set a shared budget could not know the words of the Runtime either
          most = { cost: Math.max(0, (next.cost ?? 0) - (next.ofRuntime?.cost ?? 0)), tokens: Math.max(0, next.tokens - (next.ofRuntime?.tokens ?? 0)) }
          return budgets.take({ areaId: scope.areaId, budgets: shared, most, lastsMs: leftMs + GRACE_MS })
        }
        let answer = blocked ? ({ kind: 'reached', hit: blocked } as const) : await take(highest)
        if (answer.kind !== 'taken' && highest === weight.ofTwo) answer = await take(weight.ofOne)
        if (answer.kind === 'reached' && !blocked && (await goesWithout())) answer = await take(weight.ofOne)
        if (answer.kind === 'reached') return { kind: 'limit', hit: { ...answer.hit }, ms: 0, lost, taken }
        if (answer.kind === 'wait') return { kind: 'crowded', ms: 0, lost, taken }
        // until the call says what it used, it counts with the most
        taken.push({ id: answer.id, ...most })
      }
      // the last thing before the call: from here on it counts as on its way
      const may = await room?.askCall({
        areaId: scope.areaId, runId: scope.runId, step: input.step, agentId: who.agentIds[0] ?? null, callKey: key, place: input.key, most: { usd: highest.cost === null ? null : asMoney(highest.cost), tokens: highest.tokens }, lastsMs: leftMs + GRACE_MS,
        hasWaited: forRoom, ...(input.isAskedOnce ? { patienceMs: 0 } : input.isWatched && { patienceMs: LONGEST_WATCHED_MS }),
      })
      if (may && may.kind !== 'goes') {
        for (const one of taken) Object.assign(one, { cost: 0, tokens: 0 })
        return { kind: 'no_room', until: may.kind === 'waits' ? may.until.toISOString() : null, message: may.message, ms: 0, lost, taken }
      }
      const isCounted = may?.isCounted === true
      const endsHere = async () => {
        // when this fails too, its place is free after its time
        if (isCounted) await room!.endCall({ areaId: scope.areaId, runId: scope.runId, callKey: key }).catch(() => {})
      }
      const { cost: usd, tokens } = weight.ofOne
      const unknown: ModelAnswer = {
        kind: 'failed', code: 'canceled', message: '', retryAfterMs: null, model, tries: model ? [{ connection: model.connection, model: model.model, failure: 'canceled' }] : [],
        usage: { input: Math.max(0, tokens - request.maxOutputTokens), output: request.maxOutputTokens, cacheRead: 0, cacheWrite: 0, estimated: true }, costUsd: usd === null ? null : asMoney(usd),
      }
      if (atWork && !(await atWork.begins(key, request, unknown))) {
        await endsHere()
        for (const one of taken) Object.assign(one, { cost: 0, tokens: 0 })
        throw new RunCanceled(scope.runId, 'The run is over.')
      }

      const timer = new AbortController()
      const time = timeAtWork(leftMs, () => timer.abort())
      // of a call that was cut off, nobody knows what the vendor counts. It counts with the most that it can have cost
      const countAsLost = () => {
        lost.calls++
        lost.cost += most.cost
        lost.tokens += most.tokens
      }
      /** What came of it. Null: whoever makes the call only broke it off. */
      let answer: ModelAnswer | null = null
      try {
        const call = () => models.call({ ...asSent(request), tellsWhenCut: true, ...(input.isWatched && { isWatched: true as const }), ...(waiting.for === 'vendor' && { awaySince: waiting.since }), ...(weight.ofTwo !== null && highest !== weight.ofTwo && { onePaid: true as const }) }, AbortSignal.any([stepSignal, timer.signal]), watch, time.rests)
        answer = await (watch?.during?.(call) ?? call())
        if (!stepSignal.aborted && !(answer.kind === 'failed' && answer.code === 'canceled')) {
          answered = answer
          await watch?.ends(answer)
          if (canComeBack(input) && answer.kind === 'failed' && answer.inLine && answer.tries.length === 0) {
            await atWork?.breaksOff(key, request, { ...unknown, usage: null, costUsd: '0', tries: [] })
            await endsHere()
            for (const one of taken) Object.assign(one, { cost: 0, tokens: 0 })
            return { kind: 'in_line', until: later(ctx.now(), answer.retryAfterMs ?? 0).toISOString(), ms: 0, lost, taken }
          }
          if (taken.length > 0) Object.assign(taken.at(-1)!, useOf(answer))
          // the first thing that is written down of it
          const kept = { answer: await input.clean(answer, stepSignal, open), note, ...(answer.hadPictures && { shown: checked.shown }), ...(answer.kind === 'answer' && checked.lists && { lists: { all: checked.lists, savedUsd: answer.shorterUsd ?? null } }) } as unknown as { [key: string]: Json }
          return { kind: 'called', ...kept, ms: time.ms(), lost, taken, ...(watch?.hasShown() && { isShown: true }), ...(isCounted && { isCounted: true }) }
        }
      } catch (error) {
        if (!stepSignal.aborted && !timer.signal.aborted) {
          watch?.drop()
          countAsLost()
          await endsHere()
          throw error
        }
      } finally {
        time.ends()
      }
      // The call was cut off
      watch?.drop()
      countAsLost()
      const came: ModelAnswer = answer ?? unknown
      const isSent = wasSent(came)
      // No step of a canceled run begins any more. Its end writes the call down and gives back its place
      if (stepSignal.aborted || !isSent) if (!(await atWork?.breaksOff(key, request, came))) await endsHere()
      if (!stepSignal.aborted) {
        // nobody has looked at the words yet, so they are not kept
        const told = came.kind === 'answer' ? { ...came, message: { role: 'assistant', text: '', toolCalls: [], vendor: null } } : came
        return { kind: 'limit', hit: { ...outOfTime(limits) }, ...(isSent && { cut: { answer: told, note, ...(isCounted && { isCounted: true }) } as unknown as Json }), ms: time.ms(), lost, taken }
      }
      if (answer && taken.length > 0) await budgets.settle(scope.areaId, taken.at(-1)!.id, useOf(answer)).catch(() => {})
      throw stepSignal.reason
    },
    modelOptions(leftMs),
  )
  const saved = await step.catch(async (error: unknown) => {
    // the answer was there, and the engine took nothing of this run any more
    if (answered && RunCanceled.is(error)) await atWork?.breaksOff(key, input.request, answered)
    throw error
  })
  // a version before the shared budgets saved nothing about them, and its runs go on in this one
  return { taken: [], ...(saved as object) } as unknown as SavedCall
}

function addUse(use: StepUse, saved: SavedCall, waitsForModel: boolean): void {
  Object.assign(use, withLost(use, saved.lost))
  const { cost, tokens } = saved.kind === 'called' ? useOf(saved.answer) : { cost: 0, tokens: 0 }
  // A request that the provider turned away used nothing, so it is no call: an outage must not look like a limit. Nor does its time count for a
  // step that waits for its model: a provider that takes a question and says nothing would use it up in a few calls
  const isUsed = saved.kind !== 'called' || saved.answer.kind === 'answer' || tokens > 0 || cost > 0
  Object.assign(use, plus(use, { calls: saved.kind === 'called' && isUsed ? 1 : 0, cost, tokens, ms: isUsed || !waitsForModel ? saved.ms : 0 }))
}

function useOf({ usage, costUsd, left }: ModelAnswer): CallUse {
  const tokensOf = (one: typeof usage | undefined) => (one ? one.input + one.output + one.cacheRead + one.cacheWrite : 0)
  return { cost: costUsd === null ? 0 : moneyToBillionths(costUsd, 'up'), tokens: tokensOf(usage) + tokensOf(left?.usage) }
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

function withLost(use: StepUse, { calls, interrupted = 0, cost, tokens }: SavedCall['lost']): StepUse {
  return { ...plus(use, { calls, cost, tokens, ms: 0 }), unsaid: use.unsaid + calls + interrupted }
}

export function plus(use: StepUse, more: { calls: number; cost: number; tokens: number; ms: number }): StepUse {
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
 * two bytes: real texts have three to four bytes for each token, also in Arabic and Chinese. Pictures count each time:
 * nobody says whether the last call, whose tokens are known, had them.
 */
export function highestTokens(request: ModelRequest, counted: { messages: number; tokens: number }, pictureTokens = 0): number {
  const pictures = allPictures(request)
  const texts = withPictures(request, pictures.map(({ jpeg: _, ...named }) => named)).messages
  const rest = counted.messages === 0 ? [request.instructions, request.tools, texts] : texts.slice(counted.messages)
  return counted.tokens + Math.ceil(Buffer.byteLength(JSON.stringify(rest)) / 2) + pictures.length * pictureTokens + request.maxOutputTokens
}

/** How long a step waits before it asks a model again that has been away for so long. */
export const awayPauseMs = (awayMs: number): number => Math.min(Math.max(Math.round(awayMs / 4), AWAY_PAUSE_MS.least), AWAY_PAUSE_MS.most)

export function retryWait(waitMs: number, askedMs: number | null): number {
  return Math.min(Math.max(waitMs, askedMs ?? 0), LONGEST_WAIT_MS)
}

function later(now: Date, ms: number): Date {
  return new Date(now.getTime() + ms)
}

/** How long a call has been at work, and its end when it may not go on. Its time in the line of a vendor is no work. */
function timeAtWork(mostMs: number, isOver: () => void) {
  let before = 0
  let since: number | null = performance.now()
  const ms = () => before + (since === null ? 0 : performance.now() - since)
  const begin = () => setTimeout(isOver, Math.min(Math.max(0, mostMs - before), LONGEST_TIMER_MS))
  let timeout = begin()
  return {
    ms: () => Math.round(ms()),
    ends: () => clearTimeout(timeout),
    rests(isResting: boolean): void {
      if (isResting === (since === null)) return
      clearTimeout(timeout)
      before = ms()
      since = isResting ? null : performance.now()
      if (!isResting) timeout = begin()
    },
  }
}
