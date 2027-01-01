/**
 * Deep Link Handler
 *
 * Parses nexgilecode:// URLs and routes to appropriate actions.
 *
 * URL Formats (workspace is optional - uses active window if omitted):
 *
 * Compound format (hierarchical navigation):
 *   nexgilecode://allSessions[/session/{sessionId}]            - Session list (all sessions)
 *   nexgilecode://flagged[/session/{sessionId}]             - Session list (flagged filter)
 *   nexgilecode://state/{stateId}[/session/{sessionId}]     - Session list (state filter)
 *   nexgilecode://sources[/source/{sourceSlug}]          - Sources list
 *   nexgilecode://settings[/{subpage}]                   - Settings (general, shortcuts, preferences)
 *   and every other page of `APP_VIEW_PREFIXES` (projects, automations, hooks, …)
 *
 * Action format:
 *   nexgilecode://action/{actionName}[/{id}][?params]
 *   nexgilecode://workspace/{workspaceId}/action/{actionName}[?params]
 *
 * Actions (the renderer does only what `allowedLinkAction` lets a link do; anybody can write one):
 *   new-chat                  - Create new chat, optional ?input=text&name=name
 *                               The text waits in the message box: a link never sends it
 *   flag-session/{id}         - Flag session
 *   unflag-session/{id}       - Unflag session
 *   install-mcp               - Ask to install an MCP server (?name=&config=); also written as
 *                               nexgilecode://mcp/install?name=...&config=... (#69)
 *
 * A chat of the cloud (CLI-6), only as a question (`BringChatDialog`):
 *   cloud-chat/{organisation}/{workspace}/{chat}?at={the cloud's address}
 *
 * Wake links (THR-20):
 *   threads/wake?workspace=&project=&task=&token=[&text=]   - Run a project's scheduled task (no window opens)
 *
 * Examples:
 *   nexgilecode://allSessions                               (all sessions view)
 *   nexgilecode://allSessions/session/abc123                (specific session)
 *   nexgilecode://settings/shortcuts                     (shortcuts page)
 *   nexgilecode://sources/source/github                  (github source info)
 *   nexgilecode://action/new-chat                        (uses active window)
 *   nexgilecode://workspace/ws123/allSessions/session/abc123   (targets specific workspace)
 */

import type { BrowserWindow } from 'electron'
import { mainLog } from './logger'
import type { WindowManager } from './window-manager'
import { RPC_CHANNELS, type DeepLinkNavigation } from '@nexgile/app-ui/shared/types'
import type { EventSink } from '@nexgile/server-core/transport'
import { isAppViewPrefix } from '@nexgile/shared/utils/app-link'
import { BRING_CHAT_ACTION, CLOUD_CHAT_LINK } from '@nexgile/shared/chat-moves/to-computer'

/** Deep link action of nexgilecode://mcp/install links (the renderer opens the install dialog). */
export const MCP_INSTALL_ACTION = 'install-mcp'

/**
 * ART-41: a shared artifact file the system opened with the app (`open-file`, or a path on the
 * command line). Only the main process sends it: a link naming it is refused, so a web page cannot
 * make the app open a file.
 */
export const OPEN_SHARED_ARTIFACT_ACTION = 'open-shared-artifact'

/** Whether a command-line argument or opened path is a shared artifact file. */
export function isSharedArtifactPath(value: string): boolean {
  return /\.nexgile-artifact$/i.test(value) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(value)
}

export interface DeepLinkTarget {
  /** Workspace ID - undefined means use active window */
  workspaceId?: string
  /** Compound route format (e.g., 'allSessions/session/abc123', 'settings/shortcuts') */
  view?: string
  /** Action route (e.g., 'new-chat', 'delete-session') */
  action?: string
  actionParams?: Record<string, string>
  /** Window mode - if set, opens in a new window instead of navigating in existing */
  windowMode?: 'focused' | 'full'
  /** Right sidebar param (e.g., 'files/path/to/file', 'history') */
  rightSidebar?: string
}

export interface DeepLinkResult {
  success: boolean
  error?: string
  windowId?: number
}

/**
 * Parse window mode from URL search params
 */
function parseWindowMode(parsed: URL): 'focused' | 'full' | undefined {
  const windowParam = parsed.searchParams.get('window')
  if (windowParam === 'focused' || windowParam === 'full') {
    return windowParam
  }
  return undefined
}

/**
 * Parse right sidebar param from URL search params
 */
function parseRightSidebar(parsed: URL): string | undefined {
  return parsed.searchParams.get('sidebar') || undefined
}

/**
 * Parse a deep link URL into structured target
 */
export function parseDeepLink(url: string): DeepLinkTarget | null {
  const target = parseDeepLinkTarget(url)
  // ART-41: only the main process opens a shared artifact file, never a link
  return target?.action === OPEN_SHARED_ARTIFACT_ACTION ? null : target
}

function parseDeepLinkTarget(url: string): DeepLinkTarget | null {
  try {
    const parsed = new URL(url)

    if (parsed.protocol !== 'nexgilecode:') {
      return null
    }

    // For custom protocols, the hostname contains the first path segment
    // e.g., nexgilecode://workspace/ws123 → hostname='workspace', pathname='/ws123'
    // e.g., nexgilecode://allSessions/chat/abc → hostname='allSessions', pathname='/chat/abc'
    const host = parsed.hostname
    const pathParts = parsed.pathname.split('/').filter(Boolean)
    const windowMode = parseWindowMode(parsed)
    const rightSidebar = parseRightSidebar(parsed)

    // nexgilecode://auth-callback?... (OAuth callbacks - return null to let existing handler process)
    if (host === 'auth-callback') {
      return null
    }

    // nexgilecode://allSessions/..., nexgilecode://settings/..., etc. (compound routes)
    if (isAppViewPrefix(host)) {
      // Reconstruct the full compound route from host + pathname
      const viewRoute = pathParts.length > 0 ? `${host}/${pathParts.join('/')}` : host
      return {
        workspaceId: undefined,
        view: viewRoute,
        windowMode,
        rightSidebar,
      }
    }

    // nexgilecode://workspace/{workspaceId}/... (with workspace targeting)
    if (host === 'workspace') {
      const workspaceId = pathParts[0]
      if (!workspaceId) return null

      const result: DeepLinkTarget = { workspaceId, windowMode, rightSidebar }

      // Check what type of route follows the workspace ID
      const routeType = pathParts[1]

      // Parse compound routes: /workspace/{id}/{compoundRoute}
      // e.g., /workspace/ws123/allSessions/session/abc123
      if (isAppViewPrefix(routeType)) {
        const viewRoute = pathParts.slice(1).join('/')
        result.view = viewRoute
        return result
      }

      // Parse /action/{actionName}/...
      if (routeType === 'action') {
        result.action = pathParts[2]
        result.actionParams = {}
        // Handle path-based ID (e.g., /action/delete-session/{sessionId})
        if (pathParts[3]) {
          result.actionParams.id = pathParts[3]
        }
        parsed.searchParams.forEach((value, key) => {
          // Skip the window and sidebar params - they're handled separately
          if (key !== 'window' && key !== 'sidebar') {
            result.actionParams![key] = value
          }
        })
        return result
      }

      return result
    }

    // nexgilecode://mcp/install?name=...&config=... (#69): install an MCP server after the user
    // confirms it. The renderer shows the confirmation; nothing is written before that.
    if (host === 'mcp' && pathParts[0] === 'install') {
      const actionParams: Record<string, string> = {}
      for (const key of ['name', 'config']) {
        const value = parsed.searchParams.get(key)
        if (value !== null) actionParams[key] = value
      }
      return { workspaceId: undefined, action: MCP_INSTALL_ACTION, actionParams, windowMode, rightSidebar }
    }

    // nexgilecode://cloud-chat/<organisation>/<workspace>/<chat>?at=… (CLI-6): the window asks; nothing is brought before that
    if (host === CLOUD_CHAT_LINK) {
      const [organisation, workspace, chat] = pathParts.map(decodeURIComponent)
      const actionParams = Object.fromEntries(Object.entries({ organisation, workspace, chat, at: parsed.searchParams.get('at') ?? undefined }).filter((entry): entry is [string, string] => entry[1] !== undefined))
      return { workspaceId: undefined, action: BRING_CHAT_ACTION, actionParams, windowMode, rightSidebar }
    }

    // nexgilecode://action/... (no workspace - uses active window)
    if (host === 'action') {
      const result: DeepLinkTarget = {
        workspaceId: undefined,
        action: pathParts[0],
        actionParams: {},
        windowMode,
        rightSidebar,
      }

      if (pathParts[1]) {
        result.actionParams!.id = pathParts[1]
      }

      parsed.searchParams.forEach((value, key) => {
        // Skip the window and sidebar params - they're handled separately
        if (key !== 'window' && key !== 'sidebar') {
          result.actionParams![key] = value
        }
      })

      return result
    }

    return null
  } catch (error) {
    mainLog.error('[DeepLink] Failed to parse URL:', url, error)
    return null
  }
}

/**
 * Wait for window's renderer to signal ready
 */
// ---------------------------------------------------------------------------
// Delivery: a window's renderer says when it listens for deep links
// ---------------------------------------------------------------------------
//
// A link that launches the app (or opens a new window) arrives before the window's React app
// has subscribed to deeplink:navigate; sent then, it is lost (UI audit: a cold-launch MCP install
// link showed no dialog on a slower Windows machine). Each renderer reports when its listener is
// up (deeplink:listenerReady) and takes the links that waited for it.

/** webContents ids whose renderer listens for deep links right now. */
const listeningRenderers = new Set<number>()
/** Navigations waiting for a renderer to listen, by webContents id. */
const queuedNavigations = new Map<number, DeepLinkNavigation[]>()
/** webContents ids already watched for reloads. */
const watchedRenderers = new Set<number>()

interface DeepLinkWebContents {
  id: number
  on(event: 'did-start-navigation', listener: (details: { isMainFrame: boolean; isSameDocument: boolean }) => void): unknown
  once(event: 'destroyed', listener: () => void): unknown
}

function watchRenderer(webContents: DeepLinkWebContents): void {
  if (watchedRenderers.has(webContents.id)) return
  watchedRenderers.add(webContents.id)
  const id = webContents.id
  // A reload replaces the React app: it is not listening until it says so again
  webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) listeningRenderers.delete(id)
  })
  webContents.once('destroyed', () => {
    listeningRenderers.delete(id)
    queuedNavigations.delete(id)
    watchedRenderers.delete(id)
  })
}

/**
 * The renderer of `webContents` listens for deep links: returns (and forgets) the navigations
 * that waited for it. Later ones are sent to it directly.
 */
export function rendererListensForDeepLinks(webContents: DeepLinkWebContents): DeepLinkNavigation[] {
  watchRenderer(webContents)
  listeningRenderers.add(webContents.id)
  const queued = queuedNavigations.get(webContents.id) ?? []
  queuedNavigations.delete(webContents.id)
  if (queued.length > 0) mainLog.info('[DeepLink] Delivering links that waited for the window:', queued.length)
  return queued
}

/**
 * Sends `navigation` to the window's renderer now if it listens (`send`), else keeps it until
 * the renderer says it listens.
 */
export function deliverDeepLinkNavigation(webContents: DeepLinkWebContents, navigation: DeepLinkNavigation, send: () => void): void {
  watchRenderer(webContents)
  if (listeningRenderers.has(webContents.id)) {
    send()
    return
  }
  mainLog.info('[DeepLink] Window not listening yet; link waits for it')
  queuedNavigations.set(webContents.id, [...(queuedNavigations.get(webContents.id) ?? []), navigation])
}

/**
 * ART-41: a shared artifact file the system opened with the app goes to the focused (else the
 * last active) window, which opens it into its workspace; it waits for a window that is not
 * listening yet. Returns false when there is no window.
 */
export function openSharedArtifactFile(
  path: string,
  windowManager: WindowManager,
  sink?: EventSink,
  resolveClientId?: (webContentsId: number) => string | undefined,
): boolean {
  const window = windowManager.getFocusedWindow() ?? windowManager.getLastActiveWindow()
  if (!window || window.isDestroyed()) return false
  if (window.isMinimized()) window.restore()
  window.focus()
  const navigation: DeepLinkNavigation = { action: OPEN_SHARED_ARTIFACT_ACTION, actionParams: { path } }
  deliverDeepLinkNavigation(window.webContents, navigation, () => {
    const clientId = resolveClientId?.(window.webContents.id)
    if (sink && clientId) sink(RPC_CHANNELS.deeplink.NAVIGATE, { to: 'client', clientId }, navigation)
  })
  return true
}

/** Test helper: forget every renderer's state. */
export function resetDeepLinkDelivery(): void {
  listeningRenderers.clear()
  queuedNavigations.clear()
  watchedRenderers.clear()
}

/**
 * Build a deep link URL without the window query parameter
 */
function buildDeepLinkWithoutWindowParam(url: string): string {
  const parsed = new URL(url)
  parsed.searchParams.delete('window')
  return parsed.toString()
}

/**
 * Handle a deep link by navigating to the target
 */
export async function handleDeepLink(
  url: string,
  windowManager: WindowManager,
  sink?: EventSink,
  resolveClientId?: (webContentsId: number) => string | undefined,
  preferredClientId?: string,
  /** The app's own page asks (the browser's new-tab page), not a link (`DeepLinkNavigation.fromApp`). */
  fromApp = false,
): Promise<DeepLinkResult> {
  // THR-20: a scheduled task's wake link (`nexgilecode://threads/wake?...`) runs the task in the
  // background: no window opens or takes focus, and why a link did nothing goes to the log.
  if (/^[a-z][a-z0-9+.-]*:\/\/threads\/wake(\?|$)/i.test(url.trim())) {
    const { acceptThreadsWakeLink } = await import('@nexgile/server-core/handlers/rpc/threads')
    const result = await acceptThreadsWakeLink(url)
    if (!result.ok) mainLog.warn('[DeepLink] Wake link did nothing:', result.reason)
    return result.ok ? { success: true } : { success: false, error: result.reason }
  }

  const target = parseDeepLink(url)

  if (!target) {
    // Return success for null targets (like auth-callback) - they're handled elsewhere
    if (url.includes('auth-callback')) {
      return { success: true }
    }
    return { success: false, error: 'Invalid deep link URL' }
  }

  mainLog.info('[DeepLink] Handling:', target)

  // If windowMode is set, create a new window instead of navigating in existing
  if (target.windowMode) {
    mainLog.info('[DeepLink] windowMode detected:', target.windowMode)
    // Get workspaceId from target or from current window
    let wsId = target.workspaceId
    if (!wsId) {
      const focusedWindow = windowManager.getFocusedWindow()
      mainLog.info('[DeepLink] focusedWindow:', focusedWindow?.id)
      if (focusedWindow) {
        wsId = windowManager.getWorkspaceForWindow(focusedWindow.webContents.id) ?? undefined
        mainLog.info('[DeepLink] wsId from focused window:', wsId)
      }
      if (!wsId) {
        const allWindows = windowManager.getAllWindows()
        mainLog.info('[DeepLink] allWindows count:', allWindows.length)
        if (allWindows.length > 0) {
          wsId = allWindows[0].workspaceId
          mainLog.info('[DeepLink] wsId from first window:', wsId)
        }
      }
    }

    if (!wsId) {
      mainLog.error('[DeepLink] No workspace available for new window')
      return { success: false, error: 'No workspace available for new window' }
    }

    // Build URL without window param for navigation inside the new window
    const navUrl = buildDeepLinkWithoutWindowParam(url)
    mainLog.info('[DeepLink] Creating new window with navUrl:', navUrl)

    const window = windowManager.createWindow({
      workspaceId: wsId,
      focused: target.windowMode === 'focused',
      initialDeepLink: navUrl,
    })
    mainLog.info('[DeepLink] Window created:', window.webContents.id)

    return { success: true, windowId: window.webContents.id }
  }

  // 1. Get target window (existing behavior for non-window-mode links)
  let window: BrowserWindow | null = null

  if (target.workspaceId) {
    // Workspace specified - focus or create window for that workspace
    window = windowManager.focusOrCreateWindow(target.workspaceId)
  } else {
    // No workspace - use focused window or last active
    window = windowManager.getFocusedWindow() ?? windowManager.getLastActiveWindow()

    if (!window) {
      // No windows at all - can't navigate without a workspace
      return { success: false, error: 'No active window to navigate' }
    }

    // Focus the window
    if (window.isMinimized()) {
      window.restore()
    }
    window.focus()
  }

  // 2. Send the navigation to the window's renderer, or keep it until the renderer listens
  if (target.view || target.action) {
    const navigation: DeepLinkNavigation = {
      view: target.view,
      action: target.action,
      actionParams: target.actionParams,
      ...(fromApp ? { fromApp } : {}),
    }
    const targetWindow = window
    deliverDeepLinkNavigation(targetWindow.webContents, navigation, () => {
      const wsId = target.workspaceId ?? windowManager.getWorkspaceForWindow(targetWindow.webContents.id)
      const resolvedClientId = resolveClientId?.(targetWindow.webContents.id)

      // Prefer the resolved target window client. Only use preferredClientId as
      // fallback when no resolver was provided (legacy call sites).
      const clientId = resolvedClientId ?? (!resolveClientId ? preferredClientId : undefined)

      if (sink && clientId) {
        sink(RPC_CHANNELS.deeplink.NAVIGATE, { to: 'client', clientId }, navigation)
      } else if (sink && wsId) {
        sink(RPC_CHANNELS.deeplink.NAVIGATE, { to: 'workspace', workspaceId: wsId }, navigation)
      }
    })
  }

  return { success: true, windowId: window.isDestroyed() ? -1 : window.webContents.id }
}
