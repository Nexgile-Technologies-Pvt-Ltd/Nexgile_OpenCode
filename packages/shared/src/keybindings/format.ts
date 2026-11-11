/**
 * keybindings.json: the user's keyboard-shortcut overrides (KR-17).
 *
 * The file lives in the app config dir and follows VS Code's keybindings.json
 * shape, so a later import of VS Code keybindings (#26) only has to map VS Code
 * command ids onto our action ids:
 *
 *   [
 *     // Rebind an action ("mod" is Cmd on macOS and Ctrl elsewhere)
 *     { "key": "mod+shift+k", "command": "app.newChat" },
 *     // Remove an action's shortcut, VS Code style ...
 *     { "key": "mod+f", "command": "-app.search" },
 *     // ... or with an empty key
 *     { "key": "", "command": "app.toggleTheme" }
 *   ]
 *
 * Each action has one shortcut. A positive entry replaces the default (the last
 * one wins) and takes precedence over a removal for the same command, so the
 * VS Code idiom of "add the new key, remove the old one" works in any order.
 * Unlike VS Code, a removal ignores its `key` and unbinds the action outright.
 * App actions don't take chords ("ctrl+k ctrl+c") or `when` clauses: chords are
 * reported as issues, `when` is kept in the file but ignored (actions carry
 * their own when-clauses).
 *
 * Entries for any other command are code editor keybindings (#26): VS Code
 * editor command ids such as "editor.action.copyLinesDownAction", with VS Code
 * keys (chords included), `when` clauses and "-command" removals, applied by
 * the code editor exactly as VS Code would. `entries` carries them to the
 * renderer, which knows which ids are app actions.
 *
 * This module is pure (no fs) so the renderer, the main process and importers
 * can all use it; `storage.ts` reads and writes the file.
 */

export const KEYBINDINGS_FILE_NAME = 'keybindings.json'

/** One entry of keybindings.json. Unknown fields (`when`, `args`, ...) are preserved on rewrite. */
export interface KeybindingEntry {
  key: string
  command: string
  when?: string
  [field: string]: unknown
}

/** Effective overrides: action id -> canonical hotkey, or null when the user removed the shortcut. */
export type KeybindingOverrides = Record<string, string | null>

/** A key that could not be read as an app shortcut, for the command it was meant for. */
export interface KeybindingKeyIssue {
  command: string
  message: string
}

/** What the app reads from keybindings.json, as sent to the renderer. */
export interface KeybindingsState {
  /** Absolute path of keybindings.json (it may not exist yet). */
  path: string
  overrides: KeybindingOverrides
  /** Problems with the file as a whole (invalid JSON, malformed entries), as plain English sentences. */
  issues: string[]
  /**
   * Keys that are not valid app shortcuts (chords, unknown key names), per command. They are
   * problems for app actions; code editor commands accept chords and check keys themselves.
   */
  keyIssues?: KeybindingKeyIssue[]
  /** Every well-formed entry in file order (app actions and code editor commands alike). */
  entries?: KeybindingEntry[]
  /** False where the file can't be written (web UI); the shortcuts page is then read-only. */
  editable: boolean
}

/** How to change one command's binding. */
export type KeybindingChange =
  | { kind: 'set'; key: string }
  | { kind: 'unbind'; defaultKey?: string | null }
  | { kind: 'reset' }

// ─────────────────────────────────────────────────────────────────────────────
// Hotkey strings
// ─────────────────────────────────────────────────────────────────────────────

/** Canonical modifier order in a hotkey string. */
const MODIFIER_ORDER = ['mod', 'ctrl', 'alt', 'shift'] as const
type Modifier = (typeof MODIFIER_ORDER)[number]

const MODIFIER_ALIASES: Record<string, Modifier> = {
  mod: 'mod',
  cmdorctrl: 'mod',
  commandorcontrol: 'mod',
  cmd: 'mod',
  command: 'mod',
  meta: 'mod',
  super: 'mod',
  win: 'mod',
  ctrl: 'ctrl',
  control: 'ctrl',
  alt: 'alt',
  option: 'alt',
  opt: 'alt',
  shift: 'shift',
}

const NAMED_KEYS = new Set([
  'escape', 'tab', 'enter', 'space', 'backspace', 'delete', 'insert',
  'home', 'end', 'pageup', 'pagedown', 'up', 'down', 'left', 'right',
])

const PUNCTUATION_KEYS = new Set(['[', ']', ',', '.', '/', ';', "'", '`', '-', '=', '\\'])

const KEY_ALIASES: Record<string, string> = {
  esc: 'escape',
  return: 'enter',
  spacebar: 'space',
  del: 'delete',
  ins: 'insert',
  arrowup: 'up',
  arrowdown: 'down',
  arrowleft: 'left',
  arrowright: 'right',
  uparrow: 'up',
  downarrow: 'down',
  leftarrow: 'left',
  rightarrow: 'right',
  // KeyboardEvent.code names and VS Code scan codes ("[BracketLeft]")
  bracketleft: '[',
  bracketright: ']',
  comma: ',',
  period: '.',
  slash: '/',
  semicolon: ';',
  quote: "'",
  backquote: '`',
  minus: '-',
  equal: '=',
  backslash: '\\',
}

function isSupportedKey(key: string): boolean {
  return /^[a-z0-9]$/.test(key)
    || /^f([1-9]|1[0-9]|2[0-4])$/.test(key)
    || NAMED_KEYS.has(key)
    || PUNCTUATION_KEYS.has(key)
}

function normalizeKeyToken(token: string): string {
  // VS Code scan-code syntax: [KeyA], [Digit1], [BracketLeft]
  const scanCode = /^\[(.+)\]$/.exec(token)
  let key = (scanCode ? scanCode[1]! : token).toLowerCase()
  if (scanCode) {
    const letterOrDigit = /^(?:key|digit)([a-z0-9])$/.exec(key)
    if (letterOrDigit) key = letterOrDigit[1]!
  }
  return KEY_ALIASES[key] ?? key
}

export type NormalizeResult = { ok: true; hotkey: string } | { ok: false; error: string }

/**
 * Turns a user-written shortcut ("Ctrl+Shift+K", "cmd+[BracketLeft]", "mod+esc") into the canonical
 * lowercase form the app uses ("ctrl+shift+k", "mod+[", "mod+escape"): modifiers in the order
 * mod, ctrl, alt, shift, then exactly one key. `cmd`/`meta`/`cmdorctrl` mean `mod`; `ctrl` is kept
 * apart so macOS can tell Control from Command (elsewhere the app treats `ctrl` like `mod`).
 */
export function normalizeHotkey(input: string): NormalizeResult {
  const trimmed = input.trim()
  if (!trimmed) return { ok: false, error: 'the key is empty' }
  if (/\s/.test(trimmed)) return { ok: false, error: 'chords (several key presses in a row) are not supported' }

  const tokens = trimmed.split('+')
  if (tokens.some(token => token === '')) return { ok: false, error: 'a key name is missing around "+"' }

  const modifiers = new Set<Modifier>()
  let key: string | null = null
  for (const token of tokens) {
    const modifier = MODIFIER_ALIASES[token.toLowerCase()]
    if (modifier) {
      modifiers.add(modifier)
      continue
    }
    const normalized = normalizeKeyToken(token)
    if (!isSupportedKey(normalized)) return { ok: false, error: `"${token}" is not a supported key` }
    if (key !== null) return { ok: false, error: 'a shortcut can only have one non-modifier key' }
    key = normalized
  }
  if (key === null) return { ok: false, error: 'the shortcut has only modifier keys' }

  const ordered = MODIFIER_ORDER.filter(modifier => modifiers.has(modifier))
  return { ok: true, hotkey: [...ordered, key].join('+') }
}

/**
 * Electron menu accelerator for a canonical hotkey ("mod+shift+[" -> "CmdOrCtrl+Shift+[").
 * The native menu only shows these (the action registry handles the keys), so a close match is enough.
 */
export function toElectronAccelerator(hotkey: string, isMac: boolean): string {
  const parts = hotkey.split('+')
  const key = parts.pop() ?? ''
  const modifiers = parts.map(part => {
    if (part === 'mod') return 'CmdOrCtrl'
    if (part === 'ctrl') return isMac ? 'Ctrl' : 'CmdOrCtrl'
    if (part === 'alt') return 'Alt'
    if (part === 'shift') return 'Shift'
    return part
  })
  const keyNames: Record<string, string> = {
    escape: 'Esc', tab: 'Tab', enter: 'Enter', space: 'Space', backspace: 'Backspace',
    delete: 'Delete', insert: 'Insert', home: 'Home', end: 'End', pageup: 'PageUp',
    pagedown: 'PageDown', up: 'Up', down: 'Down', left: 'Left', right: 'Right',
  }
  const accelKey = keyNames[key] ?? key.toUpperCase()
  return [...new Set(modifiers), accelKey].join('+')
}

// ─────────────────────────────────────────────────────────────────────────────
// File contents
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Removes // and /* *\/ comments and trailing commas, as VS Code allows them in keybindings.json.
 * String contents are left untouched.
 */
export function stripJsonComments(text: string): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    const ch = text[i]!
    const next = text[i + 1]
    if (ch === '"') {
      // Copy the whole string literal, honouring escapes
      let j = i + 1
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1
      out += text.slice(i, j + 1)
      i = j + 1
    } else if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i++
    } else if (ch === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end === -1 ? text.length : end + 2
    } else {
      out += ch
      i++
    }
  }
  // Trailing commas before ] or } (outside strings: strings were copied verbatim above,
  // and a string can't contain an unescaped quote, so this only meets structural commas)
  return removeTrailingCommas(out)
}

function removeTrailingCommas(text: string): string {
  let out = ''
  let inString = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (inString) {
      out += ch
      if (ch === '\\') { out += text[i + 1] ?? ''; i++ }
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') { inString = true; out += ch; continue }
    if (ch === ',') {
      let j = i + 1
      while (j < text.length && /\s/.test(text[j]!)) j++
      if (text[j] === ']' || text[j] === '}') continue
    }
    out += ch
  }
  return out
}

export interface ParsedKeybindings {
  /** The file's array as written (every item, valid or not), or null when it isn't valid JSON / an array. */
  raw: unknown[] | null
  /** The well-formed entries. */
  entries: KeybindingEntry[]
  issues: string[]
}

/** Parses keybindings.json text (JSON with comments). An empty file means no overrides. */
export function parseKeybindingsJson(text: string): ParsedKeybindings {
  if (!text.trim()) return { raw: [], entries: [], issues: [] }

  let data: unknown
  try {
    data = JSON.parse(stripJsonComments(text.replace(/^﻿/, '')))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { raw: null, entries: [], issues: [`keybindings.json is not valid JSON: ${message}`] }
  }
  if (!Array.isArray(data)) {
    return { raw: null, entries: [], issues: ['keybindings.json must contain an array of { "key", "command" } entries'] }
  }

  const entries: KeybindingEntry[] = []
  const issues: string[] = []
  data.forEach((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      issues.push(`Entry ${index + 1} is not an object`)
      return
    }
    const { key, command } = item as Record<string, unknown>
    if (typeof command !== 'string' || !command.trim()) {
      issues.push(`Entry ${index + 1} has no "command"`)
      return
    }
    if (key !== undefined && typeof key !== 'string') {
      issues.push(`Entry ${index + 1} (${command}): "key" must be a string`)
      return
    }
    entries.push({ ...(item as Record<string, unknown>), key: key ?? '', command: command.trim() })
  })
  return { raw: data, entries, issues }
}

/** Effective overrides from parsed entries (see the module comment for the rules). */
export function resolveOverrides(entries: KeybindingEntry[]): { overrides: KeybindingOverrides; issues: string[]; keyIssues: KeybindingKeyIssue[] } {
  const bound = new Map<string, string | null>()
  const removed = new Set<string>()
  const issues: string[] = []
  const keyIssues: KeybindingKeyIssue[] = []

  for (const entry of entries) {
    if (entry.command.startsWith('-')) {
      const command = entry.command.slice(1).trim()
      if (command) removed.add(command)
      continue
    }
    if (!entry.key.trim()) {
      bound.set(entry.command, null)
      continue
    }
    const result = normalizeHotkey(entry.key)
    if (result.ok) {
      bound.set(entry.command, result.hotkey)
    } else {
      const message = `"${entry.key}" for ${entry.command}: ${result.error}`
      issues.push(message)
      keyIssues.push({ command: entry.command, message })
    }
  }

  const overrides: KeybindingOverrides = {}
  for (const command of removed) overrides[command] = null
  for (const [command, hotkey] of bound) overrides[command] = hotkey
  return { overrides, issues, keyIssues }
}

export interface ReadKeybindings {
  raw: unknown[] | null
  overrides: KeybindingOverrides
  /** File-level problems (see KeybindingsState.issues). */
  issues: string[]
  keyIssues: KeybindingKeyIssue[]
  entries: KeybindingEntry[]
}

/** Parse + resolve in one go. */
export function readKeybindingsText(text: string): ReadKeybindings {
  const parsed = parseKeybindingsJson(text)
  const resolved = resolveOverrides(parsed.entries)
  return { raw: parsed.raw, overrides: resolved.overrides, issues: parsed.issues, keyIssues: resolved.keyIssues, entries: parsed.entries }
}

/**
 * Adds entries to the file's array, replacing earlier entries with the same command, key and
 * `when` (so importing the same bindings twice doesn't duplicate them). Used by the VS Code import.
 */
export function mergeKeybindingEntries(raw: unknown[], added: KeybindingEntry[]): unknown[] {
  const sameEntry = (a: Record<string, unknown>, b: KeybindingEntry) =>
    typeof a.command === 'string' && a.command.trim() === b.command
    && (typeof a.key === 'string' ? a.key : '').trim().toLowerCase() === b.key.trim().toLowerCase()
    && (a.when ?? null) === (b.when ?? null)
  const kept = raw.filter(item => !(item && typeof item === 'object' && added.some(entry => sameEntry(item as Record<string, unknown>, entry))))
  return [...kept, ...added]
}

/** The file's array with one command's binding changed. Entries for other commands are kept as written. */
export function applyKeybindingChange(raw: unknown[], command: string, change: KeybindingChange): unknown[] {
  const kept = raw.filter(item => {
    if (!item || typeof item !== 'object') return true
    const itemCommand = (item as { command?: unknown }).command
    if (typeof itemCommand !== 'string') return true
    const trimmed = itemCommand.trim()
    return trimmed !== command && trimmed !== `-${command}`
  })
  if (change.kind === 'set') {
    const result = normalizeHotkey(change.key)
    if (!result.ok) throw new Error(`Invalid shortcut "${change.key}": ${result.error}`)
    return [...kept, { key: result.hotkey, command }]
  }
  if (change.kind === 'unbind') {
    // VS Code's removal form names the key it removes; fall back to "" when there is no default
    return [...kept, { key: change.defaultKey ?? '', command: `-${command}` }]
  }
  return kept
}

const FILE_HEADER = [
  '// Nexgile Code keyboard shortcuts. Each entry overrides one action\'s default shortcut:',
  '//   { "key": "mod+shift+k", "command": "app.newChat" }   use another shortcut ("mod" is Cmd on macOS, Ctrl elsewhere)',
  '//   { "key": "mod+n", "command": "-app.newChat" }         remove the shortcut',
  '// Settings > Shortcuts edits this file for you and lists every action.',
].join('\n')

/** File text for an array of entries, with a short explanatory header. */
export function serializeKeybindings(raw: unknown[]): string {
  return `${FILE_HEADER}\n${JSON.stringify(raw, null, 2)}\n`
}
