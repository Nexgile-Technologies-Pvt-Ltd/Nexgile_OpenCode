/**
 * BrowserPaneManager
 *
 * Owns browser instances as dedicated BrowserWindow objects.
 * Each instance maps 1:1 to a full native window while preserving
 * shared session/cookie partition and CDP automation support.
 */

import { join } from 'path'
import { pathToFileURL } from 'node:url'
import { BrowserView, BrowserWindow, ipcMain, nativeTheme, session, type IpcMainEvent, type Session as ElectronSession } from 'electron'
import * as pageCards from './browser-pane-manager/page-cards'
import * as signIns from './browser-pane-manager/sign-ins'
import type { BrowserPageCardAction, BrowserPageCardAnswer, BrowserPageCardStatus } from '@nexgile/shared/protocol'
import { mainLog } from './logger'
import type { WindowManager } from './window-manager'
import { BrowserCDP, type AccessibilitySnapshot, type ElementGeometry } from './browser-cdp'
import type { BrowserSecurityChallenge } from './security-challenge'
import type {
  BrowserEmptyStateLaunchPayload,
  BrowserEmptyStateLaunchResult,
  BrowserInstanceInfo,
} from '@nexgile/app-ui/shared/types'
import type { IBrowserPanelHost, BrowserInstanceSnapshot, BrowserClickResult, BrowserTypeResult } from '@nexgile/server-core/handlers'
import type { ForgottenSignIns } from '@nexgile/server-core/handlers/rpc/browser-settings'
import type { BrowserCapabilityRequest, ScreenshotResultWire } from '@nexgile/server-core/transport'
import {
  VITE_DEV_SERVER_URL,
  TOOLBAR_LOAD_MAX_RETRIES,
  TOOLBAR_LOAD_RETRY_DELAY_MS,
  TOOLBAR_HEIGHT,
  MAX_DOWNLOAD_LOG_ENTRIES,
  EARLY_THEME_EXTRACTION_DELAY_MS,
  BROWSER_EMPTY_STATE_PAGE,
  SESSION_PARTITION,
  MAX_POPUP_EVENTS,
  CACHE_MISS_FOLLOW_UP_MS,
  SCREENSHOT_CAPTURE_TIMEOUT_MS,
} from './browser-pane-manager/constants'
import { originOf } from './browser-pane-manager/sign-in-popups'
import type {
  AgentControlState,
  BrowserInstance,
  PopupEvent,
  CreateBrowserInstanceOptions,
  BrowserScreenshotOptions,
  BrowserConsoleEntry,
  BrowserConsoleOptions,
  BrowserScreenshotRegionTarget,
  BrowserNetworkEntry,
  BrowserNetworkOptions,
  BrowserWaitArgs,
  BrowserWaitResult,
  BrowserKeyArgs,
  BrowserDownloadEntry,
  BrowserDownloadOptions,
  BrowserScreenshotResult,
} from './browser-pane-manager/types'
import * as instances from './browser-pane-manager/instances'
import * as navigation from './browser-pane-manager/navigation'
import * as inputModule from './browser-pane-manager/input'
import * as screenshots from './browser-pane-manager/screenshots'
import * as pageTools from './browser-pane-manager/page-tools'
import * as sessionBinding from './browser-pane-manager/session-binding'
import * as overlay from './browser-pane-manager/overlay'
import * as teardown from './browser-pane-manager/teardown'
import * as toolbar from './browser-pane-manager/toolbar'
import * as capabilities from './browser-pane-manager/capabilities'
import * as agentControlModule from './browser-pane-manager/agent-control'
import * as theme from './browser-pane-manager/theme'
import * as popupsModule from './browser-pane-manager/popups'
import { excludeFromWindowsMenu } from './browser-pane-manager/popups'
import * as sessionObservers from './browser-pane-manager/session-observers'
import * as windowListeners from './browser-pane-manager/window-listeners'
import * as sitePolicy from './browser-pane-manager/site-policy'
import type { PageRequest } from './browser-pane-manager/file-pages'
import * as takeoverModule from './browser-pane-manager/takeover'
import { createPauseRecord } from './browser-pane-manager/pause'
import * as pageEditsModule from './browser-pane-manager/page-edits'
import * as pickerModule from './browser-pane-manager/picker'
import * as diagnosticsModule from './browser-pane-manager/diagnostics'
import * as stepsModule from './browser-pane-manager/steps'
import * as recordingModule from './browser-pane-manager/recording'
import * as pageToolModule from './browser-pane-manager/page-tool'
import * as tracingModule from './browser-pane-manager/tracing'
import * as emulationModule from './browser-pane-manager/emulation'
import type { BrowserSitePolicy, CompiledSitePolicy, SitePolicyDecision } from '@nexgile/shared/config/browser-site-policy'
import type { WebContents } from 'electron'
import { getBrowserSettings } from '@nexgile/shared/config/storage'
import { agentSessionsOpenInWindow } from '@nexgile/shared/config/browser-settings'
import { DEFAULT_BROWSER_SESSION, PageHealthTally, PageSpeedTally, type BrowserDiagnostic, type BrowserDiagnosticFacts, namedSessionPartition, normalizeBrowserSessionName, type BrowserSessionEndReason, type BrowserTakeoverAction, type BrowserTakeoverPanelAction, type BrowserTakeoverStatus, type BrowserStep, type BrowserStepAction, type StepNote, type BrowserRecordingAction, type BrowserRecordingInfo, type BrowserRecordingResult, type BrowserRecordingSummary, type BrowserDevice, type BrowserEmulationAction, type BrowserEmulationResult } from '@nexgile/shared/protocol'
import { registerNamedPartition } from './browser-pane-manager/named-partitions'

export { BROWSER_PANE_SESSION_PARTITION } from './browser-pane-manager/constants'
export { isSignInPopupUrl } from './browser-pane-manager/sign-in-popups'
export type { BrowserScreenshotOptions, BrowserConsoleEntry, BrowserConsoleOptions, BrowserScreenshotRegionTarget, BrowserNetworkEntry, BrowserNetworkOptions, BrowserWaitArgs, BrowserWaitResult, BrowserKeyArgs, BrowserDownloadEntry, BrowserDownloadOptions, BrowserScreenshotResult } from './browser-pane-manager/types'

export type { BrowserInstanceInfo }
export type { DockRect } from './browser-pane-manager/types'
import type { DockRect } from './browser-pane-manager/types'

let instanceCounter = 0

// Method bodies of BrowserPaneManager live in ./browser-pane-manager/*.ts (issue #90). Each is a
// function that takes `this: BrowserPaneManager`, and the method here calls it with `.call(this, ...)`.
// Small methods, createInstance (it uses the module-level instance counter) and methods that use
// __dirname stay in this file. Members are not marked `private` because those modules use them.
/** Key of `endedBrowserSessions`: a chat session and one of its browser sessions. */
function browserSessionKey(sessionId: string, browserSession: string): string {
  return `${sessionId}\u0000${browserSession}`
}

export class BrowserPaneManager implements IBrowserPanelHost<BrowserWindow> {
  instances: Map<string, BrowserInstance> = new Map()

  /** First navigation must not race the new tab's startup page or its fallback. */
  initialPageLoads = new WeakMap<BrowserInstance, Promise<void>>()

  destroyingIds: Set<string> = new Set()

  stateChangeCallback: ((info: BrowserInstanceInfo) => void) | null = null

  removedCallback: ((id: string) => void) | null = null

  interactedCallback: ((id: string) => void) | null = null

  /** Browser partitions (the shared one, and each named session's) whose permissions are set up. */
  permissionPartitions = new WeakSet<ElectronSession>()

  /** Browser partitions whose request, download and error observers are set up. */
  observedPartitions = new WeakSet<ElectronSession>()

  /**
   * Why each of the agent's browser sessions (BRW-02) ended, keyed `${chatSessionId}\u0000${name}`,
   * until the agent's next call on it reads the note: the user closed it in the Browser panel, or its
   * page process went away.
   */
  endedBrowserSessions = new Map<string, { reason: BrowserSessionEndReason; detail?: string }>()

  inFlightRequestsByWebContentsId = new Map<number, number>()

  /** Requests started by the internal empty-state page; they complete (or abort) unlogged. */
  internalRequestIds = new Set<number>()
  /** Numbers the issues of every browser (BRW-06). */
  diagnosticSeq = 0
  /** Requests the site rules cancelled: recorded as blocked, never again as failed. */
  sitePolicyCancelledRequestIds = new Set<number>()

  /** When each in-flight page request started, and the start time behind each logged entry. */
  requestStartedAt = new Map<number, number>()

  networkEntryStartedAt = new WeakMap<BrowserNetworkEntry, number>()

  /** Numbers the logged requests of every browser, for `network-request` (BRW-14). */
  networkSeq = 0
  /** Requests the session's routes answer (BRW-14), by answer id, until the answer completes. */
  mockAnswers = new Map<string, import('./browser-pane-manager/mock-protocol').PendingMockAnswer>()
  mockAnswerSeq = 0
  /** Requests sent on to a route's answer: their own end (ERR_ABORTED) is not listed. */
  mockRedirectedRequestIds = new Set<number>()
  /** Headers and body of each in-flight page request, until it is logged (BRW-14). */
  pendingRequestDetails = new Map<number, import('./browser-pane-manager/types').BrowserNetworkDetails>()
  /** The address (page, method, URL) of each page request on its way. */
  requestKeys = new Map<number, string>()
  /** Cache-only lookups waiting for the page's fetch of the same address (session-observers holdCacheMiss). */
  heldCacheMisses = new Map<string, { requestId: number; timer: ReturnType<typeof setTimeout> }>()
  /** How long a cache-only lookup waits for that fetch before it is listed as failed. */
  cacheMissFollowUpMs = CACHE_MISS_FOLLOW_UP_MS
  /** How long a screenshot waits for Electron's capture of the page (screenshots capturePageImage). */
  screenshotCaptureTimeoutMs = SCREENSHOT_CAPTURE_TIMEOUT_MS

  lastNetworkActivityByWebContentsId = new Map<number, number>()

  popupWindowsByParentInstanceId = new Map<string, Set<BrowserWindow>>()

  popupParentByWebContentsId = new Map<number, string>()

  /** Origin of the URL each popup was opened with (e.g. a Firebase auth handler before its redirect). */
  popupOpenedOriginByWebContentsId = new Map<number, string>()

  popupEventSeq = 0

  // Popup webContents ids captured at registration: a closed popup's `webContents`
  // getter throws, so cleanup must never read it (OSS #1059).
  popupWebContentsIdByWindow = new WeakMap<BrowserWindow, number>()

  windowManager: WindowManager | null = null

  /** Site allow-list / block-list (issue #16); read from config on first use, replaced by setSitePolicy. */
  compiledSitePolicy: CompiledSitePolicy | null = null

  /** Main-frame loads the site policy cancelled, by webContents id, until their failure is handled. */
  pendingBlockedLoads = new Map<number, { url: string; decision: sitePolicy.RefusedDecision }>()

  /** webContents ids with a did-fail-load listener that shows the blocked-site page. */
  blockedLoadWatchers = new Set<number>()

  sessionPathResolver: ((sessionId: string) => string | null) | null = null

  /** Settings' own lists as stored, for merging with a project's `.nexgile/browser.json` (BRW-01). */
  storedSitePolicy: BrowserSitePolicy | null = null

  /** Compiled policy per project folder, with the file and approval stamp it was built from. */
  projectSitePolicies = new Map<string, { stamp: string; policy: CompiledSitePolicy }>()

  /** Bumped by setSitePolicy, so project policies built from older lists are rebuilt. */
  sitePolicyGeneration = 0

  projectFolderResolver: ((sessionId: string | null, workspaceId: string | null) => string | null) | null = null

  /** Record test for the agent (BRW-09): set by the workflow-recording handlers, which own the recorder. */
  journeyRecorder: import('./browser-pane-manager/takeover').JourneyRecorderHook | null = null

  setWindowManager(windowManager: WindowManager): void {
    this.windowManager = windowManager
  }

  setSessionPathResolver(fn: (sessionId: string) => string | null): void {
    this.sessionPathResolver = fn
  }

  onStateChange(callback: (info: BrowserInstanceInfo) => void): void {
    this.stateChangeCallback = callback
  }

  onRemoved(callback: (id: string) => void): void {
    this.removedCallback = callback
  }

  onInteracted(callback: (id: string) => void): void {
    this.interactedCallback = callback
  }

  createInstance(id?: string, options?: CreateBrowserInstanceOptions): string {
    const instanceId = id || `browser-${++instanceCounter}`
    const shouldShow = options?.show ?? false
    const ownerType = options?.ownerType ?? 'manual'
    const ownerSessionId = ownerType === 'session' ? (options?.ownerSessionId ?? null) : null
    const workspaceId = options?.workspaceId ?? null
    const browserSession = normalizeBrowserSessionName(options?.browserSession)

    if (this.instances.has(instanceId)) {
      mainLog.warn(`[browser-pane] Instance already exists, reusing: ${instanceId}`)
      return instanceId
    }

    // The agent's "main" session and the user's own browsing share the persistent partition (its
    // imported cookies and sign-ins); every other named session gets an empty in-memory one of its
    // own, so two sessions of a task never share cookies, storage or cache (BRW-02).
    const partition = browserSession === DEFAULT_BROWSER_SESSION ? SESSION_PARTITION : namedSessionPartition(instanceId)
    const ses = session.fromPartition(partition)
    this.setupSessionPermissions(ses)
    this.setupSessionObservers(ses)
    if (partition !== SESSION_PARTITION) registerNamedPartition(ses)

    // Match background to current OS theme to prevent black/white flash on open
    const bgColor = nativeTheme.shouldUseDarkColors ? '#2b292e' : '#fafafb'

    const window = new BrowserWindow({
      width: 1200,
      height: 900,
      minWidth: 700,
      minHeight: 500,
      show: false, // Always hidden until toolbar is painted (ready-to-show)
      backgroundColor: bgColor,
      // Fully chromeless — toolbar is rendered in a dedicated BrowserView
      frame: false,
      webPreferences: {
        partition,
        session: ses,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    excludeFromWindowsMenu(window)

    const toolbarView = new BrowserView({
      webPreferences: {
        preload: join(__dirname, 'browser-toolbar-preload.cjs'),
        partition,
        session: ses,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })

    // The page preload turns the page's dialogs and pickers into Browser panel cards (BRW-11)
    pageCards.registerPageCardIpc(this)
    const pageView = new BrowserView({
      webPreferences: {
        preload: join(__dirname, 'browser-page-preload.cjs'),
        partition,
        session: ses,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })

    const supportsMultiView = typeof window.addBrowserView === 'function' && typeof window.setTopBrowserView === 'function'
    if (!supportsMultiView) {
      throw new Error('[browser-pane] Native overlay requires BrowserWindow.addBrowserView + setTopBrowserView')
    }

    const nativeOverlayView = new BrowserView({
      webPreferences: {
        partition,
        session: ses,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })

    // Set BrowserView backgrounds to match theme so about:blank doesn't flash white
    const toolbarWcWithBg = toolbarView.webContents as typeof toolbarView.webContents & { setBackgroundColor?: (color: string) => void }
    toolbarWcWithBg.setBackgroundColor?.('#00000000')
    const pageWcWithBg = pageView.webContents as typeof pageView.webContents & { setBackgroundColor?: (color: string) => void }
    pageWcWithBg.setBackgroundColor?.(bgColor)
    const overlayWcWithBg = nativeOverlayView.webContents as typeof nativeOverlayView.webContents & { setBackgroundColor?: (color: string) => void }
    overlayWcWithBg.setBackgroundColor?.('#00000000')

    const cdp = new BrowserCDP(pageView.webContents)

    const instance: BrowserInstance = {
      id: instanceId,
      window,
      toolbarView,
      pageView,
      nativeOverlayView,
      cdp,
      currentUrl: 'about:blank',
      title: 'New Tab',
      favicon: null,
      isLoading: false,
      canGoBack: false,
      canGoForward: false,
      boundSessionId: ownerSessionId,
      ownerType,
      ownerSessionId,
      openedFiles: new Set(),
      browserSession,
      partition,
      takeover: null,
      takeoverEnded: null,
      pause: createPauseRecord(),
      workspaceId,
      isVisible: false,
      isHiding: false,
      keepAliveOnWindowClose: true,
      toolbarReady: false,
      toolbarMenuOpen: false,
      toolbarMenuHeight: 0,
      toolbarMenuOverlayActive: false,
      showOnCreate: shouldShow,
      pendingShowOnReady: false,
      pendingShowToken: 0,
      lastAction: null,
      lastActionVisual: null,
      panelRequest: 0,
      bringBackRequest: 0,
      everDocked: false,
      agentControl: null,
      lockState: {
        active: false,
        previousResizable: this.getWindowResizable(window),
      },
      nativeOverlayReady: false,
      themeColor: null,
      inPageThemeTimer: null,
      themeObserverToken: null,
      consoleLogs: [],
      networkLogs: [],
      mocks: [],
      diagnostics: [],
      diagnosticsRevision: 0,
      diagnosticsEmitTimer: null,
      pageHealth: new PageHealthTally(),
      pageSpeed: new PageSpeedTally<number>(),
      steps: stepsModule.createStepLog(this, () => this.instances.get(instanceId), instanceId),
      stepsRevision: 0,
      stepsEmitTimer: null,
      lastScreenshot: null,
      pendingStepArtifact: null,
      recording: null,
      recordingStoppedByUser: null,
      trace: null,
      device: null,
      deviceScale: 1,
      media: {},
      offline: false,
      defaultUserAgent: '',
      downloads: [],
      lastLaunchToken: null,
      pageWebContentsId: pageView.webContents.id,
      rendersWhileHidden: false,
      onInternalPage: true, // the empty-state page loads first
      pendingNavigation: null,
      logOrigin: null,
      logScopeStartedAt: 0,
      popupEvents: [],
      dock: null,
    }

    const defaultUa = pageView.webContents.userAgent || ''
    const sanitizedUa = defaultUa.replace(/\sElectron\/[^\s]+/g, '')
    instance.defaultUserAgent = sanitizedUa || defaultUa
    if (sanitizedUa && sanitizedUa !== defaultUa) {
      pageView.webContents.setUserAgent(sanitizedUa)
    }

    window.addBrowserView(pageView)
    window.addBrowserView(nativeOverlayView)
    window.addBrowserView(toolbarView)
    window.setTopBrowserView(toolbarView)
    void this.loadNativeOverlayPage(instance)

    this.layoutAllViews(instance)

    this.setupWindowListeners(instance)
    this.instances.set(instanceId, instance)
    this.emitStateChange(instance)
    mainLog.info(`[browser-pane] toolbar version: v4-react-chromeless`)
    mainLog.info(`[browser-pane] Created instance: ${instanceId} (show=${shouldShow}, ownerType=${ownerType}, ownerSessionId=${ownerSessionId ?? 'none'}, browserSession=${browserSession})`)

    void this.loadToolbarPage(instance)
      .finally(() => {
        // Safety net: if Electron never fires ready-to-show, still unblock focus/show behavior.
        if (!instance.toolbarReady) {
          this.markToolbarReady(instance, 'toolbar-load-finalized')
        }
      })
    const initialPageLoad = this.loadEmptyStatePage(instance).catch(async (error) => {
      if (this.instances.get(instanceId) !== instance || pageView.webContents.isDestroyed()) return
      mainLog.warn(`[browser-pane] empty-state load failed id=${instance.id}: ${error instanceof Error ? error.message : String(error)}`)
      await pageView.webContents.loadURL('about:blank').catch((fallbackError) => {
        mainLog.warn(`[browser-pane] empty-state fallback failed id=${instance.id}: ${String(fallbackError)}`)
      })
    })
    this.initialPageLoads.set(instance, initialPageLoad)

    return instanceId
  }

  destroyInstance(id: string): void {
    return instances.destroyInstance.call(this, id)
  }

  getInstance(id: string): BrowserInstance | undefined {
    return this.instances.get(id)
  }

  cleanupDestroyedInstance(instance: BrowserInstance, reason: string): void {
    this.finalizeDestroyedInstance(instance, 'closed')
    mainLog.info(`[browser-pane] cleaned up stale instance ${instance.id}: ${reason}`)
  }

  requireAliveInstance(id: string): BrowserInstance {
    return instances.requireAliveInstance.call(this, id)
  }

  handleEmptyStateLaunchFromRenderer(
    senderWebContentsId: number,
    payload: BrowserEmptyStateLaunchPayload,
  ): Promise<BrowserEmptyStateLaunchResult> {
    return instances.handleEmptyStateLaunchFromRenderer.call(this, senderWebContentsId, payload)
  }

  findInstanceByPageWebContentsId(senderWebContentsId: number): BrowserInstance | undefined {
    return instances.findInstanceByPageWebContentsId.call(this, senderWebContentsId)
  }

  resolveLaunchWorkspaceId(): string | null {
    return instances.resolveLaunchWorkspaceId.call(this)
  }

  buildDeepLinkFromRoute(route: string): string {
    return instances.buildDeepLinkFromRoute.call(this, route)
  }

  triggerEmptyStateRouteLaunch(
    instance: BrowserInstance,
    route: string,
    token: string | null,
    source: 'hash' | 'ipc',
  ): Promise<boolean> {
    return instances.triggerEmptyStateRouteLaunch.call(this, instance, route, token, source)
  }

  listInstances(): BrowserInstanceInfo[] {
    return instances.listInstances.call(this)
  }

  async listInstancesAsync(): Promise<BrowserInstanceInfo[]> {
    return this.listInstances()
  }

  async getInstanceAsync(id: string): Promise<BrowserInstanceSnapshot | undefined> {
    return this.getInstance(id)
  }

  async createForSessionAsync(
    sessionId: string,
    options?: { show?: boolean; workspaceId?: string | null; browserSession?: string },
  ): Promise<string> {
    return this.afterCleanStart(this.createForSession(sessionId, options))
  }

  async getOrCreateForSessionAsync(
    sessionId: string,
    options?: { workspaceId?: string | null; browserSession?: string },
  ): Promise<string> {
    return this.afterCleanStart(this.getOrCreateForSession(sessionId, options))
  }

  async focusBoundForSessionAsync(
    sessionId: string,
    options?: { workspaceId?: string | null; browserSession?: string },
  ): Promise<string> {
    return this.afterCleanStart(this.focusBoundForSession(sessionId, options))
  }

  /** A browser another chat used is handed over once its emulation is off (session-binding startCleanForNewChat). */
  private async afterCleanStart(id: string): Promise<string> {
    const pending = this.instances.get(id)?.cleanStart
    if (pending) await pending
    return id
  }

  getWindowCount(): number {
    return this.instances.size
  }

  getBrowserWindows(): BrowserWindow[] {
    return Array.from(this.instances.values())
      .map((instance) => instance.window)
      .filter((win) => !win.isDestroyed())
  }

  navigate(id: string, url: string): Promise<{ url: string; title: string }> {
    return navigation.navigate.call(this, id, url)
  }

  async goBack(id: string): Promise<void> {
    const instance = this.requireAliveInstance(id)
    if (instance.pageView.webContents.canGoBack()) {
      pageCards.noteUnloadRetry(instance, () => instance.pageView.webContents.goBack())
      instance.pageView.webContents.goBack()
    }
  }

  async goForward(id: string): Promise<void> {
    const instance = this.requireAliveInstance(id)
    if (instance.pageView.webContents.canGoForward()) {
      pageCards.noteUnloadRetry(instance, () => instance.pageView.webContents.goForward())
      instance.pageView.webContents.goForward()
    }
  }

  reload(id: string): void {
    const instance = this.instances.get(id)
    if (!instance || instance.window.isDestroyed()) return
    pageCards.noteUnloadRetry(instance, () => instance.pageView.webContents.reload())
    instance.pageView.webContents.reload()
  }

  // -- Page dialogs, file choosers and field pickers as cards (BRW-11) ---------

  handlePageDialog(event: IpcMainEvent, payload: unknown): void {
    pageCards.handlePageDialog.call(this, event, payload)
  }

  handlePagePrint(event: IpcMainEvent, payload: unknown): void {
    pageCards.handlePagePrint.call(this, event, payload)
  }

  handleFileChooser(event: IpcMainEvent, payload: unknown): void {
    pageCards.handleFileChooser.call(this, event, payload)
  }

  handleFieldPicker(event: IpcMainEvent, payload: unknown): void {
    pageCards.handleFieldPicker.call(this, event, payload)
  }

  handleWillPreventUnload(instance: BrowserInstance, event: { preventDefault: () => void }): void {
    pageCards.handleWillPreventUnload.call(this, instance, event)
  }

  takeUnloadRetry(instance: BrowserInstance): (() => void) | null {
    return pageCards.takeUnloadRetry(instance)
  }

  dropPageCard(instance: BrowserInstance, reason: 'navigated' | 'destroyed'): void {
    pageCards.dropPageCard.call(this, instance, reason)
  }

  /** The user's answer on a page card in the Browser panel. */
  answerPageCard(id: string, answer: BrowserPageCardAnswer): Promise<{ ok: boolean; result?: string }> {
    return pageCards.answerPageCard.call(this, id, answer)
  }

  /** The agent's side of the open page card of one of a chat session's browser sessions. */
  pageCards(sessionId: string, browserSession: string | undefined, action: BrowserPageCardAction): Promise<BrowserPageCardStatus> {
    return pageCards.pageCardsForSession.call(this, sessionId, browserSession, action)
  }

  // -- Test accounts and saved sign-ins (BRW-12) -------------------------------

  /** What `type`/`fill` sends: a test account's value when the agent typed its name. */
  resolveTypedText(instance: BrowserInstance, text: string): Promise<{ text: string; account?: string }> {
    return signIns.resolveTypedText.call(this, instance, text)
  }

  /** Before a navigation: the saved sign-in of the page's environment, and notes for the agent. */
  prepareSignInNavigation(instance: BrowserInstance, url: string): Promise<string[]> {
    return signIns.prepareNavigation.call(this, instance, url)
  }

  handleRestoreStorage(event: IpcMainEvent, payload: unknown): void {
    signIns.handleRestoreStorage.call(this, event, payload)
  }

  noteSignInPageCommitted(instance: BrowserInstance): void {
    signIns.notePageCommitted.call(this, instance)
  }

  noteSignInHandedBack(instance: BrowserInstance): void {
    signIns.noteHandedBack.call(this, instance)
  }

  /** Save, Not now or Forget from the Browser panel's sign-in bar. */
  signInAction(id: string, action: signIns.BrowserSignInAction): Promise<{ ok: boolean; error?: string }> {
    return signIns.signInAction.call(this, id, action)
  }

  /** Saved sign-ins were forgotten in Settings > Browser. */
  signInsForgotten(which: ForgottenSignIns): void {
    signIns.signInsForgotten.call(this, which)
  }

  /** A browser result with every test-account value the agent typed replaced by its name. */
  redactBrowserSecrets(text: string): string {
    return signIns.redactBrowserSecrets(text)
  }

  redactBrowserSecretsAsync(_sessionId: string, text: string): Promise<string> {
    return Promise.resolve(signIns.redactBrowserSecrets(text))
  }

  // -- Site allow-list / block-list (issue #16) --------------------------------

  getCompiledSitePolicy(): CompiledSitePolicy {
    return sitePolicy.getCompiledSitePolicy.call(this)
  }

  checkSitePolicy(url: string, instance?: BrowserInstance): SitePolicyDecision {
    return sitePolicy.checkSitePolicy.call(this, url, instance)
  }

  getProjectSitePolicy(folder: string | null): CompiledSitePolicy {
    return sitePolicy.getProjectSitePolicy.call(this, folder)
  }

  projectFolderFor(instance: BrowserInstance | undefined): string | null {
    return sitePolicy.projectFolderFor.call(this, instance)
  }

  /** The project file or its approval changed: re-check open pages against the new rules (BRW-01). */
  recheckOpenPages(): void {
    return sitePolicy.recheckOpenPages.call(this)
  }

  /** Which project folder's `.nexgile/browser.json` applies to a session's (or workspace's) browser. */
  setProjectFolderResolver(fn: (sessionId: string | null, workspaceId: string | null) => string | null): void {
    this.projectFolderResolver = fn
    this.projectSitePolicies.clear()
  }

  setSitePolicy(policy: BrowserSitePolicy): void {
    return sitePolicy.setSitePolicy.call(this, policy)
  }

  showBlockedPage(wc: WebContents, url: string, decision: sitePolicy.RefusedDecision): Promise<void> {
    return sitePolicy.showBlockedPage.call(this, wc, url, decision)
  }

  decisionForRequest(details: PageRequest): SitePolicyDecision {
    return sitePolicy.decisionForRequest.call(this, details)
  }

  shouldCancelForSitePolicy(details: PageRequest): boolean {
    return sitePolicy.shouldCancelForSitePolicy.call(this, details)
  }

  watchBlockedLoads(wc: WebContents): void {
    return sitePolicy.watchBlockedLoads.call(this, wc)
  }

  stop(id: string): void {
    const instance = this.instances.get(id)
    if (!instance || instance.window.isDestroyed()) return
    instance.pageView.webContents.stop()
  }

  focus(id: string): void {
    return navigation.focus.call(this, id)
  }

  hide(id: string): void {
    return navigation.hide.call(this, id)
  }

  async getAccessibilitySnapshot(id: string): Promise<AccessibilitySnapshot> {
    const instance = this.requireAliveInstance(id)
    return instance.cdp.getAccessibilitySnapshot()
  }

  clickAtCoordinates(id: string, x: number, y: number): Promise<void> {
    return inputModule.clickAtCoordinates.call(this, id, x, y)
  }

  drag(id: string, x1: number, y1: number, x2: number, y2: number): Promise<void> {
    return inputModule.drag.call(this, id, x1, y1, x2, y2)
  }

  typeText(id: string, text: string): Promise<BrowserTypeResult> {
    return inputModule.typeText.call(this, id, text)
  }

  async setClipboard(id: string, text: string): Promise<void> {
    const instance = this.requireAliveInstance(id)
    await instance.cdp.setClipboard(text)
  }

  async getClipboard(id: string): Promise<string> {
    const instance = this.requireAliveInstance(id)
    return instance.cdp.getClipboard()
  }

  clickElement(
    id: string,
    ref: string,
    options?: { waitFor?: 'none' | 'navigation' | 'network-idle'; timeoutMs?: number }
  ): Promise<BrowserClickResult> {
    return inputModule.clickElement.call(this, id, ref, options)
  }

  fillElement(id: string, ref: string, value: string): Promise<BrowserTypeResult> {
    return inputModule.fillElement.call(this, id, ref, value)
  }

  selectOption(id: string, ref: string, value: string): Promise<void> {
    return inputModule.selectOption.call(this, id, ref, value)
  }

  suspendOverlayForCapture(instance: BrowserInstance): boolean {
    return screenshots.suspendOverlayForCapture.call(this, instance)
  }

  restoreOverlayAfterCapture(instance: BrowserInstance, suspended: boolean): void {
    if (!suspended) return
    this.updateNativeOverlayState(instance)
  }

  async screenshot(id: string, options?: BrowserScreenshotOptions): Promise<BrowserScreenshotResult> {
    const result = await screenshots.screenshot.call(this, id, options)
    this.keepScreenshotForStep(id, result)
    if (options?.name) {
      const instance = this.instances.get(id)
      if (instance) result.savedPaths = screenshots.saveNamedScreenshot(instance, options.name, result)
    }
    return result
  }

  async screenshotRegion(id: string, target: BrowserScreenshotRegionTarget): Promise<BrowserScreenshotResult> {
    const result = await screenshots.screenshotRegion.call(this, id, target)
    this.keepScreenshotForStep(id, result)
    return result
  }

  /** The picture a screenshot command took, for its step of the step rail (BRW-05). */
  private keepScreenshotForStep(id: string, result: BrowserScreenshotResult): void {
    const instance = this.instances.get(id)
    if (instance) instance.lastScreenshot = { buffer: result.imageBuffer, format: result.imageFormat }
  }

  capturePageWithRecovery(
    instance: BrowserInstance,
    options: {
      mode: 'raw' | 'agent' | 'region'
      errorPrefix: 'screenshot' | 'region screenshot'
      rect?: { x: number; y: number; width: number; height: number }
      dpr?: number
      format?: 'png' | 'jpeg'
      jpegQuality?: number
    },
  ): Promise<{ imageBuffer: Buffer; imageFormat: 'png' | 'jpeg'; warnings: string[] }> {
    return screenshots.capturePageWithRecovery.call(this, instance, options)
  }

  capturePageWhenPainted(
    instance: BrowserInstance,
    options: {
      mode: 'raw' | 'agent' | 'region'
      errorPrefix: 'screenshot' | 'region screenshot'
      rect?: { x: number; y: number; width: number; height: number }
      dpr?: number
      format?: 'png' | 'jpeg'
      jpegQuality?: number
    },
  ): Promise<{ imageBuffer: Buffer; imageFormat: 'png' | 'jpeg'; warnings: string[] }> {
    return screenshots.capturePageWhenPainted.call(this, instance, options)
  }

  revealInvisiblyForCapture(window: BrowserWindow): () => void {
    return screenshots.revealInvisiblyForCapture.call(this, window)
  }

  pageIsPainting(instance: BrowserInstance, timeoutMs: number): Promise<boolean> {
    return screenshots.pageIsPainting.call(this, instance, timeoutMs)
  }

  /**
   * Turn background throttling off (or back on) for the page. Off, a window that was just hidden or
   * is covered keeps drawing frames, and timers and animations run at full speed: wanted while an
   * agent drives the page, not for idle windows.
   */
  setRendersWhileHidden(instance: BrowserInstance, renders: boolean): void {
    if (instance.rendersWhileHidden === renders) return
    const webContents = instance.pageView.webContents
    if (webContents.isDestroyed()) return
    webContents.setBackgroundThrottling(!renders)
    instance.rendersWhileHidden = renders
  }

  isDisplaySurfaceUnavailableError(error: unknown): boolean {
    if (!(error instanceof Error)) return false
    return error.message.toLowerCase().includes('current display surface not available for capture')
  }

  capturePageImage(
    instance: BrowserInstance,
    options: {
      rect?: { x: number; y: number; width: number; height: number }
      useHiddenCaptureOptions: boolean
      dpr?: number
      format?: 'png' | 'jpeg'
      jpegQuality?: number
    },
  ): Promise<{ buffer: Buffer; format: 'png' | 'jpeg' } | null> {
    return screenshots.capturePageImage.call(this, instance, options)
  }

  waitForScreenshotReadiness(instanceId: string): Promise<void> {
    return screenshots.waitForScreenshotReadiness.call(this, instanceId)
  }

  getConsoleLogs(id: string, options?: BrowserConsoleOptions): BrowserConsoleEntry[] {
    return pageTools.getConsoleLogs.call(this, id, options)
  }

  getNetworkLogs(id: string, options?: BrowserNetworkOptions): BrowserNetworkEntry[] {
    return pageTools.getNetworkLogs.call(this, id, options)
  }

  waitFor(id: string, args: BrowserWaitArgs): Promise<BrowserWaitResult> {
    return pageTools.waitFor.call(this, id, args)
  }

  sendKey(id: string, args: BrowserKeyArgs): Promise<void> {
    return pageTools.sendKey.call(this, id, args)
  }

  getDownloads(id: string, options?: BrowserDownloadOptions): Promise<BrowserDownloadEntry[]> {
    return pageTools.getDownloads.call(this, id, options)
  }

  uploadFile(id: string, ref: string, filePaths: string[]): Promise<ElementGeometry> {
    return pageTools.uploadFile.call(this, id, ref, filePaths)
  }

  windowResize(id: string, width: number, height: number): { width: number; height: number } {
    return pageTools.windowResize.call(this, id, width, height)
  }

  async evaluate(id: string, expression: string): Promise<unknown> {
    return pageTools.evaluateInPage.call(this, id, expression)
  }

  detectSecurityChallenge(id: string): Promise<BrowserSecurityChallenge> {
    return pageTools.detectSecurityChallenge.call(this, id)
  }

  checkSecurityChallenge(instance: BrowserInstance): Promise<BrowserSecurityChallenge> {
    return pageTools.checkSecurityChallenge.call(this, instance)
  }

  scroll(id: string, direction: 'up' | 'down' | 'left' | 'right', amount = 500): Promise<void> {
    return pageTools.scroll.call(this, id, direction, amount)
  }

  bindSession(id: string, sessionId: string, options?: { workspaceId?: string | null }): void {
    return sessionBinding.bindSession.call(this, id, sessionId, options)
  }

  unbindSession(id: string): void {
    return sessionBinding.unbindSession.call(this, id)
  }

  unbindAllForSession(sessionId: string): void {
    return sessionBinding.unbindAllForSession.call(this, sessionId)
  }

  getBoundForSession(sessionId: string, browserSession?: string): string | null {
    return sessionBinding.getBoundForSession.call(this, sessionId, browserSession)
  }

  findReusableUnboundInstance(workspaceId: string | null): BrowserInstance | null {
    return sessionBinding.findReusableUnboundInstance.call(this, workspaceId)
  }

  createForSession(
    sessionId: string,
    options?: { show?: boolean; allowReuseManual?: boolean; workspaceId?: string | null; browserSession?: string },
  ): string {
    return sessionBinding.createForSession.call(this, sessionId, options)
  }

  focusBoundForSession(sessionId: string, options?: { workspaceId?: string | null; browserSession?: string }): string {
    const browserSession = options?.browserSession
    // Settings > Browser: unless agent sessions open in their own window, the agent's browser is
    // shown in the session's Browser panel (the renderer opens it on `panelRequest`).
    if (!agentSessionsOpenInWindow(getBrowserSettings())) {
      const id = this.createForSession(sessionId, { show: false, workspaceId: options?.workspaceId, browserSession })
      const instance = this.instances.get(id)
      if (instance) {
        if (instance.dock && !instance.dock.host.isDestroyed()) {
          this.focus(id)
        } else {
          instance.panelRequest++
          this.emitStateChange(instance)
        }
      }
      return id
    }
    const id = this.createForSession(sessionId, { show: true, workspaceId: options?.workspaceId, browserSession })
    this.focus(id)
    return id
  }

  getOrCreateForSession(sessionId: string, options?: { workspaceId?: string | null; browserSession?: string }): string {
    return this.createForSession(sessionId, { show: false, workspaceId: options?.workspaceId, browserSession: options?.browserSession })
  }

  /**
   * The user closed one of the agent's browser sessions in the Browser panel (BRW-02): it ends, and
   * the agent's next call on it starts a new one and is told so.
   */
  closeBrowserSession(id: string): void {
    const instance = this.instances.get(id)
    if (!instance) return
    if (instance.ownerSessionId) {
      this.endedBrowserSessions.set(browserSessionKey(instance.ownerSessionId, instance.browserSession), { reason: 'closed' })
    }
    mainLog.info(`[browser-pane] browser session closed by the user id=${id} session=${instance.ownerSessionId ?? 'none'} name=${instance.browserSession}`)
    this.destroyInstance(id)
  }

  /** The page of one of the agent's browser sessions went away (crashed or was killed): the session is lost. */
  markBrowserSessionLost(instance: BrowserInstance, detail: string): void {
    if (instance.ownerSessionId) {
      this.endedBrowserSessions.set(browserSessionKey(instance.ownerSessionId, instance.browserSession), { reason: 'lost', detail })
    }
    mainLog.warn(`[browser-pane] browser session lost id=${instance.id} session=${instance.ownerSessionId ?? 'none'} name=${instance.browserSession} detail=${detail}`)
    this.destroyInstance(instance.id)
  }

  /**
   * Why the agent's browser session ended since its last call, if it did: `consume` clears it, so
   * only the next call is told.
   */
  takeBrowserSessionEnd(sessionId: string, browserSession?: string, options?: { consume?: boolean }): { reason: BrowserSessionEndReason; detail?: string } | null {
    const key = browserSessionKey(sessionId, normalizeBrowserSessionName(browserSession))
    const ended = this.endedBrowserSessions.get(key) ?? null
    if (ended && options?.consume !== false) this.endedBrowserSessions.delete(key)
    return ended
  }

  findBrowserSessionInstance(sessionId: string, browserSession?: string): BrowserInstance | undefined {
    return takeoverModule.findBrowserSessionInstance.call(this, sessionId, browserSession)
  }

  /** Take over, Give back, Done, Skip or the panel closing (BRW-03); Pause, Step, Resume (BRW-04). */
  takeoverPanelAction(id: string, action: BrowserTakeoverPanelAction): void {
    return takeoverModule.takeoverPanelAction.call(this, id, action)
  }

  browserTakeover(sessionId: string, browserSession: string | undefined, action: BrowserTakeoverAction): BrowserTakeoverStatus {
    return takeoverModule.browserTakeover.call(this, sessionId, browserSession, action)
  }

  async browserTakeoverAsync(sessionId: string, browserSession: string | undefined, action: BrowserTakeoverAction): Promise<BrowserTakeoverStatus> {
    return this.browserTakeover(sessionId, browserSession, action)
  }

  handBackBrowserForSession(sessionId: string): void {
    return takeoverModule.handBackBrowserForSession.call(this, sessionId)
  }

  endTakeoverRequestsForSession(sessionId: string): void {
    return takeoverModule.endTakeoverRequestsForSession.call(this, sessionId)
  }

  // --- Select an element and Annotate (BRW-07) ---

  /** Select an element: the picker runs in the page until the user clicks an element (or cancels: null). */
  pickElement(id: string, _caller?: unknown, options?: { edit?: boolean }): Promise<import('@nexgile/shared/protocol').BrowserPickResult | null> {
    return pickerModule.pickElement.call(this, id, options)
  }

  /** The changes by hand on the page of a browser (SHW-5). */
  pageEditor(id: string): import('@nexgile/server-core/browser/page-editor').PageEditor {
    return pageEditsModule.pageEditor.call(this, id)
  }

  pageEditsOnPage(id: string): number {
    return this.instances.get(id)?.pageEditor?.summary?.count ?? 0
  }

  /** The agent's `check-edits`: whether the page of the code is as the person showed it. */
  checkPageEdits(id: string): Promise<import('@nexgile/shared/protocol').PageEditCheck[] | null> {
    return pageEditsModule.checkPageEdits.call(this, id)
  }

  cancelPick(id: string): Promise<void> {
    return pickerModule.cancelPick.call(this, id)
  }

  /** The element under a point of the page (fractions of the viewport), for an annotation mark. */
  elementAt(id: string, x: number, y: number): Promise<import('@nexgile/shared/protocol').BrowserPickedElement | null> {
    return pickerModule.elementAt.call(this, id, x, y)
  }

  /** A picture of the page for Annotate. */
  captureForAnnotate(id: string): Promise<import('@nexgile/shared/protocol').BrowserAnnotateCapture> {
    return pickerModule.captureForAnnotate.call(this, id)
  }

  // --- Browser issues and page health (BRW-06) ---

  recordDiagnostic(instance: BrowserInstance, facts: BrowserDiagnosticFacts): void {
    return diagnosticsModule.recordDiagnostic.call(this, instance, facts)
  }

  getDiagnostics(id: string): BrowserDiagnostic[] {
    return diagnosticsModule.getDiagnostics.call(this, id)
  }

  clearDiagnostics(id: string): void {
    return diagnosticsModule.clearDiagnostics.call(this, id)
  }

  takePageHealth(sessionId: string, browserSession?: string): string | null {
    return diagnosticsModule.takePageHealth.call(this, sessionId, browserSession)
  }

  // --- Step rail (BRW-05) ---

  browserStep(sessionId: string, browserSession: string | undefined, action: BrowserStepAction): { id: string } | null {
    return stepsModule.browserStep.call(this, sessionId, browserSession, action)
  }

  async browserStepAsync(sessionId: string, browserSession: string | undefined, action: BrowserStepAction): Promise<{ id: string } | null> {
    return this.browserStep(sessionId, browserSession, action)
  }

  noteStep(instance: BrowserInstance, label: string, extra?: StepNote): BrowserStep {
    return stepsModule.noteStep.call(this, instance, label, extra)
  }

  getSteps(id: string): BrowserStep[] {
    return stepsModule.getSteps.call(this, id)
  }

  openStepArtifact(id: string, filePath: string): Promise<void> {
    return stepsModule.openStepArtifact.call(this, id, filePath)
  }

  // --- GIF, video and trace recording (BRW-08) ---

  startRecording(instance: BrowserInstance, options: Parameters<typeof recordingModule.startRecording>[1]): Promise<BrowserRecordingInfo> {
    return recordingModule.startRecording.call(this, instance, options)
  }

  stopRecording(instance: BrowserInstance, by: 'agent' | 'user'): Promise<BrowserRecordingSummary> | null {
    return recordingModule.stopRecording.call(this, instance, by)
  }

  addRecordingChapter(instance: BrowserInstance, title: string, description?: string, durationMs?: number): Promise<void> {
    return recordingModule.addRecordingChapter.call(this, instance, title, description, durationMs)
  }

  setRecordingPaused(instance: BrowserInstance, paused: boolean): void {
    return recordingModule.setRecordingPaused.call(this, instance, paused)
  }

  browserRecording(sessionId: string, browserSession: string | undefined, action: BrowserRecordingAction): Promise<BrowserRecordingResult> {
    return recordingModule.browserRecording.call(this, sessionId, browserSession, action)
  }

  browserRecordingAsync(sessionId: string, browserSession: string | undefined, action: BrowserRecordingAction): Promise<BrowserRecordingResult> {
    return this.browserRecording(sessionId, browserSession, action)
  }

  /** browser_tool's page tools (BRW-14): the mouse, hover, drop, inspect, network-request, mocks, accessibility. */
  browserPageTool(sessionId: string, browserSession: string | undefined, request: import('@nexgile/shared/protocol').BrowserPageToolRequest): Promise<import('@nexgile/shared/protocol').BrowserPageToolResult> {
    return pageToolModule.browserPageTool.call(this, sessionId, browserSession, request)
  }

  browserPageToolAsync(sessionId: string, browserSession: string | undefined, request: import('@nexgile/shared/protocol').BrowserPageToolRequest): Promise<import('@nexgile/shared/protocol').BrowserPageToolResult> {
    return this.browserPageTool(sessionId, browserSession, request)
  }

  /** The Browser panel's "Record a GIF of this session" and its Stop. */
  async panelRecording(id: string, op: 'start' | 'stop'): Promise<BrowserRecordingSummary | null> {
    const instance = this.instances.get(id)
    if (!instance) throw new Error(`Browser instance not found: ${id}`)
    if (op === 'start') {
      await this.startRecording(instance, { format: 'gif', by: 'user' })
      return null
    }
    const summary = await this.stopRecording(instance, 'user')
    if (summary?.error) throw new Error(summary.error)
    return summary ?? null
  }

  startTracing(instance: BrowserInstance): void {
    return tracingModule.startTracing.call(this, instance)
  }

  stopTracing(instance: BrowserInstance): ReturnType<typeof tracingModule.stopTracing> {
    return tracingModule.stopTracing.call(this, instance)
  }

  traceStep(instance: BrowserInstance, step: BrowserStep): void {
    return tracingModule.traceStep.call(this, instance, step)
  }

  async takePageHealthAsync(sessionId: string, browserSession?: string): Promise<string | null> {
    return this.takePageHealth(sessionId, browserSession)
  }

  pageCardsAsync(sessionId: string, browserSession: string | undefined, action: BrowserPageCardAction): Promise<BrowserPageCardStatus> {
    return this.pageCards(sessionId, browserSession, action)
  }

  async takeBrowserSessionEndAsync(sessionId: string, browserSession?: string, options?: { consume?: boolean }): Promise<{ reason: BrowserSessionEndReason; detail?: string } | null> {
    return this.takeBrowserSessionEnd(sessionId, browserSession, options)
  }

  getBoundInstanceId(sessionId: string): string | null {
    return sessionBinding.getBoundInstanceId.call(this, sessionId)
  }

  destroyForSession(sessionId: string): void {
    for (const [id, instance] of this.instances) {
      if (instance.boundSessionId === sessionId) {
        this.destroyInstance(id)
      }
    }
  }

  clearVisualsForSession(sessionId: string): Promise<void> {
    return sessionBinding.clearVisualsForSession.call(this, sessionId)
  }

  getAgentControlLabel(agentControl: Pick<AgentControlState, 'displayName' | 'intent'> | null | undefined): string {
    if (agentControl?.intent) {
      return `${agentControl.displayName ?? 'Agent'} — ${agentControl.intent}`
    }

    return agentControl?.displayName ?? 'Agent is working…'
  }

  reapplyAgentControlVisual(instance: BrowserInstance): void {
    const active = !!instance.agentControl?.active
    this.applyAgentControlLock(instance, active)
    this.updateNativeOverlayState(instance)
  }

  getResolvedAccentColor(): string {
    return overlay.getResolvedAccentColor.call(this)
  }

  loadNativeOverlayPage(instance: BrowserInstance): Promise<void> {
    return overlay.loadNativeOverlayPage.call(this, instance)
  }

  getToolbarEffectiveHeight(instance: BrowserInstance): number {
    if (!instance.toolbarMenuOpen) return TOOLBAR_HEIGHT

    return Math.max(TOOLBAR_HEIGHT, this.getViewHost(instance).height)
  }

  /** Where the views live: the dock rect in the host window, else the instance window's content area */
  getViewHost(instance: BrowserInstance): { win: BrowserWindow; docked: boolean; x: number; y: number; width: number; height: number } {
    if (instance.dock && !instance.dock.host.isDestroyed()) {
      return { win: instance.dock.host, docked: true, ...instance.dock.rect }
    }
    const [width, height] = instance.window.getContentSize()
    return { win: instance.window, docked: false, x: 0, y: 0, width, height }
  }

  layoutToolbarView(instance: BrowserInstance): void {
    const host = this.getViewHost(instance)
    const toolbarHeight = this.getToolbarEffectiveHeight(instance)

    instance.toolbarView.setBounds({ x: host.x, y: host.y, width: host.width, height: toolbarHeight })
  }

  showAgentAction(instance: BrowserInstance, visual: overlay.AgentActionVisual): Promise<boolean> {
    return overlay.showAgentAction.call(this, instance, visual)
  }

  updateNativeOverlayState(instance: BrowserInstance): void {
    return overlay.updateNativeOverlayState.call(this, instance)
  }

  getWindowResizable(window: BrowserWindow): boolean {
    return typeof window.isResizable === 'function' ? window.isResizable() : true
  }

  setWindowResizable(window: BrowserWindow, value: boolean): void {
    if (typeof window.setResizable === 'function') {
      window.setResizable(value)
    }
  }

  applyAgentControlLock(instance: BrowserInstance, active: boolean): void {
    return overlay.applyAgentControlLock.call(this, instance, active)
  }

  destroyAll(): void {
    for (const id of [...this.instances.keys()]) {
      this.destroyInstance(id)
    }
  }

  /** Run one teardown step; a failing step is logged and never blocks the rest. */
  runCleanupStep(id: string, label: string, action: () => void): void {
    try {
      action()
    } catch (error) {
      mainLog.warn(`[browser-pane] destroy cleanup failed id=${id} step=${label} error=${error instanceof Error ? error.message : String(error)}`)
    }
  }

  finalizeDestroyedInstance(instance: BrowserInstance, source: 'destroy' | 'closed'): void {
    return teardown.finalizeDestroyedInstance.call(this, instance, source)
  }

  layoutPageView(instance: BrowserInstance): void {
    const host = this.getViewHost(instance)
    const area = { x: host.x, y: host.y + TOOLBAR_HEIGHT, width: host.width, height: Math.max(100, host.height - TOOLBAR_HEIGHT) }
    const before = typeof instance.pageView.getBounds === 'function' ? instance.pageView.getBounds() : null
    // A phone or tablet (BRW-10): its screen, centred and fitted to the area
    if (!emulationModule.layoutDevicePage.call(this, instance, area)) {
      instance.pageView.setBounds(area)
    }
    const after = typeof instance.pageView.getBounds === 'function' ? instance.pageView.getBounds() : null
    if (before && after && (before.x !== after.x || before.y !== after.y || before.width !== after.width || before.height !== after.height)) {
      instance.pageBoundsChangedAt = Date.now()
    }
    this.updateNativeOverlayState(instance)
  }

  // ---------------------------------------------------------------------------
  // Devices, media and offline (BRW-10)
  // ---------------------------------------------------------------------------

  applyEmulation(instance: BrowserInstance): Promise<void> {
    return emulationModule.applyEmulation.call(this, instance)
  }

  setBrowserDevice(instance: BrowserInstance, device: BrowserDevice, options?: { reload?: boolean }): Promise<void> {
    return emulationModule.setBrowserDevice.call(this, instance, device, options)
  }

  browserEmulation(sessionId: string, browserSession: string | undefined, action: BrowserEmulationAction): Promise<BrowserEmulationResult> {
    return emulationModule.browserEmulation.call(this, sessionId, browserSession, action)
  }

  browserEmulationAsync(sessionId: string, browserSession: string | undefined, action: BrowserEmulationAction): Promise<BrowserEmulationResult> {
    return this.browserEmulation(sessionId, browserSession, action)
  }

  /**
   * Place the views on their host: the dock rect, or the whole of the instance's own window, which
   * calls this on every resize. The views never auto-resize as well: Electron's BrowserView adds the
   * window's change in size to its bounds from its own `resize` listener, and once docking has moved
   * the views out and back that listener runs after this one, so a maximized window got views the
   * size of the change too wide (the page off-centre, the toolbar's close button past the edge).
   */
  layoutAllViews(instance: BrowserInstance): void {
    this.layoutToolbarView(instance)
    this.layoutPageView(instance)
    const host = this.getViewHost(instance)
    if (!host.win.isDestroyed()) {
      host.win.setTopBrowserView(instance.toolbarView)
    }
  }

  // ---------------------------------------------------------------------------
  // Docking — the app window's browser pane hosts an instance's views
  // ---------------------------------------------------------------------------

  /** Views in stacking order (toolbar on top), as created */
  getInstanceViews(instance: BrowserInstance): BrowserView[] {
    return [instance.pageView, instance.nativeOverlayView, instance.toolbarView]
  }

  /**
   * Show the instance inside `host` at `rect` (DIP, host content coordinates). Moves its views out
   * of their own window (which is hidden) on first dock; later calls only move / resize.
   */
  dock(id: string, host: BrowserWindow, rect: DockRect): void {
    const instance = this.instances.get(id)
    if (!instance || host.isDestroyed()) return

    if (instance.dock?.host !== host) {
      if (instance.dock) this.undock(id)
      for (const view of this.getInstanceViews(instance)) {
        if (!instance.window.isDestroyed()) instance.window.removeBrowserView(view)
        host.addBrowserView(view)
      }
      instance.dock = { host, rect }
      instance.everDocked = true
      if (!instance.window.isDestroyed() && instance.window.isVisible()) instance.window.hide()
      this.watchDockHost(host)
      this.pushToolbarState(instance)
      mainLog.info(`[browser-pane] docked id=${id}`)
      // The Browser panel's "In a browser window" line reads `docked` (BRW-13)
      this.emitStateChange(instance)
    } else {
      instance.dock.rect = rect
    }

    this.layoutAllViews(instance)
    this.updateNativeOverlayState(instance)
    if (!instance.isVisible) {
      instance.isVisible = true
      this.emitStateChange(instance)
    }
  }

  /** Move the views back into the instance's own (hidden) window. */
  undock(id: string): void {
    const instance = this.instances.get(id)
    if (!instance?.dock) return

    const { host } = instance.dock
    this.forceCloseToolbarMenu(instance, 'undock')
    for (const view of this.getInstanceViews(instance)) {
      if (!host.isDestroyed()) host.removeBrowserView(view)
      if (!instance.window.isDestroyed()) instance.window.addBrowserView(view)
    }
    instance.dock = null
    if (!instance.window.isDestroyed()) this.layoutAllViews(instance)
    this.pushToolbarState(instance)
    mainLog.info(`[browser-pane] undocked id=${id}`)

    if (instance.isVisible && !(!instance.window.isDestroyed() && instance.window.isVisible())) {
      instance.isVisible = false
    }
    this.emitStateChange(instance)
  }

  /**
   * Bring back (BRW-13), from the browser's own window: the window goes away and the renderer
   * shows the session in the Browser panel again (`bringBackRequest`), with its cookies and
   * sign-ins, since the page and its partition stay as they are.
   */
  bringBack(id: string): void {
    const instance = this.instances.get(id)
    if (!instance || instance.dock) return
    instance.bringBackRequest++
    mainLog.info(`[browser-pane] bring back requested id=${id} request=${instance.bringBackRequest}`)
    this.hide(id)
    this.emitStateChange(instance)
  }

  private readonly watchedDockHosts = new WeakSet<BrowserWindow>()

  /**
   * A host window closing, reloading or losing its renderer hands its docked instances back to
   * their own windows: the pane that placed them is gone, so they would cover the new page.
   */
  private watchDockHost(host: BrowserWindow): void {
    if (this.watchedDockHosts.has(host)) return
    this.watchedDockHosts.add(host)
    const release = () => {
      for (const instance of this.instances.values()) {
        if (instance.dock?.host === host) this.undock(instance.id)
      }
    }
    host.on('close', release)
    host.webContents.on('did-navigate', release)
    host.webContents.on('render-process-gone', release)
  }

  forceCloseToolbarMenu(instance: BrowserInstance, reason: string): void {
    return teardown.forceCloseToolbarMenu.call(this, instance, reason)
  }

  /** The address the app's own new-tab page is loaded from. */
  browserEmptyStateUrl(): string {
    return VITE_DEV_SERVER_URL
      ? `${VITE_DEV_SERVER_URL}/${BROWSER_EMPTY_STATE_PAGE}`
      : pathToFileURL(join(__dirname, `renderer/${BROWSER_EMPTY_STATE_PAGE}`)).href
  }

  /**
   * Only the app's own page, by its whole address: it may start a chat, no site rule stops it and the address bar
   * shows it as empty, so a site that names a page of its own `browser-empty-state.html` must not pass for it.
   */
  isBrowserEmptyStateUrl(url: string): boolean {
    return url.split(/[?#]/, 1)[0] === this.browserEmptyStateUrl()
  }

  normalizePageState(url: string, title: string): { url: string; title: string } {
    if (this.isBrowserEmptyStateUrl(url)) {
      return { url: 'about:blank', title: 'New Tab' }
    }
    return { url, title }
  }

  async loadEmptyStatePage(instance: BrowserInstance): Promise<void> {
    if (VITE_DEV_SERVER_URL) {
      await instance.pageView.webContents.loadURL(`${VITE_DEV_SERVER_URL}/${BROWSER_EMPTY_STATE_PAGE}`)
      return
    }

    await instance.pageView.webContents.loadFile(join(__dirname, `renderer/${BROWSER_EMPTY_STATE_PAGE}`))
  }

  handleDeepLinkUrl(url: string, fromApp?: boolean): Promise<void> {
    return toolbar.handleDeepLinkUrl.call(this, url, fromApp)
  }

  maybeHandleEmptyStateLaunch(instance: BrowserInstance, url: string): Promise<boolean> {
    return toolbar.maybeHandleEmptyStateLaunch.call(this, instance, url)
  }

  async loadToolbarPage(instance: BrowserInstance): Promise<void> {
    const query = `instanceId=${encodeURIComponent(instance.id)}`
    let lastError: unknown = null

    for (let attempt = 0; attempt <= TOOLBAR_LOAD_MAX_RETRIES; attempt++) {
      try {
        if (VITE_DEV_SERVER_URL) {
          await instance.toolbarView.webContents.loadURL(`${VITE_DEV_SERVER_URL}/browser-toolbar.html?${query}`)
        } else {
          await instance.toolbarView.webContents.loadFile(
            join(__dirname, 'renderer/browser-toolbar.html'),
            { query: { instanceId: instance.id } },
          )
        }

        if (attempt > 0) {
          mainLog.info(`[browser-pane] toolbar load recovered id=${instance.id} attempt=${attempt + 1}`)
        }
        return
      } catch (error) {
        lastError = error
        const retrying = attempt < TOOLBAR_LOAD_MAX_RETRIES
        mainLog.warn(
          `[browser-pane] toolbar load failed id=${instance.id} attempt=${attempt + 1}/${TOOLBAR_LOAD_MAX_RETRIES + 1}: ${error instanceof Error ? error.message : String(error)}${retrying ? ' (retrying)' : ''}`,
        )

        if (retrying) {
          await this.sleep(TOOLBAR_LOAD_RETRY_DELAY_MS)
        }
      }
    }

    const errorText = lastError instanceof Error ? lastError.message : String(lastError ?? 'unknown error')
    await this.loadToolbarFallback(instance, errorText)
  }

  loadToolbarFallback(instance: BrowserInstance, reason: string): Promise<void> {
    return toolbar.loadToolbarFallback.call(this, instance, reason)
  }

  sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms))
  }

  pushToolbarState(instance: BrowserInstance): void {
    return toolbar.pushToolbarState.call(this, instance)
  }

  registerToolbarIpc(): void {
    return toolbar.registerToolbarIpc.call(this)
  }

  // ---------------------------------------------------------------------------
  // Capability IPC — dispatcher for the `client:browser:invoke` WS capability.
  //
  // Sits between the preload bridge (which receives the WS request from the
  // remote server) and the real BrowserPaneManager. It rewrites session IDs to
  // an owner-key namespace, refuses any instance ID not owned by the calling
  // (workspaceId, sessionId), and blocks unsafe methods like `uploadFile` or
  // (optionally) `evaluate`.
  // ---------------------------------------------------------------------------

  /** Register the `__browser:invoke` IPC handler. Call once at app startup. */
  registerCapabilityIpc(): void {
    ipcMain.handle('__browser:invoke', async (_event, req: BrowserCapabilityRequest) => {
      return await this.dispatchCapability(req)
    })
    mainLog.info('[browser-pane] Capability IPC handler registered')
  }

  /** Owner-key namespacing: remote sessions can't collide with local sessions. */
  toOwnerKey(workspaceId: string, sessionId: string): string {
    return `remote:${workspaceId}:${sessionId}`
  }

  isRemoteOwnerKey(value: string | null | undefined): value is string {
    return typeof value === 'string' && value.startsWith('remote:')
  }

  parseOwnerKey(value: string): { workspaceId: string; sessionId: string } | null {
    if (!this.isRemoteOwnerKey(value)) return null
    const rest = value.slice('remote:'.length)
    const colon = rest.indexOf(':')
    if (colon === -1) return null
    return { workspaceId: rest.slice(0, colon), sessionId: rest.slice(colon + 1) }
  }

  /** Replace `remote:${ws}:${sid}` owner-keys with raw `sid` on outbound payloads. */
  stripOwnerKeysInPlace<T extends Partial<BrowserInstanceInfo>>(info: T): T {
    if (this.isRemoteOwnerKey(info.boundSessionId)) {
      info.boundSessionId = this.parseOwnerKey(info.boundSessionId)!.sessionId
    }
    if (this.isRemoteOwnerKey(info.ownerSessionId)) {
      info.ownerSessionId = this.parseOwnerKey(info.ownerSessionId)!.sessionId
    }
    return info
  }

  requireOwnedInstance(instanceId: string, ownerKey: string): void {
    return capabilities.requireOwnedInstance.call(this, instanceId, ownerKey)
  }

  listInstancesForOwner(ownerKey: string): BrowserInstanceInfo[] {
    return capabilities.listInstancesForOwner.call(this, ownerKey)
  }

  toSnapshot(instance: BrowserInstance): BrowserInstanceSnapshot {
    return capabilities.toSnapshot.call(this, instance)
  }

  toScreenshotWire(result: BrowserScreenshotResult): ScreenshotResultWire {
    return capabilities.toScreenshotWire.call(this, result)
  }

  dispatchCapability(req: BrowserCapabilityRequest): Promise<unknown> {
    return capabilities.dispatchCapability.call(this, req)
  }

  markToolbarReady(instance: BrowserInstance, reason: string): void {
    return agentControlModule.markToolbarReady.call(this, instance, reason)
  }

  setAgentControl(
    sessionId: string,
    meta: { displayName?: string; intent?: string },
    options?: { workspaceId?: string | null; browserSession?: string },
  ): void {
    return agentControlModule.setAgentControl.call(this, sessionId, meta, options)
  }

  clearAgentControl(sessionId: string): void {
    return agentControlModule.clearAgentControl.call(this, sessionId)
  }

  clearAgentControlForInstance(instanceId: string, sessionId?: string): { released: boolean; reason?: string } {
    return agentControlModule.clearAgentControlForInstance.call(this, instanceId, sessionId)
  }

  extractThemeColor(instance: BrowserInstance): Promise<void> {
    return theme.extractThemeColor.call(this, instance)
  }

  applyThemeColor(instance: BrowserInstance, color: string | null): void {
    return theme.applyThemeColor.call(this, instance, color)
  }

  installThemeObserver(instance: BrowserInstance, allowRetry = true): void {
    return theme.installThemeObserver.call(this, instance, allowRetry)
  }

  scheduleEarlyThemeExtraction(instance: BrowserInstance, urlAtSchedule: string): void {
    setTimeout(() => {
      if (!this.instances.has(instance.id)) return
      if (instance.currentUrl !== urlAtSchedule) return
      void this.extractThemeColor(instance)
    }, EARLY_THEME_EXTRACTION_DELAY_MS)
  }

  registerPopupWindow(parentInstance: BrowserInstance, popupWindow: BrowserWindow, sourceUrl?: string): void {
    return popupsModule.registerPopupWindow.call(this, parentInstance, popupWindow, sourceUrl)
  }

  unregisterPopupWindow(popupWindow: BrowserWindow, reason: 'closed' | 'parent_destroy' | 'reparented'): void {
    return popupsModule.unregisterPopupWindow.call(this, popupWindow, reason)
  }

  recordPopupEvent(instance: BrowserInstance, event: Omit<PopupEvent, 'seq'>): void {
    instance.popupEvents.push({ ...event, seq: ++this.popupEventSeq })
    if (instance.popupEvents.length > MAX_POPUP_EVENTS) {
      instance.popupEvents.splice(0, instance.popupEvents.length - MAX_POPUP_EVENTS)
    }
  }

  findOpenSignInPopup(url: string, requesterId: string): { window: BrowserWindow; ownerInstanceId: string } | null {
    return popupsModule.findOpenSignInPopup.call(this, url, requesterId)
  }

  /** What the agent should know about popups since `afterSeq`: they are invisible to browser_tool. */
  describePopupEvents(instance: BrowserInstance, afterSeq: number): string | undefined {
    const events = instance.popupEvents.filter((event) => event.seq > afterSeq)
    const lines = events.map((event) => event.kind === 'opened'
      ? `The page opened a popup window (${event.url}). The user sees it; browser_tool cannot control it. Wait for it to close (e.g. after a sign-in) before reloading or navigating this page.`
      : `The page tried to open a sign-in window, but one for ${originOf(event.url)} is already open from another browser window (${event.ownerInstanceId}). All browser windows share cookies: once that sign-in finishes, reload this page instead of starting another.`)
    return lines.length > 0 ? [...new Set(lines)].join('\n') : undefined
  }

  closePopupsForParent(parentId: string, reason: 'parent_destroy'): void {
    return popupsModule.closePopupsForParent.call(this, parentId, reason)
  }

  scopeLogsToCommittedPage(instance: BrowserInstance, url: string): void {
    return sessionObservers.scopeLogsToCommittedPage.call(this, instance, url)
  }

  pushNetworkLog(instance: BrowserInstance, requestId: number, entry: BrowserNetworkEntry, finished?: Parameters<typeof sessionObservers.pushNetworkLog>[3]): void {
    return sessionObservers.pushNetworkLog.call(this, instance, requestId, entry, finished)
  }

  pushDownloadLog(instance: BrowserInstance, entry: BrowserDownloadEntry): void {
    instance.downloads.push(entry)
    if (instance.downloads.length > MAX_DOWNLOAD_LOG_ENTRIES) {
      instance.downloads.splice(0, instance.downloads.length - MAX_DOWNLOAD_LOG_ENTRIES)
    }
  }

  resolveDownloadsDir(instance: BrowserInstance): string {
    return sessionObservers.resolveDownloadsDir.call(this, instance)
  }

  uniqueFilename(dir: string, filename: string): string {
    return sessionObservers.uniqueFilename.call(this, dir, filename)
  }

  setupSessionObservers(ses: ElectronSession): void {
    return sessionObservers.setupSessionObservers.call(this, ses)
  }

  logPermissionDecision(kind: 'check' | 'request', permission: string, origin: string): void {
    return sessionObservers.logPermissionDecision.call(this, kind, permission, origin)
  }

  setupSessionPermissions(ses: ElectronSession): void {
    return sessionObservers.setupSessionPermissions.call(this, ses)
  }

  isToolbarUiDocumentUrl(url: string): boolean {
    return windowListeners.isToolbarUiDocumentUrl.call(this, url)
  }

  setupWindowListeners(instance: BrowserInstance): void {
    return windowListeners.setupWindowListeners.call(this, instance)
  }

  toInfo(instance: BrowserInstance): BrowserInstanceInfo {
    return windowListeners.toInfo.call(this, instance)
  }

  emitStateChange(instance: BrowserInstance): void {
    if (!this.instances.has(instance.id)) {
      return
    }
    this.stateChangeCallback?.(this.toInfo(instance))
  }
}

