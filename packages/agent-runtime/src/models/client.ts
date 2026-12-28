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
import { pause } from '../clock/index.ts'
import type { Clock, ModelAnswer, ModelClient, ModelFailure, ModelName, ModelRequest, ModelTry, ModelUsage, ModelWatch, Stops } from '../contracts/index.ts'
import type { Network } from '../http/index.ts'
import { compare } from './decimal.ts'
import { failureOf, MAY_PASS, retryAfterOf, sentenceFor } from './failures.ts'
import { googleAccess, GoogleAccessProblem, type GoogleAccess } from './google-access.ts'
import { beginningOf, mostInputTokens, mostOutputTokens } from './highest-use.ts'
import { KeyProblem, vendorCall, type VendorCall } from './kinds.ts'
import { fromPi, toPi } from './messages.ts'
import { listedModel, type ListedModel } from './price-list.ts'
import { costOf, highestCostOf, type ModelPrices } from './prices.ts'
import { withoutQuestion } from './repeated.ts'
import { SecretMissing, type SecretSource } from '../secrets/local.ts'
import { withoutMasked, withoutSecrets } from '../secrets/without.ts'
import { type ConnectionSettings, ownPrices, type ModelChoice, type ModelSettings, type WritingConnection } from './settings.ts'

/** Something that a person has to repair. The same one is told at most once an hour. */
export interface ModelNotice {
  areaId: string
  code: 'model_gone' | 'not_allowed' | 'not_set_up' | 'no_price' | 'away'
  /** The connection and the model, or the role that has none. */
  about: { connection: string; model: string } | { role: string }
  message: string
}

export interface ModelClientParts {
  /** Read for each call, so that changed settings hold for the next one, or for the next run: `request` says for which one it is. */
  settings(request: Pick<ModelRequest, 'areaId' | 'runId'>): ModelSettings | Promise<ModelSettings>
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
/** A model that has not answered for so long is told. A shorter time passes by itself before anybody has read of it. */
const AWAY_MS = 5 * 60_000
/** Of an answer, at least so much is read, and more for a model that may write more: a vendor sends some hundred bytes around each token. */
const LEAST_ANSWER_BYTES = 10_000_000
const BYTES_FOR_A_TOKEN = 1_000
/** Of the words themselves: real texts have three to four, also in Arabic and Chinese. */
const BYTES_OF_A_TOKEN = 3

/** No model reads or writes so many tokens in one call. A vendor, or a program in front of it, that says so has not counted. */
const MOST_COUNTED = 100_000_000
const isCount = (tokens: unknown): boolean => Number.isInteger(tokens) && (tokens as number) >= 0 && (tokens as number) <= MOST_COUNTED

/** Pi writes the piece of an answer that it could not read behind its sentence. Those are words of the model, and so of the case. */
const withoutPiece = (message: string): string => message.replace(/^(Could not parse Anthropic SSE event .*?); data=.*$/s, '$1')

const NOTHING_USED: ModelUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, estimated: false }

/** A model that a role of an area means. */
interface Chosen {
  connectionId: string
  connection: WritingConnection
  choice: ModelChoice
  listed: ListedModel | null
  prices: ModelPrices | null
}

type Failed = Extract<ModelAnswer, { kind: 'failed' }>

/** What the caller of `once` learns beside the answer. */
interface AboutCall {
  /** Nothing at all came until its time was over. */
  isSilent: boolean
  /** What the operators may read of a failure. Its message is for the record of the run, and can repeat what stands in the case. */
  forOperators: string
}

/** What a model costs: what the settings say, and else the list that comes with the program. */
export async function pricesFor(connection: ConnectionSettings, choice: ModelChoice): Promise<{ listed: ListedModel | null; prices: ModelPrices | null }> {
  // the model on this machine writes nothing, and nobody sends a bill for it
  if (connection.kind === 'on-this-machine') return { listed: null, prices: null }
  const listed = await listedModel(connection, choice.knownAs ?? choice.model)
  return { listed, prices: ownPrices(choice) ?? listed?.prices ?? null }
}

export function createModelClient(parts: ModelClientParts): ModelClient {
  const google = parts.google ?? googleAccess({ fetch: parts.network.fetch, clock: parts.clock })
  const random = parts.random ?? Math.random
  const general = new Map<string, number>()
  /** The models whose last calls all failed with something that may pass: since when, and who heard of it. */
  const away = new Map<string, { since: Date; told: Map<string, number> }>()
  const lastAnswers = new Map<string, Date>()

  return { highestCost, call }

  async function highestCost(request: ModelRequest): ReturnType<ModelClient['highestCost']> {
    const main = await chosenFor(request, request.role)
    if (!main) return { kind: 'cost', usd: '0' }
    if (!main.prices) {
      const about = placeOf(main)
      // each agent has a limit for its money, so none can ask this model
      await tell({ areaId: request.areaId, code: 'no_price', about, message: `The settings name no price for the model "${about.model}" of the connection "${about.connection}", so no agent with a limit for its money may ask it. For a model that costs nothing it is "0".` })
      return { kind: 'price_unknown', model: nameOf(main, null) }
    }
    const reserve = await reserveFor(request, main)
    const costs = [main, ...(reserve ? [reserve] : [])].map(one => highestCostOf(one.prices!, mostOf(request, one)))
    return { kind: 'cost', usd: costs.reduce((most, next) => (compare(next, most) > 0 ? next : most)) }
  }

  async function call(request: ModelRequest, signal?: AbortSignal, watch?: ModelWatch): Promise<ModelAnswer> {
    signal?.throwIfAborted()
    const main = await chosenFor(request, request.role)
    if (!main) {
      const message = `The settings of the area "${request.areaId}" name no model for the role "${request.role}".`
      await tell({ areaId: request.areaId, code: 'not_set_up', about: { role: request.role }, message })
      return { kind: 'failed', code: 'not_set_up', message, retryAfterMs: null, model: null, usage: null, costUsd: '0', tries: [] }
    }
    const tries: ModelTry[] = []
    const first = await withRepeats(request, main, tries, signal, watch)
    if (!first.goesOn) return first.answer
    const reserve = await reserveFor(request, main)
    if (!reserve) return first.answer
    const second = await withRepeats(request, reserve, tries, signal, watch)
    // Neither answers now: the first one says when to come back, because the next call begins with it again
    return second.goesOn || second.isStopped ? { ...first.answer, tries } : second.answer
  }

  /** `goesOn`: the reserve model may answer in its place. */
  async function withRepeats(request: ModelRequest, chosen: Chosen, tries: ModelTry[], signal?: AbortSignal, watch?: ModelWatch): Promise<{ answer: ModelAnswer; goesOn: boolean; isStopped?: true }> {
    const begun = parts.clock.now()
    const isAwayNow = async (answer: Failed, words: string) => {
      await noteAway(request, chosen, begun, words)
      return { answer, goesOn: true }
    }
    for (let count = 1; ; count++) {
      if (watch?.enough.aborted) return { answer: endedEarly(chosen, tries), goesOn: false }
      try {
        const stop = await parts.stops.covering({ areaId: request.areaId, connection: chosen.connectionId, model: chosen.choice.model })
        // A person who stops a model can say that the reserve goes on
        if (stop) return { answer: failed('stopped', chosen, `${stop.by} wrote: ${stop.reason}`, tries), goesOn: stop.allowsReserve, isStopped: true }
      } catch {
        return { answer: failed('stopped', chosen, 'Nobody can say now whether it is allowed, so nothing was sent.', tries), goesOn: false, isStopped: true }
      }
      const about: AboutCall = { isSilent: false, forOperators: '' }
      const answer = await once(request, chosen, tries, about, signal, watch)
      if (answer.kind === 'answer' || !MAY_PASS.has(answer.code)) {
        away.delete(keyOf(chosen))
        lastAnswers.set(keyOf(chosen), parts.clock.now())
        return { answer, goesOn: false }
      }
      // A vendor that takes a question and says nothing costs minutes of the step. Whoever waits longer than here may ask it again
      if (about.isSilent || count >= MOST_TRIES) return isAwayNow(answer, about.forOperators)
      const wait = answer.retryAfterMs ?? WAITS_MS[count - 1]! * (0.75 + random() * 0.5)
      if (wait > LONGEST_WAIT_MS) return isAwayNow(answer, about.forOperators)
      try {
        await pause(parts.clock, wait, watch ? AbortSignal.any([watch.enough, ...(signal ? [signal] : [])]) : signal)
      } catch (error) {
        if (signal?.aborted || !watch?.enough.aborted) throw error
      }
    }
  }

  /** One request to one vendor. */
  async function once(request: ModelRequest, chosen: Chosen, tries: ModelTry[], about: AboutCall, signal?: AbortSignal, reader?: ModelWatch): Promise<ModelAnswer> {
    const ended = new AbortController()
    const both = AbortSignal.any([ended.signal, ...(signal ? [signal] : []), ...(reader ? [reader.enough] : [])])
    const seen: { status: number | null; retryAfterMs: number | null; networkError: string | null; tooLarge: string | null } = { status: null, retryAfterMs: null, networkError: null, tooLarge: null }
    const fail = async (code: ModelFailure, said: string, usage: ModelUsage | null = null, repeatsQuestion = false): Promise<Failed> => {
      const answer = failed(code, chosen, said, tries, usage, seen.retryAfterMs)
      about.forOperators = repeatsQuestion ? `${sentenceFor(code, placeOf(chosen), '')} Its answer repeats a part of the question, so it is not shown here.` : answer.message
      if (code === 'model_gone' || code === 'not_allowed' || code === 'not_set_up') {
        await tell({ areaId: request.areaId, code, about: placeOf(chosen), message: about.forOperators })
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
            const most = LEAST_ANSWER_BYTES + mostOf(request, chosen).outputTokens * BYTES_FOR_A_TOKEN
            return cutAfter(response, most, () => (seen.tooLarge = `It has more than ${Math.floor(most / 1_000_000)} MB.`))
          } catch (error) {
            seen.networkError = textOf(error)
            throw error
          }
        },
      })
    } catch (error) {
      signal?.throwIfAborted()
      if (reader?.enough.aborted) return endedEarly(chosen, tries)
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
    let timer = watch('first', chosen.connection.firstAnswerWithin)
    let answer: AssistantMessage
    try {
      const context = normalizeContext(toPi(request, { ...placeOf(chosen), api: vendor.model.api, provider: vendor.model.provider }))
      const stream = vendor.stream(context, {
        ...vendor.options,
        maxTokens: Math.max(request.maxOutputTokens, Math.min(request.maxOutputTokens + vendor.roomToThink, vendor.model.maxTokens)),
        onResponse: response => {
          seen.status = response.status
        },
        onProviderStreamEvent: piece => {
          pieces++
          clearTimeout(timer)
          timer = watch('next', chosen.connection.nextPieceWithin)
          const facts = vendor.factsOf(piece)
          if (facts.usage !== 'none') counted.usage = facts.usage
          counted.version ??= facts.version
        },
      })
      let hasText = false
      if (reader) {
        for await (const piece of stream) {
          if (piece.type !== 'text_delta' || typeof piece.delta !== 'string' || piece.delta === '') continue
          hasText = true
          reader.text(piece.delta)
        }
      }
      answer = await stream.result()
      // a server that writes no pieces sends all of it at the end
      if (reader && !hasText && answer.stopReason !== 'aborted' && answer.stopReason !== 'error') for (const part of answer.content) if (part.type === 'text' && typeof part.text === 'string') reader.text(part.text)
    } finally {
      clearTimeout(timer)
    }
    signal?.throwIfAborted()

    if (reader?.enough.aborted && (answer.stopReason === 'aborted' || answer.stopReason === 'error')) {
      record(null)
      const usage = usageSoFar(answer, counted.usage, request, chosen)
      const message = fromPi({ ...answer, content: answer.content.filter(({ type }) => type === 'text') }, { ...placeOf(chosen), api: vendor.model.api, tokens: null, countedFor: '' })
      return { kind: 'answer', message, ended: 'enough', model: nameOf(chosen, counted.version), usage, costUsd: chosen.prices ? costOf(chosen.prices, usage) : null, tries }
    }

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

    const text = withoutMasked(withoutSecrets(seen.tooLarge ?? [withoutPiece(answer.errorMessage ?? ''), seen.networkError ?? ''].filter(one => one !== '').join(' '), secrets), secrets)
    // A word of a customer, such as "expired", does not say why the vendor said no
    const own = withoutQuestion(text, request)
    const bedrock = answer.diagnostics?.find(one => one.type === 'bedrock_response_failure')?.details
    if (typeof bedrock?.status === 'number' && pieces === 0) seen.status = bedrock.status
    const code: ModelFailure =
      seen.tooLarge !== null || late === 'next' || (late === 'first' && seen.status !== null)
        ? 'broken_answer'
        : late === 'first'
          ? 'server_error'
          : failureOf({
              status: seen.status,
              code: typeof bedrock?.errorCode === 'string' ? bedrock.errorCode : null,
              text: own.words,
              stopReason: answer.rawStopReason ?? null,
              begun: pieces > 0 && (answer.content.length > 0 || counted.usage !== 'none'),
            })
    record(code)
    about.isSilent = late === 'first'
    const within = late === 'first' ? chosen.connection.firstAnswerWithin : chosen.connection.nextPieceWithin
    // The vendor did work as soon as it sent a piece of an answer, and it may count that work
    const paid = code === 'broken_answer' || (code === 'filtered' && pieces > 0)
    return late ? fail(code, `Nothing came for ${within} seconds.`, paid ? usage : null) : fail(code, text, paid ? usage : null, own.repeats)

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
    const inputKnown = counted !== 'none' && [input, cacheRead, cacheWrite].every(isCount) && input + cacheRead + cacheWrite > 0
    const outputKnown = counted === 'all' && isCount(output) && (output > 0 || !wrote)
    if (inputKnown && outputKnown) return { input, output, cacheRead, cacheWrite, estimated: false }
    const most = mostOf(request, chosen)
    return {
      ...(inputKnown ? { input, cacheRead, cacheWrite } : { input: most.inputTokens, cacheRead: 0, cacheWrite: 0 }),
      output: outputKnown ? output : most.outputTokens,
      estimated: true,
    }
  }

  /** Of an answer that its reader has ended: a vendor counts the words at the end, so those that came are counted by their length. */
  function usageSoFar(answer: AssistantMessage, counted: 'none' | 'input' | 'all', request: ModelRequest, chosen: Chosen): ModelUsage {
    const usage = usageOf(answer, counted, request, chosen)
    return usage.estimated ? { ...usage, output: Math.min(usage.output, Math.ceil(Buffer.byteLength(JSON.stringify(answer.content), 'utf8') / BYTES_OF_A_TOKEN)) } : usage
  }

  /** The reader wanted no more before anything was sent. */
  function endedEarly(chosen: Chosen, tries: ModelTry[]): ModelAnswer {
    return { kind: 'answer', message: { role: 'assistant', text: '', toolCalls: [], vendor: null }, ended: 'enough', model: nameOf(chosen, null), usage: NOTHING_USED, costUsd: '0', tries }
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

  async function chosenFor({ areaId, runId, thinks }: Pick<ModelRequest, 'areaId' | 'runId' | 'thinks'>, role: string): Promise<Chosen | null> {
    const settings = await parts.settings({ areaId, runId })
    const area = Object.hasOwn(settings.areas, areaId) ? settings.areas[areaId]! : null
    const said = area && Object.hasOwn(area, role) ? area[role]! : null
    if (!said) return null
    const choice = thinks === false ? { ...said, thinking: 'off' as const } : said
    const connection = settings.connections[choice.connection]!
    // it makes vectors and writes nothing; the settings refuse it for any other role
    if (connection.kind === 'on-this-machine') return null
    const { listed, prices } = await pricesFor(connection, choice)
    return { connectionId: choice.connection, connection, choice, listed, prices }
  }

  /** The reserve model of the area, when this release may use it in place of `main`. */
  async function reserveFor(request: ModelRequest, main: Chosen): Promise<Chosen | null> {
    if (request.role !== 'main') return null
    const reserve = await chosenFor(request, 'reserve')
    if (!reserve) return null
    // An agent with a limit of money has checked a price: a model without one must not answer in its place
    if (main.prices && !reserve.prices) return null
    const tested = await parts.reserveTested({ areaId: request.areaId, releaseDigest: request.releaseDigest, connection: reserve.connectionId, model: reserve.choice.model })
    return tested ? reserve : null
  }

  /** Nobody has to do anything for the cases that wait, but somebody can ask the vendor. So it is told also while the reserve does the work. */
  async function noteAway({ areaId, awaySince }: ModelRequest, chosen: Chosen, begun: Date, words: string): Promise<void> {
    const key = keyOf(chosen)
    const known = away.get(key) ?? { since: begun, told: new Map<string, number>() }
    away.set(key, known)
    // A step that waits knows more than a program that has begun after it. But what was answered to others in the meantime, only the program knows
    if (awaySince && awaySince < known.since && !(lastAnswers.get(key)! > awaySince)) known.since = awaySince
    if (parts.clock.now().getTime() - known.since.getTime() < AWAY_MS) return
    const { connection, model } = placeOf(chosen)
    const since = `${known.since.toISOString().slice(0, 16).replace('T', ' ')} UTC`
    const message = `The model "${model}" of the connection "${connection}" has not answered since ${since}. What waits for it goes on by itself when it answers again. ${words}`
    await tell({ areaId, code: 'away', about: { connection, model }, message }, known.told)
  }

  async function tell(notice: ModelNotice, told: Map<string, number> = general): Promise<void> {
    // Without the message, which holds words of the vendor that are never the same twice
    const key = JSON.stringify([notice.areaId, notice.code, notice.about])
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
const keyOf = (chosen: Chosen): string => JSON.stringify(placeOf(chosen))
const nameOf = (chosen: Chosen, version: string | null): ModelName => ({ ...placeOf(chosen), version })

const mostOf = (request: ModelRequest, chosen: Chosen): { inputTokens: number; outputTokens: number } => ({
  inputTokens: mostInputTokens(request, placeOf(chosen), chosen.choice.contextTokens ?? chosen.listed?.contextTokens ?? null),
  outputTokens: mostOutputTokens(request, chosen.choice.thinking !== 'off'),
})

/** The same answer, whose body ends with an error after so many bytes. The libraries of the vendors keep a piece until it ends, and one may never end. */
function cutAfter(response: Response, most: number, onCut: () => void): Response {
  if (response.body === null) return response
  let bytes = 0
  const body = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(piece, to) {
        bytes += piece.length
        if (bytes <= most) return to.enqueue(piece)
        onCut()
        to.error(new Error('The answer is too large.'))
      },
    }),
  )
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers })
}

/** Only the kind of the error and its code. The rest can hold the address with a login in it. */
function textOf(error: unknown): string {
  if (!(error instanceof Error)) return 'fetch failed'
  const code = (error as { code?: unknown }).code
  return `fetch failed (${typeof code === 'string' ? code : error.name})`
}
