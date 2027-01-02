/**
 * The relay rules of one gateway connection (PLT-08 step 5), without sockets: each message is parsed once (`type`,
 * `id`, `channel` are read) and the original text is forwarded unchanged when allowed.
 *
 * Browser → runner:
 * - `request` on a channel the policy allows is forwarded; otherwise the browser gets the refusal back as a
 *   `response` envelope carrying `error` (`{ id, type: 'response', channel, error: { code, message } }`, as
 *   `WsRpcServer` answers a refused call: `WsRpcClient` reads a bare `error` envelope as a failed connection, not as
 *   the answer to one call) and the runner never sees it; the 20th refusal within a minute closes 4104;
 * - a `request` the policy allows on a channel that a feature flag gates (OPS-16, `gates.rpcChannels`) while that
 *   flag is off for the connection's organisation is answered the same way with `FEATURE_DISABLED` and
 *   `data.flag`, and not forwarded; these refusals do not count towards the 4104 limit (the client did nothing
 *   wrong, a kill switch is off);
 * - `response` and `error` are forwarded when their `id` is a pending server-to-client request of this connection; an
 *   answer that comes after that request timed out (up to a minute later) is dropped; any other id closes 4104;
 * - `sequence_ack` is forwarded; anything else (a second `handshake`, an unknown type, not JSON) closes 4104.
 *
 * Runner → browser:
 * - `response`, `event` and `error` are forwarded; a later `handshake_ack` is dropped (the first one is the
 *   handshake's, handshake.ts);
 * - `request` (a server-to-client call) is forwarded only for a capability the runner was told about; otherwise the
 *   gateway answers the runner itself, as a client without a handler does: a `response` with `error`
 *   `CAPABILITY_UNAVAILABLE`;
 * - anything else is dropped; a message that is not JSON closes 4103 (the runner is broken; the browser reconnects).
 *
 * Pending server-to-client requests time out after 30 s (`REQUEST_TIMEOUT_MS`), or USER_DIALOG_TIMEOUT_MS for the
 * dialog capabilities, as `invokeClient` waits on the runner. At most MAX_PENDING are kept: the oldest goes first.
 */
import { CLIENT_CONFIRM_DIALOG, CLIENT_OPEN_FILE_DIALOG } from '@nexgile/server-core/transport/client'
import { REQUEST_TIMEOUT_MS, USER_DIALOG_TIMEOUT_MS } from '@nexgile/shared/protocol'
import { decideRequest, type ChannelRefusalCode, type ChannelTable, type NotAllowed } from './channel-policy.ts'
import { CLOSE } from './close-codes.ts'
import { parseEnvelope } from './handshake.ts'
import type { PersonPlace } from '@nexgile/platform-client'

export const REFUSALS_PER_MINUTE = 20
export const LATE_ANSWER_MS = 60_000
export const MAX_PENDING = 1_024
const MINUTE_MS = 60_000
const DIALOG_CAPABILITIES: ReadonlySet<string> = new Set([CLIENT_CONFIRM_DIALOG, CLIENT_OPEN_FILE_DIALOG])

export type BrowserMessageType = 'request' | 'response' | 'error' | 'sequence_ack'

export type BrowserVerdict =
  | { act: 'forward'; type: BrowserMessageType }
  | { act: 'refuse'; reply: string; code: ChannelRefusalCode | 'FEATURE_DISABLED'; flag?: string; lacks?: NotAllowed }
  | { act: 'drop'; reason: 'late_answer' }
  | { act: 'close'; code: typeof CLOSE.protocolViolation; reason: 'not_json' | 'handshake_twice' | 'unknown_type' | 'bad_request' | 'unknown_response_id' | 'too_many_refusals' }

export type RunnerVerdict =
  | { act: 'forward'; type: 'response' | 'event' | 'error' | 'request' }
  | { act: 'answer_runner'; reply: string }
  | { act: 'drop'; reason: 'handshake_ack_again' | 'unexpected_type' }
  | { act: 'close'; code: typeof CLOSE.runnerDisconnected; reason: 'runner_not_json' }

export interface RelayOptions {
  /** What the person is in the workspace, with the rights that count for them there. */
  place: PersonPlace
  /** The capabilities the runner was told about (the filtered `clientCapabilities`). */
  capabilities: Iterable<string>
  now?: () => number
  table?: ChannelTable
  pendingTimeoutMs?: number
  dialogTimeoutMs?: number
  /**
   * OPS-16: the flag that switches `channel` off for this connection's organisation and person now, or null. Asked
   * for each request the policy allows (it reads the flag service's memory, never the database).
   */
  disabledBy?: (channel: string) => string | null
}

/** The words of a `FEATURE_DISABLED` refusal (the web app shows `web.flags.disabled`). */
export const FEATURE_DISABLED_MESSAGE = 'This feature is turned off for now.'

export class Relay {
  private readonly place: PersonPlace
  private readonly capabilities: ReadonlySet<string>
  private readonly now: () => number
  private readonly table: ChannelTable | undefined
  private readonly pendingTimeoutMs: number
  private readonly dialogTimeoutMs: number
  private readonly disabledBy: ((channel: string) => string | null) | undefined
  /** Server-to-client request id → when it times out (insertion order is the age order). */
  private readonly pending = new Map<string, number>()
  /** Ids that timed out → when they did; their late answers are dropped for LATE_ANSWER_MS. */
  private readonly expired = new Map<string, number>()
  private refusals: number[] = []

  constructor(o: RelayOptions) {
    this.place = o.place
    this.capabilities = new Set(o.capabilities)
    this.now = o.now ?? Date.now
    this.table = o.table
    this.pendingTimeoutMs = o.pendingTimeoutMs ?? REQUEST_TIMEOUT_MS
    this.dialogTimeoutMs = o.dialogTimeoutMs ?? USER_DIALOG_TIMEOUT_MS
    this.disabledBy = o.disabledBy
  }

  get pendingCount(): number {
    return this.pending.size
  }

  fromBrowser(message: string | Buffer | Uint8Array): BrowserVerdict {
    const env = parseEnvelope(message)
    if (!env) return { act: 'close', code: CLOSE.protocolViolation, reason: 'not_json' }
    switch (env.type) {
      case 'request': {
        if (typeof env.id !== 'string' || typeof env.channel !== 'string') return { act: 'close', code: CLOSE.protocolViolation, reason: 'bad_request' }
        const decision = decideRequest(env.channel, this.place, Array.isArray(env.args) ? env.args : [], this.table)
        if (decision.allow) {
          const flag = this.disabledBy?.(env.channel) ?? null
          if (flag === null) return { act: 'forward', type: 'request' }
          const reply = JSON.stringify({ id: env.id, type: 'response', channel: env.channel, error: { code: 'FEATURE_DISABLED', message: FEATURE_DISABLED_MESSAGE, data: { flag } } })
          return { act: 'refuse', reply, code: 'FEATURE_DISABLED', flag }
        }
        const at = this.now()
        this.refusals = this.refusals.filter((t) => at - t < MINUTE_MS)
        this.refusals.push(at)
        if (this.refusals.length >= REFUSALS_PER_MINUTE) return { act: 'close', code: CLOSE.protocolViolation, reason: 'too_many_refusals' }
        const reply = JSON.stringify({ id: env.id, type: 'response', channel: env.channel, error: { code: decision.code, message: decision.message } })
        return { act: 'refuse', reply, code: decision.code, ...(decision.lacks ? { lacks: decision.lacks } : {}) }
      }
      case 'response':
      case 'error': {
        this.sweep()
        const id = typeof env.id === 'string' ? env.id : null
        if (id !== null && this.pending.delete(id)) return { act: 'forward', type: env.type }
        if (id !== null && this.expired.delete(id)) return { act: 'drop', reason: 'late_answer' }
        return { act: 'close', code: CLOSE.protocolViolation, reason: 'unknown_response_id' }
      }
      case 'sequence_ack':
        return { act: 'forward', type: 'sequence_ack' }
      case 'handshake':
        return { act: 'close', code: CLOSE.protocolViolation, reason: 'handshake_twice' }
      default:
        return { act: 'close', code: CLOSE.protocolViolation, reason: 'unknown_type' }
    }
  }

  fromRunner(message: string | Buffer | Uint8Array): RunnerVerdict {
    const env = parseEnvelope(message)
    if (!env) return { act: 'close', code: CLOSE.runnerDisconnected, reason: 'runner_not_json' }
    switch (env.type) {
      case 'response':
      case 'event':
      case 'error':
        return { act: 'forward', type: env.type }
      case 'request': {
        const id = typeof env.id === 'string' ? env.id : null
        const channel = typeof env.channel === 'string' ? env.channel : null
        if (id === null || channel === null || !this.capabilities.has(channel)) {
          const reply = JSON.stringify({
            id: id ?? '',
            type: 'response',
            ...(channel !== null ? { channel } : {}),
            error: { code: 'CAPABILITY_UNAVAILABLE', message: 'The browser does not provide this capability.' },
          })
          return { act: 'answer_runner', reply }
        }
        this.sweep()
        if (this.pending.size >= MAX_PENDING) {
          const oldest = this.pending.keys().next().value as string
          this.pending.delete(oldest)
          this.remember(oldest)
        }
        this.pending.delete(id)
        this.pending.set(id, this.now() + (DIALOG_CAPABILITIES.has(channel) ? this.dialogTimeoutMs : this.pendingTimeoutMs))
        return { act: 'forward', type: 'request' }
      }
      case 'handshake_ack':
        return { act: 'drop', reason: 'handshake_ack_again' }
      default:
        return { act: 'drop', reason: 'unexpected_type' }
    }
  }

  /** Moves timed-out requests to the late-answer list and forgets late answers older than a minute. */
  sweep(): void {
    const at = this.now()
    for (const [id, until] of this.pending) {
      if (until > at) continue
      this.pending.delete(id)
      this.remember(id)
    }
    for (const [id, since] of this.expired) {
      if (at - since < LATE_ANSWER_MS) break
      this.expired.delete(id)
    }
  }

  private remember(id: string): void {
    this.expired.delete(id)
    this.expired.set(id, this.now())
    if (this.expired.size > MAX_PENDING) this.expired.delete(this.expired.keys().next().value as string)
  }
}
