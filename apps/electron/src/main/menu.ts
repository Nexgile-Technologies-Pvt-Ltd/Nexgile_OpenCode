import { Menu, app, shell, BrowserWindow, ipcMain } from 'electron'
import type { BrowserPanelMenuAction } from '@nexgile/app-ui/shared/types'
import { i18n } from '@nexgile/shared/i18n'
import { RPC_CHANNELS, type BroadcastEventMap } from '@nexgile/app-ui/shared/types'
import { EDIT_MENU, VIEW_MENU, WINDOW_MENU } from '@nexgile/app-ui/shared/menu-schema'
import type { MenuItem } from '@nexgile/app-ui/shared/menu-schema'
import type { WindowManager } from './window-manager'
import type { EventSink } from '@nexgile/server-core/transport'
import { mainLog, isDebugMode } from './logger'
import { resetZoomOfFocusedWindow } from './zoom'
import { GET_HELP_PAGE, getDocPageUrl, getDocPath, getDocsIndexPath, getDocsIndexUrl } from '@nexgile/shared/docs'
import { existsSync } from 'fs'
import { getKeybindingsState } from './keybindings'
import { toElectronAccelerator } from '@nexgile/shared/keybindings'

type ClientResolver = (webContentsId: number) => string | undefined

/**
 * Accelerator shown for a registry action: the user's keybindings.json override when there is one
 * (undefined when they removed the shortcut), otherwise the built-in default. These items use
 * registerAccelerator: false, so this only keeps the menu's labels in step with the real keys.
 */
function actionAccelerator(actionId: string | undefined, fallback: string): string | undefined {
  if (!actionId) return fallback || undefined
  const overrides = getKeybindingsState().overrides
  if (!(actionId in overrides)) return fallback || undefined
  const hotkey = overrides[actionId]
  return hotkey ? toElectronAccelerator(hotkey, process.platform === 'darwin') : undefined
}

// Store references for rebuilding menu
let cachedWindowManager: WindowManager | null = null
let cachedEventSink: EventSink | null = null
let cachedClientResolver: ClientResolver | null = null

/**
 * Creates and sets the application menu for macOS.
 * Includes only relevant items for the Craft Agents app.
 *
 * Call rebuildMenu() when update state changes to refresh the menu.
 */
export function createApplicationMenu(windowManager: WindowManager, sink?: EventSink, resolver?: ClientResolver): void {
  cachedWindowManager = windowManager
  cachedEventSink = sink ?? null
  cachedClientResolver = resolver ?? null
  rebuildMenu()
}

/** Native menus draw above the browser's child views without moving the page. */
export function registerBrowserPanelMenu(windows: WindowManager): void {
  ipcMain.handle('browser:panel-menu', (event, x: number, y: number, hasTab: boolean, hasUrl: boolean) => {
    const host = windows.getWindowByWebContentsId(event.sender.id)
    if (!host || event.senderFrame !== event.sender.mainFrame || !Number.isFinite(x) || !Number.isFinite(y)) return null
    const zoom = event.sender.getZoomFactor()
    return new Promise<BrowserPanelMenuAction | null>(resolve => {
      const item = (action: BrowserPanelMenuAction, enabled: boolean) => ({
        label: i18n.t(`browser.${action}`), enabled, click: () => resolve(action),
      })
      const menu = Menu.buildFromTemplate([
        item('reload', hasTab), item('copyLink', hasUrl), item('openExternal', hasUrl), item('importCookies', true),
      ])
      menu.popup({ window: host, x: Math.round(x * zoom), y: Math.round(y * zoom),
        callback: () => setImmediate(() => resolve(null)),
      })
    })
  })
}

/**
 * Set the event sink and client resolver after server creation.
 * Called separately from createApplicationMenu since the server may not exist at menu init time.
 */
export function setMenuEventSink(sink: EventSink, resolver: ClientResolver): void {
  cachedEventSink = sink
  cachedClientResolver = resolver
}

/**
 * Rebuilds the application menu with current update state.
 * Call this when update availability changes.
 *
 * On Windows/Linux: Menu is hidden - all functionality is in the Craft logo menu.
 * On macOS: Native menu is required by Apple guidelines, so we keep it synced.
 */
export async function rebuildMenu(): Promise<void> {
  if (!cachedWindowManager) return

  const windowManager = cachedWindowManager
  const isMac = process.platform === 'darwin'

  // On Windows/Linux, hide the native menu entirely
  // Users access menu via the Craft logo dropdown in the app
  if (!isMac) {
    Menu.setApplicationMenu(null)
    return
  }

  // Get current update state
  const { getUpdateInfo, getUpdateChannelInfo, installUpdate, checkForUpdates } = await import('./auto-update')
  const updateInfo = getUpdateInfo()
  const updateReady = updateInfo.available && updateInfo.downloadState === 'ready'

  // Build the update menu item based on state; none where the organization installs the versions itself
  const updateMenuItem: Electron.MenuItemConstructorOptions = updateReady
    ? {
        label: i18n.t("menu.installUpdateVersion", { version: updateInfo.latestVersion }),
        click: async () => {
          await installUpdate()
        }
      }
    : {
        label: i18n.t("menu.checkForUpdatesEllipsis"),
        click: async () => {
          await checkForUpdates({ autoDownload: true })
        }
      }

  const template: Electron.MenuItemConstructorOptions[] = [
    // App menu (macOS only)
    ...(isMac ? [{
      label: 'Nexgile Code',
      submenu: [
        { role: 'about' as const, label: i18n.t('menu.aboutCraftAgents') },
        ...(getUpdateChannelInfo().updatesOff ? [] : [updateMenuItem]),
        { type: 'separator' as const },
        {
          label: i18n.t("menu.settings"),
          accelerator: actionAccelerator('app.settings', 'CmdOrCtrl+,'),
          registerAccelerator: false,  // Action registry handles the keyboard shortcut
          click: () => sendToRenderer(RPC_CHANNELS.menu.OPEN_SETTINGS)
        },
        { type: 'separator' as const },
        { role: 'hide' as const, label: i18n.t('menu.hideCraftAgents') },
        { role: 'hideOthers' as const },
        { role: 'unhide' as const },
        { type: 'separator' as const },
        quitMenuItem(),
      ]
    }] : []),

    // File menu
    {
      label: i18n.t("menu.file"),
      submenu: [
        {
          label: i18n.t("menu.newChat"),
          accelerator: actionAccelerator('app.newChat', 'CmdOrCtrl+N'),
          registerAccelerator: false,  // Action registry handles the keyboard shortcut
          click: () => sendToRenderer(RPC_CHANNELS.menu.NEW_CHAT)
        },
        {
          label: i18n.t("menu.newWindow"),
          accelerator: actionAccelerator('app.newWindow', 'CmdOrCtrl+Shift+N'),
          registerAccelerator: false,  // Action registry handles the keyboard shortcut
          click: () => {
            const focused = BrowserWindow.getFocusedWindow()
            if (focused) {
              const workspaceId = windowManager.getWorkspaceForWindow(focused.webContents.id)
              if (workspaceId) {
                windowManager.createWindow({ workspaceId })
              }
            }
          }
        },
        { type: 'separator' as const },
        // ART-41: a .nexgile-artifact file someone sent
        {
          label: i18n.t("menu.openSharedArtifact"),
          click: () => sendToRenderer(RPC_CHANNELS.menu.OPEN_SHARED_ARTIFACT)
        },
        { type: 'separator' as const },
        isMac ? { role: 'close' as const } : { role: 'quit' as const }
      ]
    },

    // Edit menu (from shared schema)
    {
      label: i18n.t(EDIT_MENU.labelKey),
      submenu: EDIT_MENU.items.map(toElectronMenuItem),
    },

    // View menu (from shared schema + dev-only items)
    {
      label: i18n.t(VIEW_MENU.labelKey),
      submenu: [
        ...VIEW_MENU.items.map(toElectronMenuItem),
        // Dev tools — available in dev mode or when started with --debug
        ...(!app.isPackaged || isDebugMode ? [
          { type: 'separator' as const },
          ...(!app.isPackaged ? [
            {
              label: i18n.t("menu.reload"),
              accelerator: 'CmdOrCtrl+R',
              click: (_menuItem: Electron.MenuItem, window: Electron.BaseWindow | undefined) => {
                const browserWindow = window instanceof BrowserWindow ? window : BrowserWindow.getFocusedWindow()
                if (!browserWindow) return
                const views = browserWindow.getBrowserViews()
                if (views.length > 0) {
                  views[0].webContents.reload()
                } else {
                  browserWindow.webContents.reload()
                }
              }
            },
            {
              label: i18n.t("menu.forceReload"),
              accelerator: 'CmdOrCtrl+Shift+R',
              click: (_menuItem: Electron.MenuItem, window: Electron.BaseWindow | undefined) => {
                const browserWindow = window instanceof BrowserWindow ? window : BrowserWindow.getFocusedWindow()
                if (!browserWindow) return
                const views = browserWindow.getBrowserViews()
                if (views.length > 0) {
                  views[0].webContents.reloadIgnoringCache()
                } else {
                  browserWindow.webContents.reloadIgnoringCache()
                }
              }
            },
          ] : []),
          { role: 'toggleDevTools' as const },
        ] : [])
      ]
    },

    // Window menu (from shared schema + macOS-specific items). `role: 'window'` makes it the macOS
    // Windows menu, so AppKit appends the open windows itself (key window checked, minimized ones
    // marked, titles kept current). Windows that aren't app windows (the in-app browser and its
    // popups) opt out with `excludedFromShownWindowsMenu`.
    {
      label: i18n.t(WINDOW_MENU.labelKey),
      role: 'window' as const,
      submenu: [
        ...WINDOW_MENU.items.map(toElectronMenuItem),
        ...(isMac ? [
          { type: 'separator' as const },
          { role: 'front' as const }
        ] : [])
      ]
    },

    // Debug menu (development only)
    ...(!app.isPackaged ? [{
      label: i18n.t("menu.debug"),
      submenu: [
        {
          label: i18n.t("menu.checkForUpdates"),
          click: async () => {
            const { checkForUpdates } = await import('./auto-update')
            const info = await checkForUpdates({ autoDownload: true })
            mainLog.info('[debug-menu] Update check result:', info)
          }
        },
        {
          label: i18n.t("menu.installUpdate"),
          click: async () => {
            const { installUpdate } = await import('./auto-update')
            try {
              await installUpdate()
            } catch (err) {
              mainLog.error('[debug-menu] Install failed:', err)
            }
          }
        },
        { type: 'separator' as const },
        {
          label: i18n.t("menu.resetToDefaults"),
          click: async () => {
            const { dialog } = await import('electron')
            await dialog.showMessageBox({
              type: 'info',
              message: i18n.t("menu.resetToDefaultsTitle"),
              detail: i18n.t("menu.resetToDefaultsDetail"),
              buttons: [i18n.t("common.ok")]
            })
          }
        }
      ]
    }] : []),

    // Help menu
    {
      label: i18n.t("menu.help"),
      submenu: [
        {
          label: i18n.t("menu.helpAndDocs"),
          click: () => openDocsHome()
        },
        {
          // How to report a problem, with the support and security contacts (DSK-09)
          label: i18n.t("menu.getHelp"),
          click: () => openBundledDoc(getDocPath(`${GET_HELP_PAGE}.md`), getDocPageUrl(GET_HELP_PAGE))
        },
        {
          label: i18n.t("menu.keyboardShortcuts"),
          accelerator: actionAccelerator('app.keyboardShortcuts', 'CmdOrCtrl+/'),
          registerAccelerator: false,  // Action registry handles the keyboard shortcut
          click: () => sendToRenderer(RPC_CHANNELS.menu.KEYBOARD_SHORTCUTS)
        },
        { type: 'separator' as const },
        {
          label: i18n.t("menu.output"),
          accelerator: 'CmdOrCtrl+Shift+U',
          registerAccelerator: false,  // Action registry handles the keyboard shortcut
          click: () => sendToRenderer(RPC_CHANNELS.menu.OPEN_OUTPUT)
        },
        {
          label: i18n.t("menu.openLogsFolder"),
          click: async () => {
            const { openLogsFolder } = await import('./handlers/system')
            const { getLogFilePath } = await import('./logger')
            await openLogsFolder({ getLogFilePath, isDebugMode }).catch(err => mainLog.error('[menu] Open logs folder failed:', err))
          }
        },
        {
          label: i18n.t("menu.exportLogs"),
          click: async () => {
            const { exportLogs } = await import('./handlers/system')
            const { getLogFilePath } = await import('./logger')
            await exportLogs({ getLogFilePath, isDebugMode, logger: mainLog }).catch(async (err) => {
              mainLog.error('[menu] Export logs failed:', err)
              // Say so: on success the zip is shown in its folder, a failure must not pass silently
              const { dialog } = await import('electron')
              await dialog.showMessageBox({
                type: 'error',
                message: i18n.t('settings.output.exportFailed'),
                detail: err instanceof Error ? err.message : String(err),
              })
            })
          }
        },
        { role: 'toggleDevTools' as const, label: i18n.t("menu.toggleDevTools") },
      ]
    }
  ]

  const menu = Menu.buildFromTemplate(template)
  Menu.setApplicationMenu(menu)
}

/**
 * App > Quit. Unlike the other items, the quit role registers its own Cmd+Q, so a rebound or
 * removed app.quit shortcut has to change (or switch off) the role's accelerator too.
 */
function quitMenuItem(): Electron.MenuItemConstructorOptions {
  const item: Electron.MenuItemConstructorOptions = { role: 'quit', label: i18n.t('menu.quitCraftAgents') }
  const overrides = getKeybindingsState().overrides
  if (!('app.quit' in overrides)) return item
  const accelerator = actionAccelerator('app.quit', 'CmdOrCtrl+Q')
  return accelerator ? { ...item, accelerator } : { ...item, registerAccelerator: false }
}

/** Menu channels that are main→renderer push events in BroadcastEventMap */
type MenuBroadcastChannel = Extract<keyof BroadcastEventMap, `menu:${string}`>

/**
 * Help > Documentation: show the bundled docs home in the focused window. Falls back to the
 * online Nexgile docs when there is no window to show it in or the bundled page is missing.
 */
function openDocsHome(): void {
  openBundledDoc(getDocsIndexPath(), getDocsIndexUrl())
}

/**
 * Show a bundled docs page in the focused window, or open its online copy when there is no window to show it in
 * or the bundled page is missing (Help > Documentation, Help > Get Help).
 */
function openBundledDoc(filePath: string, onlineUrl: string): void {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const clientId = win && !win.isDestroyed() && cachedClientResolver
    ? cachedClientResolver(win.webContents.id)
    : undefined
  if (cachedEventSink && clientId && existsSync(filePath)) {
    win!.focus()
    cachedEventSink(RPC_CHANNELS.docs.OPEN, { to: 'client', clientId }, { filePath })
    return
  }
  void shell.openExternal(onlineUrl)
}

/**
 * Sends an event to the focused renderer window via the RPC event sink.
 */
function sendToRenderer(channel: MenuBroadcastChannel): void {
  if (!cachedEventSink || !cachedClientResolver) return
  const win = BrowserWindow.getFocusedWindow()
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
    const clientId = cachedClientResolver(win.webContents.id)
    if (clientId) {
      cachedEventSink(channel, { to: 'client', clientId })
    }
  }
}

/**
 * Converts a MenuItem from the shared schema to Electron MenuItemConstructorOptions.
 */
function toElectronMenuItem(item: MenuItem): Electron.MenuItemConstructorOptions {
  if (item.type === 'separator') {
    return { type: 'separator' }
  }

  if (item.type === 'role') {
    // The resetZoom role goes to 100%; Reset Zoom returns to the default zoom (Settings → Appearance)
    if (item.role === 'resetZoom') {
      return { label: i18n.t(item.labelKey), accelerator: 'CmdOrCtrl+0', click: resetZoomOfFocusedWindow }
    }
    // Use Electron's built-in role - it handles accelerators automatically
    return { role: item.role as Electron.MenuItemConstructorOptions['role'] }
  }

  if (item.type === 'action') {
    return {
      label: i18n.t(item.labelKey),
      accelerator: actionAccelerator(item.actionId, item.shortcut),
      registerAccelerator: false,  // Action registry handles the keyboard shortcut
      click: () => sendToRenderer(item.ipcChannel as MenuBroadcastChannel),
    }
  }

  // Should never reach here
  return { type: 'separator' }
}
