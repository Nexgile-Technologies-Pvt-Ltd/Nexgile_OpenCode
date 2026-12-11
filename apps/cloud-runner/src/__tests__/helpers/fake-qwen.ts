/**
 * RUN-23 tests: a stand-in for Qwen Code's two hosts, for the parts the cloud calls.
 *
 * - `POST /api/v1/oauth2/token` (`chat.qwen.ai`): the refresh token grant the Qwen client uses, with its public client
 *   id. A known refresh token gets a new access token and a new refresh token (the old one is used up, as a rotating
 *   OAuth server does); an unknown or used-up one, or any after `revoke()`, gets 400 `invalid_grant`.
 * - `/v1/chat/completions` and `/v1/models` (the sign-in's `resource_url`, e.g. `portal.qwen.ai`): only with a live
 *   access token as `Authorization: Bearer` (else 401, `invalid_api_key`), passed to the fake OpenAI-compatible model,
 *   whose answer is Qwen's.
 *
 * Every token it hands out is random, made of letters that are not hex digits, so a search of a core dump for one
 * never matches an id by chance.
 */
import { randomInt } from 'node:crypto'
import { QWEN_OAUTH_CLIENT_ID, type QwenOAuthCredentials } from '@nexgile/shared/config/provider-credentials'

export interface FakeQwenRequest {
  path: string
  /** How the request signed in: a live access token, one that no longer works, or none. */
  auth: 'token' | 'dead' | 'none'
}

export interface FakeQwen {
  /** `http://127.0.0.1:<port>`: stands in for `chat.qwen.ai` and the model's host. */
  url: string
  /** A sign-in file's contents for `resourceUrl`, whose access token runs out in `expiresInMs` (a new sign-in). */
  signIn(resourceUrl: string, expiresInMs: number): QwenOAuthCredentials
  /** Refresh requests: whether each was granted, and why not. */
  tokenRequests: Array<{ granted: boolean; reason?: string }>
  /** Every access and refresh token handed out, in order. */
  issued: string[]
  /** Requests to the model's host. */
  requests: FakeQwenRequest[]
  /** Every access token handed out so far stops working (revoked or run out early); refresh still works. */
  expireAccess(): void
  /** The sign-in is revoked: its access tokens stop working and a refresh is refused. */
  revoke(): void
  close(): Promise<void>
}

const LETTERS = 'ghijklmnopqrstuvwxyzGHIJKLMNOPQRSTUVWXYZ'
const tokenOf = (prefix: string, n: number) => `${prefix}${Array.from({ length: n }, () => LETTERS[randomInt(LETTERS.length)]).join('')}`

/** `model`: the fake OpenAI-compatible model's base URL (`http://127.0.0.1:<port>/v1`). */
export async function startFakeQwen(opts: { model: string }): Promise<FakeQwen> {
  const tokenRequests: FakeQwen['tokenRequests'] = []
  const issued: string[] = []
  const requests: FakeQwenRequest[] = []
  const live = new Set<string>()
  const dead = new Set<string>()
  let refresh = new Set<string>()
  let revoked = false
  const modelOrigin = new URL(opts.model).origin

  const issue = (expiresInMs: number) => {
    const access = tokenOf('qwenAT', 40)
    const next = tokenOf('qwenRT', 40)
    issued.push(access, next)
    live.add(access)
    refresh.add(next)
    return { access, refresh: next, expiresAt: Date.now() + expiresInMs }
  }

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      const url = new URL(req.url)
      if (url.pathname === '/api/v1/oauth2/token' && req.method === 'POST') {
        const form = new URLSearchParams(await req.text())
        const refuse = (reason: string, description: string) => {
          tokenRequests.push({ granted: false, reason })
          return Response.json({ error: reason, error_description: description }, { status: 400 })
        }
        if (form.get('grant_type') !== 'refresh_token') return refuse('unsupported_grant_type', 'Only the refresh token grant is supported.')
        if (form.get('client_id') !== QWEN_OAUTH_CLIENT_ID) return refuse('invalid_client', 'Unknown client.')
        const presented = form.get('refresh_token') ?? ''
        if (revoked || !refresh.has(presented)) return refuse('invalid_grant', 'The refresh token is invalid or has been revoked.')
        refresh.delete(presented)
        const { access, refresh: next } = issue(3600_000)
        tokenRequests.push({ granted: true })
        return Response.json({ access_token: access, refresh_token: next, token_type: 'Bearer', expires_in: 3600 })
      }
      if (url.pathname === '/v1/chat/completions' || url.pathname === '/v1/models') {
        const token = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') ?? '')?.[1] ?? ''
        const auth: FakeQwenRequest['auth'] = !token ? 'none' : live.has(token) && !dead.has(token) && !revoked ? 'token' : 'dead'
        requests.push({ path: url.pathname, auth })
        if (auth !== 'token') return Response.json({ error: { message: 'Incorrect API key provided.', type: 'invalid_request_error', code: 'invalid_api_key' } }, { status: 401 })
        const headers = new Headers(req.headers)
        headers.delete('authorization')
        headers.delete('host')
        const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer()
        const answer = await fetch(`${modelOrigin}${url.pathname}${url.search}`, { method: req.method, headers, ...(body ? { body } : {}) })
        return new Response(answer.body, { status: answer.status, headers: answer.headers })
      }
      return new Response('not found', { status: 404 })
    },
  })

  return {
    url: `http://127.0.0.1:${server.port}`,
    signIn(resourceUrl, expiresInMs) {
      const { access, refresh: next, expiresAt } = issue(expiresInMs)
      return { access_token: access, refresh_token: next, token_type: 'Bearer', expiry_date: expiresAt, resource_url: resourceUrl }
    },
    tokenRequests,
    issued,
    requests,
    expireAccess() {
      for (const token of live) dead.add(token)
    },
    revoke() {
      revoked = true
      refresh = new Set()
    },
    async close() {
      await server.stop(true)
    },
  }
}
