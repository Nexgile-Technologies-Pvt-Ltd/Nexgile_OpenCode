/**
 * Permission level names (NAM-01, COW-05): the control is "Permissions" and its four
 * levels are Explore, Ask to Edit, Guarded and Execute, the same words on every screen
 * (the composer chip only shortens Ask to Edit to Ask). Internal ids stay `safe`, `ask`,
 * `guarded` and `allow-all`.
 *
 * Resolve these keys with `t()` at render time (never at module level).
 */
import type { PermissionMode } from '@nexgile/shared/agent/modes'

/** i18n key of each level's full name. */
export const PERMISSION_LEVEL_LABEL_KEYS: Record<PermissionMode, string> = {
  safe: 'mode.explore',
  ask: 'mode.askToEdit',
  guarded: 'mode.guarded',
  'allow-all': 'mode.execute',
}

/** The i18n key of a level's full name; a level this build does not know keeps its own `mode.<id>` key. */
export function permissionLevelLabelKey(mode: string | undefined): string {
  return mode && Object.hasOwn(PERMISSION_LEVEL_LABEL_KEYS, mode) ? PERMISSION_LEVEL_LABEL_KEYS[mode as PermissionMode] : `mode.${mode}`
}
