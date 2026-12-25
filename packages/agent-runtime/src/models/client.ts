/**
 * Calls the models of the customer's own connections (RTM-5). One call is one answer: which connection and model it is
 * stands in the settings of the area, the key is read for each call, and the cost is counted from what the vendor says.
 *
 * What may pass (no connection, 429, 5xx) is repeated a few times within seconds. After that the reserve model answers,
 * if the release has passed its tests with it. A longer wait is not done here: the step that asked is durable and can
 * wait for hours, this process cannot.
 */
import type { AssistantMessage } from '@earendil-works/pi-ai'
import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript'
import type { Clock, ModelAnswer, ModelClient, ModelFailure, ModelName, ModelRequest, ModelTry, ModelUsage, Stops } from '../contracts/index.ts'
import type { Network } from '../http/index.ts'
import { compare } from './decimal.ts'
import { failureOf, MAY_PASS, retryAfterOf, sentenceFor } from './failures.ts'
import { googleAccess, GoogleAccessProblem, type GoogleAccess } from './google-access.ts'
import { beginningOf, mostInputTokens, mostOutputTokens } from './highest-use.ts'
import { KeyProblem, vendorCall, type VendorCall } from './kinds.ts'
import { fromPi, toPi } from './messages.ts'
import { listedModel, type ListedModel } from './price-list.ts'
import { costOf, highestCostOf, type ModelPrices } from './prices.ts'
import { SecretMissing, withoutSecrets, type SecretSource } from './secrets.ts'
import { ownPrices, type ConnectionSettings, type ModelChoice, type ModelSettings } from './settings.ts'

/** Something that a person has to repair. The same one is told at most once an hour. */
export interface ModelNotice {
  areaId: string
  code: 'model_gone' | 'not_allowed' | 'not_set_up'
  connection: string | null
  model: string | null
  message: string
}

export interface ModelClientParts {
  /** Read for each call, so that changed settings hold for the next one. */
  settings(): ModelSettings
  secrets: SecretSource
  network: Network
  /** Has this release passed its tests with this model as the reserve (EVL-3)? */
  reserveTested(question: { areaId: string; releaseDigest: string; connection: string; model: string }): Promise<boolean>
  stops: Stops
  tell(notice: ModelNotice): Promise<void>
  clock: Clock
  google?: GoogleAccess
  /** Between 0 and 1. Only a test gives another one. */
  random?(): number
}

const MOST_TRIES = 3
/** The wait before the second and the third try, when the vendor does not say how long. */
const WAITS_MS = [1_000, 4_000]
/** A vendor that asks for a longer wait is not asked again here. */
const LONGEST_WAIT_MS = 20_000
const SAME_NOTICE_MS = 60 * 60_000

const NOTHING_USED: ModelUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, estimated: false }

/** A model that a role of an area means. */
interface Chosen {
  connectionId: string
  connection: ConnectionSettings
  choice: ModelChoice
  listed: ListedModel | null
  prices: ModelPrices | null
}

type Failed = Extract<ModelAnswer, { kind: 'failed' }>

export function createModelClient(parts: ModelClientParts): ModelClient {
  const google = parts.google ?? googleAccess({ fetch: parts.network.fetch, clock: parts.clock })
  const random = parts.random ?? Math.random
  const told = new Map<string, number>()

  return { highestCost, call }

  async function highestCost(request: ModelRequest): ReturnType<ModelClient['highestCost']> {
    const main = await chosenFor(request.areaId, request.role)
    if (!main) return { kind: 'cost', usd: '0' }
    if (!main.prices) return { kind: 'price_unknown', model: nameOf(main, null) }
    const reserve = await reserveFor(request, main)
    const costs = [main, ...(reserve ? [reserve] : [])].map(one => highestCostOf(one.prices!, mostOf(request, one)))
    return { kind: 'cost', usd: costs.reduce((most, next) => (compare(next, most) > 0 ? next : most)) }
  }

  async function call(request: ModelRequest, signal?: AbortSignal): Promise<ModelAnswer> {
    signal?.throwIfAborted()
    const main = await chosenFor(request.areaId, request.role)
    if (!main) {
      const message = `The settings of the area "${request.areaId}" name no model for the role "${request.role}".`
      await tell({ areaId: request.areaId, code: 'not_set_up', connection: null, model: null, message })
      return { kind: 'failed', code: 'not_set_up', message, retryAfterMs: null, model: null, usage: null, costUsd: '0', tries: [] }
    }
    const tries: ModelTry[] = []
    const first = await withRepeats(request, main, tries, signal)
    if (first.kind === 'answer' || !MAY_PASS.has(first.code)) return first

    const reserve = await reserveFor(request, main)
    if (!reserve) return first
    const second = await withRepeats(request, reserve, tries, signal)
    // Both are down: the first one says when to come back, because the next call begins with it again
    return second.kind === 'answer' ? second : MAY_PASS.has(second.code) ? { ...first, tries } : second
  }

  async function withRepeats(request: ModelRequest, chosen: Chosen, tries: ModelTry[], signal?: AbortSignal): Promise<ModelAnswer> {
    for (let count = 1; ; count++) {
      try {
        const stop = await parts.stops.covering({ areaId: request.areaId, connection: chosen.connectionId, model: chosen.choice.model })
        if (stop) return failed('stopped', chosen, `${stop.by} wrote: ${stop.reason}`, tries)
      } catch {
        return failed('stopped', chosen, 'Nobody can say now whether it is allowed, so nothing was sent.', tries)
      }
      const answer = await once(request, chosen, tries, signal)
      if (answer.kind === 'answer' || !MAY_PASS.has(answer.code) || count >= MOST_TRIES) return answer
      const wait = answer.retryAfterMs ?? WAITS_MS[count - 1]! * (0.75 + random() * 0.5)
      if (wait > LONGEST_WAIT_MS) return answer
      await parts.clock.waitUntil(new Date(parts.clock.now().getTime() + wait), signal)
    }
  }

  /** One request to one vendor. */
  async function once(request: ModelRequest, chosen: Chosen, tries: ModelTry[], signal?: AbortSignal): Promise<ModelAnswer> {
    const ended = new AbortController()
    const both = signal ? AbortSignal.any([signal, ended.signal]) : ended.signal
    const seen: { status: number | null; retryAfterMs: number | null; networkError: string | null } = { status: null, retryAfterMs: null, networkError: null }
    const fail = async (code: ModelFailure, said: string, usage: ModelUsage | null = null): Promise<Failed> => {
      const answer = failed(code, chosen, said, tries, usage, seen.retryAfterMs)
      if (code === 'model_gone' || code === 'not_allowed' || code === 'not_set_up') {
        await tell({ areaId: request.areaId, code, connection: chosen.connectionId, model: chosen.choice.model, message: answer.message })
      }
      return answer
    }
    const record = (failure: ModelFailure | null) => tries.push({ connection: chosen.connectionId, model: chosen.choice.model, failure })

    let vendor: VendorCall
    try {
      vendor = await vendorCall(chosen.connectionId, chosen.connection, chosen.choice, chosen.listed, {
        secrets: parts.secrets,
        google,
        signal: both,
        fetch: async (input, init) => {
          try {
            const response = await parts.network.fetch(input, init)
            seen.status = response.status
            seen.retryAfterMs = retryAfterOf(response.headers, parts.clock.now())
            return response
          } catch (error) {
            seen.networkError = textOf(error)
            throw error
          }
        },
      })
    } catch (error) {
      signal?.throwIfAborted()
      if (error instanceof SecretMissing) return fail('not_set_up', error.message)
      if (error instanceof KeyProblem) return fail('not_allowed', error.message)
      if (error instanceof GoogleAccessProblem) {
        const code = failureOf({ status: error.status, code: null, text: error.status === null ? 'fetch failed' : '', stopReason: null, begun: false })
        record(code)
        return fail(code, error.message)
      }
      throw error
    }

    const secrets = [...vendor.secrets, ...parts.network.secrets]
    const counted = { usage: 'none' as 'none' | 'input' | 'all', version: null as string | null }
    let pieces = 0
    let late: 'first' | 'next' | null = null
    let timer = watch('first', chosen.connection.first_answer_within)
    let answer: AssistantMessage
    try {
      const context = normalizeContext(toPi(request, { ...placeOf(chosen), api: vendor.model.api, provider: vendor.model.provider }))
      const stream = vendor.stream(context, {
        ...vendor.options,
        maxTokens: request.maxOutputTokens,
        onResponse: response => {
          seen.status = response.status
        },
        onProviderStreamEvent: piece => {
          pieces++
          clearTimeout(timer)
          timer = watch('next', chosen.connection.next_piece_within)
          const facts = vendor.factsOf(piece)
          if (facts.usage !== 'none') counted.usage = facts.usage
          counted.version ??= facts.version
        },
      })
      answer = await stream.result()
    } finally {
      clearTimeout(timer)
    }
    signal?.throwIfAborted()

    const usage = usageOf(answer, counted.usage, request, chosen)
    if (answer.stopReason === 'stop' || answer.stopReason === 'toolUse' || answer.stopReason === 'length') {
      record(null)
      const tokens = usage.estimated ? null : usage.input + usage.cacheRead + usage.cacheWrite + usage.output
      const message = fromPi(answer, { ...placeOf(chosen), api: vendor.model.api, tokens, countedFor: beginningOf(request) })
      return {
        kind: 'answer',
        message,
        ended: answer.stopReason === 'length' ? 'length' : message.toolCalls.length > 0 ? 'tool_calls' : 'finished',
        model: nameOf(chosen, counted.version),
        usage,
        costUsd: chosen.prices ? costOf(chosen.prices, usage) : null,
        tries,
      }
    }

    const text = withoutSecrets([answer.errorMessage ?? '', seen.networkError ?? ''].filter(one => one !== '').join(' '), secrets)
    const bedrock = answer.diagnostics?.find(one => one.type === 'bedrock_response_failure')?.details
    if (typeof bedrock?.status === 'number' && pieces === 0) seen.status = bedrock.status
    const code: ModelFailure =
      late === 'next' || (late === 'first' && seen.status !== null)
        ? 'broken_answer'
        : late === 'first'
          ? 'server_error'
          : failureOf({
              status: seen.status,
              code: typeof bedrock?.errorCode === 'string' ? bedrock.errorCode : null,
              text,
              stopReason: answer.rawStopReason ?? null,
              begun: pieces > 0 && (answer.content.length > 0 || counted.usage !== 'none'),
            })
    record(code)
    const within = late === 'first' ? chosen.connection.first_answer_within : chosen.connection.next_piece_within
    // The vendor did work as soon as it sent a piece of an answer, and it may count that work
    const paid = code === 'broken_answer' || (code === 'filtered' && pieces > 0)
    return fail(code, late ? `Nothing came for ${within} seconds.` : text, paid ? usage : null)

    function watch(which: 'first' | 'next', seconds: number): ReturnType<typeof setTimeout> {
      return setTimeout(() => {
        late = which
        ended.abort(new Error('too late'))
      }, seconds * 1000)
    }
  }

  /** The numbers of the vendor. What it did not count is the most that is possible, and says so. */
  function usageOf(answer: AssistantMessage, counted: 'none' | 'input' | 'all', request: ModelRequest, chosen: Chosen): ModelUsage {
    const { input, output, cacheRead, cacheWrite } = answer.usage
    const wrote = answer.content.length > 0
    const inputKnown = counted !== 'none' && input + cacheRead + cacheWrite > 0
    const outputKnown = counted === 'all' && (output > 0 || !wrote)
    if (inputKnown && outputKnown) return { input, output, cacheRead, cacheWrite, estimated: false }
    const most = mostOf(request, chosen)
    return {
      ...(inputKnown ? { input, cacheRead, cacheWrite } : { input: most.inputTokens, cacheRead: 0, cacheWrite: 0 }),
      output: outputKnown ? output : most.outputTokens,
      estimated: true,
    }
  }

  function failed(
    code: ModelFailure,
    chosen: Chosen,
    said: string,
    tries: ModelTry[],
    usage: ModelUsage | null = null,
    retryAfterMs: number | null = null,
  ): Failed {
    return {
      kind: 'failed',
      code,
      message: sentenceFor(code, placeOf(chosen), said),
      retryAfterMs: MAY_PASS.has(code) ? retryAfterMs : null,
      model: nameOf(chosen, null),
      usage,
      costUsd: usage === null ? '0' : chosen.prices ? costOf(chosen.prices, usage) : null,
      tries,
    }
  }

  async function chosenFor(areaId: string, role: string): Promise<Chosen | null> {
    const settings = parts.settings()
    const area = Object.hasOwn(settings.areas, areaId) ? settings.areas[areaId]! : null
    const choice = area && Object.hasOwn(area, role) ? area[role]! : null
    if (!choice) return null
    const connection = settings.connections[choice.connection]!
    const listed = await listedModel(connection, choice.known_as ?? choice.model)
    return { connectionId: choice.connection, connection, choice, listed, prices: ownPrices(choice) ?? listed?.prices ?? null }
  }

  /** The reserve model of the area, when this release may use it in place of `main`. */
  async function reserveFor(request: ModelRequest, main: Chosen): Promise<Chosen | null> {
    if (request.role !== 'main') return null
    const reserve = await chosenFor(request.areaId, 'reserve')
    if (!reserve) return null
    // An agent with a limit of money has checked a price: a model without one must not answer in its place
    if (main.prices && !reserve.prices) return null
    const tested = await parts.reserveTested({ areaId: request.areaId, releaseDigest: request.releaseDigest, connection: reserve.connectionId, model: reserve.choice.model })
    return tested ? reserve : null
  }

  async function tell(notice: ModelNotice): Promise<void> {
    // Without a connection it is about a role, which only the message names. Other messages hold words of the vendor that
    // are never the same twice
    const about = notice.connection === null ? notice.message : `${notice.connection}\n${notice.model}`
    const key = [notice.areaId, notice.code, about].join('\n')
    const now = parts.clock.now().getTime()
    const last = told.get(key)
    if (last !== undefined && now - last < SAME_NOTICE_MS) return
    told.set(key, now)
    try {
      await parts.tell(notice)
    } catch {
      // The answer of the call counts more than the notice about it. The next failure tells it again
      told.delete(key)
    }
  }
}

const placeOf = (chosen: Chosen): { connection: string; model: string } => ({ connection: chosen.connectionId, model: chosen.choice.model })
const nameOf = (chosen: Chosen, version: string | null): ModelName => ({ ...placeOf(chosen), version })

const mostOf = (request: ModelRequest, chosen: Chosen): { inputTokens: number; outputTokens: number } => ({
  inputTokens: mostInputTokens(request, placeOf(chosen), chosen.choice.context_tokens ?? chosen.listed?.contextTokens ?? null),
  outputTokens: mostOutputTokens(request, chosen.choice.thinking !== 'off'),
})

/** Only the kind of the error and its code. The rest can hold the address with a login in it. */
function textOf(error: unknown): string {
  if (!(error instanceof Error)) return 'fetch failed'
  const code = (error as { code?: unknown }).code
  return `fetch failed (${typeof code === 'string' ? code : error.name})`
}
