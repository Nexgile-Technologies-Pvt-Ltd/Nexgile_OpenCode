/**
 * Metrics of the Specs MCP endpoint (HND-01 step 13), on the internal `/metrics`. Labels never hold an organisation,
 * person, grant or client id, nor a client's own name:
 * - `mcp_requests_total{method,status}`: requests whose body the route read, by JSON-RPC method (`initialize`,
 *   `tools/list`, `tools/call`, `ping`, `notification`, `batch` for an array body, `other`) and HTTP status. Requests
 *   refused before the body is read (origin, the per-address limit, the kill switch, the token, the legal check) are
 *   in `http_requests_total{route="mcp.post"}` only.
 * - `mcp_tool_calls_total{tool,outcome,client_kind}`: tool calls by outcome: `success`, `denied` (not_found,
 *   forbidden, the token's scope), `refused` (a tool error the caller can act on: invalid input, needs_person, a
 *   conflict, a limit) and `failure` (the server failed: internal, timeout, unavailable). `client_kind` is the OAuth
 *   client's kind (`first_party`, `registered`, `metadata_document`), or `api_token` for a personal API token
 *   (HND-04). OPS-04's service level metric `nexgile.mcp.requests`; the alert pages on `failure`
 *   (infra/observability/alerts/specs-mcp.yaml).
 * - `mcp_tool_duration_ms{tool}`: how long each call took. OPS-04's `nexgile.mcp.duration`.
 * - `mcp_clients_active`: grants and personal API tokens that sent a request to this instance in the last 15 minutes.
 * - `mcp_auth_failures_total{reason}`: API tokens refused on `/mcp` (HND-04): `malformed`, `unknown`, `expired`,
 *   `revoked`, or `service_token` (a service token never acts on `/mcp`). They all get the same 401.
 * The counters are exported at 0 for every known label set from the start, so `increase()` sees an instance's first.
 */
import { OAUTH_CLIENT_KINDS } from '@nexgile/platform-client'
import { SPECS_MCP_TOOL_NAMES } from '@nexgile/platform-client/mcp-tools'
import type { Counter, Gauge, Histogram, MetricsRegistry } from '../observability/metrics.ts'
import { API_TOKEN_CLIENT_ID } from './actor.ts'

export const MCP_METHOD_LABELS = ['initialize', 'tools/list', 'tools/call', 'ping', 'notification', 'batch', 'other'] as const
export type McpMethodLabel = (typeof MCP_METHOD_LABELS)[number]

export const MCP_TOOL_OUTCOMES = ['success', 'denied', 'refused', 'failure'] as const
export type McpToolOutcome = (typeof MCP_TOOL_OUTCOMES)[number]

/** `client_kind`: an OAuth client's kind, or a personal API token (HND-04). */
export const MCP_CLIENT_KINDS = [...OAUTH_CLIENT_KINDS, 'api_token'] as const
export type McpClientKind = (typeof MCP_CLIENT_KINDS)[number]

/** Why `/mcp` refused an API token (`mcp_auth_failures_total{reason}`). */
export const MCP_AUTH_FAILURE_REASONS = ['malformed', 'unknown', 'expired', 'revoked', 'service_token'] as const
export type McpAuthFailureReason = (typeof MCP_AUTH_FAILURE_REASONS)[number]

/** Why `/mcp` did not let a request in while its caller's requests ran (`mcp_inflight_refusals_total{reason}`, inflight.ts). */
export const MCP_INFLIGHT_REFUSAL_REASONS = ['queue_full', 'timeout'] as const

/** Tool call durations, 5 ms to the 15-second timeout. */
export const MCP_TOOL_DURATION_BUCKETS_MS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10_000, 15_000] as const

/** A grant counts as active this long after its last request. */
export const MCP_CLIENT_ACTIVE_MS = 15 * 60_000
/** The most grants one instance keeps for the gauge (the oldest go first). */
const MAX_TRACKED_GRANTS = 100_000

export interface McpMetrics {
  requests: Counter
  toolCalls: Counter
  toolDuration: Histogram
  clientsActive: Gauge
  authFailures: Counter
  /** Requests refused because too many of their caller's requests ran at once (inflight.ts), by reason. */
  inflightRefusals: Counter
  /** A request of the grant or token `callerKey` (actor.ts) at `now`: updates `mcp_clients_active`. */
  seen(callerKey: string, now: number): void
}

const byRegistry = new WeakMap<MetricsRegistry, McpMetrics>()

export function createMcpMetrics(registry: MetricsRegistry): McpMetrics {
  const existing = byRegistry.get(registry)
  if (existing) return existing
  const lastSeen = new Map<string, number>()
  const clientsActive = registry.gauge('mcp_clients_active', 'OAuth grants and personal API tokens that sent a request to this instance in the last 15 minutes.', [])
  const m: McpMetrics = {
    requests: registry.counter('mcp_requests_total', 'MCP requests whose body was read, by JSON-RPC method and HTTP status.', ['method', 'status']),
    toolCalls: registry.counter('mcp_tool_calls_total', 'MCP tool calls, by tool, outcome (success, denied, refused, failure) and client kind (OAuth client kinds, api_token).', ['tool', 'outcome', 'client_kind']),
    toolDuration: registry.histogram('mcp_tool_duration_ms', 'How long MCP tool calls took, in milliseconds.', ['tool'], MCP_TOOL_DURATION_BUCKETS_MS),
    clientsActive,
    authFailures: registry.counter('mcp_auth_failures_total', 'API tokens refused on /mcp, by reason (malformed, unknown, expired, revoked, service_token).', ['reason']),
    inflightRefusals: registry.counter(
      'mcp_inflight_refusals_total',
      "MCP requests refused (429) while MCP_CONCURRENT_REQUESTS_PER_GRANT of their caller's requests ran on this instance, by reason (queue_full, timeout).",
      ['reason'],
    ),
    seen(callerKey, now) {
      lastSeen.delete(callerKey)
      lastSeen.set(callerKey, now)
      // Map keeps insertion order: the first entries are the oldest
      for (const [id, at] of lastSeen) {
        if (at > now - MCP_CLIENT_ACTIVE_MS && lastSeen.size <= MAX_TRACKED_GRANTS) break
        lastSeen.delete(id)
      }
      clientsActive.set(lastSeen.size)
    },
  }
  for (const tool of SPECS_MCP_TOOL_NAMES) {
    for (const outcome of MCP_TOOL_OUTCOMES) for (const client_kind of MCP_CLIENT_KINDS) m.toolCalls.inc({ tool, outcome, client_kind }, 0)
  }
  for (const reason of MCP_AUTH_FAILURE_REASONS) m.authFailures.inc({ reason }, 0)
  for (const reason of MCP_INFLIGHT_REFUSAL_REASONS) m.inflightRefusals.inc({ reason }, 0)
  clientsActive.set(0)
  byRegistry.set(registry, m)
  return m
}

/** The `method` label of a request body. */
export function methodLabelOf(body: unknown): McpMethodLabel {
  if (Array.isArray(body)) return 'batch'
  const method = typeof body === 'object' && body !== null ? (body as { method?: unknown }).method : undefined
  if (typeof method !== 'string') return 'other'
  if (method.startsWith('notifications/')) return 'notification'
  return (MCP_METHOD_LABELS as readonly string[]).includes(method) ? (method as McpMethodLabel) : 'other'
}

/**
 * The kind of an OAuth client from its id (HND-06's ids): a client ID metadata document is its https URL, a
 * registered client's id starts `ngc_`, and the first-party clients have fixed names. A personal API token's calls
 * have the client id `api_token` (actor.ts).
 */
export function clientKindOf(clientId: string): McpClientKind {
  if (clientId === API_TOKEN_CLIENT_ID) return 'api_token'
  if (clientId.startsWith('https://')) return 'metadata_document'
  if (clientId.startsWith('ngc_')) return 'registered'
  return 'first_party'
}

/** The outcome label of a tool call that answered `code` (`ok` for a result). */
export function toolOutcomeOf(code: string): McpToolOutcome {
  if (code === 'ok') return 'success'
  if (code === 'not_found' || code === 'forbidden' || code === 'insufficient_scope') return 'denied'
  if (code === 'internal' || code === 'timeout' || code === 'unavailable') return 'failure'
  return 'refused'
}
