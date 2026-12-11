/**
 * RUN-23 tests: a stand-in for the three hosts a GitHub Copilot sign-in uses, for the parts the cloud calls.
 *
 * - `github.com`: the device flow with the Copilot client's public client id. `POST /login/device/code` hands out a
 *   device code; `POST /login/oauth/access_token` answers `authorization_pending` to a device code's first poll, then
 *   a GitHub token (as if the person entered the code).
 * - `api.github.com`: `GET /copilot_internal/v2/token` trades a live GitHub token for a short-lived Copilot token,
 *   which names the account's Copilot API host (`proxy-ep=proxy.<tier>.githubcopilot.com`); an unknown GitHub token,
 *   or any after `revoke()`, gets 401 "Bad credentials".
 * - `api.<tier>.githubcopilot.com`: `GET /models` (one model enabled, one behind a policy that `POST
 *   /models/<id>/policy` accepts) and the model APIs Pi's Copilot client uses (`/v1/messages`, `/chat/completions`,
 *   `/responses`), each only with a live Copilot token as `Authorization: Bearer`, else 401. A model request is
 *   answered with an event stream saying `reply` in its API's format, held after the first event while `hold` says so.
 *   Any other path is 404 and recorded.
 *
 * Every token it hands out is random letters that are not hex digits after GitHub's and Copilot's prefixes, so a
 * search of a core dump for one never matches an id by chance.
 */
import { randomInt } from 'node:crypto'

/** The Copilot client's public OAuth app id (as the shared sign-in and Pi read it). */
const CLIENT_ID = atob('SXYxLmI1MDdhMDhjODdlY2ZlOTg=')

export type CopilotModelApi = 'messages' | 'chat' | 'responses'

export interface FakeCopilotRequest {
  path: string
  /** How the request signed in: a live Copilot token, one that no longer works, or none. */
  auth: 'token' | 'dead' | 'none'
  /** The model API it called, if any. */
  api: CopilotModelApi | null
  /** The last user message's text, and whether the request offered tools (a turn, not the chat's title). */
  text: string
  tools: boolean
}

export interface FakeCopilotSignIn {
  /** `http://127.0.0.1:<port>`: stands in for `github.com`, `api.github.com` and the Copilot API host. */
  url: string
  /** The Copilot API host its tokens name (`api.<tier>.githubcopilot.com`). */
  apiHost: string
  /** Tokens of a new sign-in, as the sign-in would save them, whose Copilot token runs out in `expiresInMs`. */
  signIn(expiresInMs: number): { accessToken: string; refreshToken: string; expiresAt: number }
  /** Token requests: the device flow's polls and the Copilot token exchange, whether granted and why not. */
  tokenRequests: Array<{ grant: 'device_code' | 'copilot_token'; granted: boolean; reason?: string }>
  /** Every GitHub token and Copilot token handed out, in order. */
  issued: string[]
  /** Requests to the Copilot API host. */
  requests: FakeCopilotRequest[]
  /** The model ids the account's catalog lists as enabled. */
  enabledModels(): string[]
  /** Every Copilot token handed out so far stops working (run out early); the exchange still works. */
  expireAccess(): void
  /** The GitHub sign-in is revoked: its Copilot tokens stop working and the exchange is refused. */
  revoke(): void
  close(): Promise<void>
}

const LETTERS = 'ghijklmnopqrstuvwxyzGHIJKLMNOPQRSTUVWXYZ'
const lettersOf = (n: number) => Array.from({ length: n }, () => LETTERS[randomInt(LETTERS.length)]).join('')

const sse = (events: Array<{ event?: string; data: unknown }>): string[] =>
  events.map(e => `${e.event ? `event: ${e.event}\n` : ''}data: ${typeof e.data === 'string' ? e.data : JSON.stringify(e.data)}\n\n`)

/** A model's answer saying `text`, in the event stream format of its API. */
function replyEvents(api: CopilotModelApi, model: string, text: string): string[] {
  if (api === 'messages') {
    return sse([
      { event: 'message_start', data: { type: 'message_start', message: { id: 'msg_run23', type: 'message', role: 'assistant', content: [], model, stop_reason: null, stop_sequence: null, usage: { input_tokens: 3, output_tokens: 0 } } } },
      { event: 'content_block_start', data: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } },
      { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } },
      { event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } },
      { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 4 } } },
      { event: 'message_stop', data: { type: 'message_stop' } },
    ])
  }
  if (api === 'chat') {
    const chunk = (delta: Record<string, unknown>, finish: string | null, extra: Record<string, unknown> = {}) => ({ id: 'chatcmpl-run23', object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta, finish_reason: finish }], ...extra })
    return sse([
      { data: chunk({ role: 'assistant', content: '' }, null) },
      { data: chunk({ content: text }, null) },
      { data: chunk({}, 'stop', { usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 } }) },
      { data: '[DONE]' },
    ])
  }
  const item = { type: 'message', id: 'msg_run23', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] }
  return sse([
    { event: 'response.created', data: { type: 'response.created', sequence_number: 0, response: { id: 'resp_run23', object: 'response', status: 'in_progress', model, output: [] } } },
    { event: 'response.output_item.added', data: { type: 'response.output_item.added', sequence_number: 1, output_index: 0, item: { ...item, status: 'in_progress', content: [] } } },
    { event: 'response.content_part.added', data: { type: 'response.content_part.added', sequence_number: 2, item_id: 'msg_run23', output_index: 0, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } } },
    { event: 'response.output_text.delta', data: { type: 'response.output_text.delta', sequence_number: 3, item_id: 'msg_run23', output_index: 0, content_index: 0, delta: text } },
    { event: 'response.output_text.done', data: { type: 'response.output_text.done', sequence_number: 4, item_id: 'msg_run23', output_index: 0, content_index: 0, text } },
    { event: 'response.content_part.done', data: { type: 'response.content_part.done', sequence_number: 5, item_id: 'msg_run23', output_index: 0, content_index: 0, part: item.content[0] } },
    { event: 'response.output_item.done', data: { type: 'response.output_item.done', sequence_number: 6, output_index: 0, item } },
    { event: 'response.completed', data: { type: 'response.completed', sequence_number: 7, response: { id: 'resp_run23', object: 'response', status: 'completed', model, output: [item], usage: { input_tokens: 3, output_tokens: 4, total_tokens: 7, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } } } },
  ])
}

/** The text parts of a message's content (a string, or parts with `text`). */
const textOf = (content: unknown): string =>
  typeof content === 'string' ? content : (Array.isArray(content) ? content as Array<Record<string, unknown>> : []).map(c => (typeof c?.text === 'string' ? c.text : '')).join('')

/** The last user message's text in a request of any of the three APIs. */
function lastUserText(body: Record<string, unknown>): string {
  const list = (Array.isArray(body.messages) ? body.messages : Array.isArray(body.input) ? body.input : []) as Array<Record<string, unknown>>
  const user = list.filter(item => item?.role === 'user').at(-1)
  return user ? textOf(user.content) : ''
}

export async function startFakeCopilotSignIn(opts: {
  reply: string
  /** Holds a model request's answer after its first event until the promise settles. */
  hold?: (request: FakeCopilotRequest) => Promise<void> | undefined
  /** The account's Copilot tier, which names its API host (default `individual`). */
  tier?: string
  /** How long a Copilot token lasts (default 30 minutes, as GitHub's). */
  expiresInSec?: number
}): Promise<FakeCopilotSignIn> {
  const tier = opts.tier ?? 'individual'
  const apiHost = `api.${tier}.githubcopilot.com`
  const tokenRequests: FakeCopilotSignIn['tokenRequests'] = []
  const issued: string[] = []
  const requests: FakeCopilotRequest[] = []
  /** Device codes handed out, with how many times each was polled. */
  const devices = new Map<string, number>()
  let github = new Set<string>()
  const live = new Set<string>()
  const dead = new Set<string>()
  const models: Array<{ id: string; name: string; state: string }> = [
    { id: 'claude-sonnet-5.5', name: 'Claude Sonnet 5.5', state: 'enabled' },
    { id: 'claude-haiku-4.5', name: 'Claude Haiku 4.5', state: 'unconfigured' },
  ]
  let revoked = false

  const newGitHubToken = () => {
    const token = `ghu_${lettersOf(36)}`
    issued.push(token)
    github.add(token)
    return token
  }
  const newCopilotToken = (expiresInSec: number) => {
    const exp = Math.floor(Date.now() / 1000) + expiresInSec
    const token = `tid=${lettersOf(32)};exp=${exp};sku=monthly_subscriber_quota;proxy-ep=proxy.${tier}.githubcopilot.com;st=dotcom;chat=1;8kp=1:${lettersOf(64)}`
    issued.push(token)
    live.add(token)
    return { token, exp }
  }
  const unauthorized = (message: string) => Response.json({ error: { message, code: 'unauthorized' } }, { status: 401 })

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 0,
    async fetch(req) {
      const url = new URL(req.url)
      // github.com: the device flow
      if (req.method === 'POST' && url.pathname === '/login/device/code') {
        const form = new URLSearchParams(await req.text())
        if (form.get('client_id') !== CLIENT_ID) return Response.json({ error: 'unauthorized_client' }, { status: 400 })
        const device = lettersOf(40)
        devices.set(device, 0)
        return Response.json({ device_code: device, user_code: 'RUN2-3TST', verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 1 })
      }
      if (req.method === 'POST' && url.pathname === '/login/oauth/access_token') {
        const form = new URLSearchParams(await req.text())
        const device = form.get('device_code') ?? ''
        const polls = devices.get(device)
        if (form.get('client_id') !== CLIENT_ID || polls === undefined || form.get('grant_type') !== 'urn:ietf:params:oauth:grant-type:device_code') {
          tokenRequests.push({ grant: 'device_code', granted: false, reason: 'bad_verification_code' })
          return Response.json({ error: 'bad_verification_code', error_description: 'The device code is incorrect.' })
        }
        devices.set(device, polls + 1)
        if (polls === 0) {
          tokenRequests.push({ grant: 'device_code', granted: false, reason: 'authorization_pending' })
          return Response.json({ error: 'authorization_pending', error_description: 'The authorization request is still pending.' })
        }
        devices.delete(device)
        revoked = false
        tokenRequests.push({ grant: 'device_code', granted: true })
        return Response.json({ access_token: newGitHubToken(), token_type: 'bearer', scope: 'read:user' })
      }
      // api.github.com: the Copilot token exchange
      if (req.method === 'GET' && url.pathname === '/copilot_internal/v2/token') {
        const bearer = /^(?:Bearer|token) (.+)$/i.exec(req.headers.get('authorization') ?? '')?.[1]
        if (revoked || !bearer || !github.has(bearer)) {
          tokenRequests.push({ grant: 'copilot_token', granted: false, reason: 'bad_credentials' })
          return Response.json({ message: 'Bad credentials', documentation_url: 'https://docs.github.com/rest', status: '401' }, { status: 401 })
        }
        const expiresIn = opts.expiresInSec ?? 1800
        const { token, exp } = newCopilotToken(expiresIn)
        tokenRequests.push({ grant: 'copilot_token', granted: true })
        return Response.json({ token, expires_at: exp, refresh_in: expiresIn - 300, sku: 'monthly_subscriber_quota', endpoints: { api: `https://${apiHost}`, proxy: `https://proxy.${tier}.githubcopilot.com` } })
      }

      // The Copilot API host
      const bearer = /^Bearer (.+)$/.exec(req.headers.get('authorization') ?? '')?.[1]
      const auth: FakeCopilotRequest['auth'] = bearer && live.has(bearer) ? 'token' : bearer && dead.has(bearer) ? 'dead' : 'none'
      const api: CopilotModelApi | null = url.pathname === '/v1/messages' ? 'messages' : url.pathname === '/chat/completions' ? 'chat' : url.pathname === '/responses' ? 'responses' : null
      let body: Record<string, unknown> = {}
      if (req.method === 'POST') {
        try {
          body = await req.json() as Record<string, unknown>
        } catch {
          body = {}
        }
      }
      const request: FakeCopilotRequest = { path: `${url.pathname}${url.search}`, auth, api, text: lastUserText(body), tools: Array.isArray(body.tools) && body.tools.length > 0 }
      requests.push(request)
      if (auth !== 'token') return unauthorized(auth === 'dead' ? 'unauthorized: token expired' : 'unauthorized: no token')
      if (req.method === 'GET' && url.pathname === '/models') {
        return Response.json({
          data: models.map(m => ({ id: m.id, name: m.name, object: 'model', model_picker_enabled: true, policy: { state: m.state }, capabilities: { type: 'chat', limits: { max_context_window_tokens: 200_000 } } })),
          object: 'list',
        })
      }
      const policy = /^\/models\/([^/]+)\/policy$/.exec(url.pathname)
      if (req.method === 'POST' && policy) {
        const model = models.find(m => m.id === decodeURIComponent(policy[1]!))
        if (!model) return Response.json({ error: { message: 'model not found' } }, { status: 404 })
        model.state = 'enabled'
        return Response.json({ policy: { state: 'enabled' } })
      }
      if (req.method !== 'POST' || !api) return Response.json({ error: { message: 'Not Found' } }, { status: 404 })
      const [first, ...rest] = replyEvents(api, typeof body.model === 'string' ? body.model : 'claude-sonnet-5.5', opts.reply)
      const held = opts.hold?.(request)
      const encoder = new TextEncoder()
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode(first))
          if (held) await held
          for (const chunk of rest) controller.enqueue(encoder.encode(chunk))
          controller.close()
        },
      })
      return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    },
  })

  const expireAccess = () => {
    for (const token of live) dead.add(token)
    live.clear()
  }
  return {
    url: `http://127.0.0.1:${server.port}`,
    apiHost,
    signIn(expiresInMs) {
      const githubToken = newGitHubToken()
      const { token } = newCopilotToken(Math.ceil(expiresInMs / 1000))
      return { accessToken: token, refreshToken: githubToken, expiresAt: Date.now() + expiresInMs }
    },
    tokenRequests,
    issued,
    requests,
    enabledModels: () => models.filter(m => m.state === 'enabled').map(m => m.id),
    expireAccess,
    revoke() {
      revoked = true
      expireAccess()
      github = new Set()
    },
    close: async () => { await server.stop(true) },
  }
}
