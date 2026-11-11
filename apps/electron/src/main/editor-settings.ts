/**
 * Code editor and terminal settings (#26): the main process owns <config dir>/editor-settings.json.
 *
 * Like keybindings.ts, it caches the parsed state, watches the file so hand edits apply live, and
 * tells listeners (the RPC push to every window) whenever the state changes. The format lives in
 * @nexgile/shared/editor-settings.
 */

import { mkdirSync, watch, type FSWatcher } from 'fs'
import { basename, dirname } from 'path'
import type { EditorSettingsState } from '@nexgile/shared/editor-settings'
import { getEditorSettingsPath, loadEditorSettingsState } from '@nexgile/shared/editor-settings/storage'
import { mainLog } from './logger'

type Listener = (state: EditorSettingsState) => void

let current: EditorSettingsState | null = null
const listeners = new Set<Listener>()
let watcher: FSWatcher | null = null
let reloadTimer: ReturnType<typeof setTimeout> | null = null

export function getEditorSettingsState(): EditorSettingsState {
  if (!current) current = loadEditorSettingsState()
  return current
}

export function onEditorSettingsChanged(listener: Listener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Adopts a new state (re-read from disk by default) and notifies listeners if it differs. */
export function refreshEditorSettings(next: EditorSettingsState = loadEditorSettingsState()): EditorSettingsState {
  const changed = JSON.stringify(next) !== JSON.stringify(current)
  current = next
  if (changed) {
    for (const listener of listeners) {
      try {
        listener(next)
      } catch (error) {
        mainLog.warn('[editor-settings] listener failed:', error)
      }
    }
  }
  return next
}

/** Watches the config dir (not the file: editors save by replacing it, and it may not exist yet). */
export function startEditorSettingsWatcher(): void {
  if (watcher) return
  const path = getEditorSettingsPath()
  const fileName = basename(path)
  try {
    mkdirSync(dirname(path), { recursive: true })
    watcher = watch(dirname(path), (_event, changed) => {
      if (changed && changed.toString() !== fileName) return
      if (reloadTimer) clearTimeout(reloadTimer)
      reloadTimer = setTimeout(() => {
        reloadTimer = null
        refreshEditorSettings()
      }, 100)
    })
    watcher.on('error', (error) => {
      mainLog.warn('[editor-settings] watcher error:', error)
      stopEditorSettingsWatcher()
    })
  } catch (error) {
    mainLog.warn('[editor-settings] could not watch editor-settings.json:', error)
    watcher = null
  }
}

export function stopEditorSettingsWatcher(): void {
  if (reloadTimer) clearTimeout(reloadTimer)
  reloadTimer = null
  watcher?.close()
  watcher = null
}
