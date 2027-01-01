/**
 * editor-settings.json: settings for the code editor (Monaco, #18) and the integrated terminal (#29),
 * written with VS Code's own setting names so settings imported from VS Code (#26) keep their meaning
 * and a VS Code user can edit the file by hand:
 *
 *   {
 *     "editor.fontSize": 14,
 *     "editor.tabSize": 2,
 *     "files.autoSave": "afterDelay",
 *     "terminal.integrated.fontSize": 13,
 *     // Per-language overrides, as in VS Code
 *     "[python]": { "editor.tabSize": 4 }
 *   }
 *
 * Only the settings in EDITOR_SETTING_SPECS are read; anything else is reported as a problem and
 * left alone. This module is pure (no fs) so the renderer, the main process and the importer can
 * all use it; `storage.ts` reads and writes the file.
 */

import { stripJsonComments } from '../keybindings/format.ts'

export const EDITOR_SETTINGS_FILE_NAME = 'editor-settings.json'

export type EditorSettingValue = string | number | boolean | null | EditorSettingValue[] | { [key: string]: EditorSettingValue }

/** Setting name -> value. Per-language overrides are under "[languageId]" keys. */
export type EditorSettingsValues = Record<string, unknown>

/** Where a setting takes effect. */
export type EditorSettingArea = 'editor' | 'files' | 'terminal' | 'languageServers'

/**
 * A language server from "languageServers.servers" (#28): the program to run over stdio and the
 * files it serves, e.g. { "command": "rust-analyzer", "languages": ["rust"], "extensions": [".rs"] }.
 * An entry whose id is a built-in server's ("typescript", "python") replaces it.
 */
export interface CustomLanguageServerSetting {
  /** Defaults to the command's name */
  id?: string
  /** Shown in the Problems view */
  name?: string
  /** Program on PATH, or a full path */
  command: string
  args?: string[]
  /** Editor language ids, e.g. "rust" */
  languages?: string[]
  /** File extensions, e.g. ".rs" */
  extensions?: string[]
  env?: Record<string, string>
  initializationOptions?: unknown
  /** Answers to the server's workspace/configuration requests, by section */
  settings?: Record<string, unknown>
}

const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string')

function validateLanguageServers(value: unknown): string | null {
  if (!Array.isArray(value)) return 'must be a list of servers'
  for (const [index, server] of value.entries()) {
    const where = `entry ${index + 1}`
    if (!server || typeof server !== 'object' || Array.isArray(server)) return `${where} must be an object`
    const entry = server as Record<string, unknown>
    if (typeof entry.command !== 'string' || !entry.command.trim()) return `${where} needs a "command"`
    for (const key of ['id', 'name'] as const) {
      if (entry[key] !== undefined && typeof entry[key] !== 'string') return `${where}: "${key}" must be a string`
    }
    for (const key of ['args', 'languages', 'extensions'] as const) {
      if (entry[key] !== undefined && !isStringList(entry[key])) return `${where}: "${key}" must be a list of strings`
    }
    if (!(entry.languages as string[] | undefined)?.length && !(entry.extensions as string[] | undefined)?.length) {
      return `${where} needs "languages" or "extensions"`
    }
    if (entry.env !== undefined && (!entry.env || typeof entry.env !== 'object' || Array.isArray(entry.env)
      || !Object.values(entry.env).every(v => typeof v === 'string'))) return `${where}: "env" must be an object of strings`
    if (entry.settings !== undefined && (!entry.settings || typeof entry.settings !== 'object' || Array.isArray(entry.settings))) {
      return `${where}: "settings" must be an object`
    }
  }
  return null
}

type SpecType =
  | { type: 'boolean' }
  | { type: 'number'; min?: number; max?: number; integer?: boolean }
  | { type: 'string'; maxLength?: number }
  | { type: 'enum'; values: readonly string[] }
  | { type: 'custom'; validate: (value: unknown) => string | null; description: string }

export type EditorSettingSpec = SpecType & {
  area: EditorSettingArea
  /** Can be set per language with "[languageId]": { ... } */
  languageOverridable?: boolean
}

const bool = (area: EditorSettingArea, languageOverridable = area !== 'terminal'): EditorSettingSpec => ({ type: 'boolean', area, languageOverridable })
const num = (area: EditorSettingArea, min?: number, max?: number, integer = false): EditorSettingSpec => ({ type: 'number', area, min, max, integer, languageOverridable: area !== 'terminal' })
const str = (area: EditorSettingArea): EditorSettingSpec => ({ type: 'string', area, maxLength: 500, languageOverridable: area !== 'terminal' })
const oneOf = (area: EditorSettingArea, values: readonly string[]): EditorSettingSpec => ({ type: 'enum', area, values, languageOverridable: area !== 'terminal' })

function validateRulers(value: unknown): string | null {
  if (!Array.isArray(value)) return 'must be a list of columns'
  for (const item of value) {
    if (typeof item === 'number' && Number.isFinite(item) && item >= 0) continue
    if (item && typeof item === 'object' && typeof (item as { column?: unknown }).column === 'number') continue
    return 'must be a list of columns (numbers, or { "column": n, "color": "#rrggbb" })'
  }
  return null
}

function validateQuickSuggestions(value: unknown): string | null {
  if (typeof value === 'boolean') return null
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'must be true, false or { "other", "comments", "strings" }'
  for (const [key, setting] of Object.entries(value)) {
    if (!['other', 'comments', 'strings'].includes(key)) return `has an unknown field "${key}"`
    if (typeof setting !== 'boolean' && !['on', 'off', 'inline'].includes(String(setting))) return `"${key}" must be "on", "off" or "inline"`
  }
  return null
}

function validateBoolOrString(values: readonly string[]) {
  return (value: unknown): string | null =>
    typeof value === 'boolean' || (typeof value === 'string' && values.includes(value)) ? null : `must be true, false or one of ${values.map(v => `"${v}"`).join(', ')}`
}

/**
 * Every setting the app understands, by its VS Code name. Values follow VS Code's documentation;
 * the code editor maps them onto Monaco options (see monaco-options in the renderer).
 */
export const EDITOR_SETTING_SPECS: Record<string, EditorSettingSpec> = {
  // ── Text and fonts
  'editor.fontSize': num('editor', 6, 100),
  'editor.fontFamily': str('editor'),
  'editor.fontWeight': str('editor'),
  'editor.fontLigatures': { type: 'custom', area: 'editor', languageOverridable: true, description: 'true, false or a font-feature-settings string', validate: (v) => typeof v === 'boolean' || typeof v === 'string' ? null : 'must be true, false or a font-feature-settings string' },
  'editor.lineHeight': num('editor', 0, 150),
  'editor.letterSpacing': num('editor', -5, 20),
  // ── Indentation
  'editor.tabSize': num('editor', 1, 100, true),
  'editor.insertSpaces': bool('editor'),
  'editor.detectIndentation': bool('editor'),
  'editor.trimAutoWhitespace': bool('editor'),
  'editor.autoIndent': oneOf('editor', ['none', 'keep', 'brackets', 'advanced', 'full']),
  // ── Layout
  'editor.wordWrap': oneOf('editor', ['off', 'on', 'wordWrapColumn', 'bounded']),
  'editor.wordWrapColumn': num('editor', 1, 1000, true),
  'editor.lineNumbers': oneOf('editor', ['on', 'off', 'relative', 'interval']),
  'editor.rulers': { type: 'custom', area: 'editor', languageOverridable: true, description: 'list of columns', validate: validateRulers },
  'editor.minimap.enabled': bool('editor'),
  'editor.minimap.renderCharacters': bool('editor'),
  'editor.minimap.side': oneOf('editor', ['left', 'right']),
  'editor.glyphMargin': bool('editor'),
  'editor.folding': bool('editor'),
  'editor.foldingStrategy': oneOf('editor', ['auto', 'indentation']),
  'editor.showFoldingControls': oneOf('editor', ['always', 'never', 'mouseover']),
  'editor.scrollBeyondLastLine': bool('editor'),
  'editor.stickyScroll.enabled': bool('editor'),
  'editor.padding.top': num('editor', 0, 1000, true),
  'editor.padding.bottom': num('editor', 0, 1000, true),
  // ── Rendering
  'editor.renderWhitespace': oneOf('editor', ['none', 'boundary', 'selection', 'trailing', 'all']),
  'editor.renderLineHighlight': oneOf('editor', ['none', 'gutter', 'line', 'all']),
  'editor.renderControlCharacters': bool('editor'),
  'editor.bracketPairColorization.enabled': bool('editor'),
  'editor.guides.bracketPairs': { type: 'custom', area: 'editor', languageOverridable: true, description: 'true, false or "active"', validate: validateBoolOrString(['active']) },
  'editor.guides.indentation': bool('editor'),
  'editor.matchBrackets': oneOf('editor', ['always', 'near', 'never']),
  'editor.occurrencesHighlight': { type: 'custom', area: 'editor', languageOverridable: true, description: '"off", "singleFile" or "multiFile"', validate: validateBoolOrString(['off', 'singleFile', 'multiFile']) },
  'editor.selectionHighlight': bool('editor'),
  'editor.unicodeHighlight.ambiguousCharacters': bool('editor'),
  'editor.inlayHints.enabled': oneOf('editor', ['on', 'off', 'onUnlessPressed', 'offUnlessPressed']),
  'editor.inlineSuggest.enabled': bool('editor'),
  // ── Cursor and scrolling
  'editor.cursorStyle': oneOf('editor', ['line', 'block', 'underline', 'line-thin', 'block-outline', 'underline-thin']),
  'editor.cursorBlinking': oneOf('editor', ['blink', 'smooth', 'phase', 'expand', 'solid']),
  'editor.cursorSmoothCaretAnimation': oneOf('editor', ['off', 'explicit', 'on']),
  'editor.cursorWidth': num('editor', 0, 20, true),
  'editor.smoothScrolling': bool('editor'),
  'editor.mouseWheelZoom': bool('editor'),
  'editor.multiCursorModifier': oneOf('editor', ['ctrlCmd', 'alt']),
  // ── Editing
  'editor.autoClosingBrackets': oneOf('editor', ['always', 'languageDefined', 'beforeWhitespace', 'never']),
  'editor.autoClosingQuotes': oneOf('editor', ['always', 'languageDefined', 'beforeWhitespace', 'never']),
  'editor.autoSurround': oneOf('editor', ['languageDefined', 'quotes', 'brackets', 'never']),
  'editor.formatOnPaste': bool('editor'),
  'editor.formatOnType': bool('editor'),
  'editor.formatOnSave': bool('editor'),
  'editor.linkedEditing': bool('editor'),
  'editor.dragAndDrop': bool('editor'),
  'editor.emptySelectionClipboard': bool('editor'),
  'editor.copyWithSyntaxHighlighting': bool('editor'),
  'editor.wordSeparators': str('editor'),
  'editor.links': bool('editor'),
  // ── Suggestions and hovers
  'editor.quickSuggestions': { type: 'custom', area: 'editor', languageOverridable: true, description: 'true, false or { "other", "comments", "strings" }', validate: validateQuickSuggestions },
  'editor.quickSuggestionsDelay': num('editor', 0, 10000, true),
  'editor.suggestOnTriggerCharacters': bool('editor'),
  'editor.acceptSuggestionOnEnter': oneOf('editor', ['on', 'smart', 'off']),
  'editor.tabCompletion': oneOf('editor', ['on', 'off', 'onlySnippets']),
  'editor.snippetSuggestions': oneOf('editor', ['top', 'bottom', 'inline', 'none']),
  'editor.wordBasedSuggestions': { type: 'custom', area: 'editor', languageOverridable: true, description: '"off", "currentDocument", "matchingDocuments" or "allDocuments"', validate: validateBoolOrString(['off', 'currentDocument', 'matchingDocuments', 'allDocuments']) },
  'editor.parameterHints.enabled': bool('editor'),
  'editor.hover.enabled': bool('editor'),
  'editor.hover.delay': num('editor', 0, 10000, true),
  'editor.accessibilitySupport': oneOf('editor', ['auto', 'on', 'off']),
  // ── Files: saving
  'files.autoSave': oneOf('files', ['off', 'afterDelay', 'onFocusChange', 'onWindowChange']),
  'files.autoSaveDelay': num('files', 0, 600000, true),
  'files.trimTrailingWhitespace': bool('files'),
  'files.insertFinalNewline': bool('files'),
  'files.trimFinalNewlines': bool('files'),
  // ── Integrated terminal
  'terminal.integrated.fontSize': num('terminal', 6, 100),
  'terminal.integrated.fontFamily': str('terminal'),
  'terminal.integrated.fontWeight': str('terminal'),
  'terminal.integrated.fontWeightBold': str('terminal'),
  'terminal.integrated.lineHeight': num('terminal', 1, 3),
  'terminal.integrated.letterSpacing': num('terminal', 0, 20, true),
  'terminal.integrated.cursorStyle': oneOf('terminal', ['block', 'line', 'underline']),
  'terminal.integrated.cursorBlinking': bool('terminal'),
  'terminal.integrated.scrollback': num('terminal', 0, 1000000, true),
  'terminal.integrated.drawBoldTextInBrightColors': bool('terminal'),
  'terminal.integrated.minimumContrastRatio': num('terminal', 1, 21),
  'terminal.integrated.macOptionIsMeta': bool('terminal'),
  // ── Language servers (#28): diagnostics in the editor and the Problems view
  'languageServers.enabled': { type: 'boolean', area: 'languageServers', languageOverridable: false },
  'languageServers.servers': { type: 'custom', area: 'languageServers', languageOverridable: false, description: 'list of { "command", "args", "languages", "extensions" }', validate: validateLanguageServers },
}

/** The settings the Editor settings page edits directly (the rest are set in the file or imported). */
export const EDITOR_SETTING_DEFAULTS = {
  'editor.fontSize': 13,
  'editor.fontFamily': '',
  'editor.tabSize': 4,
  'editor.insertSpaces': true,
  'editor.detectIndentation': true,
  'editor.wordWrap': 'off',
  'editor.lineNumbers': 'on',
  'editor.minimap.enabled': true,
  'editor.renderWhitespace': 'selection',
  'editor.formatOnSave': false,
  'files.autoSave': 'off',
  'files.autoSaveDelay': 1000,
  'files.trimTrailingWhitespace': false,
  'files.insertFinalNewline': false,
  'files.trimFinalNewlines': false,
  'terminal.integrated.fontSize': 13,
  'terminal.integrated.fontFamily': '',
} as const satisfies Record<string, EditorSettingValue>

export function isKnownEditorSetting(key: string): boolean {
  return Object.prototype.hasOwnProperty.call(EDITOR_SETTING_SPECS, key)
}

/** Why `value` isn't valid for `key`, or null when it is (unknown keys are invalid too). */
export function validateEditorSetting(key: string, value: unknown): string | null {
  const spec = EDITOR_SETTING_SPECS[key]
  if (!spec) return 'is not a setting Nexgile Code supports'
  switch (spec.type) {
    case 'boolean':
      return typeof value === 'boolean' ? null : 'must be true or false'
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return 'must be a number'
      if (spec.integer && !Number.isInteger(value)) return 'must be a whole number'
      if (spec.min !== undefined && value < spec.min) return `must be at least ${spec.min}`
      if (spec.max !== undefined && value > spec.max) return `must be at most ${spec.max}`
      return null
    }
    case 'string':
      if (typeof value !== 'string') return 'must be a string'
      return spec.maxLength !== undefined && value.length > spec.maxLength ? 'is too long' : null
    case 'enum':
      return typeof value === 'string' && spec.values.includes(value) ? null : `must be one of ${spec.values.map(v => `"${v}"`).join(', ')}`
    case 'custom':
      return spec.validate(value)
  }
}

/** "[typescript]" -> ["typescript"]; "[javascript][typescript]" -> both; null for other keys. */
export function parseLanguageOverrideKey(key: string): string[] | null {
  if (!/^(\[[^\[\]]+\])+$/.test(key)) return null
  return [...key.matchAll(/\[([^\[\]]+)\]/g)].map(match => match[1]!.trim()).filter(Boolean)
}

export interface ParsedEditorSettings {
  /** Valid settings (top level and per language), as written. Invalid entries are dropped. */
  values: EditorSettingsValues
  /** Problems found in the file, as plain English sentences. */
  issues: string[]
  /** The file's object as written, or null when it isn't valid JSON / an object. */
  raw: Record<string, unknown> | null
}

/** Keeps the valid settings of one level (top level or a "[language]" block). */
function sanitizeLevel(object: Record<string, unknown>, where: string, perLanguage: boolean, issues: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(object)) {
    const error = validateEditorSetting(key, value)
    if (error) {
      issues.push(`${where}"${key}" ${error}`)
      continue
    }
    if (perLanguage && !EDITOR_SETTING_SPECS[key]!.languageOverridable) {
      issues.push(`${where}"${key}" can't be set per language`)
      continue
    }
    out[key] = value
  }
  return out
}

/** Parses editor-settings.json text (JSON with comments). An empty file means no settings. */
export function parseEditorSettingsJson(text: string): ParsedEditorSettings {
  if (!text.trim()) return { values: {}, issues: [], raw: {} }
  let data: unknown
  try {
    data = JSON.parse(stripJsonComments(text.replace(/^﻿/, '')))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { values: {}, issues: [`${EDITOR_SETTINGS_FILE_NAME} is not valid JSON: ${message}`], raw: null }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { values: {}, issues: [`${EDITOR_SETTINGS_FILE_NAME} must contain an object of settings`], raw: null }
  }
  return { ...sanitizeEditorSettings(data as Record<string, unknown>), raw: data as Record<string, unknown> }
}

/** Splits an object of settings into valid values and problems (unknown keys, wrong types). */
export function sanitizeEditorSettings(object: Record<string, unknown>): { values: EditorSettingsValues; issues: string[] } {
  const issues: string[] = []
  const topLevel: Record<string, unknown> = {}
  const values: EditorSettingsValues = {}
  for (const [key, value] of Object.entries(object)) {
    if (parseLanguageOverrideKey(key)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        issues.push(`"${key}" must be an object of settings`)
        continue
      }
      const block = sanitizeLevel(value as Record<string, unknown>, `${key} `, true, issues)
      if (Object.keys(block).length > 0) values[key] = block
      continue
    }
    topLevel[key] = value
  }
  Object.assign(values, sanitizeLevel(topLevel, '', false, issues))
  return { values, issues }
}

/**
 * The settings in effect for one language: top-level values, then every "[...]" block that names
 * the language (in file order, later ones winning), as VS Code resolves them.
 */
export function settingsForLanguage(values: EditorSettingsValues, languageId?: string | null): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(values)) {
    if (!parseLanguageOverrideKey(key)) out[key] = value
  }
  if (languageId) {
    for (const [key, value] of Object.entries(values)) {
      const languages = parseLanguageOverrideKey(key)
      if (languages?.includes(languageId) && value && typeof value === 'object') Object.assign(out, value)
    }
  }
  return out
}

/** A setting's value (for a language, if given), falling back to `fallback`. */
export function getEditorSetting<T>(values: EditorSettingsValues, key: string, fallback: T, languageId?: string | null): T {
  const resolved = settingsForLanguage(values, languageId)
  return (key in resolved ? resolved[key] : fallback) as T
}

/**
 * The file's object with one setting changed (`undefined` removes it), other keys kept as written.
 * `languageId` targets a "[languageId]" block.
 */
export function applyEditorSettingChange(raw: Record<string, unknown>, key: string, value: unknown, languageId?: string): Record<string, unknown> {
  const next = { ...raw }
  if (languageId) {
    const blockKey = `[${languageId}]`
    const block = { ...((next[blockKey] && typeof next[blockKey] === 'object' ? next[blockKey] : {}) as Record<string, unknown>) }
    if (value === undefined) delete block[key]
    else block[key] = value
    if (Object.keys(block).length === 0) delete next[blockKey]
    else next[blockKey] = block
    return next
  }
  if (value === undefined) delete next[key]
  else next[key] = value
  return next
}

/** Merges imported settings into the file's object: imported values win, "[language]" blocks merge per key. */
export function mergeEditorSettings(raw: Record<string, unknown>, imported: EditorSettingsValues): Record<string, unknown> {
  const next = { ...raw }
  for (const [key, value] of Object.entries(imported)) {
    if (parseLanguageOverrideKey(key) && value && typeof value === 'object' && next[key] && typeof next[key] === 'object') {
      next[key] = { ...(next[key] as Record<string, unknown>), ...(value as Record<string, unknown>) }
    } else {
      next[key] = value
    }
  }
  return next
}

/** One more language server in editor-settings.json, as the file's head and Settings > Editor show it */
export const LANGUAGE_SERVERS_EXAMPLE = '"languageServers.servers": [{ "command": "csharp-ls", "args": ["server", "--stdio"], "languages": ["csharp"], "extensions": [".cs"] }]'

const FILE_HEADER = [
  '// Nexgile Code editor and terminal settings, with VS Code\'s setting names:',
  '//   "editor.fontSize": 14, "editor.tabSize": 2, "files.autoSave": "afterDelay",',
  '//   "terminal.integrated.fontSize": 13, "[python]": { "editor.tabSize": 4 }',
  '// A language server for a language that the app has none for (the program must be installed):',
  `//   ${LANGUAGE_SERVERS_EXAMPLE}`,
  '// Settings > Editor changes the common ones and imports your VS Code settings.',
].join('\n')

export function serializeEditorSettings(raw: Record<string, unknown>): string {
  return `${FILE_HEADER}\n${JSON.stringify(raw, null, 2)}\n`
}

/** What the app reads from editor-settings.json, as sent to the renderer. */
export interface EditorSettingsState {
  /** Absolute path of editor-settings.json (it may not exist yet). */
  path: string
  values: EditorSettingsValues
  issues: string[]
  /** False where the file can't be written (web UI). */
  editable: boolean
}

// ─────────────────────────────────────────────────────────────────────────────
// On-save text transforms (files.trimTrailingWhitespace, insertFinalNewline, trimFinalNewlines)
// ─────────────────────────────────────────────────────────────────────────────

export interface SaveTransforms {
  trimTrailingWhitespace: boolean
  insertFinalNewline: boolean
  trimFinalNewlines: boolean
}

export function saveTransformsFor(values: EditorSettingsValues, languageId?: string | null): SaveTransforms {
  return {
    trimTrailingWhitespace: getEditorSetting(values, 'files.trimTrailingWhitespace', false, languageId),
    insertFinalNewline: getEditorSetting(values, 'files.insertFinalNewline', false, languageId),
    trimFinalNewlines: getEditorSetting(values, 'files.trimFinalNewlines', false, languageId),
  }
}

/** Applies the on-save transforms to LF text, as VS Code does. Returns the text unchanged when none apply. */
export function applySaveTransforms(text: string, transforms: SaveTransforms): string {
  let out = text
  if (transforms.trimTrailingWhitespace) out = out.replace(/[ \t]+$/gm, '')
  if (transforms.trimFinalNewlines) out = out.replace(/\n+$/, '\n')
  if (transforms.trimFinalNewlines && /^\n+$/.test(out)) out = ''
  if (transforms.insertFinalNewline && out.length > 0 && !out.endsWith('\n')) out += '\n'
  return out
}

// ─────────────────────────────────────────────────────────────────────────────
// Auto save
// ─────────────────────────────────────────────────────────────────────────────

export type AutoSaveMode = 'off' | 'afterDelay' | 'onFocusChange' | 'onWindowChange'

export function autoSaveFor(values: EditorSettingsValues): { mode: AutoSaveMode; delayMs: number } {
  return {
    mode: getEditorSetting<AutoSaveMode>(values, 'files.autoSave', 'off'),
    delayMs: getEditorSetting<number>(values, 'files.autoSaveDelay', 1000),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Integrated terminal (xterm.js options)
// ─────────────────────────────────────────────────────────────────────────────

export interface TerminalSettings {
  fontSize?: number
  fontFamily?: string
  fontWeight?: string
  fontWeightBold?: string
  lineHeight?: number
  letterSpacing?: number
  cursorStyle?: 'block' | 'bar' | 'underline'
  cursorBlink?: boolean
  scrollback?: number
  drawBoldTextInBrightColors?: boolean
  minimumContrastRatio?: number
  macOptionIsMeta?: boolean
}

/** xterm.js options for the terminal.integrated.* settings that are set (others keep the app's defaults). */
export function terminalSettingsFor(values: EditorSettingsValues): TerminalSettings {
  const get = <T>(key: string): T | undefined => (key in values ? values[key] as T : undefined)
  const out: TerminalSettings = {}
  const fontSize = get<number>('terminal.integrated.fontSize')
  if (fontSize !== undefined) out.fontSize = fontSize
  const fontFamily = get<string>('terminal.integrated.fontFamily')
  if (fontFamily) out.fontFamily = fontFamily
  const fontWeight = get<string>('terminal.integrated.fontWeight')
  if (fontWeight) out.fontWeight = fontWeight
  const fontWeightBold = get<string>('terminal.integrated.fontWeightBold')
  if (fontWeightBold) out.fontWeightBold = fontWeightBold
  const lineHeight = get<number>('terminal.integrated.lineHeight')
  if (lineHeight !== undefined) out.lineHeight = lineHeight
  const letterSpacing = get<number>('terminal.integrated.letterSpacing')
  if (letterSpacing !== undefined) out.letterSpacing = letterSpacing
  const cursorStyle = get<string>('terminal.integrated.cursorStyle')
  if (cursorStyle) out.cursorStyle = cursorStyle === 'line' ? 'bar' : cursorStyle as 'block' | 'underline'
  const cursorBlink = get<boolean>('terminal.integrated.cursorBlinking')
  if (cursorBlink !== undefined) out.cursorBlink = cursorBlink
  const scrollback = get<number>('terminal.integrated.scrollback')
  if (scrollback !== undefined) out.scrollback = scrollback
  const bright = get<boolean>('terminal.integrated.drawBoldTextInBrightColors')
  if (bright !== undefined) out.drawBoldTextInBrightColors = bright
  const contrast = get<number>('terminal.integrated.minimumContrastRatio')
  if (contrast !== undefined) out.minimumContrastRatio = contrast
  const optionIsMeta = get<boolean>('terminal.integrated.macOptionIsMeta')
  if (optionIsMeta !== undefined) out.macOptionIsMeta = optionIsMeta
  return out
}
