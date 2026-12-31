/**
 * Reads and writes keybindings.json in the config dir (see format.ts for the file format).
 * Paths are parameters so tests and other config dirs can use the same code.
 */

import { existsSync, mkdirSync, readFileSync } from 'fs'
import { dirname, join } from 'path'
import { CONFIG_DIR } from '../config/paths.ts'
import { atomicWriteFileSync } from '../utils/files.ts'
import {
  KEYBINDINGS_FILE_NAME,
  applyKeybindingChange,
  mergeKeybindingEntries,
  readKeybindingsText,
  serializeKeybindings,
  type KeybindingChange,
  type KeybindingEntry,
  type KeybindingsState,
} from './format.ts'

export function getKeybindingsPath(configDir: string = CONFIG_DIR): string {
  return join(configDir, KEYBINDINGS_FILE_NAME)
}

function readText(path: string): string {
  try {
    return existsSync(path) ? readFileSync(path, 'utf-8') : ''
  } catch {
    return ''
  }
}

/** Current overrides and problems in the file. A missing file means no overrides. */
export function loadKeybindingsState(path: string = getKeybindingsPath()): KeybindingsState {
  const { overrides, issues, keyIssues, entries } = readKeybindingsText(readText(path))
  return { path, overrides, issues, keyIssues, entries, editable: true }
}

function writeRaw(path: string, raw: unknown[]): void {
  mkdirSync(dirname(path), { recursive: true })
  atomicWriteFileSync(path, serializeKeybindings(raw))
}

/**
 * Changes one command's binding, keeping every other entry (and unknown fields) as written.
 * Refuses when the file isn't valid, so a typo the user is fixing by hand never gets overwritten.
 */
export function updateKeybinding(command: string, change: KeybindingChange, path: string = getKeybindingsPath()): KeybindingsState {
  const { raw } = readKeybindingsText(readText(path))
  if (raw === null) {
    throw new Error('keybindings.json has errors. Fix or delete the file, then try again.')
  }
  writeRaw(path, applyKeybindingChange(raw, command, change))
  return loadKeybindingsState(path)
}

/** Removes every override (an empty list, so the file and its header stay for hand editing). */
export function resetAllKeybindings(path: string = getKeybindingsPath()): KeybindingsState {
  writeRaw(path, [])
  return loadKeybindingsState(path)
}

/** Creates an empty keybindings.json (header + []) when there is none, e.g. before opening it in an editor. */
export function ensureKeybindingsFile(path: string = getKeybindingsPath()): string {
  if (!existsSync(path)) writeRaw(path, [])
  return path
}

/**
 * Writes imported bindings (#26): app action shortcuts replace the action's current binding, code
 * editor entries are added (replacing identical ones, so a second import doesn't duplicate them).
 * Refuses when the file isn't valid, like updateKeybinding.
 */
export function importKeybindings(
  actions: Array<{ command: string; key: string }>,
  editorEntries: KeybindingEntry[],
  path: string = getKeybindingsPath(),
  /** Actions that lose their key, because one of `actions` gets it */
  freed: Array<{ command: string; key: string }> = [],
): KeybindingsState {
  const { raw } = readKeybindingsText(readText(path))
  if (raw === null) {
    throw new Error('keybindings.json has errors. Fix or delete the file, then try again.')
  }
  let next = raw
  for (const { command, key } of freed) next = applyKeybindingChange(next, command, { kind: 'unbind', defaultKey: key })
  for (const { command, key } of actions) next = applyKeybindingChange(next, command, { kind: 'set', key })
  next = mergeKeybindingEntries(next, editorEntries)
  writeRaw(path, next)
  return loadKeybindingsState(path)
}
