/**
 * Wire protocol types for the WS-based RPC layer.
 *
 * Shared between server (main process / headless) and client (renderer / Node).
 */
import type { CloudRight } from './cloud-rights'

// ---------------------------------------------------------------------------
// Message envelope
// ---------------------------------------------------------------------------

export type MessageType =
  | 'handshake'
  | 'handshake_ack'
  | 'request'
  | 'response'
  | 'event'
  | 'error'
  | 'sequence_ack'

export interface MessageEnvelope {
  /** Correlation ID. UUIDv4 for requests; echoed in responses. */
  id: string
  type: MessageType
  /** Required for request / response / event / error. */
  channel?: string
  /** Request args or event payload. */
  args?: unknown[]
  /** Response payload. */
  result?: unknown
  /** Structured error. */
  error?: WireError
  /** Sent on handshake / handshake_ack. */
  protocolVersion?: string
  /** Sent on handshake by the client. */
  workspaceId?: string
  /** Sent on handshake for remote auth. */
  token?: string
  /** Sent on handshake by the client: the time zone (IANA) of the device that somebody sits at. Whoever works for them may ask for it. */
  timeZone?: string
  /** Assigned by server in handshake_ack. */
  clientId?: string
  /** Server identity stamp on outgoing events. For MultiClient source disambiguation. */
  serverId?: string
  /** Electron webContents.id, sent on handshake by local clients. */
  webContentsId?: number
  /** Client capabilities advertised on handshake. */
  clientCapabilities?: string[]
  /** Server-registered channels, sent in handshake_ack. Clients use this to avoid calling unavailable channels. */
  registeredChannels?: string[]

  // -- Reliable delivery fields --

  /** Per-client monotonic delivery sequence number, assigned when an event is targeted to that client. */
  seq?: number
  /** Client's last processed per-client seq — sent in sequence_ack and reconnect handshake. */
  lastSeq?: number
  /** Previous clientId — sent by client on reconnect handshake. */
  reconnectClientId?: string
  /** True when handshake_ack is for a reconnection (vs fresh connect). */
  reconnected?: boolean
  /** True when server buffer was evicted — client must do a full state refresh. */
  stale?: boolean
  /** Server app version, sent in handshake_ack. Clients can use this for compatibility checks. */
  serverVersion?: string
  /** Largest message the server accepts, in bytes (handshake_ack); a bigger one closes the connection. See message-limits.ts. */
  maxMessageBytes?: number
  /** How many bytes a second one connection may send over time (handshake_ack); one that sends more is closed. Absent: no such limit. */
  maxBytesPerSecond?: number
  /**
   * Whose connection this is and what their role in the workspace allows, sent in handshake_ack by the runner gateway of
   * a workspace that several people share. Absent on this computer's own server and from an older gateway.
   */
  member?: ConnectionMember
}

/** The person of a connection to a shared workspace, as its runner knows them (the author of their messages). */
export interface ConnectionMember {
  id: string
  role: 'owner' | 'editor' | 'viewer'
  /** CTL-3: what they may do there, by their roles in the organisation; absent from a gateway before there were own roles: everything that the role allows. */
  rights?: readonly CloudRight[]
}

export interface WireError {
  code: ErrorCode
  message: string
  data?: unknown
}

// ---------------------------------------------------------------------------
// Error codes
// ---------------------------------------------------------------------------

export type ErrorCode =
  | 'HANDLER_ERROR'
  | 'CHANNEL_NOT_FOUND'
  | 'AUTH_FAILED'
  | 'PROTOCOL_VERSION_UNSUPPORTED'
  | 'SESSION_NOT_IDLE'
  | 'SESSION_ID_CONFLICT'
  | 'ARTIFACT_NOT_PORTABLE'
  | 'TRANSFER_TOO_LARGE'
  | 'TRANSFER_TIMEOUT'
  | 'TRANSFER_VERIFICATION_FAILED'
  | 'REQUEST_TIMEOUT'
  | 'CAPABILITY_UNAVAILABLE'
  | 'CLIENT_DISCONNECTED'
  | 'CLIENT_REQUEST_TIMEOUT'
  | 'BROWSER_NO_CAPABLE_CLIENT'
  | 'BROWSER_INSTANCE_NOT_OWNED'
  | 'BROWSER_REMOTE_UPLOAD_NOT_SUPPORTED'
  | 'BROWSER_REMOTE_EVALUATE_BLOCKED'
  | 'BROWSER_REMOTE_FILE_BLOCKED'
  /** The cloud runner does not offer this channel to this caller (RUN-01, RUN-10: not served by the runner, or outside a platform service's allow-list). */
  | 'NOT_OFFERED_IN_CLOUD'
  /** The caller's workspace role is below the channel's `minRole` in the cloud table (RUN-10). */
  | 'FORBIDDEN_ROLE'
  /** The cloud workspace's volume is full: new sessions, threads and clones are refused (RUN-09). */
  | 'DISK_FULL'
  /** A repository trust call named a commit that is no longer the checkout's HEAD: review the summary again (RUN-05). */
  | 'TRUST_STALE_HEAD'
  /** The checkout links files from outside it into what trust loads, so it cannot be trusted (RUN-05). */
  | 'TRUST_OUTSIDE_LINKS'
  /** Somebody else changed the limits of a task since the caller read them (AUT-5). */
  | 'TASK_LIMITS_CHANGED'
  /** What the person began to change is no longer what is stored: somebody else saved it meanwhile, and nothing was written over (`basedOn`). */
  | 'CHANGED_MEANWHILE'
  /** A rule of the organisation does not let these words go to a model, or nobody could look at them (CTL-13): the message says which one and whom to ask. */
  | 'MESSAGE_RULES'
  /** Such a rule asks first; `data.rules` names them, one to a line. The same call with `AboutRules` and `data.of` in it is the answer. */
  | 'MESSAGE_RULE_ASKS'
  /** The cloud gateway's message rate was exceeded; `data.retryAfterSeconds` says when to reconnect (PLT-08, close 4105). */
  | 'RATE_LIMITED'
  /** A feature flag or kill switch is off for this workspace's organisation (OPS-16); `data.flag` names it. */
  | 'FEATURE_DISABLED'

const KNOWN_ERROR_CODES: ReadonlySet<string> = new Set<ErrorCode>([
  'HANDLER_ERROR',
  'CHANNEL_NOT_FOUND',
  'AUTH_FAILED',
  'PROTOCOL_VERSION_UNSUPPORTED',
  'SESSION_NOT_IDLE',
  'SESSION_ID_CONFLICT',
  'ARTIFACT_NOT_PORTABLE',
  'TRANSFER_TOO_LARGE',
  'TRANSFER_TIMEOUT',
  'TRANSFER_VERIFICATION_FAILED',
  'REQUEST_TIMEOUT',
  'CAPABILITY_UNAVAILABLE',
  'CLIENT_DISCONNECTED',
  'CLIENT_REQUEST_TIMEOUT',
  'BROWSER_NO_CAPABLE_CLIENT',
  'BROWSER_INSTANCE_NOT_OWNED',
  'BROWSER_REMOTE_UPLOAD_NOT_SUPPORTED',
  'BROWSER_REMOTE_EVALUATE_BLOCKED',
  'BROWSER_REMOTE_FILE_BLOCKED',
  'NOT_OFFERED_IN_CLOUD',
  'FORBIDDEN_ROLE',
  'DISK_FULL',
  'TRUST_STALE_HEAD',
  'TRUST_OUTSIDE_LINKS',
  'TASK_LIMITS_CHANGED',
  'CHANGED_MEANWHILE',
  'MESSAGE_RULES',
  'MESSAGE_RULE_ASKS',
  'RATE_LIMITED',
  'FEATURE_DISABLED',
])

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && KNOWN_ERROR_CODES.has(value)
}

/** What a person answers to `MESSAGE_RULE_ASKS` (CTL-13): the words go on as they are, or with signs in the place of what the rules hide. */
export interface AboutRules {
  of: string
  goesOn: boolean
}

/**
 * Sender-side helper for throwing transport errors with a typed `code`.
 *
 * Class identity is lost across the wire — the transport reconstructs a plain
 * `Error` with `.code` on the receiving side. Receivers MUST branch on
 * `err.code === 'X'`, never `err instanceof CodedError`.
 */
export class CodedError extends Error {
  readonly code: ErrorCode
  /**
   * Plain JSON facts the caller acts on (WEB-09: a too-large answer's `size` and `limit`), sent with
   * the error as `WireError.data` and read by the client as the error's `data`. Never put a path,
   * a file's contents or anything secret here: it goes to the caller as it is.
   */
  readonly data?: Record<string, string | number | boolean>
  constructor(code: ErrorCode, message: string, data?: Record<string, string | number | boolean>) {
    super(message)
    this.code = code
    this.name = 'CodedError'
    if (data !== undefined) this.data = data
  }
}

// ---------------------------------------------------------------------------
// Push target (server → clients)
// ---------------------------------------------------------------------------

export type PushTarget =
  | { to: 'all'; exclude?: string }
  | { to: 'workspace'; workspaceId: string; exclude?: string }
  | { to: 'client'; clientId: string }

// ---------------------------------------------------------------------------
// Protocol constants
// ---------------------------------------------------------------------------

export const PROTOCOL_VERSION = '1.0'

/** Heartbeat interval in ms. Server pings every 30s. */
export const HEARTBEAT_INTERVAL_MS = 30_000

/** Client that misses this many pongs gets terminated. */
export const HEARTBEAT_MAX_MISSED = 2

/** The reason of the close (code 1006) that the web app's client gives a connection when the browser goes offline. */
export const OFFLINE_CLOSE_REASON = 'offline'

/** The reason of the close (code 1006) when the web app lets a connection rest that nobody looks at. It comes back by itself, so nothing is said about it. */
export const RESTING_CLOSE_REASON = 'resting'

/** Default request timeout in ms. */
export const REQUEST_TIMEOUT_MS = 30_000

// -- Reliable delivery constants --

/** Max events to retain per client in the ring buffer. */
export const EVENT_BUFFER_MAX_SIZE = 500

/** Events older than this are evicted from the buffer. */
export const EVENT_BUFFER_TTL_MS = 30_000

/** How long to retain a disconnected client's buffer for potential reconnect. */
export const DISCONNECTED_CLIENT_TTL_MS = 60_000

/** Client sends a sequence_ack every N ms. */
export const SEQUENCE_ACK_INTERVAL_MS = 5_000
