/**
 * IBrowserPaneManager — interface for browser pane operations used by SessionManager.
 *
 * Covers all 40 methods SessionManager calls on BrowserPaneManager.
 * The concrete BrowserPaneManager in apps/electron implements this.
 *
 * Structurally compatible with BrowserOwnershipReleaser (domain layer)
 * so releaseBrowserOwnershipOnForcedStop() accepts IBrowserPaneManager.
 */

import type { BrowserInstanceInfo, BrowserSecurityChallenge, BrowserSessionEndReason, BrowserTakeoverAction, BrowserTakeoverStatus } from '@nexgile/shared/protocol'

// ---------------------------------------------------------------------------
// Supporting types — minimal subsets of BPM's internal types
// ---------------------------------------------------------------------------

/** Subset of BrowserInstance fields accessed by SessionManager */
export interface BrowserInstanceSnapshot {
  ownerType: 'session' | 'manual'
  ownerSessionId: string | null
  isVisible: boolean
  title: string
  currentUrl: string
}

/** How a click reached the element: trusted mouse input, or DOM events (`note` says why). */
export interface BrowserClickResult {
  via: 'mouse' | 'script'
  note?: string
  /** A popup the click opened, or a sign-in window refused because another browser window has one open. */
  popup?: string
}

/** The test account whose value `fill` or `type` typed, when the text was its name (BRW-12). */
export interface BrowserTypeResult {
  account?: string
  /** `fill` only: the value was longer than the field takes, and only this many characters were typed. */
  maxLength?: number
}

/** A stretch of time that a film is about (CWK-5), in epoch milliseconds. */
export interface BrowserFilmMark {
  from: number
  until: number
}

/** Something that was done in the browser, in the words of the step rail. */
export interface BrowserFilmStep {
  /** Of the film. */
  second: number
  command: string
  label: string
  /** The browser's name, where the film shows more than one. */
  browser?: string
}

export interface BrowserFilm {
  width: number
  height: number
  /** Missing when it could not be made: then only the pictures are there. */
  video?: { file: string; seconds: number; bytes: number }
  /** For each mark, in their order: where to jump to in the film, and a picture of its end. */
  marks: Array<{ second?: number; picture: string }>
  steps: BrowserFilmStep[]
}

export interface BrowserScreenshotOptions {
  mode?: 'raw' | 'agent'
  refs?: string[]
  includeLastAction?: boolean
  includeMetadata?: boolean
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

export interface BrowserScreenshotResult {
  imageBuffer: Buffer
  imageFormat: 'png' | 'jpeg'
  metadata?: Record<string, unknown>
  /** A full-page screenshot: every part in order, the first being `imageBuffer` (BRW-14) */
  parts?: Array<{ imageBuffer: Buffer; imageFormat: 'png' | 'jpeg'; area: { x: number; y: number; width: number; height: number } }>
  /** A full-page screenshot: the page's size, and how many parts the whole page needs */
  pageSize?: { width: number; height: number }
  totalParts?: number
  /** The files a named screenshot was kept as */
  savedPaths?: string[]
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

export interface BrowserConsoleOptions {
  level?: 'all' | 'log' | 'info' | 'warn' | 'error'
  limit?: number
}

export interface BrowserConsoleEntry {
  timestamp: number
  level: 'log' | 'info' | 'warn' | 'error'
  message: string
}

export interface BrowserNetworkOptions {
  limit?: number
  status?: 'all' | 'failed' | '2xx' | '3xx' | '4xx' | '5xx'
  method?: string
  resourceType?: string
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
  kind: string
  elapsedMs: number
  detail: string
}

export interface BrowserKeyArgs {
  key: string
  modifiers?: Array<'shift' | 'control' | 'alt' | 'meta'>
}

export interface BrowserDownloadOptions {
  action?: 'list' | 'wait'
  limit?: number
  timeoutMs?: number
}

export interface BrowserDownloadEntry {
  id: string
  timestamp: number
  url: string
  filename: string
  state: string
  bytesReceived: number
  totalBytes: number
  mimeType: string
  savePath?: string
}

export interface AccessibilityNode {
  ref: string
  role: string
  name: string
  value?: string
  description?: string
  focused?: boolean
  checked?: boolean
  disabled?: boolean
}

export interface AccessibilitySnapshot {
  url: string
  title: string
  nodes: AccessibilityNode[]
}

// ---------------------------------------------------------------------------
// Interface
// ---------------------------------------------------------------------------

export interface IBrowserPaneManager {
  /**
   * Each chat sees only its own browsers (the cloud runner, RUN-06: one runner serves several members,
   * so `windows`, `focus` and `close` never list or reach another chat's). Unset on the desktop, where
   * every browser is the person's own.
   */
  readonly chatScoped?: boolean

  // -- Session lifecycle ---------------------------------------------------

  /** Register a callback that resolves session IDs to file paths */
  setSessionPathResolver(fn: (sessionId: string) => string | null): void

  /** Destroy all browser instances bound to a session */
  destroyForSession(sessionId: string): void

  /** Clear agent control overlay and native overlay state for a session */
  clearVisualsForSession(sessionId: string): Promise<void>

  /** Unbind all browser instances from a session (non-destructive) */
  unbindAllForSession(sessionId: string): void

  /** Get or create a browser instance for a session, returning the instance ID */
  getOrCreateForSession(sessionId: string, options?: { workspaceId?: string | null; browserSession?: string }): string

  /**
   * Async equivalent of {@link getOrCreateForSession}. Required for the remote
   * bridge — the WS round-trip can't fit into a sync return.
   */
  getOrCreateForSessionAsync(sessionId: string, options?: { workspaceId?: string | null; browserSession?: string }): Promise<string>

  /** Activate or update the agent control overlay for a session */
  setAgentControl(
    sessionId: string,
    meta: { displayName?: string; intent?: string },
    options?: { workspaceId?: string | null; browserSession?: string },
  ): void

  // -- Instance management -------------------------------------------------

  /** Create a browser instance for a session (optionally shown) */
  createForSession(sessionId: string, options?: { show?: boolean; workspaceId?: string | null; browserSession?: string }): string

  /**
   * Async equivalent of {@link createForSession}. Required for the remote bridge.
   */
  createForSessionAsync(sessionId: string, options?: { show?: boolean; workspaceId?: string | null; browserSession?: string }): Promise<string>

  /** Get instance info by ID (sync; local-only). For remote-aware code use {@link getInstanceAsync}. */
  getInstance(id: string): BrowserInstanceSnapshot | undefined

  /**
   * Async equivalent of {@link getInstance} — required for the remote bridge,
   * which can't synchronously return real data without a WS round-trip.
   */
  getInstanceAsync(id: string): Promise<BrowserInstanceSnapshot | undefined>

  /** List all browser instances with their public info (sync; local-only). For remote-aware code use {@link listInstancesAsync}. */
  listInstances(): BrowserInstanceInfo[]

  /**
   * Async equivalent of {@link listInstances} — required for the remote bridge,
   * which can't synchronously return real data without a WS round-trip.
   */
  listInstancesAsync(): Promise<BrowserInstanceInfo[]>

  /** Focus the bound browser instance for a session, creating if needed */
  focusBoundForSession(sessionId: string, options?: { workspaceId?: string | null; browserSession?: string }): string

  /** Async equivalent of {@link focusBoundForSession}. */
  focusBoundForSessionAsync(sessionId: string, options?: { workspaceId?: string | null; browserSession?: string }): Promise<string>

  /**
   * Why one of the session's named browser sessions (BRW-02; `browserSession`, default "main")
   * ended since the agent's last call on it, if it did: the user closed it in the Browser panel,
   * or its browser went away. `consume: false` only looks; otherwise only the next call is told.
   */
  takeBrowserSessionEndAsync(
    sessionId: string,
    browserSession?: string,
    options?: { consume?: boolean },
  ): Promise<{ reason: BrowserSessionEndReason; detail?: string } | null>

  /**
   * Whether the user has one of the session's browser sessions (BRW-03), how the last takeover
   * ended, or (`request`, `challenge`) hand it to the user; `expire` ends a request that ran out.
   */
  browserTakeoverAsync(sessionId: string, browserSession: string | undefined, action: BrowserTakeoverAction): Promise<BrowserTakeoverStatus>

  /**
   * The user sent the session a message: every browser session they have goes back to the agent.
   * Where several members share the workspace, `from` is the one who wrote it (`Message.author.id`):
   * a browser that another member has stays theirs.
   */
  handBackBrowserForSession(sessionId: string, from?: string): void

  /** The user stopped the session's turn: the agent's requests to take over end (BRW-03). */
  endTakeoverRequestsForSession?(sessionId: string): void

  /**
   * The "Page health since the last step" line of one of the session's browser sessions (BRW-06):
   * its errors, failed and blocked requests and poor page speed since the last line, which starts
   * the count again. Null when the session has no browser.
   */
  takePageHealthAsync(sessionId: string, browserSession?: string): Promise<string | null>

  /**
   * A command of the agent starts or ended on one of the session's browser sessions: a step of the
   * Browser panel's step rail (BRW-05). A start answers the step's id, null without a browser.
   */
  browserStepAsync(sessionId: string, browserSession: string | undefined, action: import('@nexgile/shared/protocol').BrowserStepAction): Promise<{ id: string } | null>

  /**
   * The open page card (dialog, file chooser, field picker) of one of the session's browser
   * sessions, or an answer to it from the agent (BRW-11): `browser_handle_dialog`, `upload`, `pick`.
   */
  pageCardsAsync(sessionId: string, browserSession: string | undefined, action: import('@nexgile/shared/protocol').BrowserPageCardAction): Promise<import('@nexgile/shared/protocol').BrowserPageCardStatus>

  /**
   * The agent's recording commands (BRW-08): start/stop a GIF or WebM recording, add a chapter
   * card, start/stop a trace. Answers the result's text and the file the command's step links.
   */
  browserRecordingAsync(sessionId: string, browserSession: string | undefined, action: import('@nexgile/shared/protocol').BrowserRecordingAction): Promise<import('@nexgile/shared/protocol').BrowserRecordingResult>
  /**
   * Films what the chat's browsers show from now on (CWK-5); hosts without it leave it out. The film has none of the time in which nothing
   * happens, and shows a wide and a narrow window beside each other.
   */
  startFilm?(sessionId: string): Promise<void>
  /** Ends the film and writes it to `folder`, with a picture for each mark. Null when nothing was filmed. */
  finishFilm?(sessionId: string, to: { folder: string; name: string; marks: readonly BrowserFilmMark[] }): Promise<BrowserFilm | null>
  /**
   * browser_tool's page tools (BRW-14): the mouse at a point, hover, drop, an element's facts,
   * one network request in full, request mocking and the accessibility check.
   */
  browserPageToolAsync(sessionId: string, browserSession: string | undefined, request: import('@nexgile/shared/protocol').BrowserPageToolRequest): Promise<import('@nexgile/shared/protocol').BrowserPageToolResult>

  /**
   * Changes by hand on a browser's page (SHW-5): how many are on it now, and whether the page of the code has the ones that were sent to the chat last
   * (null: none were). Missing where nobody changes a page by hand (a browser on the other side of a connection).
   */
  pageEditsOnPage?(id: string): number
  checkPageEdits?(id: string): Promise<import('@nexgile/shared/protocol').PageEditCheck[] | null>

  /**
   * The agent's emulation commands (BRW-10): make a session a phone, tablet or desktop (cookies
   * and sign-ins kept), emulate CSS media features, take it offline.
   */
  browserEmulationAsync(sessionId: string, browserSession: string | undefined, action: import('@nexgile/shared/protocol').BrowserEmulationAction): Promise<import('@nexgile/shared/protocol').BrowserEmulationResult>

  /**
   * A browser result with every test-account value the agent typed by name replaced by that name
   * (BRW-12), so the transcript never holds one.
   */
  redactBrowserSecretsAsync(sessionId: string, text: string): Promise<string>

  /** Bind a browser instance to a session */
  bindSession(id: string, sessionId: string, options?: { workspaceId?: string | null }): void

  /** Focus a browser instance window */
  focus(id: string): void

  /** Destroy a browser instance */
  destroyInstance(id: string): void

  /** Hide a browser instance window */
  hide(id: string): void

  /** Clear agent control overlay for all instances in a session */
  clearAgentControl(sessionId: string): void

  /** Clear agent control overlay for a specific instance */
  clearAgentControlForInstance(instanceId: string, sessionId?: string): { released: boolean; reason?: string }

  // -- Navigation ----------------------------------------------------------

  navigate(id: string, url: string): Promise<{ url: string; title: string }>
  goBack(id: string): Promise<void>
  goForward(id: string): Promise<void>

  // -- Interaction ---------------------------------------------------------

  getAccessibilitySnapshot(id: string): Promise<AccessibilitySnapshot>
  /** Older remote hosts resolve to undefined. */
  clickElement(id: string, ref: string, options?: { waitFor?: 'none' | 'navigation' | 'network-idle'; timeoutMs?: number }): Promise<BrowserClickResult | void>
  clickAtCoordinates(id: string, x: number, y: number): Promise<void>
  drag(id: string, x1: number, y1: number, x2: number, y2: number): Promise<void>
  /** Older remote hosts resolve to undefined. */
  fillElement(id: string, ref: string, value: string): Promise<BrowserTypeResult | void>
  typeText(id: string, text: string): Promise<BrowserTypeResult | void>
  selectOption(id: string, ref: string, value: string): Promise<void>
  setClipboard(id: string, text: string): Promise<void>
  getClipboard(id: string): Promise<string>
  scroll(id: string, direction: 'up' | 'down' | 'left' | 'right', amount?: number): Promise<void>
  sendKey(id: string, args: BrowserKeyArgs): Promise<void>
  uploadFile(id: string, ref: string, filePaths: string[]): Promise<unknown>
  evaluate(id: string, expression: string): Promise<unknown>

  // -- Screenshot ----------------------------------------------------------

  screenshot(id: string, options?: BrowserScreenshotOptions): Promise<BrowserScreenshotResult>
  screenshotRegion(id: string, target: BrowserScreenshotRegionTarget): Promise<BrowserScreenshotResult>

  // -- Monitoring ----------------------------------------------------------

  getConsoleLogs(id: string, options?: BrowserConsoleOptions): BrowserConsoleEntry[]
  windowResize(id: string, width: number, height: number): { width: number; height: number }
  getNetworkLogs(id: string, options?: BrowserNetworkOptions): BrowserNetworkEntry[]
  waitFor(id: string, args: BrowserWaitArgs): Promise<BrowserWaitResult>
  getDownloads(id: string, options?: BrowserDownloadOptions): Promise<BrowserDownloadEntry[]>
  detectSecurityChallenge(id: string): Promise<BrowserSecurityChallenge>
}
