/**
 * Keeps app shortcuts out of the way of the code editor's chords (#26).
 *
 * Monaco and VS Code use two-step chords such as Cmd/Ctrl+K Cmd/Ctrl+C (comment) or chords
 * imported from a VS Code keybindings.json. The app's own shortcuts (Cmd/Ctrl+K opens Search) are
 * handled in the capture phase, before the editor sees the key, so while the code editor has focus
 * a key that starts an editor chord, and the key that completes it, are left to the editor.
 */

import { matchesHotkey } from '@/actions/hotkeys'

/** Monaco's own chords all start with Cmd/Ctrl+K. */
const DEFAULT_PREFIXES = ['mod+k']

let prefixes: string[] = DEFAULT_PREFIXES
let chordPending = false

/** First steps of the editor's chords, as app hotkeys ("mod+k"); the editor sets these from keybindings.json. */
export function setEditorChordPrefixes(hotkeys: string[]): void {
  prefixes = [...new Set([...DEFAULT_PREFIXES, ...hotkeys])]
}

let ownedKeys: string[] = []

/**
 * One-step keys the user bound to editor commands in keybindings.json (as app hotkeys). While the
 * code editor has focus they reach the editor, even where an app shortcut uses the same key
 * (Cmd/Ctrl+Shift+D bound to "copy line down" wins over Run and Debug's default).
 */
export function setEditorOwnedKeys(hotkeys: string[]): void {
  ownedKeys = [...new Set(hotkeys)]
}

const MODIFIER_KEYS = new Set(['Control', 'Meta', 'Alt', 'Shift', 'CapsLock', 'OS'])

function inCodeEditor(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest('.monaco-editor')
}

/** True when this key press belongs to an editor chord, so app shortcuts must not handle it. */
export function isEditorChordKey(e: KeyboardEvent): boolean {
  if (!inCodeEditor(e.target)) {
    chordPending = false
    return false
  }
  if (MODIFIER_KEYS.has(e.key)) return chordPending
  if (chordPending) {
    chordPending = false
    return true
  }
  if (prefixes.some(hotkey => matchesHotkey(e, hotkey))) {
    chordPending = true
    return true
  }
  return ownedKeys.some(hotkey => matchesHotkey(e, hotkey))
}
