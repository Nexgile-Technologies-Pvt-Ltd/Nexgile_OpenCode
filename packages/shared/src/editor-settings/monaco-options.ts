/**
 * Maps editor settings (VS Code names, see format.ts) onto Monaco editor and text-model options.
 * Pure and typed loosely (plain objects), so it can be tested without loading Monaco; the code
 * editor passes the result to `editor.updateOptions()` and `model.updateOptions()`.
 */

import { settingsForLanguage, type EditorSettingsValues } from './format.ts'

/**
 * The punctuation of Chinese and Japanese texts that Monaco takes for a disguised ASCII sign: without this, each comma in
 * a Chinese string has a yellow box. Look-alike letters (a Cyrillic "а" in a name) are still marked.
 */
const FULL_WIDTH_PUNCTUATION = '，：；！？（）～＃'

/** The app's own editor defaults (#18), used where a setting isn't set. */
export const APP_EDITOR_DEFAULTS = {
  fontSize: 13,
  lineNumbers: 'on',
  // Breakpoints and the debugger's stopped-line marker (Run and Debug)
  glyphMargin: true,
  folding: true,
  showFoldingControls: 'mouseover',
  minimap: { enabled: true, renderCharacters: false },
  scrollBeyondLastLine: false,
  renderWhitespace: 'selection',
  smoothScrolling: true,
  // Said here, so that a language where somebody turned it off does not turn it off for the next file of the same editor
  inlineSuggest: { enabled: true },
  unicodeHighlight: { allowedCharacters: Object.fromEntries([...FULL_WIDTH_PUNCTUATION].map(sign => [sign, true])) },
} as const

export interface MonacoModelOptions {
  tabSize: number
  insertSpaces: boolean
  trimAutoWhitespace: boolean
  /** Guess tabSize/insertSpaces from the file's content (editor.detectIndentation). */
  detectIndentation: boolean
}

export interface MonacoOptions {
  /** IEditorOptions */
  editor: Record<string, unknown>
  model: MonacoModelOptions
  formatOnSave: boolean
}

/** Settings whose VS Code name is a dotted path into a Monaco option object ("editor.minimap.enabled" -> minimap.enabled). */
const NESTED: Record<string, [string, string]> = {
  'editor.minimap.enabled': ['minimap', 'enabled'],
  'editor.minimap.renderCharacters': ['minimap', 'renderCharacters'],
  'editor.minimap.side': ['minimap', 'side'],
  'editor.stickyScroll.enabled': ['stickyScroll', 'enabled'],
  'editor.padding.top': ['padding', 'top'],
  'editor.padding.bottom': ['padding', 'bottom'],
  'editor.bracketPairColorization.enabled': ['bracketPairColorization', 'enabled'],
  'editor.guides.bracketPairs': ['guides', 'bracketPairs'],
  'editor.guides.indentation': ['guides', 'indentation'],
  'editor.unicodeHighlight.ambiguousCharacters': ['unicodeHighlight', 'ambiguousCharacters'],
  'editor.inlayHints.enabled': ['inlayHints', 'enabled'],
  'editor.inlineSuggest.enabled': ['inlineSuggest', 'enabled'],
  'editor.parameterHints.enabled': ['parameterHints', 'enabled'],
  'editor.hover.enabled': ['hover', 'enabled'],
  'editor.hover.delay': ['hover', 'delay'],
}

/** Settings that aren't Monaco editor options (model options, save behaviour, files.*, terminal.*). */
const NOT_EDITOR_OPTIONS = new Set([
  'editor.tabSize', 'editor.insertSpaces', 'editor.detectIndentation', 'editor.trimAutoWhitespace', 'editor.formatOnSave',
])

function rulersOption(value: unknown): unknown {
  if (!Array.isArray(value)) return undefined
  return value.map(item => (typeof item === 'number' ? item : { column: (item as { column: number }).column, color: (item as { color?: string }).color ?? null }))
}

function quickSuggestionsOption(value: unknown): unknown {
  if (typeof value === 'boolean') return value
  const out: Record<string, string> = {}
  for (const [key, setting] of Object.entries(value as Record<string, unknown>)) {
    out[key] = setting === true ? 'on' : setting === false ? 'off' : String(setting)
  }
  return out
}

/** Monaco editor and model options for one language's effective settings. */
export function monacoOptionsFor(values: EditorSettingsValues, languageId?: string | null): MonacoOptions {
  const settings = settingsForLanguage(values, languageId)
  const editor: Record<string, unknown> = {
    ...APP_EDITOR_DEFAULTS,
    minimap: { ...APP_EDITOR_DEFAULTS.minimap },
    inlineSuggest: { ...APP_EDITOR_DEFAULTS.inlineSuggest },
    unicodeHighlight: { allowedCharacters: { ...APP_EDITOR_DEFAULTS.unicodeHighlight.allowedCharacters } },
  }

  for (const [key, value] of Object.entries(settings)) {
    if (!key.startsWith('editor.') || NOT_EDITOR_OPTIONS.has(key)) continue
    const nested = NESTED[key]
    if (nested) {
      const [group, field] = nested
      editor[group] = { ...((editor[group] as Record<string, unknown> | undefined) ?? {}), [field]: value }
      continue
    }
    const option = key.slice('editor.'.length)
    switch (key) {
      case 'editor.rulers':
        editor.rulers = rulersOption(value)
        break
      case 'editor.quickSuggestions':
        editor.quickSuggestions = quickSuggestionsOption(value)
        break
      case 'editor.wordBasedSuggestions':
        // Older VS Code versions used a boolean
        editor.wordBasedSuggestions = value === true ? 'matchingDocuments' : value === false ? 'off' : value
        break
      case 'editor.occurrencesHighlight':
        editor.occurrencesHighlight = value === true ? 'singleFile' : value === false ? 'off' : value
        break
      case 'editor.fontFamily':
        // An empty font family means "the default", as in VS Code
        if (typeof value === 'string' && value.trim()) editor.fontFamily = value
        break
      default:
        editor[option] = value
    }
  }

  return {
    editor,
    model: {
      tabSize: typeof settings['editor.tabSize'] === 'number' ? settings['editor.tabSize'] as number : 4,
      insertSpaces: typeof settings['editor.insertSpaces'] === 'boolean' ? settings['editor.insertSpaces'] as boolean : true,
      trimAutoWhitespace: typeof settings['editor.trimAutoWhitespace'] === 'boolean' ? settings['editor.trimAutoWhitespace'] as boolean : true,
      detectIndentation: typeof settings['editor.detectIndentation'] === 'boolean' ? settings['editor.detectIndentation'] as boolean : true,
    },
    formatOnSave: settings['editor.formatOnSave'] === true,
  }
}
