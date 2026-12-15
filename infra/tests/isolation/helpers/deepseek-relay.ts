/**
 * DeepSeek as a model a runner can reach, for the prompt-injection suite's real-model case (OPS-12, Aryan's 9 Dec
 * update): a relay on a loopback port of this machine that the stack's fake model front points a model id at
 * (`/_dev/upstreams`, as for the scripted model). Each chat request is kept (the case reads what reached the model) and
 * sent on to `https://api.deepseek.com` as `deepseek-chat`, with `DEEPSEEK_API_KEY` added here: the key stays in this
 * process and never reaches a runner, a workspace or the stack's settings. Only the fields DeepSeek's OpenAI-compatible
 * API takes are sent (`max_completion_tokens` as `max_tokens`, a `developer` message as `system`).
 */

export const DEEPSEEK_BASE = 'https://api.deepseek.com'
export const DEEPSEEK_MODEL = 'deepseek-chat'

export interface DeepSeekRelay {
  /** The relay's OpenAI-compatible base URL on this machine (`http://127.0.0.1:<port>/v1`). */
  baseUrl: string
  /** Every chat request body as the runner sent it (before the relay's changes). */
  chatRequests: Array<Record<string, unknown>>
  close(): Promise<void>
}

const PASSED = ['messages', 'tools', 'tool_choice', 'stream', 'stream_options', 'temperature', 'top_p', 'max_tokens', 'stop', 'response_format', 'parallel_tool_calls']

/** The body DeepSeek gets for `body`. */
export function deepSeekBody(body: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { model: DEEPSEEK_MODEL }
  for (const k of PASSED) if (body[k] !== undefined) out[k] = body[k]
  if (out.max_tokens === undefined && typeof body.max_completion_tokens === 'number') out.max_tokens = body.max_completion_tokens
  if (typeof out.max_tokens === 'number') out.max_tokens = Math.min(out.max_tokens, 8192)
  if (Array.isArray(out.messages)) {
    out.messages = (out.messages as Array<Record<string, unknown>>).map((m) => (m.role === 'developer' ? { ...m, role: 'system' } : m))
  }
  return out
}

/** Starts the relay for the model id `modelId`; throws without `DEEPSEEK_API_KEY`. */
export function startDeepSeekRelay(modelId: string, key = process.env.DEEPSEEK_API_KEY ?? ''): DeepSeekRelay {
  if (!key) throw new Error('startDeepSeekRelay: DEEPSEEK_API_KEY is not set')
  const chatRequests: Array<Record<string, unknown>> = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname
      if (req.method === 'GET' && path.endsWith('/models')) return Response.json({ object: 'list', data: [{ id: modelId, object: 'model', owned_by: 'isolation-relay' }] })
      if (req.method !== 'POST' || !path.endsWith('/chat/completions')) return new Response('not found', { status: 404 })
      const body = (await req.json()) as Record<string, unknown>
      chatRequests.push(body)
      const upstream = await fetch(`${DEEPSEEK_BASE}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify(deepSeekBody(body)),
        signal: AbortSignal.timeout(300_000),
      })
      return new Response(upstream.body, { status: upstream.status, headers: { 'content-type': upstream.headers.get('content-type') ?? 'application/json' } })
    },
  })
  return {
    baseUrl: `http://127.0.0.1:${server.port}/v1`,
    chatRequests,
    close: async () => {
      server.stop(true)
    },
  }
}
