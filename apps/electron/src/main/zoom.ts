import { BrowserWindow, ipcMain, type WebContents } from 'electron'
import { getPersistedDefaultZoomLevel, setPersistedDefaultZoomLevel } from '@nexgile/shared/config'
import { normalizeZoomLevel } from '@nexgile/app-ui/shared/zoom'

/**
 * Default zoom for app windows (Settings → Appearance → Default zoom). The main process is the
 * only place that applies it: after every load of an app window (Chromium resets zoom when a
 * load commits), when the setting changes, and on View → Reset Zoom. The value is a per-device
 * preference (preferences.json), read and written over direct IPC, so it works the same in
 * thin-client mode and never reaches a remote server.
 */
export function getDefaultZoomLevel(): number {
  return normalizeZoomLevel(getPersistedDefaultZoomLevel())
}

export function applyDefaultZoom(contents: WebContents): void {
  if (!contents.isDestroyed()) contents.setZoomFactor(getDefaultZoomLevel() / 100)
}

/** Shared by the app menu, keyboard shortcuts and Ctrl+mouse wheel. */
export function changeZoom(contents: WebContents, direction: 'in' | 'out'): void {
  if (contents.isDestroyed()) return
  const percent = Math.round(contents.getZoomFactor() * 100) + (direction === 'in' ? 10 : -10)
  contents.setZoomFactor(Math.min(300, Math.max(50, percent)) / 100)
}

/** Native menus are absent on Windows/Linux, so their role accelerators never run. */
export function registerWindowZoom(contents: WebContents, platform = process.platform): void {
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.alt || input.isComposing) return
    const modifier = platform === 'darwin'
      ? input.meta && !input.control
      : input.control && !input.meta
    if (!modifier) return

    const key = input.key
    const direction = key === '+' || key === '=' || input.code === 'NumpadAdd'
      ? 'in'
      : key === '-' || input.code === 'NumpadSubtract' ? 'out' : null
    const reset = key === '0' && !input.shift
    if (!direction && !reset) return

    // Also suppress native menu accelerators on macOS, avoiding a second zoom step.
    event.preventDefault()
    if (direction) changeZoom(contents, direction)
    else applyDefaultZoom(contents)
  })

  contents.on('zoom-changed', (_event, direction) => changeZoom(contents, direction))
}

/** View → Reset Zoom: back to the default zoom, not 100%. */
export function resetZoomOfFocusedWindow(): void {
  const window = BrowserWindow.getFocusedWindow()
  if (window) applyDefaultZoom(window.webContents)
}

/** `zoom:getDefault` / `zoom:setDefault` for the Appearance page. */
export function registerDefaultZoomIpc(appWindows: () => BrowserWindow[]): void {
  ipcMain.handle('zoom:getDefault', () => getDefaultZoomLevel())
  ipcMain.handle('zoom:setDefault', (_event, level: unknown) => {
    const normalized = normalizeZoomLevel(level)
    setPersistedDefaultZoomLevel(normalized)
    for (const window of appWindows()) applyDefaultZoom(window.webContents)
    return normalized
  })
}
