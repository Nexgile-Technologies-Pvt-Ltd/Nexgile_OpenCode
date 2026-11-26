import { BrowserWindow, clipboard, shell, nativeTheme, Menu, app } from 'electron'
import { i18n } from '@nexgile/shared/i18n'
import { windowLog } from './logger'
import { buildContextMenuTemplate } from './context-menu'
import { randomUUID } from 'node:crypto'
import { SESSION_POPUP_ARG } from '../shared/session-popup'
import { attachSessionPopup, sessionPopupOptions } from './session-popup'
import { applyDefaultZoom, registerWindowZoom } from './zoom'
import { join, resolve, sep } from 'path'
import { existsSync } from 'fs'
import { release } from 'os'
import { fileURLToPath } from 'url'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { classifyExternalUrl, formatBlockedUrlError } from '@nexgile/shared/utils/url-safety'
import { RPC_CHANNELS, type WindowCloseRequestSource } from '../shared/types'
import type { SavedWindow } from './window-state'
import { TITLE_BAR_OVERLAY_HEIGHT } from '../shared/window-chrome'
import { shouldRecoverRendererLoad } from './renderer-load-recovery'
import {
  ARTIFACT_WINDOW_SIZE,
  artifactWindowQuery,
  artifactWindowTitle,
  type ArtifactWindowTarget,
} from '../shared/artifact-window'

// Vite dev server URL for hot reload
const VITE_DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL

/** First Windows build (11 22H2) on which Electron applies `backgroundMaterial`. */
const WINDOWS_BACKGROUND_MATERIAL_MIN_BUILD = 22621

/**
 * Mica behind the window on Windows 11 22H2+, else none. Electron ignores `backgroundMaterial` on
 * older builds (Windows 10, Windows 11 21H2) but still makes the web contents transparent, so
 * asking for it there would leave the translucent canvas over nothing.
 */
function getWindowsBackgroundMaterial(): 'mica' | undefined {
  if (process.platform !== 'win32') return undefined

  // os.release() returns "10.0.xxxxx" where xxxxx is the build number
  const buildNumber = parseInt(release().split('.')[2] || '0', 10)

  if (buildNumber >= WINDOWS_BACKGROUND_MATERIAL_MIN_BUILD) {
    windowLog.info('Windows build ' + buildNumber + ': using Mica')
    return 'mica'
  }

  windowLog.info('Windows build ' + buildNumber + ': no background material (needs ' + WINDOWS_BACKGROUND_MATERIAL_MIN_BUILD + '+)')
  return undefined
}


interface ManagedWindow {
  window: BrowserWindow
  workspaceId: string
}

export interface CreateWindowOptions {
  /** The workspace to open (empty string for onboarding) */
  workspaceId: string
  /** Whether to open in focused mode (smaller window, no sidebars) */
  focused?: boolean
  /** Deep link URL to navigate to after window loads (without ?window= param) */
  initialDeepLink?: string
  /** Full URL to restore from saved state (preserves route/query params) */
  restoreUrl?: string
  /**
   * Open in browser: the window shows only this creation, in its browser view
   * (`shared/artifact-window.ts`). Such a window is not restored at the next launch.
   */
  artifactWindow?: ArtifactWindowTarget & { name?: string }
}

/** A browser-view window's creation, and the name its title shows */
interface ArtifactWindowEntry extends ArtifactWindowTarget {
  name?: string
}

export class WindowManager {
  private windows: Map<number, ManagedWindow> = new Map()  // webContents.id → ManagedWindow
  private focusedModeWindows: Set<number> = new Set()  // webContents.id of windows in focused mode
  private artifactWindows: Map<number, ArtifactWindowEntry> = new Map()  // webContents.id → the creation a browser-view window shows
  private pendingCloseTimeouts: Map<number, NodeJS.Timeout> = new Map()  // Fallback timeouts for window close
  private eventSink: ((channel: string, target: import('@nexgile/shared/protocol').PushTarget, ...args: any[]) => void) | null = null
  private clientResolver: ((wcId: number) => string | undefined) | null = null
  private keyboardCloseIntents: Set<number> = new Set()  // webContents.id flagged by Cmd/Ctrl+W before close
  private keyboardCloseIntentTimeouts: Map<number, NodeJS.Timeout> = new Map()  // Auto-clear stale keyboard-close intents
  private isAppQuitting = false  // Skip layered close interception during app quit
  private onLastWindowClosed: (() => void) | null = null

  setOnLastWindowClosed(callback: () => void): void {
    this.onLastWindowClosed = callback
  }

  /**
   * Set the event sink and client resolver for pushing events via the RPC server
   * instead of webContents.send. Called after server creation.
   */
  setRpcEventSink(
    sink: (channel: string, target: import('@nexgile/shared/protocol').PushTarget, ...args: any[]) => void,
    resolver: (wcId: number) => string | undefined
  ): void {
    this.eventSink = sink
    this.clientResolver = resolver
  }

  /** Return current RPC event sink, if transport has been initialized. */
  getRpcEventSink(): ((channel: string, target: import('@nexgile/shared/protocol').PushTarget, ...args: any[]) => void) | null {
    return this.eventSink
  }

  /** Resolve a window's current clientId from transport handshake state. */
  getClientIdForWindow(webContentsId: number): string | undefined {
    return this.clientResolver?.(webContentsId)
  }

  /** Push an event to a specific window via the RPC event sink. Falls back to webContents.send. */
  private pushToWindow(window: BrowserWindow, channel: string, ...args: any[]): void {
    if (this.eventSink && this.clientResolver) {
      const clientId = this.clientResolver(window.webContents.id)
      if (clientId) {
        this.eventSink(channel, { to: 'client', clientId }, ...args)
        return
      }
    }
    // Fallback: direct webContents.send (used before WS handshake completes)
    if (!window.isDestroyed() && !window.webContents.isDestroyed() && window.webContents.mainFrame) {
      window.webContents.send(channel, ...args)
    }
  }

  private isRendererAppUrl(url: string): boolean {
    if (VITE_DEV_SERVER_URL) {
      try {
        const parsed = new URL(url)
        const devServer = new URL(VITE_DEV_SERVER_URL)
        if (parsed.origin === devServer.origin) return true
      } catch {
        // Fall through to file:// handling below.
      }
    }

    try {
      const parsed = new URL(url)
      if (parsed.protocol !== 'file:') return false

      const filePath = resolve(fileURLToPath(parsed))
      const rendererRoot = resolve(join(__dirname, 'renderer'))
      return filePath === join(rendererRoot, 'index.html') || filePath.startsWith(rendererRoot + sep)
    } catch {
      return false
    }
  }

  private openExternalFromRenderer(url: string, context: string, sourceWindow?: BrowserWindow): void {
    const classification = classifyExternalUrl(url)

    if (classification.kind === 'dangerous') {
      windowLog.warn(`[url-safety] Blocked ${context}: ${formatBlockedUrlError(classification)} url=${url}`)
      return
    }

    if (classification.kind === 'internal-deeplink') {
      if (!sourceWindow) {
        windowLog.warn(`[url-safety] Blocked ${context}: internal deep link has no target window url=${url}`)
        return
      }

      void import('./deep-link').then(async ({ handleDeepLink }) => {
        const result = await handleDeepLink(
          url,
          this,
          this.eventSink ?? undefined,
          this.clientResolver ?? undefined,
          this.clientResolver?.(sourceWindow.webContents.id),
        )
        if (!result.success) {
          windowLog.warn(`[url-safety] Blocked ${context}: unsupported internal deep link url=${url} error=${result.error ?? 'unknown'}`)
        }
      }).catch((error) => {
        windowLog.warn(`[url-safety] Failed to route internal deep link from ${context}: ${error instanceof Error ? error.message : String(error)}`)
      })
      return
    }

    void shell.openExternal(url).catch((error) => {
      windowLog.warn(`[url-safety] Failed to open external URL from ${context}: ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  /**
   * Apply the window-title policy across all managed windows:
   *   1 window  → app name ("Craft Agents") on the lone window
   *   ≥2 windows → workspace name on each window, app-name fallback when the
   *                workspace can't be resolved (e.g. onboarding window).
   *
   * Called after createWindow() registers a new window and after the closed
   * handler removes one, so titles always reflect the current window count.
   * Renderer-driven page-title-updated events are suppressed in createWindow
   * so these setTitle() calls aren't clobbered by the static <title> tag.
   */
  private refreshWindowTitles(): void {
    const defaultTitle = app.getName()
    const showWorkspaceName = this.windows.size > 1
    for (const { window, workspaceId } of this.windows.values()) {
      if (window.isDestroyed()) continue
      // A creation's browser-view window is named after the creation
      const artifact = this.artifactWindows.get(window.webContents.id)
      if (artifact) {
        window.setTitle(artifactWindowTitle(artifact.name, defaultTitle))
        continue
      }
      let title = defaultTitle
      if (showWorkspaceName && workspaceId) {
        try {
          const ws = getWorkspaceByNameOrId(workspaceId)
          if (ws?.name) title = ws.name
        } catch (err) {
          windowLog.warn('refreshWindowTitles: workspace lookup failed', { workspaceId, err })
        }
      }
      window.setTitle(title)
    }
  }

  /**
   * Create a new window for a workspace
   * @param options - Window creation options
   */
  createWindow(options: CreateWindowOptions): BrowserWindow {
    const { workspaceId, focused = false, initialDeepLink, restoreUrl, artifactWindow } = options

    // Load platform-specific app icon
    // In packaged app, resources are at dist/resources/ (same level as __dirname)
    // In dev, resources are at ../resources/ (sibling of dist/)
    const getIconPath = () => {
      const iconName = process.platform === 'darwin' ? 'icon.icns'
        : process.platform === 'win32' ? 'icon.ico'
        : 'icon.png'
      return [
        join(__dirname, 'resources', iconName),
        join(__dirname, '../resources', iconName),
      ].find(p => existsSync(p)) ?? join(__dirname, '../resources', iconName)
    }

    const iconPath = getIconPath()
    const iconExists = existsSync(iconPath)

    if (!iconExists) {
      windowLog.warn('App icon not found at:', iconPath)
    }

    // Use smaller window size for focused mode (single session view)
    // A creation's browser view opens wide enough for its Desktop width
    const windowWidth = artifactWindow ? ARTIFACT_WINDOW_SIZE.width : focused ? 900 : 1400
    const windowHeight = artifactWindow ? ARTIFACT_WINDOW_SIZE.height : focused ? 700 : 900

    // Platform-specific window options
    const isMac = process.platform === 'darwin'
    const isWindows = process.platform === 'win32'
    const windowsBackgroundMaterial = getWindowsBackgroundMaterial()
    const windowVibrancy = isMac ? 'under-window' : windowsBackgroundMaterial
    const popupName = `session-header-${randomUUID()}`

    const window = new BrowserWindow({
      width: windowWidth,
      height: windowHeight,
      // A browser view can be narrowed to look at a page the way a phone shows it
      minWidth: artifactWindow ? 480 : 800,
      minHeight: artifactWindow ? 400 : 600,
      show: false, // Don't show until ready-to-show event (faster perceived startup)
      title: '',
      icon: iconExists ? iconPath : undefined,
      // macOS-specific: hidden title bar with inset traffic lights
      ...(isMac && {
        titleBarStyle: 'hiddenInset',
        trafficLightPosition: { x: 18, y: 16 },
        vibrancy: 'under-window',
        visualEffectState: 'active',
      }),
      // Windows: hidden title bar — the panel headers act as the title bar and Windows draws its
      // caption buttons over them (the renderer recolors them to follow the app theme).
      // Mica on Windows 11 22H2+
      ...(isWindows && {
        titleBarStyle: 'hidden',
        titleBarOverlay: {
          color: nativeTheme.shouldUseDarkColors ? '#29292b' : '#fcfdfe',
          symbolColor: nativeTheme.shouldUseDarkColors ? '#f0f0f2' : '#1a1c1e',
          height: TITLE_BAR_OVERLAY_HEIGHT,
        },
        autoHideMenuBar: true, // Menu is null on Windows, this is just for safety
        // Note: Don't use transparent:true with backgroundMaterial - it hides the window frame
        ...(windowsBackgroundMaterial && {
          backgroundMaterial: windowsBackgroundMaterial,
        }),
      }),
      // Linux: use native frame
      ...(!isMac && !isWindows && {
        frame: true,
        autoHideMenuBar: true,
      }),
      webPreferences: {
        preload: join(__dirname, 'bootstrap-preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        // Sandboxed renderer (issue #9): the preload gets only Electron's sandbox
        // modules; shell actions and OAuth callback servers go through
        // main/preload-bridge.ts.
        sandbox: true,
        webviewTag: false, // Browser integration uses WebContentsView, not <webview>
        // Tell the renderer which native material sits behind the window (ThemeContext data-vibrancy)
        additionalArguments: [SESSION_POPUP_ARG + popupName, ...(windowVibrancy ? [`--craft-window-vibrancy=${windowVibrancy}`] : [])],
      }
    })

    // Show window when first paint is ready (faster perceived startup)
    window.once('ready-to-show', () => {
      window.show()
    })

    // Chromium resets zoom when a load commits, so the default zoom goes on after each load
    window.webContents.on('did-finish-load', () => applyDefaultZoom(window.webContents))
    registerWindowZoom(window.webContents)

    // Open external links in default browser, but never hand known-dangerous
    // schemes directly to shell.openExternal. Markdown normal-clicks go through
    // OPEN_URL; middle-clicks/window.open/top-navigation land here.
    window.webContents.setWindowOpenHandler((details) => {
      if (details.url === 'about:blank' && details.frameName.startsWith(popupName + ':') && this.isRendererAppUrl(window.webContents.getURL())) {
        return { action: 'allow', overrideBrowserWindowOptions: sessionPopupOptions(window) }
      }
      this.openExternalFromRenderer(details.url, 'window-open', window)
      return { action: 'deny' }
    })
    window.webContents.on('did-create-window', (popup, details) => {
      if (details.frameName.startsWith(popupName + ':')) attachSessionPopup(window, popup, details.frameName)
    })

    // Handle external navigation attempts from renderer WebContents
    window.webContents.on('will-navigate', (event, url) => {
      // Allow only the actual app shell (file:// in prod, Vite dev server in dev).
      // Any other navigation is treated as an external URL and goes through the
      // same URL-safety classifier used by OPEN_URL.
      if (this.isRendererAppUrl(url)) return

      event.preventDefault()
      this.openExternalFromRenderer(url, 'will-navigate', window)
    })

    // Right-click menu in every build: spelling, Copy Link, edit actions (+ Inspect in dev)
    window.webContents.on('context-menu', (_event, params) => {
      const template = buildContextMenuTemplate(params, {
        t: key => i18n.t(key),
        replaceMisspelling: suggestion => window.webContents.replaceMisspelling(suggestion),
        learnSpelling: word => window.webContents.session.addWordToSpellCheckerDictionary(word),
        copyText: text => clipboard.writeText(text),
        inspectElement: app.isPackaged ? undefined : (x, y) => window.webContents.inspectElement(x, y),
      })
      if (template.length > 0) Menu.buildFromTemplate(template).popup({ window })
    })

    // The renderer's index.html ships with `<title>Craft Agents</title>`, so
    // without this Electron auto-syncs every window's title back to that on
    // load — clobbering the workspace-name policy applied below. Suppress the
    // default sync so setTitle() calls from refreshWindowTitles() stick.
    window.on('page-title-updated', (event) => {
      event.preventDefault()
    })

    // Store the window mapping BEFORE loadURL — bootstrap preload uses
    // __get-workspace-id (via sendSync) which reads this map during eval.
    const webContentsId = window.webContents.id
    this.windows.set(webContentsId, { window, workspaceId })

    // Apply window-title policy now that the map size reflects this window —
    // covers both the new window and any existing windows that should switch
    // from app name → workspace name as the count crosses 1 → 2.
    this.refreshWindowTitles()

    // Track focused mode state for persistence
    if (focused) {
      this.focusedModeWindows.add(webContentsId)
    }
    if (artifactWindow) {
      this.artifactWindows.set(webContentsId, { ...artifactWindow })
      this.refreshWindowTitles()
    }

    // Load the renderer - use restoreUrl if provided, otherwise build from options
    if (restoreUrl) {
      // Restore from saved URL - need to adapt for dev vs prod
      if (VITE_DEV_SERVER_URL) {
        // In dev mode, replace the base URL but keep the path and query
        try {
          const savedUrl = new URL(restoreUrl)
          const devUrl = new URL(VITE_DEV_SERVER_URL)
          // Preserve pathname and search from saved URL, use dev server host
          devUrl.pathname = savedUrl.pathname
          devUrl.search = savedUrl.search
          window.loadURL(devUrl.toString())
        } catch {
          // Fallback if URL parsing fails
          windowLog.warn('Failed to parse restoreUrl, using default:', restoreUrl)
          const params = new URLSearchParams({ workspaceId, ...(focused && { focused: 'true' }) }).toString()
          window.loadURL(`${VITE_DEV_SERVER_URL}?${params}`)
        }
      } else {
        // In prod, always extract query params and load from current __dirname.
        // Never load file:// URLs directly — the path may be stale (e.g. Linux AppImage
        // mounts to a different /tmp dir on each launch). See #13.
        try {
          const savedUrl = new URL(restoreUrl)
          const query: Record<string, string> = {}
          savedUrl.searchParams.forEach((value, key) => { query[key] = value })
          window.loadFile(join(__dirname, 'renderer/index.html'), { query })
        } catch {
          window.loadFile(join(__dirname, 'renderer/index.html'), { query: { workspaceId } })
        }
      }
    } else {
      // Build URL from options
      const query: Record<string, string> = artifactWindow ? artifactWindowQuery(workspaceId, artifactWindow) : { workspaceId }
      if (focused && !artifactWindow) {
        query.focused = 'true' // Open in focused mode (no sidebars)
      }

      if (VITE_DEV_SERVER_URL) {
        const params = new URLSearchParams(query).toString()
        window.loadURL(`${VITE_DEV_SERVER_URL}?${params}`)
      } else {
        window.loadFile(join(__dirname, 'renderer/index.html'), { query })
      }
    }

    // Fallback: if the renderer fails to load (e.g. stale path, disk error),
    // recover gracefully by loading the default state instead of showing a white screen. See #13.
    // In dev mode, retry the Vite dev server (it may not be ready yet) instead of falling back
    // to file:// which doesn't exist during development.
    let failLoadRetries = 0
    window.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      // A frame inside the window (an artifact's sandbox) or an aborted load is not the app failing to load
      if (!shouldRecoverRendererLoad(errorCode, isMainFrame)) {
        windowLog.info('Load did not finish (no recovery):', errorCode, errorDescription, isMainFrame ? 'window' : 'frame', validatedURL.slice(0, 80))
        return
      }
      windowLog.warn('Failed to load renderer:', errorCode, errorDescription)
      // A creation's browser view reloads as that browser view, never as an app window
      const artifact = this.artifactWindows.get(webContentsId)
      const recoveryQuery = artifact ? artifactWindowQuery(workspaceId, artifact) : { workspaceId }
      if (VITE_DEV_SERVER_URL && failLoadRetries < 5) {
        failLoadRetries++
        windowLog.info(`Retrying Vite dev server (attempt ${failLoadRetries}/5)...`)
        setTimeout(() => {
          const params = new URLSearchParams(recoveryQuery).toString()
          window.loadURL(`${VITE_DEV_SERVER_URL}?${params}`)
        }, 1000)
      } else {
        window.loadFile(join(__dirname, 'renderer/index.html'), { query: recoveryQuery })
      }
    })

    // If an initial deep link was provided, the new window's renderer takes it once it listens
    if (initialDeepLink) {
      // Import dynamically to avoid a circular dependency
      void import('./deep-link').then(({ parseDeepLink, deliverDeepLinkNavigation }) => {
        const target = parseDeepLink(initialDeepLink)
        if (!target || (!target.view && !target.action) || window.isDestroyed()) return
        const navigation = { view: target.view, action: target.action, actionParams: target.actionParams }
        deliverDeepLinkNavigation(window.webContents, navigation, () => {
          this.pushToWindow(window, RPC_CHANNELS.deeplink.NAVIGATE, navigation)
        })
      })
    }

    // Listen for system theme changes and notify this window's renderer
    const themeHandler = () => {
      this.pushToWindow(window, RPC_CHANNELS.theme.SYSTEM_CHANGED, nativeTheme.shouldUseDarkColors)
    }
    nativeTheme.on('updated', themeHandler)

    // Handle focus/blur to broadcast window focus state
    window.on('focus', () => {
      this.pushToWindow(window, RPC_CHANNELS.window.FOCUS_STATE, true)
    })
    window.on('blur', () => {
      this.pushToWindow(window, RPC_CHANNELS.window.FOCUS_STATE, false)
    })

    // Detect Cmd/Ctrl+W before close events so renderer can distinguish close source.
    // Intent is short-lived to avoid stale classification.
    window.webContents.on('before-input-event', (_event, input) => {
      if (!input || input.type !== 'keyDown') return
      const key = input.key?.toLowerCase?.()
      if (key !== 'w') return

      const isCloseShortcut = process.platform === 'darwin'
        ? !!input.meta
        : !!input.control

      if (!isCloseShortcut) return

      const wcId = window.webContents.id
      this.keyboardCloseIntents.add(wcId)
      const existingTimeout = this.keyboardCloseIntentTimeouts.get(wcId)
      if (existingTimeout) clearTimeout(existingTimeout)

      this.keyboardCloseIntentTimeouts.set(wcId, setTimeout(() => {
        this.keyboardCloseIntentTimeouts.delete(wcId)
        this.keyboardCloseIntents.delete(wcId)
      }, 500))
    })

    // Handle window close request (traffic-light button, menu close, Cmd/Ctrl+W)
    // and send source metadata so renderer can decide layered dismiss vs direct close.
    window.on('close', (event) => {
      // During app quit, bypass layered close behavior and allow native close flow.
      // This preserves expected Cmd+Q semantics (quit app instead of closing overlays/panels first).
      if (this.isAppQuitting) {
        return
      }

      // Check if renderer is ready (mainFrame exists) - if not, allow close directly
      if (!window.webContents.isDestroyed() && window.webContents.mainFrame) {
        event.preventDefault()
        const wcId = window.webContents.id
        let source: WindowCloseRequestSource = 'window-button'
        if (this.keyboardCloseIntents.has(wcId)) {
          source = 'keyboard-shortcut'
          this.keyboardCloseIntents.delete(wcId)
          const keyboardIntentTimeout = this.keyboardCloseIntentTimeouts.get(wcId)
          if (keyboardIntentTimeout) {
            clearTimeout(keyboardIntentTimeout)
            this.keyboardCloseIntentTimeouts.delete(wcId)
          }
        }

        // Send close request to renderer - it will either close a modal/panel or confirm close.
        this.pushToWindow(window, RPC_CHANNELS.window.CLOSE_REQUESTED, { source })

        // Fallback timeout: if IPC fails (e.g., on Hyprland/Wayland), force close after 3s.
        // Reset timeout on each attempt so active users closing modals aren't interrupted.
        const existingTimeout = this.pendingCloseTimeouts.get(wcId)
        if (existingTimeout) clearTimeout(existingTimeout)

        this.pendingCloseTimeouts.set(wcId, setTimeout(() => {
          this.pendingCloseTimeouts.delete(wcId)
          if (!window.isDestroyed()) window.destroy()
        }, 3000))
      }
      // If renderer not ready, allow default close behavior
    })

    // Handle window closed - clean up theme listener and internal state
    window.on('closed', () => {
      // Clean up any pending close timeout to prevent memory leaks
      const timeout = this.pendingCloseTimeouts.get(webContentsId)
      if (timeout) {
        clearTimeout(timeout)
        this.pendingCloseTimeouts.delete(webContentsId)
      }

      // Clean up short-lived keyboard-close intent tracking.
      const keyboardIntentTimeout = this.keyboardCloseIntentTimeouts.get(webContentsId)
      if (keyboardIntentTimeout) {
        clearTimeout(keyboardIntentTimeout)
        this.keyboardCloseIntentTimeouts.delete(webContentsId)
      }
      this.keyboardCloseIntents.delete(webContentsId)

      nativeTheme.removeListener('updated', themeHandler)
      this.windows.delete(webContentsId)
      this.focusedModeWindows.delete(webContentsId)
      this.artifactWindows.delete(webContentsId)
      // Re-apply window-title policy — surviving windows revert from workspace
      // name back to app name when the count drops from 2 → 1.
      this.refreshWindowTitles()
      windowLog.info(`Window closed for workspace ${workspaceId}`)
      // Hidden browser/utility windows can prevent Electron's window-all-closed
      // event. Apply the background preference after workspace windows close and
      // after their browser panes have detached in other closed listeners.
      queueMicrotask(() => {
        if (this.windows.size === 0 && !this.isAppQuitting) this.onLastWindowClosed?.()
      })
    })

    windowLog.info(`Created window for workspace ${workspaceId} (focused: ${focused})`)
    return window
  }

  /**
   * Get window by webContents.id (used by IPC handlers instead of BrowserWindow.fromId)
   */
  getWindowByWebContentsId(wcId: number): BrowserWindow | null {
    const managed = this.windows.get(wcId)
    return managed?.window ?? null
  }

  /**
   * Get window by workspace ID (returns first match - for backwards compatibility)
   */
  getWindowByWorkspace(workspaceId: string): BrowserWindow | null {
    for (const managed of this.windows.values()) {
      if (managed.workspaceId === workspaceId && !managed.window.isDestroyed()) {
        return managed.window
      }
    }
    return null
  }

  /**
   * Get ALL windows for a workspace (main window + tab content windows)
   * Used for broadcasting events to all windows showing the same workspace
   */
  getAllWindowsForWorkspace(workspaceId: string): BrowserWindow[] {
    const windows: BrowserWindow[] = []
    for (const managed of this.windows.values()) {
      if (managed.workspaceId === workspaceId && !managed.window.isDestroyed()) {
        windows.push(managed.window)
      }
    }
    // Debug: log registered workspaces when lookup fails
    if (windows.length === 0 && this.windows.size > 0) {
      const registered = Array.from(this.windows.values()).map(m => m.workspaceId)
      windowLog.warn(`No windows for workspace '${workspaceId}', have: [${registered.join(', ')}]`)
    }
    return windows
  }

  /**
   * Get workspace ID for a window (by webContents.id)
   */
  getWorkspaceForWindow(webContentsId: number): string | null {
    const managed = this.windows.get(webContentsId)
    return managed?.workspaceId ?? null
  }

  /**
   * Mark whether the app is in quit flow.
   * When true, window close events bypass layered close interception.
   */
  setAppQuitting(isQuitting: boolean): void {
    this.isAppQuitting = isQuitting
  }

  /**
   * Close window by webContents.id (triggers close event which may be intercepted)
   */
  closeWindow(webContentsId: number): void {
    const managed = this.windows.get(webContentsId)
    if (managed && !managed.window.isDestroyed()) {
      managed.window.close()
    }
  }

  /**
   * Force close window by webContents.id (bypasses close event interception).
   * Used when renderer confirms the close action (no modals to close).
   */
  forceCloseWindow(webContentsId: number): void {
    // Clear any pending close timeout since renderer confirmed
    const timeout = this.pendingCloseTimeouts.get(webContentsId)
    if (timeout) {
      clearTimeout(timeout)
      this.pendingCloseTimeouts.delete(webContentsId)
    }

    const managed = this.windows.get(webContentsId)
    if (managed && !managed.window.isDestroyed()) {
      // Remove close listener temporarily to avoid infinite loop,
      // then destroy the window directly
      managed.window.destroy()
    }
  }

  /**
   * Cancel a pending close request (renderer handled it by closing a modal/panel).
   * Clears the fallback timeout so the window stays open.
   */
  cancelPendingClose(webContentsId: number): void {
    const timeout = this.pendingCloseTimeouts.get(webContentsId)
    if (timeout) {
      clearTimeout(timeout)
      this.pendingCloseTimeouts.delete(webContentsId)
    }
  }

  /**
   * Close window for a specific workspace
   */
  closeWindowForWorkspace(workspaceId: string): void {
    const window = this.getWindowByWorkspace(workspaceId)
    if (window && !window.isDestroyed()) {
      window.close()
    }
  }

  /**
   * Update the workspace ID for an existing window (for in-window switching)
   * @param webContentsId - The webContents.id of the window
   * @param workspaceId - The new workspace ID
   * @returns true if window was found and updated, false otherwise
   */
  updateWindowWorkspace(webContentsId: number, workspaceId: string): boolean {
    const managed = this.windows.get(webContentsId)
    if (managed) {
      const oldWorkspaceId = managed.workspaceId
      managed.workspaceId = workspaceId
      // Re-apply window-title policy so in-window workspace switches update
      // the titlebar immediately (relevant when ≥2 windows are open).
      this.refreshWindowTitles()
      windowLog.info(`Updated window ${webContentsId} from workspace ${oldWorkspaceId} to ${workspaceId}`)
      return true
    }
    // Window not found - log for debugging
    windowLog.warn(`Cannot update workspace for unknown window ${webContentsId}, registered: [${Array.from(this.windows.keys()).join(', ')}]`)
    return false
  }

  /**
   * Register an existing window with a workspace ID
   * Used for re-registration when window mapping is lost (e.g., after refresh)
   * @param window - The BrowserWindow to register
   * @param workspaceId - The workspace ID to associate with
   */
  registerWindow(window: BrowserWindow, workspaceId: string): void {
    const webContentsId = window.webContents.id
    this.windows.set(webContentsId, { window, workspaceId })
    // Re-apply window-title policy after re-registration (e.g. post-refresh).
    this.refreshWindowTitles()
    windowLog.info(`Registered window ${webContentsId} for workspace ${workspaceId}`)
  }

  /**
   * Get all managed windows
   */
  getAllWindows(): ManagedWindow[] {
    return Array.from(this.windows.values()).filter(m => !m.window.isDestroyed())
  }

  /**
   * Focus existing window for workspace or create new one
   */
  focusOrCreateWindow(workspaceId: string): BrowserWindow {
    const existing = this.getWindowByWorkspace(workspaceId)
    if (existing) {
      if (existing.isMinimized()) {
        existing.restore()
      }
      existing.focus()
      return existing
    }
    return this.createWindow({ workspaceId })
  }

  /**
   * Get window states for persistence (includes bounds and focused mode)
   * Used by window-state.ts to save/restore windows
   */
  getWindowStates(): SavedWindow[] {
    // A creation's browser view is not reopened at the next launch (it is opened from the app)
    return this.getAllWindows().filter(managed => !this.artifactWindows.has(managed.window.webContents.id)).map(managed => {
      const webContentsId = managed.window.webContents.id
      const isFocused = this.focusedModeWindows.has(webContentsId)
      const url = managed.window.webContents.getURL()
      return {
        type: 'main' as const,
        workspaceId: managed.workspaceId,
        bounds: managed.window.getBounds(),
        ...(isFocused && { focused: true }),
        ...(url && { url }),
      }
    })
  }

  /**
   * The focused app window, else the first app window, never a creation's browser view (which
   * shows only its creation); a browser view only when no app window is open.
   */
  getLastActiveAppWindow(): BrowserWindow | null {
    const focused = this.getFocusedWindow()
    if (focused && !this.artifactWindows.has(focused.webContents.id)) return focused
    const app = this.getAllWindows().find(m => !this.artifactWindows.has(m.window.webContents.id))
    return app?.window ?? this.getLastActiveWindow()
  }

  /** The creation a window shows in its browser view, or null for an app window. */
  getArtifactWindowTarget(webContentsId: number): ArtifactWindowTarget | null {
    const entry = this.artifactWindows.get(webContentsId)
    return entry ? { artifactId: entry.artifactId, ...(entry.version ? { version: entry.version } : {}) } : null
  }

  /**
   * Open in browser: brings forward the window that already shows this creation (moved to the
   * version asked for), else opens one.
   */
  openArtifactWindow(workspaceId: string, target: ArtifactWindowTarget, name?: string): BrowserWindow {
    for (const [wcId, entry] of this.artifactWindows) {
      const managed = this.windows.get(wcId)
      if (!managed || managed.window.isDestroyed() || managed.workspaceId !== workspaceId || entry.artifactId !== target.artifactId) continue
      const window = managed.window
      if (name && name !== entry.name) {
        entry.name = name
        this.refreshWindowTitles()
      }
      if (entry.version !== target.version) {
        entry.version = target.version
        this.loadRenderer(window, artifactWindowQuery(workspaceId, target))
      }
      if (window.isMinimized()) window.restore()
      window.show()
      window.focus()
      return window
    }
    return this.createWindow({ workspaceId, artifactWindow: { ...target, ...(name ? { name } : {}) } })
  }

  /**
   * From a creation's browser view: shows `route` (a chat, the gallery…) in an app window of the
   * same workspace, never in a browser view. With none open, a new app window shows it.
   */
  showInMainWindow(fromWebContentsId: number, route: string): BrowserWindow | null {
    const workspaceId = this.getWorkspaceForWindow(fromWebContentsId)
    if (!workspaceId || typeof route !== 'string' || !route) return null
    const candidates = this.getAllWindows().filter(m => m.workspaceId === workspaceId && !this.artifactWindows.has(m.window.webContents.id))
    const navigation = { view: route }
    if (candidates.length === 0) {
      const created = this.createWindow({ workspaceId })
      void import('./deep-link').then(({ deliverDeepLinkNavigation }) => {
        if (created.isDestroyed()) return
        deliverDeepLinkNavigation(created.webContents, navigation, () => this.pushToWindow(created, RPC_CHANNELS.deeplink.NAVIGATE, navigation))
      })
      return created
    }
    const window = candidates[0]!.window
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
    void import('./deep-link').then(({ deliverDeepLinkNavigation }) => {
      if (window.isDestroyed()) return
      deliverDeepLinkNavigation(window.webContents, navigation, () => this.pushToWindow(window, RPC_CHANNELS.deeplink.NAVIGATE, navigation))
    })
    return window
  }

  /** Loads the renderer with `query`, from the dev server or the built files. */
  private loadRenderer(window: BrowserWindow, query: Record<string, string>): void {
    if (VITE_DEV_SERVER_URL) {
      void window.loadURL(`${VITE_DEV_SERVER_URL}?${new URLSearchParams(query).toString()}`)
    } else {
      void window.loadFile(join(__dirname, 'renderer/index.html'), { query })
    }
  }

  /**
   * Check if any windows are open
   */
  hasWindows(): boolean {
    return this.getAllWindows().length > 0
  }

  /**
   * Get the currently focused window
   */
  getFocusedWindow(): BrowserWindow | null {
    const focused = BrowserWindow.getFocusedWindow()
    if (focused && !focused.isDestroyed()) {
      return focused
    }
    return null
  }

  /**
   * Get the last active window (most recently used)
   * Falls back to any available window if none focused
   */
  getLastActiveWindow(): BrowserWindow | null {
    // First try focused window
    const focused = this.getFocusedWindow()
    if (focused) {
      return focused
    }

    // Fall back to any available window
    const allWindows = this.getAllWindows()
    if (allWindows.length > 0) {
      return allWindows[0].window
    }

    return null
  }

  /**
   * Show or hide macOS traffic light buttons (close/minimize/maximize).
   * Used to hide them when fullscreen overlays are open to prevent accidental clicks.
   * No-op on non-macOS platforms.
   */
  setTrafficLightsVisible(webContentsId: number, visible: boolean): void {
    if (process.platform !== 'darwin') return

    const managed = this.windows.get(webContentsId)
    if (managed && !managed.window.isDestroyed()) {
      managed.window.setWindowButtonVisibility(visible)
      // Re-apply custom traffic light position after showing buttons
      // setWindowButtonVisibility can reset position to default, so we need
      // to restore the custom position using the modern setWindowButtonPosition API
      if (visible) {
        managed.window.setWindowButtonPosition({ x: 18, y: 19 })
      }
    }
  }
}
