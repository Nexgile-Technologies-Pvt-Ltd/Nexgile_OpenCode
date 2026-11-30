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
  /** Characters of reply text in the stream, and tool calls started */
  textChars: number
  toolCalls: number
  /** The stream's last `finish_reason` */
  finish?: string
  /** A fetch failure (TLS, reset, DNS) or an error body, cut short */
  error?: string
  ms: number
}

export interface RealModelProxy extends FakeLlmServer {
  /** The tool calls the real model made, in order (name and parsed arguments), read from the requests that followed them. */
  toolCalls(): Array<{ name: string; arguments: any }>
  /** One entry per chat request, in order: what came back */
  responses: UpstreamResponse[]
}

/** Reads an OpenAI-style SSE body for the reply's size, its tool calls and how it finished. */
export function summarizeStream(body: string): Pick<UpstreamResponse, 'textChars' | 'toolCalls' | 'finish'> {
  let textChars = 0
  let toolCalls = 0
  let finish: string | undefined
  for (const line of body.split('\n')) {
    if (!line.startsWith('data:')) continue
    const data = line.slice(5).trim()
    if (!data || data === '[DONE]') continue
    try {
      const chunk = JSON.parse(data)
      for (const choice of chunk.choices ?? []) {
        textChars += typeof choice.delta?.content === 'string' ? choice.delta.content.length : 0
        for (const call of choice.delta?.tool_calls ?? []) if (call?.id) toolCalls++
        if (choice.finish_reason) finish = choice.finish_reason
      }
    } catch { /* a cut line */ }
  }
  return { textChars, toolCalls, ...(finish ? { finish } : {}) }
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
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const raw = Buffer.concat(chunks)
    let body: any
    try { body = raw.length ? JSON.parse(raw.toString('utf8')) : undefined } catch { body = undefined }
    requests.push({ method: req.method ?? 'GET', url: req.url ?? '', headers: req.headers, body })
    const path = (req.url ?? '').replace(/^\/v1/, '')
    const chat = req.method === 'POST' && path.endsWith('/chat/completions')
    const started = Date.now()
    const seen: Buffer[] = []
    try {
      const upstream = await fetch(`${target}${path}`, {
        method: req.method,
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
        responses.push({
          status: upstream.status,
          bytes: text.length,
          ...summarizeStream(text),
          ...(upstream.status >= 400 ? { error: text.slice(0, 300) } : {}),
          ms: Date.now() - started,
        })
      }
    } catch (error) {
      if (chat) responses.push({ status: 502, bytes: Buffer.concat(seen).length, ...summarizeStream(Buffer.concat(seen).toString('utf8')), error: String((error as { cause?: unknown })?.cause ?? error).slice(0, 300), ms: Date.now() - started })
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
      const seen = new Map<string, { name: string; arguments: any }>()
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
    close: () => new Promise<void>(resolve => {
      server.closeAllConnections()
      server.close(() => resolve())
    }),
  }
}
