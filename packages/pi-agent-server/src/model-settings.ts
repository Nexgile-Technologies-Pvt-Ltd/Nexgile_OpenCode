/**
 * Profile model settings in the Pi subprocess (PRV-04): custom temperature and
 * verbosity on the provider request, custom model info on the resolved model,
 * and the rate limit between requests of a chat.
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
