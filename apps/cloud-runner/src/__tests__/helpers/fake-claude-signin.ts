/**
 * RUN-23 tests: a stand-in for the two hosts a Claude Pro or Max sign-in uses, for the parts the cloud calls.
 *
 * - `POST /v1/oauth/token` (`platform.claude.com`), JSON as the shared sign-in sends it, with Claude Code's public
 *   client id: the authorization code grant (a code from `code()`, with a PKCE verifier and the redirect address) and
 *   the refresh token grant. Each grant hands out a new access token and a new refresh token (the old refresh token is
 *   used up, as a rotating OAuth server does), with the account and organization the code exchange names. An unknown
 *   or used-up refresh token, or any after `revoke()`, gets 400 `invalid_grant`.
 * - `/v1/messages` (`api.anthropic.com`): only with a live access token as `Authorization: Bearer` and the OAuth beta
 *   (`anthropic-beta: oauth-2025-04-20`), else 401 `authentication_error`; passed to the fake Anthropic Messages
 *   server, whose answer is Anthropic's. Any other path is 404 and recorded.
 *
 * Every token it hands out is random, made of letters that are not hex digits after Anthropic's prefixes, so a search
 * of a core dump for one never matches an id by chance.
 */
import { randomInt } from 'node:crypto'
import { CLAUDE_OAUTH_CONFIG } from '@nexgile/shared/auth'
import type { FakeAnthropicServer } from '../../../../electron/e2e/support/fake-anthropic-server.ts'

export interface FakeClaudeRequest {
  path: string
  /** How the request signed in: a live access token, one that no longer works, or none. */
  auth: 'token' | 'dead' | 'none'
  /** It named the OAuth beta. */
  beta: boolean
}

export interface FakeClaudeSignIn {
  /** `http://127.0.0.1:<port>`: stands in for `platform.claude.com` and `api.anthropic.com`. */
  url: string
  /** An authorization code the sign-in page would show (`<code>#<state>`, as the person pastes it). */
  code(state?: string): string
  /** Tokens of a new sign-in, as the code exchange would save them, whose access token runs out in `expiresInMs`. */
  signIn(expiresInMs: number): { accessToken: string; refreshToken: string; expiresAt: number }
  /** Token requests: which grant, whether it was granted, and why not. */
  tokenRequests: Array<{ grant: string; granted: boolean; reason?: string }>
  /** Every access and refresh token handed out, in order. */
  issued: string[]
  /** Requests to the Messages API and any other path of `api.anthropic.com`. */
  requests: FakeClaudeRequest[]
  /** Every access token handed out so far stops working (revoked or run out early); refresh still works. */
  expireAccess(): void
  /** The sign-in is revoked: its access tokens stop working and a refresh is refused. */
  revoke(): void
  close(): Promise<void>
}

export const OAUTH_BETA = 'oauth-2025-04-20'
/** Who the code exchange says signed in: clearly made up. */
export const FAKE_ACCOUNT = { uuid: '0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e', email_address: 'run23-signin@example.test' }
export const FAKE_ORGANIZATION = { uuid: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', name: 'RUN-23 test organization' }

const LETTERS = 'ghijklmnopqrstuvwxyzGHIJKLMNOPQRSTUVWXYZ'
const lettersOf = (n: number) => Array.from({ length: n }, () => LETTERS[randomInt(LETTERS.length)]).join('')

const authError = (message: string) => Response.json({ type: 'error', error: { type: 'authentication_error', message } }, { status: 401 })

export async function startFakeClaudeSignIn(opts: { anthropic: FakeAnthropicServer; expiresInSec?: number }): Promise<FakeClaudeSignIn> {
  const tokenRequests: FakeClaudeSignIn['tokenRequests'] = []
  const issued: string[] = []
  const requests: FakeClaudeRequest[] = []
  const codes = new Set<string>()
  const live = new Set<string>()
  const dead = new Set<string>()
  let refresh = new Set<string>()
  let revoked = false

  const issue = () => {
    const access = `sk-ant-oat01-${lettersOf(64)}`
    const next = `sk-ant-ort01-${lettersOf(64)}`
    issued.push(access, next)
    live.add(access)
    refresh.add(next)
    return { access, next }
  }
  const tokenAnswer = () => {
    const { access, next } = issue()
    return Response.json({
      token_type: 'Bearer',
      access_token: access,
      refresh_token: next,
      expires_in: opts.expiresInSec ?? 28_800,
      scope: 'user:inference user:profile',
      account: FAKE_ACCOUNT,
      organization: FAKE_ORGANIZATION,
    })
  }
  const refuse = (grant: string, status: number, error: string, description: string) => {
    tokenRequests.push({ grant, granted: false, reason: error })
    return Response.json({ error, error_description: description }, { status })
  }

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 0,
    async fetch(req) {
      const url = new URL(req.url)
      if (req.method === 'POST' && url.pathname === '/v1/oauth/token') {
        let body: Record<string, unknown>
        try {
          body = await req.json() as Record<string, unknown>
        } catch {
          return refuse('?', 400, 'invalid_request', 'Request body must be JSON')
        }
        const grant = String(body.grant_type ?? '')
        if (body.client_id !== CLAUDE_OAUTH_CONFIG.CLIENT_ID) return refuse(grant, 401, 'invalid_client', 'Client authentication failed')
        if (grant === 'authorization_code') {
          const code = String(body.code ?? '')
          if (!codes.delete(code) || !body.code_verifier || body.redirect_uri !== CLAUDE_OAUTH_CONFIG.REDIRECT_URI) {
            return refuse(grant, 400, 'invalid_grant', 'Invalid authorization code')
          }
          revoked = false
          tokenRequests.push({ grant, granted: true })
          return tokenAnswer()
        }
        if (grant === 'refresh_token') {
          const token = String(body.refresh_token ?? '')
          if (revoked || !refresh.has(token)) return refuse(grant, 400, 'invalid_grant', 'Refresh token not found or invalid')
          refresh.delete(token)
          tokenRequests.push({ grant, granted: true })
          return tokenAnswer()
        }
        return refuse(grant, 400, 'unsupported_grant_type', 'Unsupported grant type')
      }

      const headers = Object.fromEntries([...req.headers].map(([k, v]) => [k.toLowerCase(), v]))
      const bearer = /^Bearer (.+)$/.exec(headers.authorization ?? '')?.[1]
      const beta = (headers['anthropic-beta'] ?? '').split(',').map(s => s.trim()).includes(OAUTH_BETA)
      const auth: FakeClaudeRequest['auth'] = bearer && live.has(bearer) ? 'token' : bearer && dead.has(bearer) ? 'dead' : 'none'
      requests.push({ path: `${url.pathname}${url.search}`, auth, beta })
      if (req.method !== 'POST' || !url.pathname.startsWith('/v1/messages')) {
        return Response.json({ type: 'error', error: { type: 'not_found_error', message: 'Not found' } }, { status: 404 })
      }
      if (!beta && bearer) return authError('OAuth authentication is currently not supported.')
      if (auth === 'dead') return authError('OAuth token has expired. Please obtain a new token or refresh your existing token.')
      if (auth === 'none') return authError('Invalid bearer token')
      const upstream = await fetch(`${opts.anthropic.url}${url.pathname}${url.search}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'anthropic-version': headers['anthropic-version'] ?? '2023-06-01' },
        body: await req.text(),
      })
      return new Response(upstream.body, { status: upstream.status, headers: { 'content-type': upstream.headers.get('content-type') ?? 'application/json' } })
    },
  })

  const expireAccess = () => {
    for (const token of live) dead.add(token)
    live.clear()
  }
  return {
    url: `http://127.0.0.1:${server.port}`,
    code(state = lettersOf(16)) {
      const code = lettersOf(40)
      codes.add(code)
      return `${code}#${state}`
    },
    signIn(expiresInMs) {
      const { access, next } = issue()
      return { accessToken: access, refreshToken: next, expiresAt: Date.now() + expiresInMs }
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
