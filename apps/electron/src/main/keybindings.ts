/**
 * User keybindings (KR-17): the main process owns <config dir>/keybindings.json.
 *
 * It caches the parsed state, watches the file so hand edits apply live, and tells listeners
 * (the RPC push to every window, the macOS menu) whenever the effective state changes.
 * The format itself lives in @nexgile/shared/keybindings.
 */

import { mkdirSync, watch, type FSWatcher } from 'fs'
import { basename, dirname } from 'path'
import type { KeybindingsState } from '@nexgile/shared/keybindings'
import { getKeybindingsPath, loadKeybindingsState } from '@nexgile/shared/keybindings/storage'
import { mainLog } from './logger'

type Listener = (state: KeybindingsState) => void

let current: KeybindingsState | null = null
const listeners = new Set<Listener>()
let watcher: FSWatcher | null = null
let reloadTimer: ReturnType<typeof setTimeout> | null = null

/** Effective keybindings, read from disk on first use. */
export function getKeybindingsState(): KeybindingsState {
  if (!current) current = loadKeybindingsState()
  return current
}

export function onKeybindingsChanged(listener: Listener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Adopts a new state (re-read from disk by default) and notifies listeners if it differs. */
export function refreshKeybindings(next: KeybindingsState = loadKeybindingsState()): KeybindingsState {
  const changed = JSON.stringify(next) !== JSON.stringify(current)
  current = next
  if (changed) {
    for (const listener of listeners) {
      try {
        listener(next)
      } catch (error) {
        mainLog.warn('[keybindings] listener failed:', error)
      }
    }
  }
  return next
}

/**
 * Watches the config dir for keybindings.json changes. The directory (not the file) is watched
 * because editors often save by replacing the file, and the file may not exist yet.
 */
export function startKeybindingsWatcher(): void {
  if (watcher) return
  const path = getKeybindingsPath()
  const fileName = basename(path)
  try {
    mkdirSync(dirname(path), { recursive: true })
    watcher = watch(dirname(path), (_event, changed) => {
      if (changed && changed.toString() !== fileName) return
      // Editors write in several steps (truncate, write, rename): read once they settle
      if (reloadTimer) clearTimeout(reloadTimer)
      reloadTimer = setTimeout(() => {
        reloadTimer = null
        refreshKeybindings()
      }, 100)
    })
    watcher.on('error', (error) => {
      mainLog.warn('[keybindings] watcher error:', error)
      stopKeybindingsWatcher()
    })
  } catch (error) {
    mainLog.warn('[keybindings] could not watch keybindings.json:', error)
    watcher = null
  }
}

export function stopKeybindingsWatcher(): void {
  if (reloadTimer) clearTimeout(reloadTimer)
  reloadTimer = null
  watcher?.close()
  watcher = null
}
