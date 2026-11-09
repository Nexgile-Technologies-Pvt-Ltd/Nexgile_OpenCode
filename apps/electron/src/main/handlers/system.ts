/**
 * Electron-only system handlers (auto-update, dock badge, notifications, window focus, app menu).
 * The transport-agnostic system handlers (versions, shell, release notes, git, Git Bash) live in
 * `@nexgile/server-core/handlers/rpc/system` and are registered by `registerCoreRpcHandlers`.
 */

import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from './handler-deps'
import { applyDefaultZoom } from '../zoom'
import { TITLE_BAR_OVERLAY_HEIGHT } from '../../shared/window-chrome'

export const GUI_HANDLED_CHANNELS = [
  RPC_CHANNELS.update.CHECK,
  RPC_CHANNELS.update.GET_INFO,
  RPC_CHANNELS.update.INSTALL,
  RPC_CHANNELS.update.DISMISS,
  RPC_CHANNELS.update.GET_DISMISSED,
  RPC_CHANNELS.badge.REFRESH,
  RPC_CHANNELS.badge.SET_ICON,
  RPC_CHANNELS.window.GET_FOCUS_STATE,
  RPC_CHANNELS.notification.SHOW,
  RPC_CHANNELS.dialog.SAVE_TEXT_FILE,
  RPC_CHANNELS.feedback.SUBMIT,
  RPC_CHANNELS.feedback.GET_STATUS,
  RPC_CHANNELS.notification.GET_ENABLED,
  RPC_CHANNELS.notification.SET_ENABLED,
  RPC_CHANNELS.notification.GET_TYPES,
  RPC_CHANNELS.notification.SET_TYPE_ENABLED,
  RPC_CHANNELS.menu.QUIT,
  RPC_CHANNELS.menu.NEW_WINDOW,
  RPC_CHANNELS.menu.MINIMIZE,
  RPC_CHANNELS.menu.MAXIMIZE,
  RPC_CHANNELS.menu.SET_TITLE_BAR_OVERLAY,
  RPC_CHANNELS.menu.ZOOM_IN,
  RPC_CHANNELS.menu.ZOOM_OUT,
  RPC_CHANNELS.menu.ZOOM_RESET,
  RPC_CHANNELS.menu.TOGGLE_DEV_TOOLS,
  RPC_CHANNELS.menu.UNDO,
  RPC_CHANNELS.menu.REDO,
  RPC_CHANNELS.menu.CUT,
  RPC_CHANNELS.menu.COPY,
  RPC_CHANNELS.menu.PASTE,
  RPC_CHANNELS.menu.SELECT_ALL,
] as const

export function registerSystemGuiHandlers(server: RpcServer, deps: HandlerDeps): void {
  const { sessionManager } = deps
  const windowManager = deps.windowManager

  // Auto-update handlers
  server.handle(RPC_CHANNELS.update.CHECK, async () => {
    const { checkForUpdates } = await import('../auto-update')
    return checkForUpdates({ autoDownload: true })
  })

  server.handle(RPC_CHANNELS.update.GET_INFO, async () => {
    const { getUpdateInfo } = await import('../auto-update')
    return getUpdateInfo()
  })

  server.handle(RPC_CHANNELS.update.INSTALL, async () => {
    const { installUpdate } = await import('../auto-update')
    return installUpdate()
  })

  server.handle(RPC_CHANNELS.update.DISMISS, async (_ctx, version: string) => {
    const { setDismissedUpdateVersion } = await import('@nexgile/shared/config')
    setDismissedUpdateVersion(version)
  })

  server.handle(RPC_CHANNELS.update.GET_DISMISSED, async () => {
    const { getDismissedUpdateVersion } = await import('@nexgile/shared/config')
    return getDismissedUpdateVersion()
  })

  // Menu actions from renderer (for unified Craft menu)
  server.handle(RPC_CHANNELS.menu.QUIT, async () => {
    deps.platform.quit?.()
  })

  server.handle(RPC_CHANNELS.menu.NEW_WINDOW, async (ctx) => {
    if (!windowManager) return
    const workspaceId = ctx.workspaceId ?? windowManager.getWorkspaceForWindow(ctx.webContentsId!)
    if (workspaceId) {
      windowManager.createWindow({ workspaceId })
    }
  })

  server.handle(RPC_CHANNELS.menu.MINIMIZE, async (ctx) => {
    if (!windowManager) return
    const win = windowManager.getWindowByWebContentsId(ctx.webContentsId!)
    win?.minimize()
  })

  server.handle(RPC_CHANNELS.menu.MAXIMIZE, async (ctx) => {
    if (!windowManager) return
    const win = windowManager.getWindowByWebContentsId(ctx.webContentsId!)
    if (win) {
      if (win.isMaximized()) {
        win.unmaximize()
      } else {
        win.maximize()
      }
    }
  })

  // Windows draws its caption buttons over the hidden title bar; the renderer owns the theme,
  // so it reports the colors whenever they change.
  server.handle(RPC_CHANNELS.menu.SET_TITLE_BAR_OVERLAY, async (ctx, overlay: { color: string; symbolColor: string }) => {
    if (!windowManager || process.platform !== 'win32') return
    const win = windowManager.getWindowByWebContentsId(ctx.webContentsId!)
    win?.setTitleBarOverlay({ color: overlay.color, symbolColor: overlay.symbolColor, height: TITLE_BAR_OVERLAY_HEIGHT })
  })

  server.handle(RPC_CHANNELS.menu.ZOOM_IN, async (ctx) => {
    if (!windowManager) return
    const win = windowManager.getWindowByWebContentsId(ctx.webContentsId!)
    if (win) {
      const currentZoom = win.webContents.getZoomFactor()
      win.webContents.setZoomFactor(Math.min(currentZoom + 0.1, 3.0))
    }
  })

  server.handle(RPC_CHANNELS.menu.ZOOM_OUT, async (ctx) => {
    if (!windowManager) return
    const win = windowManager.getWindowByWebContentsId(ctx.webContentsId!)
    if (win) {
      const currentZoom = win.webContents.getZoomFactor()
      win.webContents.setZoomFactor(Math.max(currentZoom - 0.1, 0.5))
    }
  })

  server.handle(RPC_CHANNELS.menu.ZOOM_RESET, async (ctx) => {
    if (!windowManager) return
    const win = windowManager.getWindowByWebContentsId(ctx.webContentsId!)
    if (win) applyDefaultZoom(win.webContents)
  })

  server.handle(RPC_CHANNELS.menu.TOGGLE_DEV_TOOLS, async (ctx) => {
    if (!windowManager) return
    const win = windowManager.getWindowByWebContentsId(ctx.webContentsId!)
    win?.webContents.toggleDevTools()
  })

  server.handle(RPC_CHANNELS.menu.UNDO, async (ctx) => {
    if (!windowManager) return
    const win = windowManager.getWindowByWebContentsId(ctx.webContentsId!)
    win?.webContents.undo()
  })

  server.handle(RPC_CHANNELS.menu.REDO, async (ctx) => {
    if (!windowManager) return
    const win = windowManager.getWindowByWebContentsId(ctx.webContentsId!)
    win?.webContents.redo()
  })

  server.handle(RPC_CHANNELS.menu.CUT, async (ctx) => {
    if (!windowManager) return
    const win = windowManager.getWindowByWebContentsId(ctx.webContentsId!)
    win?.webContents.cut()
  })

  server.handle(RPC_CHANNELS.menu.COPY, async (ctx) => {
    if (!windowManager) return
    const win = windowManager.getWindowByWebContentsId(ctx.webContentsId!)
    win?.webContents.copy()
  })

  server.handle(RPC_CHANNELS.menu.PASTE, async (ctx) => {
    if (!windowManager) return
    const win = windowManager.getWindowByWebContentsId(ctx.webContentsId!)
    win?.webContents.paste()
  })

  server.handle(RPC_CHANNELS.menu.SELECT_ALL, async (ctx) => {
    if (!windowManager) return
    const win = windowManager.getWindowByWebContentsId(ctx.webContentsId!)
    win?.webContents.selectAll()
  })

  // Save a text file (chat export) where the user picks
  let lastSaveDirectory: string | null = null
  server.handle(RPC_CHANNELS.dialog.SAVE_TEXT_FILE, async (ctx, options: import('../../shared/types').SaveTextFileOptions) => {
    if (!options || typeof options.content !== 'string' || typeof options.defaultFileName !== 'string') {
      throw new Error('saveTextFile needs a file name and content')
    }
    const { app, dialog, BrowserWindow } = await import('electron')
    const { basename, dirname, join } = await import('path')
    const { writeFile } = await import('fs/promises')
    const win = (ctx.webContentsId != null ? windowManager?.getWindowByWebContentsId(ctx.webContentsId) : null)
      ?? BrowserWindow.getFocusedWindow()
      ?? undefined
    const dialogOptions = {
      title: options.title,
      // Only the name is taken from the caller; the folder is the last one used, else Documents
      defaultPath: join(lastSaveDirectory ?? app.getPath('documents'), basename(options.defaultFileName)),
      filters: options.filters,
      properties: ['createDirectory', 'showOverwriteConfirmation'] as Array<'createDirectory' | 'showOverwriteConfirmation'>,
    }
    const result = win ? await dialog.showSaveDialog(win, dialogOptions) : await dialog.showSaveDialog(dialogOptions)
    if (result.canceled || !result.filePath) return null
    await writeFile(result.filePath, options.content, 'utf-8')
    lastSaveDirectory = dirname(result.filePath)
    return { filePath: result.filePath }
  })

  // In-app feedback (issue #89): saved under <config dir>/feedback/user, sent when an endpoint is set
  const feedbackSettings = async () => {
    const { join } = await import('path')
    const { CONFIG_DIR } = await import('@nexgile/shared/config/paths')
    const { loadStoredConfig } = await import('@nexgile/shared/config/storage')
    const { resolveFeedbackUrl } = await import('@nexgile/shared/feedback')
    return {
      directory: join(CONFIG_DIR, 'feedback', 'user'),
      endpointUrl: resolveFeedbackUrl(process.env, loadStoredConfig()?.feedbackUrl),
    }
  }

  server.handle(RPC_CHANNELS.feedback.GET_STATUS, async () => {
    const { directory, endpointUrl } = await feedbackSettings()
    return { endpointConfigured: !!endpointUrl, directory }
  })

  server.handle(RPC_CHANNELS.feedback.SUBMIT, async (_ctx, input: unknown) => {
    const { app } = await import('electron')
    const os = await import('os')
    const { validateFeedbackInput, createFeedbackRecord, submitFeedback } = await import('@nexgile/shared/feedback')
    const feedback = validateFeedbackInput(input)
    const record = createFeedbackRecord(feedback, {
      appVersion: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      osVersion: os.release(),
      electronVersion: process.versions.electron,
      locale: app.getLocale(),
    })
    const { directory, endpointUrl } = await feedbackSettings()
    const result = await submitFeedback(record, { directory, endpointUrl })
    const { mainLog } = await import('../logger')
    mainLog.info('[feedback] submitted', { id: result.id, delivered: result.delivered, deliveryError: result.deliveryError })
    return result
  })

  // Notifications
  server.handle(RPC_CHANNELS.notification.SHOW, async (_ctx, title: string, body: string, workspaceId: string, sessionId: string, kind?: string) => {
    const { showNotification } = await import('../notifications')
    const { isNotificationKind } = await import('@nexgile/shared/config/notification-types')
    showNotification(title, body, workspaceId, sessionId, isNotificationKind(kind) ? kind : undefined)
  })

  server.handle(RPC_CHANNELS.notification.GET_TYPES, async () => {
    const { getNotificationTypeSettings } = await import('@nexgile/shared/config/storage')
    return getNotificationTypeSettings()
  })

  server.handle(RPC_CHANNELS.notification.SET_TYPE_ENABLED, async (_ctx, kind: string, enabled: boolean) => {
    const { isNotificationKind } = await import('@nexgile/shared/config/notification-types')
    if (!isNotificationKind(kind)) throw new Error(`Unknown notification type: ${kind}`)
    const { setNotificationTypeEnabled } = await import('@nexgile/shared/config/storage')
    setNotificationTypeEnabled(kind, enabled === true)
  })

  server.handle(RPC_CHANNELS.notification.GET_ENABLED, async () => {
    const { getNotificationsEnabled } = await import('@nexgile/shared/config/storage')
    return getNotificationsEnabled()
  })

  server.handle(RPC_CHANNELS.notification.SET_ENABLED, async (_ctx, enabled: boolean) => {
    const { setNotificationsEnabled } = await import('@nexgile/shared/config/storage')
    setNotificationsEnabled(enabled)

    if (enabled) {
      const { showNotification } = await import('../notifications')
      showNotification('Notifications enabled', 'You will be notified when tasks complete.', '', '')
    }
  })

  // Badge and window focus
  server.handle(RPC_CHANNELS.badge.REFRESH, async () => {
    try {
      await sessionManager.waitForSessionsLoaded()
    } catch {
      // continue
    }
    sessionManager.refreshBadge()
  })

  server.handle(RPC_CHANNELS.badge.SET_ICON, async (_ctx, dataUrl: string) => {
    const { setDockIconWithBadge } = await import('../notifications')
    setDockIconWithBadge(dataUrl)
  })

  server.handle(RPC_CHANNELS.window.GET_FOCUS_STATE, async () => {
    const { isAnyWindowFocused } = require('../notifications')
    return isAnyWindowFocused()
  })
}
