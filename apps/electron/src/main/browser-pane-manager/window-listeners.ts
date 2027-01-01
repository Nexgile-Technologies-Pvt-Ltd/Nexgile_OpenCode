/**
 * Window and web-contents event listeners, and state snapshots.
 *
 * Part of BrowserPaneManager, split out of browser-pane-manager.ts (issue #90). Functions that take
 * `this: BrowserPaneManager` are the bodies of BrowserPaneManager methods; the class delegates to them.
 */

import { pageEditsAgain } from './page-edits'
import { mainLog } from '../logger'
import { browserMockedState } from '@nexgile/shared/protocol'
import type { BrowserInstanceInfo } from '@nexgile/app-ui/shared/types'
import {
  MAX_CONSOLE_LOG_ENTRIES,
  THEME_COLOR_SIGNAL_PREFIX,
  THEME_COLOR_NULL_SENTINEL,
  NEXGILE_DEEPLINK_SCHEME_PREFIX,
} from './constants'
import { originOf } from './sign-in-popups'
import { noteUserInput, takeOverOnTouch } from './takeover'
import { recordingInfo } from './recording'
import { pauseStateOf } from './pause'
import { pageCardState } from './page-cards'
import { signInInfo } from './sign-ins'
import { PAGE_SPEED_SCRIPT, consoleDiagnostic, notePageSpeedSignal } from './diagnostics'
import type { BrowserInstance, BrowserConsoleEntry } from './types'

/** How long after a window's last resize its views are laid out once more (see the resize listener) */
const RESIZE_SETTLE_MS = 150
import { setupEnvironmentNetwork } from './environment-network'
import type { BrowserPaneManager } from '../browser-pane-manager'
import { WORKFLOW_SIGNAL_PREFIX } from '../browser-workflow-recorder/capture-script'

export function isToolbarUiDocumentUrl(this: BrowserPaneManager, url: string): boolean {
  if (!url) return false
  if (url.startsWith('data:text/html')) return true

  try {
    const parsed = new URL(url)
    return parsed.pathname.toLowerCase().endsWith('/browser-toolbar.html')
  } catch {
    return /browser-toolbar\.html(?:$|[?#])/i.test(url)
  }
}

export function setupWindowListeners(this: BrowserPaneManager, instance: BrowserInstance): void {
  const pageWc = instance.pageView.webContents
  const toolbarWc = instance.toolbarView.webContents
  const overlayWc = instance.nativeOverlayView.webContents

  // The approved environment's sign-in challenge, certificates and proxy (BRW-12)
  setupEnvironmentNetwork.call(this, instance)

  instance.window.on('close', (event) => {
    const explicitDestroy = this.destroyingIds.has(instance.id)
    const interceptToHide = !explicitDestroy && instance.keepAliveOnWindowClose
    mainLog.info(`[browser-pane] window close requested id=${instance.id} explicitDestroy=${explicitDestroy} keepAlive=${instance.keepAliveOnWindowClose} interceptToHide=${interceptToHide}`)

    if (interceptToHide) {
      event.preventDefault()
      // Skip if a hide is already in flight — hide() guards against re-entry
      // itself, but bailing here also avoids redundant log noise during the
      // teardown race that triggered issue #695.
      if (!instance.isHiding) {
        this.hide(instance.id)
      }
    }
  })

  // Laid out again once the size has settled: maximized at 125% on Windows, the content area was
  // 815px high at every event (resize, move, maximize) and 816px a moment later, with no event for
  // that, so the page stopped a pixel short of the window's bottom edge.
  let settle: ReturnType<typeof setTimeout> | null = null
  instance.window.on('resize', () => {
    this.layoutAllViews(instance)
    if (settle) clearTimeout(settle)
    settle = setTimeout(() => {
      settle = null
      if (this.instances.get(instance.id) === instance && !instance.window.isDestroyed()) this.layoutAllViews(instance)
    }, RESIZE_SETTLE_MS)
  })

  toolbarWc.on('did-finish-load', () => {
    const loadedUrl = typeof toolbarWc.getURL === 'function' ? toolbarWc.getURL() : ''
    if (!this.isToolbarUiDocumentUrl(loadedUrl)) {
      mainLog.info(`[browser-pane] toolbar did-finish-load ignored id=${instance.id} url=${loadedUrl || 'unknown'}`)
      this.pushToolbarState(instance)
      return
    }

    this.markToolbarReady(instance, 'did-finish-load')
    this.pushToolbarState(instance)
  })

  toolbarWc.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) return
    mainLog.warn(`[browser-pane] toolbar did-fail-load id=${instance.id} code=${errorCode} url=${validatedURL} error=${errorDescription}`)
  })

  pageWc.on('did-start-loading', () => {
    instance.isLoading = true
    this.emitStateChange(instance)
    void this.pushToolbarState(instance)
  })

  pageWc.on('did-stop-loading', () => {
    instance.isLoading = false
    instance.canGoBack = pageWc.canGoBack()
    instance.canGoForward = pageWc.canGoForward()
    // Drain in-flight count — all pending requests are settled once loading stops
    this.inFlightRequestsByWebContentsId.set(pageWc.id, 0)
    this.lastNetworkActivityByWebContentsId.set(pageWc.id, Date.now())
    this.emitStateChange(instance)
    void this.pushToolbarState(instance)
    void this.extractThemeColor(instance)
    this.reapplyAgentControlVisual(instance)
  })

  // The page process went away (crashed, killed, out of memory): one of the agent's browser
  // sessions is lost with its pages, and the next call starts it over and is told so (BRW-02)
  pageWc.on('render-process-gone', (_event, details) => {
    if (details?.reason === 'clean-exit') return
    if (!instance.ownerSessionId || this.destroyingIds.has(instance.id) || !this.instances.has(instance.id)) return
    this.markBrowserSessionLost(instance, `the page process ${details?.reason ?? 'ended'}`)
  })

  // A page's beforeunload asks to stay: the "Leave this page?" card (BRW-11)
  pageWc.on('will-prevent-unload', (event) => this.handleWillPreventUnload(instance, event))

  pageWc.on('dom-ready', () => {
    // Page speed for the page-health line (BRW-06); never on the app's own empty page
    if (!instance.onInternalPage) void pageWc.executeJavaScript(PAGE_SPEED_SCRIPT).catch(() => {})
    this.installThemeObserver(instance)
    void this.extractThemeColor(instance)
    pageEditsAgain.call(this, instance)
  })

  pageWc.on('before-input-event', (_event, _input) => {
    if (instance.lockState.active && !instance.lockState.agentKeys) {
      _event.preventDefault()
    }
  })

  // While the user has the page (BRW-03), their input keeps a request that runs out theirs.
  // Touching an agent session's own browser window takes it over (BRW-13).
  pageWc.on('input-event', (_event, input) => {
    if (!instance.agentControl?.active) takeOverOnTouch.call(this, instance, input?.type)
    noteUserInput(instance)
  })
  // A press is not always reported as an input event: the mouse is seen before the page gets it
  pageWc.on('before-mouse-event', (_event, mouse) => {
    if (!instance.agentControl?.active) takeOverOnTouch.call(this, instance, mouse?.type)
  })

  toolbarWc.on('before-input-event', (event) => {
    if (instance.lockState.active) {
      event.preventDefault()
    }
  })

  // While the agent works, its overlay's shield takes the pointer: touching the session's own
  // browser window there takes it over (BRW-13)
  overlayWc.on('input-event', (_event, input) => {
    if (instance.agentControl?.active && !instance.toolbarMenuOverlayActive) takeOverOnTouch.call(this, instance, input?.type)
  })

  overlayWc.on('before-input-event', (event, input) => {
    if (!instance.toolbarMenuOverlayActive) return

    const inputType = input.type || ''
    if (inputType === 'mouseDown' || inputType === 'touchStart' || inputType === 'pointerDown') {
      event.preventDefault()
      this.forceCloseToolbarMenu(instance, 'overlay-tap')
    }
  })

  pageWc.on('did-start-navigation', (details, urlFromEvent, isInPlace, isMainFrame) => {
    const url = details?.url ?? urlFromEvent
    if (!(details?.isMainFrame ?? isMainFrame) || (details?.isSameDocument ?? isInPlace) || !url) return
    instance.onInternalPage = this.isBrowserEmptyStateUrl(url)
    instance.pendingNavigation = { origin: originOf(url), startedAt: Date.now() }
    // A file chooser or picker card belongs to the page that asked (BRW-11)
    this.dropPageCard(instance, 'navigated')
  })

  pageWc.on('did-navigate', (_event, urlFromEvent) => {
    const url = typeof pageWc.getURL === 'function' ? pageWc.getURL() : (urlFromEvent || instance.currentUrl)
    this.scopeLogsToCommittedPage(instance, url)
    const previousUrl = instance.currentUrl
    if (instance.inPageThemeTimer) {
      clearTimeout(instance.inPageThemeTimer)
      instance.inPageThemeTimer = null
    }
    instance.themeObserverToken = null
    instance.themeColor = null // reset for new page (batched with state push below)
    const normalized = this.normalizePageState(url, pageWc.getTitle())
    instance.currentUrl = normalized.url
    instance.title = normalized.title
    mainLog.info(`[browser-pane] did-navigate id=${instance.id} from=${previousUrl} to=${instance.currentUrl}`)
    instance.canGoBack = pageWc.canGoBack()
    instance.canGoForward = pageWc.canGoForward()
    // Drain in-flight count — prior page's requests are cancelled on navigation
    this.inFlightRequestsByWebContentsId.set(pageWc.id, 0)
    this.lastNetworkActivityByWebContentsId.set(pageWc.id, Date.now())
    this.emitStateChange(instance)
    void this.pushToolbarState(instance)
    this.scheduleEarlyThemeExtraction(instance, url)
    this.reapplyAgentControlVisual(instance)
    this.noteSignInPageCommitted(instance)
  })

  pageWc.on('did-redirect-navigation', (_event, url, isInPlace, isMainFrame) => {
    if (!isMainFrame) return
    mainLog.info(`[browser-pane] did-redirect-navigation id=${instance.id} url=${url} inPlace=${isInPlace}`)
  })

  pageWc.on('did-navigate-in-page', (_event, urlFromEvent) => {
    const url = typeof pageWc.getURL === 'function' ? pageWc.getURL() : (urlFromEvent || instance.currentUrl)
    const normalized = this.normalizePageState(url, instance.title)
    instance.currentUrl = normalized.url
    instance.title = normalized.title
    instance.canGoBack = pageWc.canGoBack()
    instance.canGoForward = pageWc.canGoForward()
    this.noteSignInPageCommitted(instance)

    void this.maybeHandleEmptyStateLaunch(instance, url).then((handled) => {
      if (handled) {
        this.emitStateChange(instance)
        void this.pushToolbarState(instance)
        return
      }

      // SPA route change — re-extract theme color (debounced)
      if (instance.inPageThemeTimer) clearTimeout(instance.inPageThemeTimer)
      instance.themeObserverToken = null
      instance.themeColor = null
      this.emitStateChange(instance)
      void this.pushToolbarState(instance)
      this.installThemeObserver(instance)
      instance.inPageThemeTimer = setTimeout(() => { void this.extractThemeColor(instance) }, 300)
      this.reapplyAgentControlVisual(instance)
    }).catch((error) => {
      mainLog.warn(`[browser-pane] empty-state launch handling failed id=${instance.id}: ${error instanceof Error ? error.message : String(error)}`)
    })
  })

  pageWc.on('page-title-updated', (_event, title) => {
    const normalized = this.normalizePageState(pageWc.getURL(), title)
    instance.title = normalized.title
    this.emitStateChange(instance)
    void this.pushToolbarState(instance)
  })

  pageWc.on('page-favicon-updated', (_event, favicons) => {
    // The app's windows show only https and data: images (their CSP keeps http images, such as
    // tracking pixels, out): a plain-http favicon (a local dev server) gets the generic icon
    // instead of a blocked request.
    instance.favicon = favicons.find(url => /^(https:|data:)/i.test(url)) ?? null
    this.emitStateChange(instance)
  })

  pageWc.on('did-change-theme-color', (_event, color) => {
    this.applyThemeColor(instance, color ?? null)
  })

  pageWc.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    mainLog.warn(`[browser-pane] did-fail-load id=${instance.id} code=${errorCode} url=${validatedURL} error=${errorDescription}`)
  })

  pageWc.on('console-message', (_event, level, message, line, sourceId) => {
    // The page-speed script's reports (BRW-06) are not the page's console
    if (notePageSpeedSignal(instance, pageWc.id, message)) return
    if (message.startsWith(THEME_COLOR_SIGNAL_PREFIX)) {
      const payload = message.slice(THEME_COLOR_SIGNAL_PREFIX.length)
      const delimiterIdx = payload.indexOf(':')
      if (delimiterIdx > 0) {
        const token = payload.slice(0, delimiterIdx)
        const value = payload.slice(delimiterIdx + 1).trim()
        if (token === instance.themeObserverToken) {
          if (value === THEME_COLOR_NULL_SENTINEL) {
            this.applyThemeColor(instance, null)
          } else if (value.length > 0) {
            this.applyThemeColor(instance, value)
          }
        }
      }
      return
    }

    // The workflow recorder's own reports (issue #76) are not the page's console
    if (message.startsWith(WORKFLOW_SIGNAL_PREFIX)) return
    if (instance.onInternalPage) return
    const mappedLevel: BrowserConsoleEntry['level'] = level >= 3 ? 'error' : level === 2 ? 'warn' : level === 1 ? 'info' : 'log'
    instance.consoleLogs.push({
      timestamp: Date.now(),
      level: mappedLevel,
      message,
    })
    if (instance.consoleLogs.length > MAX_CONSOLE_LOG_ENTRIES) {
      instance.consoleLogs.splice(0, instance.consoleLogs.length - MAX_CONSOLE_LOG_ENTRIES)
    }
    // An error or warning is one of the page's issues (BRW-06)
    const issue = consoleDiagnostic(level, message, { url: sourceId, line })
    if (issue) this.recordDiagnostic(instance, { ...issue, pageUrl: pageWc.getURL() || undefined })

    if (level >= 2) {
      mainLog.warn(`[browser-pane] console id=${instance.id} level=${level}: ${message}`)
    }
  })

  // Site allow-list / block-list (issue #16): explain a refused page load in place of the site.
  this.watchBlockedLoads(pageWc)

  pageWc.on('will-navigate', (event, url) => {
    if (url.startsWith(NEXGILE_DEEPLINK_SCHEME_PREFIX)) {
      event.preventDefault()
      void this.handleDeepLinkUrl(url)
    }
  })

  pageWc.on('did-create-window', (popupWindow, details) => {
    const popupUrl = details?.url || popupWindow.webContents.getURL?.() || 'about:blank'
    this.registerPopupWindow(instance, popupWindow, popupUrl)
  })

  pageWc.setWindowOpenHandler((details) => {
    mainLog.info(
      `[browser-pane] window-open requested id=${instance.id} url=${details.url} disposition=${details.disposition ?? 'unknown'} frameName=${details.frameName || 'none'}`,
    )

    if (details.url.startsWith(NEXGILE_DEEPLINK_SCHEME_PREFIX)) {
      void this.handleDeepLinkUrl(details.url)
      return { action: 'deny' }
    }

    let parsed: URL
    try {
      parsed = new URL(details.url)
    } catch {
      mainLog.warn(`[browser-pane] window-open denied id=${instance.id} reason=invalid_url url=${details.url}`)
      return { action: 'deny' }
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      mainLog.warn(`[browser-pane] window-open denied id=${instance.id} reason=unsupported_protocol protocol=${parsed.protocol} url=${details.url}`)
      return { action: 'deny' }
    }

    const openSignIn = this.findOpenSignInPopup(details.url, instance.id)
    if (openSignIn) {
      mainLog.info(`[browser-pane] window-open denied id=${instance.id} reason=sign_in_open_elsewhere owner=${openSignIn.ownerInstanceId} url=${details.url}`)
      this.recordPopupEvent(instance, { kind: 'joined', url: details.url, ownerInstanceId: openSignIn.ownerInstanceId })
      try {
        openSignIn.window.moveTop() // in front for the user, without stealing focus
      } catch {
        // closing
      }
      return { action: 'deny' }
    }

    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        width: 520,
        height: 720,
        minWidth: 420,
        minHeight: 520,
        show: true,
        autoHideMenuBar: true,
        parent: instance.window,
        modal: false,
        webPreferences: {
          partition: instance.partition,
          session: pageWc.session,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      },
    }
  })

  pageWc.on('focus', () => {
    this.interactedCallback?.(instance.id)
  })

  instance.window.on('focus', () => {
    this.interactedCallback?.(instance.id)
  })

  instance.window.on('show', () => {
    instance.isVisible = true
    this.emitStateChange(instance)
    this.reapplyAgentControlVisual(instance)
    this.pushToolbarState(instance)
    this.updateNativeOverlayState(instance)
    if (!instance.themeColor) {
      void this.extractThemeColor(instance)
    }
  })

  instance.window.on('hide', () => {
    instance.isVisible = false
    this.emitStateChange(instance)
    this.updateNativeOverlayState(instance)
  })

  instance.window.on('closed', () => {
    this.finalizeDestroyedInstance(instance, 'closed')
  })
}

function mayOpenAnySite(manager: BrowserPaneManager, instance: BrowserInstance): boolean {
  try {
    return manager.getProjectSitePolicy(manager.projectFolderFor(instance)).allow.some(p => p.hostMatch === 'any')
  } catch {
    return false
  }
}

export function toInfo(this: BrowserPaneManager, instance: BrowserInstance): BrowserInstanceInfo {
  return {
    id: instance.id,
    ...(instance.pageEditor?.summary && { pageEdits: instance.pageEditor.summary }),
    url: instance.currentUrl,
    title: instance.title,
    favicon: instance.favicon,
    isLoading: instance.isLoading,
    canGoBack: instance.canGoBack,
    canGoForward: instance.canGoForward,
    boundSessionId: instance.boundSessionId,
    ownerType: instance.ownerType,
    ownerSessionId: instance.ownerSessionId,
    isVisible: instance.isVisible,
    agentControlActive: !!instance.agentControl?.active,
    themeColor: instance.themeColor,
    workspaceId: instance.workspaceId,
    panelRequest: instance.panelRequest,
    // BRW-13: shown in a Browser panel now, and Bring back picked in its own window
    docked: !!instance.dock,
    bringBackRequest: instance.bringBackRequest,
    browserSession: instance.browserSession,
    // The issues list (BRW-06) reads the issues again when this changes
    diagnosticsRevision: instance.diagnosticsRevision,
    // The step rail (BRW-05) reads the steps again when this changes
    stepsRevision: instance.stepsRevision,
    stepCount: instance.steps.size,
    // The toolbar's recording time and Stop (BRW-08)
    ...(instance.recording ? { recording: recordingInfo(instance.recording) } : {}),
    ...(instance.trace ? { tracing: true } : {}),
    // The session bar's device, media and offline badges (BRW-10)
    ...(instance.device ? { device: instance.device } : {}),
    ...(Object.keys(instance.media).length > 0 ? { media: { ...instance.media } } : {}),
    ...(instance.offline ? { offline: true } : {}),
    issueCount: instance.diagnostics.length,
    // The session bar's "Mocked" badge (BRW-14): requests the agent answers itself, and offline
    ...(instance.mocks.length > 0 || instance.offline ? { mocked: browserMockedState(instance.mocks, instance.offline) } : {}),
    // Pause (BRW-04): the session bar's Step / Resume and the call that waits
    ...(instance.pause.paused || instance.pause.waiters.length > 0 ? { pause: pauseStateOf(instance) } : {}),
    ...(instance.takeover
      ? { takeover: { kind: instance.takeover.kind, reason: instance.takeover.reason, since: instance.takeover.since, expiresAt: instance.takeover.expiresAt, ...(instance.takeover.record ? { record: instance.takeover.record } : {}), ...(instance.takeover.awaiting ? { awaiting: { ...instance.takeover.awaiting } } : {}) } }
      : {}),
    // The page's open dialog, file chooser or picker, shown as a card in the Browser panel (BRW-11)
    ...(pageCardState(instance).card ? { pageCard: { ...pageCardState(instance).card! } } : {}),
    ...(signInInfo(instance) ? { signIn: signInInfo(instance) } : {}),
    // The session bar's "Any site" badge: the agent's session may open any site ("*" on its allow-list)
    ...(instance.ownerSessionId && mayOpenAnySite(this, instance) ? { anySite: true } : {}),
  }
}
