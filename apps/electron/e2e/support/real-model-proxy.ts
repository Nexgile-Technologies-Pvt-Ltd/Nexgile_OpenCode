/**
 * A recording proxy in front of a real OpenAI-compatible model (DeepSeek by default), for
 * end-to-end checks with a real model: the app is pointed at the proxy like at the fake model
 * server (`completeOnboardingWithFakeLlm(window, proxy, model)`), the proxy adds the real key and
 * forwards each request, and every request body is recorded, so a test can read what the agent
 * was offered and told, and which tools the model called.
 *
 * Used only when the key is in the environment (tests skip otherwise).
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { FakeLlmServer, RecordedRequest } from './fake-llm-server'

export const DEEPSEEK_BASE_URL = 'https://api.deepseek.com/v1'
export const DEEPSEEK_MODEL = 'deepseek-chat'

/** What the provider sent back for one request (ART-62): enough to tell an empty or failed turn. */
export interface UpstreamResponse {
  status: number
  /** Bytes of the body as streamed */
  bytes: number
  /** The reply's text: what the model wrote, without its thinking */
  text: string
  /** Characters of reply text in the stream, and tool calls started */
  textChars: number
  toolCalls: number
  /** Pieces of a stream with words in them, those of its thinking too: about one token each */
  pieces: number
  /** The stream's last `finish_reason` */
  finish?: string
  /** The app went away before the end (a person pressed Stop), so the provider was told to stop too: it never said what it counted */
  cut?: true
  /** A fetch failure (TLS, reset, DNS) or an error body, cut short */
  error?: string
  ms: number
  /** Whether the reply was streamed (the agent's turns) or one JSON body (a judge's question) */
  streamed: boolean
  /** The tokens the provider counted (its `usage`): the prompt, the part of it read from its cache, and the reply */
  usage?: TokenUsage
}

export interface TokenUsage { input: number; cached: number; output: number }

/** The `usage` of an OpenAI-style reply or chunk: DeepSeek counts cache hits in `prompt_cache_hit_tokens`, OpenAI in `prompt_tokens_details.cached_tokens` */
export function usageOf(u: any): TokenUsage | undefined {
  if (!u || typeof u !== 'object' || typeof u.prompt_tokens !== 'number') return undefined
  const cached = Number(u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0) || 0
  return { input: u.prompt_tokens, cached, output: Number(u.completion_tokens) || 0 }
}

/** A tool call: its name and parsed arguments (the raw text when they are not JSON) */
export interface ModelToolCall { name: string; arguments: any }

export interface RealModelProxy extends FakeLlmServer {
  /** The tool calls the real model made, in order (name and parsed arguments), read from the requests that followed them. */
  toolCalls(): ModelToolCall[]
  /**
   * The tool calls the model streamed back for one recorded request, once its response has ended
   * (empty before that). Unlike `toolCalls()`, this also sees the call that ended the turn, such as
   * an accepted `attempt_completion` (`terminate: true`), which no later request carries.
   */
  responseToolCalls(request: RecordedRequest): ModelToolCall[]
  /** One entry per chat request, in order: what came back */
  responses: UpstreamResponse[]
}

/**
 * Reads an OpenAI-style SSE body for the reply's size, its tool calls, how it finished and the tokens it used (the
 * chunk with `usage` the agent asks for with `stream_options.include_usage`); a JSON body (not streamed) for its usage.
 */
export function summarizeStream(body: string): Pick<UpstreamResponse, 'text' | 'textChars' | 'toolCalls' | 'pieces' | 'finish' | 'streamed' | 'usage'> {
  let text = ''
  let toolCalls = 0
  let pieces = 0
  let finish: string | undefined
  let usage: TokenUsage | undefined
  let streamed = false
  for (const line of body.split('\n')) {
    if (!line.startsWith('data:')) continue
    streamed = true
    const data = line.slice(5).trim()
    if (!data || data === '[DONE]') continue
    try {
      const chunk = JSON.parse(data)
      for (const choice of chunk.choices ?? []) {
        if (typeof choice.delta?.content === 'string') text += choice.delta.content
        if (choice.delta?.content || choice.delta?.reasoning_content || choice.delta?.tool_calls?.length) pieces++
        for (const call of choice.delta?.tool_calls ?? []) if (call?.id) toolCalls++
        if (choice.finish_reason) finish = choice.finish_reason
      }
      usage = usageOf(chunk.usage) ?? usage
    } catch { /* a cut line */ }
  }
  if (!streamed) {
    try { usage = usageOf(JSON.parse(body)?.usage) } catch { /* not JSON */ }
  }
  return { text, textChars: text.length, toolCalls, pieces, ...(finish ? { finish } : {}), streamed, ...(usage ? { usage } : {}) }
}

/** The tool calls in an OpenAI-style SSE body, put together from their deltas (by `index`, else a new `id` starts one). */
export function streamedToolCalls(body: string): ModelToolCall[] {
  const calls: Array<{ name: string; text: string }> = []
  const byIndex = new Map<number, { name: string; text: string }>()
  for (const line of body.split('\n')) {
    if (!line.startsWith('data:')) continue
    const data = line.slice(5).trim()
    if (!data || data === '[DONE]') continue
    let chunk: any
    try { chunk = JSON.parse(data) } catch { continue /* a cut line */ }
    for (const choice of Array.isArray(chunk?.choices) ? chunk.choices : []) {
      for (const delta of Array.isArray(choice?.delta?.tool_calls) ? choice.delta.tool_calls : []) {
        const indexed = typeof delta?.index === 'number'
        let call = indexed ? byIndex.get(delta.index) : delta?.id ? undefined : calls.at(-1)
        if (!call) {
          call = { name: '', text: '' }
          calls.push(call)
          if (indexed) byIndex.set(delta.index, call)
        }
        if (typeof delta?.function?.name === 'string') call.name += delta.function.name
        if (typeof delta?.function?.arguments === 'string') call.text += delta.function.arguments
      }
    }
  }
  return calls.map(({ name, text }) => {
    let args: any = text
    try { args = JSON.parse(text) } catch { /* kept as text */ }
    return { name, arguments: args }
  })
}

/**
 * The body as the provider would get it from the app without the proxy. Pi names the output limit
 * by the endpoint's address: `max_tokens` for api.deepseek.com, `max_completion_tokens` for an
 * address it does not know (this proxy's), which DeepSeek ignores. So for DeepSeek the field is
 * renamed back, and a limit the app sends (a page's `maxTokens`) is the one DeepSeek applies.
 */
function forwardedBody(raw: Buffer, body: any, target: string, model?: string): Uint8Array {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return raw
  const renamed = model !== undefined && typeof body.model === 'string' && body.model !== model
  const limitRenamed = /deepseek\.com/.test(target) && 'max_completion_tokens' in body && !('max_tokens' in body)
  if (!renamed && !limitRenamed) return raw
  const out = { ...body, ...(renamed ? { model } : {}) }
  if (limitRenamed) {
    out.max_tokens = out.max_completion_tokens
    delete out.max_completion_tokens
  }
  return new TextEncoder().encode(JSON.stringify(out))
}

/**
 * `model`, when given, replaces the `model` of every request it forwards: the web suite reaches the
 * proxy through the local stack's fake model as a `scripted-<hex>` model (WEB-11's `realModel`).
 */
export async function startRealModelProxy(options: { apiKey: string; target?: string; model?: string }): Promise<RealModelProxy> {
  const target = (options.target ?? DEEPSEEK_BASE_URL).replace(/\/$/, '')
  const requests: RecordedRequest[] = []
  const responses: UpstreamResponse[] = []
  const streamed = new WeakMap<RecordedRequest, ModelToolCall[]>()
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const raw = Buffer.concat(chunks)
    let body: any
    try { body = raw.length ? JSON.parse(raw.toString('utf8')) : undefined } catch { body = undefined }
    const recorded: RecordedRequest = { method: req.method ?? 'GET', url: req.url ?? '', headers: req.headers, body }
    requests.push(recorded)
    const path = (req.url ?? '').replace(/^\/v1/, '')
    const chat = req.method === 'POST' && path.endsWith('/chat/completions')
    const started = Date.now()
    const seen: Buffer[] = []
    // Whoever asked went away: the provider hears it, as it would without the proxy
    const gone = new AbortController()
    res.on('close', () => { if (!res.writableFinished) gone.abort() })
    try {
      const upstream = await fetch(`${target}${path}`, {
        method: req.method,
        signal: gone.signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${options.apiKey}` },
        body: req.method === 'GET' || req.method === 'HEAD' ? undefined : (forwardedBody(raw, body, target, options.model) as unknown as BodyInit),
      })
      res.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'application/json' })
      if (upstream.body) {
        for await (const chunk of upstream.body as unknown as AsyncIterable<Uint8Array>) {
          if (chat) seen.push(Buffer.from(chunk))
          res.write(chunk)
        }
      }
      res.end()
      if (chat) {
        const text = Buffer.concat(seen).toString('utf8')
        streamed.set(recorded, streamedToolCalls(text))
        responses.push({
          status: upstream.status,
          bytes: text.length,
          ...summarizeStream(text),
          ...(upstream.status >= 400 ? { error: text.slice(0, 300) } : {}),
          ms: Date.now() - started,
        })
      }
    } catch (error) {
      if (chat) responses.push({ ...(gone.signal.aborted ? { cut: true } : {}), status: 502, bytes: Buffer.concat(seen).length, ...summarizeStream(Buffer.concat(seen).toString('utf8')), error: String((error as { cause?: unknown })?.cause ?? error).slice(0, 300), ms: Date.now() - started })
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: String(error) } }))
    }
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as AddressInfo
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    responses,
    toolCalls() {
      const seen = new Map<string, ModelToolCall>()
      for (const request of requests) {
        for (const message of Array.isArray(request.body?.messages) ? request.body.messages : []) {
          for (const call of Array.isArray(message?.tool_calls) ? message.tool_calls : []) {
            if (!call?.id || seen.has(call.id)) continue
            let args: any = call.function?.arguments
            try { args = JSON.parse(args) } catch { /* kept as text */ }
            seen.set(call.id, { name: call.function?.name, arguments: args })
          }
        }
      }
      return [...seen.values()]
    },
    responseToolCalls: request => streamed.get(request) ?? [],
    close: () => new Promise<void>(resolve => {
      server.closeAllConnections()
      server.close(() => resolve())
    }),
  }
}
