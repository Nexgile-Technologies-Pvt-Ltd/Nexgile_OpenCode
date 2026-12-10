/**
 * A real model behind the stack's fake model front, for the low-rate run with a real provider (OPS-08's closing rule:
 * L3 with DeepSeek): the runners call the front as they call the load model, the front passes the request to this
 * forwarder on a loopback port (a scripted upstream, `routeThroughFront`), and the forwarder sends it on to the
 * provider with the model's real name and the key from its own environment.
 *
 * The key never enters the stack: the runners' connection holds the load placeholder (`LOAD_MODEL_KEY`), the front's
 * request log redacts authorization headers anyway, and the forwarder replaces the header it receives. It never logs
 * a key or a request body; it counts calls by status.
 */
import { routeThroughFront, type LocalStack } from './local.ts'

export interface Forwarder {
  /** `http://127.0.0.1:<port>/v1`, the upstream the front forwards to. */
  baseUrl: string
  /** Calls by HTTP status the provider answered (0: the provider could not be reached). */
  calls: Map<number, number>
  close(): void
}

export interface ForwarderOptions {
  /** The provider's OpenAI-compatible base, without `/v1` (DeepSeek answers both). */
  upstream: string
  /** The provider's model name, which replaces the scripted id in each request. */
  model: string
  /** The provider's key (read from the environment by the caller, never printed). */
  key: string
  fetch?: typeof fetch
}

/** Starts the forwarder on a loopback port. */
export function startForwarder(opts: ForwarderOptions): Forwarder {
  const doFetch = opts.fetch ?? fetch
  const calls = new Map<number, number>()
  const count = (status: number) => calls.set(status, (calls.get(status) ?? 0) + 1)
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 255,
    async fetch(req) {
      const url = new URL(req.url)
      if (!url.pathname.startsWith('/v1/')) return new Response('not found', { status: 404 })
      const headers = new Headers()
      headers.set('content-type', req.headers.get('content-type') ?? 'application/json')
      headers.set('accept', req.headers.get('accept') ?? 'application/json')
      headers.set('authorization', `Bearer ${opts.key}`)
      let body: string | undefined
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        const text = await req.text()
        try {
          const json = JSON.parse(text) as Record<string, unknown>
          if ('model' in json) json.model = opts.model
          body = JSON.stringify(json)
        } catch {
          body = text
        }
      }
      try {
        const res = await doFetch(`${opts.upstream.replace(/\/+$/, '')}${url.pathname.slice(3)}${url.search}`, { method: req.method, headers, body })
        count(res.status)
        const out = new Headers()
        for (const name of ['content-type', 'cache-control']) {
          const v = res.headers.get(name)
          if (v) out.set(name, v)
        }
        return new Response(res.body, { status: res.status, headers: out })
      } catch (error) {
        count(0)
        return new Response(JSON.stringify({ error: { message: `the forwarder could not reach the provider: ${error instanceof Error ? error.name : 'error'}` } }), { status: 502, headers: { 'content-type': 'application/json' } })
      }
    },
  })
  return { baseUrl: `http://127.0.0.1:${server.port}/v1`, calls, close: () => server.stop(true) }
}

/** DeepSeek's OpenAI-compatible endpoint and the model the low-rate run uses (`NEXGILE_LOAD_DEEPSEEK_MODEL` to change it). */
export const DEEPSEEK = { upstream: 'https://api.deepseek.com', model: 'deepseek-flash' } as const

export interface RealModel {
  modelId: string
  runnerBaseUrl: string
  label: string
  calls: Map<number, number>
  close(): Promise<void>
}

/** DeepSeek through the forwarder and the front, as the load runners' model; needs DEEPSEEK_API_KEY. */
export async function startDeepSeekModel(stack: LocalStack, env: NodeJS.ProcessEnv = process.env): Promise<RealModel> {
  const key = env.DEEPSEEK_API_KEY
  if (!key) throw new Error('NEXGILE_LOAD_MODEL=deepseek needs DEEPSEEK_API_KEY in the environment (it stays in the forwarder)')
  const model = env.NEXGILE_LOAD_DEEPSEEK_MODEL || DEEPSEEK.model
  const forwarder = startForwarder({ upstream: DEEPSEEK.upstream, model, key })
  try {
    const route = await routeThroughFront(stack, forwarder.baseUrl)
    return {
      modelId: route.modelId,
      runnerBaseUrl: route.runnerBaseUrl,
      label: `DeepSeek ${model} through a local forwarder (the key stays outside the stack)`,
      calls: forwarder.calls,
      close: async () => {
        await route.remove()
        forwarder.close()
      },
    }
  } catch (error) {
    forwarder.close()
    throw error
  }
}

/**
 * Turns answered in a thread with a real model, whose words vary: each user message starting with `prefix` needs an
 * assistant message with text after it and before the next such user message.
 */
export function answeredTurns(messages: ReadonlyArray<{ role?: string; content?: unknown }>, prefix: string): { asked: number; answered: number } {
  let asked = 0
  let answered = 0
  let open = false
  for (const m of messages) {
    const text = typeof m.content === 'string' ? m.content : ''
    if (m.role === 'user' && text.startsWith(prefix)) {
      asked++
      open = true
    } else if (open && m.role === 'assistant' && text.trim().length > 0) {
      answered++
      open = false
    }
  }
  return { asked, answered }
}
