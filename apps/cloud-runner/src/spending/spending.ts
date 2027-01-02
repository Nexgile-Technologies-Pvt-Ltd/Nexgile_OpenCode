/**
 * Budgets in money in a workspace (CTL-1, docs/cloud/budgets.md, "In a workspace"): the gate in front of the models (`gate.ts`) put together with who asks
 * (the engine), what a model costs (`prices.ts`), what is reported (`telemetry/usage.ts`) and the platform.
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { BudgetEndNotice } from '@nexgile/core/types'
import type { BudgetEnd } from '@nexgile/platform-client'
import { RunnerSpendResponse, type RunnerSpendState, type SpendPayer } from '@nexgile/platform-client/internal'
import { temporaryConnection } from '@nexgile/shared/agent/key-broker'
import type { VoiceMeter } from '@nexgile/server-core/services'
import type { RunBudgets } from '@nexgile/server-core/sessions'
import type { LlmConnection } from '@nexgile/shared/config'
import { profileModelPrices } from '@nexgile/shared/config/profile-settings'
import type { AskedRequest, SpendPass } from '../key-proxy/proxy.ts'
import type { PlatformApi } from '../platform-api.ts'
import type { MeteredSpending, SideUsageInput } from '../telemetry/usage.ts'
import { sideSessionId } from '../telemetry/usage.ts'
import { costOfUse, NO_TOKENS, SpendBook, type Who } from './book.ts'
import { SpendGate } from './gate.ts'
import type { UsedTokens } from './measure.ts'
import { SentSizes } from './sent.ts'
import { costOf, costOfAnswer, freeModelOf, priceOf, type KnownPrice } from './prices.ts'
import { askedModel, isLater } from './request.ts'
import { createVoiceMeter, speakerOf } from './voice.ts'
import { isOtherWork, typistOf } from '@nexgile/server-core/services/code-completion/agent-name'

export const SPENDING_FILE = 'cloud-spending.json'
/** How often what is idle is given back and what no report took is looked for. */
const LOOK_MS = 5_000
/** How long the agent has to stop by itself at the end of a budget, before its request is answered. */
const STOP_MS = 10_000

/** What the engine says of its chats. */
export interface SpendingEngine {
  sessionIds: () => Iterable<string>
  has: (sessionId: string) => boolean
  connectionOf: (sessionId: string) => string | undefined
  modelOf: (sessionId: string) => string | undefined
  /** The connection that a chat takes for which nobody chose one. */
  newChatConnection: () => string | undefined
  /** Whose budget a chat's work counts for, and as what. */
  spendingOf: (sessionId: string) => { payer: string | null; work: Who['work'] }
  isWorking: (sessionId: string) => boolean
  /**
   * Whether what the chat itself may cost has room for one more request; without, its turn is being stopped. Where it may cost only so much, it wants to
   * hear what the request cost, in USD: null is nothing, undefined that nobody knows the price.
   */
  hasRoom: (sessionId: string) => Promise<boolean | { ended: (usd: number | null | undefined) => void }>
  /** A budget is at its end: the turn stops, and the chat says why. */
  stopAtBudget: (sessionId: string, end: BudgetEndNotice) => void
  /** Somebody changed a budget: what waits for money asks again. */
  budgetsChanged: () => void
  /** Every now and then: the wait of a chat may be over. */
  look: () => void
}

export interface SpendingOptions {
  configDir: string
  api: Pick<PlatformApi, 'call'>
  token: () => string
  connection: (slug: string) => LlmConnection | null
  /** All that this workspace has. */
  connections: () => LlmConnection[]
  hostedConnection: string
  /** Reports what no engine reported (`UsageMeter.onSideUsage`). */
  report: (used: SideUsageInput) => void
  /** The events that wait to be sent, for the purses that they name. */
  waiting: () => Iterable<{ type: string; data?: unknown }>
  log?: (fields: Record<string, unknown>, level?: 'info' | 'warn') => void
  stopMs?: number
  lookMs?: number
}

export interface Spending {
  /** Before a request to a model leaves (`key-proxy/proxy.ts`). */
  pass: (request: AskedRequest, signal: AbortSignal) => Promise<SpendPass>
  /** Whether uses of models are counted. */
  isOn: () => boolean
  /** Whether requests of a connection without a key come this way too: they are counted, or one of them has a price, and a task may cost only so much. */
  isForAll: () => boolean
  /** For the reports of the use. */
  metered: MeteredSpending
  setEngine: (engine: SpendingEngine) => void
  /** `spend` of a heartbeat answer. */
  onHeartbeat: (spend: RunnerSpendState | undefined) => void
  /** Before a turn: the budget that is at its end for whoever it works for. `isAskedAgain`: a person says that there is more now. */
  before: (sessionId: string, isAskedAgain?: boolean) => Promise<BudgetEndNotice | null>
  /** Before a run of an automation has a chat (`RunBudgets`). */
  beforeRun: RunBudgets
  /** For recordings that the runner sends to a provider itself. */
  voice: VoiceMeter
  /** The turns that were over when the runner stopped are counted: what is left of it was in none of them. */
  settled: () => void
  stop: () => Promise<void>
}

/** A run of an automation that has no chat yet: `to-begin:<id of the automation>:<its own id>`. */
const RUN = 'to-begin:'
const automationIn = (agent: string): string => `automation:${agent.slice(RUN.length, agent.lastIndexOf(':'))}`
const isPayer = (value: string | null): value is NonNullable<SpendPayer> => value !== null && /^(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|run:[0-9a-f-]{36}|automation:[A-Za-z0-9_-]{1,100})$/i.test(value)

export function createSpending(o: SpendingOptions): Spending {
  let engine: SpendingEngine | null = null
  let isSettled = false
  let isRecovered = false
  let timer: ReturnType<typeof setInterval> | null = null

  /** The chat that an agent belongs to: its own, or the one whose title it writes. */
  const sessionOf = (agent: string): string | null => {
    if (!engine) return null
    return engine.has(agent) ? agent : (sideSessionId(agent, engine.sessionIds()) ?? null)
  }
  const whoOf = (agent: string): Who & { sessionId: string | null } => {
    const speaker = speakerOf(agent)
    if (speaker !== undefined) return { payer: isPayer(speaker) ? speaker : null, work: 'transcription', sessionId: null }
    if (agent.startsWith(RUN)) return { payer: isPayer(automationIn(agent)) ? automationIn(agent) : null, work: 'automation', sessionId: null }
    const typist = typistOf(agent)
    if (typist !== undefined) return { payer: isPayer(typist) ? typist : null, work: isOtherWork(agent) ? 'other' : 'typing', sessionId: null }
    const sessionId = sessionOf(agent)
    if (!engine || !sessionId) return { payer: null, work: 'chat', sessionId: null }
    const { payer, work } = engine.spendingOf(sessionId)
    return { payer: isPayer(payer) ? payer : null, work, sessionId }
  }
  const connectionOf = (slug: string | undefined): LlmConnection | null => (slug ? (o.connection(slug) ?? temporaryConnection(slug)) : null)
  const kindOf = (slug: string | undefined) => (slug === o.hostedConnection ? ('platform' as const) : ('byok' as const))

  const book = new SpendBook(join(o.configDir, SPENDING_FILE), (reason) =>
    o.log?.({ result: 'unreadable', reason, effect: 'a new book is begun; the platform counts what the purses of the old one held' }, 'warn'),
  )
  const sizes = new SentSizes()
  const gate = new SpendGate({
    book,
    ask: (body) => o.api.call({ method: 'POST', route: 'spend', token: o.token(), body, schema: RunnerSpendResponse }),
    whoOf,
    isWorking: (sessionId) => engine?.isWorking(sessionId) ?? false,
    isWaiting: (purse) => {
      for (const { type, data } of o.waiting()) if (type === 'usage.ai_tokens' && (data as { purse?: unknown } | undefined)?.purse === purse) return true
      return false
    },
    report: (left) =>
      o.report({
        ...(left.sessionId ? { sessionId: left.sessionId } : {}),
        agent: left.agent,
        model: left.model,
        connectionKind: left.connectionKind,
        // A dictation is measured in money alone (voice.ts)
        ...(speakerOf(left.agent) === undefined
          ? {
              tokens: { input: left.tokens.input, output: left.tokens.output, cacheRead: left.tokens.cacheRead, cacheWrite: left.tokens.cacheWrite },
              ...((left.work === 'typing' || isOtherWork(left.agent)) && left.payer ? { userId: left.payer } : {}),
            }
          : { tokens: NO_TOKENS, isByTime: true, ...(left.payer ? { userId: left.payer } : {}) }),
        costUsd: left.cost / 1e6,
        left: { model: left.model, fields: { payer: left.payer, work: left.work, ...(left.purse ? { purse: left.purse } : {}), priced: left.priced } },
      }),
    ...(o.log ? { log: o.log } : {}),
  })

  /** What a killed runner left is looked at once: when the platform said that it counts, and when the saved turns are counted. */
  const recover = () => {
    if (isRecovered || !isSettled || !gate.isOn()) return
    isRecovered = true
    const { calls, uses } = gate.recover()
    if (calls + uses > 0) o.log?.({ result: 'recovered', calls, uses })
  }

  /** What a chat says of the end of a budget: whose it is, and with which model it can go on now. */
  const noticeOf = (sessionId: string, { limitKey: _, group, ...end }: BudgetEnd): BudgetEndNotice => {
    const { payer } = whoOf(sessionId)
    const freeModel = freeModelOf(o.connections(), engine?.connectionOf(sessionId))
    return { ...end, ...(group ? { group: group.name } : {}), ...(end.scope !== 'organization' && payer && !payer.includes(':') ? { person: payer } : {}), ...(freeModel ? { freeModel } : {}) }
  }
  /** The engine ends the turn with a message of its own, and with it this request: until then it is not answered. */
  const untilStopped = (signal: AbortSignal): Promise<void> =>
    new Promise((resolve) => {
      if (signal.aborted) return resolve()
      const late = setTimeout(resolve, o.stopMs ?? STOP_MS)
      signal.addEventListener('abort', () => (clearTimeout(late), resolve()), { once: true })
    })
  let version: number | null = null
  let isHeard = false

  const metered: MeteredSpending = {
    fieldsOf({ agent, isBeside, sessionId, connectionSlug, model, tokens, costUsd }) {
      const whose = gate.ofReport(agent)
      if (!whose) return null
      const connection = connectionOf(connectionSlug ?? (sessionId ? engine?.connectionOf(sessionId) : undefined))
      const price = priceOf(connection, model ?? null)
      // A free request beside a turn that costs is not what the turn costs
      const measured = isBeside ? undefined : book.use(agent)
      const isMeasured = measured !== undefined && Object.keys(measured.models).length > 0
      const isPriced = price !== null || (isMeasured && Object.values(measured.models).every((one) => one.priced)) || costUsd > 0
      const counted = budgetUsdOf({ connection, price, tokens, costUsd, measuredUsd: isMeasured && Object.values(measured.models).every((one) => one.priced) ? costOfUse(measured) / 1e6 : null })
      return { payer: whose.payer, work: whose.work, ...(whose.purse ? { purse: whose.purse } : {}), priced: isPriced, ...(counted === null ? {} : { budgetUsd: counted }) }
    },
    turnIsOver: (agent, note) => gate.turnIsOver(agent, note),
    reportedEarly: (agent, cost, note) => gate.reportedEarly(agent, cost, note),
    reported: (report, spent) => {
      gate.reported(report, spent)
      return true
    },
  }

  return {
    isOn: () => gate.isOn(),
    isForAll: () =>
      gate.isOn() || o.connections().some((one) => one.authType === 'none' && (one.models ?? []).some((model) => priceOf(one, typeof model === 'string' ? model : model.id)?.isFree === false)),
    metered,
    voice: createVoiceMeter({
      gate,
      kindOf,
      report: o.report,
      // Another model of the chat's list does not listen
      noticeOf: (agent, end) => {
        const { freeModel: _, ...notice } = noticeOf(agent, end)
        return notice
      },
    }),
    setEngine: (next) => {
      engine = next
    },
    onHeartbeat(spend) {
      // With the first one of a runner all that waits asks once. Whether a budget was changed while there was none the book does not tell: the answer
      // to a report may have brought its version already, and the runner before this one may have gone before it asked
      const isFirst = !isHeard && spend !== undefined
      isHeard = true
      const isChanged = isFirst || (version ?? book.state()?.version ?? null) !== (spend?.version ?? null)
      gate.setState(spend)
      version = spend?.version ?? null
      if (isChanged) engine?.budgetsChanged()
      if (!spend) {
        if (timer) clearInterval(timer)
        timer = null
        return
      }
      recover()
      timer ??= setInterval(() => (void gate.look(), engine?.look()), o.lookMs ?? LOOK_MS)
    },
    settled() {
      isSettled = true
      recover()
    },
    async before(sessionId, isAskedAgain) {
      const end = await gate.before(sessionId, priceOf(connectionOf(engine?.connectionOf(sessionId)), engine?.modelOf(sessionId) ?? null), undefined, isAskedAgain)
      return end && noticeOf(sessionId, end)
    },
    async beforeRun({ automationId, connection: slug, model }) {
      if (!gate.mayCount()) return null
      const agent = `${RUN}${automationId}:${randomUUID()}`
      const connection = connectionOf(slug ?? engine?.newChatConnection())
      try {
        const end = await gate.before(agent, priceOf(connection, model ?? connection?.defaultModel ?? null))
        return end && noticeOf(agent, end)
      } finally {
        gate.forget(agent)
      }
    },
    async pass({ sessionId: agent, connectionSlug, method, path, body, encoding }, signal) {
      const asked = askedModel(method, path, body, encoding)
      // The limit of a task holds whether the organisation keeps budgets or not. Its agent sends its next step in the moment in which its turn is stopped, when the
      // chat does not work any more: that step is asked for too, and what somebody asks for beside the turn is not
      const isOfAgent = !!asked && !!engine?.has(agent) && (asked.hasTools || engine.isWorking(agent))
      const room = !isOfAgent || (await engine!.hasRoom(agent))
      if (!room) {
        await untilStopped(signal)
        return { state: 'refused', status: 403, message: 'This work has used what it may cost. Do not try again.' }
      }
      // The price of the moment in which it goes out
      const connection = connectionOf(connectionSlug)
      const call = { model: (asked?.model ?? 'unknown').slice(0, 200), price: priceOf(connection, asked?.model ?? null), priceOfAnother: (model: string) => priceOf(connection, model) }
      const sent = sizes.of(agent, call.model, asked?.inputTokens ?? 0)
      const ended = (used: UsedTokens | null, isRough?: boolean) => {
        if (used && asked && !isRough) sizes.heard(agent, call.model, asked.inputTokens, used)
        if (room === true || !asked) return
        const answer = used && costOfAnswer(call, used)
        room.ended(answer && (answer.priced ? answer.cost / 1e6 : undefined))
      }
      if (!gate.mayCount()) return room === true || !asked ? null : { state: 'go', sent, done: ended }
      if (gate.isOn() && isLater(method, path)) return { state: 'refused', status: 403, message: 'The organisation counts what models cost, and a batch of requests cannot be counted. Ask the model directly.' }
      if (!asked) return null
      const answer = await gate.enter(
        {
          agent,
          ...call,
          inputTokens: asked.inputTokens,
          sent,
          outputTokens: asked.outputTokens,
          connectionKind: kindOf(connectionSlug),
        },
        signal,
      )
      if (answer.state === 'go') return { state: 'go', sent, done: (used, isRough) => (ended(used, isRough), answer.call.done(used)) }
      ended(null)
      if (answer.state === 'unreachable') return { state: 'refused', status: 503, message: 'The budget of this work could not be asked for ten minutes, so the model was not asked. Try again.' }
      const { end } = answer
      if (engine?.has(agent) && engine.isWorking(agent)) {
        engine.stopAtBudget(agent, noticeOf(agent, end))
        await untilStopped(signal)
      }
      return { state: 'refused', status: 403, message: endedText(end) }
    },
    async stop() {
      if (timer) clearInterval(timer)
      timer = null
      await gate.stop()
    },
  }
}

/** For the agent's own log and for work that no chat shows; the chat has its own words. */
const WHOSE: Readonly<Record<BudgetEnd['scope'], string>> = {
  organization: "The organisation's budget",
  group: 'The budget of the group that this work counts in',
  person: 'The budget of the person whom this work is for',
}
const endedText = (end: BudgetEnd): string =>
  `${WHOSE[end.scope]} is used up. Nothing that costs starts before ${end.resetsAt}. Do not try again.`

/**
 * What a report counts in the budgets where the engine's own amount is not it, in dollars; null: the engine's amount counts.
 * A person's prices for a connection of their own are for them to see; a budget goes by the list. An engine that knows no price says nought.
 */
function budgetUsdOf(r: { connection: LlmConnection | null; price: KnownPrice | null; tokens: { input: number; output: number; cacheRead: number; cacheWrite: number }; costUsd: number; measuredUsd: number | null }): number | null {
  const isEntered = profileModelPrices(r.connection?.modelSettings) !== undefined
  // Requests that broke off are in no engine's sum, and were paid for
  if (r.measuredUsd !== null && r.measuredUsd > r.costUsd * 1.05 + 0.001) return r.measuredUsd
  if (r.price === null) return null
  if (!isEntered && r.costUsd > 0) return null
  const counted = r.measuredUsd ?? costOf(r.price, r.tokens) / 1e6
  return Math.abs(counted - r.costUsd) < 1e-9 ? null : counted
}
