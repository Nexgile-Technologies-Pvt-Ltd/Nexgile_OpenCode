#!/usr/bin/env bun
/**
 * The fake OAuth MCP server of the local cloud stack (WEB-16 step 12, service `fake-oauth-mcp`, port 4130).
 * Development and tests only: with NEXGILE_ENV set to staging or production it exits 1 at once.
 *
 * Written after the desktop test's `startFakeRemoteMcp()` (apps/electron/e2e/mcp-servers.e2e.ts), copied rather than
 * imported so the desktop test stays as it is; a hand-written `node:http` server, no SDK:
 * - `GET /.well-known/oauth-authorization-server`: issuer, `authorization_endpoint`, `token_endpoint`,
 *   `registration_endpoint`, `revocation_endpoint`, `code_challenge_methods_supported: ['S256']`;
 * - `POST /register`: 201 with `client_id: 'fake-client'`;
 * - `GET /authorize`: a small page with **Approve** and **Deny**, so the popup step is visible. Approve redirects to
 *   `redirect_uri` with `code` and `state`, Deny with `error=access_denied` and `state` (`GET /authorize/decide`);
 * - `POST /token`: for a code it issued, once, with the PKCE verifier of its challenge and the same `redirect_uri`
 *   (else 400 `invalid_grant`), a new grant: its own access token (`fake-access-token-…`), its own refresh token
 *   (`fake-refresh-token-…`) and `expires_in` (3600 unless the sign-in asked for less, below). The refresh grant
 *   answers a new access token and rotates the refresh token: the one it replaced answers `invalid_grant` (OAuth 2.1
 *   for public clients);
 * - `POST /revoke` (RFC 7009): given either token of a grant, ends the whole grant (its refresh token and every access
 *   token it issued); always 200, an unknown token included (RFC 7009 §2.2);
 * - `POST /mcp`: 401 `invalid_token` without a live access token (unknown, expired, or of a revoked grant);
 *   `initialize`, and `tools/list` with one tool `search`;
 * - `GET /api/search?query=…` (WEB-16, for an API source that signs in with OAuth): JSON, with the same token rule;
 * - `GET /healthz`: `{ ok: true }`;
 * - development only, for tests that must see a refresh or a revoke on the stack's shared server (keyed by the sign-in's
 *   `state`, which only the test that started the sign-in knows): `GET /_dev/sign-in?state=…` answers that sign-in's
 *   counts (exchanges, refreshes, revocations, MCP tool calls, API calls, refused calls) and never a token, code or
 *   state; `POST /_dev/sign-in?state=…` with `{ "tokenLifetimeSeconds": n }` (1 to 86400) gives that sign-in's tokens
 *   that lifetime, before Approve is pressed;
 * - `/servers/<name>/mcp`: more servers, each with a sign-in of its own, in both versions of the protocol (CNX-11, #2019;
 *   `fake-oauth-mcp/servers.ts`). `GET /servers` lists them with what to enter. These refuse what the documents of the
 *   protocol say that a server has to refuse; the one above takes more than a real one does;
 * - `/tickets/mcp` and `/tickets/api/`: a ticket desk where each person signs in as themselves and sees their own tickets (CTL-7,
 *   #2387; `fake-oauth-mcp/tickets.ts`). `GET /tickets/record` says who did what;
 * - `/incidents/<run>/mcp`: the Grafana of a made-up incident (AUT-6, #2353; `fake-incidents.ts`).
 * - `/test-shop/<run>/`: the test environment of a made-up shop that asks for a sign-in (SHW-9, #2347; `fake-test-shop.ts`).
 *
 * Tokens are per sign-in, so one test revoking its grant never signs another out of the same shared server.
 *
 * The token and registration endpoints and the issuer are named after the address the request came to (a runner
 * container reaches the server as `host.docker.internal:4130`), while the authorize page is the address a browser on
 * this computer opens (`--browser-url`, default `http://localhost:<port>`).
 *
 * Usage: bun infra/dev/fake-oauth-mcp.ts [--port 4130] [--host 127.0.0.1] [--browser-url http://localhost:4130]
 * [--token-lifetime 3600] (`--host 0.0.0.0` when runner containers must reach it without the stack's relay). Each
 * request is logged on stdout (method and path, never a code or token), so `infra/.data/logs/fake-oauth-mcp.log` is its
 * request log.
 */
import { createHash, randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { FakeAdvisories } from './fake-advisories.ts'
import { FakeEditorStore } from './fake-editor-store.ts'
import { FakeIncidents } from './fake-incidents.ts'
import { FakeTestShops } from './fake-test-shop.ts'
import { MadeUpServers } from './fake-oauth-mcp/servers.ts'
import { TicketDesk } from './fake-oauth-mcp/tickets.ts'
import { refuseOutsideDevelopment } from './guard.ts'

export { BY_HAND, KEY, type KnownBy, type MadeUpKind, MadeUpServers, type OneServer, partsShop, type ProofWay, roomsDesk, type SignInKind } from './fake-oauth-mcp/servers.ts'

export const FAKE_OAUTH_MCP_PORT = 4130
/** The prefix of every access token the server issues (`fake-access-token-<random>`). */
export const FAKE_ACCESS_TOKEN = 'fake-access-token'
/** The prefix of every refresh token the server issues (`fake-refresh-token-<random>`). */
export const FAKE_REFRESH_TOKEN = 'fake-refresh-token'
export const FAKE_CLIENT_ID = 'fake-client'
export const FAKE_TOOL = 'search'
/** The lifetime of an access token unless the server or the sign-in says otherwise. */
export const DEFAULT_TOKEN_LIFETIME_SECONDS = 3600
const MAX_TOKEN_LIFETIME_SECONDS = 86_400

export interface FakeOAuthMcpOptions {
  port?: number
  host?: string
  /** The authorize page's origin, as a browser on this computer opens it (default `http://localhost:<port>`). */
  browserUrl?: string
  /** Seconds an access token lives (default 3600); a sign-in may ask for less through `/_dev/sign-in`. */
  tokenLifetimeSeconds?: number
  log?: (line: string) => void
  /** The time of the servers below `/servers/`, in milliseconds. */
  now?: () => number
}

/** What a test sees of one sign-in (keyed by its `state`). The HTTP view (`/_dev/sign-in`) leaves `tokens` out. */
export interface FakeSignIn {
  /** `pending` until its code is exchanged, then `active`, `revoked` once a revocation ended it. */
  status: 'pending' | 'active' | 'revoked'
  tokenLifetimeSeconds: number
  exchanges: number
  refreshes: number
  revocations: number
  /** MCP `tools/call` requests answered with one of its tokens. */
  toolCalls: number
  /** `/api/*` requests answered with one of its tokens. */
  apiCalls: number
  /** MCP or API requests refused with one of its tokens (expired, or the grant revoked). */
  refusedCalls: number
  /** In process only: every access and refresh token the grant was given, oldest first. */
  tokens: { access: string[]; refresh: string[] }
}

export interface FakeOAuthMcp {
  /** The server's own address (`http://<host>:<port>`); the MCP endpoint is `${url}/mcp`, the API `${url}/api/`. */
  url: string
  /** The servers below `/servers/`. */
  servers: MadeUpServers
  /** The ticket desk below `/tickets/`. */
  desk: TicketDesk
  /** The made-up incidents below `/incidents/`. */
  incidents: FakeIncidents
  /** Authorization headers the MCP endpoint received. */
  authorizations: string[]
  /** Authorization codes the token endpoint exchanged. */
  exchangedCodes: string[]
  /** Each `tools/call` the MCP endpoint answered with a live token: the tool's name and its arguments. */
  toolCalls: Array<{ name: string; arguments: unknown }>
  /** Each `/api/*` request answered with a live token: the path, the query and the token it carried. */
  apiCalls: Array<{ path: string; query: Record<string, string>; authorization: string }>
  /** Each revocation request: the hint it gave and what the token was. */
  revocations: Array<{ tokenTypeHint: string | null; kind: 'access_token' | 'refresh_token' | 'unknown' }>
  /** `approve` or `deny`, for each answer given on the authorize page. */
  decisions: Array<'approve' | 'deny'>
  /** The sign-in started with `state`, once its authorize page was answered; null before. */
  signIn(state: string): FakeSignIn | null
  close(): Promise<void>
}

interface IssuedCode {
  challenge: string | null
  redirectUri: string
  used: boolean
  state: string
}

interface Grant {
  state: string
  lifetimeSeconds: number
  refreshToken: string
  /** Each access token it issued and when it expires (epoch ms). */
  accessTokens: Map<string, number>
  revoked: boolean
  view: FakeSignIn
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > 1024 * 1024) {
        reject(new Error('body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

function json(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

/** The redirect back to the client, or null when `redirect_uri` is not an http(s) address. */
function redirectTarget(raw: string | null): URL | null {
  if (!raw) return null
  try {
    const url = new URL(raw)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

function authorizePage(query: URLSearchParams): string {
  const hidden = ['redirect_uri', 'state', 'code_challenge', 'code_challenge_method', 'client_id']
    .map(name => `<input type="hidden" name="${name}" value="${escapeHtml(query.get(name) ?? '')}">`).join('')
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Fake OAuth MCP server</title>
<style>body{font:16px system-ui,sans-serif;margin:2rem;max-width:28rem}button{font:inherit;padding:.5rem 1rem;margin-right:.5rem}</style></head>
<body><h1>Sign in to the fake MCP server</h1><p>The app asks to use the <strong>${FAKE_TOOL}</strong> tool for you. This is the local stack's fake provider.</p>
<form method="get" action="/authorize/decide">${hidden}<button type="submit" name="decision" value="approve">Approve</button><button type="submit" name="decision" value="deny">Deny</button></form>
</body></html>`
}

const newToken = (prefix: string) => `${prefix}-${randomBytes(18).toString('base64url')}`

function validLifetime(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_TOKEN_LIFETIME_SECONDS
}

export async function startFakeOAuthMcp(options: FakeOAuthMcpOptions = {}): Promise<FakeOAuthMcp> {
  const log = options.log ?? (() => {})
  const defaultLifetime = options.tokenLifetimeSeconds ?? DEFAULT_TOKEN_LIFETIME_SECONDS
  if (!validLifetime(defaultLifetime)) throw new Error(`tokenLifetimeSeconds must be a whole number from 1 to ${MAX_TOKEN_LIFETIME_SECONDS}`)
  const authorizations: string[] = []
  const exchangedCodes: string[] = []
  const toolCalls: FakeOAuthMcp['toolCalls'] = []
  const apiCalls: FakeOAuthMcp['apiCalls'] = []
  const revocations: FakeOAuthMcp['revocations'] = []
  const decisions: Array<'approve' | 'deny'> = []
  const codes = new Map<string, IssuedCode>()
  /** Sign-ins by state: a pending one (its lifetime asked for, or its page answered) or one with its grant. */
  const signIns = new Map<string, { lifetimeSeconds: number; grant: Grant | null; view: FakeSignIn }>()
  const byRefreshToken = new Map<string, Grant>()
  const byAccessToken = new Map<string, Grant>()
  let browserUrl = options.browserUrl?.replace(/\/+$/, '') ?? ''

  const signInOf = (state: string) => {
    let entry = signIns.get(state)
    if (!entry) {
      const view: FakeSignIn = { status: 'pending', tokenLifetimeSeconds: defaultLifetime, exchanges: 0, refreshes: 0, revocations: 0, toolCalls: 0, apiCalls: 0, refusedCalls: 0, tokens: { access: [], refresh: [] } }
      entry = { lifetimeSeconds: defaultLifetime, grant: null, view }
      signIns.set(state, entry)
    }
    return entry
  }

  const issueAccessToken = (grant: Grant) => {
    const token = newToken(FAKE_ACCESS_TOKEN)
    grant.accessTokens.set(token, Date.now() + grant.lifetimeSeconds * 1000)
    byAccessToken.set(token, grant)
    grant.view.tokens.access.push(token)
    return token
  }
  const tokenAnswer = (grant: Grant, accessToken: string) => ({ access_token: accessToken, refresh_token: grant.refreshToken, token_type: 'Bearer', expires_in: grant.lifetimeSeconds })

  /** The grant of a live access token in `authorization`, or why it is refused (401 `invalid_token`). */
  const authenticate = (authorization: string | undefined): { grant: Grant } | { refused: string; grant?: Grant } => {
    const match = /^Bearer (\S+)$/.exec(authorization ?? '')
    if (!match) return { refused: 'Missing Authorization header' }
    const grant = byAccessToken.get(match[1]!)
    if (!grant) return { refused: 'The access token is unknown' }
    if (grant.revoked) return { refused: 'The access token was revoked', grant }
    if ((grant.accessTokens.get(match[1]!) ?? 0) <= Date.now()) return { refused: 'The access token expired', grant }
    return { grant }
  }
  const refuse = (res: ServerResponse, outcome: { refused: string; grant?: Grant }) => {
    if (outcome.grant) outcome.grant.view.refusedCalls++
    res.setHeader('www-authenticate', `Bearer error="invalid_token", error_description="${outcome.refused}"`)
    json(res, 401, { error: 'invalid_token', error_description: outcome.refused })
  }

  const mcp = async (req: IncomingMessage, res: ServerResponse) => {
    authorizations.push(req.headers.authorization ?? '')
    const auth = authenticate(req.headers.authorization)
    if ('refused' in auth) return refuse(res, auth)
    if (req.method !== 'POST') {
      res.statusCode = 405
      res.end()
      return
    }
    let msg: { id?: number | string; method?: string; params?: { protocolVersion?: string; name?: string; arguments?: unknown } }
    try {
      msg = JSON.parse(await readBody(req))
    } catch {
      return json(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
    }
    if (msg.method === 'tools/call') {
      toolCalls.push({ name: String(msg.params?.name ?? ''), arguments: msg.params?.arguments ?? null })
      auth.grant.view.toolCalls++
    }
    if (msg.id === undefined) {
      res.statusCode = 202
      res.end()
      return
    }
    const result = msg.method === 'initialize'
      ? { protocolVersion: msg.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake-oauth-mcp', version: '1.0.0' } }
      : msg.method === 'tools/list'
        ? { tools: [{ name: FAKE_TOOL, description: 'Searches the fake documents', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } }] }
        : msg.method === 'tools/call'
          ? { content: [{ type: 'text', text: 'No documents match in the fake MCP server.' }] }
          : {}
    json(res, 200, { jsonrpc: '2.0', id: msg.id, result })
  }

  const api = (req: IncomingMessage, res: ServerResponse, url: URL) => {
    const auth = authenticate(req.headers.authorization)
    if ('refused' in auth) return refuse(res, auth)
    if (url.pathname !== '/api/search' || req.method !== 'GET') return json(res, 404, { error: 'not_found', error_description: 'The fake API has GET /api/search?query=… only.' })
    const query = Object.fromEntries(url.searchParams)
    apiCalls.push({ path: url.pathname, query, authorization: req.headers.authorization ?? '' })
    auth.grant.view.apiCalls++
    json(res, 200, { query: query.query ?? '', results: [], message: 'No documents match in the fake API.' })
  }

  const token = async (req: IncomingMessage, res: ServerResponse) => {
    const body = new URLSearchParams(await readBody(req))
    const grantType = body.get('grant_type')
    if (grantType === 'refresh_token') {
      const grant = byRefreshToken.get(body.get('refresh_token') ?? '')
      if (!grant || grant.revoked) return json(res, 400, { error: 'invalid_grant', error_description: 'The refresh token is unknown, was replaced or was revoked.' })
      // Rotation: the refresh token just used stops working
      byRefreshToken.delete(grant.refreshToken)
      grant.refreshToken = newToken(FAKE_REFRESH_TOKEN)
      byRefreshToken.set(grant.refreshToken, grant)
      grant.view.tokens.refresh.push(grant.refreshToken)
      grant.view.refreshes++
      return json(res, 200, tokenAnswer(grant, issueAccessToken(grant)))
    }
    if (grantType !== 'authorization_code') return json(res, 400, { error: 'unsupported_grant_type' })
    const code = body.get('code') ?? ''
    const issued = codes.get(code)
    if (!issued || issued.used) return json(res, 400, { error: 'invalid_grant', error_description: 'The code is unknown or was used.' })
    issued.used = true
    if (issued.redirectUri !== body.get('redirect_uri')) return json(res, 400, { error: 'invalid_grant', error_description: 'redirect_uri differs.' })
    if (issued.challenge) {
      const verifier = body.get('code_verifier') ?? ''
      if (createHash('sha256').update(verifier).digest('base64url') !== issued.challenge) return json(res, 400, { error: 'invalid_grant', error_description: 'PKCE check failed.' })
    }
    exchangedCodes.push(code)
    const entry = signInOf(issued.state)
    const grant: Grant = { state: issued.state, lifetimeSeconds: entry.lifetimeSeconds, refreshToken: newToken(FAKE_REFRESH_TOKEN), accessTokens: new Map(), revoked: false, view: entry.view }
    byRefreshToken.set(grant.refreshToken, grant)
    entry.grant = grant
    entry.view.status = 'active'
    entry.view.exchanges++
    entry.view.tokens.refresh.push(grant.refreshToken)
    json(res, 200, tokenAnswer(grant, issueAccessToken(grant)))
  }

  const revoke = async (req: IncomingMessage, res: ServerResponse) => {
    const body = new URLSearchParams(await readBody(req))
    const value = body.get('token') ?? ''
    if (!value) return json(res, 400, { error: 'invalid_request', error_description: 'token is missing.' })
    const byRefresh = byRefreshToken.get(value)
    const grant = byRefresh ?? byAccessToken.get(value)
    revocations.push({ tokenTypeHint: body.get('token_type_hint'), kind: byRefresh ? 'refresh_token' : grant ? 'access_token' : 'unknown' })
    if (grant && !grant.revoked) {
      // The whole grant ends: its refresh token and every access token it issued (RFC 7009 §2.1)
      grant.revoked = true
      byRefreshToken.delete(grant.refreshToken)
      grant.view.status = 'revoked'
      grant.view.revocations++
    }
    res.statusCode = 200
    res.setHeader('cache-control', 'no-store')
    res.end()
  }

  const dev = async (req: IncomingMessage, res: ServerResponse, url: URL) => {
    const state = url.searchParams.get('state') ?? ''
    if (url.pathname !== '/_dev/sign-in' || !state) return json(res, 404, { error: 'not_found' })
    if (req.method === 'POST') {
      let body: { tokenLifetimeSeconds?: unknown } = {}
      try { body = JSON.parse(await readBody(req)) } catch { /* answered below */ }
      if (!validLifetime(body.tokenLifetimeSeconds)) return json(res, 400, { error: 'invalid_request', error_description: `tokenLifetimeSeconds must be a whole number from 1 to ${MAX_TOKEN_LIFETIME_SECONDS}.` })
      const entry = signInOf(state)
      if (entry.grant) return json(res, 409, { error: 'already_exchanged', error_description: 'Set the lifetime before Approve is pressed.' })
      entry.lifetimeSeconds = body.tokenLifetimeSeconds
      entry.view.tokenLifetimeSeconds = body.tokenLifetimeSeconds
      res.statusCode = 204
      res.end()
      return
    }
    if (req.method !== 'GET') return json(res, 405, { error: 'method_not_allowed' })
    const entry = signIns.get(state)
    if (!entry) return json(res, 404, { error: 'not_found', error_description: 'No sign-in with that state.' })
    const { tokens: _tokens, ...counts } = entry.view
    json(res, 200, counts)
  }

  const servers = new MadeUpServers(options.now)
  const editorStore = new FakeEditorStore()
  const advisories = new FakeAdvisories()
  const desk = new TicketDesk(options.now, () => browserUrl || null)
  const incidents = new FakeIncidents(options.now)
  const testShops = new FakeTestShops(options.now)
  const server: Server = createServer(async (req, res) => {
    const host = req.headers.host ?? '127.0.0.1'
    const base = `http://${host}`
    const url = new URL(req.url ?? '/', base)
    log(`[fake-oauth-mcp] ${req.method} ${url.pathname}`)
    try {
      if (await servers.answer(req, res, url)) return
      if (await desk.answer(req, res, url)) return
      if (await incidents.handle(req, res)) return
      if (await testShops.answer(req, res, url, () => readBody(req))) return
      if (await editorStore.answer(req, res, url, () => readBody(req))) return
      if (await advisories.handle(req, res)) return
      if (url.pathname === '/mcp') return await mcp(req, res)
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return api(req, res, url)
      if (url.pathname.startsWith('/_dev/')) return await dev(req, res, url)
      if (url.pathname === '/healthz') return json(res, 200, { ok: true })
      if (url.pathname === '/.well-known/oauth-authorization-server') {
        return json(res, 200, {
          issuer: base,
          authorization_endpoint: `${browserUrl}/authorize`,
          token_endpoint: `${base}/token`,
          registration_endpoint: `${base}/register`,
          revocation_endpoint: `${base}/revoke`,
          response_types_supported: ['code'],
          grant_types_supported: ['authorization_code', 'refresh_token'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['none'],
          revocation_endpoint_auth_methods_supported: ['none'],
        })
      }
      if (url.pathname === '/register' && req.method === 'POST') {
        let body: { redirect_uris?: unknown } = {}
        try { body = JSON.parse(await readBody(req)) } catch { /* an empty registration */ }
        return json(res, 201, { client_id: FAKE_CLIENT_ID, redirect_uris: Array.isArray(body.redirect_uris) ? body.redirect_uris : [], token_endpoint_auth_method: 'none' })
      }
      if (url.pathname === '/authorize' && req.method === 'GET') {
        if (!redirectTarget(url.searchParams.get('redirect_uri'))) return json(res, 400, { error: 'invalid_request', error_description: 'redirect_uri is missing or not an http(s) address.' })
        res.statusCode = 200
        res.setHeader('content-type', 'text/html; charset=utf-8')
        res.setHeader('cache-control', 'no-store')
        res.end(authorizePage(url.searchParams))
        return
      }
      if (url.pathname === '/authorize/decide' && req.method === 'GET') {
        const target = redirectTarget(url.searchParams.get('redirect_uri'))
        const decision = url.searchParams.get('decision')
        if (!target || (decision !== 'approve' && decision !== 'deny')) return json(res, 400, { error: 'invalid_request' })
        decisions.push(decision)
        const state = url.searchParams.get('state') ?? ''
        if (decision === 'approve') {
          const code = `fake-auth-code-${randomBytes(12).toString('base64url')}`
          codes.set(code, { challenge: url.searchParams.get('code_challenge') || null, redirectUri: target.toString(), used: false, state })
          signInOf(state)
          target.searchParams.set('code', code)
        } else {
          target.searchParams.set('error', 'access_denied')
          target.searchParams.set('error_description', 'The person denied the request.')
        }
        target.searchParams.set('state', state)
        res.statusCode = 302
        res.setHeader('location', target.toString())
        res.end()
        return
      }
      if (url.pathname === '/token' && req.method === 'POST') return await token(req, res)
      if (url.pathname === '/revoke' && req.method === 'POST') return await revoke(req, res)
      json(res, 404, { error: 'not_found' })
    } catch (error) {
      if (!res.headersSent) json(res, 500, { error: 'server_error', error_description: error instanceof Error ? error.message : String(error) })
    }
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? FAKE_OAUTH_MCP_PORT, options.host ?? '127.0.0.1', () => resolve())
  })
  const { port } = server.address() as AddressInfo
  const listenHost = options.host ?? '127.0.0.1'
  const url = `http://${listenHost === '0.0.0.0' ? '127.0.0.1' : listenHost}:${port}`
  if (!browserUrl) browserUrl = `http://localhost:${port}`
  servers.at = url
  return {
    url,
    servers,
    desk,
    incidents,
    authorizations,
    exchangedCodes,
    toolCalls,
    apiCalls,
    revocations,
    decisions,
    signIn: (state) => {
      const view = signIns.get(state)?.view
      return view ? { ...view, tokens: { access: [...view.tokens.access], refresh: [...view.tokens.refresh] } } : null
    },
    close: () => new Promise(resolve => {
      server.closeAllConnections?.()
      server.close(() => resolve())
    }),
  }
}

interface Args { port: number; host: string; browserUrl?: string; tokenLifetimeSeconds?: number }

export function parseArgs(argv: string[], env: Record<string, string | undefined> = process.env): Args {
  const args: Args = { port: Number(env.NEXGILE_DEV_OAUTH_MCP_PORT ?? FAKE_OAUTH_MCP_PORT), host: '127.0.0.1' }
  for (let i = 0; i < argv.length; i++) {
    const value = argv[i + 1]
    switch (argv[i]) {
      case '--port': args.port = Number(value); i++; break
      case '--host': args.host = String(value); i++; break
      case '--browser-url': args.browserUrl = String(value); i++; break
      case '--token-lifetime': args.tokenLifetimeSeconds = Number(value); i++; break
      default: throw new Error(`unknown option ${argv[i]}`)
    }
  }
  if (!Number.isInteger(args.port) || args.port < 0 || args.port > 65535) throw new Error(`--port ${args.port} is not a port number`)
  if (args.tokenLifetimeSeconds !== undefined && !validLifetime(args.tokenLifetimeSeconds)) throw new Error(`--token-lifetime ${args.tokenLifetimeSeconds} is not a whole number of seconds from 1 to ${MAX_TOKEN_LIFETIME_SECONDS}`)
  return args
}

async function main(): Promise<void> {
  refuseOutsideDevelopment('fake-oauth-mcp')
  const args = parseArgs(process.argv.slice(2))
  const server = await startFakeOAuthMcp({
    port: args.port,
    host: args.host,
    ...(args.browserUrl ? { browserUrl: args.browserUrl } : {}),
    ...(args.tokenLifetimeSeconds ? { tokenLifetimeSeconds: args.tokenLifetimeSeconds } : {}),
    log: line => console.log(line),
  })
  console.log(`[fake-oauth-mcp] listening on ${server.url}: MCP ${server.url}/mcp, API ${server.url}/api/ (from a runner container http://host.docker.internal:${args.port}/mcp), sign-in page ${args.browserUrl ?? `http://localhost:${args.port}`}/authorize`)
  const stop = async () => {
    console.log(`[fake-oauth-mcp] stopping after ${server.exchangedCodes.length} sign-ins`)
    await server.close()
    process.exit(0)
  }
  // the types of the Runtime's packages know no signals of a process
  const signals = process as unknown as { on(event: 'SIGINT' | 'SIGTERM', listener: () => void): void }
  signals.on('SIGINT', () => void stop())
  signals.on('SIGTERM', () => void stop())
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(`[fake-oauth-mcp] ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
