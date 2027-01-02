/**
 * The gateway's channel policy (PLT-08 step 1): RUN-10's cloud channel table decides, and this module holds no channel
 * names of its own (`channel-policy.test.ts` fails on a channel string literal here).
 *
 * For a browser `request`, in this order:
 * 1. no entry → `CHANNEL_NOT_FOUND`;
 * 2. an entry the runner does not serve (host not `runner`, status not `available`), a push channel, an entry only
 *    platform services call (`callers: 'platform'`, PLT-15's `callRunner`), or a runner invoke with no `minRole`
 *    (refused rather than guessed) → `NOT_OFFERED_IN_CLOUD`;
 * 3. a workspace role below the entry's `minRole` (viewer < editor < owner) → `FORBIDDEN_ROLE`;
 * 4. a right of the organisation's own roles that the call needs and the person does not have (CTL-3, `callNeeds`: what the
 *    entry says, and the arguments where these decide) → `FORBIDDEN_ROLE` too;
 * 5. otherwise the request goes to the runner.
 *
 * Somebody with whom one chat was shared (SHW-4) has no place in the workspace, so no connection of theirs gets here. What they may have done in
 * their chat goes through `callRunner`, which holds it to the list of `packages/protocol/src/one-chat.ts`, as the runner does again.
 *
 * The runner's own guard (apps/cloud-runner/src/channel-guard.ts) checks the same table again with the token's role and rights;
 * refusing here keeps refused calls from ever reaching a runner. The same rule filters `registeredChannels` in the
 * runner's `handshake_ack`, and `CLOUD_CLIENT_CAPABILITIES` decides which client capabilities a tab may advertise.
 */
import type { CoworkRight, PersonPlace } from '@nexgile/platform-client'
import type { ErrorCode } from '@nexgile/shared/protocol'
import { CLOUD_CHANNELS, CLOUD_CLIENT_CAPABILITIES, cloudChannel, roleAtLeast, type CloudChannelEntry } from '@nexgile/shared/protocol/cloud-availability'
import { callNeeds, mayUseChannel, missingRights } from '@nexgile/shared/protocol/cloud-rights'

export type ChannelTable = Readonly<Record<string, CloudChannelEntry>>
export type CapabilityTable = Readonly<Record<string, { providedBy: 'web' | 'none' }>>

export type ChannelRefusalCode = Extract<ErrorCode, 'CHANNEL_NOT_FOUND' | 'NOT_OFFERED_IN_CLOUD' | 'FORBIDDEN_ROLE'>

/** What somebody may not do, as the audit log names it: the right that their roles lack, or that they only look on in this workspace. */
export interface NotAllowed {
  action: CoworkRight | 'workspace.connect'
  reason: 'role' | 'workspace_viewer'
}
export type ChannelDecision = { allow: true } | { allow: false; code: ChannelRefusalCode; message: string; lacks?: NotAllowed }

const ALLOW: ChannelDecision = { allow: true }

/** What the gateway does with a browser's request on `channel` from a connection of somebody with this place in the workspace. */
export function decideRequest(channel: string, place: PersonPlace, args: readonly unknown[], table: ChannelTable = CLOUD_CHANNELS): ChannelDecision {
  const refusal = refusalOf(channel, place, table)
  if (refusal) return refusal
  const missing = missingRights(callNeeds(channel, args, table), place.rights)[0]
  if (missing === undefined) return ALLOW
  const [first, words] = typeof missing === 'string' ? [missing, missing] : [missing[0]!, missing.join(' or ')]
  return { allow: false, code: 'FORBIDDEN_ROLE', message: `Your roles in the organisation do not have a right that this needs (${words}).`, lacks: { action: first, reason: 'role' } }
}

function refusalOf(channel: string, { role }: PersonPlace, table: ChannelTable): Extract<ChannelDecision, { allow: false }> | null {
  const entry = cloudChannel(channel, table)
  if (!entry) return { allow: false, code: 'CHANNEL_NOT_FOUND', message: 'No such channel.' }
  if (entry.host !== 'runner' || entry.status !== 'available' || entry.kind !== 'invoke' || entry.callers === 'platform' || !entry.minRole) {
    return { allow: false, code: 'NOT_OFFERED_IN_CLOUD', message: 'This channel is not offered in the cloud.' }
  }
  if (!roleAtLeast(role, entry.minRole)) {
    return { allow: false, code: 'FORBIDDEN_ROLE', message: `Your workspace role cannot use this channel (it needs ${entry.minRole}).`, lacks: { action: 'workspace.connect', reason: 'workspace_viewer' } }
  }
  return null
}

/** The runner's `registeredChannels` cut to the channels this connection may call (non-strings dropped). */
export function filterRegisteredChannels(channels: unknown, place: PersonPlace, table: ChannelTable = CLOUD_CHANNELS): string[] {
  if (!Array.isArray(channels)) return []
  return channels.filter((c): c is string => typeof c === 'string' && refusalOf(c, place, table) === null && mayUseChannel(c, place.rights, table))
}

/** The capabilities RUN-10 says the web app provides (`providedBy: 'web'`). */
export function webCapabilities(table: CapabilityTable = CLOUD_CLIENT_CAPABILITIES): ReadonlySet<string> {
  return new Set(Object.keys(table).filter((name) => table[name]?.providedBy === 'web'))
}

/** A tab's advertised capabilities cut to those the web app provides, once each, in the order the tab sent them. */
export function filterClientCapabilities(capabilities: unknown, allowed: ReadonlySet<string> = webCapabilities()): string[] {
  if (!Array.isArray(capabilities)) return []
  const out: string[] = []
  for (const c of capabilities) if (typeof c === 'string' && allowed.has(c) && !out.includes(c)) out.push(c)
  return out
}
