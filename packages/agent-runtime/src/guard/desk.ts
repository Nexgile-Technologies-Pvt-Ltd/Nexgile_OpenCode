/**
 * Answers a program that asks (GRD-6): finds the named policies, the map of its talk and what holds for it, lets the checks look (`guard.ts`), and writes the call
 * down without any of its text. What it answers has been written down before.
 */
import type { ContentPolicy } from '../content-checks/policy.ts'
import type { SaysTopics } from '../content-checks/alone/try-fit.ts'
import type { MeaningFinder } from '../content-checks/meaning/finder.ts'
import type { OutsideCheck } from '../content-checks/outside-checks.ts'
import { createSealer, type Sealer } from '../content-checks/seal.ts'
import type { Json } from '../contracts/index.ts'
import { canonicalJson, inputDigest } from '../ledger/key.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import type { Store } from '../store/index.ts'
import { GuardBook } from './book.ts'
import { guard, type GuardAnswer, type GuardGiven, type GuardKind, restoreValue } from './guard.ts'
import { GuardMaps, type MapInUse, NoMap } from './maps.ts'
import { MapFull } from './map-state.ts'
import { mapOfCall, type NamedPolicy, nameOfPolicy } from './policy.ts'
import { type GuardLanguage, saysBlocked } from './says.ts'

export interface GuardAsker {
  areaId: string
  /** The program by its key, or a person who tries it. */
  by: { kind: 'access_key' | 'person'; id: string }
}
/** Which map a call belongs to: an answer before gave it, or the program has a name for the talk. */
interface OfTalk {
  map?: string | undefined
  talk?: string | undefined
  policies: readonly NamedPolicy[]
}
export interface GuardRequest extends OfTalk, GuardGiven {
  kind: GuardKind
  isBeginning?: boolean | undefined
  restore?: boolean | undefined
  language?: GuardLanguage | undefined
  /** A person has said yes to what an answer before asked. `by`: the name that the program has for them. */
  yes?: { ticket: string; by: string } | undefined
}

export interface GuardAnswered extends Omit<GuardAnswer, 'asks' | 'holdsOrder'> {
  /** Of the row in the book. */
  call: string
  /** For the next call of this talk. Null: nothing is hidden in it. */
  map: { id: string; until: Date } | null
  asks: { question: string; ticket: string; until: Date } | null
  policies: string[]
}

/** What the models may cost and have cost for one call. */
export interface GuardSpending {
  areaId: string
  policies: readonly NamedPolicy[]
  /** US dollars that they have cost so far, one amount for each question. */
  costs: string[]
  /** A question to a model was not asked, because the money of the day for one of the policies is spent. */
  isOver?: boolean
}

export interface GuardDeskOptions {
  store: Pick<Store, 'inArea'>
  keys: RuntimeKeys
  clock: { now(): Date }
  timeZoneOf(areaId: string): string
  /** The rules of the area with those of the organization. */
  policyOf(areaId: string): ContentPolicy
  meanings: MeaningFinder
  /** The servers of the company, and the model that looks for subjects. */
  outsideOf(spending: GuardSpending): readonly OutsideCheck[]
  topicsOf(spending: GuardSpending, policy: ContentPolicy, outside: readonly OutsideCheck[]): SaysTopics
  isStopped(areaId: string): Promise<boolean>
  sumOf(costs: readonly string[]): string
}

/** Why there is no answer. `ticket`: a yes to another question than the one that was asked, or one that is too old. `money`: that of the day for questions to a model is spent. */
export class GuardRefused extends Error {
  constructor(readonly why: 'map_ended' | 'map_not_here' | 'map_full' | 'ticket' | 'money') {
    super(why)
  }
}

const YES_HOURS = 24

export class GuardDesk {
  readonly book: GuardBook
  private readonly maps: GuardMaps
  private readonly sealer: Sealer

  constructor(private readonly options: GuardDeskOptions) {
    this.book = new GuardBook(options)
    this.maps = new GuardMaps(options)
    this.sealer = createSealer(options.keys)
  }

  async ask(asker: GuardAsker, request: GuardRequest, signal?: AbortSignal): Promise<GuardAnswered> {
    const began = performance.now()
    const { areaId, by } = asker
    const { kind, policies, isBeginning = false, yes, text, messages, tool, restore, language } = request
    const given: GuardGiven = { ...(text !== undefined && { text }), ...(messages && { messages }), ...(tool && { tool }) }
    const spending: GuardSpending = { areaId, policies, costs: [] }
    const question = inputDigest({ kind, given } as unknown as Json)
    const allowed = yes ? this.allowedBy(asker, yes.ticket, question) : []
    const row = (answer: Pick<GuardAnswer, 'result' | 'found' | 'gaps'>) => ({
      byKind: by.kind, byId: by.id, kind, isPiece: isBeginning, policies: policies.map(nameOfPolicy), result: answer.result, found: answer.found.map(({ at: _, ...find }) => find), gaps: answer.gaps,
      chars: charsOf(given), tookMs: Math.round(performance.now() - began), yesBy: yes?.by ?? null, costUsd: this.options.sumOf(spending.costs),
    })
    if (await this.options.isStopped(areaId)) {
      const stopped = { result: 'blocked', found: [{ what: 'stop', kind: 'area', name: null, rule: 'refuse', severity: 'high', count: 1, at: [] }], gaps: [] } satisfies Pick<GuardAnswer, 'result' | 'found' | 'gaps'>
      const call = await this.book.add(areaId, row(stopped))
      return { ...stopped, call, given: null, says: saysBlocked('stopped', language ?? 'en'), asks: null, only: null, notPutBack: [], settled: null, map: null, policies: policies.map(nameOfPolicy) }
    }

    const map = await this.mapOf(asker, request)
    const outside = this.options.outsideOf(spending)
    const policy = this.options.policyOf(areaId)
    const { asks, holdsOrder, ...answer } = await guard(
      { kind, policies, ...given, allowed, isBeginning, ...(restore !== undefined && { restore }), holdsOrder: map.holdsOrder, language },
      { policy, values: map.values, ref: map.ref, meanings: this.options.meanings, outside, topics: this.options.topicsOf(spending, policy, outside), signal },
    ).catch((error: unknown) => (spending.isOver ? Promise.reject(new GuardRefused('money')) : full(error)))
    const kept = await map.end({ holdsOrder }).catch(full)
    const call = await this.book.add(areaId, row(answer))
    return {
      ...answer,
      call,
      map: kept && { id: kept.map, until: kept.until },
      asks: asks && { question: asks.question, ...this.ticketFor(asker, question, [...allowed, ...asks.allow]) },
      policies: policies.map(nameOfPolicy),
    }
  }

  /** The values back into a text or the fields of a value. Nothing is looked at: whoever has the map of the talk knows them. */
  async restore<T extends Json>(asker: GuardAsker, { value, ...request }: OfTalk & { value: T }): Promise<{ value: T; notPutBack: string[]; call: string }> {
    const began = performance.now()
    const map = await this.mapOf(asker, request)
    const { value: back, unknown } = await restoreValue(value, map)
    const call = await this.book.add(asker.areaId, {
      byKind: asker.by.kind, byId: asker.by.id, kind: 'restore', isPiece: false, policies: request.policies.map(nameOfPolicy), result: canonicalJson(back) === canonicalJson(value) ? 'go_on' : 'changed', found: [], gaps: [],
      chars: charsOf({ tool: { name: '', answer: value } }), tookMs: Math.round(performance.now() - began), yesBy: null, costUsd: '0',
    })
    return { value: back, notPutBack: unknown, call }
  }

  private async mapOf({ areaId, by }: GuardAsker, { policies, map, talk }: OfTalk): Promise<MapInUse> {
    try {
      return await this.maps.open({ areaId, by: `${by.kind}:${by.id}`, ...mapOfCall(policies), map, talk })
    } catch (error) {
      if (error instanceof NoMap) throw new GuardRefused(error.why === 'ended' ? 'map_ended' : 'map_not_here')
      throw error
    }
  }

  private about = ({ areaId, by }: GuardAsker): string[] => ['guard yes', areaId, by.kind, by.id]

  /** What a yes counts for: exactly this question of this program, for a day. It is locked, so nobody can write one. */
  private ticketFor(asker: GuardAsker, question: string, allow: readonly string[]): { ticket: string; until: Date } {
    const until = new Date(this.options.clock.now().getTime() + YES_HOURS * 3_600_000)
    const { bytes, keyId } = this.sealer.seal(JSON.stringify({ question, allow: [...new Set(allow)], until: until.toISOString() }), this.about(asker))
    return { ticket: `ask.${Buffer.from(keyId).toString('base64url')}.${Buffer.from(bytes).toString('base64url')}`, until }
  }

  private allowedBy(asker: GuardAsker, ticket: string, question: string): string[] {
    const [start, keyId = '', bytes = ''] = ticket.split('.')
    try {
      const read = JSON.parse(this.sealer.open({ keyId: Buffer.from(keyId, 'base64url').toString(), bytes: new Uint8Array(Buffer.from(bytes, 'base64url')) }, this.about(asker))) as { question: string; allow: string[]; until: string }
      if (start === 'ask' && read.question === question && new Date(read.until) > this.options.clock.now()) return read.allow
    } catch {
      // of another program, changed on its way, or locked with a key that is gone: one answer for all of them
    }
    throw new GuardRefused('ticket')
  }
}

const full = (error: unknown): never => {
  throw error instanceof MapFull ? new GuardRefused('map_full') : error instanceof NoMap ? new GuardRefused('map_ended') : error
}

/** Characters of all texts of a call, for its record and for the limit of its length. */
export function charsOf({ text = '', messages = [], tool }: GuardGiven): number {
  let chars = text.length
  for (const { text: said } of messages) chars += said.length
  const add = (value: Json | undefined): void => {
    if (typeof value === 'string') chars += value.length
    else if (typeof value === 'number') chars += String(value).length
    else if (Array.isArray(value)) for (const one of value) add(one)
    else if (value && typeof value === 'object') for (const [key, one] of Object.entries(value)) (chars += key.length), add(one as Json)
  }
  add(tool?.values)
  add(tool?.answer)
  return chars
}
