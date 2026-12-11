/**
 * RUN-23 tests: a stand-in for the two hosts a ChatGPT sign-in uses, for the parts the cloud calls.
 *
 * - `POST /oauth/token` (`auth.openai.com`), a form as the shared sign-in sends it, with the Codex client's public
 *   client id: the authorization code grant (a code from `callback()`, its PKCE verifier checked against the challenge
 *   of the sign-in address, and the registered redirect address) and the refresh token grant. Each grant hands out a
 *   new access token, id token and refresh token, and uses up the refresh token it was given (as OpenAI's do): a used
 *   refresh token gets 401 `refresh_token_reused`, an unknown one or any after `revoke()` 401
 *   `refresh_token_invalidated`, in OpenAI's error shape.
 * - `POST /backend-api/codex/responses` (`chatgpt.com`): only with a live access token as `Authorization: Bearer` and
 *   the account it names as `chatgpt-account-id`, else 401 `token_expired`; a zstd body is read as the Codex backend
 *   reads it. It answers with a Responses API event stream saying `reply`, held after the first event while `hold`
 *   says so. Any other path is 404 and recorded.
 *
 * The access and id tokens are JWTs (the account in OpenAI's claim, as the ChatGPT client reads it) whose signature is
 * random letters that are not hex digits, so a search of a core dump for one never matches an id by chance.
 */
import { createHash, randomInt } from 'node:crypto'
import { zstdDecompressSync } from 'node:zlib'
import { CHATGPT_OAUTH_CONFIG } from '@nexgile/shared/auth'

export interface FakeChatGptRequest {
  path: string
  /** How the request signed in: a live access token, one that no longer works, or none. */
  auth: 'token' | 'dead' | 'none'
  /** Its `chatgpt-account-id` named the token's account. */
  account: boolean
  /** Its body was zstd. */
  zstd: boolean
  /** The last user message's text, and whether the request offered tools (a turn, not the chat's title). */
  text: string
  tools: boolean
}

export interface FakeChatGptSignIn {
  /** `http://127.0.0.1:<port>`: stands in for `auth.openai.com` and `chatgpt.com`. */
  url: string
  /** The ChatGPT account the sign-in is for. */
  accountId: string
  /** The address the sign-in page would end on for a sign-in started at `authUrl`: a code and the address's state. */
  callback(authUrl: string): string
  /** Tokens of a new sign-in, as the code exchange would save them, whose access token runs out in `expiresInMs`. */
  signIn(expiresInMs: number): { accessToken: string; idToken: string; refreshToken: string; expiresAt: number }
  /** Token requests: which grant, whether it was granted, and why not. */
  tokenRequests: Array<{ grant: string; granted: boolean; reason?: string }>
  /** Every access, id and refresh token handed out, in order. */
  issued: string[]
  /** Requests to `chatgpt.com`. */
  requests: FakeChatGptRequest[]
  /** Every access token handed out so far stops working (run out or revoked early); refresh still works. */
  expireAccess(): void
  /** The sign-in is revoked: its access tokens stop working and a refresh is refused. */
  revoke(): void
  close(): Promise<void>
}

/** OpenAI's claim, in an access or id token, that names the ChatGPT account. */
const AUTH_CLAIM = 'https://api.openai.com/auth'

const LETTERS = 'ghijklmnopqrstuvwxyzGHIJKLMNOPQRSTUVWXYZ'
const lettersOf = (n: number) => Array.from({ length: n }, () => LETTERS[randomInt(LETTERS.length)]).join('')
const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

/** Responses API events, as the Codex backend streams them. */
function events(model: string, text: string): string[] {
  const item = { type: 'message', id: 'msg_run23', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] }
  const list: Array<Record<string, unknown>> = [
    { type: 'response.created', response: { id: 'resp_run23', object: 'response', status: 'in_progress', model, output: [] } },
    { type: 'response.output_item.added', output_index: 0, item: { ...item, status: 'in_progress', content: [] } },
    { type: 'response.content_part.added', item_id: 'msg_run23', output_index: 0, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } },
    { type: 'response.output_text.delta', item_id: 'msg_run23', output_index: 0, content_index: 0, delta: text },
    { type: 'response.output_text.done', item_id: 'msg_run23', output_index: 0, content_index: 0, text },
    { type: 'response.content_part.done', item_id: 'msg_run23', output_index: 0, content_index: 0, part: item.content[0] },
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response: { id: 'resp_run23', object: 'response', status: 'completed', model, output: [item], usage: { input_tokens: 3, output_tokens: 4, total_tokens: 7, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } } },
  ]
  return list.map((event, i) => `event: ${String(event.type)}\ndata: ${JSON.stringify({ ...event, sequence_number: i })}\n\n`)
}

/** The last user message's text in a Responses API request. */
function lastUserText(body: Record<string, unknown>): string {
  const input = Array.isArray(body.input) ? body.input as Array<Record<string, unknown>> : []
  const user = input.filter(item => item.role === 'user').at(-1)
  if (!user) return ''
  if (typeof user.content === 'string') return user.content
  return (Array.isArray(user.content) ? user.content as Array<Record<string, unknown>> : []).map(c => (typeof c.text === 'string' ? c.text : '')).join('')
}

export async function startFakeChatGptSignIn(opts: {
  reply: string
  /** Holds a request's answer after its first event until the promise settles. */
  hold?: (request: FakeChatGptRequest) => Promise<void> | undefined
  expiresInSec?: number
}): Promise<FakeChatGptSignIn> {
  const accountId = `acct-run23-${lettersOf(12)}`
  const tokenRequests: FakeChatGptSignIn['tokenRequests'] = []
  const issued: string[] = []
  const requests: FakeChatGptRequest[] = []
  /** Codes handed out, with the PKCE challenge of the sign-in they are for. */
  const codes = new Map<string, string>()
  const live = new Set<string>()
  const dead = new Set<string>()
  let refresh = new Set<string>()
  const used = new Set<string>()
  let revoked = false

  const jwt = (claims: Record<string, unknown>, expiresInSec: number) => {
    const iat = Math.floor(Date.now() / 1000)
    return `${part({ alg: 'RS256', typ: 'JWT', kid: 'run23-fake' })}.${part({
      iss: 'https://auth.openai.com',
      iat,
      exp: iat + expiresInSec,
      jti: lettersOf(24),
      [AUTH_CLAIM]: { chatgpt_account_id: accountId, chatgpt_plan_type: 'plus' },
      ...claims,
    })}.${lettersOf(86)}`
  }
  const issue = (expiresInSec: number) => {
    const access = jwt({ aud: ['https://api.openai.com/v1'], scp: ['openid', 'profile', 'email', 'offline_access'] }, expiresInSec)
    const id = jwt({ aud: [CHATGPT_OAUTH_CONFIG.CLIENT_ID], email: 'run23-chatgpt@example.test' }, expiresInSec)
    const next = `rt_${lettersOf(64)}`
    issued.push(access, id, next)
    live.add(access)
    refresh.add(next)
    return { access, id, next }
  }
  const tokenAnswer = () => {
    const expiresIn = opts.expiresInSec ?? 864_000
    const { access, id, next } = issue(expiresIn)
    return Response.json({ id_token: id, access_token: access, refresh_token: next, expires_in: expiresIn, token_type: 'Bearer', scope: 'openid profile email offline_access' })
  }
  const refuse = (grant: string, status: number, reason: string, body: unknown) => {
    tokenRequests.push({ grant, granted: false, reason })
    return Response.json(body, { status })
  }
  const refreshRefused = (code: string, message: string) => refuse('refresh_token', 401, code, { error: { message, type: 'invalid_request_error', param: null, code } })

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 0,
    async fetch(req) {
      const url = new URL(req.url)
      if (req.method === 'POST' && url.pathname === '/oauth/token') {
        const form = new URLSearchParams(await req.text())
        const grant = form.get('grant_type') ?? ''
        if (form.get('client_id') !== CHATGPT_OAUTH_CONFIG.CLIENT_ID) return refuse(grant, 401, 'invalid_client', { error: 'invalid_client', error_description: 'Unknown client' })
        if (grant === 'authorization_code') {
          const code = form.get('code') ?? ''
          const challenge = codes.get(code)
          codes.delete(code)
          const verifier = form.get('code_verifier') ?? ''
          const proved = !!challenge && createHash('sha256').update(verifier).digest('base64url') === challenge
          if (!proved || form.get('redirect_uri') !== CHATGPT_OAUTH_CONFIG.REDIRECT_URI) {
            return refuse(grant, 400, 'invalid_grant', { error: 'invalid_grant', error_description: 'Invalid authorization code' })
          }
          revoked = false
          tokenRequests.push({ grant, granted: true })
          return tokenAnswer()
        }
        if (grant === 'refresh_token') {
          const token = form.get('refresh_token') ?? ''
          if (!revoked && used.has(token)) return refreshRefused('refresh_token_reused', 'Your refresh token has already been used to generate a new access token. Please try signing in again.')
          if (revoked || !refresh.has(token)) return refreshRefused('refresh_token_invalidated', 'Your refresh token has been invalidated. Please try signing in again.')
          refresh.delete(token)
          used.add(token)
          tokenRequests.push({ grant, granted: true })
          return tokenAnswer()
        }
        return refuse(grant, 400, 'unsupported_grant_type', { error: 'unsupported_grant_type', error_description: 'Unsupported grant type' })
      }

      const bearer = /^Bearer (.+)$/.exec(req.headers.get('authorization') ?? '')?.[1]
      const auth: FakeChatGptRequest['auth'] = bearer && live.has(bearer) ? 'token' : bearer && dead.has(bearer) ? 'dead' : 'none'
      const zstd = req.headers.get('content-encoding') === 'zstd'
      let body: Record<string, unknown> = {}
      try {
        const bytes = Buffer.from(await req.arrayBuffer())
        if (bytes.length > 0) body = JSON.parse((zstd ? zstdDecompressSync(bytes) : bytes).toString('utf8')) as Record<string, unknown>
      } catch {
        body = {}
      }
      const request: FakeChatGptRequest = {
        path: `${url.pathname}${url.search}`,
        auth,
        account: req.headers.get('chatgpt-account-id') === accountId,
        zstd,
        text: lastUserText(body),
        // Tools come in the request's `tools`, or (as Pi's ChatGPT client sends them) in an `additional_tools` item
        tools: (Array.isArray(body.tools) && body.tools.length > 0) || (Array.isArray(body.input) && body.input.some(item => (item as { type?: unknown })?.type === 'additional_tools')),
      }
      requests.push(request)
      if (req.method !== 'POST' || url.pathname !== '/backend-api/codex/responses') {
        return Response.json({ detail: 'Not Found' }, { status: 404 })
      }
      if (auth !== 'token' || !request.account) {
        return Response.json({ error: { message: 'Your authentication token has expired. Please try signing in again.', type: 'invalid_request_error', param: null, code: 'token_expired' } }, { status: 401 })
      }
      const [first, ...rest] = events(typeof body.model === 'string' ? body.model : 'gpt-codex', opts.reply)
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
    accountId,
    callback(authUrl) {
      const asked = new URL(authUrl)
      const challenge = asked.searchParams.get('code_challenge')
      if (asked.searchParams.get('client_id') !== CHATGPT_OAUTH_CONFIG.CLIENT_ID || asked.searchParams.get('code_challenge_method') !== 'S256' || !challenge) {
        throw new Error(`not a ChatGPT sign-in address: ${asked.origin}${asked.pathname}`)
      }
      const code = lettersOf(40)
      codes.set(code, challenge)
      const back = new URL(CHATGPT_OAUTH_CONFIG.REDIRECT_URI)
      back.searchParams.set('code', code)
      back.searchParams.set('scope', 'openid profile email offline_access')
      back.searchParams.set('state', asked.searchParams.get('state') ?? '')
      return back.toString()
    },
    signIn(expiresInMs) {
      const { access, id, next } = issue(Math.ceil(expiresInMs / 1000))
      return { accessToken: access, idToken: id, refreshToken: next, expiresAt: Date.now() + expiresInMs }
    },
    tokenRequests,
    issued,
    requests,
    expireAccess,
    revoke() {
      revoked = true
      expireAccess()
      refresh = new Set()
    },
    close: async () => { await server.stop(true) },
  }
}
