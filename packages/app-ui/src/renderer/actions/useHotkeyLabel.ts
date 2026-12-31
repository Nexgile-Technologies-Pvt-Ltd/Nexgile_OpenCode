import { useTranslation } from 'react-i18next'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { ACTION_LABEL_KEYS } from './labels'
import { useActionRegistry } from './registry'
import type { ActionId } from './definitions'

/**
 * Get the display string for an action's hotkey.
 *
 * @example
 * const hotkey = useHotkeyLabel('app.newChat') // "⌘N" on Mac
 *
 * @example
 * // In a tooltip
 * <Tooltip content={`New Chat ${useHotkeyLabel('app.newChat')}`}>
 */
export function useHotkeyLabel(actionId: ActionId): string | null {
  const { getHotkeyDisplay } = useActionRegistry()
  return getHotkeyDisplay(actionId)
}

/**
 * Get the action label and hotkey for display.
 *
 * @example
 * const { label, hotkey } = useActionLabel('app.newChat')
 * // label: "New Chat", hotkey: "⌘N"
 */
export function useActionLabel(actionId: ActionId) {
  const { t } = useTranslation()
  const { getAction, getHotkeyDisplay } = useActionRegistry()
  const action = getAction(actionId)
  return {
    // The registry's own label is the English one; another language has the label of Settings > Shortcuts
    label: shownLocale() ? t(ACTION_LABEL_KEYS[actionId]) : action.label,
    description: 'description' in action ? action.description : undefined,
    hotkey: getHotkeyDisplay(actionId),
  }
}
