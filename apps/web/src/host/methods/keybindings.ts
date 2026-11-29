/**
 * Keyboard shortcuts are read-only in the web app (WEB-02): there is no keybindings file of the
 * person's to write in the cloud. `getKeybindings` answers the defaults with `editable: false`,
 * so Settings > Keyboard shortcuts lists them with no edit controls; changing, resetting and
 * opening the file are hidden (`method-dispositions.ts`), and nothing changes them, so
 * `onKeybindingsChanged` never calls back.
 */
import type { KeybindingsState } from '@nexgile/shared/keybindings'
import type { WebHostMethods } from './types'

export const READ_ONLY_KEYBINDINGS: Readonly<KeybindingsState> = Object.freeze({ path: '', overrides: {}, issues: [], editable: false })

export const keybindingMethods: WebHostMethods = () => ({
  getKeybindings: async () => ({ ...READ_ONLY_KEYBINDINGS, overrides: {}, issues: [] }),
  onKeybindingsChanged: () => () => {},
})
