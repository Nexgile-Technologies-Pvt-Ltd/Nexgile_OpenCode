/**
 * The gateway's close codes by name (PLT-08). The table itself, with what a client does after each, is
 * `GATEWAY_CLOSE_CODES` of packages/platform-client (src/gateway.ts) and docs/cloud/runner-gateway.md; this module only
 * names its entries so the gateway never writes a bare number.
 */
import type { GatewayCloseCode } from '@nexgile/platform-client'

export const CLOSE = {
  /** The workspace is still starting (the wake budget ran out): reconnect with backoff. */
  workspaceStarting: 4101,
  /** The workspace is stopping, stopped, failed or being deleted, or no provider can start it. */
  workspaceUnavailable: 4102,
  /** The runner connection failed, timed out or closed while the workspace is running. */
  runnerDisconnected: 4103,
  /** The browser broke the protocol (bad handshake, forged response id, too many refusals). */
  protocolViolation: 4104,
  /** Over a message limit; the final `error` envelope carries `retryAfterSeconds`. */
  rateLimited: 4105,
  /** The session ended, the person lost access or their role changed. */
  sessionEnded: 4106,
  /** The browser did not read what the gateway queued for it. */
  tooSlow: 4107,
  /** This gateway instance is shutting down. */
  gatewayRestarting: 4108,
} as const satisfies Record<string, GatewayCloseCode>

/** Closes that are not the gateway's own: a normal close, and going away (upstream on shutdown). */
export const NORMAL_CLOSE = 1000
export const GOING_AWAY = 1001
/** A reserved row whose socket never opened, or went without a close (cleanup). */
export const ABNORMAL_CLOSE = 1006
/** The gateway itself failed (a runner token it could not sign): the client reconnects with its own backoff. */
export const INTERNAL_ERROR = 1011
