import type { AssistantMessage } from '@earendil-works/pi-ai'
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript'
import type { Decimal, JsonObject, ModelAnswer, ModelClient, ModelFailure, ModelName, ModelRequest, ModelUsage, ModelWatch } from '../contracts/index.ts'
import { perMillion, sum } from '../models/decimal.ts'
import { fromPi, toPi } from '../models/messages.ts'
import { mustBeTaken } from './vendor-rules.ts'

export interface ScriptedCall {
  name: string
  input: JsonObject
  callId?: string
  inputProblem?: string
}

export type ScriptedAnswer =
  /** A text, and nothing more to do. */
  | string
  | {
      text?: string
      calls?: ScriptedCall[]
      /** The answer was cut at `maxOutputTokens`. */
      cut?: boolean
      /** How likely the words of the choice were, as a vendor says it to a request that asks for it. */
      chances?: Record<string, number>
    }
  /**
   * Comes piece by piece to whoever reads it while it is written. A function between the pieces is waited for. `everyMs`: so long after each
   * piece. `breaks`: the vendor ends it behind them with this failure.
   */
  | { pieces: ReadonlyArray<string | ((signal?: AbortSignal) => unknown)>; everyMs?: number; breaks?: ModelFailure; calls?: ScriptedCall[]; cut?: boolean }
  | { fails: ModelFailure; message?: string; retryAfterMs?: number }

/** Makes an answer from the request. `place` counts from 0: how often the model has answered in these messages. */
export type Reply = (request: ModelRequest, place: number, signal?: AbortSignal) => ScriptedAnswer | Promise<ScriptedAnswer>

export interface ScriptedModelOptions {
  /** In US dollars for a million tokens; null: nobody has set a price. */
  prices?: { input: Decimal; output: Decimal } | null
}

const NAME: ModelName = { connection: 'made-up', model: 'scripted-1', version: 'scripted-1-2027-01-04' }

/**
 * A model that says what a script says. The answers go through Pi's made-up provider (`fauxProvider`) and the messages of the real client, so
 * the tokens are counted from the texts, and a cancel ends an answer in the middle.
 *
 * Which answer comes next is read from the messages and not counted: after a restart the same request gets the same answer. When the script
 * is over, `call` rejects, so that a test does not go on with something nobody wrote. It also rejects a request that a real vendor would refuse.
 */
export class ScriptedModel implements ModelClient {
  /** Every request, in its order. */
  readonly requests: ModelRequest[] = []
  private readonly faux = fauxProvider({ models: [{ id: NAME.model, contextWindow: 200_000, maxTokens: 32_000 }] })
  private readonly prices: { input: Decimal; output: Decimal } | null

  constructor(
    private readonly script: ReadonlyArray<ScriptedAnswer | Reply> | Reply,
    { prices = { input: '1', output: '5' } }: ScriptedModelOptions = {},
  ) {
    this.prices = prices
  }

  async highestCost(request: ModelRequest): ReturnType<ModelClient['highestCost']> {
    if (!this.prices) return { kind: 'price_unknown', model: NAME }
    // Every sign of the request is one token at most
    return { kind: 'cost', usd: this.costOf(JSON.stringify([request.instructions, request.messages, request.tools]).length, request.maxOutputTokens)!, model: NAME }
  }

  async call(request: ModelRequest, signal?: AbortSignal, watch?: ModelWatch): Promise<ModelAnswer> {
    const answer = await this.answerTo(request, signal, watch)
    return request.shorterBy === undefined || answer.usage === null ? answer : { ...answer, shorterUsd: this.costOf(request.shorterBy, 0) }
  }

  private async answerTo(request: ModelRequest, signal?: AbortSignal, watch?: ModelWatch): Promise<ModelAnswer> {
    if (!request.tellsWhenCut) return this.answer(request, { text: '' }, signal, watch)
    if (signal?.aborted) return { ...this.failed('canceled'), tries: [] }
    const said = { text: '' }
    try {
      return await this.answer(request, said, signal, watch)
    } catch (error) {
      if (!signal?.aborted) throw error
      const usage = usageUntil(request, said.text)
      return { ...this.failed('canceled'), usage, costUsd: this.costOf(usage.input, usage.output) }
    }
  }

  /** `said`: what it has written until now, for whoever ends it. */
  private async answer(request: ModelRequest, said: { text: string }, signal?: AbortSignal, watch?: ModelWatch): Promise<ModelAnswer> {
    signal?.throwIfAborted()
    this.requests.push(structuredClone(request))
    mustBeTaken(request)
    const place = request.messages.filter(({ role }) => role === 'assistant').length
    const next = typeof this.script === 'function' ? this.script : this.script[place]
    if (next === undefined) throw new Error(`The script of the made-up model has no answer ${place + 1}`)
    const line = typeof next === 'function' ? await this.think(() => next(structuredClone(request), place, signal), signal, watch) : next
    if (typeof line === 'object' && 'fails' in line) {
      const { fails: code, message = `Made up: ${code}.`, retryAfterMs = null } = line
      return this.failed(code, message, retryAfterMs)
    }

    const { calls = [], cut = false } = typeof line === 'string' ? {} : line
    const { text, isEnough } = await this.write(typeof line === 'string' ? [line] : 'pieces' in line ? line.pieces : [line.text ?? ''], typeof line === 'object' && 'everyMs' in line ? line.everyMs : undefined, said, signal, watch)
    if (isEnough) {
      const usage = usageUntil(request, text)
      return { kind: 'answer', message: { role: 'assistant', text, toolCalls: [], vendor: null }, ended: 'enough', model: NAME, usage, costUsd: this.costOf(usage.input, usage.output), tries: [{ connection: NAME.connection, model: NAME.model, failure: null }] }
    }
    if (typeof line === 'object' && 'breaks' in line && line.breaks) return this.failed(line.breaks)
    const parts = [
      ...(text === '' ? [] : [fauxText(text)]),
      ...calls.map(({ name, input, callId, inputProblem }, at) => ({ ...fauxToolCall(name, input, { id: callId ?? `call-${place + 1}-${at + 1}` }), ...(inputProblem === undefined ? {} : { argumentsError: inputProblem }) })),
    ]
    const model = this.faux.getModel()
    const where = { connection: NAME.connection, model: model.id, api: model.api, provider: model.provider }
    // Both in one go, so that two calls at the same moment cannot take each other's answer
    this.faux.appendResponses([fauxAssistantMessage(parts, { stopReason: cut ? 'length' : calls.length > 0 ? 'toolUse' : 'stop', timestamp: 0 })])
    const stream = this.faux.provider.streamSimple(model, normalizeContext(toPi(request, where)), signal ? { signal } : {})
    const answer: AssistantMessage = await stream.result()
    signal?.throwIfAborted()
    if (answer.stopReason === 'error') throw new Error(`The made-up model broke: ${answer.errorMessage}`)
    const usage: ModelUsage = { input: answer.usage.input, output: answer.usage.output, cacheRead: 0, cacheWrite: 0, estimated: false }
    return {
      kind: 'answer',
      message: fromPi(answer, { connection: where.connection, model: where.model, api: 'faux', tokens: null, countedFor: '' }),
      ended: cut ? 'length' : calls.length > 0 ? 'tool_calls' : 'finished',
      model: NAME,
      usage,
      costUsd: this.costOf(usage.input, usage.output),
      tries: [{ connection: NAME.connection, model: NAME.model, failure: null }],
      ...(typeof line === 'object' && 'chances' in line && line.chances && request.chances && { chances: line.chances }),
    }
  }

  private failed(code: ModelFailure, message = `Made up: ${code}.`, retryAfterMs: number | null = null): ModelAnswer {
    return { kind: 'failed', code, message, retryAfterMs, model: NAME, usage: null, costUsd: '0', tries: [{ connection: NAME.connection, model: NAME.model, failure: code }] }
  }

  /** What the script says to this request. Nothing yet, when whoever reads it wants no more before that. */
  private async think(next: () => ScriptedAnswer | Promise<ScriptedAnswer>, signal?: AbortSignal, watch?: ModelWatch): Promise<ScriptedAnswer> {
    try {
      return await untilAborted(Promise.resolve(next()), endOf(signal, watch))
    } catch (error) {
      signal?.throwIfAborted()
      if (!watch?.enough.aborted) throw error
      return ''
    }
  }

  /** `isEnough`: whoever reads it wanted no more. */
  private async write(pieces: ReadonlyArray<string | ((signal?: AbortSignal) => unknown)>, everyMs: number | undefined, said: { text: string }, signal?: AbortSignal, watch?: ModelWatch): Promise<{ text: string; isEnough: boolean }> {
    const ends = endOf(signal, watch)
    let text = ''
    try {
      for (const piece of pieces) {
        ends.throwIfAborted()
        if (typeof piece === 'function') await untilAborted(Promise.resolve(piece(signal)), ends)
        else {
          text += piece
          said.text = text
          watch?.text(piece)
          if (everyMs !== undefined) await untilAborted(Bun.sleep(everyMs), ends)
        }
      }
      return { text, isEnough: watch?.enough.aborted ?? false }
    } catch (error) {
      signal?.throwIfAborted()
      if (!watch?.enough.aborted) throw error
      return { text, isEnough: true }
    }
  }

  private costOf(input: number, output: number): Decimal | null {
    return this.prices && sum([perMillion(this.prices.input, input), perMillion(this.prices.output, output)])
  }
}

const usageUntil = (request: ModelRequest, text: string): ModelUsage => ({ input: Math.ceil(JSON.stringify(request.messages).length / 4), output: Math.ceil(text.length / 4), cacheRead: 0, cacheWrite: 0, estimated: true })

const endOf = (signal?: AbortSignal, watch?: ModelWatch): AbortSignal => AbortSignal.any([signal, watch?.enough].filter((one) => one !== undefined))

function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    const end = () => reject(signal.reason)
    signal.addEventListener('abort', end, { once: true })
    void work.then(resolve, reject).finally(() => signal.removeEventListener('abort', end))
  })
}
