/**
 * Notification Service
 *
 * Handles native OS notifications and app badge count.
 * - Shows notifications when a task needs your input, finishes or fails (when app is not focused)
 * - Each of those three types has its own switch (Settings > App), checked here
 * - Updates dock badge count with total unread messages
 * - Clicking notification navigates to the relevant session
 */

import { Notification, app, BrowserWindow, nativeImage } from 'electron'
import { join } from 'path'
import { readFileSync } from 'fs'
import { mainLog } from './logger'
import { RPC_CHANNELS } from '@nexgile/app-ui/shared/types'
import { routes } from '@nexgile/app-ui/shared/routes'
import type { WindowManager } from './window-manager'
import type { EventSink } from '@nexgile/server-core/transport'
import { isNotificationKindEnabled } from '@nexgile/shared/config/storage'
import type { NotificationKind } from '@nexgile/shared/config/notification-types'
import { i18n } from '@nexgile/shared/i18n'
import type { TaskLimitNotice } from '@nexgile/shared/automations/task-limits'

/** One notification the app showed or held back, newest last (kept for diagnostics and tests). */
export interface NotificationRecord {
  title: string
  body: string
  sessionId: string
  kind?: NotificationKind
  /** THR-23: a project's notification (its threads or coordinator): the project it opens. */
  projectSlug?: string
  /** AUT-5: a task that a limit holds back, or that switched itself off: the page it opens. */
  taskId?: string
  shown: boolean
  /** Why it was not shown, when `shown` is false. */
  reason?: 'type-disabled' | 'unsupported'
  at: number
}

const MAX_RECENT_NOTIFICATIONS = 50
const recentNotifications: NotificationRecord[] = []
// Readable from the main process (end-to-end tests read it through `app.evaluate`).
;(globalThis as { __nexgileRecentNotifications?: NotificationRecord[] }).__nexgileRecentNotifications = recentNotifications

/** Notifications on screen (or in the notification center) that this app showed. */
const liveNotifications = new Set<Notification>()

function trackNotification(notification: Notification): void {
  liveNotifications.add(notification)
  const forget = () => { liveNotifications.delete(notification) }
  notification.on('close', forget)
  notification.on('click', forget)
}

/**
 * Close every notification this app is showing; returns how many. Computer use calls it before a
 * screenshot: the OS draws them outside the app's own windows, so hiding the app does not hide them.
 */
export function closeShownNotifications(): number {
  const count = liveNotifications.size
  for (const notification of liveNotifications) {
    try { notification.close() } catch { /* already gone */ }
  }
  liveNotifications.clear()
  return count
}

function recordNotification(record: NotificationRecord): void {
  recentNotifications.push(record)
  if (recentNotifications.length > MAX_RECENT_NOTIFICATIONS) recentNotifications.shift()
}

/** Notifications shown or held back since launch, oldest first. */
export function getRecentNotifications(): readonly NotificationRecord[] {
  return recentNotifications
}

type ClientResolver = (webContentsId: number) => string | undefined

let windowManager: WindowManager | null = null
let eventSink: EventSink | null = null
let clientResolver: ClientResolver | null = null
let baseIconPath: string | null = null
let baseIconDataUrl: string | null = null
let currentBadgeCount: number = 0
let instanceNumber: number | null = null  // Multi-instance dev: instance number for dock badge

/**
 * Initialize the notification service with window manager reference
 */
export function initNotificationService(wm: WindowManager): void {
  windowManager = wm
}

/**
 * Set the event sink for notification broadcasts (called after server creation).
 *
 * When a resolver is provided we can route session navigation events to a
 * single client instead of broadcasting to every window in the workspace.
 */
export function setNotificationEventSink(sink: EventSink, resolver?: ClientResolver): void {
  eventSink = sink
  clientResolver = resolver ?? null
}

/**
 * Show a native notification for a new message
 *
 * @param title - Notification title (e.g., session name)
 * @param body - Notification body (e.g., message preview)
 * @param workspaceId - Workspace ID for navigation
 * @param sessionId - Session ID for navigation
 * @param kind - Notification type; when given, it is shown only if that type is switched on
 */
export function showNotification(
  title: string,
  body: string,
  workspaceId: string,
  sessionId: string,
  kind?: NotificationKind,
): void {
  if (kind && !isNotificationKindEnabled(kind)) {
    recordNotification({ title, body, sessionId, kind, shown: false, reason: 'type-disabled', at: Date.now() })
    mainLog.info('Notification not shown (type switched off):', { kind, sessionId })
    return
  }

  if (!Notification.isSupported()) {
    recordNotification({ title, body, sessionId, kind, shown: false, reason: 'unsupported', at: Date.now() })
    mainLog.info('Notifications not supported on this platform')
    return
  }

  const notification = new Notification({
    title,
    body,
    // macOS-specific options
    silent: false,
    // Use the app icon
    icon: undefined,  // Will use app icon by default on macOS
  })

  notification.on('click', () => {
    mainLog.info('Notification clicked:', { workspaceId, sessionId })
    handleNotificationClick(workspaceId, sessionId)
  })

  notification.show()
  trackNotification(notification)
  recordNotification({ title, body, sessionId, kind, shown: true, at: Date.now() })
  mainLog.info('Notification shown:', { title, sessionId, kind })
}

/**
 * THR-23: a project's notification (Project settings > Notifications decides which are sent):
 * a thread that needs you or hit an error, the coordinator's post, a finished thread. A click
 * opens the project's page.
 */
export function showProjectNotification(title: string, body: string, workspaceId: string, projectSlug: string): void {
  if (!Notification.isSupported()) {
    recordNotification({ title, body, sessionId: '', projectSlug, shown: false, reason: 'unsupported', at: Date.now() })
    return
  }
  const notification = new Notification({ title, body, silent: false })
  notification.on('click', () => {
    mainLog.info('Project notification clicked:', { workspaceId, projectSlug })
    handleNotificationClick(workspaceId, '', { projectSlug })
  })
  notification.show()
  trackNotification(notification)
  recordNotification({ title, body, sessionId: '', projectSlug, shown: true, at: Date.now() })
  mainLog.info('Project notification shown:', { title, projectSlug })
}

/** AUT-5: a limit skipped starts of a task, or the task switched itself off. A click opens its page, where the limits are. */
export function showTaskNotification({ workspaceId, taskId, taskName, kind, why, by, count }: TaskLimitNotice & { workspaceId: string }): void {
  const title = i18n.t(kind === 'off' ? 'automations.limits.notice.off' : 'automations.limits.notice.full', { name: taskName, interpolation: { escapeValue: false } })
  const body = kind === 'off' ? i18n.t(`automations.limits.off.${why}`, { count }) : `${i18n.t(`automations.limits.full.${by ?? 'hour'}`)}: ${i18n.t('automations.limits.skipped', { count })}`
  const about = { title, body, sessionId: '', taskId, at: Date.now() }
  if (!Notification.isSupported()) return recordNotification({ ...about, shown: false, reason: 'unsupported' })
  const notification = new Notification({ title, body, silent: false })
  notification.on('click', () => {
    mainLog.info('Task notification clicked:', { workspaceId, taskId })
    handleNotificationClick(workspaceId, '', { taskId })
  })
  notification.show()
  trackNotification(notification)
  recordNotification({ ...about, shown: true })
  mainLog.info('Task notification shown:', { taskId, kind })
}

/** CLI-7: a chat in the cloud asks something at this computer while no window is in front. A click brings one, which shows the question. */
export function showFolderQuestion(title: string, body: string, onClick: () => void): { close(): void } | null {
  const about = { title, body, sessionId: '', at: Date.now() }
  if (!Notification.isSupported()) {
    recordNotification({ ...about, shown: false, reason: 'unsupported' })
    return null
  }
  const notification = new Notification({ title, body, silent: false })
  notification.on('click', onClick)
  notification.show()
  trackNotification(notification)
  recordNotification({ ...about, shown: true })
  return notification
}

/**
 * Handle notification click - focus window and navigate to session (THR-23: or to a project, AUT-5: or to a task)
 */
function handleNotificationClick(workspaceId: string, sessionId: string, page: { projectSlug?: string; taskId?: string } = {}): void {
  if (!windowManager) {
    mainLog.error('WindowManager not initialized for notification click')
    return
  }

  const window = windowManager.getWindowByWorkspace(workspaceId)
  if (!window) {
    // No window shows the workspace: a new one opens on the chat (it is told once it listens)
    windowManager.showRouteInWorkspace(workspaceId, page.projectSlug ? routes.view.projects(page.projectSlug) : page.taskId ? routes.view.automationsScheduled(page.taskId) : routes.view.allSessions(sessionId))
    return
  }

  if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
    // Focus the window
    if (window.isMinimized()) {
      window.restore()
    }
    window.focus()

    // Send navigation event to renderer to open the session.
    // Prefer a single-client target to avoid cross-window navigation side effects.
    if (eventSink) {
      const clientId = clientResolver?.(window.webContents.id)
      if (clientId) {
        eventSink(RPC_CHANNELS.notification.NAVIGATE, { to: 'client', clientId }, {
          workspaceId,
          sessionId,
          ...page,
        })
      } else {
        eventSink(RPC_CHANNELS.notification.NAVIGATE, { to: 'workspace', workspaceId }, {
          workspaceId,
          sessionId,
          ...page,
        })
      }
    }
  }
}

/**
 * Initialize the base icon for badge overlay
 * Call this during app startup
 */
export function initBadgeIcon(iconPath: string): void {
  try {
    baseIconPath = iconPath
    // Read and cache the icon as base64 data URL
    const iconBuffer = readFileSync(iconPath)
    baseIconDataUrl = `data:image/png;base64,${iconBuffer.toString('base64')}`
    mainLog.info('Badge icon initialized:', iconPath)
  } catch (error) {
    mainLog.error('Failed to initialize badge icon:', error)
  }
}

/**
 * Update the app badge count (cross-platform)
 *
 * - macOS: Uses a canvas-based approach to draw the badge directly onto the dock icon.
 * - Windows: Uses taskbar overlay icon for badge display.
 * - Linux: app.setBadgeCount(), which shows nothing since Electron 44 dropped Unity's launcher API (DSK-17).
 *
 * @param count - Number to show on badge (0 to clear)
 */
export function updateBadgeCount(count: number): void {
  // Skip if count hasn't changed
  if (count === currentBadgeCount) {
    return
  }

  currentBadgeCount = count

  if (process.platform === 'darwin') {
    updateBadgeCountMacOS(count)
  } else if (process.platform === 'win32') {
    updateBadgeCountWindows(count)
  } else if (process.platform === 'linux') {
    updateBadgeCountLinux(count)
  }
}

/**
 * Update badge count on macOS using dock icon overlay
 */
function updateBadgeCountMacOS(count: number): void {
  try {
    if (count > 0) {
      // Draw badge onto icon using the renderer process (Canvas API)
      if (eventSink && baseIconDataUrl) {
        eventSink(RPC_CHANNELS.badge.DRAW, { to: 'all' }, { count, iconDataUrl: baseIconDataUrl })
      }
    } else {
      // Reset to original icon (no badge)
      if (baseIconPath) {
        const originalIcon = nativeImage.createFromPath(baseIconPath)
        app.dock?.setIcon(originalIcon)
      }
    }
    mainLog.info('Badge count updated (macOS):', count)
  } catch (error) {
    mainLog.error('Failed to update badge count (macOS):', error)
  }
}

/**
 * Update badge count on Windows using taskbar overlay icon
 */
function updateBadgeCountWindows(count: number): void {
  try {
    if (count > 0) {
      // Draw overlay icon using the renderer process (Canvas API)
      if (eventSink) {
        eventSink(RPC_CHANNELS.badge.DRAW_WINDOWS, { to: 'all' }, { count })
      }
    } else {
      // Clear the overlay on all windows
      const windows = BrowserWindow.getAllWindows()
      for (const window of windows) {
        if (!window.isDestroyed()) {
          window.setOverlayIcon(null, '')
        }
      }
    }
    mainLog.info('Badge count updated (Windows):', count)
  } catch (error) {
    mainLog.error('Failed to update badge count (Windows):', error)
  }
}

/**
 * Update badge count on Linux using app.setBadgeCount. Electron 44 removed its Unity launcher support, so it
 * answers false and shows nothing on Electron 45 (DSK-17); it is kept for when Electron offers a badge again.
 */
function updateBadgeCountLinux(count: number): void {
  try {
    const shown = app.setBadgeCount(count)
    mainLog.info('Badge count updated (Linux):', count, shown ? '' : '(not shown: Electron has no Linux badge)')
  } catch (error) {
    mainLog.error('Failed to update badge count (Linux):', error)
  }
}

/**
 * Set the dock/taskbar icon with a pre-rendered badge image (cross-platform)
 * Called from IPC when renderer has drawn the badge
 */
export function setDockIconWithBadge(dataUrl: string): void {
  try {
    const icon = nativeImage.createFromDataURL(dataUrl)

    if (process.platform === 'darwin') {
      app.dock?.setIcon(icon)
      mainLog.info('Dock icon updated with badge (macOS)')
    } else if (process.platform === 'win32') {
      // On Windows, set the taskbar overlay icon
      const windows = BrowserWindow.getAllWindows()
      const window = windows[0]
      if (window && !window.isDestroyed()) {
        window.setOverlayIcon(icon, `${currentBadgeCount} notifications`)
        mainLog.info('Taskbar overlay updated with badge (Windows)')
      }
    }
  } catch (error) {
    mainLog.error('Failed to set dock/taskbar icon with badge:', error)
  }
}

/**
 * Clear the app dock badge
 */
export function clearBadgeCount(): void {
  updateBadgeCount(0)
}

/**
 * Check if any window is currently focused
 */
export function isAnyWindowFocused(): boolean {
  const focusedWindow = BrowserWindow.getFocusedWindow()
  return focusedWindow !== null && !focusedWindow.isDestroyed()
}

/**
 * Initialize instance badge for multi-instance development.
 *
 * When running from a numbered folder (e.g., craft-tui-agent-1), this shows
 * a permanent badge on the dock icon to distinguish between instances.
 * Uses macOS dock.setBadge() for text-based badge display.
 *
 * @param number - Instance number (1, 2, etc.) or null for default instance
 */
export function initInstanceBadge(number: number): void {
  if (process.platform !== 'darwin') {
    // Instance badge only supported on macOS for now
    return
  }

  instanceNumber = number

  try {
    // Use dock.setBadge() for simple text badge
    // This shows the number in a red badge on the dock icon
    app.dock?.setBadge(String(number))
    mainLog.info(`Instance badge set: ${number}`)
  } catch (error) {
    mainLog.error('Failed to set instance badge:', error)
  }
}
