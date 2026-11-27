/**
 * Types for browser instances and the browser tool arguments and results.
 *
 * Split out of browser-pane-manager.ts (issue #90); browser-pane-manager.ts re-exports the public names.
 */

import { BrowserView, BrowserWindow } from 'electron'
import { BrowserCDP, type ElementGeometry } from '../browser-cdp'

export interface AgentControlState {
  active: boolean
  sessionId: string
  displayName?: string
  intent?: string
}

export interface AgentControlLockState {
  active: boolean
  previousResizable: boolean
  /**
   * Key presses the agent is sending this moment (`sendKey`): the lock keeps the person's keys off
   * the page, not the agent's own. Electron raises before-input-event for key-downs with no text
   * (Backspace, Escape, Tab, arrows) and for native key events, so while locked only the agent's
   * Enter, letters and digits reached the page.
   */
  agentKeys?: number
}

export interface BrowserInstance {
  id: string
  window: BrowserWindow
  toolbarView: BrowserView
  pageView: BrowserView
  /**
   * `pageView.webContents.id`, captured at creation. Lookups and teardown use
   * this copy because reading `webContents` on a destroyed window throws
   * "Object has been destroyed" (OSS #1059).
   */
  pageWebContentsId: number
  nativeOverlayView: BrowserView
  cdp: BrowserCDP
  currentUrl: string
  title: string
  favicon: string | null
  isLoading: boolean
  canGoBack: boolean
  canGoForward: boolean
  boundSessionId: string | null
  ownerType: 'session' | 'manual'
  ownerSessionId: string | null
  /**
   * Which of the agent's browser sessions this is (BRW-02): "main" (the default, sharing the
   * persistent profile with the user's own browsing) or a name a call gave, with a profile of its own.
   */
  browserSession: string
  /** The Electron partition the instance's views use. */
  partition: string
  /** The user has this browser (BRW-03): they took it over, the agent asked, or a security check needs them. */
  takeover: import('@nexgile/shared/protocol').BrowserTakeoverState | null
  /** How the last takeover ended, until the agent's next call reads it. */
  takeoverEnded: import('@nexgile/shared/protocol').BrowserTakeoverEnded | null
  /** Pause, Step and Resume (BRW-04): whether the user holds the agent's calls, and which wait. */
  pause: import('./pause').BrowserPauseRecord
  /**
   * Workspace this instance is associated with, or `null` for unbound manual
   * windows. Renderers in other workspaces filter such entries out of the tab
   * strip / status badge. Stamped at create-time (or first bind) — once non-null,
   * subsequent rebinds may overwrite it with the new binder's workspace.
   */
  workspaceId: string | null
  isVisible: boolean
  isHiding: boolean
  keepAliveOnWindowClose: boolean
  toolbarReady: boolean
  toolbarMenuOpen: boolean
  toolbarMenuHeight: number
  toolbarMenuOverlayActive: boolean
  showOnCreate: boolean
  pendingShowOnReady: boolean
  pendingShowToken: number
  lastAction: LastBrowserAction | null
  /**
   * When the page's view last changed size or place (the Browser panel opening, a card or bar
   * showing, a device switch). A click sent while the page is still taking its new size is lost,
   * so the agent's pointer input waits for it to settle (`waitForSteadyPage`).
   */
  pageBoundsChangedAt?: number
  /** The last action drawn by "Show what the agent does in the browser" (BRW-01), for tests and logs. */
  lastActionVisual: (import('./overlay').AgentActionVisual & { at: number }) | null
  /** Bumped when the agent opens this browser and Settings > Browser keeps it in the Browser panel. */
  panelRequest: number
  /**
   * Bumped when the user picks Bring back in the browser's own window (BRW-13): the renderer moves
   * the session back into the Browser panel it came from (or its chat's).
   */
  bringBackRequest: number
  /** The instance was shown in a Browser panel at least once, so Bring back has a place to go (BRW-13). */
  everDocked: boolean
  agentControl: AgentControlState | null
  lockState: AgentControlLockState
  nativeOverlayReady: boolean
  themeColor: string | null
  inPageThemeTimer: ReturnType<typeof setTimeout> | null
  themeObserverToken: string | null
  consoleLogs: BrowserConsoleEntry[]
  networkLogs: BrowserNetworkEntry[]
  /** Request mocks (BRW-14): answered by the browser itself, newest last. */
  mocks: import('@nexgile/shared/protocol').BrowserMock[]
  /** The page's issues for the Browser panel's list, oldest first (BRW-06). */
  diagnostics: import('@nexgile/shared/protocol').BrowserDiagnostic[]
  /** Bumped when `diagnostics` changes; the panel reads them again. */
  diagnosticsRevision: number
  diagnosticsEmitTimer: ReturnType<typeof setTimeout> | null
  /** What the agent's next page-health line counts (BRW-06). */
  pageHealth: import('@nexgile/shared/protocol').PageHealthTally
  /** The page's Web Vitals, for the page-health line (BRW-06). Keyed by the page's webContents id. */
  pageSpeed: import('@nexgile/shared/protocol').PageSpeedTally<number>
  /** What the agent did in this browser, for the Browser panel's step rail (BRW-05). */
  steps: import('@nexgile/shared/protocol').StepLog
  /** Bumped when `steps` changes; the panel reads them again. */
  stepsRevision: number
  stepsEmitTimer: ReturnType<typeof setTimeout> | null
  /** The last screenshot command's picture, until its step keeps it as a file (BRW-05). */
  lastScreenshot: { buffer: Buffer; format: 'png' | 'jpeg' } | null
  /** The file the agent's command under way produced, for its step (BRW-08: a recording, a trace). */
  pendingStepArtifact: import('@nexgile/shared/protocol').BrowserStepArtifact | null
  /** A GIF or video recording of the page (BRW-08). */
  recording: import('./recording').BrowserRecording | null
  /** The agent's recording the user stopped in the Browser panel, until its next stop-video reads it. */
  recordingStoppedByUser: import('@nexgile/shared/protocol').BrowserRecordingSummary | null
  /** Tracing (BRW-08): steps with pictures, requests and console, saved as a bundle on stop. */
  trace: import('./tracing').BrowserTrace | null
  /** The device the page is (BRW-10); null until a call names one (the panel's size, as before). */
  device: import('@nexgile/shared/protocol').BrowserDevice | null
  /** How much smaller a phone's or tablet's screen is drawn to fit the panel. */
  deviceScale: number
  /** CSS media features the agent emulates (BRW-10). */
  media: import('@nexgile/shared/protocol').BrowserMediaState
  /** The agent took the page offline (BRW-10). */
  offline: boolean
  /**
   * While a chat that takes over another chat's browser has the earlier device, media and offline
   * emulation taken off (session-binding `startCleanForNewChat`): its commands wait for it.
   */
  cleanStart?: Promise<void> | null
  /** The page's own user agent (Electron's name taken out), given back when it is a desktop again. */
  defaultUserAgent: string
  downloads: BrowserDownloadEntry[]
  lastLaunchToken: string | null
  /** Background throttling is off: the hidden page keeps painting (agent control, or a capture). */
  rendersWhileHidden: boolean
  /**
   * The page shows (or is loading) the app's own empty-state page, whose requests (the Vite dev
   * server in development) and console output are not the site's and are never logged.
   */
  onInternalPage: boolean
  /** Origin and start time of the main-frame navigation in progress, for scoping logs to one site. */
  pendingNavigation: { origin: string; startedAt: number } | null
  /** Origin of the committed page the console and network logs belong to. */
  logOrigin: string | null
  /** When the navigation to that site started: requests started earlier belong to the previous site. */
  logScopeStartedAt: number
  /** Popups the page opened, or was refused because another window's sign-in was open (newest last). */
  popupEvents: PopupEvent[]
  /**
   * Docked into another window (the app window's browser pane): the views live there, inside
   * `rect` (DIP, relative to its content area), and the instance's own window stays hidden.
   */
  dock: { host: BrowserWindow; rect: DockRect } | null
}

/** A docked instance's area in its host window (DIP, content coordinates) */
export interface DockRect {
  x: number
  y: number
  width: number
  height: number
}

export interface PopupEvent {
  seq: number
  kind: 'opened' | 'joined'
  url: string
  /** For `joined`: the browser window whose sign-in popup is already open. */
  ownerInstanceId?: string
}

export interface CreateBrowserInstanceOptions {
  show?: boolean
  ownerType?: 'session' | 'manual'
  ownerSessionId?: string
  workspaceId?: string | null
  /** A named browser session (BRW-02) gets an empty in-memory partition of its own; default "main". */
  browserSession?: string
}

export interface BrowserScreenshotOptions {
  mode?: 'raw' | 'agent'
  refs?: string[]
  includeLastAction?: boolean
  includeMetadata?: boolean
  /** Annotate screenshot with @eN labels on all interactive elements from accessibility tree */
  annotate?: boolean
  format?: 'png' | 'jpeg'
  jpegQuality?: number
  /** The whole scrollable page, in parts of at most 2000 px a side (BRW-14) */
  fullPage?: boolean
  /** 'css' (default): CSS pixels; 'device': the device's own pixels */
  scale?: 'css' | 'device'
  /** Keep the picture as a file named `<time>-<name>` with the browser's step files */
  name?: string
}

export interface BrowserConsoleEntry {
  timestamp: number
  level: 'log' | 'info' | 'warn' | 'error'
  message: string
}

export interface BrowserConsoleOptions {
  level?: 'all' | BrowserConsoleEntry['level']
  limit?: number
}

export interface BrowserScreenshotRegionTarget {
  x?: number
  y?: number
  width?: number
  height?: number
  ref?: string
  selector?: string
  padding?: number
  format?: 'png' | 'jpeg'
  jpegQuality?: number
}

export interface BrowserNetworkEntry {
  timestamp: number
  method: string
  url: string
  status: number
  resourceType: string
  ok: boolean
  /** Its number for `network-request` (BRW-14), unique per app run. */
  index?: number
  /** Answered by the session's own mock, or failed because the session is offline (BRW-14). */
  answeredBy?: 'mock' | 'offline'
  /** What `network-request` gives in full (BRW-14); never sent with the list. */
  details?: BrowserNetworkDetails
}

/** One request in full, for `network-request` (BRW-14). */
export interface BrowserNetworkDetails {
  requestHeaders?: Record<string, string>
  /** The request's body as text, cut at `NETWORK_BODY_MAX_CHARS`. */
  requestBody?: string
  responseHeaders?: Record<string, string[]>
  statusLine?: string
  error?: string
  /** The body a session's route answered with (BRW-14), kept after the route is removed. */
  mockBody?: string
}

export interface BrowserNetworkOptions {
  limit?: number
  status?: 'all' | 'failed' | '2xx' | '3xx' | '4xx' | '5xx'
  method?: string
  resourceType?: string
}

export interface BrowserWaitArgs {
  kind: 'selector' | 'text' | 'url' | 'network-idle'
  value?: string
  timeoutMs?: number
  pollMs?: number
  idleMs?: number
}

export interface BrowserWaitResult {
  ok: true
  kind: BrowserWaitArgs['kind']
  elapsedMs: number
  detail: string
}

export interface BrowserKeyArgs {
  key: string
  modifiers?: Array<'shift' | 'control' | 'alt' | 'meta'>
}

export interface BrowserDownloadEntry {
  id: string
  timestamp: number
  url: string
  filename: string
  state: 'started' | 'completed' | 'interrupted' | 'cancelled'
  bytesReceived: number
  totalBytes: number
  mimeType: string
  savePath?: string
}

export interface BrowserDownloadOptions {
  action?: 'list' | 'wait'
  limit?: number
  timeoutMs?: number
}

export interface BrowserScreenshotResult {
  imageBuffer: Buffer
  imageFormat: 'png' | 'jpeg'
  metadata?: {
    mode: 'raw' | 'agent'
    viewport?: {
      width: number
      height: number
      dpr: number
      scrollX: number
      scrollY: number
    }
    targets?: Array<{
      ref: string
      role?: string
      name?: string
      box: { x: number; y: number; width: number; height: number }
      clickPoint: { x: number; y: number }
    }>
    action?: {
      tool: string
      ref?: string
      status: 'succeeded' | 'failed'
      timestamp: number
    }
    annotationPartial?: boolean
    warnings?: string[]
    region?: {
      x: number
      y: number
      width: number
      height: number
    }
    targetMode?: 'coords' | 'ref' | 'selector'
  }
  /** A full-page screenshot: every part in order, the first being `imageBuffer` (BRW-14) */
  parts?: Array<{ imageBuffer: Buffer; imageFormat: 'png' | 'jpeg'; area: { x: number; y: number; width: number; height: number } }>
  /** A full-page screenshot: the page's size, and how many parts the whole page needs */
  pageSize?: { width: number; height: number }
  totalParts?: number
  /** The files a named screenshot was kept as */
  savedPaths?: string[]
}

export interface LastBrowserAction {
  tool: string
  ref?: string
  status: 'succeeded' | 'failed'
  geometry?: ElementGeometry
  timestamp: number
}
