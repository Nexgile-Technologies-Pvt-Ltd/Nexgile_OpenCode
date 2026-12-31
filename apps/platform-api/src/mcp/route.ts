/**
 * `POST /mcp` (HND-01 step 2), after the gate (gate.ts) and the route binder: the binder has checked the body size and
 * type, the OAuth access token for `/mcp` (HND-06, 401 with the `resource_metadata` challenge) or a personal API
 * token (PLT-14, HND-04: auth.ts), that the token holds `specs:read` or `specs:write`, and the person's acceptance of
 * the legal documents (OPS-14). A personal API token acts as its owner in its one organisation, under the same limits
 * as a grant (counted per token); its name is what the item history shows. Then, here:
 *
 * 1. The body is parsed once; a body that is not JSON answers the JSON-RPC parse error.
 * 2. Scope: a `tools/call` of a write tool needs `specs:write`, otherwise 403 with `WWW-Authenticate: Bearer
 *    error="insufficient_scope", scope="specs:read specs:write", resource_metadata="…"` so the client can ask for more.
 *    An array body (older clients send batches, which the pinned SDK still accepts) is checked message by message. A
 *    tool the client's allow-list refuses (for its token's scopes) is left to the server, which answers `forbidden`.
 * 3.5 AGT-2: a `tools/call` with an Ask the agent turn's token reads the turn the token was issued for, so its writes
 *    act as the person's chat agent (source `agent`, agent-turn.ts). TST-4: a test agent turn's token reads its agent
 *    run and execution the same way (test-turn.ts); it has the hourly limits of a turn too.
 *    CWK-1: a Cowork session's token reads the workspace it was made for: its calls see that organisation only, and each one is
 *    checked for the switches of Cowork's specs and the person's place in the workspace (cowork/access.ts).
 * 2.5 The grant's (or token's) hourly limits (limits.ts): 429 with `Retry-After` before any tool runs. Before them, the
 *    request waits for one of its caller's places (inflight.ts): a grant, token or Ask the agent answer has at most
 *    `MCP_CONCURRENT_REQUESTS_PER_GRANT` requests running on this instance, so that one caller's burst of tool calls
 *    cannot take every connection of the database pool; a request that cannot get a place in time answers 429.
 *    DOR-3: the tools for threads of Cowork have scopes of their own (`cowork:read`, `cowork:write`; mcp/cowork/access.ts), asked for in the
 *    same way, and only of somebody who has an organisation in which `cloud.start_outside` is on: for everybody else there are no such tools.
 *    While `get_code_thread` waits, its caller's place among the requests at once is free for others.
 * 3. An `initialize` keeps its `clientInfo` `{ name, version }` on the grant or token (`last_client_info.mcpClient`);
 *    a `tools/call` reads it back, so the item history and the audit log name the client in a stateless server.
 * 4. A server and a transport for this request only (stateless, JSON answers): any platform-api instance answers any
 *    request. Both are closed when the answer is read.
 * 5. Every request whose body was read is counted in `mcp_requests_total{method,status}` and logged as `mcp.request`
 *    (method, status, duration, grant or token id; never the token or the arguments), the 403 and 429 above included; each tool
 *    call is recorded by audit.ts (step 6). A write tool refused for the token's scope runs no tool but is still a
 *    `denied` `mcp.tool_called` event.
 */
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { isCoworkOAuthScope, type Routes } from '@nexgile/platform-client'
import { COWORK_MCP_TOOLS, isCoworkMcpToolName, type CoworkMcpToolName } from '@nexgile/platform-client/cowork-mcp-tools'
import { SPECS_MCP_PATH, SPECS_MCP_TOOLS, isSpecsMcpToolName } from '@nexgile/platform-client/mcp-tools'
import { TASK_START_HEADER } from '@nexgile/shared/threads/task-starts'
import { coworkCall } from '../cowork/access.ts'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { bearerToken } from '../http/middleware/authenticate.ts'
import { onPurpose } from '../http/waited.ts'
import { comesFrom, whereFrom } from '../modules/address-lists/came-from.ts'
import { cut } from '../modules/identity/store.ts'
import { COWORK_CLIENT_ID } from '../modules/oauth/cowork-client.ts'
import { issuerOf } from '../modules/oauth/metadata.ts'
import { toMcpAuthInfo } from '../modules/oauth/verify.ts'
import { callerKeyOf, clientInfoOf, mcpTokenPrincipal, specsActorOf, tokenOrgOf, type McpClientInfo, type McpPrincipal } from './actor.ts'
import { newCallScope, toolCallRecorder } from './audit.ts'
import { clientMayCall, SPECS_AGENT_CLIENT_ID } from './client-tools.ts'
import { organisationsWithThreads, type CoworkCaller } from './cowork/access.ts'
import { INSIDE_THREAD_HEADER, isOurs, mayRead, mayWrite, namesThreads, SCOPES_TO_WRITE, THREADS_OFF } from './cowork/scopes.ts'
import { jsonRpcErrorBody } from './errors.ts'
import { InflightLimiter, InflightRefusal, MCP_INFLIGHT_RETRY_AFTER_SECONDS } from './inflight.ts'
import { chargeGrant, chargeOf, limitKeyOf } from './limits.ts'
import { createMcpMetrics, methodLabelOf } from './metrics.ts'
import { askBefore } from './restricted.ts'
import { createSpecsMcpServer } from './server.ts'
import { hasWikis } from './tools/read-repository-wiki.ts'
import { dbMcpStore, type McpStore } from './store.ts'
import { programTurnKeyOf } from './program-turn.ts'
import { studioTurnKeyOf } from './studio-turn.ts'
import { testTurnKeyOf } from './test-turn.ts'
import type { McpToolContext, McpToolDeps } from './tools/define.ts'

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
export function writeToolsCalled(body: unknown, clientId: string, scopes?: readonly string[]): string[] {
  const out: string[] = []
  for (const message of messagesOf(body)) {
    const name = calledTool(message)
    if (name && isSpecsMcpToolName(name) && SPECS_MCP_TOOLS[name].access === 'write' && clientMayCall(clientId, name, scopes)) out.push(name)
  }
  return out
}

/** The tools for threads of Cowork that `body` calls (DOR-3), of one kind or both. */
export function coworkToolsCalled(body: unknown, access?: 'read' | 'write'): CoworkMcpToolName[] {
  return messagesOf(body).flatMap((message) => {
    const name = calledTool(message)
    return name && isCoworkMcpToolName(name) && (access === undefined || COWORK_MCP_TOOLS[name].access === access) ? [name] : []
  })
}

/** The answer 403 with the scopes that a client asks for next: those that it needs, and what it has, so that it loses nothing. */
function scopesNeeded(publicUrl: string, words: string, needed: readonly string[], held: readonly string[], tools: readonly string[]): ApiError {
  const metadata = `${issuerOf(publicUrl)}/.well-known/oauth-protected-resource${SPECS_MCP_PATH}`
  const scopes = [...needed, ...held.filter((scope) => !needed.includes(scope))]
  return new ApiError('forbidden', words, {
    headers: { 'WWW-Authenticate': `Bearer error="insufficient_scope", scope="${scopes.join(' ')}", resource_metadata="${metadata}"` },
    details: { requiredScopes: scopes, tools: [...tools] },
  })
}

/** 403 for a write tool called with a token without `specs:write`, with the challenge a client follows to ask for it. `held`: what the sign-in has. */
export function insufficientScope(publicUrl: string, tools: readonly string[], kind: McpPrincipal['kind'] = 'oauth', held: readonly string[] = []): ApiError {
  const fix = kind === 'api_token' ? 'Use an API token that has the specs:write scope.' : 'Sign in again and allow changes.'
  return scopesNeeded(publicUrl, `${tools.join(', ')} changes things: this needs the specs:write scope. ${fix}`, WRITE_SCOPES, held.filter(isCoworkOAuthScope), tools)
}

/** DOR-3: the same for a tool for threads of Cowork. An API token has these rights under the names of the API for threads. */
export function insufficientCoworkScope(publicUrl: string, tools: readonly CoworkMcpToolName[], principal: Pick<McpPrincipal, 'kind' | 'scopes'>): ApiError {
  const writes = tools.some((name) => COWORK_MCP_TOOLS[name].access === 'write')
  const what = `${tools.join(', ')} ${writes ? "starts or changes threads in the person's Cowork" : "reads the person's workspaces and threads in Cowork"}`
  if (principal.kind === 'api_token') {
    const needed = writes ? ['threads:read', 'threads:write'] : ['threads:read']
    return scopesNeeded(publicUrl, `${what}: this needs the ${needed.at(-1)} scope. Use an API token that has it.`, needed, [], tools)
  }
  return scopesNeeded(publicUrl, `${what}: this needs the ${writes ? 'cowork:write' : 'cowork:read'} scope. Sign in again and allow it.`, writes ? SCOPES_TO_WRITE : ['cowork:read'], principal.scopes, tools)
}

/** The request headers the transport reads (the body was read already, so its length goes). */
function transportHeaders(headers: Headers): Headers {
  const out = new Headers(headers)
  out.delete('content-length')
  out.delete('transfer-encoding')
  return out
}

/** The caller's fields of the request's log lines: the grant, or the token as `actor_id` (never the token itself). */
export function callerLogFields(principal: McpPrincipal): Record<string, string> {
  return principal.kind === 'oauth' ? { grant_id: principal.grantId } : { actor_type: 'api_token', actor_id: principal.tokenId }
}

/** What the SDK's transport hands the server as `authInfo` (no tool reads it; the context carries the principal). */
function authInfoOf(principal: McpPrincipal, token: string) {
  if (principal.kind === 'oauth') return toMcpAuthInfo(principal, token)
  return { token, clientId: principal.clientId, scopes: [...principal.scopes], extra: { userId: principal.userId, tokenId: principal.tokenId } }
}

export function mcpHandlers(deps: AppDeps, store: McpStore = dbMcpStore(deps.db)): { 'mcp.post': HandlerDef<Routes['mcp.post']> } {
  const toolDeps: McpToolDeps = { app: deps, store }
  const metrics = createMcpMetrics(deps.metrics.registry)
  const inflight = new InflightLimiter(deps.config.mcp.concurrentRequestsPerGrant)

  /** Step 2.5's place of the caller `key` (limits.ts' `limitKeyOf`); 429 when it cannot get one in time. */
  async function admit(ctx: RequestContext, key: string, principal: McpPrincipal): Promise<() => void> {
    try {
      return await inflight.acquire(key, ctx.signal)
    } catch (err) {
      if (!(err instanceof InflightRefusal)) throw err
      metrics.inflightRefusals.inc({ reason: err.reason })
      ctx.log.warn('MCP request refused: too many requests of its caller at once', { event: 'mcp_inflight_refused', reason: err.reason, ...callerLogFields(principal) })
      const retryAfter = MCP_INFLIGHT_RETRY_AFTER_SECONDS
      throw new ApiError('rate_limited', `This app has too many requests in progress at once. Try again in ${retryAfter} s.`, {
        headers: { 'Retry-After': String(retryAfter) },
        details: { retryAfterSeconds: retryAfter, limit: 'concurrent_requests' },
      })
    }
  }

  /**
   * The caller as the tools see it, and the client a personal API token's last `initialize` named (read with the
   * token's name, which the item history shows); a token revoked since the binder checked it answers 401.
   */
  async function callerOf(ctx: RequestContext): Promise<{ principal: McpPrincipal; tokenClient: McpClientInfo | null }> {
    const p = ctx.principal
    if (p.kind === 'oauth') return { principal: p, tokenClient: null }
    if (p.kind !== 'api_token' || p.tokenKind !== 'personal') throw new ApiError('unauthenticated')
    const details = await store.tokenDetails(p)
    if (!details) throw new ApiError('unauthenticated')
    return { principal: comesFrom(mcpTokenPrincipal({ ...p, tokenKind: 'personal' }, details.name), whereFrom(p)), tokenClient: details.client }
  }

  /** Steps 2 to 4 for a parsed body. */
  async function answerMcp(
    ctx: RequestContext,
    caller: McpPrincipal,
    tokenClient: McpClientInfo | null,
    body: unknown,
  ): Promise<{ body: Uint8Array; contentType: string; status: number }> {
    const meta = { requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) }
    // AGT-2: an Ask the agent turn's token acts as the person through their chat's agent (agent-turn.ts), and counts
    // its hourly limits per turn rather than against the person's grant for the chat client. The chat client writes
    // only within a turn: a token of it without one (none is issued; HND-06 refuses it) reads only.
    const agentTurn =
      caller.kind === 'oauth' && caller.clientId === SPECS_AGENT_CLIENT_ID ? ((await store.agentTurn?.(bearerToken(ctx.headers.get('authorization')) ?? '')) ?? null) : null
    // TST-4: a test agent turn's token acts as the person through the test agent, for its one execution (test-turn.ts)
    const testTurn =
      caller.kind === 'oauth' && caller.clientId === SPECS_AGENT_CLIENT_ID && !agentTurn ? ((await store.testTurn?.(bearerToken(ctx.headers.get('authorization')) ?? '')) ?? null) : null
    // DBR-10: the token of a session through a program whose source is lost is bound to it in the same way (program-turn.ts)
    const programTurn =
      caller.kind === 'oauth' && caller.clientId === SPECS_AGENT_CLIENT_ID && !agentTurn && !testTurn ? ((await store.programTurn?.(bearerToken(ctx.headers.get('authorization')) ?? '')) ?? null) : null
    // STU-3: and so is the token of an answer of Studio's assistant (studio-turn.ts)
    const studioTurn =
      caller.kind === 'oauth' && caller.clientId === SPECS_AGENT_CLIENT_ID && !agentTurn && !testTurn && !programTurn ? ((await store.studioTurn?.(bearerToken(ctx.headers.get('authorization')) ?? '')) ?? null) : null
    const agentJob =
      caller.kind === 'oauth' && caller.clientId === SPECS_AGENT_CLIENT_ID && !agentTurn && !testTurn && !programTurn && !studioTurn ? ((await store.agentJob?.(bearerToken(ctx.headers.get('authorization')) ?? '')) ?? null) : null
    // CWK-1: a call of a Cowork session counts only with the workspace that its token was made for (cowork/access.ts)
    let cowork: McpToolContext['cowork'] = null
    if (caller.kind === 'oauth' && caller.clientId === COWORK_CLIENT_ID) {
      const bound = (await store.coworkWorkspace?.(bearerToken(ctx.headers.get('authorization')) ?? '')) ?? null
      if (!bound) throw new ApiError('unauthenticated')
      cowork = await coworkCall(deps, bound, caller.userId)
    }
    const principal: McpPrincipal =
      caller.kind === 'oauth' && caller.clientId === SPECS_AGENT_CLIENT_ID && !agentTurn && !testTurn && !programTurn && caller.scopes.includes('specs:write')
        ? comesFrom({ ...caller, scopes: caller.scopes.filter((s) => s !== 'specs:write') }, whereFrom(caller))
        : caller
    const limitTurn = agentTurn ?? (testTurn ? testTurnKeyOf(testTurn) : programTurn ? programTurnKeyOf(programTurn) : studioTurn ? studioTurnKeyOf(studioTurn) : null)
    const limitKey = limitKeyOf(principal, limitTurn, cowork?.workspaceId)
    let release = await admit(ctx, limitKey, principal)
    try {
      /** Refuses the calls of `tools`, each on the record as one of them. */
      const refuseForScope = async (tools: readonly string[], answer: ApiError): Promise<never> => {
        ctx.log.info('MCP tool refused: the token does not have its scope', { event: 'mcp_insufficient_scope', tool: tools[0], ...callerLogFields(principal) })
        const record = toolCallRecorder(deps, metrics, { principal, client: null, meta, log: ctx.log })
        for (const message of messagesOf(body)) {
          const tool = calledTool(message)
          if (tool && tools.includes(tool)) {
            await record({ tool, code: 'insufficient_scope', durationMs: 0, input: ((message as JsonRpcRequestLike).params as { arguments?: unknown } | undefined)?.arguments, scope: newCallScope() })
          }
        }
        throw answer
      }
      const writes = writeToolsCalled(body, principal.clientId, principal.scopes)
      if (writes.length > 0 && !principal.scopes.includes('specs:write')) await refuseForScope(writes, insufficientScope(deps.config.publicUrl, writes, principal.kind, principal.kind === 'oauth' ? principal.scopes : []))
      // DOR-3: the tools for threads of Cowork, for a caller that asks for them or has a scope of theirs
      const threadTools = isOurs(principal) ? [] : coworkToolsCalled(body)
      const places = threadTools.length > 0 || mayRead(principal) ? await organisationsWithThreads(deps, store, principal.userId, tokenOrgOf(principal)) : { organisations: [], without: THREADS_OFF }
      const refusedTools = threadTools.filter((name) => !(COWORK_MCP_TOOLS[name].access === 'write' ? mayWrite(principal) : mayRead(principal)))
      if (refusedTools.length > 0 && places.organisations.length > 0) await refuseForScope(refusedTools, insufficientCoworkScope(deps.config.publicUrl, refusedTools, principal))
      const messages = messagesOf(body)
      const over = await chargeGrant(deps.rateLimitStore, deps.config.mcp, limitKey, chargeOf(body, principal.clientId, principal.scopes, limitTurn), deps.now())
      if (over) {
        ctx.log.warn('Rate limit reached', { event: 'rate_limited', route: ctx.route.id, reason: over.limit, retry_after_s: over.retryAfter })
        throw over.error
      }
      const init = messages.find((m) => isRequest(m, 'initialize')) as JsonRpcRequestLike | undefined
      let client: McpClientInfo | null = null
      if (init) {
        client = clientInfoOf(init.params)
        if (client) {
          await store.recordClientInfo(principal, client).catch((err: unknown) => {
            ctx.log.warn('MCP client name could not be kept on the grant', { event: 'mcp_client_info_failed', ...callerLogFields(principal), err })
          })
        }
      } else if (messages.some((m) => calledTool(m) !== null)) {
        client = principal.kind === 'oauth' ? await store.clientInfo(principal) : tokenClient
      }
      const insideThread = ctx.headers.get(INSIDE_THREAD_HEADER)
      const codeThreads: CoworkCaller | null = namesThreads(principal)
        ? {
            ...places,
            ...(insideThread === null ? {} : { insideThread }),
            // of several calls in one request each could wait: they keep the place that they share
            standAside: async (wait) => {
              if (messages.length > 1) return onPurpose(ctx, wait)
              release()
              try {
                return await onPurpose(ctx, wait)
              } finally {
                // whoever went away needs none any more
                if (!ctx.signal.aborted) release = await admit(ctx, limitKey, principal)
              }
            },
          }
        : null
      const isThereWikis = await hasWikis(toolDeps, { principal, agentTurn, testTurn, programTurn, studioTurn, agentJob, cowork })
      const server = createSpecsMcpServer(toolDeps, {
        principal,
        actor: specsActorOf(principal, client, agentTurn, testTurn, programTurn, studioTurn, ctx.headers.get(TASK_START_HEADER)),
        agentTurn,
        testTurn,
        programTurn,
        studioTurn,
        agentJob,
        cowork,
        ...(codeThreads ? { codeThreads } : {}),
        hasWikis: isThereWikis,
        client,
        requestId: ctx.requestId,
        meta,
        log: ctx.log,
        signal: ctx.signal,
        scope: newCallScope(),
        recordCall: toolCallRecorder(deps, metrics, { principal, client, meta, log: ctx.log }),
        // TRC-9: what rests on a restricted knowledge file waits for the person it is for
        askBefore: (tool, input, call, check) => askBefore(toolDeps, call, tool, input, check),
        // AUTO-1.2: an automation's turn keeps its calls of Confirm tools for a person
        ...(agentTurn?.automation && store.holdAutomationCall
          ? { holdCall: (tool: string, input: Record<string, unknown>) => store.holdAutomationCall!({ ...agentTurn, automation: agentTurn.automation! }, tool, input, deps.now()) }
          : {}),
      })
      const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
      try {
        await server.connect(transport)
        const request = new Request(new URL(SPECS_MCP_PATH, deps.config.publicUrl).href, { method: 'POST', headers: transportHeaders(ctx.headers) })
        const token = bearerToken(ctx.headers.get('authorization')) ?? ''
        const res = await transport.handleRequest(request, { authInfo: authInfoOf(principal, token), parsedBody: body })
        const answer = new Uint8Array(await res.arrayBuffer())
        return { body: answer, contentType: res.headers.get('content-type') ?? 'application/json', status: res.status }
      } finally {
        await server.close()
      }
    } finally {
      release()
    }
  }

  return {
    'mcp.post': {
      // The token is the person's and every tool checks the person's role through SPC-01's authorizeSpecs. A personal
      // API token (HND-04) is its owner's; a service token never gets here (auth.ts).
      authz: async (ctx) => (ctx.principal.kind === 'oauth' || (ctx.principal.kind === 'api_token' && ctx.principal.tokenKind === 'personal') ? 'allow' : 'deny'),
      // WHL-3: the product's own agents count apart, so that six helpers that write at once neither stop each other nor the person's own apps
      rateLimit: [
        { key: 'user', limit: deps.config.mcp.callsPerHourPerUser, windowSeconds: 3600, callers: 'apps' },
        { key: 'user', limit: deps.config.mcp.agentCallsPerHourPerUser, windowSeconds: 3600, callers: 'agents' },
      ],
      audit: { none: 'the request changes nothing itself; each tool records what it changes through the SPC services and the tool call (HND-01 step 6)' },
      async handle(ctx, { bodyStream }) {
        const { principal, tokenClient } = await callerOf(ctx)
        const started = performance.now()
        metrics.seen(callerKeyOf(principal), deps.now())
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
          const answer = await answerMcp(ctx, principal, tokenClient, body)
          status = answer.status
          return answer
        } catch (err) {
          status = err instanceof ApiError ? err.status : 500
          throw err
        } finally {
          const durationMs = Math.round(performance.now() - started)
          metrics.requests.inc({ method, status: String(status) })
          ctx.log.info('MCP request', { event: 'mcp.request', method, status, duration_ms: durationMs, ...callerLogFields(principal) })
        }
      },
    },
  }
}
