import { useMemo } from 'react'
import { availablePermissionModes, type PermissionMode } from '@nexgile/shared/agent/modes'
import { isPermissionModeAllowed, permittedPermissionMode } from '@nexgile/shared/managed-settings/match'
import { permissionModeNeeds } from '@nexgile/shared/protocol/cloud-rights'
import { useRightsAllow } from '@/host'
import { useManagedSettings } from './useManagedSettings'

/**
 * Modes a picker offers, in Claude Code's order: Manual, Edit automatically, Plan, Auto and
 * Bypass permissions. All five, except Bypass permissions where the organization forbids it
 * (managed setting `allowBypassPermissions`), and without those in which nobody asks for
 * somebody whose own roles do not let them approve (CTL-3). The array is stable between renders.
 * `current` is accepted for call-site compatibility; every permitted mode is listed anyway.
 */
export function useAvailablePermissionModes(_current?: PermissionMode): PermissionMode[] {
  const { allowBypassPermissions } = useManagedSettings().settings
  const mayApprove = useRightsAllow('sessions:command', [undefined, { type: 'setPermissionMode', mode: 'allow-all' }])
  return useMemo(
    () => availablePermissionModes().filter(mode => isPermissionModeAllowed({ allowBypassPermissions }, mode) && (mayApprove || permissionModeNeeds(mode).length === 0)),
    [allowBypassPermissions, mayApprove],
  )
}

/** The mode something saved with `mode` runs at: Auto for Bypass permissions where the organization forbids it. */
export function usePermittedPermissionMode(): (mode: PermissionMode) => PermissionMode {
  const { allowBypassPermissions } = useManagedSettings().settings
  return useMemo(() => (mode: PermissionMode) => permittedPermissionMode({ allowBypassPermissions }, mode), [allowBypassPermissions])
}
