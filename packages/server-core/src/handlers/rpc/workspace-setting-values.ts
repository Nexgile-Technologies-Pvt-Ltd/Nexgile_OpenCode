/**
 * What a workspace setting may be set to (`workspace:settingsUpdate`). A value that is none was stored as it came and
 * read as "not set", so a wrong one silently took the chosen permission mode away.
 */
import { isPermissionMode, PERMISSION_MODE_ORDER } from '@nexgile/shared/agent/mode-types'
import { normalizeThinkingLevel, THINKING_LEVEL_IDS } from '@nexgile/shared/agent/thinking-levels'

/** Why `value` cannot be stored under `key`, or null. No value (`undefined`, `null`) sets the default again. */
export function invalidWorkspaceSetting(key: string, value: unknown): string | null {
  if (key === 'name') return typeof value === 'string' && value.trim() ? null : 'A workspace needs a name.'
  if (value === undefined || value === null) return null
  if (key === 'permissionMode' && !isPermissionMode(value)) return `Permission mode must be one of ${PERMISSION_MODE_ORDER.join(', ')}.`
  if (key === 'cyclablePermissionModes' && !(Array.isArray(value) && value.length > 0 && value.every(isPermissionMode))) {
    return `Permission modes must be a list of ${PERMISSION_MODE_ORDER.join(', ')}.`
  }
  if (key === 'thinkingLevel' && normalizeThinkingLevel(value) === undefined) return `Thinking level must be one of ${THINKING_LEVEL_IDS.join(', ')}.`
  return null
}
