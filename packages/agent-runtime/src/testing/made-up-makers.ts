/**
 * Made-up copies of the makers of models that are ready to choose (BLD-1): one server with a place for each of them. Each copy answers in the form of its maker,
 * fails with its words, and refuses what the maker does not take, so that nobody finds it out with the first request to the real one. It writes a bill of its own,
 * with the prices as the pages of the makers say them: a cost that the Runtime counts is held against it. Read on 31 December 2026, in the pages that
 * `packages/agent-spec/src/model-makers/makers.ts` names. It listens on this machine only.
 *
 * What a page does not say is not known here either. The one proof is a request to the real maker.
 */
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { makerAt, type MakerId, MAKER_IDS, makerOf } from '@nexgile/agent-spec/model-makers'
import { vendorRefuses } from './vendor-rules.ts'

type Loose = Record<string, unknown>
const objectOf = (value: unknown): Loose => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Loose) : {})
const listOf = (value: unknown): Loose[] => (Array.isArray(value) ? value.map(objectOf) : [])

/** What a model says next. Without `usage`, the copy counts by the length of the texts. */
export interface MadeUpAnswer {
  text?: string | readonly string[]
  calls?: ReadonlyArray<{ name: string; input: object }>
  thinks?: string
  /** `read` with those from the cache, `wrote` with the thinking. */
  usage?: { read: number; cached?: number; wrote: number; thought?: number }
  /** How long it is silent before its first piece. */
  waitsMs?: number
}
/** What can go wrong, each in the words of the maker. `broken`: half an answer, and the line ends. */
export const TROUBLES = ['no_money', 'limit', 'too_long', 'gone', 'filtered', 'overloaded', 'broken', 'error_in_stream'] as const
export type MadeUpTrouble = (typeof TROUBLES)[number]

export interface AskedOfMaker {
  maker: MakerId
  model: string
  /** As the maker gets it. */
  body: Loose
  /** The same for each maker: what stands in the messages, in the form of OpenAI's chat. */
  chat: { model: string; messages: Array<{ role: string; content: unknown; tool_calls?: unknown; tool_call_id?: unknown }>; tools?: unknown }
}

/** Passes the test of a model (`models/questions.ts`), as a good one does. Undefined: something else was asked. */
export function goodAtItsTest({ chat }: AskedOfMaker): MadeUpAnswer | undefined {
  const asked = JSON.stringify(chat.messages)
  if (asked.includes('Call the tool \\"note\\"')) return { calls: [{ name: 'note', input: { word: 'ready' } }] }
  if (asked.includes('Which number stands in the picture?')) return { text: '47' }
  return asked.includes('The order A-17 has 3 items') ? { text: ['{"order":"A-17",', '"items":3,', '"paid":true}'] } : undefined
}

export interface MadeUpMakers {
  /** `http://127.0.0.1:<port>`. */
  origin: string
  /** What somebody types as the address of the copy. */
  addressOf(maker: MakerId): string
  /** Each maker takes this key alone. */
  keyOf(maker: MakerId): string
  /** Brings a request to the real address of a maker to its copy, and lets every other one pass. */
  fetch(input: string | URL | Request, init?: RequestInit): Promise<Response>
  /** The answers to the next requests of a maker, in their order. */
  plan(maker: MakerId, ...next: Array<MadeUpAnswer | MadeUpTrouble>): void
  /** What a request gets that has no plan. Undefined: a text. */
  otherwise?: ((asked: AskedOfMaker) => MadeUpAnswer | undefined) | undefined
  /** Another answer than its usual list, for whoever asks a maker for its models. Undefined: the usual one. */
  onList?: ((maker: MakerId, usual: Loose) => { status: number; body: unknown; headers?: Record<string, string> } | undefined) | undefined
  /** Which keys came with a question for a list. Null: none. */
  askedForList: Array<{ maker: MakerId; key: string | null }>
  /** What the maker writes on its bill until now, in US dollars. */
  billOf(maker: MakerId): string
  seen: AskedOfMaker[]
  /** Why the maker would not have taken requests that came here. Each was answered as the maker says no. */
  refused: string[]
  /** The hour in which DeepSeek is dear or not. */
  now: () => Date
  close(): Promise<void>
}

interface MadeUpModel {
  /** US dollars for a million tokens: input, output, input from the cache. Null: it sends no bill. */
  price: readonly [string, string, string] | null
  /** For a call that reads as many tokens or more. */
  longer?: { from: number; price: readonly [string, string, string] }
  reads: number
  writes: number
  sees?: true
  /** It thinks: always, or only when somebody says so. */
  thinks?: 'always' | 'can'
  efforts?: readonly string[]
  noTools?: true
  noShape?: true
}

const MODELS: Record<MakerId, Readonly<Record<string, MadeUpModel>>> = {
  'google-gemini': {
    'gemini-4-neon': { price: ['3', '15', '0.15'], reads: 1_048_576, writes: 65_536, sees: true, thinks: 'always' },
    'gemini-3.5-flash-lite': { price: ['0.3', '2.5', '0.03'], reads: 1_048_576, writes: 65_536, sees: true, thinks: 'always' },
    'gemini-3.1-pro-preview': { price: ['2', '12', '0.2'], longer: { from: 200_001, price: ['4', '18', '0.4'] }, reads: 1_048_576, writes: 65_536, sees: true, thinks: 'always' },
  },
  deepseek: {
    'deepseek-flash': { price: ['0.3', '1.2', '0.006'], reads: 1_000_000, writes: 384_000, sees: true, thinks: 'can', efforts: ['low', 'high', 'max'], noShape: true },
    'deepseek-v4-pro': { price: ['1.32', '3.96', '0.044'], reads: 1_000_000, writes: 384_000, thinks: 'can', efforts: ['high', 'max'], noShape: true },
  },
  groq: {
    'openai/gpt-oss-120b': { price: ['0.33', '0.71', '0.165'], reads: 131_072, writes: 65_536, thinks: 'always', efforts: ['low', 'medium', 'high'] },
    'openai/gpt-oss-20b': { price: ['0.17', '0.36', '0.085'], reads: 131_072, writes: 65_536, thinks: 'always', efforts: ['low', 'medium', 'high'] },
    'qwen/qwen3.8-27b': { price: ['0.8', '4', '0.8'], reads: 131_072, writes: 16_384, sees: true, thinks: 'can', efforts: ['none', 'low', 'medium', 'high'], noShape: true },
  },
  'hugging-face': {
    // the one that is asked by name, and the dear one that the service may take as well
    'openai/gpt-oss-120b:groq': { price: ['0.33', '0.71', '0.17'], reads: 131_072, writes: 65_536, thinks: 'always', efforts: ['low', 'medium', 'high'] },
    'openai/gpt-oss-120b': { price: ['0.05', '0.25', '0.05'], reads: 131_072, writes: 65_536, thinks: 'always', efforts: ['low', 'medium', 'high'] },
  },
  'nvidia-nim': { 'nvidia/nemotron-3-ultra-550b-a55b': { price: null, reads: 1_000_000, writes: 65_536, thinks: 'can' } },
  xai: {
    'grok-4.7': { price: ['2', '6', '0.5'], longer: { from: 200_000, price: ['4', '12', '1'] }, reads: 500_000, writes: 500_000, sees: true, thinks: 'always', efforts: ['low', 'medium', 'high', 'xhigh'] },
    'grok-4.3': { price: ['1.25', '2.5', '0.2'], longer: { from: 200_000, price: ['2.5', '5', '0.4'] }, reads: 1_000_000, writes: 30_000, sees: true, thinks: 'can', efforts: ['none', 'low', 'medium', 'high', 'xhigh'] },
  },
  openai: { 'gpt-6-luna': { price: ['0.1', '0.5', '0.01'], reads: 272_000, writes: 128_000, sees: true, thinks: 'can', efforts: ['none', 'low', 'medium', 'high', 'xhigh'] } },
  mistral: {
    'mistral-large-4': { price: ['0.7', '2.1', '0.07'], reads: 1_048_576, writes: 262_144, sees: true, thinks: 'always', efforts: ['low', 'medium', 'high'] },
    'mistral-small-2603': { price: ['0.15', '0.6', '0.015'], reads: 262_144, writes: 256_000, sees: true, thinks: 'can', efforts: ['none', 'high'] },
  },
  cohere: {
    'command-r-plus-08-2024': { price: ['2.5', '10', '2.5'], reads: 128_000, writes: 4_000 },
    'command-a-plus-05-2026': { price: null, reads: 128_000, writes: 64_000, sees: true, thinks: 'can', efforts: ['none', 'high'] },
  },
  openrouter: {
    'openai/gpt-oss-120b': { price: ['0.05', '0.25', '0.05'], reads: 131_072, writes: 117_964, thinks: 'always', efforts: ['low', 'medium', 'high'] },
    'google/gemini-3.8-flash': { price: ['0.75', '3.75', '0.075'], reads: 1_048_576, writes: 65_536, sees: true, thinks: 'always', efforts: ['low', 'medium', 'high'] },
  },
  together: {
    'zai-org/GLM-5.3': { price: ['1.26', '3.96', '0.234'], reads: 1_048_575, writes: 262_144, thinks: 'can', efforts: ['high', 'max'] },
    'Qwen/Qwen3.5-9B': { price: ['0.17', '0.25', '0.17'], reads: 262_144, writes: 65_536, sees: true, thinks: 'can' },
  },
}
/** The models of a copy, for whoever chooses one. */
export const madeUpModelsOf = (maker: MakerId): string[] => Object.keys(MODELS[maker])

/** Where a copy stands on this server: the path of the maker's own address, behind a name of ours. */
const PLACES: Record<MakerId, string> = Object.fromEntries(MAKER_IDS.map((id) => [id, `/${id}${new URL(makerOf(id).addresses[0]!.address!).pathname.replace(/\/$/, '')}`])) as Record<MakerId, string>
const KEYS: Record<MakerId, string> = {
  'google-gemini': 'AIza', deepseek: 'sk-', groq: 'gsk_', 'hugging-face': 'hf_', 'nvidia-nim': 'nvapi-', xai: 'xai-', openai: 'sk-proj-', mistral: '', cohere: '', openrouter: 'sk-or-v1-', together: 'tgp_v1_',
}

interface Refusal {
  status: number
  body: unknown
  headers?: Record<string, string>
}
const inOpenAiForm = (status: number, message: string, type = 'invalid_request_error', code: string | number | null = null, more: object = {}): Refusal => ({ status, body: { error: { message, type, code, ...more } } })
const inGoogleForm = (code: number, message: string, status: string, details: object[] = []): Refusal => ({ status: code, body: [{ error: { code, message, status, ...(details.length > 0 && { details }) } }] })
/** The form of each maker for a no. */
function refusal(maker: MakerId, status: number, message: string, code: string | null = null): Refusal {
  switch (maker) {
    case 'google-gemini':
      return inGoogleForm(status, message, ({ 400: 'INVALID_ARGUMENT', 403: 'PERMISSION_DENIED', 404: 'NOT_FOUND', 429: 'RESOURCE_EXHAUSTED', 503: 'UNAVAILABLE' } as Record<number, string>)[status] ?? 'INTERNAL')
    case 'mistral':
      return { status, body: status === 422 ? { object: 'error', message: { detail: [{ type: 'extra_forbidden', msg: message }] }, type: 'invalid_request_error', param: null, code: null } : { object: 'error', message, type: code ?? 'invalid_request_error', param: null, code } }
    case 'cohere':
      return { status, body: { id: 'made-up', message } }
    case 'xai':
      return { status, body: { code: code ?? 'Client specified an invalid argument', error: message } }
    case 'nvidia-nim':
      return { status, body: status === 401 || status === 403 || status === 404 ? { status, title: ({ 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found' } as Record<number, string>)[status], detail: message } : { object: 'error', message, type: 'BadRequestError', param: null, code: status } }
    case 'openrouter':
      return { status, body: { error: { message, code: status, ...(code !== null && { metadata: { error_type: code } }) } } }
    default:
      return inOpenAiForm(status, message, 'invalid_request_error', code)
  }
}

const WRONG_KEY: Partial<Record<MakerId, Refusal>> = {
  'google-gemini': inGoogleForm(400, 'API key not valid. Please pass a valid API key.', 'INVALID_ARGUMENT', [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID', domain: 'googleapis.com' }]),
  xai: { status: 400, body: { code: 'Client specified an invalid argument', error: 'Incorrect API key provided: xa***. You can obtain an API key from https://console.x.ai.' } },
  deepseek: inOpenAiForm(401, 'Authentication Fails, Your api key: ****here is invalid', 'authentication_error', 'invalid_request_error'),
  groq: inOpenAiForm(401, 'Invalid API Key', 'invalid_request_error', 'invalid_api_key'),
  'hugging-face': { status: 401, body: { error: 'Invalid username or password.' } },
  mistral: { status: 401, body: { detail: 'Unauthorized' } },
  cohere: { status: 401, body: { id: 'made-up', message: 'invalid api token' } },
  openrouter: { status: 401, body: { error: { message: 'User not found.', code: 401 } } },
}

const TROUBLE: Record<Exclude<MadeUpTrouble, 'broken' | 'error_in_stream'>, (maker: MakerId, model: string) => Refusal> = {
  no_money: (maker) => {
    switch (maker) {
      case 'deepseek':
        return inOpenAiForm(402, 'Insufficient Balance', 'unknown_error', 'invalid_request_error')
      case 'hugging-face':
        return { status: 402, body: { error: 'You have depleted your monthly included credits. Purchase pre-paid credits to continue using Inference Providers.' } }
      case 'openrouter':
        return refusal(maker, 402, 'This request requires more credits, or fewer max_tokens. You requested up to 1000 tokens, but can only afford 12.', 'payment_required')
      case 'openai':
        return inOpenAiForm(429, 'You exceeded your current quota, please check your plan and billing details.', 'insufficient_quota', 'insufficient_quota')
      case 'google-gemini':
        return inGoogleForm(429, 'Your prepayment credits are depleted.', 'RESOURCE_EXHAUSTED')
      case 'xai':
        return { status: 403, body: { code: 'The caller does not have permission to execute the specified operation', error: 'Your team has either used all available credits or reached its monthly spending limit. To continue making API requests, please purchase more credits or raise your spending limit.' } }
      default:
        return refusal(maker, 402, 'Payment Required: the credit limit of this account is reached.')
    }
  },
  limit: (maker) => {
    if (maker === 'google-gemini') return inGoogleForm(429, 'You exceeded your current quota, please check your plan and billing details. Please retry in 7.2s.', 'RESOURCE_EXHAUSTED', [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '7.2s' }])
    return { ...refusal(maker, 429, maker === 'groq' ? 'Rate limit reached for model in organization on tokens per minute (TPM): Limit 8000, Used 7900, Requested 400. Please try again in 7s.' : 'Rate limit exceeded', 'rate_limit_exceeded'), headers: { 'retry-after': '7' } }
  },
  too_long: (maker, model) => {
    switch (maker) {
      case 'google-gemini':
        return inGoogleForm(400, 'The input token count (1196265) exceeds the maximum number of tokens allowed (1048576).', 'INVALID_ARGUMENT')
      case 'groq':
        return inOpenAiForm(413, `Request too large for model \`${model}\` in organization on tokens per minute (TPM): Limit 8000, Requested 91224, please reduce your message size and try again.`, 'tokens', 'rate_limit_exceeded')
      case 'xai':
        return refusal(maker, 400, "This model's maximum prompt length is 500000 but the request contains 537812 tokens.")
      case 'mistral':
        return refusal(maker, 400, 'Prompt contains 300000 tokens and 0 draft tokens, too large for model with 262144 maximum context length', '3051')
      case 'cohere':
        return refusal(maker, 400, 'too many tokens: total number of tokens in the prompt cannot exceed 128000 - received 130292. Try using a shorter prompt.')
      case 'together':
        return refusal(maker, 400, "The input (300000 tokens) is longer than the model's context length (262144 tokens).")
      case 'openrouter':
        return refusal(maker, 400, "This endpoint's maximum context length is 131072 tokens. However, you requested about 140000 tokens.", 'context_length_exceeded')
      default:
        return refusal(maker, 400, "This model's maximum context length is 131072 tokens. However, your messages resulted in 140000 tokens. Please reduce the length of the messages.", 'context_length_exceeded')
    }
  },
  gone: (maker, model) => {
    switch (maker) {
      case 'google-gemini':
        return inGoogleForm(404, `models/${model} is not found for API version v1beta, or is not supported for generateContent. Call ListModels to see the list of available models and their supported methods.`, 'NOT_FOUND')
      case 'deepseek':
        return inOpenAiForm(400, 'Model Not Exist')
      case 'groq':
        return inOpenAiForm(404, `The model \`${model}\` does not exist or you do not have access to it.`, 'invalid_request_error', 'model_not_found')
      case 'hugging-face':
        return inOpenAiForm(400, `The requested model '${model}' is not supported by any provider you have enabled.`, 'invalid_request_error', 'model_not_supported')
      case 'nvidia-nim':
        return refusal(maker, 404, `Function '1f0a': Not found for account 'made-up'`)
      case 'xai':
        return refusal(maker, 404, `The model ${model} does not exist or your team made-up does not have access to it.`, 'Some requested entity was not found')
      case 'mistral':
        return refusal(maker, 400, `Invalid model: ${model}`, 'invalid_model')
      case 'cohere':
        return refusal(maker, 404, `model '${model}' not found, make sure the correct model ID was used and that you have access to the model.`)
      case 'openrouter':
        return refusal(maker, 404, `No endpoints found for ${model}.`)
      case 'together':
        return inOpenAiForm(404, `Unable to access model ${model}. Please visit https://api.together.ai/models to view the list of supported models.`, 'invalid_request_error', 'model_not_available')
      default:
        return inOpenAiForm(404, `The model '${model}' does not exist or you do not have access to it.`, 'invalid_request_error', 'model_not_found')
    }
  },
  filtered: (maker) => {
    switch (maker) {
      case 'deepseek':
        return inOpenAiForm(400, 'Content Exists Risk')
      case 'xai':
        return { status: 403, body: { code: 'The caller does not have permission to execute the specified operation', error: 'Content violates usage guidelines. Team: made-up, API key ID: made-up, Model: grok-4.7, Failed check: SAFETY_CHECK_TYPE_CSAM' } }
      case 'cohere':
        return { status: 498, body: { id: 'made-up', message: 'the request contains a deny-listed token' } }
      case 'openrouter':
        return refusal(maker, 403, 'The input was flagged.', 'content_policy_violation')
      default:
        return refusal(maker, 400, 'The request was stopped by the content filter', 'content_filter')
    }
  },
  overloaded: (maker) => (maker === 'groq' ? inOpenAiForm(498, 'The flex tier is at capacity', 'flex_tier_capacity_exceeded', 'capacity_exceeded') : maker === 'together' ? refusal(maker, 529, 'The model is overloaded') : refusal(maker, 503, 'The service is overloaded, please try again later')),
}

/** Every field that a maker takes in a chat. What is not here is refused, though some would only pass over it: a test shall say it. */
const COMMON = ['model', 'messages', 'stream', 'stream_options', 'max_tokens', 'temperature', 'top_p', 'stop', 'tools', 'tool_choice', 'response_format', 'frequency_penalty', 'presence_penalty']
const FIELDS: Record<Exclude<MakerId, 'google-gemini' | 'xai' | 'openai'>, readonly string[]> = {
  deepseek: [...COMMON, 'thinking', 'reasoning_effort', 'logprobs', 'top_logprobs'],
  groq: [...COMMON, 'max_completion_tokens', 'reasoning_effort', 'reasoning_format', 'include_reasoning', 'parallel_tool_calls', 'seed', 'user', 'service_tier'],
  'hugging-face': [...COMMON, 'max_completion_tokens', 'reasoning_effort', 'seed', 'logprobs', 'top_logprobs'],
  'nvidia-nim': [...COMMON, 'seed', 'logprobs', 'top_logprobs', 'chat_template_kwargs'],
  mistral: [
    'model', 'temperature', 'top_p', 'max_tokens', 'stream', 'stop', 'random_seed', 'metadata', 'messages', 'response_format', 'tools', 'tool_choice', 'presence_penalty', 'frequency_penalty', 'min_tokens', 'repetition_penalty', 'top_k', 'logprobs',
    'top_logprobs', 'prompt_logprobs', 'top_prompt_logprobs', 'n', 'prediction', 'parallel_tool_calls', 'reasoning_effort', 'prompt_mode', 'guardrails', 'prompt_cache_key', 'service_tier', 'watermarking', 'safe_prompt',
  ],
  cohere: [...COMMON, 'reasoning_effort', 'seed', 'logprobs'],
  openrouter: [...COMMON, 'max_completion_tokens', 'reasoning', 'provider', 'logprobs', 'top_logprobs', 'usage'],
  together: [...COMMON, 'reasoning', 'reasoning_effort', 'seed', 'logprobs', 'chat_template_kwargs'],
}
const MISTRAL_MESSAGES: Record<string, readonly string[]> = { system: ['role', 'content'], user: ['role', 'content'], assistant: ['role', 'content', 'tool_calls', 'prefix'], tool: ['role', 'content', 'tool_call_id', 'name'] }
const GEMINI_FIELDS = ['contents', 'systemInstruction', 'tools', 'toolConfig', 'safetySettings', 'generationConfig', 'cachedContent']
const RESPONSES_FIELDS = ['model', 'input', 'instructions', 'stream', 'max_output_tokens', 'temperature', 'top_p', 'tools', 'tool_choice', 'parallel_tool_calls', 'reasoning', 'include', 'store', 'text', 'prompt_cache_key', 'metadata', 'user', 'service_tier', 'top_logprobs']

/** Why this maker does not take the request, or null. */
function whyNot(maker: MakerId, model: MadeUpModel, name: string, body: Loose): Refusal | null {
  const shape = maker === 'google-gemini' ? 'vertex' : maker === 'xai' || maker === 'openai' ? 'responses' : 'chat'
  const allowed = shape === 'vertex' ? GEMINI_FIELDS : shape === 'responses' ? RESPONSES_FIELDS : FIELDS[maker as keyof typeof FIELDS]
  const strange = Object.keys(body).find((field) => !allowed.includes(field))
  if (strange !== undefined) return shape === 'vertex' ? inGoogleForm(400, `Invalid JSON payload received. Unknown name "${strange}": Cannot find field.`, 'INVALID_ARGUMENT') : refusal(maker, maker === 'mistral' ? 422 : 400, `${strange}: Extra inputs are not permitted`)
  // the rules that every vendor of this form has. It knows the models of OpenAI by their names, and these are others. Only OpenAI itself takes its mark for what it keeps
  const [fault] = vendorRefuses(shape, body, { model: 'made-up', ...(maker === 'openai' && { marksOf: String(body.model) }) })
  if (fault !== undefined) return refusal(maker, 400, fault)
  const messages = listOf(body.messages)
  if (!model.sees && /"image_url"|"input_image"|"inlineData"/.test(JSON.stringify(body.messages ?? body.input ?? body.contents))) return refusal(maker, 400, 'unknown variant `image_url`, expected `text`: this model takes no images')
  if (model.noTools && body.tools !== undefined) return refusal(maker, 400, `\`tool calling\` is not supported with this model`)
  const effort = shape === 'responses' ? objectOf(body.reasoning).effort : maker === 'openrouter' ? objectOf(body.reasoning).effort : body.reasoning_effort
  // OpenRouter makes the nearest of a step that the model does not have, and says no to "none" where thinking is a must
  if (effort !== undefined && effort !== null && model.efforts && !model.efforts.includes(String(effort)) && (maker !== 'openrouter' || effort === 'none')) return refusal(maker, 400, `\`reasoning_effort\` must be one of ${model.efforts.join(', ')}, and not ${JSON.stringify(effort)}`)
  const mostOutput = Number(body.max_tokens ?? body.max_completion_tokens ?? body.max_output_tokens ?? objectOf(body.generationConfig).maxOutputTokens ?? 0)
  if (mostOutput > model.writes) return refusal(maker, 400, maker === 'cohere' ? `too many tokens: max tokens must be less than or equal to ${model.writes}, the maximum output for this model - received ${mostOutput}.` : `\`max_tokens\` must be less than or equal to \`${model.writes}\`, the maximum value for \`max_tokens\` is less than the \`context_window\` for this model`)

  switch (maker) {
    case 'google-gemini': {
      if (/^gemini-[34]/.test(name) && listOf(body.contents).some(({ role, parts }) => role === 'model' && 'functionCall' in (listOf(parts).find((part) => 'functionCall' in part) ?? {}) && !listOf(parts).some((part) => 'functionCall' in part && typeof part.thoughtSignature === 'string'))) {
        return inGoogleForm(400, 'Function call is missing a thought_signature in functionCall parts. This is required for tools to work correctly.', 'INVALID_ARGUMENT')
      }
      return null
    }
    case 'deepseek': {
      const isThinking = objectOf(body.thinking).type !== 'disabled'
      if (isThinking && messages.some((one) => one.role === 'assistant' && Array.isArray(one.tool_calls) && typeof one.reasoning_content !== 'string')) return refusal(maker, 400, 'The `reasoning_content` in the thinking mode must be passed back to the API.')
      return null
    }
    case 'groq': {
      if (messages.some((one) => 'name' in one)) return refusal(maker, 400, "'messages.0' : property 'name' is unsupported")
      if (body.reasoning_format !== undefined && name.startsWith('openai/')) return refusal(maker, 400, '`reasoning_format` is not supported with this model')
      if (body.reasoning_format === 'raw' && body.tools !== undefined) return refusal(maker, 400, '`reasoning_format` must be `parsed` or `hidden` when using tools')
      return null
    }
    case 'mistral': {
      for (const [index, message] of messages.entries()) {
        const strangeOne = Object.keys(message).find((field) => !(MISTRAL_MESSAGES[String(message.role)] ?? []).includes(field))
        if (strangeOne !== undefined) return refusal(maker, 422, `messages.${index}.${strangeOne}: Extra inputs are not permitted`)
        for (const id of [...listOf(message.tool_calls).map((one) => one.id), ...(message.role === 'tool' ? [message.tool_call_id] : [])]) if (!/^[a-zA-Z0-9]{9}$/.test(String(id))) return refusal(maker, 400, `Tool call id was ${String(id)} but must be a-z, A-Z, 0-9, with a length of 9.`, 'invalid_function_call')
        for (const chunk of listOf(message.content)) if (chunk.type === 'thinking' && listOf(chunk.thinking).some((one) => one.type !== 'text' || typeof one.text !== 'string')) return refusal(maker, 422, `messages.${index}.content: a thinking chunk has a list of text chunks`)
      }
      return typeof body.temperature === 'number' && body.temperature > 1.5 ? refusal(maker, 422, 'temperature: Input should be less than or equal to 1.5') : null
    }
    case 'cohere': {
      if (typeof body.temperature === 'number' && body.temperature > 1) return refusal(maker, 400, 'invalid request: temperature must be between 0 and 1.0 inclusive.')
      return messages.some((one) => 'reasoning_content' in one || 'reasoning' in one) ? refusal(maker, 400, 'invalid request: unknown field in an assistant message') : null
    }
    case 'openrouter': {
      if (/gemini/.test(name) && messages.some((one) => one.role === 'assistant' && Array.isArray(one.tool_calls) && !Array.isArray(one.reasoning_details))) return refusal(maker, 400, 'Function call is missing a thought_signature in functionCall parts.', 'invalid_request')
      return null
    }
    case 'nvidia-nim':
      return listOf(body.tools).some((tool) => 'strict' in objectOf(tool.function)) ? refusal(maker, 400, 'tools.0.function.strict: Extra inputs are not permitted') : null
    default:
      return null
  }
}

/** The list of a maker, in its own form. */
/** They give it to everybody, also to somebody with a wrong key. */
const LISTS_FOR_ALL: ReadonlySet<MakerId> = new Set<MakerId>(['openrouter', 'hugging-face', 'nvidia-nim'])

/** Two makers give their list page by page: 50 models of Google at once, and 20 of Cohere, when nobody asks for more. */
export function pageOf(maker: MakerId, list: Loose, asked: URLSearchParams): Loose {
  const names = { 'google-gemini': ['pageSize', 'pageToken', 'nextPageToken', 50], cohere: ['page_size', 'page_token', 'next_page_token', 20] } as const
  if (maker !== 'google-gemini' && maker !== 'cohere') return list
  const [size, token, next, usual] = names[maker]
  const [from, many] = [Number(asked.get(token) ?? 0), Math.min(Number(asked.get(size) ?? usual), 1_000)]
  const all = listOf(list.models)
  return { models: all.slice(from, from + many), ...(from + many < all.length && { [next]: String(from + many) }) }
}

function listAt(maker: MakerId): unknown {
  const models = Object.entries(MODELS[maker])
  switch (maker) {
    case 'google-gemini':
      return { models: models.map(([name, { reads, writes, thinks }]) => ({ name: `models/${name}`, displayName: name, inputTokenLimit: reads, outputTokenLimit: writes, supportedGenerationMethods: ['generateContent', 'countTokens'], thinking: thinks !== undefined })).concat([{ name: 'models/gemini-embedding-2', displayName: 'Gemini Embedding 2', inputTokenLimit: 8_192, outputTokenLimit: 1, supportedGenerationMethods: ['embedContent'], thinking: false }]) }
    case 'cohere':
      return { models: [...models.map(([name, { reads, noTools }]) => ({ name, is_deprecated: false, endpoints: ['chat'], finetuned: false, context_length: reads, default_endpoints: [], features: noTools ? [] : ['tools', 'strict_tools', 'json_schema'] })), { name: 'embed-v4.0', is_deprecated: false, endpoints: ['embed'], finetuned: false, context_length: 128_000, default_endpoints: [], features: null }] }
    case 'together':
      return models.map(([id, { reads, price }]) => ({ id, object: 'model', created: 0, type: 'chat', display_name: id, organization: 'made-up', context_length: reads, pricing: { hourly: 0, input: Number(price?.[0]), output: Number(price?.[1]), base: 0, finetune: 0 } }))
    case 'hugging-face': {
      const [head, ...others] = models
      return { object: 'list', data: [{ id: 'openai/gpt-oss-120b', object: 'model', created: 0, owned_by: 'openai', architecture: { input_modalities: ['text'], output_modalities: ['text'] }, reasoning: { mandatory: true, supported_efforts: ['high', 'medium', 'low'] }, providers: [head!, ...others].map(([, { price, reads, writes }], at) => ({ provider: at === 0 ? 'groq' : 'crusoe', status: 'live', context_length: reads, max_completion_tokens: writes, supports_tools: true, supports_structured_output: true, pricing: { input: Number(price![0]), output: Number(price![1]), input_cache_read: Number(price![2]) } })) }] }
    }
    case 'openrouter':
      return { data: models.map(([id, { price, reads, writes, sees, efforts }]) => ({ id, name: id, context_length: reads, architecture: { input_modalities: sees ? ['text', 'image'] : ['text'], output_modalities: ['text'] }, pricing: { prompt: String(Number(price![0]) / 1e6), completion: String(Number(price![1]) / 1e6), input_cache_read: String(Number(price![2]) / 1e6) }, top_provider: { context_length: reads, max_completion_tokens: writes }, supported_parameters: ['tools', 'structured_outputs', 'reasoning'], reasoning: { mandatory: true, supported_efforts: efforts }, expiration_date: null })) }
    case 'groq':
      return { object: 'list', data: models.map(([id, { reads, writes }]) => ({ id, object: 'model', created: 0, owned_by: 'made-up', active: true, context_window: reads, public_apps: null, max_completion_tokens: writes })) }
    case 'mistral':
      return { object: 'list', data: models.map(([id, { reads, sees }]) => ({ id, object: 'model', created: 0, owned_by: 'mistralai', name: id, description: null, max_context_length: reads, aliases: [], deprecation: null, deprecation_replacement_model: null, default_model_temperature: 0.7, type: 'base', capabilities: { completion_chat: true, function_calling: true, vision: sees === true, fine_tuning: false } })) }
    case 'xai':
      return { object: 'list', data: models.map(([id, { reads, price }]) => ({ id, object: 'model', created: 0, owned_by: 'xai', aliases: [], context_length: reads, prompt_text_token_price: Number(price![0]) * 10_000, completion_text_token_price: Number(price![1]) * 10_000, cached_prompt_text_token_price: Number(price![2]) * 10_000 })) }
    default:
      return { object: 'list', data: models.map(([id]) => ({ id, object: 'model', created: 0, owned_by: maker })) }
  }
}

type Counted = Required<NonNullable<MadeUpAnswer['usage']>>
/** In millionths of a millionth of a dollar, so that nothing is rounded. */
const costIn = (tokens: number, price: string): bigint => {
  const [whole, fraction = ''] = price.split('.') as [string, string?]
  return BigInt(tokens) * BigInt(whole + fraction.padEnd(6, '0'))
}
const isDearHour = (at: Date): boolean => at.getUTCDay() >= 1 && at.getUTCDay() <= 5 && ((at.getUTCHours() >= 1 && at.getUTCHours() < 4) || (at.getUTCHours() >= 6 && at.getUTCHours() < 10))

const inPieces = (text: string | readonly string[] | undefined): string[] => (text === undefined ? [] : typeof text === 'string' ? (text.length > 40 ? [text.slice(0, 20), text.slice(20)] : [text]) : [...text])
const sse = (value: unknown, event?: string): string => `${event === undefined ? '' : `event: ${event}\n`}data: ${JSON.stringify(value)}\n\n`

export async function startMakers({ port = 0 }: { port?: number } = {}): Promise<MadeUpMakers> {
  const plans = new Map<MakerId, Array<MadeUpAnswer | MadeUpTrouble>>()
  const bills = new Map<MakerId, bigint>()
  let calls = 0
  const server = http.createServer((request, response) => {
    const pieces: Buffer[] = []
    request.on('data', (piece) => pieces.push(piece as Buffer))
    request.on('end', () => void answer(request, Buffer.concat(pieces).toString('utf8'), response).catch((error: unknown) => {
      makers.refused.push(`the copy itself failed: ${String(error)}`)
      response.destroy()
    }))
  })
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  const makers: MadeUpMakers = {
    origin,
    addressOf: (maker) => `${origin}${PLACES[maker]}`,
    keyOf: (maker) => `${KEYS[maker]}made-up-key-of-${maker}`,
    async fetch(input, init) {
      const address = new URL(input instanceof Request ? input.url : String(input))
      const found = makerAt(address.origin)
      if (found) return fetch(new Request(`${origin}/${found.maker}${address.pathname}${address.search}`, input instanceof Request ? input : undefined), init)
      return fetch(input, init)
    },
    plan: (maker, ...next) => void plans.set(maker, [...(plans.get(maker) ?? []), ...next]),
    billOf(maker) {
      const digits = (bills.get(maker) ?? 0n).toString().padStart(13, '0')
      return `${digits.slice(0, -12)}.${digits.slice(-12)}`.replace(/\.?0+$/, '') || '0'
    },
    askedForList: [],
    seen: [],
    refused: [],
    now: () => new Date(),
    async close() {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
  return makers

  async function answer(request: http.IncomingMessage, text: string, response: http.ServerResponse): Promise<void> {
    const { pathname, searchParams } = new URL(request.url ?? '/', origin)
    const maker = MAKER_IDS.find((id) => pathname.startsWith(`/${id}/`))
    const say = ({ status, body, headers }: Refusal) => void response.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body))
    const no = (why: string, how: Refusal) => {
      makers.refused.push(`${maker}: ${why}`)
      say(how)
    }
    if (!maker) return say({ status: 404, body: { error: 'nobody is here' } })
    const given = maker === 'google-gemini' ? request.headers['x-goog-api-key'] : request.headers.authorization?.replace(/^Bearer /, '')
    if (searchParams.has('key')) return no('the key stands in the address', refusal(maker, 400, 'made up: a key does not belong into an address'))
    const place = pathname.slice(maker.length + 1)
    // the list of Cohere stands beside the interface that is like OpenAI's
    const isList = request.method === 'GET' && (maker === 'cohere' ? place === '/v1/models' : place.endsWith('/models'))
    if (isList) makers.askedForList.push({ maker, key: given === undefined ? null : String(given) })
    if (given !== makers.keyOf(maker) && !(isList && LISTS_FOR_ALL.has(maker))) return say(WRONG_KEY[maker] ?? refusal(maker, 401, 'Incorrect API key provided.', 'invalid_api_key'))
    if (isList) {
      const list = listAt(maker) as Loose
      const other = makers.onList?.(maker, list)
      return say(other ?? { status: 200, body: pageOf(maker, list, searchParams) })
    }

    const body = JSON.parse(text) as Loose
    const isGemini = maker === 'google-gemini'
    const called = isGemini ? /\/models\/([^:]+):streamGenerateContent$/.exec(decodeURIComponent(place))?.[1] : String(body.model)
    const path = isGemini ? /^\/v1beta\/models\/[^/]+:streamGenerateContent$/ : maker === 'xai' || maker === 'openai' ? /^\/v1\/responses$/ : /\/chat\/completions$/
    if (!path.test(place) || called === undefined) return no(`nothing is at ${place}`, { status: 404, body: '404 page not found' })
    const asked: AskedOfMaker = { maker, model: called, body, chat: chatOf(maker, called, body) }
    makers.seen.push(asked)
    const model = Object.hasOwn(MODELS[maker], called) ? MODELS[maker][called]! : null
    if (!model) return say(TROUBLE.gone(maker, called))
    const wrong = whyNot(maker, model, called, body)
    if (wrong) return no(JSON.stringify(wrong.body), wrong)
    const next = plans.get(maker)?.shift() ?? makers.otherwise?.(asked) ?? { text: 'Hello from the maker.' }
    if (typeof next === 'string' && next !== 'broken' && next !== 'error_in_stream') return say(TROUBLE[next](maker, called))

    const said: MadeUpAnswer = typeof next === 'string' ? { text: 'Half an ans' } : next
    const isThinking = model.thinks === 'always' || (model.thinks === 'can' && wantsThinking(maker, body))
    const thinks = isThinking ? (said.thinks ?? 'I look at what is there.') : undefined
    const used = countOf(said, text, thinks)
    const cost = costOf(maker, model, called, used)
    const isLost = next === 'broken' || next === 'error_in_stream'
    if (!isLost && cost !== null) bills.set(maker, (bills.get(maker) ?? 0n) + cost)
    if (said.waitsMs) await new Promise((resolve) => setTimeout(resolve, said.waitsMs))
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    const id = (calls++).toString(36).padStart(9, 'a')
    for (const piece of piecesOf(maker, called, { ...said, ...(thinks !== undefined ? { thinks } : { thinks: undefined as never }) }, used, cost, id, isLost ? (next as 'broken') : null, body)) response.write(piece)
    // the pieces have to arrive before the line ends
    if (next === 'broken') setTimeout(() => response.destroy(), 20)
    else response.end()
  }

  function costOf(maker: MakerId, model: MadeUpModel, name: string, { read, cached, wrote }: Counted): bigint | null {
    if (model.price === null) return null
    const [input, output, fromCache] = model.longer && read >= model.longer.from ? model.longer.price : model.price
    const all = costIn(read - cached, input) + costIn(wrote, output) + costIn(cached, fromCache)
    return maker === 'deepseek' && !isDearHour(makers.now()) ? all / 2n : name === '' ? 0n : all
  }
}

const countOf = (said: MadeUpAnswer, asked: string, thinks: string | undefined): Counted => {
  const wrote = Math.ceil((inPieces(said.text).join('').length + JSON.stringify(said.calls ?? []).length) / 4)
  const thought = thinks === undefined ? 0 : Math.ceil(thinks.length / 4)
  const usage = said.usage ?? { read: Math.ceil(asked.length / 4), wrote: wrote + thought, thought }
  return { cached: 0, thought: 0, ...usage }
}

function wantsThinking(maker: MakerId, body: Loose): boolean {
  if (maker === 'deepseek') return objectOf(body.thinking).type !== 'disabled'
  if (maker === 'together') return objectOf(body.reasoning).enabled === true
  if (maker === 'nvidia-nim') return true
  const effort = maker === 'xai' || maker === 'openai' ? objectOf(body.reasoning).effort : body.reasoning_effort
  return typeof effort === 'string' && effort !== 'none'
}

/** The messages of each form as those of a chat, for whoever plays a model. */
function chatOf(maker: MakerId, model: string, body: Loose): AskedOfMaker['chat'] {
  if (maker === 'google-gemini') {
    const systemOf = listOf(objectOf(body.systemInstruction).parts).map(({ text }) => text).join('\n')
    const messages = listOf(body.contents).flatMap(({ role, parts }) => {
      const all = listOf(parts)
      const results = all.filter((part) => 'functionResponse' in part).map((part) => ({ role: 'tool', content: String(objectOf(objectOf(part.functionResponse).response).output ?? JSON.stringify(objectOf(part.functionResponse).response)), tool_call_id: objectOf(part.functionResponse).id }))
      const content = all.filter((part) => typeof part.text === 'string' && part.thought !== true).map((part) => part.text).join('')
      const calls = all.filter((part) => 'functionCall' in part).map((part) => ({ id: objectOf(part.functionCall).id, type: 'function', function: { name: objectOf(part.functionCall).name, arguments: JSON.stringify(objectOf(part.functionCall).args ?? {}) } }))
      const pictures = all.filter((part) => 'inlineData' in part).map((part) => ({ type: 'image_url', image_url: { url: `data:${String(objectOf(part.inlineData).mimeType)};base64,${String(objectOf(part.inlineData).data)}` } }))
      return [...results, ...(content !== '' || calls.length > 0 || pictures.length > 0 ? [{ role: role === 'model' ? 'assistant' : 'user', content: pictures.length > 0 ? [{ type: 'text', text: content }, ...pictures] : content, ...(calls.length > 0 && { tool_calls: calls }) }] : [])]
    })
    const tools = listOf(body.tools).flatMap((tool) => listOf(tool.functionDeclarations)).map(({ name, description, parametersJsonSchema, parameters }) => ({ type: 'function', function: { name, description, parameters: parametersJsonSchema ?? parameters } }))
    return { model, messages: [...(systemOf === '' ? [] : [{ role: 'system', content: systemOf }]), ...messages], ...(tools.length > 0 && { tools }) }
  }
  if (maker === 'xai' || maker === 'openai') {
    const textOf = (content: unknown): unknown => (Array.isArray(content) ? listOf(content).map((part) => (part.type === 'input_image' ? { type: 'image_url', image_url: { url: part.image_url } } : { type: 'text', text: part.text })) : content)
    const messages = listOf(body.input).flatMap((item) => {
      if (item.type === 'function_call') return [{ role: 'assistant', content: null, tool_calls: [{ id: item.call_id, type: 'function', function: { name: item.name, arguments: item.arguments } }] }]
      if (item.type === 'function_call_output') return [{ role: 'tool', content: item.output, tool_call_id: item.call_id }]
      return item.type === 'reasoning' ? [] : [{ role: item.role === 'developer' ? 'system' : String(item.role), content: textOf(item.content) }]
    })
    const tools = listOf(body.tools).map(({ name, description, parameters }) => ({ type: 'function', function: { name, description, parameters } }))
    return { model, messages: [...(typeof body.instructions === 'string' ? [{ role: 'system', content: body.instructions }] : []), ...messages], ...(tools.length > 0 && { tools }) }
  }
  return { model, messages: listOf(body.messages) as AskedOfMaker['chat']['messages'], ...(body.tools !== undefined && { tools: body.tools }) }
}

type LostHow = 'broken' | 'error_in_stream' | null
function piecesOf(maker: MakerId, model: string, said: MadeUpAnswer, used: Counted, cost: bigint | null, id: string, lost: LostHow, body: Loose): string[] {
  if (maker === 'google-gemini') return ofGemini(model, said, used, id, lost)
  if (maker === 'xai' || maker === 'openai') return ofResponses(maker, model, said, used, cost, id, lost)
  return ofChat(maker, model, said, used, cost, id, lost, body)
}

function ofGemini(model: string, { text, calls = [], thinks }: MadeUpAnswer, { read, cached, wrote, thought }: Counted, id: string, lost: LostHow): string[] {
  const chunk = (parts: object[], finishReason?: string) =>
    sse({
      candidates: [{ content: { parts, role: 'model' }, index: 0, ...(finishReason !== undefined && { finishReason }) }], modelVersion: model, responseId: id,
      usageMetadata: { promptTokenCount: read, ...(finishReason !== undefined && { candidatesTokenCount: wrote - thought }), totalTokenCount: finishReason === undefined ? read : read + wrote, ...(cached > 0 && { cachedContentTokenCount: cached }), ...(thought > 0 && { thoughtsTokenCount: thought }) },
    })
  const words = inPieces(text)
  const all = [
    ...(thinks === undefined ? [] : [chunk([{ text: thinks, thought: true }])]),
    ...words.map((one) => chunk([{ text: one }])),
    ...calls.map(({ name, input }, at) => chunk([{ functionCall: { name, args: input, id: `${id}${at}` }, ...(at === 0 && { thoughtSignature: Buffer.from(`made-up signature ${id}`).toString('base64') }) }])),
  ]
  if (lost === 'error_in_stream') return [sse({ error: { code: 503, message: 'The model is overloaded. Please try again later.', status: 'UNAVAILABLE' } })]
  return lost === 'broken' ? all : [...all, chunk([{ text: '' }], 'STOP')]
}

function ofResponses(maker: MakerId, model: string, { text, calls = [], thinks }: MadeUpAnswer, { read, cached, wrote, thought }: Counted, cost: bigint | null, id: string, lost: LostHow): string[] {
  let at = 0
  const event = (type: string, rest: object) => sse({ sequence_number: at++, type, ...rest }, type)
  const pieces = [event('response.created', { response: { id: `resp_${id}`, object: 'response', model, status: 'in_progress', output: [] } })]
  const items: object[] = []
  if (thinks !== undefined) {
    const item = { type: 'reasoning', id: `rs_${id}`, summary: [{ type: 'summary_text', text: thinks }], encrypted_content: 'made-up', status: 'completed' }
    pieces.push(event('response.output_item.added', { output_index: 0, item: { ...item, summary: [], status: 'in_progress' } }), event('response.reasoning_summary_part.added', { item_id: item.id, output_index: 0, summary_index: 0, part: { type: 'summary_text', text: '' } }))
    pieces.push(event('response.reasoning_summary_text.delta', { item_id: item.id, output_index: 0, summary_index: 0, delta: thinks }), event('response.output_item.done', { output_index: 0, item }))
    items.push(item)
  }
  const words = inPieces(text)
  if (words.length > 0) {
    const place = { output_index: items.length, content_index: 0, item_id: `msg_${id}` }
    const item = { type: 'message', id: `msg_${id}`, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: words.join(''), annotations: [] }] }
    pieces.push(event('response.output_item.added', { output_index: items.length, item: { ...item, content: [], status: 'in_progress' } }), event('response.content_part.added', { ...place, part: { type: 'output_text', text: '', annotations: [] } }))
    pieces.push(...words.map((delta) => event('response.output_text.delta', { ...place, delta })))
    if (lost === null) pieces.push(event('response.output_item.done', { output_index: items.length, item }))
    items.push(item)
  }
  for (const [index, { name, input }] of calls.entries()) {
    const item = { type: 'function_call', id: `fc_${id}${index}`, call_id: `call_${id}${index}`, name, arguments: JSON.stringify(input), status: 'completed' }
    pieces.push(event('response.output_item.added', { output_index: items.length, item: { ...item, arguments: '', status: 'in_progress' } }), event('response.function_call_arguments.delta', { output_index: items.length, item_id: item.id, delta: item.arguments }))
    pieces.push(event('response.function_call_arguments.done', { output_index: items.length, item_id: item.id, arguments: item.arguments }), event('response.output_item.done', { output_index: items.length, item }))
    items.push(item)
  }
  if (lost === 'error_in_stream') return [...pieces.slice(0, 1), event('error', { code: 'server_error', message: 'The server had an error while processing your request.' })]
  if (lost === 'broken') return pieces
  // xAI counts the thinking beside the answer, and says what the call has cost
  const isApart = maker === 'xai'
  const usage = {
    input_tokens: read, input_tokens_details: { cached_tokens: cached }, output_tokens: isApart ? wrote - thought : wrote, output_tokens_details: { reasoning_tokens: thought }, total_tokens: read + wrote,
    ...(isApart && { num_sources_used: 0, num_server_side_tools_used: 0, cost_in_usd_ticks: Number(cost! / 100n) }),
  }
  return [...pieces, event('response.completed', { response: { id: `resp_${id}`, object: 'response', model, status: 'completed', output: items, usage } })]
}

/** The field in which each one writes what its model thinks. Mistral writes it into the answer, as a piece of another kind. */
const THINKING_IN: Partial<Record<MakerId, string>> = { deepseek: 'reasoning_content', groq: 'reasoning', 'hugging-face': 'reasoning', 'nvidia-nim': 'reasoning_content', cohere: 'reasoning_content', openrouter: 'reasoning', together: 'reasoning_content' }

function ofChat(maker: MakerId, model: string, { text, calls = [], thinks }: MadeUpAnswer, { read, cached, wrote, thought }: Counted, cost: bigint | null, id: string, lost: LostHow, body: Loose): string[] {
  const chunk = (delta: object, finish: string | null, more: object = {}) => sse({ id: `chatcmpl-${id}`, object: 'chat.completion.chunk', created: 1_798_675_200, model, choices: [{ index: 0, delta, finish_reason: finish }], ...more })
  const isMistral = maker === 'mistral'
  // the words come as a list of pieces as long as the model thinks, and as a text after that
  const thinking = (): string[] => {
    if (thinks === undefined) return []
    if (isMistral) return [chunk({ role: 'assistant', content: [{ type: 'thinking', thinking: [{ type: 'text', text: thinks }] }] }, null)]
    if (maker === 'groq' && !model.startsWith('openai/') && body.reasoning_format === undefined) return [chunk({ role: 'assistant', content: `<think>${thinks}</think>` }, null)]
    return [chunk({ role: 'assistant', content: '', [THINKING_IN[maker]!]: thinks, ...(maker === 'openrouter' && { reasoning_details: [{ type: 'reasoning.text', text: thinks, format: 'made-up', index: 0, signature: `made-up-${id}` }] }) }, null)]
  }
  const words = inPieces(text)
  const all = [
    ...thinking(),
    ...words.map((one, at) => chunk({ ...(at === 0 && { role: 'assistant' }), content: isMistral && at === 0 && thinks !== undefined ? [{ type: 'text', text: one }] : one }, null)),
    ...calls.flatMap(({ name, input }, index) => {
      const written = JSON.stringify(input)
      const call = { index, id: isMistral ? `${id.slice(0, 8)}${index}` : `call_${id}${index}`, type: 'function', function: { name, arguments: isMistral ? written : written.slice(0, 5) } }
      return [chunk({ role: 'assistant', tool_calls: [call] }, null), ...(isMistral ? [] : [chunk({ tool_calls: [{ index, function: { arguments: written.slice(5) } }] }, null)])]
    }),
  ]
  if (lost === 'error_in_stream') return maker === 'openrouter' ? [chunk({ content: '' }, 'error', { error: { code: 502, message: 'Provider returned an error', metadata: { error_type: 'provider_unavailable' } } })] : [sse({ error: { message: 'The server had an error while processing your request.', type: 'server_error', code: 'internal_server_error' } })]
  if (lost === 'broken') return all
  const usage = {
    prompt_tokens: read, completion_tokens: wrote, total_tokens: read + wrote,
    ...(maker === 'deepseek' ? { prompt_cache_hit_tokens: cached, prompt_cache_miss_tokens: read - cached, prompt_tokens_details: { cached_tokens: cached } } : maker === 'together' && thought === 0 ? { cached_tokens: cached } : maker === 'cohere' || maker === 'nvidia-nim' ? {} : { prompt_tokens_details: { cached_tokens: cached } }),
    ...(thought > 0 && !isMistral && maker !== 'cohere' && maker !== 'nvidia-nim' && { completion_tokens_details: { reasoning_tokens: thought } }),
    ...(maker === 'openrouter' && { cost: Number(cost!) / 1e12, is_byok: false, cost_details: { upstream_inference_cost: null } }),
  }
  const wantsUsage = isMistral || maker === 'openrouter' || maker === 'cohere' || objectOf(body.stream_options).include_usage === true
  const finish = calls.length > 0 ? 'tool_calls' : 'stop'
  // Mistral writes it beside the reason for the end, the others behind it
  if (isMistral) return [...all, chunk({ content: '' }, finish, { usage }), 'data: [DONE]\n\n']
  return [...all, chunk({}, finish), ...(wantsUsage ? [sse({ id: `chatcmpl-${id}`, object: 'chat.completion.chunk', created: 1_798_675_200, model, choices: [], usage })] : []), 'data: [DONE]\n\n']
}
