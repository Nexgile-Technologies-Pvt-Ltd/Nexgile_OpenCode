/**
 * The runner gateway (PLT-08): the WebSocket URL of a workspace and the close codes the gateway uses.
 *
 * The URL is only built here; the web app connects with `WsRpcClient` (packages/server-core/src/transport/client.ts).
 * Close codes live in the gateway's own range, 4100 to 4199, so they never clash with `WsRpcServer`'s 4001 to 4008.
 */
import { PlatformApiError } from './errors.ts'
import { Id } from './schemas/common.ts'

/** What a client does after each close (WEB-05 words them). */
export type GatewayReconnect =
  /** Reconnect with backoff; show "Starting your workspace". */
  | 'backoff'
  /** Reconnect later; show the workspace state. */
  | 'later'
  /** Reconnect at once (the runner replays the missed events). */
  | 'now'
  /** Do not reconnect automatically. */
  | 'never'
  /** Reconnect after `retryAfterSeconds` of the final `error` envelope. */
  | 'after_retry_after'
  /** Go to sign-in or the workspace list. */
  | 'sign_in'

export const GATEWAY_CLOSE_CODES = {
  4101: { key: 'workspace_starting', reconnect: 'backoff' },
  4102: { key: 'workspace_unavailable', reconnect: 'later' },
  4103: { key: 'runner_disconnected', reconnect: 'now' },
  4104: { key: 'protocol_violation', reconnect: 'never' },
  4105: { key: 'rate_limited', reconnect: 'after_retry_after' },
  4106: { key: 'session_ended', reconnect: 'sign_in' },
  4107: { key: 'too_slow', reconnect: 'now' },
  4108: { key: 'gateway_restarting', reconnect: 'now' },
} as const satisfies Record<number, { key: string; reconnect: GatewayReconnect }>

export type GatewayCloseCode = keyof typeof GATEWAY_CLOSE_CODES
export type GatewayCloseKey = (typeof GATEWAY_CLOSE_CODES)[GatewayCloseCode]['key']

/** The entry of a gateway close code, or null for any other code (1000, 1006, `WsRpcServer`'s 4001 to 4008). */
export function gatewayCloseInfo(code: number): { code: GatewayCloseCode; key: GatewayCloseKey; reconnect: GatewayReconnect } | null {
  const entry = (GATEWAY_CLOSE_CODES as Record<number, { key: GatewayCloseKey; reconnect: GatewayReconnect } | undefined>)[code]
  return entry ? { code: code as GatewayCloseCode, ...entry } : null
}

function checkId(name: string, value: string): void {
  if (!Id.safeParse(value).success) {
    throw new PlatformApiError({ status: 0, code: 'validation_failed', message: `workspaceRpcUrl: ${name} must be an id`, details: [{ path: name, message: 'Invalid UUID' }] })
  }
}

/**
 * `ws(s)://<host>[/prefix]/api/v1/orgs/<orgId>/workspaces/<workspaceId>/rpc` for a platform-api base URL: `wss://`
 * for an `https://` base, `ws://` for `http://` (development). An empty base uses the page's origin. Ids that are
 * not UUIDs (so anything with `/`, `?` or `#`) are refused before any connection.
 */
export function workspaceRpcUrl(baseUrl: string, orgId: string, workspaceId: string): string {
  checkId('orgId', orgId)
  checkId('workspaceId', workspaceId)
  const origin = baseUrl === '' ? (globalThis as { location?: { origin?: string } }).location?.origin : baseUrl
  if (!origin) throw new TypeError('workspaceRpcUrl: an empty baseUrl needs a page origin (window.location)')
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    throw new TypeError('workspaceRpcUrl: baseUrl must be an http(s) URL')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new TypeError('workspaceRpcUrl: baseUrl must be an http(s) URL')
  if (url.username || url.password) throw new TypeError('workspaceRpcUrl: baseUrl must not carry a user name or password')
  const scheme = url.protocol === 'https:' ? 'wss:' : 'ws:'
  const prefix = url.pathname.replace(/\/+$/, '')
  return `${scheme}//${url.host}${prefix}/api/v1/orgs/${orgId}/workspaces/${workspaceId}/rpc`
}
