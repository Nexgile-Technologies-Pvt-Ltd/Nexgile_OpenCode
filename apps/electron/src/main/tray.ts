/**
 * Tray (Windows, Linux) / menu-bar (macOS) icon (issue #77, CW-67).
 *
 * Gives the app a home while its window is closed: open the window, start a
 * new session, see what is running and scheduled, pause schedules, quit.
 * macOS uses a template image so the icon follows the menu bar's light or
 * dark appearance.
 */

import { Menu, Tray, app, nativeImage, type NativeImage } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { i18n } from '@nexgile/shared/i18n'
import { mainLog } from './logger'
import { withDot } from './tray-dot'
import { buildTrayMenuTemplate, formatNextRunTime, type TrayMenuActions, type TrayStatus } from './tray-menu'

export interface AppTrayDeps extends TrayMenuActions {
  getStatus(): TrayStatus
}

/** How often the status lines (running sessions, next run) refresh on their own. */
const REFRESH_INTERVAL_MS = 30_000

let tray: Tray | null = null
let trayDeps: AppTrayDeps | null = null
let trayMenu: Menu | null = null
let refreshTimer: NodeJS.Timeout | null = null
/** The icon as it is, and with the dot that says that the cloud may use folders of this computer (CLI-7). */
let icons: { plain: NativeImage; dotted: NativeImage | null } | null = null
let isDotted = false

function trayIconPath(): string | null {
  const file = process.platform === 'darwin'
    ? 'trayTemplate.png'
    // Linux status areas draw icons at 22–32 px; use the larger raster there.
    : process.platform === 'linux' ? 'tray@2x.png' : 'tray.png'
  // Packaged: dist/resources (next to main.cjs). Dev: ../resources.
  return [join(__dirname, 'resources', 'tray', file), join(__dirname, '..', 'resources', 'tray', file)]
    .find(p => existsSync(p)) ?? null
}

export function createAppTray(deps: AppTrayDeps): Tray | null {
  if (tray) return tray
  trayDeps = deps

  const iconPath = trayIconPath()
  if (!iconPath) {
    mainLog.warn('[tray] Tray icon not found, skipping tray')
    return null
  }

  try {
    const image = nativeImage.createFromPath(iconPath)
    if (process.platform === 'darwin') image.setTemplateImage(true)
    icons = { plain: image, dotted: null }
    isDotted = false
    tray = new Tray(image)
  } catch (err) {
    mainLog.warn('[tray] Could not create tray icon:', err instanceof Error ? err.message : err)
    return null
  }

  tray.setToolTip(app.getName())
  // Windows/Linux: a left click opens the window, the menu stays on right click.
  // macOS: a click opens the menu, as menu-bar extras do.
  if (process.platform !== 'darwin') {
    tray.on('click', () => trayDeps?.openWindow())
  }

  refreshAppTray()
  refreshTimer = setInterval(refreshAppTray, REFRESH_INTERVAL_MS)
  refreshTimer.unref?.()

  // Handle for the end-to-end tests, which cannot click an OS tray icon.
  ;(globalThis as { __nexgileTray?: unknown }).__nexgileTray = {
    getMenu: () => trayMenu,
    hasDot: () => isDotted,
    refresh: refreshAppTray,
  }

  mainLog.info('[tray] Tray icon created')
  return tray
}

/** Rebuild the menu from the current status (sessions, schedules, language). */
export function refreshAppTray(): void {
  if (!tray || tray.isDestroyed() || !trayDeps) return
  const deps = trayDeps
  let status: TrayStatus
  try {
    status = deps.getStatus()
  } catch (err) {
    mainLog.warn('[tray] Status unavailable:', err instanceof Error ? err.message : err)
    status = { runningSessions: 0, scheduledCount: 0, nextRunAt: null, schedulesPaused: false }
  }

  const template = buildTrayMenuTemplate(
    status,
    deps,
    (key, options) => i18n.t(key, options) as string,
    epochMs => formatNextRunTime(epochMs, i18n.language || 'en'),
  )
  showDot(!!status.localFolders)
  trayMenu = Menu.buildFromTemplate(template)
  tray.setContextMenu(trayMenu)
}

function showDot(shows: boolean): void {
  if (!tray || !icons || shows === isDotted) return
  isDotted = shows
  try {
    tray.setImage(shows ? icons.dotted ??= withDot(icons.plain, nativeImage.createEmpty(), process.platform === 'darwin') : icons.plain)
    tray.setToolTip(shows ? `${app.getName()}: ${i18n.t('chat.localFolders.title')}` : app.getName())
  } catch (err) {
    mainLog.warn('[tray] The dot could not be drawn:', err instanceof Error ? err.message : err)
  }
}

export function destroyAppTray(): void {
  if (refreshTimer) {
    clearInterval(refreshTimer)
    refreshTimer = null
  }
  if (tray && !tray.isDestroyed()) tray.destroy()
  tray = null
  trayMenu = null
  trayDeps = null
  icons = null
}
