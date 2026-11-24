import { useMemo } from 'react'
import { availablePermissionModes, type PermissionMode } from '@nexgile/shared/agent/modes'

/**
 * Modes a picker offers, in Claude Code's order: Manual, Edit automatically, Plan, Auto and
 * Bypass permissions (all five are always available). The array is stable between renders.
 * `current` is accepted for call-site compatibility; every mode is listed anyway.
 */
export function useAvailablePermissionModes(_current?: PermissionMode): PermissionMode[] {
  return useMemo(() => availablePermissionModes(), [])
}
