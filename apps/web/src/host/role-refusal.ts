/**
 * The words for a call refused because of what the person may do in the workspace (`FORBIDDEN_ROLE`), outside the AI
 * connections (those: `ai-error-keys.ts`). The gateway (`apps/platform-api/src/modules/gateway/channel-policy.ts`) and
 * the runner's guard (`apps/cloud-runner/src/channel-guard.ts`) both name the role, or the right (CTL-3), that the call needs.
 */

import { FORBIDDEN_ROLE_CODE } from '@/lib/feature-disabled'
import { hostRoleAllows, type WorkspaceAccess } from '@/host'
import { callNeeds, missingRights } from '@nexgile/shared/protocol/cloud-rights'
import { channelMinRole } from './shared-app-host'

/** The gateway's refusal of this call for somebody with this role and these rights there, without asking it; null where they may make it. */
export function refusedForRole(channel: string, { role, rights }: { role?: WorkspaceAccess; rights?: readonly string[] }, args: readonly unknown[]): Error | null {
  if (!role) return null
  const refuse = (message: string) => Object.assign(new Error(message), { code: FORBIDDEN_ROLE_CODE })
  if (!hostRoleAllows({ workspaceAccess: role, minRoleOf: channelMinRole }, channel)) return refuse(`Your workspace role cannot use this channel (it needs ${channelMinRole(channel)}).`)
  const missing = rights && missingRights(callNeeds(channel, args), rights)[0]
  return missing === undefined ? null : refuse(`Your roles in the organisation do not have a right that this needs (${typeof missing === 'string' ? missing : missing.join(' or ')}).`)
}

/** "…do not have a right that this needs (cowork.merge)." from the gateway, "…needs a right that this person does not have" from the runner. */
const MISSES_A_RIGHT = /\ba right that this (?:needs|person)\b/
/** Whether the refusal is about a right that the person's own roles lack, not about their place in the workspace. */
export const isAboutRight = (error: unknown): boolean => {
  const message = (error as { message?: unknown } | null | undefined)?.message
  return typeof message === 'string' && MISSES_A_RIGHT.test(message)
}

/** "…(it needs owner)." from the gateway, "…needs the owner role in this workspace" from the runner. */
const NEEDED_ROLE = /\bneeds (?:the )?(editor|owner)\b/

/**
 * The refusal's words: a viewer's change, or an editor's change of what only the owner may change. Null for the
 * browser's own refusals (another member has it, the agent drives it): the Browser panel shows their text itself, and
 * to an owner or an editor "You can only view this workspace" would be wrong.
 */
export function roleRefusalKey(channel: string, error: unknown): 'cloud.workspace.viewOnlyRefused' | 'cloud.workspace.ownerOnlyRefused' | 'cloud.workspace.rightRefused' | null {
  if (isAboutRight(error)) return 'cloud.workspace.rightRefused'
  const message = (error as { message?: unknown } | null | undefined)?.message
  const role = typeof message === 'string' ? NEEDED_ROLE.exec(message)?.[1] : undefined
  if (role === 'owner') return 'cloud.workspace.ownerOnlyRefused'
  if (!role && channel.startsWith('browser-pane:')) return null
  return 'cloud.workspace.viewOnlyRefused'
}
