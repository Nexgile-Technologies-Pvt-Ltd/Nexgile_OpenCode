/**
 * The words for a call refused because of the person's role in the workspace (`FORBIDDEN_ROLE`), outside the AI
 * connections (those: `ai-error-keys.ts`). The gateway (`apps/platform-api/src/modules/gateway/channel-policy.ts`) and
 * the runner's guard (`apps/cloud-runner/src/channel-guard.ts`) both name the role the call needs.
 */

import { FORBIDDEN_ROLE_CODE } from '@/lib/feature-disabled'
import { hostRoleAllows, type WorkspaceAccess } from '@/host'
import { channelMinRole } from './shared-app-host'

/** The gateway's refusal of a call on `channel` for this role, without asking it; null where the role may call it. */
export function refusedForRole(channel: string, role: WorkspaceAccess | undefined): Error | null {
  if (!role || hostRoleAllows({ workspaceAccess: role, minRoleOf: channelMinRole }, channel)) return null
  return Object.assign(new Error(`Your workspace role cannot use this channel (it needs ${channelMinRole(channel)}).`), { code: FORBIDDEN_ROLE_CODE })
}

/** "…(it needs owner)." from the gateway, "…needs the owner role in this workspace" from the runner. */
const NEEDED_ROLE = /\bneeds (?:the )?(editor|owner)\b/

/**
 * The refusal's words: a viewer's change, or an editor's change of what only the owner may change. Null for the
 * browser's own refusals (another member has it, the agent drives it): the Browser panel shows their text itself, and
 * to an owner or an editor "You can only view this workspace" would be wrong.
 */
export function roleRefusalKey(channel: string, error: unknown): 'cloud.workspace.viewOnlyRefused' | 'cloud.workspace.ownerOnlyRefused' | null {
  const message = (error as { message?: unknown } | null | undefined)?.message
  const role = typeof message === 'string' ? NEEDED_ROLE.exec(message)?.[1] : undefined
  if (role === 'owner') return 'cloud.workspace.ownerOnlyRefused'
  if (!role && channel.startsWith('browser-pane:')) return null
  return 'cloud.workspace.viewOnlyRefused'
}
