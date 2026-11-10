/**
 * Bridge between the (lazy-loaded) Monaco editor and the rest of the renderer.
 *
 * The editor publishes what it shows — active file, language, selection — here, so chat
 * context providers (`#code`, `#current`) and "Add selection to chat" work without loading
 * Monaco or reaching into editor internals.
 */

import { getPathBasename } from '@/lib/platform'
import { newContextItemId, registerContextProvider, type ChatContextItem } from '@/lib/chat-context'

export interface EditorSelectionInfo {
  text: string
  /** 1-based, inclusive */
  startLine: number
  endLine: number
}

export interface ActiveEditorInfo {
  path: string
  languageId: string
  /** Current buffer text (including unsaved edits) */
  getContent: () => string
  /** Non-empty selection, or null */
  getSelection: () => EditorSelectionInfo | null
  /** Lines in the buffer */
  getLineCount: () => number
  /** Move keyboard focus into the editor */
  focus: () => void
  /** 1-based line of the cursor (F9 toggles a breakpoint there), or null */
  getCursorLine?: () => number | null
}

let activeEditor: ActiveEditorInfo | null = null

/** A file whose editor should take focus once it is ready (Quick Open), and until when. */
let pendingFocus: { path: string; until: number } | null = null

/** Called by the focused editor; pass null when it unmounts or loses its file. */
export function setActiveEditor(info: ActiveEditorInfo | null): void {
  activeEditor = info
  if (info && pendingFocus?.path === info.path) {
    const { until } = pendingFocus
    pendingFocus = null
    if (Date.now() <= until) info.focus()
  }
}

/**
 * Focus the editor for `path` (just opened with openFileInWorkbench) as soon as it is ready: the
 * editor loads lazily. To also move the cursor, use requestReveal (lib/editor-status.ts).
 */
export function focusEditorWhenReady(path: string): void {
  if (activeEditor?.path === path) {
    pendingFocus = null
    activeEditor.focus()
    return
  }
  pendingFocus = { path, until: Date.now() + 10_000 }
}

/** Unregister only if `info` is still the active one (another editor may have taken over). */
export function clearActiveEditor(info: ActiveEditorInfo): void {
  if (activeEditor === info) activeEditor = null
}

export function getActiveEditor(): ActiveEditorInfo | null {
  return activeEditor
}

/** Context item for the active editor's selection (`#code`, Cmd/Ctrl+L). */
export function selectionContextItem(info: ActiveEditorInfo | null = activeEditor): ChatContextItem | null {
  if (!info) return null
  const selection = info.getSelection()
  if (!selection || !selection.text.trim()) return null
  const name = getPathBasename(info.path)
  const lines = selection.startLine === selection.endLine ? `${selection.startLine}` : `${selection.startLine}-${selection.endLine}`
  return {
    id: newContextItemId(),
    provider: 'code',
    label: `${name}:${lines}`,
    body: selection.text,
    attrs: { file: info.path, lines, language: info.languageId },
  }
}

/** Context item for the whole active file (`#current`). */
export function currentFileContextItem(info: ActiveEditorInfo | null = activeEditor): ChatContextItem | null {
  if (!info) return null
  return {
    id: newContextItemId(),
    provider: 'current',
    label: getPathBasename(info.path),
    body: info.getContent(),
    attrs: { file: info.path, language: info.languageId },
  }
}

// The two editor-backed providers are always available (they resolve to nothing when no
// editor is open), so `#code` / `#current` show in the `#` menu from the start.
registerContextProvider({ id: 'code', descriptionKey: 'workbench.context.code', resolve: () => selectionContextItem() })
registerContextProvider({ id: 'current', descriptionKey: 'workbench.context.current', resolve: () => currentFileContextItem() })

/** The files the editor holds with unsaved changes (absolute paths); set once the editor loads. */
let unsavedPathsProvider: (() => string[]) | null = null

/** Called by the editor's file models: where the unsaved files are read from. */
export function setUnsavedPathsProvider(provider: (() => string[]) | null): void {
  unsavedPathsProvider = provider
}

/**
 * THR-11: the files an editor holds unsaved, for Apply to my folder and Move to a thread, which
 * are refused while one of their files is. Empty while the editor has not loaded.
 */
export function unsavedEditorPaths(): string[] {
  try {
    return unsavedPathsProvider?.() ?? []
  } catch {
    return []
  }
}
