#!/usr/bin/env bun
/**
 * The fake OAuth MCP server of the local cloud stack (WEB-16 step 12, service `fake-oauth-mcp`, port 4130).
 * Development and tests only: with NEXGILE_ENV set to staging or production it exits 1 at once.
 *
 * Written after the desktop test's `startFakeRemoteMcp()` (apps/electron/e2e/mcp-servers.e2e.ts), copied rather than
 * imported so the desktop test stays as it is; a hand-written `node:http` server, no SDK:
 * - `GET /.well-known/oauth-authorization-server`: issuer, `authorization_endpoint`, `token_endpoint`,
 *   `registration_endpoint`, `code_challenge_methods_supported: ['S256']`;
 * - `POST /register`: 201 with `client_id: 'fake-client'`;
 * - `GET /authorize`: a small page with **Approve** and **Deny**, so the popup step is visible. Approve redirects to
 *   `redirect_uri` with `code` and `state`, Deny with `error=access_denied` and `state` (`GET /authorize/decide`);
 * - `POST /token`: `access_token: 'fake-access-token'`, a refresh token, `expires_in: 3600`, for a code it issued, once,
 *   with the PKCE verifier of its challenge and the same `redirect_uri` (else 400 `invalid_grant`); the refresh grant
 *   answers a new access token;
 * - `POST /mcp`: 401 without `Authorization: Bearer fake-access-token`; `initialize`, and `tools/list` with one tool
 *   `search`;
 * - `GET /healthz`: `{ ok: true }`.
 *
 * The token and registration endpoints and the issuer are named after the address the request came to (a runner
 * container reaches the server as `host.docker.internal:4130`), while the authorize page is the address a browser on
 * this computer opens (`--browser-url`, default `http://localhost:<port>`).
 *
 * Usage: bun infra/dev/fake-oauth-mcp.ts [--port 4130] [--host 127.0.0.1] [--browser-url http://localhost:4130]
 * (`--host 0.0.0.0` when runner containers must reach it without the stack's relay). Each request is logged on stdout
 * (method and path, never a code or token), so `infra/.data/logs/fake-oauth-mcp.log` is its request log.
 */
import { createHash, randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { refuseOutsideDevelopment } from './guard.ts'

export const FAKE_OAUTH_MCP_PORT = 4130
export const FAKE_ACCESS_TOKEN = 'fake-access-token'
export const FAKE_REFRESH_TOKEN = 'fake-refresh-token'
export const FAKE_CLIENT_ID = 'fake-client'
export const FAKE_TOOL = 'search'

export interface FakeOAuthMcpOptions {
  port?: number
  host?: string
  /** The authorize page's origin, as a browser on this computer opens it (default `http://localhost:<port>`). */
  browserUrl?: string
  log?: (line: string) => void
}

export interface FakeOAuthMcp {
  /** The server's own address (`http://<host>:<port>`); the MCP endpoint is `${url}/mcp`. */
  url: string
  /** Authorization headers the MCP endpoint received. */
  authorizations: string[]
  /** Authorization codes the token endpoint exchanged. */
  exchangedCodes: string[]
  /** Each `tools/call` the MCP endpoint answered with the token: the tool's name and its arguments. */
  toolCalls: Array<{ name: string; arguments: unknown }>
  /** `approve` or `deny`, for each answer given on the authorize page. */
  decisions: Array<'approve' | 'deny'>
  close(): Promise<void>
}

interface IssuedCode {
  challenge: string | null
  redirectUri: string
  used: boolean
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

export async function startFakeOAuthMcp(options: FakeOAuthMcpOptions = {}): Promise<FakeOAuthMcp> {
  const log = options.log ?? (() => {})
  const authorizations: string[] = []
  const exchangedCodes: string[] = []
  const toolCalls: FakeOAuthMcp['toolCalls'] = []
  const decisions: Array<'approve' | 'deny'> = []
  const codes = new Map<string, IssuedCode>()
  let browserUrl = options.browserUrl?.replace(/\/+$/, '') ?? ''

  const mcp = async (req: IncomingMessage, res: ServerResponse) => {
    authorizations.push(req.headers.authorization ?? '')
    if (req.headers.authorization !== `Bearer ${FAKE_ACCESS_TOKEN}`) {
      res.setHeader('www-authenticate', 'Bearer error="invalid_token"')
      return json(res, 401, { error: 'invalid_token', error_description: 'Missing Authorization header' })
    }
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
    if (msg.method === 'tools/call') toolCalls.push({ name: String(msg.params?.name ?? ''), arguments: msg.params?.arguments ?? null })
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

  const token = async (req: IncomingMessage, res: ServerResponse) => {
    const body = new URLSearchParams(await readBody(req))
    const grant = body.get('grant_type')
    if (grant === 'refresh_token') {
      if (body.get('refresh_token') !== FAKE_REFRESH_TOKEN) return json(res, 400, { error: 'invalid_grant' })
      return json(res, 200, { access_token: FAKE_ACCESS_TOKEN, refresh_token: FAKE_REFRESH_TOKEN, token_type: 'Bearer', expires_in: 3600 })
    }
    if (grant !== 'authorization_code') return json(res, 400, { error: 'unsupported_grant_type' })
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
    json(res, 200, { access_token: FAKE_ACCESS_TOKEN, refresh_token: FAKE_REFRESH_TOKEN, token_type: 'Bearer', expires_in: 3600 })
  }

  const server: Server = createServer(async (req, res) => {
    const host = req.headers.host ?? '127.0.0.1'
    const base = `http://${host}`
    const url = new URL(req.url ?? '/', base)
    log(`[fake-oauth-mcp] ${req.method} ${url.pathname}`)
    try {
      if (url.pathname === '/mcp') return await mcp(req, res)
      if (url.pathname === '/healthz') return json(res, 200, { ok: true })
      if (url.pathname === '/.well-known/oauth-authorization-server') {
        return json(res, 200, {
          issuer: base,
          authorization_endpoint: `${browserUrl}/authorize`,
          token_endpoint: `${base}/token`,
          registration_endpoint: `${base}/register`,
          response_types_supported: ['code'],
          grant_types_supported: ['authorization_code', 'refresh_token'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['none'],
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
        if (decision === 'approve') {
          const code = `fake-auth-code-${randomBytes(12).toString('base64url')}`
          codes.set(code, { challenge: url.searchParams.get('code_challenge') || null, redirectUri: target.toString(), used: false })
          target.searchParams.set('code', code)
        } else {
          target.searchParams.set('error', 'access_denied')
          target.searchParams.set('error_description', 'The person denied the request.')
        }
        target.searchParams.set('state', url.searchParams.get('state') ?? '')
        res.statusCode = 302
        res.setHeader('location', target.toString())
        res.end()
        return
      }
      if (url.pathname === '/token' && req.method === 'POST') return await token(req, res)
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
  return {
    url,
    authorizations,
    exchangedCodes,
    toolCalls,
    decisions,
    close: () => new Promise(resolve => {
      server.closeAllConnections?.()
      server.close(() => resolve())
    }),
  }
}

interface Args { port: number; host: string; browserUrl?: string }

export function parseArgs(argv: string[], env: Record<string, string | undefined> = process.env): Args {
  const args: Args = { port: Number(env.NEXGILE_DEV_OAUTH_MCP_PORT ?? FAKE_OAUTH_MCP_PORT), host: '127.0.0.1' }
  for (let i = 0; i < argv.length; i++) {
    const value = argv[i + 1]
    switch (argv[i]) {
      case '--port': args.port = Number(value); i++; break
      case '--host': args.host = String(value); i++; break
      case '--browser-url': args.browserUrl = String(value); i++; break
      default: throw new Error(`unknown option ${argv[i]}`)
    }
  }
  if (!Number.isInteger(args.port) || args.port < 0 || args.port > 65535) throw new Error(`--port ${args.port} is not a port number`)
  return args
}

async function main(): Promise<void> {
  refuseOutsideDevelopment('fake-oauth-mcp')
  const args = parseArgs(process.argv.slice(2))
  const server = await startFakeOAuthMcp({ port: args.port, host: args.host, ...(args.browserUrl ? { browserUrl: args.browserUrl } : {}), log: line => console.log(line) })
  console.log(`[fake-oauth-mcp] listening on ${server.url}: MCP ${server.url}/mcp (from a runner container http://host.docker.internal:${args.port}/mcp), sign-in page ${args.browserUrl ?? `http://localhost:${args.port}`}/authorize`)
  const stop = async () => {
    console.log(`[fake-oauth-mcp] stopping after ${server.exchangedCodes.length} sign-ins`)
    await server.close()
    process.exit(0)
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(`[fake-oauth-mcp] ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
