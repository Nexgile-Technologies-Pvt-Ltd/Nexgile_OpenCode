/**
 * Electron-only system handlers (auto-update, dock badge, notifications, window focus, app menu).
 * The transport-agnostic system handlers (versions, shell, release notes, git, Git Bash) live in
 * `@nexgile/server-core/handlers/rpc/system` and are registered by `registerCoreRpcHandlers`.
 */

import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from './handler-deps'
import { applyDefaultZoom } from '../zoom'
import { userFolderPath, userHomePath } from '../user-folders'
import { TITLE_BAR_OVERLAY_HEIGHT } from '../../shared/window-chrome'

export const GUI_HANDLED_CHANNELS = [
  RPC_CHANNELS.update.CHECK,
  RPC_CHANNELS.update.GET_INFO,
  RPC_CHANNELS.update.INSTALL,
  RPC_CHANNELS.update.DISMISS,
  RPC_CHANNELS.update.GET_DISMISSED,
  RPC_CHANNELS.output.LIST,
  RPC_CHANNELS.output.CLEAR,
  RPC_CHANNELS.output.GET_LOGS_INFO,
  RPC_CHANNELS.output.EXPORT_LOGS,
  RPC_CHANNELS.output.OPEN_LOGS_FOLDER,
  RPC_CHANNELS.update.LIST_VERSIONS,
  RPC_CHANNELS.update.INSTALL_VERSION,
  RPC_CHANNELS.update.GET_CHANNEL,
  RPC_CHANNELS.update.SET_CHANNEL,
  RPC_CHANNELS.badge.REFRESH,
  RPC_CHANNELS.badge.SET_ICON,
  RPC_CHANNELS.window.GET_FOCUS_STATE,
  RPC_CHANNELS.notification.SHOW,
  RPC_CHANNELS.dialog.SAVE_TEXT_FILE,
  RPC_CHANNELS.dialog.SAVE_PDF_FILE,
  RPC_CHANNELS.theme.SET_FRAME_THEME,
  RPC_CHANNELS.theme.COLLECT_FRAME_FORM_STATE,
  RPC_CHANNELS.theme.RESTORE_FRAME_FORM_STATE,
  RPC_CHANNELS.file.GRANT_HTML_PREVIEW_FOLDER,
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
  RPC_CHANNELS.deeplink.LISTENER_READY,
] as const

export function registerSystemGuiHandlers(server: RpcServer, deps: HandlerDeps): void {
  const { sessionManager } = deps
  const windowManager = deps.windowManager

  // The window's renderer listens for deep links now: hand over the links that waited for it
  // (a link the app was launched with arrives before the React app subscribes).
  server.handle(RPC_CHANNELS.deeplink.LISTENER_READY, async (ctx) => {
    if (ctx.webContentsId == null) return []
    const [{ webContents }, { rendererListensForDeepLinks }] = await Promise.all([import('electron'), import('../deep-link')])
    const contents = webContents.fromId(ctx.webContentsId)
    return contents ? rendererListensForDeepLinks(contents) : []
  })

  // Auto-update handlers
  server.handle(RPC_CHANNELS.update.CHECK, async () => {
    const { checkForUpdates } = await import('../auto-update')
    return checkForUpdates({ autoDownload: true, manual: true })
  })

  server.handle(RPC_CHANNELS.update.LIST_VERSIONS, async () => {
    const { listAvailableVersions } = await import('../auto-update')
    return listAvailableVersions()
  })

  server.handle(RPC_CHANNELS.update.INSTALL_VERSION, async (_ctx, version: string) => {
    const { installVersion } = await import('../auto-update')
    return installVersion(version)
  })

  // Update channel (issue #79): the organization's managed setting wins over the user's choice
  server.handle(RPC_CHANNELS.update.GET_CHANNEL, async () => {
    const { getUpdateChannelInfo } = await import('../auto-update')
    return getUpdateChannelInfo()
  })

  server.handle(RPC_CHANNELS.update.SET_CHANNEL, async (_ctx, channel: 'stable' | 'beta') => {
    const { setUpdateChannelPreference } = await import('../auto-update')
    return setUpdateChannelPreference(channel)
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

  // Output panel (Settings → Output) and log export
  server.handle(RPC_CHANNELS.output.LIST, async (_ctx, channel: unknown, options?: { afterSeq?: number; limit?: number }) => {
    const { getOutputLogStore, isOutputLogChannel } = await import('@nexgile/shared/output-logs')
    if (!isOutputLogChannel(channel)) throw new Error(`Unknown output channel: ${String(channel)}`)
    return getOutputLogStore().list(channel, {
      ...(typeof options?.afterSeq === 'number' ? { afterSeq: options.afterSeq } : {}),
      limit: typeof options?.limit === 'number' ? Math.min(Math.max(1, options.limit), 5000) : 2000,
    })
  })

  server.handle(RPC_CHANNELS.output.CLEAR, async (_ctx, channel: unknown) => {
    const { getOutputLogStore, isOutputLogChannel } = await import('@nexgile/shared/output-logs')
    if (!isOutputLogChannel(channel)) throw new Error(`Unknown output channel: ${String(channel)}`)
    getOutputLogStore().clear(channel)
  })

  server.handle(RPC_CHANNELS.output.GET_LOGS_INFO, async () => {
    const { getLogsInfo } = await import('../diagnostics')
    return getLogsInfo(deps.platform.getLogFilePath?.())
  })

  server.handle(RPC_CHANNELS.output.EXPORT_LOGS, async () => {
    return exportLogs(deps.platform)
  })

  server.handle(RPC_CHANNELS.output.OPEN_LOGS_FOLDER, async (_ctx, which?: 'app' | 'nexgile') => {
    return openLogsFolder(deps.platform, which)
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
      defaultPath: join(lastSaveDirectory ?? userFolderPath(app, 'documents'), basename(options.defaultFileName)),
      filters: options.filters,
      properties: ['createDirectory', 'showOverwriteConfirmation'] as Array<'createDirectory' | 'showOverwriteConfirmation'>,
    }
    const result = win ? await dialog.showSaveDialog(win, dialogOptions) : await dialog.showSaveDialog(dialogOptions)
    if (result.canceled || !result.filePath) return null
    if (options.encoding === 'base64') await writeFile(result.filePath, Buffer.from(options.content, 'base64'))
    else await writeFile(result.filePath, options.content, 'utf-8')
    lastSaveDirectory = dirname(result.filePath)
    return { filePath: result.filePath }
  })

  // Light or dark for the window's artifact frames (ART-12): sandboxed pages answer prefers-color-scheme with it
  server.handle(RPC_CHANNELS.theme.SET_FRAME_THEME, async (ctx, theme: unknown) => {
    if (theme !== 'light' && theme !== 'dark' && theme !== null) throw new Error('setArtifactFrameTheme takes light, dark or null')
    const { webContents } = await import('electron')
    const contents = ctx.webContentsId != null ? webContents.fromId(ctx.webContentsId) : undefined
    if (!contents) return false
    const { setArtifactFrameTheme } = await import('../artifact-frame-theme')
    return setArtifactFrameTheme(contents, theme)
  })

  // ART-39: what the person typed into an artifact frame, kept across the agent's update. The frame
  // runs out of process with no same origin, so the scripts run through its WebFrameMain.
  server.handle(RPC_CHANNELS.theme.COLLECT_FRAME_FORM_STATE, async (ctx, frameName: unknown) => {
    if (typeof frameName !== 'string' || !frameName) throw new Error('collectArtifactFrameFormState takes a frame name')
    const { runInArtifactFrame } = await import('../artifact-frame-form-state')
    const { formStateCollectScript, readFormState } = await import('@nexgile/shared/artifacts/form-state')
    return readFormState(await runInArtifactFrame(ctx.webContentsId, frameName, formStateCollectScript()))
  })

  server.handle(RPC_CHANNELS.theme.RESTORE_FRAME_FORM_STATE, async (ctx, frameName: unknown, state: unknown) => {
    if (typeof frameName !== 'string' || !frameName) throw new Error('restoreArtifactFrameFormState takes a frame name')
    const { runInArtifactFrame } = await import('../artifact-frame-form-state')
    const { formStateRestoreScript, readFormState, readFormStateRestored } = await import('@nexgile/shared/artifacts/form-state')
    const checked = readFormState(state)
    if (!checked) throw new Error('restoreArtifactFrameFormState takes a form state')
    return readFormStateRestored(await runInArtifactFrame(ctx.webContentsId, frameName, formStateRestoreScript(checked)))
  })

  // ART-05: a grant for a previewed page's folder; its frame loads its relative files from it, read-only
  server.handle(RPC_CHANNELS.file.GRANT_HTML_PREVIEW_FOLDER, async (_ctx, folder: unknown) => {
    if (typeof folder !== 'string' || !folder.trim()) throw new Error('grantHtmlPreviewFolder takes a folder path')
    const { htmlPreviewGrants } = await import('../html-preview-protocol')
    return htmlPreviewGrants.grant(folder)
  })

  // Print an exported HTML document (chat or Page) to a PDF where the user picks (issue #4)
  server.handle(RPC_CHANNELS.dialog.SAVE_PDF_FILE, async (ctx, options: import('../../shared/types').SavePdfFileOptions) => {
    if (!options || typeof options.html !== 'string' || typeof options.defaultFileName !== 'string') {
      throw new Error('savePdfFile needs a file name and an HTML document')
    }
    const { app, dialog, BrowserWindow } = await import('electron')
    const { basename, dirname, join } = await import('path')
    const { writeFile } = await import('fs/promises')
    const win = (ctx.webContentsId != null ? windowManager?.getWindowByWebContentsId(ctx.webContentsId) : null)
      ?? BrowserWindow.getFocusedWindow()
      ?? undefined
    const dialogOptions = {
      title: options.title,
      defaultPath: join(lastSaveDirectory ?? userFolderPath(app, 'documents'), basename(options.defaultFileName)),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'] as Array<'createDirectory' | 'showOverwriteConfirmation'>,
    }
    const result = win ? await dialog.showSaveDialog(win, dialogOptions) : await dialog.showSaveDialog(dialogOptions)
    if (result.canceled || !result.filePath) return null
    const { printHtmlToPdf } = await import('../export-pdf')
    await writeFile(result.filePath, await printHtmlToPdf(options.html, { cssPageSize: options.cssPageSize === true }))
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

/**
 * "Export logs": write a debug zip to the Downloads folder and show it in the
 * file manager. Shared by the Output panel button and Help → Export Logs.
 */
export interface DiagnosticsEnv {
  getLogFilePath?(): string | undefined
  isDebugMode: boolean
  logger?: { info?: (...args: unknown[]) => void }
}

export async function exportLogs(env: DiagnosticsEnv): Promise<import('@nexgile/shared/protocol').ExportLogsResult> {
  const [{ app, shell }, diagnostics, { getWorkspaces }, { loadWorkspaceSources }, { getUpdateInfo }, { getAppVersion }] = await Promise.all([
    import('electron'),
    import('../diagnostics'),
    import('@nexgile/shared/config'),
    import('@nexgile/shared/sources'),
    import('../auto-update'),
    import('@nexgile/shared/version'),
  ])
  const mainLogFile = env.getLogFilePath?.()
  const systemInfo = diagnostics.buildSystemInfo({
    appVersion: getAppVersion(),
    versions: process.versions,
    isPackaged: app.isPackaged,
    isDebugMode: env.isDebugMode,
    locale: app.getLocale(),
    updateInfo: getUpdateInfo(),
    workspaces: getWorkspaces().map(ws => ({ id: ws.id, name: ws.name, rootPath: ws.rootPath })),
    loadSources: (rootPath) => loadWorkspaceSources(rootPath) as unknown as Array<{ config: Record<string, unknown> }>,
  })
  const result = diagnostics.writeDebugZip(diagnostics.resolveExportFolder(userFolderPath(app, 'downloads'), userHomePath(app)), {
    groups: diagnostics.collectLogGroups(mainLogFile),
    systemInfo,
  })
  env.logger?.info?.(`[diagnostics] Exported logs to ${result.path} (${result.files.length} files, ${result.bytes} bytes)`)
  if (process.env.NEXGILE_E2E !== '1') shell.showItemInFolder(result.path)
  return result
}

/** Open a log folder in the file manager: `nexgile` = <config>/logs (default), `app` = main.log's folder. */
export async function openLogsFolder(env: DiagnosticsEnv, which: 'app' | 'nexgile' = 'nexgile'): Promise<string> {
  const [{ shell }, { mkdirSync }, diagnostics] = await Promise.all([import('electron'), import('fs'), import('../diagnostics')])
  const info = diagnostics.getLogsInfo(env.getLogFilePath?.())
  const folder = which === 'app' && info.appLogsFolder ? info.appLogsFolder : info.logsFolder
  mkdirSync(folder, { recursive: true })
  if (process.env.NEXGILE_E2E !== '1') {
    const error = await shell.openPath(folder)
    if (error) throw new Error(error)
  }
  return folder
}
