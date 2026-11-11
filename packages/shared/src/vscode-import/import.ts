/**
 * Import from a local VS Code install (#26, KR-07): read its settings.json and keybindings.json,
 * show what would be imported, then write the result into the app's own files.
 *
 * - Settings go to editor-settings.json (see editor-settings/format.ts).
 * - Keybindings go to keybindings.json (see keybindings/format.ts): app action shortcuts replace
 *   the action's binding, editor keybindings are added.
 * - The theme mode and default zoom are returned / applied by the caller, which owns them.
 */

import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { parseKeybindingsJson, stripJsonComments, type KeybindingsState } from '../keybindings/format.ts'
import { importKeybindings } from '../keybindings/storage.ts'
import { importEditorSettings } from '../editor-settings/storage.ts'
import type { EditorSettingsState } from '../editor-settings/format.ts'
import { planKeybindingsImport, type KeybindingsImportPlan } from './keybindings.ts'
import { planSettingsImport, type SettingsImportPlan } from './settings.ts'

export interface VsCodeImportPreview {
  /** The VS Code user folder read. */
  userDir: string
  /** settings.json was found (and is valid JSON). */
  hasSettings: boolean
  hasKeybindings: boolean
  settings: SettingsImportPlan
  keybindings: KeybindingsImportPlan
  /** Problems reading the files. */
  issues: string[]
}

export interface VsCodeImportOptions {
  settings: boolean
  keybindings: boolean
}

export interface VsCodeImportResult {
  settingsImported: number
  actionShortcutsImported: number
  editorKeybindingsImported: number
  /** Theme mode for the renderer to apply (it owns the theme), when settings were imported. */
  themeMode?: 'light' | 'dark' | 'system'
  /** Zoom percentage for the caller to apply, when settings were imported. */
  zoomPercent?: number
  editorSettings?: EditorSettingsState
  keybindings?: KeybindingsState
}

function readJsonc(path: string): { exists: boolean; data: unknown; error?: string } {
  if (!existsSync(path)) return { exists: false, data: null }
  try {
    const text = readFileSync(path, 'utf-8').replace(/^﻿/, '')
    if (!text.trim()) return { exists: true, data: null }
    return { exists: true, data: JSON.parse(stripJsonComments(text)) }
  } catch (error) {
    return { exists: true, data: null, error: error instanceof Error ? error.message : String(error) }
  }
}

/** Reads a VS Code user folder and plans the import without writing anything. */
export function previewVsCodeImport(userDir: string, platform: NodeJS.Platform, appActions: ReadonlySet<string>): VsCodeImportPreview {
  const issues: string[] = []

  const settingsFile = readJsonc(join(userDir, 'settings.json'))
  let settingsObject: Record<string, unknown> = {}
  if (settingsFile.error) issues.push(`settings.json could not be read: ${settingsFile.error}`)
  else if (settingsFile.data && typeof settingsFile.data === 'object' && !Array.isArray(settingsFile.data)) settingsObject = settingsFile.data as Record<string, unknown>
  else if (settingsFile.data !== null) issues.push('settings.json does not contain an object of settings')

  let keybindingEntries: ReturnType<typeof parseKeybindingsJson>['entries'] = []
  const keybindingsPath = join(userDir, 'keybindings.json')
  const hasKeybindings = existsSync(keybindingsPath)
  if (hasKeybindings) {
    let text = ''
    try {
      text = readFileSync(keybindingsPath, 'utf-8')
    } catch (error) {
      issues.push(`keybindings.json could not be read: ${error instanceof Error ? error.message : String(error)}`)
    }
    const parsed = parseKeybindingsJson(text)
    keybindingEntries = parsed.entries
    issues.push(...parsed.issues.map(issue => issue.replace(/^keybindings\.json/, 'VS Code\'s keybindings.json')))
  }

  return {
    userDir,
    hasSettings: settingsFile.exists && !settingsFile.error,
    hasKeybindings,
    settings: planSettingsImport(settingsObject),
    keybindings: planKeybindingsImport(keybindingEntries, platform, appActions),
    issues,
  }
}

export interface ImportTargets {
  editorSettingsPath?: string
  keybindingsPath?: string
}

/** Writes a previewed import into editor-settings.json and keybindings.json. */
export function applyVsCodeImport(preview: VsCodeImportPreview, options: VsCodeImportOptions, targets: ImportTargets = {}): VsCodeImportResult {
  const result: VsCodeImportResult = { settingsImported: 0, actionShortcutsImported: 0, editorKeybindingsImported: 0 }
  if (options.settings) {
    if (preview.settings.count > 0) {
      result.editorSettings = importEditorSettings(preview.settings.values, targets.editorSettingsPath)
      result.settingsImported = preview.settings.count
    }
    result.themeMode = preview.settings.themeMode
    result.zoomPercent = preview.settings.zoomPercent
  }
  if (options.keybindings && (preview.keybindings.actions.length > 0 || preview.keybindings.editor.length > 0)) {
    result.keybindings = importKeybindings(
      preview.keybindings.actions.map(({ command, key }) => ({ command, key })),
      preview.keybindings.editor,
      targets.keybindingsPath,
    )
    result.actionShortcutsImported = preview.keybindings.actions.length
    result.editorKeybindingsImported = preview.keybindings.editor.length
  }
  return result
}
