/**
 * `POST /mcp` (HND-01 step 2), after the gate (gate.ts) and the route binder: the binder has checked the body size and
 * type, the OAuth access token for `/mcp` (HND-06, 401 with the `resource_metadata` challenge), that the token holds
 * `specs:read` or `specs:write`, and the person's acceptance of the legal documents (OPS-14). Then, here:
 *
 * 1. The body is parsed once; a body that is not JSON answers the JSON-RPC parse error.
 * 2. Scope: a `tools/call` of a write tool needs `specs:write`, otherwise 403 with `WWW-Authenticate: Bearer
 *    error="insufficient_scope", scope="specs:read specs:write", resource_metadata="…"` so the client can ask for more.
 *    An array body (older clients send batches, which the pinned SDK still accepts) is checked message by message. A
 *    tool the client's allow-list refuses is left to the server, which answers `forbidden`.
 * 2.5 The grant's hourly limits (limits.ts): 429 with `Retry-After` before any tool runs.
 * 3. An `initialize` keeps its `clientInfo` `{ name, version }` on the grant (`last_client_info.mcpClient`); a
 *    `tools/call` reads it back, so the item history and the audit log name the client in a stateless server.
 * 4. A server and a transport for this request only (stateless, JSON answers): any platform-api instance answers any
 *    request. Both are closed when the answer is read.
 * 5. Every request whose body was read is counted in `mcp_requests_total{method,status}` and logged as `mcp.request`
 *    (method, status, duration, grant id; never the token or the arguments), the 403 and 429 above included; each tool
 *    call is recorded by audit.ts (step 6). A write tool refused for the token's scope runs no tool but is still a
 *    `denied` `mcp.tool_called` event.
 */
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import type { Routes } from '@nexgile/platform-client'
import { SPECS_MCP_PATH, SPECS_MCP_TOOLS, isSpecsMcpToolName } from '@nexgile/platform-client/mcp-tools'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { OAuthPrincipal, RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { bearerToken } from '../http/middleware/authenticate.ts'
import { cut } from '../modules/identity/store.ts'
import { issuerOf } from '../modules/oauth/metadata.ts'
import { toMcpAuthInfo } from '../modules/oauth/verify.ts'
import { clientInfoOf, specsActorOf, type McpClientInfo } from './actor.ts'
import { newCallScope, toolCallRecorder } from './audit.ts'
import { clientMayCall } from './client-tools.ts'
import { jsonRpcErrorBody } from './errors.ts'
import { chargeGrant, chargeOf } from './limits.ts'
import { createMcpMetrics, methodLabelOf } from './metrics.ts'
import { createSpecsMcpServer } from './server.ts'
import { dbMcpStore, type McpStore } from './store.ts'
import type { McpToolDeps } from './tools/define.ts'

/** The scopes a write tool's challenge asks for. */
export const WRITE_SCOPES = ['specs:read', 'specs:write'] as const

interface JsonRpcRequestLike {
  method?: unknown
  params?: unknown
}

/** The messages of a body: an array of them, or one. */
export function messagesOf(body: unknown): unknown[] {
  return Array.isArray(body) ? body : [body]
}

function isRequest(message: unknown, method: string): message is JsonRpcRequestLike {
  return typeof message === 'object' && message !== null && (message as JsonRpcRequestLike).method === method
}

/** The name of a `tools/call` message's tool, or null. */
function calledTool(message: unknown): string | null {
  if (!isRequest(message, 'tools/call')) return null
  const name = (message.params as { name?: unknown } | undefined)?.name
  return typeof name === 'string' ? name : null
}

/**
 * The write tools `body` calls that need `specs:write` from this client: every message of an array body counts.
 * A tool the client's allow-list refuses is not listed (the server answers it `forbidden`).
 */
export function writeToolsCalled(body: unknown, clientId: string): string[] {
  const out: string[] = []
  for (const message of messagesOf(body)) {
    const name = calledTool(message)
    if (name && isSpecsMcpToolName(name) && SPECS_MCP_TOOLS[name].access === 'write' && clientMayCall(clientId, name)) out.push(name)
  }
  return out
}

/** 403 for a write tool called with a token without `specs:write`, with the challenge a client follows to ask for it. */
export function insufficientScope(publicUrl: string, tools: readonly string[]): ApiError {
  const metadata = `${issuerOf(publicUrl)}/.well-known/oauth-protected-resource${SPECS_MCP_PATH}`
  return new ApiError('forbidden', `${tools.join(', ')} changes things: this needs the specs:write scope. Sign in again and allow changes.`, {
    headers: { 'WWW-Authenticate': `Bearer error="insufficient_scope", scope="${WRITE_SCOPES.join(' ')}", resource_metadata="${metadata}"` },
    details: { requiredScopes: [...WRITE_SCOPES], tools: [...tools] },
  })
}

/** The request headers the transport reads (the body was read already, so its length goes). */
function transportHeaders(headers: Headers): Headers {
  const out = new Headers(headers)
  out.delete('content-length')
  out.delete('transfer-encoding')
  return out
}

function oauthPrincipal(ctx: RequestContext): OAuthPrincipal {
  if (ctx.principal.kind !== 'oauth') throw new ApiError('unauthenticated')
  return ctx.principal
}

export function mcpHandlers(deps: AppDeps, store: McpStore = dbMcpStore(deps.db)): { 'mcp.post': HandlerDef<Routes['mcp.post']> } {
  const toolDeps: McpToolDeps = { app: deps, store }
  const metrics = createMcpMetrics(deps.metrics.registry)

  /** Steps 2 to 4 for a parsed body. */
  async function answerMcp(ctx: RequestContext, principal: OAuthPrincipal, body: unknown): Promise<{ body: Uint8Array; contentType: string; status: number }> {
    const meta = { requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) }
    const writes = writeToolsCalled(body, principal.clientId)
    if (writes.length > 0 && !principal.scopes.includes('specs:write')) {
      ctx.log.info('MCP write tool refused: the token has no specs:write', { event: 'mcp_insufficient_scope', tool: writes[0], grant_id: principal.grantId })
      const record = toolCallRecorder(deps, metrics, { principal, client: null, meta, log: ctx.log })
      for (const message of messagesOf(body)) {
        const tool = calledTool(message)
        if (tool && writes.includes(tool)) {
          await record({ tool, code: 'insufficient_scope', durationMs: 0, input: ((message as JsonRpcRequestLike).params as { arguments?: unknown } | undefined)?.arguments, scope: newCallScope() })
        }
      }
      throw insufficientScope(deps.config.publicUrl, writes)
    }
    const over = await chargeGrant(deps.rateLimitStore, deps.config.mcp, principal.grantId, chargeOf(body, principal.clientId), deps.now())
    if (over) {
      ctx.log.warn('Rate limit reached', { event: 'rate_limited', route: ctx.route.id, reason: over.limit, retry_after_s: over.retryAfter })
      throw over.error
    }
    const messages = messagesOf(body)
    const init = messages.find((m) => isRequest(m, 'initialize')) as JsonRpcRequestLike | undefined
    let client: McpClientInfo | null = null
    if (init) {
      client = clientInfoOf(init.params)
      if (client) {
        await store.recordClientInfo(principal.userId, principal.grantId, client).catch((err: unknown) => {
          ctx.log.warn('MCP client name could not be kept on the grant', { event: 'mcp_client_info_failed', grant_id: principal.grantId, err })
        })
      }
    } else if (messages.some((m) => calledTool(m) !== null)) {
      client = await store.clientInfo(principal.userId, principal.grantId)
    }
    const server = createSpecsMcpServer(toolDeps, {
      principal,
      actor: specsActorOf(principal, client),
      client,
      requestId: ctx.requestId,
      meta,
      log: ctx.log,
      signal: ctx.signal,
      scope: newCallScope(),
      recordCall: toolCallRecorder(deps, metrics, { principal, client, meta, log: ctx.log }),
    })
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    try {
      await server.connect(transport)
      const request = new Request(new URL(SPECS_MCP_PATH, deps.config.publicUrl).href, { method: 'POST', headers: transportHeaders(ctx.headers) })
      const token = bearerToken(ctx.headers.get('authorization')) ?? ''
      const res = await transport.handleRequest(request, { authInfo: toMcpAuthInfo(principal, token), parsedBody: body })
      const answer = new Uint8Array(await res.arrayBuffer())
      return { body: answer, contentType: res.headers.get('content-type') ?? 'application/json', status: res.status }
    } finally {
      await server.close()
    }
  }

  return {
    'mcp.post': {
      // The token is the person's and every tool checks the person's role through SPC-01's authorizeSpecs.
      authz: async (ctx) => (ctx.principal.kind === 'oauth' ? 'allow' : 'deny'),
      rateLimit: { key: 'user', limit: deps.config.mcp.callsPerHourPerUser, windowSeconds: 3600 },
      audit: { none: 'the request changes nothing itself; each tool records what it changes through the SPC services and the tool call (HND-01 step 6)' },
      async handle(ctx, { bodyStream }) {
        const principal = oauthPrincipal(ctx)
        const started = performance.now()
        metrics.seen(principal.grantId, deps.now())
        const text = await new Response(bodyStream ?? null).text()
        let body: unknown
        let method: ReturnType<typeof methodLabelOf> = 'other'
        let status = 500
        try {
          try {
            body = JSON.parse(text)
          } catch {
            status = 400
            return { body: jsonRpcErrorBody(-32700, 'Parse error: the body is not JSON'), contentType: 'application/json', status }
          }
          method = methodLabelOf(body)
          const answer = await answerMcp(ctx, principal, body)
          status = answer.status
          return answer
        } catch (err) {
          status = err instanceof ApiError ? err.status : 500
          throw err
        } finally {
          const durationMs = Math.round(performance.now() - started)
          metrics.requests.inc({ method, status: String(status) })
          ctx.log.info('MCP request', { event: 'mcp.request', method, status, duration_ms: durationMs, grant_id: principal.grantId })
        }
      },
    },
  }
}
