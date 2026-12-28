/**
 * The five kinds of connections, each through Pi's adapter for that vendor. This file says what is different between
 * them: the address, how the key is sent, and where in the stream the numbers and the version of the model stand.
 */
import type { Api, AssistantMessageEventStream, Model, SimpleStreamOptions, TranscriptContext } from '@earendil-works/pi-ai'
import { anthropicMessagesApi } from '@earendil-works/pi-ai/api/anthropic-messages.lazy'
import { azureOpenAIResponsesApi } from '@earendil-works/pi-ai/api/azure-openai-responses.lazy'
import { bedrockConverseStreamApi } from '@earendil-works/pi-ai/api/bedrock-converse-stream.lazy'
import { googleVertexApi } from '@earendil-works/pi-ai/api/google-vertex.lazy'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'
import { openAIResponsesApi } from '@earendil-works/pi-ai/api/openai-responses.lazy'
import type { Fetch } from '../http/index.ts'
import { seesPictures } from './chosen.ts'
import type { GoogleAccess } from './google-access.ts'
import type { ListedModel } from './price-list.ts'
import type { SecretSource } from '../secrets/local.ts'
import { MOST_THINKING_TOKENS } from './highest-use.ts'
import type { ModelChoice, WritingConnection } from './settings.ts'
import type { ModelValues } from './values.ts'

/** When nobody says how much a model can read and write. */
const DEFAULT_CONTEXT_TOKENS = 128_000
const DEFAULT_MAX_OUTPUT_TOKENS = 16_384

/** What one piece of a vendor's stream says beside the text. */
export interface PieceFacts {
  /** `all`: the numbers of the whole call. `input`: only those of the input, the answer is still being written. */
  usage: 'none' | 'input' | 'all'
  version: string | null
}

export interface VendorCall {
  model: Model<Api>
  stream(context: TranscriptContext, options: SimpleStreamOptions): AssistantMessageEventStream
  options: SimpleStreamOptions
  factsOf(piece: unknown): PieceFacts
  /**
   * What thinking may take beside the answer, where the vendor counts both against one maximum. The adapters for Anthropic's models add it by
   * themselves. Without it, a model that thinks for long has no room left to answer.
   */
  roomToThink: number
  /** Texts that must not be seen in anything that comes back. */
  secrets: string[]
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
  signal: AbortSignal
}

export const apiOf = (connection: WritingConnection): Api => {
  switch (connection.kind) {
    case 'openai-compatible':
      return connection.api === 'responses' ? 'openai-responses' : 'openai-completions'
    case 'anthropic':
      return 'anthropic-messages'
    case 'azure-openai':
      return 'azure-openai-responses'
    case 'amazon-bedrock':
      return 'bedrock-converse-stream'
    case 'google-vertex':
      return 'google-vertex'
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
  const model: Model<Api> = {
    id: chosen.model,
    // Some adapters look at the name when the id is an ARN or a name of the customer's own
    name: chosen.knownAs ?? chosen.model,
    api: apiOf(connection),
    // Never the bare name of a vendor: Pi would then look for that vendor's variables in the environment
    provider: `runtime:${name}`,
    baseUrl: addressOf(connection),
    reasoning: listed?.reasoning ?? chosen.thinking !== 'off',
    input: seesPictures(chosen, listed) ? ['text', 'image'] : ['text'],
    // The costs are counted here and not by Pi, which does it with floating point numbers
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: chosen.contextTokens ?? listed?.contextTokens ?? DEFAULT_CONTEXT_TOKENS,
    maxTokens: chosen.maxOutputTokens ?? listed?.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
    ...(listed?.thinkingLevelMap && { thinkingLevelMap: listed.thinkingLevelMap }),
    ...(listed?.compat && { compat: listed.compat as never }),
  }
  const options: SimpleStreamOptions = {
    signal: tools.signal,
    fetch: forPi(tools.fetch),
    maxRetries: 0,
    cacheRetention: 'short',
    identity: { userAgent: { custom: 'nexgile-agent-runtime' } },
    ...(chosen.thinking !== 'off' && { reasoning: chosen.thinking }),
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
        },
        factsOf: connection.api === 'responses' ? responsesFacts : chatFacts,
        roomToThink: THINKING_TOKENS[chosen.thinking],
        secrets: key === null ? [] : [key],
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
    case 'azure-openai': {
      const key = await tools.secrets.read(connection.key)
      return {
        model,
        stream: (context, more) => azureOpenAIResponsesApi().streamSimple(model, context, more),
        options: {
          ...options,
          ...topPOfOpenAi,
          apiKey: key,
          // Set here, so that variables of the same name in the environment of the program change nothing
          env: { AZURE_OPENAI_BASE_URL: connection.address, AZURE_OPENAI_API_VERSION: connection.apiVersion },
        },
        factsOf: responsesFacts,
        roomToThink: THINKING_TOKENS[chosen.thinking],
        secrets: [key],
      }
    }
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
      const path = vertexPath(connection.project, connection.location, chosen.model)
      return {
        model,
        stream: (context, more) => googleVertexApi().streamSimple(model, context, more),
        options: {
          ...options,
          // Pi's adapter takes a key or looks for a role by itself, outside of our network settings. So it gets a key
          // that is nowhere sent, and the token goes into the header
          apiKey: 'in-the-header',
          fetch: withHeaders(tools.fetch, headers => {
            headers.delete('x-goog-api-key')
            headers.set('authorization', `Bearer ${token}`)
          }),
          onPayload: payload => ({ ...(payload as object), model: path, ...(topP !== undefined && { config: { ...(payload as { config?: object }).config, topP } }) }),
        },
        factsOf: vertexFacts,
        roomToThink: THINKING_TOKENS[chosen.thinking],
        secrets: [token, ...(account === null ? [] : secretsInAccount(account))],
      }
    }
  }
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
    default:
      return connection.address.replace(/\/+$/, '')
  }
}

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
const textOr = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value.slice(0, 200) : null)

function chatFacts(piece: unknown): PieceFacts {
  const chunk = loose(piece)
  const choice = Array.isArray(chunk?.choices) ? loose(chunk.choices[0]) : undefined
  return { usage: loose(chunk?.usage) || loose(choice?.usage) ? 'all' : 'none', version: textOr(chunk?.model) }
}

function responsesFacts(piece: unknown): PieceFacts {
  const response = loose(loose(piece)?.response)
  return { usage: loose(response?.usage) ? 'all' : 'none', version: textOr(response?.model) }
}

function anthropicFacts(piece: unknown): PieceFacts {
  const event = loose(piece)
  const message = loose(event?.message)
  if (message) return { usage: loose(message.usage) ? 'input' : 'none', version: textOr(message.model) }
  return { usage: typeof loose(event?.usage)?.output_tokens === 'number' ? 'all' : 'none', version: null }
}

function bedrockFacts(piece: unknown): PieceFacts {
  return { usage: loose(loose(loose(piece)?.metadata)?.usage) ? 'all' : 'none', version: null }
}

function vertexFacts(piece: unknown): PieceFacts {
  const chunk = loose(piece)
  const candidate = Array.isArray(chunk?.candidates) ? loose(chunk.candidates[0]) : undefined
  const usage = loose(chunk?.usageMetadata)
  // Every piece has the numbers so far. Only those beside the reason for the end are the last ones
  return { usage: !usage ? 'none' : candidate?.finishReason ? 'all' : 'input', version: textOr(chunk?.modelVersion) }
}
