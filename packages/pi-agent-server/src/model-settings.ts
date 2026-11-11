/**
 * Profile model settings in the Pi subprocess (PRV-04): custom temperature and
 * verbosity on the provider request, prompt caching breakpoints for an
 * OpenAI-compatible endpoint ("Prompt cache" in the custom model info), custom
 * model info on the resolved model, and the rate limit between requests of a chat.
 *
 * Prices are not applied here: the host computes a session's cost from the
 * profile's prices for both backends (server-core `sessions/turn-usage.ts`).
 */
import type { ProfileCustomModelInfo, ProfileModelSettings } from '../../shared/src/config/profile-settings.ts'
export { createRequestRateLimiter } from '../../shared/src/agent/core/request-rate-limit.ts'

type JsonObject = Record<string, unknown>

function isObject(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** APIs whose request body takes a top-level `temperature`. */
const TOP_LEVEL_TEMPERATURE_APIS = new Set([
  'openai-completions',
  'openai-responses',
  'azure-openai-responses',
  'openai-codex-responses',
  'anthropic-messages',
  'mistral-conversations',
])

/**
 * The request with the profile's custom temperature and verbosity, or undefined
 * when nothing changes. A value the request already has is kept, and Anthropic
 * requests with extended thinking keep their own temperature (the API refuses
 * any other one while thinking is on).
 */
export function applyModelSettingsToPayload(
  payload: unknown,
  settings: Pick<ProfileModelSettings, 'temperature' | 'verbosity'> | undefined,
  api: string | undefined,
): unknown {
  if (!settings || !isObject(payload) || !api) return undefined
  const next: JsonObject = { ...payload }
  let changed = false

  const temperature = settings.temperature
  if (typeof temperature === 'number') {
    if (TOP_LEVEL_TEMPERATURE_APIS.has(api)) {
      const thinkingOn = api === 'anthropic-messages' && isObject(payload.thinking) && payload.thinking.type !== 'disabled'
      if (!('temperature' in payload) && !thinkingOn) {
        next.temperature = temperature
        changed = true
      }
    } else if (api === 'bedrock-converse-stream') {
      const config = isObject(payload.inferenceConfig) ? payload.inferenceConfig : {}
      if (!('temperature' in config)) {
        next.inferenceConfig = { ...config, temperature }
        changed = true
      }
    } else if (api === 'google-generative-ai' || api === 'google-vertex') {
      const config = isObject(payload.config) ? payload.config : {}
      if (!('temperature' in config)) {
        next.config = { ...config, temperature }
        changed = true
      }
    }
  }

  const verbosity = settings.verbosity
  if (verbosity) {
    if (api === 'openai-completions' && !('verbosity' in payload)) {
      next.verbosity = verbosity
      changed = true
    } else if (api === 'openai-responses' || api === 'azure-openai-responses' || api === 'openai-codex-responses') {
      const text = isObject(payload.text) ? payload.text : {}
      if (!('verbosity' in text)) {
        next.text = { ...text, verbosity }
        changed = true
      }
    }
  }

  return changed ? next : undefined
}

interface ModelLike {
  contextWindow: number
  maxTokens: number
  input?: string[]
}

/**
 * A copy of the model with the profile's custom model info (context window, max
 * output tokens, image input). The registry's own model is never changed.
 */
export function applyCustomModelInfo<T extends ModelLike>(model: T, info: ProfileCustomModelInfo | undefined): T {
  if (!info) return model
  const next = { ...model }
  let changed = false
  if (info.contextWindow) {
    next.contextWindow = info.contextWindow
    changed = true
  }
  if (info.maxTokens) {
    next.maxTokens = info.maxTokens
    changed = true
  }
  if (typeof info.supportsImages === 'boolean' && Array.isArray(model.input)) {
    const hasImage = model.input.includes('image')
    if (info.supportsImages !== hasImage) {
      next.input = info.supportsImages ? [...model.input, 'image'] : model.input.filter(kind => kind !== 'image')
      changed = true
    }
  }
  return changed ? next : model
}

const EPHEMERAL_CACHE = { type: 'ephemeral' } as const

function hasCacheControl(part: unknown): boolean {
  return isObject(part) && 'cache_control' in part
}

/** The message with `cache_control` on its last text part (a string content becomes one text part). */
function withCacheBreakpoint(message: JsonObject): JsonObject {
  const content = message.content
  if (typeof content === 'string') {
    return { ...message, content: [{ type: 'text', text: content, cache_control: EPHEMERAL_CACHE }] }
  }
  if (!Array.isArray(content)) return message
  if (content.some(hasCacheControl)) return message
  let last = -1
  content.forEach((part, index) => { if (isObject(part) && part.type === 'text') last = index })
  const parts = [...content]
  if (last === -1) parts.push({ type: 'text', text: '...', cache_control: EPHEMERAL_CACHE })
  else parts[last] = { ...(parts[last] as JsonObject), cache_control: EPHEMERAL_CACHE }
  return { ...message, content: parts }
}

/**
 * The Chat Completions request with prompt caching breakpoints, as the Coding Agent's
 * OpenAI Compatible provider adds them when the custom model info's "Prompt cache" is on:
 * `cache_control: { type: "ephemeral" }` on the system prompt and on the last two user
 * messages (endpoints such as LiteLLM, OpenRouter or a gateway in front of Claude cache the
 * prefix up to each breakpoint). Undefined when nothing changes: other APIs, the switch off,
 * or breakpoints the request already has.
 */
export function applyPromptCacheToPayload(
  payload: unknown,
  info: Pick<ProfileCustomModelInfo, 'supportsPromptCache'> | undefined,
  api: string | undefined,
): unknown {
  if (info?.supportsPromptCache !== true || api !== 'openai-completions') return undefined
  if (!isObject(payload) || !Array.isArray(payload.messages)) return undefined
  const messages = payload.messages.map(m => m)
  let changed = false
  const systemIndex = messages.findIndex(m => isObject(m) && (m.role === 'system' || m.role === 'developer'))
  if (systemIndex !== -1) {
    const next = withCacheBreakpoint(messages[systemIndex] as JsonObject)
    if (next !== messages[systemIndex]) { messages[systemIndex] = next; changed = true }
  }
  const userIndexes = messages.flatMap((m, index) => (isObject(m) && m.role === 'user' ? [index] : [])).slice(-2)
  for (const index of userIndexes) {
    const next = withCacheBreakpoint(messages[index] as JsonObject)
    if (next !== messages[index]) { messages[index] = next; changed = true }
  }
  return changed ? { ...payload, messages } : undefined
}
