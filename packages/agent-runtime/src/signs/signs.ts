/**
 * Whether an agent answers (LIB-1, docs/agents/connect-studio.md#whether-an-agent-answers). Its package can have a question for it that
 * changes nothing (`sign_of_life`). It goes to the model of the agent about once an hour, with the title and the description of the agent and
 * nothing else: no tool, no part of a case. So people hear that a model, its key or its price is missing before a case needs it.
 *
 * What the questions cost is held to a cent: in no 24 hours do those of one agent cost more. Before each one, the highest cost that it can
 * have is added to what the others did cost. Several programs share the work through the database.
 */
import type { Agent, AgentPackage } from '@nexgile/agent-spec/schema'
import { moneyToBillionths } from '../agent-step/index.ts'
import type { Clock, ContentChecks, ModelClient, ModelFailure, ModelRequest, Stops } from '../contracts/index.ts'
import { addSignCost, holdDueSign, listAgentSigns, putAgentSign, putNextSign, type QuestionCost, type Store } from '../store/index.ts'

export interface SignsDeps {
  store: Store
  clock: Pick<Clock, 'now'>
  models: ModelClient
  stops: Pick<Stops, 'covering'>
  content: Pick<ContentChecks, 'check'>
  /** What new runs of an area take now. */
  releasesOf(areaId: string): Promise<Array<{ digest: string; pkg: AgentPackage }>>
  /** Never gets a word of the answer. */
  log: { info(event: string, details: Record<string, string | number | null>): void; warn(event: string, details: Record<string, string | number | null>): void }
  /** Shorter in a test. */
  answerWithinMs?: number
}

const HOUR = 60 * 60_000
const DAY = 24 * HOUR
/** What the questions to one agent may cost in 24 hours, in billionths of a dollar: a cent. */
export const MOST_FOR_A_DAY = 10_000_000
/** An agent that does not answer is asked again sooner, so that it is seen when it does. */
const AGAIN_MS = 15 * 60_000
const ANSWER_WITHIN_MS = 60_000
/** One sentence. That it is cut off does not matter: the agent has answered. */
const ANSWER_TOKENS = 32
const AT_ONCE = 4

type Problem = ModelFailure | 'too_late' | 'too_dear' | 'content_held'

interface Asked {
  package: string
  agent: string
  digest: string
  request: ModelRequest
}

export class SignsOfLife {
  /** By the release and the agent: the question as the area lets it out, or null when it holds it back. */
  private readonly checked = new Map<string, ModelRequest | null>()

  constructor(private readonly deps: SignsDeps) {}

  /** One round over an area: once a minute. Each agent is asked when it is due, and one that is slow does not hold up the others. */
  async round(areaId: string, signal?: AbortSignal): Promise<{ asked: number }> {
    const all = (await this.deps.releasesOf(areaId)).flatMap(({ digest, pkg }) =>
      Object.values(pkg.agents).flatMap((agent) => (agent.sign_of_life ? [{ package: pkg.manifest.name, agent: agent.id, digest, request: requestOf(areaId, digest, agent) }] : [])),
    )
    if (all.length === 0) return { asked: 0 }
    const now = this.deps.clock.now()
    const signs = new Map((await this.deps.store.inArea(areaId, listAgentSigns, 'signs.list')).map((sign) => [`${sign.package} ${sign.agent}`, sign]))
    const dueAt = (one: Asked) => signs.get(`${one.package} ${one.agent}`)?.nextAt?.getTime() ?? 0
    const due = all.filter((one) => dueAt(one) <= now.getTime()).sort((a, b) => dueAt(a) - dueAt(b))
    let asked = 0
    const errors: unknown[] = []
    const next = async (): Promise<void> => {
      for (let one = due.shift(); one && !signal?.aborted; one = due.shift()) {
        try {
          if (await this.ask(areaId, one, signal)) asked++
        } catch (error) {
          errors.push(error)
        }
      }
    }
    await Promise.all(Array.from({ length: AT_ONCE }, next))
    if (errors.length > 0) throw errors[0]
    return { asked }
  }

  /** False: it was not asked, because it was not allowed, it would cost too much, or another program did it. */
  private async ask(areaId: string, one: Asked, signal?: AbortSignal): Promise<boolean> {
    const { clock, models, stops, store } = this.deps
    // a person has stopped it: that it does not answer is no news, and it costs nothing either
    if (await stops.covering({ areaId, agentId: one.agent })) return false
    const request = await this.letOut(areaId, one, signal)
    if (!request) return this.notAsked(areaId, one, 'content_held', DAY)
    const price = await models.highestCost(request)
    if (price.kind === 'price_unknown') {
      // each agent has a limit for its money, so it cannot ask this model in a run either
      const now = clock.now()
      const isDue = await store.inArea(areaId, async (tx) => {
        const costs = await holdDueSign(tx, { ...one, now })
        if (costs) await putNextSign(tx, one, { at: later(now, AGAIN_MS), costs })
        return costs !== null
      }, 'signs.no_price')
      if (isDue) await this.note(areaId, one, { answers: false, tookMs: 0, problem: 'price_unknown' })
      return isDue
    }
    const most = moneyToBillionths(price.usd, 'up')
    if (most > MOST_FOR_A_DAY) return this.notAsked(areaId, one, 'too_dear', HOUR)

    const before = clock.now()
    // the question counts with the most that it can cost until its end is known: a program that is killed has paid for it
    const isMine = await store.inArea(areaId, async (tx) => {
      const costs = (await holdDueSign(tx, { ...one, now: before }))?.filter(isLately(before))
      if (!costs) return false
      const at = whenAffordable(costs, most, before)
      if (at) await putNextSign(tx, one, { at, costs })
      else await putNextSign(tx, one, { at: whenNext(most, most, before, HOUR), costs: [...costs, [before.getTime(), most]] })
      return at === null
    }, 'signs.take')
    if (!isMine) return false

    const timer = new AbortController()
    const timeout = setTimeout(() => timer.abort(), this.deps.answerWithinMs ?? ANSWER_WITHIN_MS)
    const started = performance.now()
    let cost: string | null = null
    let sign: { answers: boolean; problem: Problem | null }
    try {
      const answer = await models.call(request, signal ? AbortSignal.any([signal, timer.signal]) : timer.signal)
      cost = answer.costUsd
      if (answer.kind === 'failed' && answer.code === 'stopped') {
        await this.settle(areaId, one, before, most, cost ?? '0', AGAIN_MS)
        return false
      }
      // a model that thinks before it speaks can use up the few tokens with it: it has answered all the same
      const isAnswer = answer.kind === 'answer' && (answer.message.text.trim() !== '' || answer.ended === 'length')
      sign = { answers: isAnswer, problem: isAnswer ? null : answer.kind === 'failed' ? answer.code : 'broken_answer' }
    } catch (error) {
      if (!timer.signal.aborted) {
        // the program stops, and the next one asks when the money of this question is there again
        if (signal?.aborted) return false
        throw error
      }
      sign = { answers: false, problem: 'too_late' }
    } finally {
      clearTimeout(timeout)
    }
    const tookMs = Math.round(performance.now() - started)
    await this.settle(areaId, one, before, most, cost, sign.answers ? HOUR : AGAIN_MS)
    await this.note(areaId, one, { ...sign, tookMs })
    return true
  }

  /** The question as the content checks of the area let it out. Null: they hold it back. It is the same text for as long as the release is active, so they look at it once. */
  private async letOut(areaId: string, one: Asked, signal?: AbortSignal): Promise<ModelRequest | null> {
    const key = JSON.stringify([areaId, one.digest, one.agent])
    const known = this.checked.get(key)
    if (known !== undefined) return known
    const { instructions, messages: [message] } = one.request
    const question = message!.role === 'user' ? message!.text : ''
    const { verdict, value } = await this.deps.content.check({ areaId, caseId: `sign-of-life:${one.package}:${one.agent}`, release: one.digest, place: 'to_model', value: { instructions, question }, notForHarm: ['instructions'] }, signal)
    const checked = value as { instructions: string; question: string }
    const request: ModelRequest | null = verdict === 'pass' ? { ...one.request, textsOf: [], instructions: checked.instructions, messages: [{ role: 'user', text: checked.question }] } : null
    this.checked.set(key, request)
    if (this.checked.size > MOST_CHECKED) this.checked.delete(this.checked.keys().next().value!)
    return request
  }

  private async notAsked(areaId: string, one: Asked, problem: Problem, againMs: number): Promise<false> {
    const now = this.deps.clock.now()
    const isNew = await this.deps.store.inArea(areaId, async (tx) => {
      const before = (await listAgentSigns(tx)).find((sign) => sign.package === one.package && sign.agent === one.agent)?.problem ?? null
      const costs = await holdDueSign(tx, { ...one, now })
      if (costs) await putNextSign(tx, one, { at: later(now, againMs), costs, problem })
      return costs !== null && before !== problem
    }, 'signs.not_asked')
    if (isNew) this.deps.log.warn('agent_not_asked', { area: areaId, package: one.package, agent: one.agent, code: problem })
    return false
  }

  /** What the question did cost takes the place of the most that it could. `cost` null: nobody knows, so the most stays. */
  private async settle(areaId: string, one: Asked, at: Date, most: number, cost: string | null, againMs: number): Promise<void> {
    const now = this.deps.clock.now()
    const did = cost === null ? most : Math.min(most, moneyToBillionths(cost, 'up'))
    await this.deps.store.inArea(areaId, async (tx) => {
      // the row is not due now, and this program is the one that asks
      const costs = (await holdDueSign(tx, { ...one, now: NEVER })) ?? []
      const others = costs.filter(isLately(now)).filter(([time, its]) => time !== at.getTime() || its !== most)
      await putNextSign(tx, one, { at: whenNext(did, most, now, againMs), costs: did > 0 ? [...others, [at.getTime(), did]] : others })
      if (did > 0) await addSignCost(tx, { ...one, at, costUsd: usdOf(did) })
    }, 'signs.settle')
  }

  private async note(areaId: string, one: Asked, sign: { answers: boolean; tookMs: number; problem: Problem | null }): Promise<void> {
    const before = await this.deps.store.inArea(areaId, (tx) => putAgentSign(tx, one, { ...sign, at: this.deps.clock.now() }), 'signs.note')
    const about = { area: areaId, package: one.package, agent: one.agent }
    if (!sign.answers && before !== false) this.deps.log.warn('agent_does_not_answer', { ...about, code: sign.problem })
    if (sign.answers && before === false) this.deps.log.info('agent_answers_again', about)
  }
}

/** Releases of all areas together that are active and have a question: more than any Runtime has. */
const MOST_CHECKED = 10_000
/** After every time at which a row can be due. */
const NEVER = new Date('9999-01-01T00:00:00Z')

const later = (from: Date, ms: number): Date => new Date(from.getTime() + ms)
const isLately = (now: Date) => ([at]: QuestionCost): boolean => at > now.getTime() - DAY
const usdOf = (billionths: number): string => `${Math.floor(billionths / 1e9)}.${String(billionths % 1e9).padStart(9, '0')}`

/** Null: now. Else when enough of the others are older than a day. */
export function whenAffordable(costs: readonly QuestionCost[], most: number, now: Date): Date | null {
  let sum = costs.reduce((all, [, cost]) => all + cost, 0)
  if (sum + most <= MOST_FOR_A_DAY) return null
  for (const [at, cost] of costs.toSorted((a, b) => a[0] - b[0])) {
    sum -= cost
    if (sum + most <= MOST_FOR_A_DAY) return new Date(at + DAY)
  }
  return later(now, DAY)
}

/** Spreads the questions over the day: a dear one waits so long that the next ones of its kind find room. */
export function whenNext(did: number, most: number, now: Date, leastMs: number): Date {
  const room = MOST_FOR_A_DAY - most
  return later(now, Math.max(leastMs, room <= 0 ? DAY : Math.min(DAY, (did / room) * DAY)))
}

export function requestOf(areaId: string, digest: string, agent: Agent): ModelRequest {
  return {
    areaId, releaseDigest: digest, role: agent.model, thinks: false, maxOutputTokens: ANSWER_TOKENS, tools: [],
    instructions: [`You are "${agent.title}".`, agent.description, 'This is a check whether you can answer. Nobody waits for it and nothing comes of it. Answer the question in one short sentence.'].filter(Boolean).join('\n'),
    messages: [{ role: 'user', text: agent.sign_of_life!.question }],
    ...(agent.temperature !== undefined && { temperature: Number(agent.temperature) }),
    ...(agent.top_p !== undefined && { topP: Number(agent.top_p) }),
    ...(agent.model_labels && { labels: agent.model_labels }),
  }
}
