/**
 * Turns a VS Code settings.json into Nexgile Code settings (#26):
 *
 * - editor.*, files.* (saving) and terminal.integrated.* settings the app supports go to
 *   editor-settings.json with their VS Code names, per-language "[lang]" blocks included.
 * - workbench.colorTheme / window.autoDetectColorScheme set the app's light / dark / system mode,
 *   and window.zoomLevel the app's default zoom.
 * - Everything else is reported as skipped.
 */

import {
  EDITOR_SETTING_SPECS,
  parseLanguageOverrideKey,
  validateEditorSetting,
  type EditorSettingsValues,
} from '../editor-settings/format.ts'

export interface SkippedSetting {
  key: string
  reason: string
}

export interface SettingsImportPlan {
  /** Settings for editor-settings.json (valid values only). */
  values: EditorSettingsValues
  /** How many settings (including those in "[language]" blocks) `values` holds. */
  count: number
  /** App theme mode from workbench.colorTheme / window.autoDetectColorScheme. */
  themeMode?: 'light' | 'dark' | 'system'
  /** VS Code's color theme name, as written. */
  colorTheme?: string
  /** App zoom in percent from window.zoomLevel (VS Code zooms 20% per level). */
  zoomPercent?: number
  skipped: SkippedSetting[]
}

/** VS Code's built-in light themes (others are recognised by "light" in their name). */
const LIGHT_THEMES = new Set([
  'default light+', 'default light modern', 'light+', 'light modern', 'light (visual studio)', 'quiet light',
  'solarized light', 'default high contrast light', 'github light default', 'github light',
])

/** Light or dark for a VS Code color theme name. */
export function themeModeForColorTheme(name: string): 'light' | 'dark' {
  const lower = name.trim().toLowerCase()
  if (LIGHT_THEMES.has(lower) || /\blight\b/.test(lower)) return 'light'
  return 'dark'
}

/** VS Code's window.zoomLevel (each step is 20%) as a zoom percentage. */
export function zoomPercentForLevel(level: number): number {
  return Math.round(100 * Math.pow(1.2, level))
}

export function planSettingsImport(settings: Record<string, unknown>): SettingsImportPlan {
  const plan: SettingsImportPlan = { values: {}, count: 0, skipped: [] }

  for (const [key, value] of Object.entries(settings)) {
    const languages = parseLanguageOverrideKey(key)
    if (languages) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        plan.skipped.push({ key, reason: 'is not an object of settings' })
        continue
      }
      const block: Record<string, unknown> = {}
      for (const [innerKey, innerValue] of Object.entries(value as Record<string, unknown>)) {
        const spec = EDITOR_SETTING_SPECS[innerKey]
        const error = !spec ? 'not available in Nexgile Code' : !spec.languageOverridable ? 'can\'t be set per language' : validateEditorSetting(innerKey, innerValue)
        if (error) plan.skipped.push({ key: `${key} ${innerKey}`, reason: error })
        else block[innerKey] = innerValue
      }
      if (Object.keys(block).length > 0) {
        plan.values[key] = block
        plan.count += Object.keys(block).length
      }
      continue
    }

    switch (key) {
      case 'workbench.colorTheme':
        if (typeof value === 'string' && value.trim()) {
          plan.colorTheme = value
          if (plan.themeMode !== 'system') plan.themeMode = themeModeForColorTheme(value)
        } else {
          plan.skipped.push({ key, reason: 'is not a theme name' })
        }
        continue
      case 'window.autoDetectColorScheme':
        if (value === true) plan.themeMode = 'system'
        continue
      case 'window.zoomLevel':
        if (typeof value === 'number' && Number.isFinite(value)) plan.zoomPercent = zoomPercentForLevel(value)
        else plan.skipped.push({ key, reason: 'must be a number' })
        continue
    }

    if (!EDITOR_SETTING_SPECS[key]) {
      plan.skipped.push({ key, reason: 'not available in Nexgile Code' })
      continue
    }
    const error = validateEditorSetting(key, value)
    if (error) {
      plan.skipped.push({ key, reason: error })
      continue
    }
    plan.values[key] = value
    plan.count += 1
  }
  return plan
}
