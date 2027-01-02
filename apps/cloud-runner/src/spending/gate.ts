/**
 * Before each call to a model: may it use up what it can cost (CTL-1, docs/cloud/budgets.md, "In a workspace")?
 *
 * The organisation's budgets are kept by the platform. The runner holds a small part of what is left in a purse, one for each person and kind of work, and
 * asks for more when a call can cost more than the purse still has. So most calls ask nobody, twenty threads cannot each take the last dollar, and a
 * platform that is away for a moment stops nothing.
 *
 * - A call holds the most that it can cost, and gives back what it did not use. After a few calls of an agent "the most" is four times its dearest of the
 *   last ones: hardly any answer is as long as it may be.
 * - A call counts as soon as it is over, by what the provider's answer said (`measure.ts`). The engine's report of the turn takes the place of that.
 * - What no report ever holds, because a turn was broken off or the runner was killed, is reported from here.
 * - A model that costs nothing is never held, also at the end of a budget. One whose price nobody knows counts as nothing, and does not start at the end.
 *
 * All of it only while the platform says `spend` in its heartbeat answers.
 */
import { randomUUID } from 'node:crypto'
import type { BudgetEnd } from '@nexgile/platform-client'
import { SPEND_MICROUSD_MAX, SPEND_PURSES_MAX, type RunnerSpendPurse, type RunnerSpendRequest, type RunnerSpendResponse, type RunnerSpendState } from '@nexgile/platform-client/internal'
import { agentOf, costOfUse, NO_TOKENS, type KeptUse, type Replaces, type SpendBook, type Who } from './book.ts'
import type { UsedTokens } from './measure.ts'
import { costOf, costOfAnswer, mostOf, type KnownPrice } from './prices.ts'
import type { SentTokens } from './sent.ts'

/** What a purse holds and does not need goes back after this long without a call. */
export const IDLE_MS = 15_000
/** A purse with nothing open is closed after this long. */
export const CLOSE_MS = 60_000
/** The platform hears at least this often what was used, so that others see what is left. */
export const TELL_MS = 60_000
/** How long a call waits for a platform that does not answer, or for others who hold what is left. */
export const PATIENCE_MS = 10 * 60_000
/** An answer that a budget is at its end holds for this long: twenty calls that wait ask once. A budget that changes ends it, and so does whoever asks to go on. */
const END_KEPT_MS = 3_000
/** The answer of a model whose longest answer nobody knows. */
const SOME_OUTPUT = 32_000
/** From this many calls of an agent on, its next one holds four times the dearest of the last five. */
const KNOWN_CALLS = 3
const LAST_CALLS = 5
const TIMES_DEAREST = 4
/** What was measured of an agent that is over, and that no report took, is reported after this long. */
export const LEFT_OVER_MS = 20_000

export interface CallOf {
  /** The agent's own id: a chat's, or that of one made for a moment (`title-<chat>`). */
  agent: string
  model: string
  price: KnownPrice | null
  /** What another model costs at the same connection: a provider can answer with one that was not asked for. */
  priceOfAnother?: (model: string) => KnownPrice | null
  /** The most that it sends, by its size: what is held for it. */
  inputTokens: number
  /** What it probably sends, which is what it counts as when nobody hears any more how it ended. */
  sent?: SentTokens
  /** Null: the request does not say. */
  outputTokens: number | null
  connectionKind: 'byok' | 'platform'
}

export type Answer = { state: 'go'; call: Held } | { state: 'ended'; end: BudgetEnd } | { state: 'unreachable' }

export interface Held {
  /** The call is over. Null: it never reached the model. */
  done(used: UsedTokens | null): void
}

/** What an agent used and nobody reported, by model. */
export interface LeftOver extends Who {
  agent: string
  sessionId: string | null
  purse: string | null
  connectionKind: 'byok' | 'platform'
  model: string
  tokens: UsedTokens
  cost: number
  priced: boolean
}

export interface SpendGateOptions {
  book: SpendBook
  ask: (request: RunnerSpendRequest) => Promise<RunnerSpendResponse>
  /** For whom an agent works now, and in which chat. */
  whoOf: (agent: string) => Who & { sessionId: string | null }
  /** Whether a turn of this chat goes on: its use is reported when it ends. */
  isWorking: (sessionId: string) => boolean
  report: (left: LeftOver) => void
  /** Whether reports of a purse still wait to be sent. */
  isWaiting?: (purse: string) => boolean
  log?: (fields: Record<string, unknown>, level?: 'info' | 'warn') => void
  now?: () => number
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
}

interface Purse extends Who {
  id: string
  key: string
  granted: number
  held: Map<string, number>
  version: number
  lastCallAt: number
  toldAt: number
  told: number
  end: { end: BudgetEnd; until: number } | null
  /** One question at a time. */
  asking: Promise<unknown>
  isClosing: boolean
}

const keyOf = ({ payer, work }: Who): string => `${work}|${payer ?? ''}`
const most = (n: number): number => Math.min(SPEND_MICROUSD_MAX, Math.max(0, Math.ceil(n)))

const sleepFor = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(done, ms)
    function done() {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    signal?.addEventListener('abort', done, { once: true })
    if (signal?.aborted) done()
  })

export class SpendGate {
  private state: RunnerSpendState | null
  /** The platform said how it is since this runner started. */
  private known = false
  private mayWait = true
  private readonly waiting = new Set<() => void>()
  private readonly purses = new Map<string, Purse>()
  private readonly dearest = new Map<string, number[]>()
  private readonly lastUseAt = new Map<string, number>()
  private readonly now: () => number
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>

  constructor(private readonly o: SpendGateOptions) {
    this.now = o.now ?? Date.now
    this.sleep = o.sleep ?? sleepFor
    // What the runner before this one knew holds until the platform says something else, also when it is away just now
    this.state = o.book.state()
  }

  /** `spend` of a heartbeat answer. Undefined: the organisation keeps no budgets in money, or its platform is older. */
  setState(spend: RunnerSpendState | undefined): void {
    const wasOff = this.known && this.state === null
    this.known = true
    // The end that a purse heard of may be over: what waits asks again now, and hears nothing of the next change if it asked too early
    if (spend?.version !== this.state?.version) for (const purse of this.purses.values()) purse.end = null
    this.state = spend ?? null
    if (spend) this.o.book.keepState(spend)
    else if (!wasOff) {
      this.purses.clear()
      this.o.book.forget()
    }
    for (const wake of [...this.waiting]) wake()
    this.waiting.clear()
  }

  /** Whether uses of models are counted for budgets. */
  isOn(): boolean {
    return this.state !== null
  }

  /** Whether a call can count: the platform did not say yet that it keeps no budgets. */
  mayCount(): boolean {
    return this.state !== null || (!this.known && this.mayWait)
  }

  /** A runner that has just started, and knows nothing of the one before it: its first call waits for a moment for the platform's word. */
  private async whenKnown(signal?: AbortSignal): Promise<void> {
    if (this.known || this.state || !this.mayWait) return
    await Promise.race([new Promise<void>((resolve) => this.waiting.add(resolve)), this.sleep(5_000, signal)])
    this.mayWait = false
  }

  private hasRoom(purse: Purse, need: number): boolean {
    if (this.state && purse.version !== this.state.version) return false
    return this.left(purse) >= need
  }

  private left(purse: Purse): number {
    return purse.granted - this.o.book.usedFrom(purse.id) - this.o.book.measuredFrom(purse.id) - this.heldIn(purse)
  }

  private heldIn(purse: Purse): number {
    let sum = 0
    for (const one of purse.held.values()) sum += one
    return sum
  }

  private purseFor(who: Who): Purse {
    const key = keyOf(who)
    const open = this.purses.get(key)
    if (open && !open.isClosing) return open
    const purse: Purse = { id: randomUUID(), key, payer: who.payer, work: who.work, granted: 0, held: new Map(), version: -1, lastCallAt: this.now(), toldAt: 0, told: 0, end: null, asking: Promise.resolve(), isClosing: false }
    this.purses.set(key, purse)
    this.o.book.open({ id: purse.id, payer: who.payer, work: who.work, used: 0 })
    return purse
  }

  /** The most that this call can cost. */
  private needOf(call: CallOf): number {
    if (!call.price) return 1
    const output = Math.min(call.outputTokens ?? Number.POSITIVE_INFINITY, call.price.mostOutput ?? Number.POSITIVE_INFINITY)
    const all = Math.max(1, mostOf(call.price, call.inputTokens, Number.isFinite(output) ? output : SOME_OUTPUT))
    const last = this.dearest.get(call.agent) ?? []
    return most(last.length >= KNOWN_CALLS ? Math.min(all, Math.max(1, TIMES_DEAREST * Math.max(...last))) : all)
  }

  /**
   * Before a turn: whether a budget is at its end for whoever it works for. Null: it may start. `isAskedAgain`: a person says that there is more now, and what
   * was heard a moment ago does not count.
   */
  async before(agent: string, price: KnownPrice | null, signal?: AbortSignal, isAskedAgain = false): Promise<BudgetEnd | null> {
    await this.whenKnown(signal)
    // What a turn before it used, and that no report took, was for whoever that one worked for
    if (this.state) this.reportLeftOver({ agent })
    if (!this.state?.budgets || price?.isFree) return null
    const purse = this.purseFor(this.o.whoOf(agent))
    if (isAskedAgain) purse.end = null
    const got = await this.room(purse, 1, signal)
    return got.state === 'ended' ? got.end : null
  }

  /** Before a call. It goes, or a budget is at its end; `unreachable`: nobody can say, for ten minutes now. */
  async enter(call: CallOf, signal?: AbortSignal): Promise<Answer> {
    await this.whenKnown(signal)
    if (!this.state) return { state: 'go', call: { done: () => {} } }
    const { sessionId, ...who } = this.o.whoOf(call.agent)
    const id = randomUUID()
    const need = this.needOf(call)
    let purse: Purse | null = null
    if (this.state.budgets && !call.price?.isFree) {
      purse = this.purseFor(who)
      const got = await this.room(purse, need, signal, id)
      if (got.state !== 'go') return got
    }
    const certain: UsedTokens = { ...NO_TOKENS, ...(call.sent ?? { input: call.inputTokens }) }
    const use: Omit<KeptUse, 'models'> = { ...who, purse: purse?.id ?? null, sessionId, connectionKind: call.connectionKind }
    this.o.book.begin(id, { agent: call.agent, model: call.model, tokens: certain, cost: costOf(call.price, certain), priced: call.price !== null, use })
    let isOver = false
    return {
      state: 'go',
      call: {
        done: (used) => {
          if (isOver) return
          isOver = true
          const { cost, priced } = used ? costOfAnswer(call, used) : { cost: 0, priced: false }
          this.o.book.end(id, used && { tokens: used, cost, priced })
          this.lastUseAt.set(call.agent, this.now())
          if (used) this.dearest.set(call.agent, [...(this.dearest.get(call.agent) ?? []), cost].slice(-LAST_CALLS))
          if (purse) {
            purse.held.delete(id)
            purse.lastCallAt = this.now()
          }
        },
      },
    }
  }

  /**
   * Waits until the purse has room, and asks for it. `call`: it holds the room in the same moment, before another one can see it as free; without one
   * nobody waits.
   */
  private async room(purse: Purse, need: number, signal: AbortSignal | undefined, call?: string): Promise<{ state: 'go' } | { state: 'ended'; end: BudgetEnd } | { state: 'unreachable' }> {
    const since = this.now()
    let failures = 0
    let isFirst = true
    const take = (): boolean => {
      if (this.state?.budgets && !this.hasRoom(purse, need)) return false
      if (call) {
        purse.held.set(call, need)
        purse.lastCallAt = this.now()
      }
      return true
    }
    for (;;) {
      if (signal?.aborted) return { state: 'unreachable' }
      if (take()) return { state: 'go' }
      if (purse.end && purse.end.until > this.now()) return { state: 'ended', end: purse.end.end }
      const answer = await this.inTurn(purse, async () => {
        // Somebody before us may have asked for enough, or heard of the end
        if (take()) return 'go' as const
        if (purse.end && purse.end.until > this.now()) return purse.end.end
        const said = await this.askFor(purse, need)
        return said === 'go' && !take() ? 100 : said
      })
      if (answer === 'go') return { state: 'go' }
      if (typeof answer === 'object') return { state: 'ended', end: answer }
      // Others hold what is left, or nobody answers
      if (answer === 'failed') failures += 1
      if (!call) return { state: 'go' }
      if (isFirst) this.o.log?.({ result: answer === 'failed' ? 'unreachable' : 'waits', purse: purse.id, work: purse.work, effect: 'the next call to the model waits' }, answer === 'failed' ? 'warn' : 'info')
      isFirst = false
      if (this.now() - since > PATIENCE_MS) return { state: 'unreachable' }
      await this.sleep(answer === 'failed' ? Math.min(15_000, 1_000 * 2 ** Math.min(failures, 4)) : Math.max(50, answer), signal)
    }
  }

  private inTurn<T>(purse: Purse, work: () => Promise<T>): Promise<T> {
    const next = purse.asking.then(work, work)
    purse.asking = next.catch(() => undefined)
    return next
  }

  /** A platform that knows budgets of groups hears that this runner does too; one of a release before would refuse the word. */
  private ask(purses: RunnerSpendPurse[]): Promise<RunnerSpendResponse> {
    return this.o.ask({ purses, ...(this.state?.groups ? { groups: true as const } : {}) })
  }

  /** 'go', the end of a budget, 'failed', or how long to wait. */
  private async askFor(purse: Purse, need: number): Promise<'go' | BudgetEnd | 'failed' | number> {
    let response: RunnerSpendResponse
    try {
      response = await this.ask([this.say(purse, need)])
    } catch {
      return 'failed'
    }
    if (this.state && response.version > this.state.version) this.o.book.keepState((this.state = { ...this.state, version: response.version }))
    const answer = response.purses.find(({ id }) => id === purse.id)
    if (!answer) return 'failed'
    purse.granted = answer.grantedMicrousd
    purse.version = response.version
    purse.toldAt = this.now()
    if (answer.state === 'granted') {
      purse.end = null
      return 'go'
    }
    // An answer from before the last change of the budgets: asked once more
    if (answer.state === 'ended' && this.state && response.version < this.state.version) return 50
    if (answer.state === 'ended' && answer.end) {
      purse.end = { end: answer.end, until: this.now() + END_KEPT_MS }
      return answer.end
    }
    return answer.retryMs ?? 1_500
  }

  private say(purse: Purse, need: number, isDone = false): RunnerSpendPurse {
    const used = this.o.book.usedFrom(purse.id)
    const measured = this.o.book.measuredFrom(purse.id)
    purse.told = used + measured
    return {
      id: purse.id,
      payer: purse.payer,
      work: purse.work,
      usedMicrousd: most(used),
      measuredMicrousd: most(measured),
      heldMicrousd: most(this.heldIn(purse)),
      needMicrousd: most(need),
      ...(isDone ? { done: true } : {}),
    }
  }

  /** What a report says of whose use it is. Empty while the platform keeps no budgets. */
  ofReport(agent: string): (Who & { purse: string | null }) | null {
    if (!this.state) return null
    const use = this.o.book.use(agent)
    if (use) return { payer: use.payer, work: use.work, purse: use.purse }
    const { payer, work } = this.o.whoOf(agent)
    return { payer, work, purse: this.purses.get(keyOf({ payer, work }))?.id ?? null }
  }

  /** What a report of this much holds that was reported from here before it. */
  reportedEarly(agent: string, cost: number, note: string): { tokens: UsedTokens; cost: number } | null {
    return this.state ? this.o.book.reportedEarly(agent, cost, note) : null
  }

  /** A turn of this chat is over, and its report `note` comes when the chat is saved. */
  turnIsOver(agent: string, note: string): void {
    if (this.state) this.o.book.putAside(agent, note)
  }

  /** A report of the engine is on its way: it takes the place of what was measured. The platform hears it at once. */
  reported(report: string, r: { agent: string | null; note?: string; purse: string | null; cost: number; replaces: Replaces }): void {
    this.o.book.report(report, r)
    const purse = [...this.purses.values()].find(({ id }) => id === r.purse)
    if (purse) void this.tell([purse])
  }

  /** Tells what was used, and gives back what no call holds. */
  private async tell(purses: readonly Purse[], done: ReadonlySet<Purse> = new Set()): Promise<boolean> {
    if (!this.state?.budgets || purses.length === 0) return false
    const asked = purses.slice(0, SPEND_PURSES_MAX)
    try {
      const response = await this.ask(asked.map((purse) => this.say(purse, 0, done.has(purse))))
      for (const purse of asked) {
        const answer = response.purses.find(({ id }) => id === purse.id)
        if (answer) purse.granted = answer.grantedMicrousd
        purse.toldAt = this.now()
      }
      return true
    } catch {
      return false
    }
  }

  /** This agent asks no more. */
  forget(agent: string): void {
    this.dearest.delete(agent)
    this.lastUseAt.delete(agent)
  }

  /** Every few seconds: gives back what nobody needs, tells what was used, closes what is over, and reports what no report took. */
  async look(): Promise<void> {
    if (!this.state) return
    this.reportLeftOver()
    const now = this.now()
    const due: Purse[] = []
    const done = new Set<Purse>()
    for (const purse of this.purses.values()) {
      if (purse.held.size > 0 || purse.isClosing) {
        if (now - purse.toldAt >= TELL_MS) due.push(purse)
        continue
      }
      const idle = now - purse.lastCallAt
      const isEmpty = this.o.book.measuredFrom(purse.id) === 0 && !(this.o.isWaiting?.(purse.id) ?? false)
      if (idle >= CLOSE_MS && isEmpty) {
        due.push(purse)
        done.add(purse)
        purse.isClosing = true
      } else if ((idle >= IDLE_MS && this.left(purse) > 0) || (now - purse.toldAt >= TELL_MS && this.o.book.usedFrom(purse.id) + this.o.book.measuredFrom(purse.id) !== purse.told)) due.push(purse)
    }
    if (due.length === 0) return
    const isTold = await this.tell(due, done)
    for (const purse of done) {
      if (isTold) {
        this.o.book.close(purse.id)
        if (this.purses.get(purse.key) === purse) this.purses.delete(purse.key)
      } else purse.isClosing = false
    }
  }

  /** What was measured of an agent that is over and in no report: a turn that somebody stopped, a title that came too late. */
  private reportLeftOver(of: 'idle' | 'all' | { agent: string } = 'idle'): void {
    const busy = new Set(this.o.book.calls().map(([, call]) => call.agent))
    for (const [agent, use] of this.o.book.uses()) {
      // Its report is on its way. Only a start can find one that never came
      if (of !== 'all' && agentOf(agent).isAside) continue
      if (typeof of === 'object') {
        if (agent !== of.agent || busy.has(agent)) continue
      } else if (of === 'idle') {
        if (busy.has(agent) || (use.sessionId !== null && this.o.isWorking(use.sessionId))) continue
        if (this.now() - (this.lastUseAt.get(agent) ?? 0) < LEFT_OVER_MS) continue
        this.forget(agent)
      }
      for (const [model, one] of Object.entries(use.models)) {
        if (one.tokens.input + one.tokens.output + one.tokens.cacheRead + one.tokens.cacheWrite === 0) {
          this.o.book.report(randomUUID(), { agent, purse: null, cost: 0, replaces: { model } })
          continue
        }
        this.o.report({ agent, sessionId: use.sessionId, purse: use.purse, payer: use.payer, work: use.work, connectionKind: use.connectionKind, model, tokens: one.tokens, cost: one.cost, priced: one.priced })
      }
    }
  }

  /**
   * After a start: what the runner that was here before left behind. The reports that were on their way are counted already (`reported`), so what is left
   * was in none. Its purses are closed; the platform keeps them open for the last reports.
   */
  recover(): { calls: number; uses: number } {
    const calls = this.o.book.settleCalls()
    const uses = this.o.book.uses().length
    this.reportLeftOver('all')
    for (const { id, payer, work } of this.o.book.purses()) {
      const key = `before|${id}`
      if ([...this.purses.values()].some((purse) => purse.id === id)) continue
      this.purses.set(key, { id, key, payer, work, granted: 0, held: new Map(), version: -1, lastCallAt: 0, toldAt: 0, told: 0, end: null, asking: Promise.resolve(), isClosing: false })
    }
    return { calls, uses }
  }

  /** The runner stops: everything goes back at once. */
  async stop(): Promise<void> {
    if (!this.state) return
    for (const [agent] of this.o.book.uses()) this.reportLeftOver({ agent })
    await this.tell([...this.purses.values()])
  }

  /** What was measured and not reported yet, for tests and the health line. */
  open(): { purses: number; measured: number } {
    return { purses: this.purses.size, measured: this.o.book.uses().reduce((sum, [, use]) => sum + costOfUse(use), 0) }
  }
}
