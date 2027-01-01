/**
 * What the workspace page does after the runner connection closes (WEB-05 step 3), by PLT-08's close codes
 * (`GATEWAY_CLOSE_CODES` of @nexgile/platform-client). `CLOSE_HANDLING` has one row per key of that table, so a code
 * PLT-13 adds without a row here fails the type check and `close-codes.test.ts`.
 *
 * | Key | Handling | What the page does |
 * |---|---|---|
 * | `workspace_starting` | `waking` | Overlay "Waking the workspace" (or "Starting…", with what had stopped it); the client reconnects; Retry after 3 minutes without success. |
 * | `workspace_unavailable` | `workspace_state` | `workspaces.get`: asleep → `workspaces.start` (once per 10 minutes) and reconnect; stopped by a person or by a rule → the stopped view with Start; deleted → Agents home; failed → the failed view; running on a machine of the organisation that is away → the shared app's banner, and an attempt at least every 5 seconds. |
 * | `session_ended` | `sign_in` | No more reconnects; `/sign-in?returnTo=<this page>`. |
 * | `session_ended` for the workspace (`role_changed`, `access_removed`) | `workspace_access` | `workspaces.get` (step 5): a role the owner changed reconnects, and the page follows the new role; no access left → the not-found page. |
 * | `rate_limited`, `too_slow` | `limited` | The shared app's banner and the client's backoff; after 5 in a row "The connection is limited" with Retry. |
 * | `runner_disconnected` | `reconnect_now` | Reconnect at once (the runner replays what was missed); after 10 in a row the error screen with Retry. Before the page's first connection as `waking`: the runner takes none until it has the repositories. |
 * | `protocol_violation` | `protocol_error` | No more reconnects; the error screen with Retry (a page load); one crash report. |
 * | `gateway_restarting` | `reconnect_quietly` | The client's own reconnect, nothing else. |
 * | any other code, or 1006 after the socket opened | `reconnect` | The client's own reconnect; after 10 in a row the error screen with Retry. |
 * | 1006 (or any code of no row) before the socket opened | `ask_platform` | PLT-08 refused the upgrade with an HTTP status the browser never shows: ask the platform why. Browsers report 1006; Bun's client 1002. |
 */
import { gatewayCloseInfo, type GatewayCloseKey } from '@nexgile/platform-client'

export type CloseHandling =
  | 'waking'
  | 'workspace_state'
  | 'workspace_access'
  | 'sign_in'
  | 'limited'
  | 'reconnect_now'
  | 'protocol_error'
  | 'reconnect_quietly'
  | 'reconnect'
  | 'ask_platform'

/** One row per key of `GATEWAY_CLOSE_CODES`. */
export const CLOSE_HANDLING = {
  workspace_starting: 'waking',
  workspace_unavailable: 'workspace_state',
  runner_disconnected: 'reconnect_now',
  protocol_violation: 'protocol_error',
  rate_limited: 'limited',
  session_ended: 'sign_in',
  too_slow: 'limited',
  gateway_restarting: 'reconnect_quietly',
} as const satisfies Record<GatewayCloseKey, CloseHandling>

/**
 * The `session_ended` reasons that are about this workspace, not about the sign-in: PLT-08 re-checks a connection's
 * role when the owner changes someone's access (`gateway/index.ts`, `recheckRole`) and closes it with one of these.
 */
export const WORKSPACE_ACCESS_CLOSE_REASONS: readonly string[] = ['role_changed', 'access_removed']

/** A socket that closed without a close frame; for one that never opened, a refused upgrade. */
export const ABNORMAL_CLOSE = 1006
/** `workspace_starting` this long without a connection: the overlay offers Retry. */
export const WAKING_RETRY_AFTER_MS = 3 * 60_000
/** `rate_limited` or `too_slow` this many times in a row: "The connection is limited". */
export const LIMITED_AFTER_CLOSES = 5
/** `runner_disconnected`, or closes the page knows nothing about, this many times in a row: the error screen. */
export const ERROR_AFTER_CLOSES = 10
/** A tab asks the platform to start a stopped workspace at most this often. */
export const START_AT_MOST_EVERY_MS = 10 * 60_000
/** A workspace runs on a machine of the organisation that is away (MCH-9): the next attempt comes no later than this, though the client's own backoff has grown. */
export const MACHINE_AWAY_RETRY_MS = 5_000
/** A connection that stays up this long ends a run of closes (as `WsRpcClient` resets its backoff). */
export const STABLE_AFTER_MS = 10_000

/**
 * Whether a connection that failed is worth the client's next attempt before the first one was accepted: the runner starts,
 * or still gets its repositories, and takes none until then.
 */
export function isStillComing(state: { lastClose?: { code?: number; reason?: string } }): boolean {
  return state.lastClose !== undefined && COMING.has(closeVerdict(state.lastClose, false).handling)
}
const COMING: ReadonlySet<CloseHandling> = new Set(['waking', 'reconnect_now', 'reconnect_quietly', 'limited'])

export interface CloseVerdict {
  handling: CloseHandling
  /** The gateway's key, or null for a code of no gateway row. */
  key: GatewayCloseKey | null
  code: number | null
}

/**
 * The handling of one close. `opened` says whether the socket got as far as an accepted handshake (the client was
 * `connected`): a socket that never opened and closed without a gateway code was refused (or never reached the
 * gateway), so the platform is asked why; after opening, a code of no row (1006 among them) is a dropped connection.
 * A `session_ended` whose reason is the person's access to this workspace (`WORKSPACE_ACCESS_CLOSE_REASONS`) is
 * `workspace_access`, not a sign-in.
 */
export function closeVerdict(close: { code?: number; reason?: string } | undefined, opened: boolean): CloseVerdict {
  const code = typeof close?.code === 'number' && Number.isFinite(close.code) ? close.code : null
  const info = code === null ? null : gatewayCloseInfo(code)
  if (info?.key === 'session_ended' && WORKSPACE_ACCESS_CLOSE_REASONS.includes(close?.reason ?? '')) {
    return { handling: 'workspace_access', key: info.key, code }
  }
  if (info) return { handling: CLOSE_HANDLING[info.key], key: info.key, code }
  if (!opened) return { handling: 'ask_platform', key: null, code }
  return { handling: 'reconnect', key: null, code }
}
