/**
 * The kinds of connections, each through Pi's adapter for that vendor. This file says what is different between
 * them: the address, how the key is sent, and where in the stream the numbers and the version of the model stand.
 *
 * The models of other makers on Google Vertex, read on 28 December 2026: Claude at https://platform.claude.com/docs/en/build-with-claude/claude-on-vertex-ai,
 * Mistral at https://docs.cloud.google.com/vertex-ai/generative-ai/docs/partner-models/mistral, and most others in the form of OpenAI's chat:
 * https://docs.cloud.google.com/vertex-ai/generative-ai/docs/maas/call-open-model-apis
 */
import type { Api, AssistantMessageEventStream, Model, SimpleStreamOptions, TranscriptContext } from '@earendil-works/pi-ai'
import { anthropicMessagesApi } from '@earendil-works/pi-ai/api/anthropic-messages.lazy'
import { azureOpenAIResponsesApi } from '@earendil-works/pi-ai/api/azure-openai-responses.lazy'
import { bedrockConverseStreamApi } from '@earendil-works/pi-ai/api/bedrock-converse-stream.lazy'
import { googleGenerativeAIApi } from '@earendil-works/pi-ai/api/google-generative-ai.lazy'
import { googleVertexApi } from '@earendil-works/pi-ai/api/google-vertex.lazy'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'
import { openAIResponsesApi } from '@earendil-works/pi-ai/api/openai-responses.lazy'
import { startOf } from '@nexgile/agent-spec/cut'
import type { Fetch } from '../http/index.ts'
import type { Decimal } from '../contracts/index.ts'
import { type AzureConnection, azureAddress, type AzureTokens, withAzureToken } from './azure.ts'
import { alwaysThinks, type ChatPayload, leastThinking, type WayOfMaker, wayOf, withShortIds } from './by-maker.ts'
import { seesPictures } from './chosen.ts'
import type { GoogleAccess } from './google-access.ts'
import type { ListedModel } from './price-list.ts'
import type { SecretSource } from '../secrets/local.ts'
import { MOST_THINKING_TOKENS } from './highest-use.ts'
import { makerRepair } from './maker-repair.ts'
import { azureRepair, type RepairOf, vertexRepair } from './repair.ts'
import { makerFor, type ModelChoice, vertexModel, type WritingConnection } from './settings.ts'
import type { ModelValues } from './values.ts'

/** When nobody says how much a model can read and write. */
const DEFAULT_CONTEXT_TOKENS = 128_000
const DEFAULT_MAX_OUTPUT_TOKENS = 16_384

/** What one piece of a vendor's stream says beside the text. */
export interface PieceFacts {
  /** `all`: the numbers of the whole call. `input`: only those of the input, the answer is still being written. */
  usage: 'none' | 'input' | 'all'
  version: string | null
  /**
   * Tokens as the vendor counts them so far: those for thinking, and those that came from its cache. Missing: this piece says nothing about them. Pi
   * writes 0 for most vendors that say nothing, so they are read here.
   */
  thinking?: number
  cached?: number
  /** Some servers count the thinking beside the answer and not as a part of it. The invoice has both. */
  isThinkingApart?: boolean
  /** US dollars: what the vendor itself says that the call has cost. */
  billed?: Decimal
  /** Claude did not want to answer: the subject for which it said no, or null when it names none. */
  refusedFor?: string | null
  /** Gemini did not take the question at all. */
  isBlocked?: true
}

export interface VendorCall {
  model: Model<Api>
  stream(context: TranscriptContext, options: SimpleStreamOptions): AssistantMessageEventStream
  options: SimpleStreamOptions
  /** Puts a piece into the form that Pi's adapter reads, where its vendor has another one. It comes before everything else that looks at the piece. */
  reads?(piece: unknown): void
  factsOf(piece: unknown): PieceFacts
  /** It does not say how likely the words of its models were. */
  hasNoChances?: true
  /**
   * What thinking may take beside the answer, where the vendor counts both against one maximum. The adapters for Anthropic's models add it by
   * themselves. Without it, a model that thinks for long has no room left to answer.
   */
  roomToThink: number
  /** Texts that must not be seen in anything that comes back. The call can get more of them on its way. */
  secrets: readonly string[]
  /** What an administrator has to repair, when the vendor's answer says so. */
  repair?: RepairOf
}

export class KeyProblem extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'KeyProblem'
  }
}

export interface CallTools {
  secrets: SecretSource
  /** Reports each answer of the vendor to the client before Pi reads it. */
  fetch: Fetch
  google: GoogleAccess
  azure: AzureTokens
  signal: AbortSignal
}

export const apiOf = (connection: WritingConnection, model: string): Api => {
  switch (connection.kind) {
    case 'openai-compatible':
      return connection.api === 'responses' ? 'openai-responses' : 'openai-completions'
    case 'google-gemini':
      return 'google-generative-ai'
    case 'anthropic':
      return 'anthropic-messages'
    case 'azure-openai':
      return connection.api === 'chat' ? 'openai-completions' : connection.api === 'messages' ? 'anthropic-messages' : 'azure-openai-responses'
    case 'amazon-bedrock':
      return 'bedrock-converse-stream'
    case 'google-vertex':
      return ({ gemini: 'google-vertex', messages: 'anthropic-messages', raw_chat: 'openai-completions', chat: 'openai-completions' } as const)[vertexModel(model).form]
  }
}

/** As the adapters count it for the vendors that have a budget for thinking. `MOST_THINKING_TOKENS` is the highest of them. */
const THINKING_TOKENS: Record<ModelChoice['thinking'], number> = { off: 0, low: 2_048, medium: 8_192, high: MOST_THINKING_TOKENS }

export async function vendorCall(
  name: string,
  connection: WritingConnection,
  chosen: ModelChoice,
  listed: ListedModel | null,
  tools: CallTools,
  { temperature, topP }: ModelValues = {},
): Promise<VendorCall> {
  // These libraries print a piece of an answer that is no JSON, and at other levels each request: the words of a case would stand in a log
  process.env.OPENAI_LOG = 'off'
  process.env.ANTHROPIC_LOG = 'off'
  const maker = makerFor(connection)
  const way = wayOf(maker)
  const reasons = listed?.reasoning ?? (chosen.thinking !== 'off' || way?.thinksByItself === true)
  const isForced = chosen.thinking === 'off' && alwaysThinks(connection, listed)
  /** What thinking may take of the room for the answer. */
  const room = way?.thinksBeside ? 0 : THINKING_TOKENS[isForced ? 'low' : chosen.thinking]
  const model: Model<Api> = {
    id: chosen.model,
    // Some adapters look at the name when the id is an ARN or a name of the customer's own
    name: chosen.knownAs ?? chosen.model,
    api: apiOf(connection, chosen.model),
    // Never the bare name of a vendor: Pi would then look for that vendor's variables in the environment
    provider: `runtime:${name}`,
    baseUrl: baseOf(connection, chosen.model),
    reasoning: reasons,
    input: seesPictures(chosen, listed) ? ['text', 'image'] : ['text'],
    // The costs are counted here and not by Pi, which does it with floating point numbers
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: chosen.contextTokens ?? listed?.contextTokens ?? DEFAULT_CONTEXT_TOKENS,
    maxTokens: chosen.maxOutputTokens ?? listed?.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
    ...(listed?.thinkingLevelMap && { thinkingLevelMap: listed.thinkingLevelMap }),
    ...((listed?.compat ?? chatOf(connection, chosen)) && { compat: { ...chatOf(connection, chosen), ...listed?.compat } as never }),
  }
  const options: SimpleStreamOptions = {
    signal: tools.signal,
    fetch: forPi(tools.fetch),
    maxRetries: 0,
    cacheRetention: 'short',
    identity: { userAgent: { custom: 'nexgile-agent-runtime' } },
    ...(chosen.thinking !== 'off' && { reasoning: chosen.thinking }),
    ...(isForced && { reasoning: leastThinking(listed!) }),
    ...(temperature !== undefined && { temperature }),
  }
  // Pi knows `top_p` for OpenAI's APIs alone. For the others it is written into what is sent
  const topPOfOpenAi = topP === undefined ? {} : { samplingParams: { top_p: topP } }

  switch (connection.kind) {
    case 'openai-compatible': {
      const key = connection.key === 'none' ? null : await tools.secrets.read(connection.key)
      const api = connection.api === 'responses' ? openAIResponsesApi() : openAICompletionsApi()
      return {
        model,
        stream: (context, more) => api.streamSimple(model, context, more),
        options: {
          ...options,
          ...topPOfOpenAi,
          apiKey: key ?? 'none',
          ...(key === null && { fetch: withHeaders(tools.fetch, headers => headers.delete('authorization')) }),
          ...(way?.sends && connection.api === 'chat' && { onPayload: payload => way.sends!(payload as ChatPayload, { model: chosen.knownAs ?? chosen.model, reasons }) }),
        },
        ...(way?.reads && { reads: way.reads }),
        ...(way?.hasNoChances && { hasNoChances: true as const }),
        ...(maker !== null && { repair: makerRepair(name, maker, chosen.model) }),
        factsOf: withBill(connection.api === 'responses' ? responsesFacts : chatFacts, way),
        roomToThink: room,
        secrets: key === null ? [] : [key],
      }
    }
    case 'google-gemini': {
      const key = await tools.secrets.read(connection.key)
      return {
        model,
        // the library sends the key in the header `x-goog-api-key`, and never in the address
        stream: (context, more) => googleGenerativeAIApi().streamSimple(model, context, more),
        options: { ...options, apiKey: key, ...(topP !== undefined && { onPayload: payload => ({ ...(payload as object), config: { ...(payload as { config?: object }).config, topP } }) }) },
        factsOf: geminiFacts,
        repair: makerRepair(name, 'google-gemini', chosen.model),
        roomToThink: room,
        secrets: [key],
      }
    }
    case 'anthropic': {
      const key = await tools.secrets.read(connection.key)
      if (key.includes('sk-ant-oat')) {
        throw new KeyProblem('This is the sign-in of a person and not a key of the API. Make a key in the Claude Console.')
      }
      return {
        model,
        stream: (context, more) => anthropicMessagesApi().streamSimple(model, context, more),
        options: { ...options, apiKey: key, ...(topP !== undefined && { onPayload: payload => ({ ...(payload as object), top_p: topP }) }) },
        factsOf: anthropicFacts,
        roomToThink: 0,
        secrets: [key],
      }
    }
    case 'azure-openai':
      return azureCall(name, connection, chosen, { model, options, topP }, tools)
    case 'amazon-bedrock': {
      // The client repeats by itself and says so (`ModelAnswer.tries`). The AWS SDK would do it again below it, unseen
      process.env.AWS_MAX_ATTEMPTS ??= '1'
      const { access } = connection
      const env: Record<string, string> = { AWS_REGION: connection.region, AWS_BEDROCK_FORCE_HTTP1: '1' }
      const secrets: string[] = []
      let bearer: string | undefined
      if (access !== 'machine' && 'key' in access) {
        bearer = await tools.secrets.read(access.key)
        secrets.push(bearer)
      } else if (access !== 'machine') {
        env.AWS_ACCESS_KEY_ID = await tools.secrets.read(access.accessKeyId)
        env.AWS_SECRET_ACCESS_KEY = await tools.secrets.read(access.secretAccessKey)
        secrets.push(env.AWS_ACCESS_KEY_ID, env.AWS_SECRET_ACCESS_KEY)
        if (access.sessionToken) {
          env.AWS_SESSION_TOKEN = await tools.secrets.read(access.sessionToken)
          secrets.push(env.AWS_SESSION_TOKEN)
        }
      }
      // The AWS SDK sends by itself: the proxy and the certificates come from the process (`openNetwork`)
      const { fetch: _notTaken, ...withoutFetch } = options
      return {
        model,
        stream: (context, more) => bedrockConverseStreamApi().streamSimple(model, context, more),
        options: {
          ...withoutFetch,
          env,
          ...(bearer !== undefined && { apiKey: bearer }),
          onPayload: payload => {
            const { messages = [], inferenceConfig } = payload as { messages?: BedrockMessage[]; inferenceConfig?: object }
            return { ...(payload as object), messages: takingTurns(messages), ...(topP !== undefined && { inferenceConfig: { ...inferenceConfig, topP } }) }
          },
        },
        factsOf: bedrockFacts,
        roomToThink: 0,
        secrets,
      }
    }
    case 'google-vertex': {
      const account = connection.access === 'machine' ? null : await tools.secrets.read(connection.access.serviceAccount)
      const token = await tools.google.token(account, tools.signal)
      const common = { model, roomToThink: THINKING_TOKENS[chosen.thinking], secrets: [token, ...(account === null ? [] : secretsInAccount(account))], repair: vertexRepair(name, connection, chosen.model, account === null ? null : emailIn(account)) }
      const path = vertexPath(connection.project, connection.location, chosen.model)
      const { form, maker, name: bare } = vertexModel(chosen.model)
      const withToken = (headers: Headers) => {
        for (const other of ['x-goog-api-key', 'x-api-key']) headers.delete(other)
        headers.set('authorization', `Bearer ${token}`)
      }
      // The models of other makers have the form of their maker, and an address that Google has given them
      const raw = `${addressOf(connection)}/v1/${path}:streamRawPredict`
      switch (form) {
        case 'gemini':
          return {
            ...common,
            stream: (context, more) => googleVertexApi().streamSimple(model, context, more),
            options: {
              ...options,
              // Pi's adapter takes a key or looks for a role by itself, outside of our network settings. So it gets a key
              // that is nowhere sent, and the token goes into the header
              apiKey: IN_THE_HEADER,
              fetch: withHeaders(tools.fetch, withToken),
              onPayload: payload => ({ ...(payload as object), model: path, ...(topP !== undefined && { config: { ...(payload as { config?: object }).config, topP } }) }),
            },
            factsOf: geminiFacts,
          }
        case 'messages':
          return {
            ...common,
            ...claudeElsewhere(model, { ...options, apiKey: IN_THE_HEADER, fetch: withHeaders((_, init) => tools.fetch(raw, init), withToken) }, topP, ({ model: _model, ...payload }) => ({ anthropic_version: 'vertex-2023-10-16', ...payload })),
          }
        default:
          return {
            ...common,
            stream: (context, more) => openAICompletionsApi().streamSimple(model, context, more),
            options: {
              ...options,
              ...topPOfOpenAi,
              apiKey: IN_THE_HEADER,
              fetch: withHeaders((address, init) => tools.fetch(form === 'raw_chat' ? raw : address, init), withToken),
              onPayload: payload => (form === 'chat' ? { ...(payload as object), model: `${maker}/${bare}` } : { ...withShortIds(payload as ChatPayload), model: bare.replace(/@.*$/, '') }),
            },
            factsOf: chatFacts,
          }
      }
    }
  }
}

/** The adapters want a key; the token goes into the header instead, and this is sent nowhere. */
const IN_THE_HEADER = 'in-the-header'

interface CallBase {
  model: Model<Api>
  options: SimpleStreamOptions
  topP: number | undefined
}

async function azureCall(name: string, connection: AzureConnection, chosen: ModelChoice, { model, options, topP }: CallBase, tools: CallTools): Promise<VendorCall> {
  const { access, key, api = 'responses' } = connection
  const login = access === undefined ? null : tools.azure(name, { ...connection, access })
  const secret = login ? await login.token() : await tools.secrets.read(key!)
  const secrets = [secret]
  const send = login
    ? withAzureToken(tools.fetch, login, secret, token => secrets.push(token))
    : // the libraries for the other two ways put a key where Azure does not look for it
      api === 'responses' ? tools.fetch : withHeaders(tools.fetch, headers => {
        for (const other of ['authorization', 'x-api-key']) headers.delete(other)
        headers.set('api-key', secret)
      })
  const common = { model, secrets, repair: azureRepair(name, connection, chosen.model, login && secret) }
  const more: SimpleStreamOptions = { ...options, fetch: forPi(send), apiKey: login ? IN_THE_HEADER : secret }
  if (api === 'messages') return { ...common, ...claudeElsewhere(model, more, topP, payload => payload), roomToThink: 0 }
  const samplingParams = topP === undefined ? {} : { samplingParams: { top_p: topP } }
  if (api === 'chat') {
    return { ...common, stream: (context, last) => openAICompletionsApi().streamSimple(model, context, last), options: { ...more, ...samplingParams }, factsOf: chatFacts, roomToThink: THINKING_TOKENS[chosen.thinking] }
  }
  return {
    ...common,
    stream: (context, last) => azureOpenAIResponsesApi().streamSimple(model, context, last),
    // The address is set here, so that variables of the same name in the environment of the program change nothing
    options: { ...more, ...samplingParams, env: { AZURE_OPENAI_BASE_URL: connection.address, AZURE_OPENAI_API_VERSION: connection.apiVersion } },
    factsOf: responsesFacts,
    roomToThink: THINKING_TOKENS[chosen.thinking],
  }
}

/** Claude at another cloud than Anthropic's own: without the parts that are being tried out there, which another cloud refuses or gets later. */
function claudeElsewhere(model: Model<Api>, options: SimpleStreamOptions, topP: number | undefined, change: (payload: Record<string, unknown>) => object): Pick<VendorCall, 'stream' | 'options' | 'factsOf' | 'roomToThink'> {
  return {
    stream: (context, more) => anthropicMessagesApi().streamSimple(model, context, more),
    options: { ...options, headers: { 'anthropic-beta': null }, onPayload: payload => ({ ...change(payload as Record<string, unknown>), ...(topP !== undefined && { top_p: topP }) }) },
    factsOf: anthropicFacts,
    roomToThink: 0,
  }
}

/** What the servers of other makers do not know of OpenAI's own chat, for a model that the list does not have. */
function chatOf(connection: WritingConnection, { model, knownAs }: ModelChoice): object | undefined {
  const others = { supportsStore: false, supportsDeveloperRole: false, supportsStrictMode: false, maxTokensField: 'max_tokens' }
  if (connection.kind === 'azure-openai' && connection.api === 'chat') return { ...others, maxTokensField: /^(gpt|chat|codex|o\d)/i.test(knownAs ?? model) ? 'max_completion_tokens' : 'max_tokens' }
  if (connection.kind === 'openai-compatible' && connection.api === 'chat') return wayOf(makerFor(connection))?.compat(knownAs ?? model)
  if (connection.kind !== 'google-vertex') return undefined
  const { form } = vertexModel(model)
  // it counts by itself, and refuses the field that asks for it
  return form === 'chat' ? others : form === 'raw_chat' ? { ...others, supportsUsageInStreaming: false } : undefined
}

interface BedrockMessage {
  role: string
  content: unknown[]
}

/** Bedrock wants the two sides to take turns. Pi's adapter sends the results of tools and what the person writes after them as two messages. */
function takingTurns(messages: readonly BedrockMessage[]): BedrockMessage[] {
  const turns: BedrockMessage[] = []
  for (const message of messages) {
    const last = turns.at(-1)
    if (last?.role === message.role) turns[turns.length - 1] = { ...last, content: [...last.content, ...message.content] }
    else turns.push(message)
  }
  return turns
}

export function addressOf(connection: WritingConnection): string {
  switch (connection.kind) {
    case 'amazon-bedrock':
      return connection.address ?? `https://bedrock-runtime.${connection.region}.amazonaws.com${connection.region.startsWith('cn-') ? '.cn' : ''}`
    case 'google-vertex':
      return connection.address ?? vertexAddress(connection.location)
    case 'azure-openai':
      return azureAddress(connection)
    default:
      return connection.address.replace(/\/+$/, '')
  }
}

/** Most models of other makers on Vertex stand behind one address in the form of OpenAI. */
const baseOf = (connection: WritingConnection, model: string): string =>
  connection.kind === 'google-vertex' && vertexModel(model).form === 'chat' ? `${addressOf(connection)}/v1/projects/${connection.project}/locations/${connection.location}/endpoints/openapi` : addressOf(connection)

function vertexAddress(location: string): string {
  if (location === 'global') return 'https://aiplatform.googleapis.com'
  if (location === 'eu' || location === 'us') return `https://aiplatform.${location}.rep.googleapis.com`
  return `https://${location}-aiplatform.googleapis.com`
}

/** The place of a model in a project. `meta/llama` is a model of another publisher, `endpoints/1` one of the customer's own. */
export function vertexPath(project: string, location: string, model: string): string {
  if (model.startsWith('projects/')) return model
  const base = `projects/${project}/locations/${location}`
  if (model.startsWith('publishers/') || model.startsWith('endpoints/')) return `${base}/${model}`
  const slash = model.indexOf('/')
  if (slash > 0) return `${base}/publishers/${model.slice(0, slash)}/models/${model.slice(slash + 1)}`
  return `${base}/publishers/google/models/${model}`
}

/** Pi's type asks for Bun's own `fetch` with everything on it, and Pi only calls it. */
const forPi = (send: Fetch): typeof fetch => send as typeof fetch

function withHeaders(send: Fetch, change: (headers: Headers) => void): typeof fetch {
  return forPi((input, init) => {
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    change(headers)
    return send(input, { ...init, headers })
  })
}

function emailIn(account: string): string | null {
  try {
    const { client_email: email } = JSON.parse(account) as Record<string, unknown>
    return typeof email === 'string' ? startOf(email, 200) : null
  } catch {
    return null
  }
}

function secretsInAccount(account: string): string[] {
  try {
    const { private_key: key, private_key_id: keyId } = JSON.parse(account) as Record<string, unknown>
    // Each line of the private key on its own as well: a text that repeats it can write the line feeds in many ways
    const lines = typeof key === 'string' ? key.split('\n').filter(line => line.length >= 16 && !line.startsWith('-----')) : []
    return [account, key, keyId, ...lines].filter((value): value is string => typeof value === 'string')
  } catch {
    return [account]
  }
}

// What the pieces of a stream say. They come from outside, so nothing about their shape is taken for granted.

type Loose = { [key: string]: Loose | undefined } | undefined
const loose = (piece: unknown): Loose => (typeof piece === 'object' && piece !== null ? (piece as Loose) : undefined)
const textOr = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? startOf(value, 200) : null)

/** What is no number of tokens is as if nobody had said it. */
const told = <Name extends 'thinking' | 'cached'>(name: Name, ...values: unknown[]): { [N in Name]?: number } => {
  const said = values.find(value => Number.isSafeInteger(value) && (value as number) >= 0)
  return (said === undefined ? {} : { [name]: said }) as { [N in Name]?: number }
}

function chatFacts(piece: unknown): PieceFacts {
  const chunk = loose(piece)
  const choice = Array.isArray(chunk?.choices) ? loose(chunk.choices[0]) : undefined
  const usage = loose(chunk?.usage) ?? loose(choice?.usage)
  const version = textOr(chunk?.model)
  if (!usage) return { usage: 'none', version }
  const { thinking } = told('thinking', loose(usage.completion_tokens_details)?.reasoning_tokens, usage.reasoning_tokens)
  return {
    usage: 'all',
    version,
    ...(thinking !== undefined && { thinking }),
    // the places in which the servers of this form say it
    ...told('cached', loose(usage.prompt_tokens_details)?.cached_tokens, usage.prompt_cache_hit_tokens, usage.cached_tokens),
    ...apart(thinking, usage.prompt_tokens, usage.completion_tokens, usage.total_tokens),
  }
}

/** Only the sum of the vendor says it: with the thinking in the answer, it is the input and the answer alone. */
const apart = (thinking: number | undefined, read: unknown, wrote: unknown, all: unknown): { isThinkingApart?: true } =>
  thinking !== undefined && thinking > 0 && Number(all) === Number(read) + Number(wrote) + thinking ? { isThinkingApart: true } : {}

function withBill(factsOf: (piece: unknown) => PieceFacts, way: WayOfMaker | null): (piece: unknown) => PieceFacts {
  if (!way?.billedBy) return factsOf
  return (piece) => {
    const billed = way.billedBy!(loose(piece)?.usage ?? loose(loose(piece)?.response)?.usage)
    return { ...factsOf(piece), ...(billed !== null && { billed }) }
  }
}

function responsesFacts(piece: unknown): PieceFacts {
  const response = loose(loose(piece)?.response)
  const usage = loose(response?.usage)
  const { thinking } = told('thinking', loose(usage?.output_tokens_details)?.reasoning_tokens)
  return {
    usage: usage ? 'all' : 'none',
    version: textOr(response?.model),
    ...(thinking !== undefined && { thinking }),
    ...told('cached', loose(usage?.input_tokens_details)?.cached_tokens),
    // so counts xAI: https://docs.grok.com/developers/rest-api-reference/inference/responses
    ...apart(thinking, usage?.input_tokens, usage?.output_tokens, usage?.total_tokens),
  }
}

/** Anthropic counts the thinking since 2026, in the last piece alone: https://claude.com/changelog/thinking-tokens-in-usage */
function anthropicFacts(piece: unknown): PieceFacts {
  const event = loose(piece)
  const message = loose(event?.message)
  const usage = loose(message?.usage) ?? loose(event?.usage)
  const counted = { ...told('thinking', loose(usage?.output_tokens_details)?.thinking_tokens), ...told('cached', usage?.cache_read_input_tokens) }
  if (message) return { usage: usage ? 'input' : 'none', version: textOr(message.model), ...counted }
  const delta = loose(event?.delta)
  // a program in front of the models can leave this field out
  const refusal = delta && textOr(delta.stop_reason) === 'refusal' && 'stop_details' in delta ? { refusedFor: textOr(loose(delta.stop_details)?.category) } : {}
  return { usage: typeof usage?.output_tokens === 'number' ? 'all' : 'none', version: null, ...counted, ...refusal }
}

/** Bedrock has no number for the thinking: https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_TokenUsage.html */
function bedrockFacts(piece: unknown): PieceFacts {
  const usage = loose(loose(loose(piece)?.metadata)?.usage)
  return { usage: usage ? 'all' : 'none', version: null, ...told('cached', usage?.cacheReadInputTokens) }
}

function geminiFacts(piece: unknown): PieceFacts {
  const chunk = loose(piece)
  const candidate = Array.isArray(chunk?.candidates) ? loose(chunk.candidates[0]) : undefined
  const usage = loose(chunk?.usageMetadata)
  return {
    // Every piece has the numbers so far. Only those beside the reason for the end are the last ones
    usage: !usage ? 'none' : candidate?.finishReason ? 'all' : 'input',
    version: textOr(chunk?.modelVersion),
    ...told('thinking', usage?.thoughtsTokenCount),
    ...told('cached', usage?.cachedContentTokenCount),
    ...(!candidate && textOr(loose(chunk?.promptFeedback)?.blockReason) !== null && { isBlocked: true as const }),
  }
}
