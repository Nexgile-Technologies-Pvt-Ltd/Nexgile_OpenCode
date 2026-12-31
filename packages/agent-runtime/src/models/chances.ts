/**
 * How likely a model found each word of a choice (FLW-6, docs/agents/scores.md). Some vendors say for each piece of an answer how likely it was, and
 * which other pieces were near. When a model has to choose between letters, that tells more about how sure it is than what it says of itself.
 *
 * Read on 28 December 2026: OpenAI at https://platform.openai.com/docs/api-reference/chat/create (`logprobs`) and
 * https://platform.openai.com/docs/api-reference/responses/create (`top_logprobs`), Mistral at https://docs.mistral.ai/api/endpoint/chat, and Google at
 * https://docs.cloud.google.com/vertex-ai/generative-ai/docs/model-reference/inference (`responseLogprobs`, which it wants to take away from Gemini 3).
 * Claude has nothing like it, wherever it runs, and neither does Amazon Bedrock. A model that thinks has made its choice before it writes the word, so
 * its vendor is not asked.
 */
import type { Api, SimpleStreamOptions } from '@earendil-works/pi-ai'
import type { ModelRequest } from '../contracts/index.ts'

type Choice = NonNullable<ModelRequest['chances']>

/** One piece of an answer and what could have stood in its place. The numbers are natural logarithms, as the vendors send them. */
export interface LikelyPiece {
  text: string
  log: number
  others: ReadonlyArray<{ text: string; log: number }>
}

/** When the words of the choice have less than this together, the model wanted to write something else there, and their shares say nothing. */
const LEAST_KNOWN = 0.5
/** Some servers give five at most and refuse a request for more. OpenAI, Azure and Google give twenty. */
const FEWEST_OTHERS = 5
const MOST_OTHERS = 20

type Loose = { [key: string]: Loose | undefined } | undefined
const loose = (value: unknown): Loose => (typeof value === 'object' && value !== null ? (value as Loose) : undefined)
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/** A piece in the words of OpenAI. Google has the same with another name for the number. */
const oneOf = (value: unknown, log: 'logprob' | 'logProbability'): { text: string; log: number } | null => {
  const one = value as Record<string, unknown> | null
  return typeof one?.token === 'string' && typeof one[log] === 'number' ? { text: one.token, log: one[log] } : null
}
const allOf = (values: unknown, log: 'logprob' | 'logProbability') => listOf(values).flatMap((one) => oneOf(one, log) ?? [])

const ofOpenAi = (values: unknown): LikelyPiece[] =>
  listOf(values).flatMap((value) => {
    const chosen = oneOf(value, 'logprob')
    return chosen ? [{ ...chosen, others: allOf((value as { top_logprobs?: unknown }).top_logprobs, 'logprob') }] : []
  })

interface Way {
  /** What is written into the request. */
  ask(payload: Record<string, unknown>, others: number): object
  read(piece: unknown): LikelyPiece[]
}
const RESPONSES: Way = {
  ask: (payload, others) => ({ ...payload, include: [...new Set([...listOf(payload.include), 'message.output_text.logprobs'])], top_logprobs: others }),
  read: (piece) => (loose(piece)?.type as unknown === 'response.output_text.delta' ? ofOpenAi(loose(piece)?.logprobs) : []),
}
const GOOGLE: Way = {
  ask: (payload, others) => ({ ...payload, config: { ...(payload.config as object | undefined), responseLogprobs: true, logprobs: others } }),
  read: (piece) => {
    const result = loose(loose(listOf(loose(piece)?.candidates)[0])?.logprobsResult)
    const near = listOf(result?.topCandidates)
    return listOf(result?.chosenCandidates).flatMap((value, at) => {
      const chosen = oneOf(value, 'logProbability')
      return chosen ? [{ ...chosen, others: allOf(loose(near[at])?.candidates, 'logProbability') }] : []
    })
  },
}
const WAYS: Partial<Record<Api, Way>> = {
  'openai-completions': {
    ask: (payload, others) => ({ ...payload, logprobs: true, top_logprobs: others }),
    read: (piece) => ofOpenAi(loose(loose(listOf(loose(piece)?.choices)[0])?.logprobs)?.content),
  },
  'openai-responses': RESPONSES,
  'azure-openai-responses': RESPONSES,
  'google-vertex': GOOGLE,
  'google-generative-ai': GOOGLE,
}

export interface ChancesOfAnswer {
  /** Asks the vendor for them, beside what the call says already. */
  options: SimpleStreamOptions
  take(piece: unknown): void
  /** The share of each word, all together 1. Null: the vendor did not say enough. */
  result(): Record<string, number> | null
}

/** Null: this vendor has no such numbers. */
export function chancesOf(choice: Choice, api: Api, options: SimpleStreamOptions): ChancesOfAnswer | null {
  const way = WAYS[api]
  if (!way) return null
  const others = Math.min(Math.max(choice.of.length + 3, FEWEST_OTHERS), MOST_OTHERS)
  const reader = readerOf(choice)
  return {
    options: { ...options, onPayload: async (payload, model) => way.ask(((await options.onPayload?.(payload, model)) ?? payload) as Record<string, unknown>, others) },
    take: (piece) => reader.take(way.read(piece)),
    result: reader.result,
  }
}

/** Reads the pieces while they come, and keeps the numbers of the one place where the word of the choice begins. */
export function readerOf({ field, of }: Choice): { take(pieces: readonly LikelyPiece[]): void; result(): Record<string, number> | null } {
  const begins = new RegExp(`"${field}"\\s*:\\s*"`)
  let text = ''
  let found: Record<string, number> | null | undefined
  return {
    take(pieces) {
      for (const piece of pieces) {
        if (found !== undefined) return
        const from = text.length
        text += piece.text
        const before = begins.exec(text)
        const at = before ? before.index + before[0].length : -1
        if (at >= 0 && at < text.length) found = sharesAt(piece, piece.text.slice(0, at - from), of)
      }
    },
    result: () => found ?? null,
  }
}

/** `lead`: what the piece holds before the word, such as the quotation mark. Another piece counts when it begins in the same way. */
function sharesAt(piece: LikelyPiece, lead: string, of: readonly string[]): Record<string, number> | null {
  const near = piece.others.some(({ text }) => text === piece.text) ? piece.others : [piece, ...piece.others]
  const shares = Object.fromEntries(of.map((word) => [word, 0]))
  for (const { text, log } of near) {
    if (!text.startsWith(lead)) continue
    const rest = text.slice(lead.length)
    const word = of.find((one) => rest.startsWith(one) && !/^[\p{L}\p{N}]/u.test(rest.slice(one.length)))
    // a vendor writes a number such as -9999 for what is as good as impossible
    if (word !== undefined && !Number.isNaN(log)) shares[word]! += Math.exp(Math.min(log, 0))
  }
  const known = Object.values(shares).reduce((sum, one) => sum + one, 0)
  return known < LEAST_KNOWN ? null : Object.fromEntries(Object.entries(shares).map(([word, share]) => [word, share / known]))
}
