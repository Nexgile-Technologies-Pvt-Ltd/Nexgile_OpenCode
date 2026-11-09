/**
 * Code editor keybindings from keybindings.json (#26): entries for Monaco commands, written the
 * VS Code way (platform modifiers, chords, `when` clauses, "-command" removals), so bindings
 * imported from VS Code behave as they did there.
 *
 * App actions in the same file are handled by the action registry; this module only sees the
 * other entries. Monaco's keybinding rules are global, so one set is applied for every editor and
 * replaced as a whole when the file changes.
 */

import type { KeybindingEntry } from '@nexgile/shared/keybindings'
import { vscodeKeyToAppHotkey } from '@nexgile/shared/vscode-import/keybindings'
import { setEditorChordPrefixes, setEditorOwnedKeys } from '@/lib/editor-chords'
import { isMac } from '@/lib/platform'
import { KeyCodeUtils } from 'monaco-editor/esm/vs/base/common/keyCodes.js'
import { monaco } from './monaco'


/** VS Code scan-code names ("[BracketLeft]") as the key names VS Code also accepts. */
const SCAN_CODE_KEYS: Record<string, string> = {
  bracketleft: '[', bracketright: ']', comma: ',', period: '.', slash: '/', semicolon: ';',
  quote: "'", backquote: '`', minus: '-', equal: '=', backslash: '\\', intlbackslash: 'oem_102',
  space: 'space', enter: 'enter', escape: 'escape', tab: 'tab', backspace: 'backspace',
  arrowup: 'up', arrowdown: 'down', arrowleft: 'left', arrowright: 'right',
}

function keyCodeFor(token: string): number {
  const scan = /^\[(.+)\]$/.exec(token)
  let name = token
  if (scan) {
    const code = scan[1]!.toLowerCase()
    const letterOrDigit = /^(?:key|digit)([a-z0-9])$/.exec(code)
    name = letterOrDigit ? letterOrDigit[1]! : SCAN_CODE_KEYS[code] ?? code
  }
  return KeyCodeUtils.fromUserSettings(name)
}

/** One chord ("ctrl+shift+k") as a Monaco keybinding number, or null if it can't be read. */
function chordToKeybinding(chord: string): number | null {
  const tokens = chord.split('+').map(token => token.trim().toLowerCase())
  // "ctrl++" style keys: an empty last token after a "+" means the "+" key itself... VS Code writes "="
  if (tokens.some(token => !token)) return null
  let mods = 0
  let keyCode = 0
  for (const token of tokens) {
    switch (token) {
      case 'ctrl':
      case 'control':
        // Monaco's CtrlCmd is Cmd on macOS and Ctrl elsewhere; WinCtrl is the other one
        mods |= isMac ? monaco.KeyMod.WinCtrl : monaco.KeyMod.CtrlCmd
        continue
      case 'cmd':
      case 'meta':
      case 'win':
      case 'super':
        mods |= isMac ? monaco.KeyMod.CtrlCmd : monaco.KeyMod.WinCtrl
        continue
      case 'shift':
        mods |= monaco.KeyMod.Shift
        continue
      case 'alt':
      case 'option':
        mods |= monaco.KeyMod.Alt
        continue
    }
    if (keyCode) return null
    keyCode = keyCodeFor(token)
    if (!keyCode) return null
  }
  return keyCode ? (mods | keyCode) : null
}

/** A VS Code key string (with an optional second chord) as a Monaco keybinding; 0 for "no key". */
export function vscodeKeyToMonaco(key: string): number | null {
  const chords = key.trim().split(/\s+/).filter(Boolean)
  if (chords.length === 0) return 0
  if (chords.length > 2) return null
  const first = chordToKeybinding(chords[0]!)
  if (first === null) return null
  if (chords.length === 1) return first
  const second = chordToKeybinding(chords[1]!)
  return second === null ? null : monaco.KeyMod.chord(first, second)
}

export interface EditorKeybindingProblem {
  command: string
  key: string
  message: string
}

/** Monaco keybinding rules for keybindings.json entries; entries that can't apply are returned as problems. */
export function toMonacoRules(entries: KeybindingEntry[]): { rules: monaco.editor.IKeybindingRule[]; problems: EditorKeybindingProblem[] } {
  const rules: monaco.editor.IKeybindingRule[] = []
  const problems: EditorKeybindingProblem[] = []
  for (const entry of entries) {
    const removal = entry.command.startsWith('-')
    const keybinding = vscodeKeyToMonaco(entry.key)
    if (keybinding === null) {
      problems.push({ command: entry.command, key: entry.key, message: `"${entry.key}" is not a key the code editor understands` })
      continue
    }
    if (keybinding === 0 && !removal) continue
    rules.push({
      keybinding,
      command: entry.command,
      ...(typeof entry.when === 'string' && entry.when.trim() ? { when: entry.when } : {}),
      ...(entry.args !== undefined ? { commandArgs: entry.args } : {}),
    })
  }
  return { rules, problems }
}

let applied: monaco.IDisposable | null = null
let appliedKey = ''

/** Replaces the code editor keybindings with these entries (no-op when they haven't changed). */
export function applyEditorKeybindings(entries: KeybindingEntry[]): EditorKeybindingProblem[] {
  const { rules, problems } = toMonacoRules(entries)
  const key = JSON.stringify(rules)
  if (key === appliedKey) return problems
  applied?.dispose()
  applied = rules.length > 0 ? monaco.editor.addKeybindingRules(rules) : null
  appliedKey = key
  // The first steps of chords, and the user's own one-step editor keys, so app shortcuts leave
  // them to the editor (a keybindings.json entry overrides a default shortcut, as in VS Code)
  const chordStarts: string[] = []
  const ownKeys: string[] = []
  for (const entry of entries) {
    const chords = entry.key.trim().split(/\s+/)
    if (entry.command.startsWith('-') || chords.length === 0) continue
    const first = vscodeKeyToAppHotkey(chords[0]!, isMac ? 'darwin' : 'linux')
    if (!first.ok) continue
    if (chords.length >= 2) chordStarts.push(first.hotkey)
    else ownKeys.push(first.hotkey)
  }
  setEditorChordPrefixes(chordStarts)
  setEditorOwnedKeys(ownKeys)
  return problems
}
