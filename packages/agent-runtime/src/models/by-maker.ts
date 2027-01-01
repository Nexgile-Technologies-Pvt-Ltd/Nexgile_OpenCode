/**
 * What the makers that are ready to choose (BLD-1) want to be asked, and what they answer, where that is not the chat of OpenAI. Read on the day of
 * `MAKERS_READ`, in the pages that `docs/agents/models.md` names. A server that no maker is behind is asked as Pi's adapter asks it.
 */
import { createHash } from 'node:crypto'
import type { MakerId } from '@nexgile/agent-spec/model-makers'
import type { OpenAICompletionsCompat } from '@earendil-works/pi-ai'
import type { Decimal } from '../contracts/index.ts'
import { fromNumber, perMillion, sum } from './decimal.ts'
import type { ListedModel } from './price-list.ts'
import { type ConnectionSettings, makerFor } from './settings.ts'

export interface WayOfMaker {
  /** What the adapter leaves out, or writes in another way. */
  compat(model: string): OpenAICompletionsCompat
  /** The last change to what goes out. */
  sends?(payload: ChatPayload, about: { model: string; reasons: boolean }): object
  /** Puts a piece of an answer into the form that the adapter reads. It changes the piece itself. */
  reads?(piece: unknown): void
  /** It refuses to say how likely the words of its models were, or says nothing. */
  hasNoChances?: true
  /** Its models think unless somebody says that they should not. */
  thinksByItself?: true
  /** The most that somebody lets a model write is for the words of its answer alone: what it thinks comes on top of it. */
  thinksBeside?: true
  /** What the call has cost, as it writes behind each answer. Null: it says nothing that is a cost. */
  billedBy?(usage: unknown): Decimal | null
}

type TextPiece = { type: 'text'; text: string }
interface ChatMessage {
  role?: string
  content?: unknown
  tool_calls?: Array<{ id: string }>
  tool_call_id?: string
  [field: string]: unknown
}
export interface ChatPayload {
  messages?: ChatMessage[]
  [field: string]: unknown
}

/** What only OpenAI's own chat has. */
const NOT_OPENAI = { supportsStore: false, supportsDeveloperRole: false, supportsStrictMode: false } as const
/** The fields in which the adapter reads the thinking of a model, and in which it sends it back. */
const THINKING_FIELDS = ['reasoning_content', 'reasoning', 'reasoning_text', 'reasoning_details'] as const

const WAYS: Partial<Record<MakerId, WayOfMaker>> = {
  // whoever calls tools has to send the thinking back: https://api-docs.deepseek.com/guides/thinking_mode
  deepseek: { compat: () => ({ ...NOT_OPENAI, maxTokensField: 'max_tokens', requiresReasoningContentOnAssistantMessages: true, thinkingFormat: 'deepseek' }), thinksByItself: true },
  groq: {
    compat: () => NOT_OPENAI,
    // the usual form of these models writes the thinking into the answer. Those of OpenAI refuse the field: https://console.groq.com/docs/reasoning
    sends: (payload, { model, reasons }) => (reasons && !model.startsWith('openai/gpt-oss') ? { ...payload, reasoning_format: 'parsed' } : payload),
    hasNoChances: true,
  },
  'hugging-face': { compat: () => NOT_OPENAI },
  'nvidia-nim': { compat: () => ({ ...NOT_OPENAI, maxTokensField: 'max_tokens', supportsReasoningEffort: false, supportsLongCacheRetention: false }) },
  xai: { compat: () => ({ ...NOT_OPENAI, supportsLongCacheRetention: false }), hasNoChances: true, thinksBeside: true, billedBy: billedInTicks },
  // it has no field for the thinking of a turn before, and `top_logprobs` is not there: https://docs.cohere.com/docs/compatibility-api
  cohere: { compat: () => ({ ...NOT_OPENAI, maxTokensField: 'max_tokens', supportsLongCacheRetention: false }), sends: (payload) => withMessages(payload, withoutThinking), hasNoChances: true },
  // a field that it does not know is an error, and `stream_options` is one: https://docs.mistral.ai/api/endpoint/chat
  mistral: {
    compat: () => ({ ...NOT_OPENAI, maxTokensField: 'max_tokens', supportsUsageInStreaming: false, supportsLongCacheRetention: false }),
    sends: (payload) => withMessages(withShortIds(payload), withThinkingInPieces),
    reads: withThinkingInField,
  },
  openrouter: {
    compat: (model) => ({ ...NOT_OPENAI, thinkingFormat: 'openrouter', sendSessionAffinityHeaders: true, sessionAffinityFormat: 'openrouter', ...(/^~?anthropic\//.test(model) && { cacheControlFormat: 'anthropic' as const }) }),
    billedBy: billedInCredits,
  },
  together: { compat: () => ({ ...NOT_OPENAI, maxTokensField: 'max_tokens', supportsReasoningEffort: false, thinkingFormat: 'together', supportsLongCacheRetention: false }) },
}
/** Null: it is asked as OpenAI is. */
export const wayOf = (maker: MakerId | null): WayOfMaker | null => (maker === null ? null : (WAYS[maker] ?? null))

/** This model of a maker thinks whatever its role says, so its answer needs room for that, and its price holds that too. Then "off" is the least that it can. */
export const alwaysThinks = (connection: ConnectionSettings, listed: Pick<ListedModel, 'reasoning' | 'thinkingLevelMap'> | null): boolean => {
  const maker = makerFor(connection)
  return maker !== null && maker !== 'openai' && listed?.reasoning === true && listed.thinkingLevelMap?.off === null
}
/** The least step of thinking that a model takes. */
export const leastThinking = (listed: Pick<ListedModel, 'thinkingLevelMap'>): 'minimal' | 'low' | 'medium' | 'high' =>
  (['minimal', 'low', 'medium'] as const).find((step) => typeof listed.thinkingLevelMap?.[step] === 'string') ?? 'high'

const withMessages = (payload: ChatPayload, change: (message: ChatMessage) => ChatMessage): ChatPayload => ({ ...payload, messages: (payload.messages ?? []).map(change) })

function withoutThinking(message: ChatMessage): ChatMessage {
  if (message.role !== 'assistant') return message
  const rest = { ...message }
  for (const field of THINKING_FIELDS) delete rest[field]
  return rest
}

/** Mistral takes ids of nine letters and digits. Those of another model that has worked before it are longer. */
export function withShortIds(payload: ChatPayload): ChatPayload {
  const short = (id: string): string => (/^[a-zA-Z0-9]{9}$/.test(id) ? id : createHash('sha256').update(id).digest('hex').slice(0, 9))
  return withMessages(payload, (message) => ({
    ...message,
    ...(message.tool_calls && { tool_calls: message.tool_calls.map((one) => ({ ...one, id: short(one.id) })) }),
    ...(message.tool_call_id !== undefined && { tool_call_id: short(message.tool_call_id) }),
  }))
}

/** "Always replay the full assistant message": the thinking of Mistral's models is a piece of their answer (https://docs.mistral.ai/inference/conversations/reasoning). */
function withThinkingInPieces(message: ChatMessage): ChatMessage {
  const thinking = THINKING_FIELDS.map((field) => message[field]).find((one) => typeof one === 'string' && one !== '')
  const rest = withoutThinking(message)
  if (thinking === undefined || message.role !== 'assistant') return rest
  const text: unknown[] = typeof message.content === 'string' ? (message.content === '' ? [] : [{ type: 'text', text: message.content }]) : Array.isArray(message.content) ? message.content : []
  return { ...rest, content: [{ type: 'thinking', thinking: [{ type: 'text', text: thinking }] }, ...text] }
}

/** The other way round: a list of pieces becomes the text and the field for the thinking. */
function withThinkingInField(piece: unknown): void {
  const delta = (piece as { choices?: Array<{ delta?: { content?: unknown; reasoning_content?: string } }> } | null)?.choices?.[0]?.delta
  if (!delta || !Array.isArray(delta.content)) return
  const parts = delta.content as Array<Partial<TextPiece> & { thinking?: unknown }>
  const textOf = (those: readonly unknown[]): string => those.map((one) => (one as Partial<TextPiece> | null)?.text).filter((one) => typeof one === 'string').join('')
  const thinking = textOf(parts.flatMap((one) => (Array.isArray(one?.thinking) ? (one.thinking as unknown[]) : [])))
  delta.content = textOf(parts)
  if (thinking !== '') delta.reasoning_content = thinking
}

const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0

/** xAI writes the cost of a call in ticks, 10,000,000,000 for a dollar (https://docs.grok.com/developers/rest-api-reference/inference/responses). */
function billedInTicks(usage: unknown): Decimal | null {
  const { cost_in_usd_ticks: ticks } = (usage ?? {}) as { cost_in_usd_ticks?: unknown }
  return isAmount(ticks) && Number.isSafeInteger(ticks) ? perMillion('0.0001', ticks) : null
}

/**
 * What OpenRouter has charged for the call: who answers has a price of its own. With a key of the customer's for the maker behind it, that maker sends a bill
 * of its own, and both count (https://openrouter.ai/docs/cookbook/administration/usage-accounting).
 */
function billedInCredits(usage: unknown): Decimal | null {
  const { cost, is_byok: isOwnKey, cost_details: details } = (usage ?? {}) as { cost?: unknown; is_byok?: unknown; cost_details?: Record<string, unknown> | null }
  if (!isAmount(cost)) return null
  if (isOwnKey !== true) return fromNumber(cost)
  const parts = isAmount(details?.upstream_inference_cost) ? [details.upstream_inference_cost] : [details?.upstream_inference_prompt_cost, details?.upstream_inference_completions_cost]
  return parts.every(isAmount) ? sum([cost, ...parts].map(fromNumber)) : null
}
