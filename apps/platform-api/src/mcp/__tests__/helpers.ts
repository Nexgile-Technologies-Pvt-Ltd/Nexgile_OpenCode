/**
 * A test app with only what `/mcp` needs (HND-01): a stub token verifier that knows one token, a stub store, a flag
 * service over a map, and MCP_ALLOWED_ORIGINS holding the Inspector's origin. Requests are JSON-RPC posts with the
 * headers an MCP client sends.
 */
import { testConfig, type McpConfig } from '../../config.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import type { OAuthPrincipal } from '../../http/context.ts'
import { MemoryRateLimitStore } from '../../http/middleware/rate-limit.ts'
import type { LegalGate } from '../../legal/acceptance.ts'
import { ALLOW_ALL_LEGAL_GATE } from '../../legal/acceptance.ts'
import { createOAuthMetrics } from '../../modules/oauth/metrics.ts'
import { newCredential } from '../../modules/oauth/tokens.ts'
import type { OAuthVerifier } from '../../modules/oauth/verify.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { createHttpMetrics } from '../../observability/metrics.ts'
import { buildTestApp, startTestServer, type TestServer } from '../../../test/helpers/test-app.ts'
import type { McpClientInfo } from '../actor.ts'
import { mcpHandlers } from '../route.ts'
import type { McpStore } from '../store.ts'

export const INSPECTOR = 'http://localhost:6274'
export const USER = '01900000-0000-7000-8000-000000000001'
export const ORG = '01900000-0000-7000-8000-0000000000aa'
export const GRANT = '01900000-0000-7000-8000-0000000000bb'
export const PROTOCOL = '2025-06-18'
/** The rate limit store's time: 12:00:30 UTC, half a minute into a window. */
const RATE_LIMIT_CLOCK = Date.UTC(2026, 11, 1, 12, 0, 30)

export function principal(scopes: string[] = ['specs:read', 'specs:write'], clientId = 'client-1'): OAuthPrincipal {
  return {
    kind: 'oauth',
    userId: USER,
    clientId,
    clientName: 'Test MCP client',
    grantId: GRANT,
    scopes,
    resource: 'http://localhost:8080/mcp',
    expiresAt: 2_000_000_000,
  }
}

export interface Setup {
  token: string
  verified: string[]
  store: McpStore & { recorded: McpClientInfo[]; reads: number; whoamiCalls: number }
  flags: FlagService & { source: ReturnType<typeof staticFlagSource> }
  request(init?: { method?: string; body?: unknown; headers?: Record<string, string>; raw?: string; socketIp?: string }): Promise<Response>
  logs(): Record<string, unknown>[]
  /** With `serve`: the address of a real listener, and how to stop it. */
  url?: string
  stop(): void
}

export async function setup(options: { scopes?: string[]; clientId?: string; legal?: LegalGate; serve?: boolean; mcp?: Partial<McpConfig> } = {}): Promise<Setup> {
  const token = newCredential('access')
  const verified: string[] = []
  const verifier: OAuthVerifier = {
    async verifyAccessToken(raw, resource) {
      return (await this.check(raw, resource)).principal
    },
    async check(raw) {
      verified.push(raw)
      return raw === token ? { principal: principal(options.scopes, options.clientId), outcome: 'ok' } : { principal: null, outcome: 'unknown' }
    },
  }
  const store = {
    recorded: [] as McpClientInfo[],
    reads: 0,
    whoamiCalls: 0,
    async clientInfo() {
      store.reads++
      return store.recorded.at(-1) ?? null
    },
    async tokenDetails() {
      return { name: 'Test token', client: store.recorded.at(-1) ?? null }
    },
    async recordClientInfo(_principal: unknown, info: McpClientInfo) {
      store.recorded.push(info)
    },
    async whoami() {
      store.whoamiCalls++
      return { user: { id: USER, email: 'dana@acme.test', name: 'Dana' }, organisations: [{ id: ORG, slug: 'acme', name: 'Acme' }] }
    },
    async organisations() {
      return [{ id: ORG, slug: 'acme', name: 'Acme', standing: { role: 'editor' as const } }]
    },
  }
  const source = staticFlagSource()
  const { logger } = createCapturingLogger()
  const flags = Object.assign(new FlagService({ env: 'test', source, logger }), { source })
  await flags.refresh()
  const base = testConfig()
  const t = (options.serve ? startTestServer : buildTestApp)({
    config: { mcp: { ...base.mcp, allowedOrigins: [INSPECTOR], ...options.mcp }, version: '1.2.3' },
    deps: {
      oauth: { metrics: createOAuthMetrics(createHttpMetrics().registry), verifier },
      flags,
      legal: options.legal ?? ALLOW_ALL_LEGAL_GATE,
      // A clock that stands still, 30 s into a minute: the store is a sliding window, so on the real clock the 600
      // requests of the per-address test could cross a minute and let the 601st through (about once in 60 runs).
      rateLimitStore: new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => RATE_LIMIT_CLOCK }),
    },
    extraHandlers: (deps) => mcpHandlers(deps, store),
  })
  return {
    token,
    verified,
    store,
    flags,
    logs: t.logs,
    url: 'publicUrl' in t ? (t as TestServer).publicUrl : undefined,
    stop: () => ('stop' in t ? (t as TestServer).stop() : undefined),
    request(init = {}) {
      const headers: Record<string, string> = {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${token}`,
        'mcp-protocol-version': PROTOCOL,
        ...init.headers,
      }
      for (const [k, v] of Object.entries(headers)) if (v === '') delete headers[k]
      const method = init.method ?? 'POST'
      const body = method === 'POST' || method === 'DELETE' ? (init.raw ?? JSON.stringify(init.body ?? { jsonrpc: '2.0', id: 1, method: 'ping' })) : undefined
      return t.request('/mcp', { method, headers, body, socketIp: init.socketIp })
    },
  }
}

export const initialize = (id = 1) => ({
  jsonrpc: '2.0',
  id,
  method: 'initialize',
  params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'Claude Code', version: '2.1.0' } },
})
