import { useMemo } from 'react'
import { availablePermissionModes, type PermissionMode } from '@nexgile/shared/agent/modes'

/**
 * Modes a picker offers, strictest → loosest: Explore, Ask to Edit, Guarded and
 * Execute (all four are always available). The array is stable between renders.
 * `current` is accepted for call-site compatibility; every mode is listed anyway.
 */
export function useAvailablePermissionModes(_current?: PermissionMode): PermissionMode[] {
  return useMemo(() => availablePermissionModes(), [])
}
