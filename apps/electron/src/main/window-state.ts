import { existsSync, mkdirSync } from 'fs'
import { atomicWriteFileSync, readJsonFileSync } from '@nexgile/shared/utils/files'
import { mainLog } from './logger'
import { join } from 'path'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'

export interface WindowBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface SavedWindow {
  type: 'main'
  workspaceId: string
  bounds: WindowBounds
  focused?: boolean
  // Full URL captured from webContents.getURL() at quit time.
  // May be localhost (dev) or file:// (prod) — both are safe to store because
  // createWindow() never loads this URL directly. It extracts query params
  // (workspaceId, route, focused, etc.) and rebuilds the URL from __dirname
  // (prod) or the current dev server (dev). See window-manager.ts restoreUrl.
  url?: string
}

export interface WindowState {
  windows: SavedWindow[]
  lastFocusedWorkspaceId?: string
}

const WINDOW_STATE_FILE = join(CONFIG_DIR, 'window-state.json')

/**
 * Save the current window state (windows with bounds and type)
 */
export function saveWindowState(state: WindowState): void {
  try {
    // Ensure config directory exists
    if (!existsSync(CONFIG_DIR)) {
      mkdirSync(CONFIG_DIR, { recursive: true })
    }

    atomicWriteFileSync(WINDOW_STATE_FILE, JSON.stringify(state, null, 2))
  } catch (error) {
    mainLog.error('[WindowState] Failed to save window state:', error)
  }
}

/** How often the open windows are looked at while the app runs. */
const KEEP_EVERY_MS = 10_000

/**
 * Keep the saved windows up to date while the app runs. A crash, a killed process or a power cut never reaches
 * `before-quit`: the next start then opened the windows, and the chat, of the last proper quit. `read` answers null
 * while there is nothing to remember (no window open, or the app is closing). Nothing is written while nothing
 * changed. Answers a function that ends it.
 */
export function keepWindowStateSaved(
  read: () => WindowState | null,
  save: (state: WindowState) => void = saveWindowState,
  everyMs: number = KEEP_EVERY_MS,
): () => void {
  let written = ''
  const timer = setInterval(() => {
    const state = read()
    if (!state || state.windows.length === 0) return
    const text = JSON.stringify(state)
    if (text === written) return
    written = text
    save(state)
  }, everyMs)
  timer.unref()
  return () => clearInterval(timer)
}

/**
 * Load the saved window state
 */
export function loadWindowState(): WindowState | null {
  try {
    if (!existsSync(WINDOW_STATE_FILE)) {
      return null
    }

    const raw = readJsonFileSync(WINDOW_STATE_FILE)

    // Validate format
    const state = raw as WindowState
    if (!Array.isArray(state.windows)) {
      mainLog.warn('[WindowState] Invalid window state file, ignoring')
      return null
    }

    mainLog.info('[WindowState] Loaded window state:', state.windows.length, 'windows')
    return state
  } catch (error) {
    mainLog.error('[WindowState] Failed to load window state:', error)
    return null
  }
}

/**
 * Clear the saved window state
 */
export function clearWindowState(): void {
  try {
    if (existsSync(WINDOW_STATE_FILE)) {
      atomicWriteFileSync(WINDOW_STATE_FILE, JSON.stringify({ windows: [] }, null, 2))
      mainLog.info('[WindowState] Cleared window state')
    }
  } catch (error) {
    mainLog.error('[WindowState] Failed to clear window state:', error)
  }
}
