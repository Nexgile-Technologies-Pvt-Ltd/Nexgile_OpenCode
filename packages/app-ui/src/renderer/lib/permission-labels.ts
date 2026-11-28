/**
 * Permission level names (NAM-01, COW-05): the control is "Permissions" and its five
 * levels carry Claude Code's names, the same words on every screen: Manual (`ask`),
 * Edit automatically (`accept-edits`), Plan (`safe`), Auto (`guarded`) and Bypass
 * permissions (`allow-all`). The ids are the stored values, so the key names below
 * (`mode.explore`, `mode.askToEdit`, …) are kept too.
 *
 * Resolve these keys with `t()` at render time (never at module level).
 */
import type { PermissionMode } from '@nexgile/shared/agent/modes'

/** i18n key of each level's full name. */
export const PERMISSION_LEVEL_LABEL_KEYS: Record<PermissionMode, string> = {
  safe: 'mode.explore',
  ask: 'mode.askToEdit',
  'accept-edits': 'mode.acceptEdits',
  guarded: 'mode.guarded',
  'allow-all': 'mode.execute',
}

/** The i18n key of a level's full name; a level this build does not know keeps its own `mode.<id>` key. */
export function permissionLevelLabelKey(mode: string | undefined): string {
  return mode && Object.hasOwn(PERMISSION_LEVEL_LABEL_KEYS, mode) ? PERMISSION_LEVEL_LABEL_KEYS[mode as PermissionMode] : `mode.${mode}`
}
