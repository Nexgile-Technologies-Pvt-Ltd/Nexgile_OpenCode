/**
 * One of the agent's browsers in the cloud: a chat session's browser session (BRW-02; "main" by
 * default), with its page, the shared BrowserCDP on it, and what the agent reads of it: console and
 * network logs with the desktop's limits, downloads, steps and page health.
 *
 * The record outlives its page. A browser nobody used for a while is parked: its profile is kept
 * (on disk for `main`, in memory for a named session), its page and context closed, and the next
 * call opens it again at the same address, as a browser discards an idle tab. When Chromium goes
 * away the page goes too, and the next call starts the session again (reason `lost`).
 */

import type { BrowserContext, Page } from 'playwright-core'
import type { BrowserCDP, ElementGeometry } from '@nexgile/server-core/browser'
import type {
  BrowserConsoleEntry,
  BrowserDownloadEntry,
  BrowserNetworkEntry,
} from '@nexgile/server-core/handlers'
import {
  BROWSER_DIAGNOSTICS_KEPT,
  PageHealthTally,
  PageSpeedTally,
  StepLog,
  isBrowserFaviconRequest,
  type BrowserDevice,
  type BrowserDiagnostic,
  type BrowserDiagnosticFacts,
  type BrowserMediaState,
  type BrowserMock,
  type BrowserStep,
  type BrowserStepArtifact,
  type BrowserTakeoverEnded,
  type BrowserTakeoverHolder,
  type BrowserTakeoverState,
} from '@nexgile/shared/protocol'
import type { PageScripts } from './page-scripts'
import { traceConsole, traceRequest, type BrowserTraceLog } from './tracing'
import { createPauseRecord, type BrowserPauseRecord } from './pause'
import type { StorageState } from './profiles'

/** The desktop's limits (apps/electron browser-pane-manager/constants.ts). */
export const MAX_CONSOLE_LOG_ENTRIES = 500
export const MAX_NETWORK_LOG_ENTRIES = 500
export const MAX_DOWNLOAD_LOG_ENTRIES = 200
export const DEFAULT_WAIT_TIMEOUT_MS = 10_000
export const DEFAULT_WAIT_POLL_MS = 100

/** A request or response body kept for `network-request` (BRW-14), at most this many characters. */
export const NETWORK_BODY_MAX_CHARS = 64 * 1024

/** What a request of the network list keeps in full for `network-request` (BRW-14). */
export interface NetworkDetails {
  requestHeaders?: Record<string, string>
  requestBody?: string
  responseHeaders?: Record<string, string>
  statusLine?: string
  error?: string
  mockBody?: string
  /** The response body, read from the browser's own record of the request while the page holds it. */
  readBody?: () => Promise<Buffer | null>
}

export type HeadlessNetworkEntry = BrowserNetworkEntry & { details?: NetworkDetails }

/** What the agent did last, for an agent-mode screenshot's metadata. */
export interface LastAction {
  tool: string
  ref?: string
  status: 'succeeded' | 'failed'
  timestamp: number
  geometry?: ElementGeometry
}

/** The page of a browser that is open now. */
export interface LivePage {
  context: BrowserContext
  page: Page
  cdp: BrowserCDP
  /** The page's own CDP session for the agent's scripts and raw CDP. */
  scripts: PageScripts
  /** Saves a `main` profile every 60 s while it lives. */
  saveTimer: ReturnType<typeof setInterval> | null
  /** The host closes the page itself: its end is no loss. */
  closing?: true
  /** Requests started and not finished, for `wait network-idle`. */
  inFlight: number
  lastNetworkActivityAt: number
  /** A main-frame navigation is under way (no verdict on a security challenge mid-load). */
  loading: boolean
  /** The running `navigate`: Stop marks it and ends its wait. */
  navigation?: { stopped: boolean; end(): void }
  /** Why the network refused where the current navigation redirected to, for `navigate`'s error. */
  refusedNavigation?: string
  /** What the page now shown was asked for as, and how (`PUSH`: it changed its own address); `typed`: somebody gave the address. */
  arrived?: { url: string; method: string; typed: boolean }
  /** The address that `navigate` opens now. */
  typedAddress?: string
  /** Pages of the host's own that are being opened (SHW-9): they are no windows of the page. */
  opensAside?: number
  asides: Set<Page>
  /** The address whose "Site blocked" page the main frame shows (the site rules refused it). */
  blockedPage?: string
  /** The address whose load failed, while the page shows Chromium's own error page (`chrome-error:`, which is no address) */
  failedAddress?: string
  /** Redirects the site rules refused, by address: their page is replaced once it commits. */
  blockedRedirects: Map<string, import('@nexgile/server-core/browser/site-blocked').RefusedDecision>
  /** The element picker running in the page (RUN-14): the member it is for and its world. */
  picker?: { sub: string; contextId: number } | null
  /** Each member's workflow recorder's view of the page (RUN-18 step 6), by member. */
  workflows?: Map<string, import('./workflow-contents').PageWorkflowContents>
}

export interface HeadlessInstance {
  id: string
  /** The chat session the browser is for. */
  ownerSessionId: string
  /** The chat session whose turn holds it now; null between turns. */
  boundSessionId: string | null
  workspaceId: string | null
  /** BRW-02: "main" or the name the agent gave. */
  browserSession: string
  /** The member whose profile `main` uses (RUN-01's principal sub); null: the workspace's. */
  member: string | null
  /** Its cookies and storage are the profile on disk; false: they live in `memoryState` as long as the browser does. */
  savedProfile: boolean
  createdAt: number
  lastUsedAt: number

  live: LivePage | null
  /** Opening the page now (one open at a time). */
  opening: Promise<LivePage> | null
  /** Where the page was, to open it there again after parking. */
  url: string
  title: string
  /** The cookies and storage of a browser without a saved profile, while it is parked. */
  memoryState?: StorageState
  /** Calls on the page under way: a busy browser is never parked. */
  busy: number
  /** The changes by hand on its page (SHW-5), once somebody asked for them. */
  pageEditor?: import('@nexgile/server-core/browser/page-editor').PageEditor
  /** An element picker asked for and not running yet: a cancel before it runs ends it before it starts, and its member's input waits for `over`. */
  pickStarting?: { sub: string; cancelled: boolean; over: Promise<void> } | null
  /** A change the next call waits for (a new page size). */
  settling: Promise<void> | null
  canGoBack: boolean
  canGoForward: boolean
  /** When the current site's logs start: a request that started earlier is not listed (as on desktop). */
  logScopeStartedAt: number
  logOrigin: string | null

  viewport: { width: number; height: number }
  device: BrowserDevice | null
  media: BrowserMediaState
  offline: boolean
  mocks: BrowserMock[]
  /** Its own clipboard: the browser's one clipboard holds it only while this browser works. */
  clipboard: string

  consoleLogs: BrowserConsoleEntry[]
  networkLogs: HeadlessNetworkEntry[]
  downloads: BrowserDownloadEntry[]
  diagnostics: BrowserDiagnostic[]
  pageHealth: PageHealthTally
  pageSpeed: PageSpeedTally<string>
  steps: StepLog
  lastAction: LastAction | null
  /** The last screenshot command's picture, kept as a file for its step (BRW-05). */
  lastScreenshot: { buffer: Buffer; format: 'png' | 'jpeg' } | null
  /** The file the agent's command under way made (a recording, a trace), for its step to link (RUN-18). */
  pendingStepArtifact: BrowserStepArtifact | null
  /** Tracing (RUN-18): the steps, requests and console since `start-tracing`. */
  trace: BrowserTraceLog | null
  /** The agent's last intent ("Checking the sign-in form"), kept for RUN-14's live view. */
  agentIntent: { displayName?: string; intent?: string } | null
  /** What the page opened or asked while the agent worked (popups, dialogs), for the next result. */
  pageEvents: Array<{ seq: number; text: string }>

  /** RUN-14: a chat session's browser, or one a member opened in the Browser panel (+). */
  ownerType: 'session' | 'manual'
  /** The member who opened a manual browser. */
  openedBy: BrowserTakeoverHolder | null
  /** Who has the browser (BRW-03 in the cloud, `takeover.ts`). */
  takeover: BrowserTakeoverState | null
  /** How the last takeover ended, until the agent reads it. */
  takeoverEnded: BrowserTakeoverEnded | null
  /** When the holder took it (the idle hand-back counts from here or their last input). */
  takeoverHeldAt: number | null
  /** Pause, Step and Resume (BRW-04). */
  pause: BrowserPauseRecord
  /** Goes up with each change of the steps and the issues: the panel reads them again. */
  stepsRevision: number
  diagnosticsRevision: number
  /** Tells the host a step or an issue changed. */
  listsChanged: () => void
  /** Tells the host which step changed (a trace keeps it). */
  stepChanged: (step: BrowserStep) => void
}

export function newInstance(fields: Pick<HeadlessInstance, 'id' | 'ownerSessionId' | 'workspaceId' | 'browserSession' | 'member' | 'savedProfile'> & {
  now: number
  viewport: { width: number; height: number }
  ownerType?: HeadlessInstance['ownerType']
  openedBy?: BrowserTakeoverHolder | null
  /** A step or an issue was added or changed (the panel's step rail and issues list read them again). */
  onListsChanged?: () => void
  /** This step started, ended or changed. */
  onStepChanged?: (step: BrowserStep) => void
}): HeadlessInstance {
  const { now, viewport, ownerType, openedBy, onListsChanged, onStepChanged, ...rest } = fields
  const instance: HeadlessInstance = {
    ...rest,
    boundSessionId: rest.ownerSessionId,
    createdAt: now,
    lastUsedAt: now,
    live: null,
    opening: null,
    url: 'about:blank',
    title: '',
    busy: 0,
    settling: null,
    canGoBack: false,
    canGoForward: false,
    logScopeStartedAt: 0,
    logOrigin: null,
    viewport: { ...viewport },
    device: null,
    media: {},
    offline: false,
    mocks: [],
    clipboard: '',
    consoleLogs: [],
    networkLogs: [],
    downloads: [],
    diagnostics: [],
    pageHealth: new PageHealthTally(),
    pageSpeed: new PageSpeedTally<string>(),
    steps: new StepLog(rest.id, (step) => {
      instance.stepsRevision++
      instance.listsChanged()
      instance.stepChanged(step)
    }),
    lastAction: null,
    lastScreenshot: null,
    pendingStepArtifact: null,
    trace: null,
    agentIntent: null,
    pageEvents: [],
    ownerType: ownerType ?? 'session',
    openedBy: openedBy ?? null,
    takeover: null,
    takeoverEnded: null,
    takeoverHeldAt: null,
    pause: createPauseRecord(),
    stepsRevision: 0,
    diagnosticsRevision: 0,
    listsChanged: onListsChanged ?? (() => {}),
    stepChanged: onStepChanged ?? (() => {}),
  }
  return instance
}

function keepLast<T>(list: T[], max: number): void {
  if (list.length > max) list.splice(0, list.length - max)
}

export function pushConsole(instance: HeadlessInstance, entry: BrowserConsoleEntry): void {
  traceConsole(instance.trace, entry)
  instance.consoleLogs.push(entry)
  keepLast(instance.consoleLogs, MAX_CONSOLE_LOG_ENTRIES)
}

let networkSeq = 0
const entryStartedAt = new WeakMap<HeadlessNetworkEntry, number>()

/**
 * A page of another site committed: its logs start with its navigation (the desktop's
 * scopeLogsToCommittedPage). The same site keeps them.
 */
export function scopeLogsToPage(instance: HeadlessInstance, origin: string, navigationStartedAt: number): void {
  if (instance.logOrigin !== origin) {
    instance.logScopeStartedAt = navigationStartedAt
    instance.networkLogs = instance.networkLogs.filter(entry => (entryStartedAt.get(entry) ?? entry.timestamp) >= navigationStartedAt)
    instance.consoleLogs = []
  }
  instance.logOrigin = origin
}

/** A finished request: numbered for `network-request`, kept in full (BRW-14); one of an earlier site is not. */
export function pushNetwork(instance: HeadlessInstance, entry: HeadlessNetworkEntry, startedAt: number = entry.timestamp): void {
  // A trace keeps every request while it is on, of this site or the one before
  traceRequest(instance.trace, entry, startedAt)
  if (startedAt < instance.logScopeStartedAt) return
  entryStartedAt.set(entry, startedAt)
  entry.index = ++networkSeq
  instance.networkLogs.push(entry)
  keepLast(instance.networkLogs, MAX_NETWORK_LOG_ENTRIES)
}

export function pushDownload(instance: HeadlessInstance, entry: BrowserDownloadEntry): void {
  instance.downloads.push(entry)
  keepLast(instance.downloads, MAX_DOWNLOAD_LOG_ENTRIES)
}

let diagnosticSeq = 0

/** One issue on the page (BRW-06): kept for RUN-14's list, counted for the next page-health line. */
export function recordDiagnostic(instance: HeadlessInstance, facts: BrowserDiagnosticFacts): void {
  const entry: BrowserDiagnostic = {
    ...facts,
    id: ++diagnosticSeq,
    at: facts.at ?? Date.now(),
    ...(facts.pageUrl || !instance.url || instance.url === 'about:blank' ? {} : { pageUrl: instance.url }),
  }
  instance.diagnostics.push(entry)
  keepLast(instance.diagnostics, BROWSER_DIAGNOSTICS_KEPT)
  instance.diagnosticsRevision++
  instance.listsChanged()
  // The icon a browser asks for on its own is listed, never counted
  if (!(entry.kind === 'request' && entry.url && isBrowserFaviconRequest(entry.url))) instance.pageHealth.note(entry)
}

let pageEventSeq = 0

/** Something the page did that the agent's next result should say (a popup closed, a dialog dismissed). */
export function notePageEvent(instance: HeadlessInstance, text: string): void {
  instance.pageEvents.push({ seq: ++pageEventSeq, text })
  keepLast(instance.pageEvents, 20)
}

export function pageEventMark(): number {
  return pageEventSeq
}

/** What the page did since `mark`, in one block of lines, or undefined. */
export function pageEventsSince(instance: HeadlessInstance, mark: number): string | undefined {
  const lines = [...new Set(instance.pageEvents.filter(event => event.seq > mark).map(event => event.text))]
  return lines.length > 0 ? lines.join('\n') : undefined
}

/**
 * Playwright's resource type in the desktop's words (Electron's `webRequest`), so `network --type`
 * and page health read the same in both: `document` is `mainFrame` or `subFrame`, `fetch` is `xhr`.
 */
export function desktopResourceType(type: string, isMainFrame: boolean): string {
  switch (type) {
    case 'document': return isMainFrame ? 'mainFrame' : 'subFrame'
    case 'fetch':
    case 'xhr':
    case 'eventsource': return 'xhr'
    case 'websocket': return 'webSocket'
    case 'texttrack': return 'media'
    case 'manifest': return 'other'
    case 'stylesheet':
    case 'script':
    case 'image':
    case 'font':
    case 'media':
    case 'ping': return type
    default: return 'other'
  }
}

/** The page's console level in the desktop's words (Electron's levels: debug is `log`, log is `info`). */
export function desktopConsoleLevel(type: string): BrowserConsoleEntry['level'] {
  if (type === 'error' || type === 'assert') return 'error'
  if (type === 'warning') return 'warn'
  if (type === 'debug') return 'log'
  return 'info'
}

/** Electron's console level number for `consoleDiagnostic` (0 debug, 1 info, 2 warning, 3 error). */
export function electronConsoleLevel(type: string): number {
  if (type === 'error' || type === 'assert') return 3
  if (type === 'warning') return 2
  if (type === 'debug') return 0
  return 1
}
