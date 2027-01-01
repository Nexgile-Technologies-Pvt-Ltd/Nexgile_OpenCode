/**
 * The company map for the chats of this computer (USE-2, docs/desktop/company-map.md), with its sign-in at Nexgile Cloud (`cloud-account.ts`).
 *
 * - **Where** it can be asked the platform says (`companyMap.places`): only for organisations that have the map, and only where the person may ask. It is used for a minute, and for ten
 *   seconds after an answer that did not come. Without a sign-in and without the switch there is nothing, and no chat hears of it.
 * - **A question** goes to the route that the web app's Ask uses, so the rights, the limits, the switches, the audit log and the number are the same.
 * - **An answer lives here, in the memory of the app**, for an hour and while the same person is signed in. The chat keeps the id of the question alone; who opens the chat later asks it
 *   again. The agent is not told what came out (`sessions/session-manager/map-questions.ts`).
 */
import type { CoworkRulesKnown, MAP_ASK_LIMITS, MapAskStep, MapPlaces } from '@nexgile/platform-client'
import { ASK_AGAIN_MS, type AskEnd } from '@nexgile/platform-client/ask-lines'
import type { OwnMapAnswers, OwnMapAsked, OwnMapCall, OwnMapEnd, OwnMapPlace, OwnMapProblem, OwnMapStep, OwnMapWhere } from '@nexgile/shared/cloud/company-map'
import { z } from 'zod'
import type { MapQuestion, MapQuestionsHost } from '../sessions/session-manager/map-questions'
import type { NexgileCloudAccount } from './cloud-account'
import { callCloud } from './cloud-call'
import { CloudMap, type CloudMapOptions } from './cloud-map'

const WHERE_MS = 60_000
/** After an answer that did not come. */
const AWAY_MS = 10_000
/** A turn of a chat does not wait longer to know whether it can ask. */
const LOOK_MS = 2_500
const KEPT_MS = 60 * 60_000
const KEPT = 200
/** What a rule let through is not asked about again in the questions that go on from it; the platform takes so many. */
const LET_THROUGH = 500
/** Said here and held to the client by its types: an engine starts without the client, which comes with the first call. */
const LONGEST: (typeof MAP_ASK_LIMITS)['questionChars'] = 4_000
const STEPS: Record<MapAskStep, true> = { read: true, look: true, count: true, wait: true }
const NOWHERE: OwnMapWhere = { state: 'none', address: null, places: [] }

const Id = z.uuid()
const Call = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('where') }),
  z.strictObject({ do: z.literal('look'), id: Id }),
  z.strictObject({ do: z.literal('wait'), id: Id }),
  z.strictObject({
    do: z.literal('ask'), id: Id, orgId: Id, question: z.string().trim().min(1).max(LONGEST).optional(), follows: Id.nullish(), timeZone: z.string().max(100).optional(),
    rules: z.custom<CoworkRulesKnown>((value) => typeof value === 'object' && value !== null).optional(),
  }),
  z.strictObject({ do: z.literal('step'), id: Id }),
  z.strictObject({ do: z.literal('stop'), id: Id }),
])

export interface OwnMapOptions extends Omit<CloudMapOptions, 'account' | 'clientName'> {
  account: CloudMapOptions['account'] & Pick<NexgileCloudAccount, 'getApiToken'>
  /** The Cloud address that this computer is signed in to and may use; null when there is none. */
  address(): string | null
  log: { warn(message: string): void }
  now?: () => number
  waits?: readonly number[]
}
type Known = Pick<CoworkRulesKnown, 'key' | 'through'>
/** A question while it is asked. `isLost`: nobody stopped it, and the sign-in that it was asked with is gone. `kept`: what a rule for messages did with its words. */
interface Going { stop: AbortController; isLost?: true; step: OwnMapStep | null; kept?: { message: string; underRules: NonNullable<OwnMapAsked['underRules']> } }

export class OwnMap implements MapQuestionsHost {
  private readonly cloud: CloudMap
  private read: { address: string; until: number; where: Promise<OwnMapWhere> } | null = null
  /** What was said last, so that a list of tools need not wait. */
  private known: OwnMapWhere = NOWHERE
  private readonly answers = new Map<string, { asked: OwnMapAsked; until: number }>()
  private readonly asking = new Map<string, Going & { asked: Promise<OwnMapAsked> }>()
  private readonly rules = new Map<string, Known>()
  private readonly listeners = new Set<() => void>()

  constructor(private readonly o: OwnMapOptions) {
    this.cloud = new CloudMap({ account: o.account, clientName: 'desktop-company-map', ...(o.fetch ? { fetch: o.fetch } : {}), ...(o.longestMs === undefined ? {} : { longestMs: o.longestMs }) })
  }

  private now(): number {
    return this.o.now?.() ?? Date.now()
  }

  /** Where chats can ask now: the tools and the windows follow it. */
  onChanged(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  private say(where: OwnMapWhere): void {
    const was = JSON.stringify([this.known, this.isOffered()])
    this.known = where
    if (was !== JSON.stringify([where, this.isOffered()])) for (const listener of this.listeners) listener()
  }

  /** Somebody signed in or out, or the address changed. What the one before asked is theirs. */
  accountChanged(): void {
    this.read = null
    if (this.known.address !== this.o.address()) {
      for (const one of this.asking.values()) {
        one.isLost = true
        one.stop.abort()
      }
      this.answers.clear()
      this.rules.clear()
      this.say(NOWHERE)
    }
  }

  isOffered(): boolean {
    return this.known.state !== 'none' && this.known.address === this.o.address()
  }

  async look(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([this.where(), new Promise<void>((resolve) => { timer = setTimeout(resolve, LOOK_MS) })]).finally(() => clearTimeout(timer))
  }

  /** Never throws. While the cloud does not answer it is what it was before. */
  where(): Promise<OwnMapWhere> {
    const address = this.o.address()
    if (address === null) {
      this.read = null
      this.say(NOWHERE)
      return Promise.resolve(NOWHERE)
    }
    if (this.read?.address === address && this.now() < this.read.until) return this.read.where
    const mine = { address, until: this.now() + WHERE_MS, where: Promise.resolve(NOWHERE) }
    mine.where = this.readWhere(address).then((found) => {
      if (this.read !== mine) return found ?? NOWHERE
      if (found === null) mine.until = this.now() + AWAY_MS
      const where = found ?? (this.known.address === address ? this.known : { ...NOWHERE, address })
      this.say(where)
      return where
    })
    this.read = mine
    return mine.where
  }

  private async readWhere(address: string): Promise<OwnMapWhere | null> {
    // also with a sign-in that was never asked for the map: the platform says whether another one is worth it
    const answer = await callCloud({ account: this.o.account, has: () => true, offers: async () => false }, async (at) => {
      const { createPlatformClient } = await import('@nexgile/platform-client')
      return createPlatformClient({ baseUrl: at.replace(/\/+$/, ''), auth: { type: 'token', token: () => this.o.account.getApiToken(at) }, clientName: 'desktop-company-map', ...(this.o.fetch ? { fetch: this.o.fetch } : {}) }).call('companyMap.places', {})
    }).catch(() => null)
    if (answer === null || answer.state === 'unreachable') return null
    // a cloud of before does not know the question, and a sign-in of long ago may not put it
    if (answer.state !== 'ok') return answer.state === 'refused' && answer.refusal.status >= 500 ? null : { ...NOWHERE, address }
    const { items } = answer.value as MapPlaces
    const placesWith = (refused: 'sign_in' | null): OwnMapPlace[] => items.filter((one) => one.refused === refused).map(({ organisation: { id, slug, name } }) => ({ id, slug, name }))
    const [open, later] = [placesWith(null), placesWith('sign_in')]
    return open.length > 0 ? { state: 'there', address, places: open } : later.length > 0 ? { state: 'sign_in', address, places: later } : { ...NOWHERE, address }
  }

  /** What a window of the app wants to know or to have done. */
  async call(input: unknown): Promise<OwnMapAnswers[OwnMapCall['do']]> {
    const call = Call.parse(input)
    switch (call.do) {
      case 'where': return this.where()
      case 'look': return this.asking.has(call.id) ? 'asking' : this.answerOf(call.id)
      case 'wait': return this.asking.get(call.id)?.asked ?? this.answerOf(call.id)
      case 'step': return this.asking.get(call.id)?.step ?? null
      case 'stop': this.asking.get(call.id)?.stop.abort(); return null
      case 'ask': return this.ask({ id: call.id, orgId: call.orgId, question: call.question ?? null, follows: call.follows ?? null, ...(call.timeZone !== undefined && { timeZone: call.timeZone }), ...(call.rules && { rules: call.rules }) })
    }
  }

  answerOf(id: string): OwnMapAsked | null {
    const kept = this.answers.get(id)
    if (!kept) return null
    if (this.now() < kept.until) return kept.asked
    this.answers.delete(id)
    return null
  }

  /** Never throws. The same question, asked twice at once, is one. */
  ask(question: MapQuestion & { rules?: CoworkRulesKnown; timeZone?: string }, signal?: AbortSignal): Promise<OwnMapAsked> {
    const going = this.asking.get(question.id)
    if (going) return going.asked
    const stop = new AbortController()
    const one: Going & { asked: Promise<OwnMapAsked> } = { stop, step: null, asked: Promise.resolve(null as never) }
    const end = () => stop.abort()
    signal?.addEventListener('abort', end)
    if (signal?.aborted) end()
    one.asked = this.askNow(question, one).finally(() => {
      signal?.removeEventListener('abort', end)
      if (this.asking.get(question.id) === one) this.asking.delete(question.id)
    })
    this.asking.set(question.id, one)
    return one.asked
  }

  private async askNow({ id, orgId, question, follows, rules: said, timeZone }: MapQuestion & { rules?: CoworkRulesKnown; timeZone?: string }, one: Going): Promise<OwnMapAsked> {
    const address = this.o.address() ?? ''
    const before = this.answerOf(id)
    const words = question ?? (before && !('answer' in before.end) ? before.question : null)
    const goesOnFrom = follows ?? before?.follows ?? null
    const known = this.rulesFor(id, goesOnFrom)
    // a word to a rule that asks: what was let through before stays so
    const rules = said ? { ...said, through: [...(known?.through ?? []), ...said.through] } : known
    const asked = (end: OwnMapEnd): OwnMapAsked => ({
      id, organisation: this.known.places.find((place) => place.id === orgId) ?? before?.organisation ?? null, address, follows: goesOnFrom, end,
      question: 'answer' in end ? end.answer.question : one.kept?.message ?? words ?? before?.question ?? null,
      ...(one.kept ? { underRules: one.kept.underRules } : before?.underRules && { underRules: before.underRules }),
    })
    const body = {
      id, timeZone: timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone, ...(words !== null && { question: words, follows: goesOnFrom }),
      ...(rules && { rules: { ...rules, through: rules.through.slice(-LET_THROUGH) } }),
    }
    const end = await this.send(orgId, body, one, rules).catch((error: unknown): OwnMapEnd => {
      // never what was asked or answered
      this.o.log.warn(`[company-map] a question could not be sent: ${error instanceof Error ? error.name : 'error'}`)
      return { problem: { why: 'away' } }
    })
    const result = asked(end)
    // the sign-in, a right or the switch is not what it was
    if ('problem' in end && ['signed_out', 'sign_in', 'access', 'off', 'source'].includes(end.problem.why)) this.read = null
    if (this.o.address() === address && !('stopped' in end && before)) this.keep(result)
    return result
  }

  private keep(asked: OwnMapAsked): void {
    this.answers.delete(asked.id)
    this.answers.set(asked.id, { asked, until: this.now() + KEPT_MS })
    for (const [id, { until }] of this.answers) if (this.answers.size > KEPT || until <= this.now()) this.answers.delete(id)
  }

  private rulesFor(id: string, follows: string | null): Known | undefined {
    const seen = new Set<string>()
    for (let one: string | null = id; one !== null && !seen.has(one); one = one === id ? follows : this.answers.get(one)?.asked.follows ?? null) {
      const known = this.rules.get(one)
      if (known) return known
      seen.add(one)
    }
    return undefined
  }

  private async send(orgId: string, body: { id: string; [field: string]: unknown }, one: Going, rules: Known | undefined): Promise<OwnMapEnd> {
    const { signal } = one.stop
    const stopped = () => void this.cloud.call({ do: 'stop', id: body.id })
    const ended = (): OwnMapEnd => (one.isLost ? { problem: { why: 'signed_out' } } : { stopped: true })
    signal.addEventListener('abort', stopped)
    try {
      for (let turn = 0; ; turn++) {
        if (signal.aborted) return ended()
        const answer = await this.cloud.call({ do: 'ask', orgId, body }, {
          // a newer platform may do something that this app has no word for
          onStep: (step) => { one.step = Object.hasOwn(STEPS, step.do) ? step : { do: 'read', source: null } },
          onRules: ({ key, through, message, did, rules: names, contact }) => {
            this.rules.set(body.id, { key, through: [...(rules?.through ?? []), ...through] })
            one.kept = { message, underRules: { did, rules: names, ...(contact && { contact }) } }
          },
        })
        if (signal.aborted) return ended()
        if (answer.state === 'ok') return endOf(answer.value as AskEnd | { stopped: true })
        const isAway = answer.state === 'unreachable' || (answer.state === 'refused' && answer.refusal.status >= 500)
        const wait = (this.o.waits ?? ASK_AGAIN_MS)[turn]
        // the same id: it is answered once, and another copy of the platform goes on with it
        if (!isAway || wait === undefined) return { problem: isAway ? { why: 'away' } : await problemOf(answer) }
        one.step = { do: 'wait', source: null }
        await pause(wait, signal)
      }
    } finally {
      signal.removeEventListener('abort', stopped)
    }
  }
}

function endOf(end: AskEnd | { stopped: true }): OwnMapEnd {
  if ('stopped' in end || 'answer' in end) return end
  if ('error' in end) return { problem: { why: end.error, ...(end.end && { end: end.end }) } }
  return end.ruled === 'asks' ? { asks: end } : { refused: end }
}

type Said = Exclude<Awaited<ReturnType<CloudMap['call']>>, { state: 'ok' } | { state: 'unreachable' }>
/** Why the platform did not take a question. */
async function problemOf(answer: Said): Promise<OwnMapProblem> {
  if (answer.state === 'signed_out') return { why: 'signed_out' }
  if (answer.state === 'sign_in_again') return { why: 'sign_in' }
  if (answer.state === 'not_offered') return { why: 'off' }
  const { status, code, details, retryAfterSeconds } = answer.refusal
  const { reason, requiredScopes } = (typeof details === 'object' && details !== null ? details : {}) as { reason?: unknown; requiredScopes?: unknown }
  const end = status === 402 || code === 'quota_exceeded' ? (await import('@nexgile/platform-client')).budgetEndOf(details) : null
  if (end) return { why: 'budget', end }
  if (code === 'feature_disabled') return { why: 'off' }
  if (reason === 'before') return { why: 'before' }
  // somebody else asked it, or its words were never sent
  if (status === 404 || reason === 'id_taken') return { why: 'gone' }
  if (status === 401) return { why: 'signed_out' }
  if (status === 403) return { why: requiredScopes === undefined ? 'access' : 'sign_in' }
  if (status === 429) return { why: 'limited_calls', seconds: retryAfterSeconds ?? 60 }
  return { why: 'away' }
}

const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve) => {
  const end = () => { clearTimeout(timer); signal.removeEventListener('abort', end); resolve() }
  const timer = setTimeout(end, ms)
  signal.addEventListener('abort', end)
  if (signal.aborted) end()
})
