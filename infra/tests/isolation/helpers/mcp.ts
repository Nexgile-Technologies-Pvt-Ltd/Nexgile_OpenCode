/**
 * The Specs MCP endpoint (HND-01) as a coding agent reaches it, for the specs suite's MCP cases (OPS-12 step 8): a
 * token of each kind a client can hold, and a tool call.
 *
 * - `personalMcpToken`: a personal API token (PLT-14, HND-04: `ngp_…`) made in one organisation, which acts as its
 *   owner in that organisation only. Each case revokes the ones it made.
 * - `oauthMcpToken`: an OAuth access token for `/mcp` (HND-06: `ngat_…`) through the public flow a client follows:
 *   dynamic client registration, authorize with PKCE (S256), the person's consent with their session, and the code
 *   exchange. The registered client is kept in `infra/.data/isolation/oauth-client.json` and used again (registration
 *   allows 10 an hour from one address, and one live grant per person and client means runs do not pile up grants); a
 *   client the platform no longer knows is registered again. Against staging the client is registered for the run.
 * - `mcpCall`: one JSON-RPC `tools/call` (the endpoint is stateless, so no session is opened), answered with the
 *   tool's `structuredContent` and whether it is an error; `mcpRequest` any other request (`initialize`, `tools/list`).
 */
import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { call, callOk, type Session } from './http.ts'
import { DATA_DIR, type IsolationTarget } from './target.ts'

export const MCP_PROTOCOL_VERSION = '2025-11-25'
export const OAUTH_CLIENT_FILE = join(DATA_DIR, 'isolation', 'oauth-client.json')
/** The client's redirect URI: a loopback one, as command-line agents register (nothing listens: the code is read from the 302). */
const REDIRECT_URI = 'http://127.0.0.1:53682/callback'

export interface McpToken {
  kind: 'api token' | 'oauth'
  token: string
  /** Ends the token (revokes the API token, or the person's grant to the client). */
  revoke(): Promise<void>
}

export interface ToolAnswer {
  /** The HTTP status of `/mcp`. */
  status: number
  isError: boolean
  structured: Record<string, unknown> | null
  /** The whole answer's text, to look for values that must not be there. */
  text: string
}

/** A personal API token of `who` made in `orgId` (HND-04), with `scopes`. */
export async function personalMcpToken(target: IsolationTarget, who: Session, orgId: string, scopes: string[] = ['specs:read', 'specs:write', 'feedback:write']): Promise<McpToken> {
  const made = await callOk<{ token: string; apiToken: { id: string } }>(target, who, 'POST', `/api/v1/orgs/${orgId}/me/api-tokens`, { name: `isolation (OPS-12) MCP ${randomBytes(4).toString('hex')}`, scopes, expiresInDays: 1 }, 201)
  return {
    kind: 'api token',
    token: made.token,
    revoke: async () => {
      await call(target, who, 'DELETE', `/api/v1/orgs/${orgId}/me/api-tokens/${made.apiToken.id}`)
    },
  }
}

async function registerClient(target: IsolationTarget): Promise<string> {
  const res = await fetch(`${target.web}/api/v1/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ client_name: 'Isolation suite (OPS-12)', redirect_uris: [REDIRECT_URI], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }),
    signal: AbortSignal.timeout(15_000),
  })
  const body = (await res.json().catch(() => null)) as { client_id?: string; error?: string } | null
  if (res.status !== 201 || !body?.client_id) throw new Error(`registering an OAuth client answered ${res.status}: ${JSON.stringify(body).slice(0, 200)}`)
  return body.client_id
}

function keptClient(target: IsolationTarget, file: string): string | null {
  if (!target.local || !existsSync(file)) return null
  try {
    return (JSON.parse(readFileSync(file, 'utf8')) as { clientId?: string }).clientId ?? null
  } catch {
    return null
  }
}

function keepClient(target: IsolationTarget, file: string, clientId: string): void {
  if (!target.local) return
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify({ clientId }, null, 2)}\n`)
  chmodSync(file, 0o600)
}

/** `GET /api/v1/oauth/authorize` with PKCE: the consent request's id, or null when the client is unknown. */
async function authorize(target: IsolationTarget, clientId: string, challenge: string, state: string, scopes: string[]): Promise<string | null> {
  const url = new URL('/api/v1/oauth/authorize', target.web)
  for (const [k, v] of Object.entries({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT_URI, code_challenge: challenge, code_challenge_method: 'S256', state, resource: `${target.web}/mcp`, scope: scopes.join(' ') })) url.searchParams.set(k, v)
  const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15_000) })
  const location = res.headers.get('location') ?? ''
  const request = /[?&]request=([^&]+)/.exec(location)?.[1]
  if (res.status === 302 && request) return decodeURIComponent(request)
  if (res.status === 302 && /\/oauth\/error\?code=unknown_client\b/.test(location)) return null
  throw new Error(`authorize answered ${res.status} to ${location.slice(0, 200)}`)
}

/** An OAuth access token of `who` for `/mcp` (HND-06), through registration, PKCE, consent and the code exchange. */
export async function oauthMcpToken(target: IsolationTarget, who: Session, scopes: string[] = ['specs:read', 'specs:write'], file = OAUTH_CLIENT_FILE): Promise<McpToken> {
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const state = randomBytes(12).toString('base64url')
  let clientId = keptClient(target, file)
  let request = clientId ? await authorize(target, clientId, challenge, state, scopes) : null
  if (!request) {
    clientId = await registerClient(target)
    keepClient(target, file, clientId)
    request = await authorize(target, clientId, challenge, state, scopes)
    if (!request) throw new Error(`the OAuth client ${clientId} was refused right after its registration`)
  }
  // The consent page: the person reads the request (which claims it for them), then allows it
  await callOk(target, who, 'GET', `/api/v1/oauth/requests/${encodeURIComponent(request)}`)
  const decided = await callOk<{ redirectTo: string }>(target, who, 'POST', `/api/v1/oauth/requests/${encodeURIComponent(request)}/decision`, { allow: true })
  const back = new URL(decided.redirectTo)
  const code = back.searchParams.get('code')
  if (!code || back.searchParams.get('state') !== state) throw new Error(`the consent did not answer a code for this state: ${decided.redirectTo.replace(/code=[^&]+/, 'code=…').slice(0, 200)}`)
  const res = await fetch(`${target.web}/api/v1/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: clientId!, redirect_uri: REDIRECT_URI, code_verifier: verifier }).toString(),
    signal: AbortSignal.timeout(15_000),
  })
  const tokens = (await res.json().catch(() => null)) as { access_token?: string; error?: string } | null
  if (res.status !== 200 || !tokens?.access_token) throw new Error(`the code exchange answered ${res.status}: ${tokens?.error ?? 'no token'}`)
  return {
    kind: 'oauth',
    token: tokens.access_token,
    revoke: async () => {
      // the person's grant to the client ends every token of it (Connected apps → Disconnect)
      const { grants } = await callOk<{ grants: Array<{ id: string; client: { id: string } }> }>(target, who, 'GET', '/api/v1/me/oauth-grants')
      for (const g of grants.filter((x) => x.client.id === clientId)) await call(target, who, 'DELETE', `/api/v1/me/oauth-grants/${g.id}`)
    },
  }
}

let nextId = 1

/** One JSON-RPC request of `method` (`initialize`, `tools/list`) sent with `token`: its `result`, or null. */
export async function mcpRequest<T>(target: IsolationTarget, token: McpToken, method: string, params: Record<string, unknown> = {}): Promise<T | null> {
  const res = await fetch(`${target.web}/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': MCP_PROTOCOL_VERSION },
    body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
    signal: AbortSignal.timeout(30_000),
  })
  const text = await res.text()
  if (res.status !== 200) throw new Error(`/mcp ${method} answered ${res.status}: ${text.slice(0, 200)}`)
  try {
    return (JSON.parse(text) as { result?: T }).result ?? null
  } catch {
    return null
  }
}

/** One `tools/call` of `name` with `args`, sent with `token`. */
export async function mcpCall(target: IsolationTarget, token: McpToken, name: string, args: Record<string, unknown>): Promise<ToolAnswer> {
  const res = await fetch(`${target.web}/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': MCP_PROTOCOL_VERSION },
    body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name, arguments: args } }),
    signal: AbortSignal.timeout(30_000),
  })
  const text = await res.text()
  type ToolResult = { isError?: boolean; structuredContent?: Record<string, unknown> }
  let result: ToolResult | null
  try {
    result = (JSON.parse(text) as { result?: ToolResult }).result ?? null
  } catch {
    result = null
  }
  return { status: res.status, isError: result?.isError === true, structured: result?.structuredContent ?? null, text }
}

/** An answer as it compares with another: its status, error flag and content, each of `refs` replaced by `<ref>`. */
export function comparableTool(a: ToolAnswer, refs: readonly string[]): string {
  let s = `${a.status} ${a.isError} ${JSON.stringify(a.structured)}`
  for (const r of [...refs].sort((x, y) => y.length - x.length)) s = s.split(r).join('<ref>')
  return s
}
