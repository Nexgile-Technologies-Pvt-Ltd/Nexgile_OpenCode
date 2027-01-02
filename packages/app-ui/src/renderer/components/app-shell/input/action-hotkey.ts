import type { ActionId } from '@/actions/definitions'
import { defaultHotkeyOf } from '@/actions/effective-hotkey'
import { formatHotkeyKeys } from '@/actions/hotkeys'
import { useOptionalActionRegistry } from '@/actions/registry'
import { isMac } from '@/lib/platform'
import { ctrlKeyName } from '@nexgile/ui/shortcut-label'

/** Platform glyph/word for one hotkey part, matching the action registry's display format. */
function keyLabel(part: string): string {
  switch (part) {
    case 'mod': return isMac ? '⌘' : ctrlKeyName()
    case 'shift': return isMac ? '⇧' : 'Shift'
    case 'alt': return isMac ? '⌥' : 'Alt'
    case 'escape': return 'Esc'
    case 'tab': return 'Tab'
    case 'enter': return '↵'
    default: return part.toUpperCase()
  }
}

/**
 * Keycaps for an action's current binding, including the user's keybindings.json override.
 * The composer also renders outside `ActionRegistryProvider` (playground), where `useActionLabel`
 * would throw, so this falls back to the default binding there.
 */
export function useActionHotkeyKeys(actionId: ActionId): string[] {
  const registry = useOptionalActionRegistry()
  if (registry) return registry.getHotkeyKeys(actionId)
  const hotkey = defaultHotkeyOf(actionId)
  return hotkey ? formatHotkeyKeys(hotkey) : []
}

/** Keycaps for the composer's own send / new-line keys (FreeFormInput handles them locally). */
export function composerSendKeys(sendMessageKey: 'enter' | 'cmd-enter'): { send: string[]; newLine: string[] } {
  return sendMessageKey === 'enter'
    ? { send: [keyLabel('enter')], newLine: [keyLabel('shift'), keyLabel('enter')] }
    : { send: [keyLabel('mod'), keyLabel('enter')], newLine: [keyLabel('enter')] }
}
