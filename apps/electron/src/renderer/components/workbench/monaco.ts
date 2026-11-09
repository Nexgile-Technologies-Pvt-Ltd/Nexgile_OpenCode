/**
 * Monaco setup for the workbench editor. Imported only from lazy-loaded workbench code,
 * so the ~4 MB editor never weighs on app startup.
 */

import * as monaco from 'monaco-editor'
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker'
import JsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker'
import CssWorker from 'monaco-editor/esm/vs/language/css/css.worker?worker'
import HtmlWorker from 'monaco-editor/esm/vs/language/html/html.worker?worker'
import TsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker'

// Monaco's own typings declare `MonacoEnvironment` on the global scope.
self.MonacoEnvironment = {
  getWorker(_workerId: string, label: string) {
    switch (label) {
      case 'json':
        return new JsonWorker()
      case 'css':
      case 'scss':
      case 'less':
        return new CssWorker()
      case 'html':
      case 'handlebars':
      case 'razor':
        return new HtmlWorker()
      case 'typescript':
      case 'javascript':
        return new TsWorker()
      default:
        return new EditorWorker()
    }
  },
}

/**
 * Monaco cancels a feature's pending request (word highlights, hovers…) when the editor switches
 * to another file, rejecting the promise with a "Canceled" error that nothing awaits any more.
 * That is Monaco's normal flow, not a failure: keep it out of the page's uncaught errors.
 * Exported for tests.
 */
export function isMonacoCancellation(reason: unknown): boolean {
  return reason instanceof Error && reason.name === 'Canceled' && reason.message === 'Canceled'
}

window.addEventListener('unhandledrejection', (event) => {
  if (isMonacoCancellation(event.reason)) event.preventDefault()
})

// Files open one at a time, not as a project, so the TS/JS services must not report
// "cannot find module" for every import of a sibling file.
for (const defaults of [monaco.languages.typescript.typescriptDefaults, monaco.languages.typescript.javascriptDefaults]) {
  defaults.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false })
  defaults.setCompilerOptions({
    ...defaults.getCompilerOptions(),
    jsx: monaco.languages.typescript.JsxEmit.Preserve,
    allowNonTsExtensions: true,
    target: monaco.languages.typescript.ScriptTarget.ESNext,
  })
}

// Transparent editor surfaces: the pane paints the app's own background, so the editor
// follows the app theme (including custom color themes) without converting colors.
const TRANSPARENT = '#00000000'
monaco.editor.defineTheme('nexgile-light', {
  base: 'vs',
  inherit: true,
  rules: [],
  colors: { 'editor.background': TRANSPARENT, 'editorGutter.background': TRANSPARENT, 'minimap.background': '#00000008', focusBorder: TRANSPARENT },
})
monaco.editor.defineTheme('nexgile-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: [],
  colors: { 'editor.background': TRANSPARENT, 'editorGutter.background': TRANSPARENT, 'minimap.background': '#ffffff08', focusBorder: TRANSPARENT },
})

// A color theme from an extension (#67), chosen on Settings > Extensions, replaces the app's own
let extensionTheme: string | null = null
const themeListeners = new Set<() => void>()

export function setExtensionTheme(name: string | null): void {
  extensionTheme = name
  for (const listener of themeListeners) listener()
}

export function subscribeEditorTheme(listener: () => void): () => void {
  themeListeners.add(listener)
  return () => { themeListeners.delete(listener) }
}

export function monacoThemeName(isDark: boolean): string {
  return extensionTheme ?? (isDark ? 'nexgile-dark' : 'nexgile-light')
}

/** Monaco language id for a file path (by file name, then extension); `plaintext` if unknown. */
export function languageForPath(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? path
  const lower = name.toLowerCase()
  const languages = monaco.languages.getLanguages()
  for (const language of languages) {
    if (language.filenames?.some(f => f.toLowerCase() === lower)) return language.id
  }
  let best: { id: string; length: number } | null = null
  for (const language of languages) {
    for (const ext of language.extensions ?? []) {
      if (lower.endsWith(ext.toLowerCase()) && (!best || ext.length > best.length)) best = { id: language.id, length: ext.length }
    }
  }
  return best?.id ?? 'plaintext'
}

export { monaco }
