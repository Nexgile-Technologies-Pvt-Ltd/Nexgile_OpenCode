/**
 * What a call to a model used, read from the provider's own answer as it passes the key proxy (CTL-1, docs/cloud/budgets.md, "In a workspace").
 *
 * The engine reports a turn when it is over, which can take hours; a budget has to know after each call. Every provider says at the end of an answer what it
 * counted. This reads only those places, in the forms that the app's clients use: server-sent events, plain JSON, and Amazon's event stream. The answer itself
 * goes on unchanged, and nothing of it is kept.
 *
 * An answer that broke off has no such place. Then what was sent is estimated, and so is what came back until then.
 */

export interface UsedTokens {
  /** Without what came from, or went into, the provider's cache. */
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** The part of `cacheWrite` that the provider keeps for an hour, and not for five minutes: it asks more for it. */
  cacheWriteLong?: number
  /** The speed at which the provider says it answered, where that has a price of its own: `priority`, `fast`, `flex`. */
  speed?: string
  /** What the provider itself says that the call cost, in dollars. OpenRouter does: who answered, and for how much, shows only then. */
  saidUsd?: number
  /** The model that answered, where the provider can send another one than was asked for (Anthropic). */
  model?: string
  /** What the provider charges by the piece beside the tokens, in dollars: searches of the web that it made for the model. */
  searchUsd?: number
}
/** Anthropic and OpenAI ask 10 dollars for 1,000 searches, Google 14 for 1,000 queries. */
export const SEARCH_USD = 0.01
export const GOOGLE_SEARCH_USD = 0.014

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0)
const has = (value: Json, ...keys: string[]): boolean => keys.some((key) => typeof value[key] === 'number')

/** Tokens in one of the forms that providers use, or null when it is none of them. */
export function tokensOf(usage: unknown): Partial<UsedTokens> | null {
  if (!isObject(usage)) return null
  // Google: what was in the cache is part of the question; thinking is counted beside the answer
  if (has(usage, 'promptTokenCount', 'candidatesTokenCount', 'totalTokenCount')) {
    const cached = count(usage.cachedContentTokenCount)
    return {
      input: Math.max(0, count(usage.promptTokenCount) + count(usage.toolUsePromptTokenCount) - cached),
      output: count(usage.candidatesTokenCount) + count(usage.thoughtsTokenCount),
      cacheRead: cached,
      cacheWrite: 0,
    }
  }
  // Amazon Bedrock's Converse
  if (has(usage, 'inputTokens', 'outputTokens')) {
    const kept = Array.isArray(usage.cacheDetails) ? usage.cacheDetails.reduce((sum: number, one) => sum + (isObject(one) && one.ttl === '1h' ? count(one.inputTokens) : 0), 0) : 0
    return { input: count(usage.inputTokens), output: count(usage.outputTokens), cacheRead: count(usage.cacheReadInputTokens), cacheWrite: count(usage.cacheWriteInputTokens), ...longWrite(kept) }
  }
  // Chat completions, and all that speak like it
  if (has(usage, 'prompt_tokens', 'completion_tokens')) {
    const details = isObject(usage.prompt_tokens_details) ? usage.prompt_tokens_details : {}
    const read = count(details.cached_tokens) || count(usage.prompt_cache_hit_tokens) || count(usage.cached_tokens)
    const write = count(details.cache_write_tokens)
    return { input: Math.max(0, count(usage.prompt_tokens) - read - write), output: count(usage.completion_tokens), cacheRead: read, cacheWrite: write, ...saidCost(usage) }
  }
  if (has(usage, 'input_tokens', 'output_tokens', 'cache_read_input_tokens')) {
    const output = typeof usage.output_tokens === 'number' ? { output: count(usage.output_tokens) } : {}
    // The Responses API: its question holds what was in the cache. Anthropic's does not.
    if (isObject(usage.input_tokens_details) || typeof usage.total_tokens === 'number') {
      const details = isObject(usage.input_tokens_details) ? usage.input_tokens_details : {}
      const read = count(details.cached_tokens)
      const write = count(details.cache_write_tokens)
      return { input: Math.max(0, count(usage.input_tokens) - read - write), output: count(usage.output_tokens), cacheRead: read, cacheWrite: write, ...saidCost(usage) }
    }
    const tools = isObject(usage.server_tool_use) ? { searchUsd: count(usage.server_tool_use.web_search_requests) * SEARCH_USD } : {}
    return {
      // Its last event names only what changed since the first one
      ...(typeof usage.input_tokens === 'number' ? { input: count(usage.input_tokens) } : {}),
      ...(typeof usage.cache_read_input_tokens === 'number' ? { cacheRead: count(usage.cache_read_input_tokens) } : {}),
      ...(typeof usage.cache_creation_input_tokens === 'number' ? { cacheWrite: count(usage.cache_creation_input_tokens) } : {}),
      ...(isObject(usage.cache_creation) ? longWrite(count(usage.cache_creation.ephemeral_1h_input_tokens)) : {}),
      ...(usage.speed === 'fast' ? { speed: 'fast' } : {}),
      ...output,
      ...tools,
      ...saidCost(usage),
    }
  }
  return null
}

const longWrite = (tokens: number): Partial<UsedTokens> => (tokens > 0 ? { cacheWriteLong: tokens } : {})

/**
 * What OpenRouter says that it charged (https://openrouter.ai/docs/use-cases/usage-accounting). With a key of the customer's own behind it, what that
 * provider charges comes on top. Without the word `is_byok` it is somebody else's field, and nobody knows what it holds.
 */
function saidCost(usage: Json): Partial<UsedTokens> {
  const usd = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null)
  const cost = usd(usage.cost)
  if (cost === null || typeof usage.is_byok !== 'boolean') return {}
  if (!usage.is_byok) return { saidUsd: cost }
  const details = isObject(usage.cost_details) ? usage.cost_details : {}
  const [all, asked, written] = [usd(details.upstream_inference_cost), usd(details.upstream_inference_prompt_cost), usd(details.upstream_inference_completions_cost)]
  const behind = all ?? (asked !== null && written !== null ? asked + written : null)
  return behind === null ? {} : { saidUsd: cost + behind }
}

/** OpenAI says it beside the usage, Amazon in an object of its own. What is usual has no name here. */
function speedIn(value: Json): Partial<UsedTokens> {
  const answer = isObject(value.response) ? value.response : isObject(value.metadata) ? value.metadata : value
  const said = answer.service_tier ?? (isObject(answer.serviceTier) ? answer.serviceTier.type : undefined)
  return said === 'priority' || said === 'fast' || said === 'flex' ? { speed: said } : {}
}

/** The searches of an answer whose usage does not count them: OpenAI's are among what it wrote, Google's beside it. */
function searchedIn(value: Json): Partial<UsedTokens> {
  const answer = isObject(value.response) ? value.response : value
  const calls = Array.isArray(answer.output) ? answer.output.filter((item) => isObject(item) && item.type === 'web_search_call' && (!isObject(item.action) || item.action.type === 'search')).length : 0
  if (calls > 0) return { searchUsd: calls * SEARCH_USD }
  const [candidate] = Array.isArray(answer.candidates) ? answer.candidates : []
  const queries = isObject(candidate) && isObject(candidate.groundingMetadata) ? candidate.groundingMetadata.webSearchQueries : undefined
  return Array.isArray(queries) && queries.length > 0 ? { searchUsd: queries.length * GOOGLE_SEARCH_USD } : {}
}

/** Where an answer, or one event of it, says what was used. */
function usageIn(value: unknown): Partial<UsedTokens> | null {
  if (Array.isArray(value)) {
    // Google's stream without server-sent events: one long list
    let last: Partial<UsedTokens> | null = null
    for (const one of value) last = usageIn(one) ?? last
    return last
  }
  if (!isObject(value)) return null
  for (const place of [value.usage, value.usageMetadata, isObject(value.message) ? value.message.usage : undefined, isObject(value.response) ? (value.response.usage ?? value.response.usageMetadata) : undefined, isObject(value.metadata) ? value.metadata.usage : undefined]) {
    const tokens = tokensOf(place)
    if (tokens) return { ...tokens, ...searchedIn(value), ...speedIn(value), ...(value.type === 'message_start' && isObject(value.message) && typeof value.message.model === 'string' ? { model: value.message.model } : {}) }
  }
  return null
}

/** A line worth reading: everything else of an answer is passed by without a look inside. */
const NAMES = /"usage(?:Metadata)?"/
/** A plain answer larger than this is not read (a picture as text, for example): what was sent is then estimated. */
export const MAX_READ_BYTES = 16 * 1024 * 1024
/** What one event of a stream holds at least, of an answer that broke off, and how long an event is without the words in it. */
const TOKENS_PER_EVENT = 4
const EVENT_BYTES = 100
const roughlyIn = (bytes: number): number => Math.max(TOKENS_PER_EVENT, Math.round((bytes - EVENT_BYTES) / 4))

export interface Reader {
  push(chunk: Uint8Array): void
  /** The answer is over. Null: it never said what it used. */
  end(): UsedTokens | null
  /** What came back so far, roughly. */
  roughOutput(): number
}

const NOTHING: UsedTokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

/** Keeps what an answer said last. Anthropic says at the start what was sent, and only at the end what came back: one that broke off between the two has both. */
function keeper(): { take: (value: unknown) => void; used: (roughOutput: number) => UsedTokens | null } {
  let used: UsedTokens | null = null
  let isBegun = false
  return {
    take(value) {
      const found = usageIn(value)
      if (!found) return
      used = { ...(used ?? NOTHING), ...found }
      isBegun = isObject(value) && value.type === 'message_start'
    },
    used: (roughOutput) => (used && isBegun ? { ...used, output: Math.max(used.output, roughOutput) } : used),
  }
}

/** Reads one answer. `contentType` says how it is written. */
export function readUsage(contentType: string | null): Reader {
  const type = (contentType ?? '').toLowerCase()
  const { take, used } = keeper()
  let rough = 0
  let bytes = 0
  const takeText = (text: string) => {
    if (!NAMES.test(text)) return
    try {
      take(JSON.parse(text))
    } catch {
      // half a line, or no JSON
    }
  }

  if (type.includes('application/vnd.amazon.eventstream')) return amazonReader(take, used)

  const isLines = type.includes('text/event-stream') || type.includes('ndjson') || type.includes('jsonl')
  const decoder = new TextDecoder()
  let rest = ''
  let whole: string[] | null = isLines ? null : []
  const line = (text: string) => {
    const data = text.startsWith('data:') ? text.slice(5).trim() : text.startsWith('{') ? text : ''
    if (!data || data === '[DONE]') return
    rough += roughlyIn(data.length)
    takeText(data)
  }
  return {
    push(chunk) {
      bytes += chunk.byteLength
      if (!isLines) {
        if (whole && bytes > MAX_READ_BYTES) whole = null
        whole?.push(decoder.decode(chunk, { stream: true }))
        return
      }
      const lines = (rest + decoder.decode(chunk, { stream: true })).split(/\r?\n/)
      rest = lines.pop()!
      // A line without an end is no event any more
      if (rest.length > MAX_READ_BYTES) rest = ''
      for (const one of lines) line(one)
    },
    end() {
      if (isLines) {
        if (rest) line(rest.trim())
        rest = ''
      } else if (whole) {
        const text = whole.join('') + decoder.decode()
        whole = null
        // A provider that forgets to say that it streams
        if (/^\s*(?:data|event):/.test(text)) for (const one of text.split(/\r?\n/)) line(one)
        else takeText(text)
      }
      return used(rough)
    },
    roughOutput: () => (isLines ? rough : Math.round(bytes / 4)),
  }
}

/** Amazon's event stream: a length, the length of the headers, a checksum, the headers, the payload, a checksum. */
function amazonReader(take: (value: unknown) => void, used: (roughOutput: number) => UsedTokens | null): Reader {
  let rest: Uint8Array = new Uint8Array(0)
  let rough = 0
  let isBroken = false
  const payload = (bytes: Uint8Array) => {
    rough += roughlyIn(bytes.byteLength)
    try {
      const value = JSON.parse(new TextDecoder().decode(bytes)) as unknown
      // InvokeModelWithResponseStream wraps the model's own event
      if (isObject(value) && typeof value.bytes === 'string') take(JSON.parse(Buffer.from(value.bytes, 'base64').toString('utf8')))
      else take(value)
    } catch {
      // an event without JSON
    }
  }
  return {
    push(chunk) {
      if (isBroken) return
      const all = new Uint8Array(rest.byteLength + chunk.byteLength)
      all.set(rest)
      all.set(chunk, rest.byteLength)
      let at = 0
      const view = new DataView(all.buffer)
      while (all.byteLength - at >= 12) {
        const total = view.getUint32(at)
        const headers = view.getUint32(at + 4)
        if (total < 16 + headers || total > MAX_READ_BYTES) {
          isBroken = true
          return
        }
        if (all.byteLength - at < total) break
        payload(all.subarray(at + 12 + headers, at + total - 4))
        at += total
      }
      rest = all.slice(at)
    },
    end: () => used(rough),
    roughOutput: () => rough,
  }
}
