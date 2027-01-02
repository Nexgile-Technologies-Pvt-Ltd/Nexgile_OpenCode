/**
 * The gateway's handshake (PLT-08 step 4): the browser's first message is checked, then rewritten for the runner, and
 * the runner's `handshake_ack` is cut to what this connection may use.
 *
 * Rewrite: `token` becomes the per-connection runner token (the browser never holds one); `workspaceId`,
 * `reconnectClientId` and `lastSeq` pass through unchanged (the engine workspace inside this runner, and the reconnect
 * identity `WsRpcServer` checks); `timeZone`, the zone in which the person sits, when it is one; `webContentsId` is removed (so it is null on every connection and reconnect);
 * `clientCapabilities` keeps only what the web app provides (RUN-10's `CLOUD_CLIENT_CAPABILITIES`). Every other field
 * is dropped.
 *
 * Ack: `registeredChannels` keeps the channels the policy allows for this connection's role, and `maxMessageBytes`
 * is the smaller of the runner's and GATEWAY_MAX_MESSAGE_BYTES. `maxBytesPerSecond` is GATEWAY_BYTES_PER_SECOND: the app
 * waits with a large message instead of being closed 4105. `member` names the connection's person and their role:
 * the desktop app (HND-05) has no page around it that knows them, and needs both to tell the person's own messages,
 * empty chats and returned words from a colleague's.
 */
import type { PersonPlace } from '@nexgile/platform-client'
import { PROTOCOL_VERSION, type ConnectionMember } from '@nexgile/shared/protocol'
import type { CloudRole } from '@nexgile/shared/protocol/cloud-availability'
import { knownTimeZone } from '@nexgile/shared/utils/time-zone'
import { filterClientCapabilities, filterRegisteredChannels, webCapabilities, type ChannelTable } from './channel-policy.ts'

/** How long the browser has for its handshake, and the runner for its ack. */
export const HANDSHAKE_TIMEOUT_MS = 5_000

export type Envelope = Record<string, unknown>

/** The JSON object of a message, or null (not JSON, not an object, binary that is not UTF-8 JSON). */
export function parseEnvelope(message: string | Buffer | Uint8Array): Envelope | null {
  let text: string
  try {
    text = typeof message === 'string' ? message : new TextDecoder('utf-8', { fatal: true }).decode(message)
  } catch {
    return null
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Envelope) : null
}

/** The major part of a protocol version (`1` of `1.0`), or null when it is not one. */
export function protocolMajor(version: unknown): string | null {
  if (typeof version !== 'string') return null
  const m = /^(\d{1,6})(?:\.\d{1,6})?$/.exec(version)
  return m ? m[1]! : null
}

export type ClientHandshakeCheck = { ok: true; envelope: Envelope } | { ok: false; reason: 'not_json' | 'not_handshake' | 'protocol_version' }

/** The browser's first message: JSON, a `handshake`, with the runner's protocol major version. */
export function checkClientHandshake(message: string | Buffer | Uint8Array, runnerVersion: string = PROTOCOL_VERSION): ClientHandshakeCheck {
  const envelope = parseEnvelope(message)
  if (!envelope) return { ok: false, reason: 'not_json' }
  if (envelope.type !== 'handshake') return { ok: false, reason: 'not_handshake' }
  const major = protocolMajor(envelope.protocolVersion)
  if (major === null || major !== protocolMajor(runnerVersion)) return { ok: false, reason: 'protocol_version' }
  return { ok: true, envelope }
}

export interface RewrittenHandshake {
  text: string
  /** The capabilities the runner was told about: the relay forwards server-to-client calls for these only. */
  capabilities: string[]
}

/** The browser's handshake as the runner gets it (see the module comment). */
export function rewriteHandshake(envelope: Envelope, runnerToken: string, allowed: ReadonlySet<string> = webCapabilities()): RewrittenHandshake {
  const capabilities = filterClientCapabilities(envelope.clientCapabilities, allowed)
  const out: Envelope = {
    id: typeof envelope.id === 'string' ? envelope.id : crypto.randomUUID(),
    type: 'handshake',
    protocolVersion: envelope.protocolVersion,
    token: runnerToken,
    clientCapabilities: capabilities,
  }
  if (typeof envelope.workspaceId === 'string') out.workspaceId = envelope.workspaceId
  const timeZone = knownTimeZone(envelope.timeZone)
  if (timeZone) out.timeZone = timeZone
  if (typeof envelope.reconnectClientId === 'string') out.reconnectClientId = envelope.reconnectClientId
  if (typeof envelope.lastSeq === 'number' && Number.isFinite(envelope.lastSeq)) out.lastSeq = envelope.lastSeq
  return { text: JSON.stringify(out), capabilities }
}

/** The runner's `handshake_ack` as the browser gets it (see the module comment). */
export function filterHandshakeAck(ack: Envelope, member: ConnectionMember & PersonPlace, { maxMessageBytes: gatewayMaxMessageBytes, bytesPerSecond }: { maxMessageBytes: number; bytesPerSecond: number }, table?: ChannelTable): string {
  const runnerMax = typeof ack.maxMessageBytes === 'number' && Number.isFinite(ack.maxMessageBytes) && ack.maxMessageBytes > 0 ? ack.maxMessageBytes : gatewayMaxMessageBytes
  return JSON.stringify({
    ...ack,
    registeredChannels: filterRegisteredChannels(ack.registeredChannels, member, table),
    maxMessageBytes: Math.min(runnerMax, gatewayMaxMessageBytes),
    maxBytesPerSecond: bytesPerSecond,
    member,
  })
}
