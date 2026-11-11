/**
 * Reads and writes editor-settings.json in the config dir (see format.ts for the file format).
 * Paths are parameters so tests and other config dirs can use the same code.
 */

import { existsSync, mkdirSync, readFileSync } from 'fs'
import { dirname, join } from 'path'
import { CONFIG_DIR } from '../config/paths.ts'
import { atomicWriteFileSync } from '../utils/files.ts'
import {
  EDITOR_SETTINGS_FILE_NAME,
  applyEditorSettingChange,
  mergeEditorSettings,
  parseEditorSettingsJson,
  serializeEditorSettings,
  validateEditorSetting,
  type EditorSettingsState,
  type EditorSettingsValues,
} from './format.ts'

export function getEditorSettingsPath(configDir: string = CONFIG_DIR): string {
  return join(configDir, EDITOR_SETTINGS_FILE_NAME)
}

function readText(path: string): string {
  try {
    return existsSync(path) ? readFileSync(path, 'utf-8') : ''
  } catch {
    return ''
  }
}

export function loadEditorSettingsState(path: string = getEditorSettingsPath()): EditorSettingsState {
  const { values, issues } = parseEditorSettingsJson(readText(path))
  return { path, values, issues, editable: true }
}

function writeRaw(path: string, raw: Record<string, unknown>): void {
  mkdirSync(dirname(path), { recursive: true })
  atomicWriteFileSync(path, serializeEditorSettings(raw))
}

/** The file's object, refusing to go on when it isn't valid so a hand edit in progress is never overwritten. */
function readRawForWrite(path: string): Record<string, unknown> {
  const { raw } = parseEditorSettingsJson(readText(path))
  if (raw === null) throw new Error(`${EDITOR_SETTINGS_FILE_NAME} has errors. Fix or delete the file, then try again.`)
  return raw
}

/** Sets one setting (`undefined` resets it to the default), optionally for one language only. */
export function updateEditorSetting(key: string, value: unknown, languageId?: string, path: string = getEditorSettingsPath()): EditorSettingsState {
  if (value !== undefined) {
    const error = validateEditorSetting(key, value)
    if (error) throw new Error(`"${key}" ${error}`)
  }
  writeRaw(path, applyEditorSettingChange(readRawForWrite(path), key, value, languageId))
  return loadEditorSettingsState(path)
}

/** Merges already-validated settings (an import) into the file. */
export function importEditorSettings(values: EditorSettingsValues, path: string = getEditorSettingsPath()): EditorSettingsState {
  writeRaw(path, mergeEditorSettings(readRawForWrite(path), values))
  return loadEditorSettingsState(path)
}

/** Creates an empty editor-settings.json (header + {}) when there is none, e.g. before opening it in an editor. */
export function ensureEditorSettingsFile(path: string = getEditorSettingsPath()): string {
  if (!existsSync(path)) writeRaw(path, {})
  return path
}
