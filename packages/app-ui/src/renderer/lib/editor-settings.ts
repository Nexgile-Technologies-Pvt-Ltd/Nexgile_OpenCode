/**
 * The code editor and terminal settings (editor-settings.json, #26) as seen by the renderer.
 *
 * One store for the window: loaded on first use, then kept current by the main process's
 * `editorSettings:changed` push (from Settings > Editor, a VS Code import, another window or a hand
 * edit of the file). Editors and terminals subscribe with `useEditorSettings()` or
 * `subscribeEditorSettings()` and apply changes without a reload.
 */

import { useSyncExternalStore } from 'react'
import type { EditorSettingsState } from '@nexgile/shared/editor-settings'

const EMPTY: EditorSettingsState = { path: '', values: {}, issues: [], editable: false }

let state: EditorSettingsState = EMPTY
let started = false
const listeners = new Set<() => void>()

function emit(next: EditorSettingsState): void {
  state = next
  for (const listener of listeners) listener()
}

function start(): void {
  if (started || typeof window === 'undefined') return
  const api = window.electronAPI
  if (!api?.getEditorSettings) return
  started = true
  api.getEditorSettings()
    .then((loaded) => { if (loaded) emit(loaded) })
    .catch((error) => console.warn('[editor-settings] Could not load editor settings:', error))
  api.onEditorSettingsChanged?.((next) => { if (next) emit(next) })
}

export function subscribeEditorSettings(listener: () => void): () => void {
  start()
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function getEditorSettingsSnapshot(): EditorSettingsState {
  start()
  return state
}

/** Adopts a state returned by an update call, so the caller sees it before the push arrives. */
export function setEditorSettingsSnapshot(next: EditorSettingsState): void {
  emit(next)
}

export function useEditorSettings(): EditorSettingsState {
  return useSyncExternalStore(subscribeEditorSettings, getEditorSettingsSnapshot, getEditorSettingsSnapshot)
}
