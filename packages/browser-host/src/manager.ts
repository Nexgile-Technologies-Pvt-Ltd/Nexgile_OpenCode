/**
 * `IBrowserPaneManager` on headless Chromium (RUN-06 milestone 2): the agent's browser on a cloud
 * runner, with the desktop's tool results.
 *
 * One record per chat session and browser session (BRW-02, "main" by default). Its page opens on the
 * first call that needs it, in a browser context of its own: `main` with the member's saved profile
 * (`<configDir>/browser/profiles/<member>/main/storage.json`, saved every minute and on close), a
 * named session with an empty one kept in memory. A page nobody used for ten minutes is parked
 * (profile kept, context closed) and opens again at the same address on the next call; Chromium
 * itself closes when no page has been open for ten minutes. When Chromium goes away every open
 * session ends as `lost`, and the next call starts it again and is told so.
 *
 * Every request of the page goes through `network.check` (RUN-06's network modes, milestone 3):
 * refused requests fail as blocked by the client, before anything leaves the browser. Service
 * workers are off (their requests would pass no check) and WebSockets are checked too.
 *
 * What the cloud has no window for: `focus` says there is no window (the agent tells the user), the
 * user cannot take over yet (RUN-14), dialogs are dismissed and popups closed (and the next result
 * says so), recordings, page cards and test accounts are refused with a sentence the agent passes on.
 */

import { randomUUID } from 'node:crypto'
import { copyFileSync, cpSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, normalize, relative } from 'node:path'
import type { BrowserContext, Page, Request, Route, WebSocketRoute } from 'playwright-core'
import {
  BrowserCDP,
  PAGE_SPEED_SCRIPT,
  PAGE_SPEED_SIGNAL_PREFIX,
  SECURITY_CHALLENGE_CONFIRM_DELAY_MS,
  SECURITY_CHALLENGE_PAGE_SCRIPT,
  classifySecurityChallenge,
  consoleDiagnostic,
  countActionableAxNodes,
  noSecurityChallenge,
  requestDiagnostic,
  type ElementGeometry,
  type SecurityChallengeFacts,
} from '@nexgile/server-core/browser'
import { BLOCKED_PAGE_TITLE, buildBlockedPageHtml, SitePolicyBlockedError, type RefusedDecision } from '@nexgile/server-core/browser/site-blocked'
import { PageEditor, PAGE_EDITS_FILE, type EditablePage } from '@nexgile/server-core/browser/page-editor'
import {
  CANCEL_PICKER_SCRIPT,
  DEEP_PICKER_SCRIPT,
  FIELD_PICKER_BINDING,
  PAGE_CARDS_SCRIPT,
  PICKER_SCRIPT,
  PRINT_BINDING,
  checkedPickedElement,
  elementAtScript,
  isPickedElement,
  visibleCrop,
} from '@nexgile/server-core/browser/page-picker'
import type { SitePolicyDecision } from '@nexgile/shared/config/browser-site-policy'
import { noteRefusedWork } from '@nexgile/shared/rule-sets/refused-work'
import { environmentForUrl } from '@nexgile/shared/config/browser-test-accounts'
import { loadFailure, loadGivenUp, loadStopped } from '@nexgile/shared/utils/load-failure'
import { typedHostAddress, typedSearchAddress } from '@nexgile/shared/utils/typed-address'
import {
  getWorkspaceAllowedDirs,
  type AccessibilitySnapshot,
  type BrowserPanelCaller,
  type BrowserPanelSignInAction,
  type BrowserPanelSignInAnswer,
  type BrowserStepArtifactOpened,
  type CreateBrowserInstanceOptions,
  type DockRect,
  type IBrowserLiveViewHost,
  type IBrowserPanelHost,
  type BrowserClickResult,
  type BrowserTypeResult,
  type BrowserConsoleEntry,
  type BrowserConsoleOptions,
  type BrowserDownloadEntry,
  type BrowserDownloadOptions,
  type BrowserFilm,
  type BrowserFilmMark,
  type BrowserInstanceSnapshot,
  type BrowserKeyArgs,
  type BrowserNetworkEntry,
  type BrowserNetworkOptions,
  type BrowserScreenshotOptions,
  type BrowserScreenshotRegionTarget,
  type BrowserScreenshotResult,
  type BrowserWaitArgs,
  type BrowserWaitResult,
  type IBrowserPaneManager,
} from '@nexgile/server-core/handlers'
import { browserStorageIsSessions } from '@nexgile/server-core/browser/own-storage'
import { realSystemRefusal } from '@nexgile/server-core/browser/real-system'
import { tryOutRefusal } from '@nexgile/server-core/browser/try-out-sessions'
import { readTypedSecretsProject, type TypedSecretsProject, type TypedText } from '@nexgile/server-core/browser/typed-secrets'
import {
  BROWSER_DEVICE_INFO,
  BROWSER_LIVE_VIEW_LIMITS,
  BROWSER_LIVE_VIEW_MESSAGES,
  BROWSER_STEP_THUMBNAIL,
  CodedError,
  DEFAULT_BROWSER_SESSION,
  clampViewSize,
  NO_THUMBNAIL_COMMANDS,
  PAGE_HEALTH_LABEL,
  RPC_CHANNELS,
  browserMockFor,
  browserMockedLine,
  captionForBrowserCommand,
  displayStepUrl,
  formatBrowserMockList,
  formatPageHealth,
  isMobileBrowserDevice,
  isPageSpeedMetric,
  normalizeBrowserSessionName,
  summarizeBrowserStepFailure,
  type BrowserAnnotateCapture,
  type BrowserDiagnostic,
  type BrowserEmptyStateLaunchPayload,
  type BrowserEmptyStateLaunchResult,
  type BrowserEmulationAction,
  type BrowserEmulationResult,
  type BrowserInstanceInfo,
  type BrowserPageCardAction,
  type BrowserPageCardAnswer,
  type BrowserPageCardStatus,
  type BrowserPageToolRequest,
  type BrowserPageToolResult,
  type BrowserPanelFrame,
  type BrowserPanelInput,
  type BrowserPanelInputResult,
  type BrowserPanelViewSize,
  type BrowserPanelWatchOptions,
  type BrowserPanelWatchResult,
  type BrowserPickedElement,
  type BrowserPickResult,
  type PageEditCheck,
  type BrowserRecordingAction,
  type BrowserRecordingResult,
  type BrowserRecordingSummary,
  type BrowserSecurityChallenge,
  type BrowserSessionEndReason,
  type BrowserStepAction,
  type BrowserStepArtifact,
  type BrowserStepArtifactKind,
  type BrowserStep,
  type BrowserTakeoverAction,
  type BrowserTakeoverPanelAction,
  type BrowserTakeoverStatus,
} from '@nexgile/shared/protocol'
import { CHROMIUM_IDLE_CLOSE_MS, ChromiumHost, type ChromiumLauncher } from './chromium'
import { settled, unlessItHangs, type HungPageLimits } from './hung-page'
import { cdpEmulationOf, emulate } from './emulation'
import {
  DEFAULT_WAIT_POLL_MS,
  DEFAULT_WAIT_TIMEOUT_MS,
  NETWORK_BODY_MAX_CHARS,
  desktopConsoleLevel,
  desktopResourceType,
  electronConsoleLevel,
  newInstance,
  notePageEvent,
  pageEventMark,
  pushConsole,
  pushDownload,
  pushNetwork,
  recordDiagnostic,
  scopeLogsToPage,
  type HeadlessInstance,
  type HeadlessNetworkEntry,
  type LivePage,
} from './instances'
import { BrowserLiveView, type LiveViewClock } from './live-view'
import { SILENT_LOG, hostForLog, type BrowserHostLog } from './log'
import type { BrowserMetrics } from './metrics'
import { redactingLog, TestAccounts, type BrowserSecretStore, type SecretTypedEvent } from './secrets'
import type { ForgottenSignIns } from '@nexgile/server-core/handlers/rpc/browser-settings'
import { NOT_TO_SHARE, SharedSignIns, type SharedSignInsHost, type SharedSignInsPlatform } from './shared-sign-ins'
import { SignIns, type SignInBrowser, type SignInStore } from './sign-ins'
import { FilmCovers } from './film/cover'
import { BrowserFilms } from './film/film'
import { openFilmPage, type FilmPage } from './film/page'
import { BrowserRecordings, describeRecording, openRecorderPage, stoppedOnItsOwn, type BrowserRecordingEvent, type RecorderPage, RECORDING_LIMITS } from './recording'
import { pageWorkflowContents } from './workflow-contents'
import { WORKFLOW_SIGNAL_PREFIX, type RecordableContents } from '@nexgile/server-core/browser/workflow-recorder'
import { BrowserTracing } from './tracing'
import { schemeRefusal, type BrowserLocalAnswer, type BrowserNetwork, type BrowserNetworkDecision, type BrowserRefusalReason } from './network'
import { CLIPBOARD_READ_BINDING, CLIPBOARD_SCRIPT, CLIPBOARD_WRITE_BINDING, POPUP_BINDING, POPUP_SCRIPT, PageScripts } from './page-scripts'
import { headlessPageTool } from './page-tools'
import { PageCards } from './page-cards'
import { InputQueue, InputRate, applyInput, checkInput, type InputDialogWatch, type PointerState } from './panel-input'
import { pauseStateOf } from './pause'
import {
  agentAction,
  assertMayAnswerCard,
  assertMayClose,
  assertMayControl,
  assertMayResize,
  assertMayView,
  endIdleTakeovers,
  endRequestForStop,
  forbidden,
  handBackForMessage,
  inputRefusal,
  noteHolderInput,
  panelAction,
  privateTo,
  type TakeoverHost,
} from './takeover'
import {
  DEFAULT_VIEWPORT,
  PROFILE_SAVE_INTERVAL_MS,
  downloadsDirOf,
  loadStorageState,
  mainProfileFile,
  safeDownloadName,
  uniqueFilename,
  writeStorageState,
  type StorageState,
} from './profiles'
import { pictureOfPage } from './page-picture'
import { saveNamedScreenshot, screenshot as takeScreenshot, screenshotRegion as takeScreenshotRegion } from './screenshots'
import { BrowserSitePolicyCheck, type SitePolicySource } from './site-policy'
import { checkUploadPaths, type UploadRules } from './uploads'
import { playwrightCdpTarget, refreshTitle } from './playwright-target'
import { hasCloudRight } from '@nexgile/shared/protocol/cloud-rights'

/** A page nobody used for this long is parked: its profile kept, its context closed. */
export const PAGE_PARK_AFTER_MS = 10 * 60_000
/** How long a page has to give its part of the profile before it is closed without its answer. */
const PAGE_STORAGE_MS = 3_000
/** How often parked pages and an idle Chromium are looked for. */
export const SWEEP_INTERVAL_MS = 60_000
/** How often the kill switch is looked at while a page is open (within one heartbeat, 30 s). */
export const SWITCH_CHECK_INTERVAL_MS = 10_000

/**
 * RUN-06 step 9 (Proposed): pages open at once on the runner, browsers (named browser sessions) per
 * chat, bytes per download and bytes of downloads per session folder.
 */
export const BROWSER_LIMITS = {
  livePages: 4,
  browsersPerChat: 8,
  downloadBytes: 1024 ** 3,
  sessionDownloadBytes: 5 * 1024 ** 3,
} as const
export type BrowserLimits = { [K in keyof typeof BROWSER_LIMITS]: number }

/** The answer of every browser call while the kill switch (`cloud.browser_tool`) is on. */
export const BROWSER_SWITCHED_OFF = 'The browser is switched off for this workspace right now.'
/** How often a download's size is looked at. */
const DOWNLOAD_WATCH_MS = 200

/** Where a page is, for the agent: its origin, or "an empty page". */
function whereFor(url: string | undefined): string {
  return !url || url === 'about:blank' ? 'an empty page' : hostForLog(url)
}

function sizeText(bytes: number): string {
  return bytes >= 1024 ** 3 ? `${Number((bytes / 1024 ** 3).toFixed(1))} GiB` : `${Math.round(bytes / 1024 ** 2)} MiB`
}
/** The longest page `navigate` waits for, as on desktop. */
export const NAVIGATION_TIMEOUT_MS = 30_000
/** RUN-14: the longest the live view waits for a resized page to paint before it starts again. */
export const PAINT_SETTLE_MS = 500
/** The page sizes `window-resize` gives: up to the largest screenshot (1280 x 4000). */
export const RESIZE_LIMITS = { minWidth: 320, maxWidth: 1280, minHeight: 240, maxHeight: 4000 } as const

export const NO_WINDOW_MESSAGE = 'The cloud browser has no window to show: it runs on the runner, out of sight. Its pages are read with snapshot and screenshot.'
/** The live view's tap a recording takes its frames from (RUN-18). */
const RECORDING_TAP = 'recording'
/** The one a film takes its pictures from (CWK-5). */
const FILM_TAP = 'film'

/** The step under way (or the last one), as a GIF's caption; else the page's title (the desktop's). */
function stepCaption(instance: HeadlessInstance): string {
  const steps = instance.steps.list()
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i]!
    if (step.status !== 'note') return step.label
  }
  return instance.title && instance.title !== 'New Tab' ? instance.title : ''
}

/** Whether the page shows a visible password field (the desktop's check that a sign-in went through). */
const SHOWS_PASSWORD_FIELD_SCRIPT = `Array.from(document.querySelectorAll('input[type=password]')).some(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden' })`

export interface HeadlessBrowserPaneManagerOptions {
  /** The runner's config folder (`NEXGILE_CONFIG_DIR`): profiles and step files go under `browser/`. */
  configDir: string
  /** Which requests may leave the browser (milestone 3's modes; `loopbackOnlyNetwork` in tests). */
  network: BrowserNetwork
  log?: BrowserHostLog
  /** Starts Chromium (tests pass their own); `chromium.launch` with the sandbox on otherwise. */
  launch?: ChromiumLauncher
  executablePath?: string
  /** Extra Chromium flags (the runner's limits). */
  chromiumArgs?: string[]
  /** The member whose `main` profile a chat session uses (RUN-01's principal sub); null: the workspace's. */
  memberOf?: (sessionId: string) => string | null
  /** Changing a page by hand is switched off (SHW-5): the agent's `check-edits` says so. */
  isPageEditsOff?: () => boolean
  /** The project folder whose `.nexgile/browser.json` applies to a session. */
  projectFolderOf?: (sessionId: string, workspaceId: string | null) => string | null
  /**
   * CTL-3: why whoever the browser works for has none of its saved sign-ins and test accounts, or undefined. `sessionId`: the chat whose agent uses
   * it; null for a person's own browser, whose `member` it is. A browser that is open keeps the sign-ins that it has.
   */
  signInsRefusal?: (of: { sessionId: string | null; member: string | null }) => string | undefined
  /** SHW-9: the platform that keeps sign-ins for the whole organisation. */
  sharedSignIns?: SharedSignInsPlatform
  /** Settings' site lists and the project files' rules (`storedSitePolicySource`; `NO_SITE_RULES` in tests). */
  sitePolicy: SitePolicySource
  /** Which files a page may be given; the workspace's folders under server-core's rules by default. */
  uploadRules?: (workspaceId: string | null) => UploadRules
  viewport?: { width: number; height: number }
  /** When a page that does not answer counts as hung (`HUNG_PAGE_LIMITS`; short in tests). */
  hungPage?: HungPageLimits
  now?: () => number
  parkAfterMs?: number
  chromiumIdleCloseMs?: number
  /** Look for idle pages on a timer (off in unit tests that sweep by hand). */
  sweep?: boolean
  /** RUN-06's limits; `BROWSER_LIMITS` for any left out. */
  limits?: Partial<BrowserLimits>
  /**
   * The kill switch (RUN-08's `isFeatureDisabled('cloud.browser_tool')`): while it answers true every
   * call that needs a page is refused with `BROWSER_SWITCHED_OFF`, open pages end as `lost` and Chromium closes.
   */
  isSwitchedOff?: () => boolean
  /** The counters RUN-12 exports: refusals by reason, crashes, pages open. */
  metrics?: BrowserMetrics
  /** The live view's timers (RUN-14; tests pass a fake clock). */
  liveViewClock?: LiveViewClock
  /** A member who has a browser and sends no input for this long hands it back (default 10 minutes). */
  takeoverIdleMs?: number
  /** RUN-18: where `secret:<key>` values are read (default: RUN-04's credential store). */
  secretStore?: BrowserSecretStore
  /** RUN-18: each typing by name, for the runner's `browser.secret_typed` log event (names, never a value). */
  onSecretTyped?: (event: SecretTypedEvent) => void
  /** RUN-18: where saved sign-ins are kept (default: the credential store). */
  signInStore?: SignInStore
  /** RUN-18: how long after a page commits it is looked at for a password field (default 600 ms). */
  signInCheckDelayMs?: number
  /**
   * RUN-18: a folder's `.nexgile/browser.json` and its approval (default: the config's approvals; #793: for a test run's
   * session of a project's agent workspace, the approval and values the platform sent with the turn).
   */
  readProject?: (folder: string | null, sessionId?: string | null) => TypedSecretsProject | null
  /** RUN-18: each recording that ended, for the runner's `browser.recording` log event. */
  onRecording?: (event: BrowserRecordingEvent) => void
  /** RUN-18: a recording's limits (default 10 minutes and 200 MB) and clock (tests pass their own). */
  recordingLimits?: Partial<typeof RECORDING_LIMITS>
  recordingClock?: { now(): number; every(ms: number, run: () => void): () => void }
  /** RUN-18: the recorder page (default: a page of its own on the runner's Chromium). */
  openRecorder?: () => Promise<RecorderPage>
  /** CWK-5: the page that draws and encodes a film (default: one of its own on the runner's Chromium). */
  openFilmPage?: () => Promise<FilmPage>
}

/**
 * Puts `why` in the place of the sentence on Chromium's error page: a link to a site the workspace may not reach said
 * "might be temporarily down or it may have moved permanently", and only the address box named the reason.
 */
function errorPageScript(why: string): string {
  return `(() => {
    const say = () => {
      const line = document.querySelector('#main-message p') ?? document.body.appendChild(document.createElement('p'))
      line.textContent = ${JSON.stringify(why)}
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', say)
    else say()
  })()`
}

/** How long a failed navigation waits for Chromium's error page to commit. */
export const ERROR_PAGE_WAIT_MS = 2_000

/**
 * Watches for the error page of the navigation about to start: `settled` waits until it is there. Its address is no sign
 * of that, because the page may show the error page of an earlier navigation.
 */
function watchForErrorPage(page: import('playwright-core').Page): { settled: () => Promise<void>; dispose: () => void } {
  let commit = (): void => {}
  const committed = new Promise<void>((resolve) => { commit = resolve })
  const onCommit = (frame: import('playwright-core').Frame): void => {
    if (frame === page.mainFrame() && frame.url().startsWith('chrome-error:')) commit()
  }
  page.on('framenavigated', onCommit)
  return {
    settled: async () => {
      if (page.isClosed()) return
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([committed, new Promise<void>((resolve) => { timer = setTimeout(resolve, ERROR_PAGE_WAIT_MS) })])
      clearTimeout(timer)
    },
    dispose: () => { page.off('framenavigated', onCommit) },
  }
}

function originOf(url: string): string {
  try {
    return new URL(url).origin
  } catch {
    return 'null'
  }
}

function sessionKey(sessionId: string, browserSession: string): string {
  return `${sessionId}\u0000${browserSession}`
}

/** What the agent or a person typed, as the desktop resolves an address: a host gets its scheme, anything else is searched. */
export function normalizeNavigationUrl(url: string): string {
  const trimmed = url.trim()
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
  if (hasScheme || trimmed.startsWith('about:') || /^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^[\w-]+(?:\.[\w-]+)*:\d+/.test(trimmed)) return trimmed
  return typedHostAddress(trimmed) ?? typedSearchAddress(trimmed)
}

/** Whether a request is of a page of the host's own (SHW-9). One whose page is not known yet counts as one while there is any. */
function isAside(live: LivePage | null, request: Request): boolean {
  if (!live || live.asides.size === 0) return false
  try {
    return live.asides.has(request.frame().page())
  } catch {
    return true
  }
}

/** Requests a route may answer: the page's own requests over http(s), not page or frame loads and not CORS preflights. */
function mockMayAnswer(request: Request): boolean {
  if (request.resourceType() === 'document') return false
  if (request.method().toUpperCase() === 'OPTIONS') return false
  return /^https?:\/\//i.test(request.url())
}

const NULL_BODY_STATUSES = new Set([204, 205, 304])


function fileSize(path: string): number | null {
  try {
    return statSync(path).size
  } catch {
    return null
  }
}

/** The bytes of the files directly in a downloads folder. */
function folderBytes(dir: string): number {
  try {
    return readdirSync(dir, { withFileTypes: true }).reduce((sum, entry) => sum + (entry.isFile() ? fileSize(join(dir, entry.name)) ?? 0 : 0), 0)
  } catch {
    return 0
  }
}

function withTimeout<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms)
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

/** Whether `path` is `dir` or inside it. */
function isInside(dir: string, path: string): boolean {
  const rel = relative(normalize(dir), normalize(path))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** How long the state push of a step or an issue waits for more (RUN-14). */
export const LIST_STATE_DELAY_MS = 250
/** `browser-pane:interacted` goes at most this often per browser. */
const INTERACTED_EVERY_MS = 1_000
/** An id the panel may give a manual browser. */
const MANUAL_BROWSER_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
/** The isolated world the element picker and Annotate's look-ups run in. */
const PICKER_WORLD_NAME = '__nexgile_picker'

/**
 * What each per-browser panel channel is, for `checkPanelCall`: a page call (input), a look at the
 * page, a change that is not input (clearing the issues, stopping a picker), or closing it. Takeover,
 * page cards and starting the picker check their own callers.
 */
const PANEL_CALL_KINDS = new Map<string, 'control' | 'view' | 'act' | 'close'>([
  [RPC_CHANNELS.browserPane.NAVIGATE, 'control'],
  [RPC_CHANNELS.browserPane.GO_BACK, 'control'],
  [RPC_CHANNELS.browserPane.GO_FORWARD, 'control'],
  [RPC_CHANNELS.browserPane.RELOAD, 'control'],
  [RPC_CHANNELS.browserPane.STOP, 'control'],
  [RPC_CHANNELS.browserPane.CLICK, 'control'],
  [RPC_CHANNELS.browserPane.FILL, 'control'],
  [RPC_CHANNELS.browserPane.SELECT, 'control'],
  [RPC_CHANNELS.browserPane.SCROLL, 'control'],
  [RPC_CHANNELS.browserPane.EVALUATE, 'control'],
  [RPC_CHANNELS.browserPane.SNAPSHOT, 'view'],
  [RPC_CHANNELS.browserPane.SCREENSHOT, 'view'],
  [RPC_CHANNELS.browserPane.ELEMENT_AT, 'view'],
  [RPC_CHANNELS.browserPane.CAPTURE_FOR_ANNOTATE, 'view'],
  // Changes by hand (SHW-5): the list is a look, the rest changes what the page shows
  [RPC_CHANNELS.browserPane.PAGE_EDITS, 'view'],
  [RPC_CHANNELS.browserPane.LOOK_AT_ELEMENT, 'act'],
  [RPC_CHANNELS.browserPane.EDIT_PAGE, 'act'],
  [RPC_CHANNELS.browserPane.EDIT_PICTURES, 'act'],
  [RPC_CHANNELS.browserPane.DIAGNOSTICS, 'view'],
  [RPC_CHANNELS.browserPane.STEPS, 'view'],
  [RPC_CHANNELS.browserPane.OPEN_STEP_ARTIFACT, 'view'],
  [RPC_CHANNELS.browserPane.CLEAR_DIAGNOSTICS, 'act'],
  [RPC_CHANNELS.browserPane.CANCEL_PICK, 'act'],
  [RPC_CHANNELS.browserPane.SIGN_IN, 'act'],
  [RPC_CHANNELS.browserPane.RECORD, 'act'],
  // Recording a workflow (RUN-18 step 6): as Record, the member's own recorder in the page
  [RPC_CHANNELS.browserWorkflow.START, 'act'],
  [RPC_CHANNELS.browserPane.DESTROY, 'close'],
  [RPC_CHANNELS.browserPane.CLOSE_SESSION, 'close'],
])

/** The takeover as the Browser panel shows it (`BrowserInstanceInfo.takeover`). */
function takeoverInfo(takeover: NonNullable<HeadlessInstance['takeover']>): NonNullable<BrowserInstanceInfo['takeover']> {
  return {
    kind: takeover.kind,
    since: takeover.since,
    ...(takeover.reason ? { reason: takeover.reason } : {}),
    ...(takeover.expiresAt !== undefined ? { expiresAt: takeover.expiresAt } : {}),
    ...(takeover.awaiting ? { awaiting: { ...takeover.awaiting } } : {}),
    ...(takeover.holder ? { holder: { ...takeover.holder } } : {}),
    ...(takeover.signingIn ? { signingIn: true } : {}),
  }
}

export class HeadlessBrowserPaneManager implements IBrowserPanelHost, IBrowserLiveViewHost {
  /** One runner serves several members: each chat lists and reaches only its own browsers. */
  readonly chatScoped = true
  private readonly instances = new Map<string, HeadlessInstance>()
  /** Why a session's browser ended since its last call (`closed`, `lost`), until a call reads it. */
  private readonly ended = new Map<string, { reason: BrowserSessionEndReason; detail?: string }>()
  private readonly intents = new Map<string, { displayName?: string; intent?: string }>()
  private readonly chromium: ChromiumHost
  private readonly log: BrowserHostLog
  private readonly now: () => number
  private sessionPathResolver: ((sessionId: string) => string | null) | null = null
  private sweepTimer: ReturnType<typeof setInterval> | null = null
  /** When the last page closed or parked; Chromium closes once none has been open for a while. */
  private noPageSince: number | null = null
  private shuttingDown = false
  /** Requests the network refused, mocked or answered offline: listed as the desktop lists them. */
  private readonly refused = new WeakSet<Request>()
  /** Requests the site rules refused, with why (a main frame then shows the "Site blocked" page). */
  private readonly siteBlocked = new WeakMap<Request, RefusedDecision>()
  private readonly sites: BrowserSitePolicyCheck
  private readonly mocked = new WeakMap<Request, string>()
  private readonly requestStartedAt = new WeakMap<Request, number>()
  /** The last popup the page said it opened, so a popup is told once. */
  private readonly lastPopupAt = new WeakMap<HeadlessInstance, number>()
  /** Pages that went away on their own, until Chromium says whether it went too. */
  private readonly pendingLost = new Set<HeadlessInstance>()
  private readonly limits: BrowserLimits
  private switchTimer: ReturnType<typeof setInterval> | null = null
  /** Downloads under way, by the session folder they go to: their bytes so far. */
  private readonly downloading = new Map<string, Map<string, number>>()
  /** RUN-14: where the Browser panel's state pushes go (`browser-pane:state-changed`, `removed`, `interacted`). */
  private readonly stateListeners: Array<(info: BrowserInstanceInfo) => void> = []
  private readonly removedListeners: Array<(id: string, end?: 'lost') => void> = []
  private readonly interactedListeners: Array<(id: string) => void> = []
  /** Steps and issues change often: their state push waits a moment and goes once. */
  private readonly stateTimers = new Map<string, ReturnType<typeof setTimeout>>()
  /** The member each client is (from its calls), for who may see a browser's picture. */
  private readonly clientSubs = new Map<string, string>()
  private readonly takeovers: TakeoverHost
  /** RUN-18: test accounts typed by name, and the list of values typed (redacted from every result). */
  private readonly accounts: TestAccounts
  /** RUN-18: saved sign-ins of the project's test environments. */
  private readonly signIns: SignIns
  /** SHW-9: the ones that hold for the whole organisation; null: this runner has no platform that keeps them. */
  private readonly shared: SharedSignIns | null
  /** GIF and video recordings (RUN-18 step 5). */
  private readonly recordings: BrowserRecordings<HeadlessInstance>
  /** Films of what a chat's browsers show (CWK-5). */
  private readonly films: BrowserFilms<HeadlessInstance>
  /** The passwords that a page would show in one. */
  private readonly filmCovers = new FilmCovers()
  /** Traces (RUN-18 step 5). */
  private readonly tracing: BrowserTracing<HeadlessInstance>
  /** RUN-14: the page's dialogs, file choosers, print requests and pickers, as panel cards. */
  private readonly cards: PageCards<HeadlessInstance>
  /** When each browser last told the panel a person used it (`browser-pane:interacted`). */
  private readonly lastInteractedAt = new Map<string, number>()
  /** RUN-14: the pictures of each watched browser, for the clients that watch it. */
  private readonly liveView: BrowserLiveView
  private readonly framePushers: Array<(clientId: string, instanceId: string, frame: BrowserPanelFrame) => void> = []
  private readonly inputRate: InputRate
  private readonly inputQueues = new WeakMap<HeadlessInstance, InputQueue>()
  private readonly pointers = new WeakMap<HeadlessInstance, PointerState>()
  /** Input calls waiting to hear that a dialog opened on the browser's page (it holds their event). */
  private readonly dialogWaiters = new WeakMap<HeadlessInstance, Set<() => void>>()

  constructor(private readonly options: HeadlessBrowserPaneManagerOptions) {
    this.now = options.now ?? Date.now
    this.accounts = new TestAccounts({
      ...(options.secretStore ? { store: options.secretStore } : {}),
      ...(options.metrics ? { metrics: options.metrics } : {}),
      ...(options.onSecretTyped ? { onTyped: options.onSecretTyped } : {}),
    })
    // No line of the browser host ever carries a value typed by name
    this.log = redactingLog(options.log ?? SILENT_LOG, text => this.accounts.redact(text))
    this.sites = new BrowserSitePolicyCheck(options.sitePolicy, this.log)
    this.limits = { ...BROWSER_LIMITS, ...options.limits }
    this.inputRate = new InputRate(BROWSER_LIVE_VIEW_LIMITS.eventsPerSecond, () => (options.liveViewClock ?? { now: Date.now }).now())
    this.liveView = new BrowserLiveView({
      source: {
        exists: id => this.instances.has(id),
        pageSize: (id) => {
          const instance = this.instances.get(id)
          return instance ? this.pageSizeOf(instance) : null
        },
        start: async (id, onFrame, box) => {
          const instance = this.require(id)
          const live = await this.use(instance)
          await live.cdp.startScreencast(onFrame, box)
        },
        stop: async (id) => {
          await this.instances.get(id)?.live?.cdp.stopScreencast()
        },
      },
      push: (clientId, instanceId, frame) => {
        for (const push of this.framePushers) push(clientId, instanceId, frame)
      },
      // While a member has the browser for the agent's request or security check, only they see it
      mayView: (instanceId, clientId) => {
        const instance = this.instances.get(instanceId)
        const only = instance ? privateTo(instance) : null
        return only === null || this.clientSubs.get(clientId) === only
      },
      clock: options.liveViewClock,
      log: this.log,
      metrics: options.metrics,
    })
    this.takeovers = {
      now: () => this.now(),
      log: this.log,
      changed: (instance) => {
        // A recording pauses while a person has the browser, or the agent waits for one (RUN-18)
        this.recordings.setPaused(instance as HeadlessInstance, !!instance.takeover)
        if (!instance.takeover) this.films.handedBack(instance as HeadlessInstance)
        this.emitStateChange(instance as HeadlessInstance)
      },
      noteStep: (instance, text) => { (instance as HeadlessInstance).steps.note(text, { url: this.stepUrl(instance as HeadlessInstance) }, this.now()) },
      viewersChanged: instance => this.liveView.refreshViewers(instance.id),
      ended: (instance) => {
        this.signIns.handedBack(instance as HeadlessInstance)
        this.shared?.handedBack(instance as HeadlessInstance)
      },
      metrics: options.metrics,
      idleMs: options.takeoverIdleMs,
    }
    this.signIns = new SignIns({
      now: () => this.now(),
      log: this.log,
      ...(options.metrics ? { metrics: options.metrics } : {}),
      ...(options.signInStore ? { store: options.signInStore } : {}),
      ...(options.signInCheckDelayMs !== undefined ? { checkDelayMs: options.signInCheckDelayMs } : {}),
      project: browser => this.projectOf(browser as HeadlessInstance),
      changed: browser => this.emitStateChange(browser as HeadlessInstance),
      noteStep: (browser, text) => { (browser as HeadlessInstance).steps.note(text, { url: this.stepUrl(browser as HeadlessInstance) }, this.now()) },
      showsPasswordField: browser => this.showsPasswordField(browser as HeadlessInstance),
      refusal: browser => this.signInsKept(browser as HeadlessInstance),
      context: browser => (browser as HeadlessInstance).live?.context ?? null,
      signedIn: (browser, environment) => this.shared?.signedInItself(browser, environment),
    })
    this.shared = options.sharedSignIns ? new SharedSignIns(this.sharedSignInsHost(), options.sharedSignIns) : null
    const recordingClock = options.recordingClock ?? {
      now: () => this.now(),
      every: (ms: number, run: () => void) => {
        const timer = setInterval(run, ms)
        timer.unref?.()
        return () => clearInterval(timer)
      },
    }
    this.recordings = new BrowserRecordings<HeadlessInstance>({
      now: () => recordingClock.now(),
      every: (ms, run) => recordingClock.every(ms, run),
      openRecorder: options.openRecorder ?? (async () => openRecorderPage(await this.chromium.get(), this.log)),
      tap: (instance, onFrame, box) => this.liveView.tap(instance.id, RECORDING_TAP, onFrame, box),
      untap: instance => this.liveView.untap(instance.id, RECORDING_TAP),
      picture: async (instance, box) => (await this.pagePicture(instance, box, 85))?.toString('base64') ?? null,
      caption: instance => stepCaption(instance),
      page: instance => ({ url: instance.url, title: instance.title, name: instance.browserSession }),
      dir: instance => this.stepArtifactDir(instance, 'recording'),
      personHasIt: instance => !!instance.takeover,
      redact: text => this.accounts.redact(text),
      changed: instance => this.emitStateChange(instance),
      noteStep: (instance, text, artifact) => { instance.steps.note(text, { url: this.stepUrl(instance), ...(artifact ? { artifact } : {}) }, this.now()) },
      tellAgent: (instance, text) => notePageEvent(instance, text),
      ended: (event) => {
        this.options.metrics?.recording(event.format, event.result)
        this.options.onRecording?.(event)
      },
      log: this.log,
      ...(options.recordingLimits ? { limits: options.recordingLimits } : {}),
    })
    this.films = new BrowserFilms<HeadlessInstance>({
      now: () => this.now(),
      every: (ms, run) => recordingClock.every(ms, run),
      tap: async (instance, onFrame, box) => {
        if (instance.live) await this.filmCovers.cover(instance.id, instance.live.page)
        await this.liveView.tap(instance.id, FILM_TAP, onFrame, box)
      },
      untap: instance => {
        this.liveView.untap(instance.id, FILM_TAP)
        this.filmCovers.uncover(instance.id)
      },
      picture: async (instance, box) => {
        const live = instance.live
        if (!live || live.page.isClosed()) return null
        // as the live view takes them, so that a page that did not change gives the same picture
        const { image, width, height } = await pictureOfPage(live.page, box, BROWSER_LIVE_VIEW_LIMITS.quality)
        return { data: image.toString('base64'), width, height, pageWidth: this.pageSizeOf(instance).width }
      },
      isHidden: instance => !!instance.takeover || !instance.live || instance.live.page.url() === 'about:blank',
      name: instance => (instance.browserSession === DEFAULT_BROWSER_SESSION ? '' : instance.browserSession),
      steps: instance => instance.steps.list(),
      redact: text => this.accounts.redact(text),
      dir: sessionId => join(this.sessionArtifactsDir(sessionId), 'film'),
      openPage: () => this.openFilmPage(),
      log: this.log,
    })
    this.tracing = new BrowserTracing<HeadlessInstance>({
      now: () => this.now(),
      dir: instance => this.stepArtifactDir(instance, 'trace'),
      picture: (instance, box) => this.pagePicture(instance, box, 75),
      title: instance => (instance.title && instance.title !== 'New Tab' ? instance.title : instance.url),
      redact: text => this.accounts.redact(text),
      version: () => this.chromium.version() ?? '0',
      log: this.log,
    })
    this.cards = new PageCards<HeadlessInstance>({
      log: this.log,
      now: () => this.now(),
      changed: instance => this.emitStateChange(instance),
      noteStep: (instance, label, artifact) => { instance.steps.note(label, { url: this.stepUrl(instance), ...(artifact ? { artifact } : {}) }, this.now()) },
      savePdf: instance => this.savePagePdf(instance),
      chooserFiles: (instance, paths) => this.chooserFiles(instance, paths),
      evaluate: async (instance, script) => {
        const live = instance.live
        if (!live) throw new Error('The page is no longer open.')
        return live.page.evaluate(script)
      },
    })
    this.chromium = new ChromiumHost({
      log: this.log,
      launch: options.launch,
      executablePath: options.executablePath,
      // WebRTC must not reach the network around the gateway: only proxied traffic leaves.
      // Letters without coloured edges, which a system's fonts may ask for: what is drawn anew for a part of a page cuts them off, so the same page gave two pictures.
      args: ['--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--disable-lcd-text', ...(options.network.chromiumArgs ?? []), ...(options.chromiumArgs ?? [])],
      proxy: options.network.proxy,
      now: this.now,
      onLost: (detail) => {
        this.options.metrics?.crash()
        this.onChromiumLost(detail)
      },
    })
    if (options.sweep !== false) {
      this.sweepTimer = setInterval(() => { void this.sweep() }, SWEEP_INTERVAL_MS)
      this.sweepTimer.unref?.()
      if (options.isSwitchedOff) {
        this.switchTimer = setInterval(() => { void this.applySwitch() }, SWITCH_CHECK_INTERVAL_MS)
        this.switchTimer.unref?.()
      }
    }
  }

  // -- The kill switch, the limits and the counters ---------------------------

  private switchedOff(): boolean {
    try {
      return this.options.isSwitchedOff?.() === true
    } catch {
      return false
    }
  }

  /**
   * While the switch is on: every open page ends as `lost` (its next call is told the browser went
   * away) and Chromium closes. Returns whether the switch is on.
   */
  async applySwitch(): Promise<boolean> {
    if (!this.switchedOff()) return false
    const open = [...this.instances.values()].filter(instance => instance.live || instance.opening)
    for (const instance of open) this.endSession(instance, 'lost', 'the browser was switched off for this workspace')
    if (open.length > 0 || this.chromium.isRunning()) {
      this.log.warn(`[browser-host] browser switched off: ended=${open.length}`)
      await this.chromium.close('switched_off')
    }
    return true
  }

  private noteRefused(reason: BrowserRefusalReason): void {
    this.options.metrics?.refused(reason)
  }

  private livePages(): HeadlessInstance[] {
    return [...this.instances.values()].filter(instance => instance.live || instance.opening)
  }

  private countLive(): void {
    this.options.metrics?.setLiveSessions([...this.instances.values()].filter(instance => instance.live).length)
  }

  /** Before a page opens: at most `livePages` at once, so the least recently used one is parked, and told. */
  private async makeRoomFor(instance: HeadlessInstance): Promise<void> {
    const open = this.livePages().filter(other => other !== instance)
    if (open.length < this.limits.livePages) return
    // A watched or recording page stays open
    const idle = open.filter(other => other.live && !other.opening && other.busy === 0 && !this.liveView.isWatched(other.id) && !this.recordings.isRecording(other.id) && !this.films.isFilmed(other.id)).sort((a, b) => a.lastUsedAt - b.lastUsedAt)
    for (const other of idle.slice(0, open.length - this.limits.livePages + 1)) {
      const where = whereFor(other.live?.page.url() || other.url)
      await this.park(other, 'limit')
      notePageEvent(instance, `The cloud browser keeps at most ${this.limits.livePages} pages open at once, so it closed the least recently used one (browser "${other.browserSession}" on ${where}); that page opens again where it was on its next use.`)
      notePageEvent(other, `This page was closed for a while because the cloud browser keeps at most ${this.limits.livePages} pages open at once; it opened again at the same address, so anything typed but not sent is gone.`)
    }
  }

  /** Before a chat gets another browser: at most `browsersPerChat`, so its least recently used one closes. */
  private closedToMakeRoom(sessionId: string): string | null {
    const own = [...this.instances.values()].filter(instance => instance.ownerSessionId === sessionId)
    if (own.length < this.limits.browsersPerChat) return null
    const oldest = own.filter(instance => instance.busy === 0).sort((a, b) => a.lastUsedAt - b.lastUsedAt)[0]
    if (!oldest) return null
    const where = whereFor(oldest.live?.page.url() || oldest.url)
    this.log.info(`[browser-host] browser closed for the limit id=${oldest.id} session=${sessionId} name=${oldest.browserSession}`)
    this.destroyInstance(oldest.id)
    return `A chat has at most ${this.limits.browsersPerChat} browsers in the cloud, so the least recently used one, "${oldest.browserSession}" (on ${where}), was closed to open this one.`
  }

  /** Closes the browser a member left alone the longest, when nobody used or watched it for a while (a tab of a page that was closed). */
  private closedUnusedOf(own: readonly HeadlessInstance[]): boolean {
    const unusedSince = this.now() - (this.options.parkAfterMs ?? PAGE_PARK_AFTER_MS)
    const oldest = own
      .filter(instance => instance.busy === 0 && !instance.opening && instance.lastUsedAt <= unusedSince && !this.liveView.isWatched(instance.id) && !this.recordings.isRecording(instance.id) && !this.films.isFilmed(instance.id))
      .sort((a, b) => a.lastUsedAt - b.lastUsedAt)[0]
    if (!oldest) return false
    this.log.info(`[browser-host] browser closed for the limit id=${oldest.id} manual by=${oldest.openedBy?.sub || '-'}`)
    this.destroyInstance(oldest.id)
    return true
  }

  // -- Records --------------------------------------------------------------

  private find(sessionId: string, browserSession?: string): HeadlessInstance | undefined {
    const name = normalizeBrowserSessionName(browserSession)
    const all = [...this.instances.values()].filter(instance => instance.browserSession === name)
    return all.find(instance => instance.boundSessionId === sessionId) ?? all.find(instance => instance.ownerSessionId === sessionId)
  }

  private require(id: string): HeadlessInstance {
    const instance = this.instances.get(id)
    if (!instance) throw new Error(`Browser instance not found: ${id}`)
    return instance
  }

  /** The project folder whose `.nexgile/browser.json` applies to the instance's pages. */
  private projectFolderFor(instance: HeadlessInstance): string | null {
    try {
      return this.options.projectFolderOf?.(instance.boundSessionId ?? instance.ownerSessionId, instance.workspaceId) ?? null
    } catch {
      return null
    }
  }

  /** The instance's `.nexgile/browser.json` with its approval, for test accounts and sign-ins (RUN-18, #793). */
  private projectOf(instance: HeadlessInstance): TypedSecretsProject | null {
    return (this.options.readProject ?? readTypedSecretsProject)(this.projectFolderFor(instance), instance.boundSessionId ?? instance.ownerSessionId)
  }

  private signInsRefusal({ ownerType, boundSessionId, ownerSessionId, member }: Pick<HeadlessInstance, 'ownerType' | 'boundSessionId' | 'ownerSessionId' | 'member'>): string | undefined {
    return this.options.signInsRefusal?.({ sessionId: ownerType === 'manual' ? null : boundSessionId ?? ownerSessionId, member })
  }
  /** Why a saved sign-in that would be used now is not; the administrators read of it (LST-3). */
  private signInsKept(instance: Pick<HeadlessInstance, 'ownerType' | 'boundSessionId' | 'ownerSessionId' | 'member'>): string | undefined {
    const { ownerType, boundSessionId, ownerSessionId, member } = instance
    const sessionId = ownerType === 'manual' ? null : boundSessionId ?? ownerSessionId
    const refusal = this.signInsRefusal(instance)
    if (refusal) noteRefusedWork({ by: 'right', what: 'sign_ins', ...(sessionId ? { sessionId } : member ? { from: [`person:${member}`] } : {}) })
    return refusal
  }

  /** SHW-9: the browsers as the organisation's sign-ins need them. */
  private sharedSignInsHost(): SharedSignInsHost {
    const of = (browser: SignInBrowser) => browser as HeadlessInstance
    return {
      now: () => this.now(),
      sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
      log: this.log,
      project: browser => this.projectOf(of(browser)),
      profileOf: browser => (of(browser).savedProfile ? of(browser).member : undefined),
      context: browser => of(browser).live?.context ?? null,
      page: browser => of(browser).live?.page ?? null,
      openAside: async (browser) => {
        const live = of(browser).live
        if (!live) return null
        live.opensAside = (live.opensAside ?? 0) + 1
        try {
          const page = await live.context.newPage()
          live.asides.add(page)
          page.once('close', () => live.asides.delete(page))
          return page
        } finally {
          live.opensAside--
        }
      },
      arrived: browser => of(browser).live?.arrived ?? null,
      isWithPerson: browser => !!of(browser).takeover,
      isMadeUp: browser => of(browser).offline || of(browser).mocks.length > 0,
      refusal: browser => this.signInsRefusal(of(browser)),
      hasOwn: (browser, environment) => this.signIns.isRestored(browser, environment),
      isSigningIn: browser => this.signIns.isSigningIn(browser),
      changed: browser => this.emitStateChange(of(browser)),
      noteStep: (browser, text) => { of(browser).steps.note(text, { url: this.stepUrl(of(browser)) }, this.now()) },
      hide: (value, name) => this.accounts.typedValues.remember(value, name),
      browsers: () => [...this.instances.values()],
      parked: browser => of(browser).memoryState,
      setParked: (browser, state) => { of(browser).memoryState = state },
      changeProfile: (member, change) => {
        const file = mainProfileFile(this.options.configDir, member)
        const state = loadStorageState(file, this.log)
        if (state) writeStorageState(file, change(state))
      },
      saveProfile: async (browser) => {
        const { live } = of(browser)
        if (live) await this.saveProfile(of(browser), live, false)
      },
    }
  }

  /** SHW-9: the organisation's sign-ins that browsers here have, and those that somebody ended. */
  sharedSignInIds(): string[] {
    return this.shared?.ids() ?? []
  }
  async sharedSignInsEnded(ids: readonly string[]): Promise<void> {
    await this.shared?.ended(ids)
  }

  /** Whether the page shows a password field (so a sign-in has not gone through); null when it cannot tell. */
  private async showsPasswordField(instance: HeadlessInstance): Promise<boolean | null> {
    const live = instance.live
    if (!live) return null
    try {
      return await live.page.evaluate(SHOWS_PASSWORD_FIELD_SCRIPT) === true
    } catch {
      return null
    }
  }

  /** Whether the site rules let the instance open `url` (pages and frames). */
  private siteDecision(instance: HeadlessInstance, url: string): SitePolicyDecision {
    const sessionId = instance.boundSessionId ?? instance.ownerSessionId
    return realSystemRefusal(sessionId, url) ?? tryOutRefusal(sessionId, url) ?? this.sites.decide(url, this.projectFolderFor(instance))
  }

  private requireForSession(sessionId: string, browserSession: string | undefined): HeadlessInstance {
    const instance = this.find(sessionId, browserSession)
    if (!instance) throw new Error('No browser is open in this session yet. Open one with open or navigate first.')
    return instance
  }

  private create(
    sessionId: string,
    workspaceId: string | null,
    browserSession: string,
    manual?: { id: string; ownerType: 'manual'; openedBy: HeadlessInstance['openedBy']; member: string | null },
  ): HeadlessInstance {
    const closed = manual ? null : this.closedToMakeRoom(sessionId)
    const instance = newInstance({
      id: manual?.id ?? `browser-${randomUUID().slice(0, 8)}`,
      ownerSessionId: sessionId,
      workspaceId,
      browserSession,
      member: manual ? manual.member : this.options.memberOf?.(sessionId) ?? null,
      savedProfile: browserSession === DEFAULT_BROWSER_SESSION && !browserStorageIsSessions(sessionId)
        && !this.options.signInsRefusal?.({ sessionId: manual ? null : sessionId, member: manual ? manual.member : this.options.memberOf?.(sessionId) ?? null }),
      now: this.now(),
      viewport: this.options.viewport ?? DEFAULT_VIEWPORT,
      ...(manual ? { ownerType: manual.ownerType, openedBy: manual.openedBy } : {}),
      onListsChanged: () => this.scheduleState(instance),
      // A traced browser keeps each step with a picture (RUN-18)
      onStepChanged: step => this.tracing.stepChanged(instance, step),
    })
    // A manual browser is no chat's: no agent call reaches it
    if (manual) instance.boundSessionId = null
    instance.agentIntent = this.intents.get(sessionKey(sessionId, browserSession)) ?? null
    if (closed) notePageEvent(instance, closed)
    this.instances.set(instance.id, instance)
    // The chat had changes by hand before its runner was started again: its panel is told at once
    const folder = manual ? null : this.sessionPathResolver?.(sessionId)
    if (folder && statSync(join(folder, PAGE_EDITS_FILE), { throwIfNoEntry: false })) this.editorOf(instance)
    this.log.info(`[browser-host] browser created id=${instance.id} ${manual ? `manual by=${manual.openedBy?.sub || '-'}` : `session=${sessionId}`} name=${browserSession}`)
    this.emitStateChange(instance)
    return instance
  }

  /** The page, opened (or opened again at its address) if it is not; the call counts as use. */
  private async use(instance: HeadlessInstance): Promise<LivePage> {
    if (await this.applySwitch()) throw new Error(BROWSER_SWITCHED_OFF)
    instance.lastUsedAt = this.now()
    if (instance.settling) await instance.settling
    if (instance.live) return instance.live
    if (!this.instances.has(instance.id)) throw new Error('This browser session was closed. Open it again with open or navigate.')
    instance.opening ??= this.makeRoomFor(instance).then(() => this.openPage(instance)).finally(() => {
      instance.opening = null
      this.countLive()
    })
    return instance.opening
  }

  /** Runs `work` on the page; a busy page is never parked. */
  private async withPage<T>(id: string, work: (live: LivePage, instance: HeadlessInstance) => Promise<T>): Promise<T> {
    const instance = this.require(id)
    instance.busy++
    try {
      const live = await this.use(instance)
      const chat = instance.boundSessionId ?? instance.ownerSessionId
      if (this.films.isFilming(chat)) void this.films.join(chat, instance)
      await this.recheckSite(instance, live)
      return await unlessItHangs(work(live, instance), {
        ask: () => live.scripts.evaluate('1'),
        stopScript: () => {
          this.log.warn(`[browser-host] a script without an end was stopped id=${instance.id} host=${hostForLog(live.page.url())}`)
          return live.scripts.send('Runtime.terminateExecution')
        },
        waits: () => this.cards.hasOpenDialog(instance),
      }, this.options.hungPage)
    } finally {
      instance.busy--
      instance.lastUsedAt = this.now()
    }
  }

  // -- Pages ----------------------------------------------------------------

  /**
   * A page the site rules now refuse (Settings or the project file changed since it opened) is loaded
   * again, so it shows the "Site blocked" page, as on desktop.
   */
  private async recheckSite(instance: HeadlessInstance, live: LivePage): Promise<void> {
    const url = live.page.url()
    if (!/^https?:/i.test(url) || live.blockedPage === url) return
    const decision = this.siteDecision(instance, url)
    if (decision.allowed) return
    this.log.info(`[browser-host] site rules now refuse the open page id=${instance.id} host=${hostForLog(url)} reason=${decision.reason}`)
    await withTimeout(live.page.reload({ waitUntil: 'commit', timeout: 0 }), NAVIGATION_TIMEOUT_MS, `Navigation to "${url}" timed out after ${NAVIGATION_TIMEOUT_MS / 1000}s`).catch(() => {})
  }

  /** A page or frame the site rules refuse: the "Site blocked" page in a main frame, nothing in a frame. */
  private async refuseSite(instance: HeadlessInstance, route: Route, request: Request, decision: RefusedDecision): Promise<void> {
    const url = request.url()
    const live = instance.live
    const mainFrame = !!live && request.frame() === live.page.mainFrame()
    this.siteBlocked.set(request, decision)
    recordDiagnostic(instance, { level: 'blocked', kind: 'blocked', text: `Blocked: ${decision.message}`, url, resourceType: mainFrame ? 'mainFrame' : 'subFrame' })
    this.log.info(`[browser-host] site refused id=${instance.id} frame=${mainFrame ? 'main' : 'sub'} host=${hostForLog(url)} reason=${decision.reason}`)
    if (!mainFrame || !live) {
      this.refused.add(request)
      await route.abort('blockedbyclient').catch(() => {})
      return
    }
    live.blockedPage = url
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" },
      body: buildBlockedPageHtml(url, decision),
    }).catch(() => {})
  }

  private profileFile(instance: HeadlessInstance): string {
    return mainProfileFile(this.options.configDir, instance.member)
  }

  private async openPage(instance: HeadlessInstance): Promise<LivePage> {
    const browser = await this.chromium.get()
    const storageState = instance.savedProfile
      ? loadStorageState(this.profileFile(instance), this.log)
      : instance.memoryState
    // No permission is granted: the clipboard is the browser's own (page-scripts.ts)
    // RUN-17: a proxy user of this chat's own, so the runner's port router tries its dev servers first
    const proxy = this.options.network.contextProxy?.(instance.ownerSessionId)
    const context = await browser.newContext({
      viewport: { ...instance.viewport },
      acceptDownloads: true,
      serviceWorkers: 'block',
      ...(storageState ? { storageState } : {}),
      ...(proxy ? { proxy } : {}),
    })
    try {
      await context.route('**/*', (route, request) => this.handleRoute(instance, route, request))
      await context.routeWebSocket(/.*/, ws => this.handleWebSocket(instance, ws))
      await context.exposeBinding(CLIPBOARD_WRITE_BINDING, (_source, text: unknown) => { instance.clipboard = String(text ?? '') })
      await context.exposeBinding(CLIPBOARD_READ_BINDING, () => instance.clipboard)
      await context.exposeBinding(POPUP_BINDING, (_source, url: unknown) => { this.notePopup(instance, String(url ?? 'about:blank')) })
      // Print requests and native pickers become panel cards (RUN-14); only the main frame's count
      await context.exposeBinding(PRINT_BINDING, (source, payload: unknown) => {
        if (instance.live && source.frame === instance.live.page.mainFrame()) this.cards.onPrint(instance, payload)
      })
      await context.exposeBinding(FIELD_PICKER_BINDING, (source, payload: unknown) => {
        if (instance.live && source.frame === instance.live.page.mainFrame()) this.cards.onFieldPicker(instance, payload)
      })
      await context.addInitScript({ content: PAGE_SPEED_SCRIPT })
      await context.addInitScript({ content: CLIPBOARD_SCRIPT })
      await context.addInitScript({ content: POPUP_SCRIPT })
      await context.addInitScript({ content: PAGE_CARDS_SCRIPT })
      const page = await context.newPage()
      const live: LivePage = {
        context,
        page,
        cdp: new BrowserCDP(playwrightCdpTarget(page), { log: this.log }),
        scripts: new PageScripts(page),
        saveTimer: null,
        inFlight: 0,
        lastNetworkActivityAt: this.now(),
        loading: false,
        blockedRedirects: new Map(),
        asides: new Set(),
      }
      this.watchPage(instance, live)
      await live.scripts.open()
      if (this.films.isFilmed(instance.id)) await this.filmCovers.cover(instance.id, page)
      // A window the page opens: the cloud shows none, so it is closed and the next result says so
      context.on('page', (popup) => {
        if (popup === live.page) return
        // SHW-9: a page of the host's own, where it signs in again; a window that a page opens has an opener
        const isOwn = live.opensAside ? popup.opener().then(opener => opener === null, () => false) : Promise.resolve(false)
        void isOwn.then((own) => {
          if (own) return
          this.notePopup(instance, popup.url())
          void popup.close().catch(() => {})
        })
      })
      if (instance.savedProfile) {
        live.saveTimer = setInterval(() => { void this.saveProfile(instance, live, false) }, PROFILE_SAVE_INTERVAL_MS)
        live.saveTimer.unref?.()
      }
      instance.live = live
      this.noPageSince = null
      await this.applyEmulation(instance, live)
      // Parked: open again where it was
      const parkedAt = instance.url
      if (parkedAt && parkedAt !== 'about:blank') {
        const decision = this.check(parkedAt)
        if (decision.allowed) {
          await withTimeout(page.goto(parkedAt, { waitUntil: 'load', timeout: 0 }), NAVIGATION_TIMEOUT_MS, 'timed out').catch((error) => {
            this.log.warn(`[browser-host] page not opened again at ${hostForLog(parkedAt)} id=${instance.id}: ${error instanceof Error ? error.message : String(error)}`)
          })
        }
        await this.afterLoad(instance, live)
      }
      this.log.info(`[browser-host] page opened id=${instance.id} profile=${instance.savedProfile ? (storageState ? 'saved' : 'new') : 'memory'}`)
      return live
    } catch (error) {
      instance.live = null
      await context.close().catch(() => {})
      throw error
    }
  }

  private watchPage(instance: HeadlessInstance, live: LivePage): void {
    const { page } = live
    const pendingNavigation: { origin: string; url: string; startedAt: number; request?: Request; failure?: string; first?: { url: string; method: string } } = { origin: '', url: '', startedAt: 0 }
    // A navigation that ends without a page sends no load event: one that failed (Chromium asks for a failed page
    // again by itself, and keeps its error page when that fails too), a download, an answer without content
    const endedWithoutPage = (request: Request, failure?: string) => {
      if (request !== pendingNavigation.request) return
      pendingNavigation.failure = failure
      live.loading = false
      this.scheduleState(instance)
    }

    page.on('console', (message) => {
      const text = message.text()
      // A workflow recorder's step (RUN-18) is not the page's console, as on desktop
      if (text.startsWith(WORKFLOW_SIGNAL_PREFIX)) return
      if (this.notePageSpeed(instance, text)) return
      const type = message.type()
      pushConsole(instance, { timestamp: this.now(), level: desktopConsoleLevel(type), message: text })
      const location = message.location()
      const issue = consoleDiagnostic(electronConsoleLevel(type), text, { url: location.url || undefined, line: Number.isFinite(location.lineNumber) ? location.lineNumber + 1 : undefined })
      if (issue) recordDiagnostic(instance, { ...issue, pageUrl: page.url() || undefined })
    })
    page.on('pageerror', (error) => {
      // As Chromium's console words an uncaught exception
      const text = `Uncaught ${error.name && error.message ? `${error.name}: ${error.message}` : String(error)}`
      pushConsole(instance, { timestamp: this.now(), level: 'error', message: text })
      const issue = consoleDiagnostic(3, text, { url: page.url() || undefined })
      if (issue) recordDiagnostic(instance, { ...issue, pageUrl: page.url() || undefined })
    })

    page.on('request', (request) => {
      live.inFlight++
      live.lastNetworkActivityAt = this.now()
      this.requestStartedAt.set(request, this.now())
      this.shared?.pageAsked(instance, { url: request.url(), method: request.method(), navigates: request.isNavigationRequest() })
      // A redirect's next address never reaches the request handler: it is checked here, and the
      // network's own rule (the gateway, or test mode's name rules) keeps it from loading
      if (request.redirectedFrom()) {
        const decision = this.check(request.url())
        if (!decision.allowed) {
          this.refused.add(request)
          recordDiagnostic(instance, { level: 'blocked', kind: 'blocked', text: `Blocked: ${decision.message}`, url: request.url(), resourceType: this.resourceTypeOf(instance, request) })
          if (request.isNavigationRequest() && request.frame() === page.mainFrame()) live.refusedNavigation = decision.message
          this.noteRefused(decision.reason)
          this.log.info(`[browser-host] redirect refused id=${instance.id} host=${hostForLog(request.url())} reason=${decision.reason}`)
        } else if (request.isNavigationRequest()) {
          // The site rules decide pages, not the network: the redirect loads, and its page is
          // replaced with the "Site blocked" page as soon as it commits
          const site = this.siteDecision(instance, request.url())
          if (!site.allowed) {
            const mainFrame = request.frame() === page.mainFrame()
            this.siteBlocked.set(request, site)
            live.blockedRedirects.set(request.url(), site)
            if (mainFrame) live.refusedNavigation = new SitePolicyBlockedError(request.url(), site).message
            recordDiagnostic(instance, { level: 'blocked', kind: 'blocked', text: `Blocked: ${site.message}`, url: request.url(), resourceType: mainFrame ? 'mainFrame' : 'subFrame' })
            this.noteRefused('site_policy')
            this.log.info(`[browser-host] site refused a redirect id=${instance.id} frame=${mainFrame ? 'main' : 'sub'} host=${hostForLog(request.url())} reason=${site.reason}`)
          }
        }
      }
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
        pendingNavigation.origin = originOf(request.url())
        pendingNavigation.url = request.url()
        pendingNavigation.startedAt = this.now()
        pendingNavigation.request = request
        pendingNavigation.failure = undefined
        if (!request.redirectedFrom()) pendingNavigation.first = { url: request.url(), method: request.method() }
        live.loading = true
        this.scheduleState(instance)
      }
    })
    page.on('requestfinished', (request) => {
      live.inFlight = Math.max(0, live.inFlight - 1)
      live.lastNetworkActivityAt = this.now()
      void this.logFinished(instance, live, request)
      if (request === pendingNavigation.request) {
        void request.response().then((response) => { if (response?.status() === 204 || response?.status() === 205) endedWithoutPage(request) }, () => {})
      }
    })
    page.on('requestfailed', (request) => {
      live.inFlight = Math.max(0, live.inFlight - 1)
      live.lastNetworkActivityAt = this.now()
      this.logFailed(instance, live, request)
      endedWithoutPage(request, request.failure()?.errorText)
    })

    page.on('framenavigated', (frame) => {
      const blocked = live.blockedRedirects.get(frame.url())
      if (blocked) {
        live.blockedRedirects.delete(frame.url())
        if (frame === page.mainFrame()) live.blockedPage = frame.url()
        void frame.evaluate(`document.open(); document.write(${JSON.stringify(buildBlockedPageHtml(frame.url(), blocked))}); document.close(); true`).catch(() => {})
      }
      if (frame !== page.mainFrame()) return
      const url = frame.url()
      if (live.blockedPage !== url) live.blockedPage = undefined
      // Only web pages (and Chromium's own page for a load that failed): a page that reached
      // another scheme is sent back to the empty page
      let scheme: BrowserNetworkDecision | null = null
      try {
        scheme = url.startsWith('chrome-error:') ? null : schemeRefusal(new URL(url))
      } catch {
        scheme = null
      }
      if (scheme && !scheme.allowed) {
        this.log.warn(`[browser-host] page left the web id=${instance.id} scheme=${url.split(':')[0]}`)
        notePageEvent(instance, `The page went to a ${url.split(':')[0]}: address, which the cloud browser does not open; it is back on an empty page.`)
        void page.goto('about:blank').catch(() => {})
        return
      }
      const origin = originOf(url)
      scopeLogsToPage(instance, origin, pendingNavigation.origin === origin ? pendingNavigation.startedAt : this.now())
      pendingNavigation.origin = ''
      const before = instance.url
      instance.url = url
      // A page that could not load: Chromium's error page has no address of its own, and sends no load event
      const failed = url.startsWith('chrome-error:')
      live.failedAddress = failed && pendingNavigation.url ? pendingNavigation.url : undefined
      if (failed) {
        live.loading = false
        const why = live.failedAddress && this.whyNotLoaded(live.failedAddress, pendingNavigation.failure ?? '')
        if (why) void frame.evaluate(errorPageScript(why)).catch(() => {})
      }
      this.cards.drop(instance, 'navigated')
      // A page that changes its own address asks for none: whoever wants to go back presses Back
      live.arrived = { ...(pendingNavigation.first ?? { url: before, method: 'PUSH' }), typed: pendingNavigation.first?.url === live.typedAddress }
      pendingNavigation.first = undefined
      live.typedAddress = undefined
      this.shared?.pageCommitted(instance)
      // RUN-18: the page's environment, and whether a sign-in went through
      this.signIns.pageCommitted(instance)
      // As the desktop's toolbar does for a refused site
      if (live.blockedPage === url) instance.title = BLOCKED_PAGE_TITLE
      live.inFlight = 0
      live.lastNetworkActivityAt = this.now()
      this.emitStateChange(instance)
      void this.refreshHistory(instance, live).then(() => { if (instance.live === live) this.emitStateChange(instance) })
      // An app that changes its page without a load names it a moment later
      setTimeout(titleChanged, 250)
    })
    const titleChanged = () => {
      void refreshTitle(page).then((title) => {
        if (instance.live !== live) return
        const next = live.blockedPage === page.url() ? BLOCKED_PAGE_TITLE : title
        if (next !== instance.title) {
          instance.title = next
          this.emitStateChange(instance)
        }
      })
    }
    page.on('load', () => {
      live.loading = false
      this.emitStateChange(instance)
      titleChanged()
    })
    page.on('domcontentloaded', () => {
      titleChanged()
      // The page was loaded again: the changes by hand are put on it again
      void instance.pageEditor?.again()
    })

    // A dialog or a file chooser is a panel card: the page waits for the person's or the agent's answer
    page.on('dialog', (dialog) => {
      this.cards.onDialog(instance, dialog)
      const waiters = this.dialogWaiters.get(instance)
      if (waiters) for (const opened of [...waiters]) opened()
    })
    page.on('filechooser', (chooser) => { void this.cards.onFileChooser(instance, chooser) })
    page.on('download', (download) => { void this.saveDownload(instance, download) })

    page.on('crash', () => {
      this.log.warn(`[browser-host] page crashed id=${instance.id}`)
      this.endSession(instance, 'lost', 'the page crashed')
    })
    page.on('close', () => {
      // Closed by the host (park, close) after it let go of the page; otherwise the page went away
      if (instance.live !== live || live.closing) return
      instance.live = null
      this.cards.drop(instance, 'destroyed')
      this.stopLive(live)
      this.notePageGone()
      // Chromium going away closes its pages first: wait a moment to say which it was
      this.pendingLost.add(instance)
      setTimeout(() => {
        if (this.pendingLost.delete(instance) && this.instances.get(instance.id) === instance) {
          this.endSession(instance, 'lost', this.chromium.isRunning() ? 'the page closed' : 'the browser process ended')
        }
      }, 100)
    })
  }

  private async afterLoad(instance: HeadlessInstance, live: LivePage): Promise<void> {
    instance.url = live.failedAddress ?? live.page.url()
    instance.title = await refreshTitle(live.page)
    await this.refreshHistory(instance, live)
  }

  private async refreshHistory(instance: HeadlessInstance, live: LivePage): Promise<void> {
    try {
      const history = await live.scripts.send('Page.getNavigationHistory')
      const index = Number(history?.currentIndex ?? 0)
      const count = Array.isArray(history?.entries) ? history.entries.length : 0
      instance.canGoBack = index > 0
      instance.canGoForward = index < count - 1
    } catch {
      // The page went away: its history with it
    }
  }

  private notePageSpeed(instance: HeadlessInstance, text: string): boolean {
    if (!text.startsWith(PAGE_SPEED_SIGNAL_PREFIX)) return false
    try {
      const report = JSON.parse(text.slice(PAGE_SPEED_SIGNAL_PREFIX.length)) as { load?: unknown; url?: unknown; name?: unknown; value?: unknown }
      if (typeof report.load === 'string' && typeof report.url === 'string' && isPageSpeedMetric(report.name) && typeof report.value === 'number') {
        instance.pageSpeed.note(instance.id, report.load, report.url, report.name, report.value)
      }
    } catch {
      // Not a report: ignored
    }
    return true
  }

  private notePopup(instance: HeadlessInstance, url: string): void {
    const now = this.now()
    const last = this.lastPopupAt.get(instance)
    this.lastPopupAt.set(instance, now)
    if (last !== undefined && now - last < 2_000) return
    notePageEvent(instance, `The page opened a new window (${url}). The cloud browser shows no windows, so it was closed: open the address with navigate to read it.`)
  }

  private async saveDownload(instance: HeadlessInstance, download: import('playwright-core').Download): Promise<void> {
    const dir = this.downloadsDirFor(instance)
    mkdirSync(dir, { recursive: true })
    const filename = uniqueFilename(dir, safeDownloadName(download.suggestedFilename()))
    const savePath = join(dir, filename)
    const entry: BrowserDownloadEntry = {
      id: `dl-${this.now()}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: this.now(),
      url: download.url(),
      filename,
      state: 'started',
      bytesReceived: 0,
      totalBytes: 0,
      mimeType: 'application/octet-stream',
      savePath,
    }
    pushDownload(instance, entry)
    // RUN-06 step 9: at most `downloadBytes` per download and `sessionDownloadBytes` in the folder.
    // Chromium writes the file under way to `<its path>.crdownload`, which is watched.
    const underWay = this.downloading.get(dir) ?? new Map<string, number>()
    this.downloading.set(dir, underWay)
    const before = folderBytes(dir)
    const partial = (download as unknown as { _artifact?: { _initializer?: { absolutePath?: unknown } } })._artifact?._initializer?.absolutePath
    const partialPath = typeof partial === 'string' ? partial : null
    let tooLarge: string | null = null
    const overLimit = (size: number): string | null => {
      if (size > this.limits.downloadBytes) return `passed ${sizeText(this.limits.downloadBytes)}, the most one download can be`
      const others = [...underWay].reduce((sum, [id, bytes]) => sum + (id === entry.id ? 0 : bytes), 0)
      if (before + others + size > this.limits.sessionDownloadBytes) return `would take this chat's downloads past ${sizeText(this.limits.sessionDownloadBytes)}`
      return null
    }
    const watch = partialPath
      ? setInterval(() => {
        const size = fileSize(`${partialPath}.crdownload`) ?? fileSize(partialPath) ?? 0
        entry.bytesReceived = size
        underWay.set(entry.id, size)
        tooLarge ??= overLimit(size)
        if (tooLarge) {
          clearInterval(watch!)
          void download.cancel().catch(() => {})
        }
      }, DOWNLOAD_WATCH_MS)
      : null
    try {
      await download.saveAs(savePath)
      const size = statSync(savePath).size
      // A download that finished between two looks is measured once more
      tooLarge ??= overLimit(size)
      if (!tooLarge) {
        entry.bytesReceived = size
        entry.totalBytes = size
        entry.state = 'completed'
        instance.steps.note(`The page downloaded ${filename}`, { url: this.stepUrl(instance), artifact: { kind: 'download', path: savePath } })
      }
    } catch (error) {
      if (!tooLarge) {
        entry.state = (await download.failure().catch(() => null)) === 'canceled' ? 'cancelled' : 'interrupted'
        if (entry.state === 'interrupted') instance.steps.note(`A download did not finish: ${filename}`, { url: this.stepUrl(instance) })
        this.log.warn(`[browser-host] download not saved id=${instance.id}: ${error instanceof Error ? error.message : String(error)}`)
      }
    } finally {
      if (watch) clearInterval(watch)
      underWay.delete(entry.id)
      if (underWay.size === 0) this.downloading.delete(dir)
    }
    if (tooLarge) {
      // The files go first, so a listing that shows `cancelled` never finds one of them left
      await download.delete().catch(() => {})
      for (const path of [savePath, ...(partialPath ? [partialPath, `${partialPath}.crdownload`] : [])]) rmSync(path, { force: true })
      delete entry.savePath
      entry.state = 'cancelled'
      const text = `Download too large: ${filename} ${tooLarge}, so it was cancelled and the partial file deleted.`
      notePageEvent(instance, text)
      instance.steps.note(text, { url: this.stepUrl(instance) })
      this.log.warn(`[browser-host] download too large id=${instance.id} host=${hostForLog(entry.url)}`)
    }
  }

  // -- The network ----------------------------------------------------------

  /** What the gateway said when it refused `url`'s host (navigate's error), or null. */
  private gatewaySaid(url: string, reason?: string | null): string | null {
    let host: string
    try {
      host = new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase()
    } catch {
      return null
    }
    const refusal = this.options.network.upstreamRefusal?.(host)
    if (refusal && !refusal.allowed) return refusal.message
    return reason ? `The network gateway refused ${host} (${reason}).` : null
  }

  /** Why the page at `url` did not load, in words, from Chromium's code for it; null when that says nothing. */
  private whyNotLoaded(url: string, message: string): string | null {
    // The network gateway refused the tunnel (or did not answer): say which host, and why
    const upstream = /ERR_TUNNEL_CONNECTION_FAILED|ERR_PROXY_CONNECTION_FAILED|ERR_EMPTY_RESPONSE/.test(message) ? this.gatewaySaid(url) : null
    return upstream ?? loadFailure(url, message)
  }

  private check(url: string): BrowserNetworkDecision {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      return { allowed: false, reason: 'scheme', message: `"${url}" is not an address the browser can open.` }
    }
    return schemeRefusal(parsed) ?? this.options.network.check(parsed)
  }

  private async handleRoute(instance: HeadlessInstance, route: Route, request: Request): Promise<void> {
    const url = request.url()
    const decision = this.check(url)
    if (!decision.allowed) {
      this.refused.add(request)
      recordDiagnostic(instance, {
        level: 'blocked',
        kind: 'blocked',
        text: `Blocked: ${decision.message}`,
        url,
        resourceType: this.resourceTypeOf(instance, request),
      })
      this.noteRefused(decision.reason)
      this.log.info(`[browser-host] request refused id=${instance.id} host=${hostForLog(url)} reason=${decision.reason}`)
      await route.abort('blockedbyclient').catch(() => {})
      return
    }
    if (await this.screened(instance, route, request, url)) return
    if (request.isNavigationRequest()) {
      const site = this.siteDecision(instance, url)
      if (!site.allowed) {
        await this.refuseSite(instance, route, request, site)
        return
      }
      // The rules let it through now: what commits at this address is the page itself, and may be refused again later
      if (instance.live?.blockedPage === url && request.frame() === instance.live.page.mainFrame()) instance.live.blockedPage = undefined
    } else {
      // CWK-4: where a change is tried out, what a page loads stays inside the workspace too
      const outside = tryOutRefusal(instance.boundSessionId ?? instance.ownerSessionId, url)
      if (outside) {
        this.refused.add(request)
        recordDiagnostic(instance, { level: 'blocked', kind: 'blocked', text: `Blocked: ${outside.message}`, url, resourceType: this.resourceTypeOf(instance, request) })
        this.log.info(`[browser-host] request refused id=${instance.id} host=${hostForLog(url)} reason=${outside.reason} by=try-out`)
        await route.abort('blockedbyclient').catch(() => {})
        return
      }
    }
    if (instance.offline) {
      await route.abort('internetdisconnected').catch(() => {})
      return
    }
    // SHW-9: the host's own page, where it signs in again, sees the site and nothing that the agent put in its place
    const mock = instance.mocks.length > 0 && mockMayAnswer(request) && !isAside(instance.live, request) ? browserMockFor(instance.mocks, url) : undefined
    if (mock) {
      this.mocked.set(request, mock.body)
      const headers: Record<string, string> = { 'cache-control': 'no-store' }
      if (mock.contentType) headers['content-type'] = mock.contentType
      const requestOrigin = request.headers().origin
      const origin = requestOrigin && requestOrigin !== 'null' ? requestOrigin : originOf(instance.url) !== 'null' ? originOf(instance.url) : undefined
      if (origin) {
        headers['access-control-allow-origin'] = origin
        headers['access-control-allow-credentials'] = 'true'
        headers.vary = 'Origin'
      }
      await route.fulfill({ status: mock.status, headers, body: NULL_BODY_STATUSES.has(mock.status) ? '' : mock.body }).catch(() => {})
      return
    }
    await route.continue().catch(() => {})
  }

  /**
   * RUN-17: the network's second look at a request it let through (`BrowserNetwork.screen`). Fulfils the request
   * with the network's answer and returns true when it gives one.
   */
  private async screened(instance: HeadlessInstance, route: Route, request: Request, url: string): Promise<boolean> {
    const screen = this.options.network.screen
    if (!screen) return false
    let parsed: URL
    try {
      parsed = new URL(url)
      if (!screen.applies(parsed)) return false
    } catch {
      return false
    }
    // Origin and Referer are among the headers `headers()` may leave out
    const headers = await request.allHeaders().catch(() => request.headers())
    let answer: BrowserLocalAnswer | null
    try {
      answer = screen.answer({ url: parsed, kind: 'request', headers, pageUrl: this.pageUrlOf(instance), ownerSessionId: instance.ownerSessionId })
    } catch {
      answer = null
    }
    if (!answer) return false
    // Playwright lets the asking origin read a fulfilled answer unless it names one: this names the target's own,
    // so a page on another origin can no more read it than it could a dev server's
    const answerHeaders = { 'content-type': answer.contentType, 'cache-control': 'no-store', 'access-control-allow-origin': parsed.origin }
    await route.fulfill({ status: answer.status, headers: answerHeaders, body: answer.body }).catch(() => {})
    return true
  }

  private pageUrlOf(instance: HeadlessInstance): string | null {
    try {
      return instance.live?.page.url() ?? null
    } catch {
      return null
    }
  }

  /** A WebSocket goes to the network only where a request could: the same check, and the network's second look. */
  private handleWebSocket(instance: HeadlessInstance, ws: WebSocketRoute): void {
    const decision = this.check(ws.url().replace(/^ws/i, 'http'))
    if (!decision.allowed || tryOutRefusal(instance.boundSessionId ?? instance.ownerSessionId, ws.url())) {
      void ws.close({ code: 1008, reason: 'Blocked by the browser\'s network rules' }).catch(() => {})
      return
    }
    const screen = this.options.network.screen
    if (screen) {
      let answer: BrowserLocalAnswer | null = null
      try {
        const url = new URL(ws.url().replace(/^ws/i, 'http'))
        if (screen.applies(url)) answer = screen.answer({ url, kind: 'websocket', headers: {}, pageUrl: this.pageUrlOf(instance), ownerSessionId: instance.ownerSessionId })
      } catch {
        answer = null
      }
      if (answer) {
        // As a WebSocket to a port where nothing listens ends: closed, with no reason given
        void ws.close({ code: 1011 }).catch(() => {})
        return
      }
    }
    ws.connectToServer()
  }

  private resourceTypeOf(instance: HeadlessInstance, request: Request): string {
    let mainFrame = false
    try {
      mainFrame = request.frame() === instance.live?.page.mainFrame()
    } catch {
      mainFrame = false
    }
    return desktopResourceType(request.resourceType(), mainFrame)
  }

  private async requestDetails(request: Request): Promise<{ requestHeaders?: Record<string, string>; requestBody?: string }> {
    const requestHeaders = await request.allHeaders().catch(() => undefined)
    const body = request.postData()
    return {
      ...(requestHeaders ? { requestHeaders } : {}),
      ...(body !== null ? { requestBody: body.length > NETWORK_BODY_MAX_CHARS ? `${body.slice(0, NETWORK_BODY_MAX_CHARS)}… (cut at ${NETWORK_BODY_MAX_CHARS / 1024} KB)` : body } : {}),
    }
  }

  private async logFinished(instance: HeadlessInstance, live: LivePage, request: Request): Promise<void> {
    if (this.siteBlocked.has(request) && live.blockedPage === request.url() && !request.redirectedFrom()) {
      // Answered with the "Site blocked" page: nothing was sent to the site, as a refused request on desktop
      this.refused.add(request)
      this.logFailed(instance, live, request, 'net::ERR_BLOCKED_BY_CLIENT')
      return
    }
    const startedAt = this.requestStartedAt.get(request) ?? this.now()
    const response = await request.response().catch(() => null)
    const status = response?.status() ?? 0
    const resourceType = this.resourceTypeOf(instance, request)
    const mockBody = this.mocked.get(request)
    const mocked = mockBody !== undefined
    const statusLine = response ? `HTTP/1.1 ${status} ${response.statusText()}`.trim() : undefined
    const failed = requestDiagnostic({ method: request.method(), url: request.url(), statusCode: status, statusLine, resourceType })
    if (failed && instance.live === live) recordDiagnostic(instance, mocked ? { ...failed, answeredBy: 'mock' } : failed)
    const responseHeaders = response ? await response.allHeaders().catch(() => undefined) : undefined
    const entry: HeadlessNetworkEntry = {
      timestamp: this.now(),
      method: request.method(),
      url: request.url(),
      status,
      resourceType,
      ok: status >= 200 && status < 400,
      ...(mocked ? { answeredBy: 'mock' as const } : {}),
      details: {
        ...(await this.requestDetails(request)),
        ...(responseHeaders ? { responseHeaders } : {}),
        ...(statusLine ? { statusLine } : {}),
        ...(mocked ? { mockBody } : {}),
        ...(response ? { readBody: () => response.body().catch(() => null) } : {}),
      },
    }
    if (instance.live === live) pushNetwork(instance, entry, startedAt)
  }

  private logFailed(instance: HeadlessInstance, live: LivePage, request: Request, errorText?: string): void {
    const startedAt = this.requestStartedAt.get(request) ?? this.now()
    const error = errorText ?? request.failure()?.errorText ?? 'net::ERR_FAILED'
    const refused = this.refused.has(request)
    const offline = instance.offline && /ERR_INTERNET_DISCONNECTED/.test(error)
    const resourceType = this.resourceTypeOf(instance, request)
    // A request the network refused is already listed as blocked
    const failed = refused ? null : requestDiagnostic({ method: request.method(), url: request.url(), error, resourceType })
    if (failed) recordDiagnostic(instance, offline ? { ...failed, answeredBy: 'offline' } : failed)
    void this.requestDetails(request).then((details) => {
      if (instance.live !== live) return
      pushNetwork(instance, {
        timestamp: this.now(),
        method: request.method(),
        url: request.url(),
        status: 0,
        resourceType,
        ok: false,
        ...(offline ? { answeredBy: 'offline' as const } : {}),
        details: { ...details, error },
      }, startedAt)
    })
  }

  // -- Emulation (BRW-10) ---------------------------------------------------

  private async applyEmulation(instance: HeadlessInstance, live: LivePage): Promise<void> {
    const browser = live.context.browser()
    await live.cdp.setEmulation(cdpEmulationOf(instance, `Chrome/${browser?.version() ?? ''}`))
    await live.context.setOffline(instance.offline)
  }

  // -- Parking, loss and shutdown -------------------------------------------

  private stopLive(live: LivePage): void {
    if (live.saveTimer) clearInterval(live.saveTimer)
    live.saveTimer = null
    live.scripts.detach()
  }

  private notePageGone(): void {
    this.countLive()
    if ([...this.instances.values()].some(instance => instance.live)) return
    this.noPageSince ??= this.now()
  }

  /**
   * What the browser keeps: its cookies and the storage of its sites. A page whose script never ends does not give its part, and whoever waited for
   * it would wait for as long as the page lives. When the page is to close anyway (`closes`), it goes first: Playwright then reads its part from
   * an empty page of the same site.
   */
  private async storageOf(live: LivePage, closes: boolean): Promise<StorageState> {
    const state = live.context.storageState()
    if (closes && !(await settled(state, PAGE_STORAGE_MS))) {
      live.closing = true
      for (const page of live.context.pages()) void page.close().catch(() => {})
    }
    return withTimeout(state, 3 * PAGE_STORAGE_MS, 'the page does not answer')
  }

  private async saveProfile(instance: HeadlessInstance, live: LivePage, closes: boolean): Promise<void> {
    try {
      const state = await this.storageOf(live, closes)
      // what is saved now and then may come late: what was saved when the page closed is newer
      if (!closes && (live.closing || instance.live !== live)) return
      if (instance.savedProfile) writeStorageState(this.profileFile(instance), state)
      else instance.memoryState = state
    } catch (error) {
      this.log.warn(`[browser-host] profile not saved id=${instance.id}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /** Close the page, keeping its profile (main on disk, a browser without a saved profile in memory) and its address. */
  async park(instance: HeadlessInstance, reason: string): Promise<void> {
    if (!instance.live) return
    // A call that comes meanwhile waits, and opens the page again
    const parked: Promise<void> = this.closeToPark(instance, instance.live, reason).finally(() => {
      if (instance.settling === parked) instance.settling = null
    })
    instance.settling = parked
    await parked
  }

  private async closeToPark(instance: HeadlessInstance, live: LivePage, reason: string): Promise<void> {
    instance.url = live.failedAddress ?? (live.page.url() || instance.url)
    await this.saveProfile(instance, live, true)
    // A screencast still lingering for a watcher who left goes with the page (RUN-14)
    this.liveView.instanceGone(instance.id)
    instance.live = null
    this.cards.drop(instance, 'destroyed')
    this.stopLive(live)
    await live.context.close().catch(() => {})
    this.log.info(`[browser-host] page parked id=${instance.id} reason=${reason}`)
    this.emitStateChange(instance)
    this.notePageGone()
  }

  /** Parks pages nobody used for a while; closes Chromium once no page has been open for a while. */
  async sweep(): Promise<void> {
    // A member who had a browser and did nothing in it for a while gives it back (RUN-14)
    endIdleTakeovers(this.takeovers, this.instances.values())
    const now = this.now()
    const parkAfter = this.options.parkAfterMs ?? PAGE_PARK_AFTER_MS
    for (const instance of this.instances.values()) {
      // A watched page stays open (RUN-14), and a recording one (RUN-18); it parks once nobody watches and it is idle
      if (instance.live && !instance.opening && instance.busy === 0 && !this.liveView.isWatched(instance.id) && !this.recordings.isRecording(instance.id) && !this.films.isFilmed(instance.id) && now - instance.lastUsedAt >= parkAfter) {
        await this.park(instance, 'idle')
      }
    }
    const idleClose = this.options.chromiumIdleCloseMs ?? CHROMIUM_IDLE_CLOSE_MS
    if (this.noPageSince !== null && now - this.noPageSince >= idleClose && this.chromium.isRunning()) {
      await this.chromium.close('idle')
    }
  }

  /** The session's browser ended: the next call starts it again, and that call is told why. */
  private endSession(instance: HeadlessInstance, reason: BrowserSessionEndReason, detail?: string): void {
    this.ended.set(sessionKey(instance.ownerSessionId, instance.browserSession), { reason, ...(detail ? { detail } : {}) })
    this.forget(instance, reason === 'lost' ? 'lost' : undefined)
  }

  private forget(instance: HeadlessInstance, end?: 'lost'): void {
    this.instances.delete(instance.id)
    this.signIns.drop(instance.id)
    this.shared?.drop(instance.id)
    this.accounts.forget(instance.id)
    // Its recording is kept as it is (RUN-18); a trace not stopped is not
    this.recordings.instanceGone(instance)
    this.films.instanceGone(instance)
    instance.trace = null
    this.liveView.instanceGone(instance.id)
    this.cards.drop(instance, 'destroyed')
    this.emitRemoved(instance.id, end)
    const live = instance.live
    instance.live = null
    if (live) {
      this.stopLive(live)
      void live.context.close().catch(() => {})
    }
    this.notePageGone()
  }

  private onChromiumLost(detail: string): void {
    if (this.shuttingDown) return
    for (const instance of [...this.instances.values()]) {
      const pending = this.pendingLost.delete(instance)
      if (instance.live || instance.opening || pending) this.endSession(instance, 'lost', detail)
    }
  }

  /** The runner stops: every main profile is saved, then Chromium closes. */
  async shutdown(): Promise<void> {
    this.shuttingDown = true
    if (this.sweepTimer) clearInterval(this.sweepTimer)
    this.sweepTimer = null
    if (this.switchTimer) clearInterval(this.switchTimer)
    this.switchTimer = null
    // A recording under way is kept as it is
    await this.recordings.stopAll()
    for (const instance of this.instances.values()) {
      if (instance.live) await this.park(instance, 'shutdown')
    }
    await this.chromium.close('shutdown')
  }

  /** Whether Chromium runs now (metrics, tests). */
  isChromiumRunning(): boolean {
    return this.chromium.isRunning()
  }

  /** The Chromium version, without starting it (RUN-18: Settings > Browser's "check browser"). */
  chromiumVersion(): string | null {
    return this.chromium.version()
  }

  /** The record of a browser (tests, RUN-14's live view). */
  inspect(id: string): HeadlessInstance | undefined {
    return this.instances.get(id)
  }

  // -- Session lifecycle ----------------------------------------------------

  setSessionPathResolver(fn: (sessionId: string) => string | null): void {
    this.sessionPathResolver = fn
  }

  /**
   * The chat was deleted: its browsers close, and its recordings, traces and other step files go with
   * it (RUN-18: they can show whatever its pages showed).
   */
  destroyForSession(sessionId: string): void {
    const discarding: Array<Promise<void>> = []
    for (const instance of [...this.instances.values()]) {
      if (instance.boundSessionId !== sessionId && instance.ownerSessionId !== sessionId) continue
      if (instance.ownerSessionId === sessionId) {
        discarding.push(this.recordings.discard(instance))
        instance.trace = null
      }
      this.destroyInstance(instance.id)
    }
    this.films.discard(sessionId)
    const dir = this.sessionArtifactsDir(sessionId)
    void Promise.all(discarding).then(() => {
      rmSync(dir, { recursive: true, force: true })
    }).catch((error) => {
      this.log.warn(`[browser-host] a deleted chat's step files were not removed: ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  async clearVisualsForSession(sessionId: string): Promise<void> {
    this.clearAgentControl(sessionId)
  }

  unbindAllForSession(sessionId: string): void {
    for (const instance of this.instances.values()) {
      if (instance.boundSessionId === sessionId) instance.boundSessionId = null
    }
  }

  getOrCreateForSession(sessionId: string, options?: { workspaceId?: string | null; browserSession?: string }): string {
    return this.createForSession(sessionId, options)
  }

  async getOrCreateForSessionAsync(sessionId: string, options?: { workspaceId?: string | null; browserSession?: string }): Promise<string> {
    return this.createForSession(sessionId, options)
  }

  setAgentControl(sessionId: string, meta: { displayName?: string; intent?: string }, options?: { workspaceId?: string | null; browserSession?: string }): void {
    const name = normalizeBrowserSessionName(options?.browserSession)
    const intent = { ...(meta.displayName ? { displayName: meta.displayName } : {}), ...(meta.intent ? { intent: meta.intent } : {}) }
    this.intents.set(sessionKey(sessionId, name), intent)
    const instance = this.find(sessionId, name)
    if (instance) {
      if (options?.workspaceId !== undefined && instance.workspaceId === null) instance.workspaceId = options.workspaceId
      this.setIntent(instance, intent)
    }
  }

  // -- Instance management --------------------------------------------------

  /**
   * The session's own browser: an earlier turn's, else a new one. A cloud browser is never handed
   * to another chat: each keeps its own page, and `main` shares only the member's saved profile.
   */
  createForSession(sessionId: string, options?: { show?: boolean; workspaceId?: string | null; browserSession?: string }): string {
    if (this.shuttingDown) throw new Error('The cloud browser is shutting down with the runner.')
    if (this.switchedOff()) throw new Error(BROWSER_SWITCHED_OFF)
    const name = normalizeBrowserSessionName(options?.browserSession)
    const own = [...this.instances.values()].find(instance => instance.ownerSessionId === sessionId && instance.browserSession === name)
    if (own) {
      own.boundSessionId = sessionId
      if (options?.workspaceId !== undefined) own.workspaceId = options.workspaceId
      return own.id
    }
    return this.create(sessionId, options?.workspaceId ?? null, name).id
  }

  async createForSessionAsync(sessionId: string, options?: { show?: boolean; workspaceId?: string | null; browserSession?: string }): Promise<string> {
    return this.createForSession(sessionId, options)
  }

  getInstance(id: string): BrowserInstanceSnapshot | undefined {
    const instance = this.instances.get(id)
    if (!instance) return undefined
    return {
      ownerType: instance.ownerType === 'manual' || !instance.boundSessionId ? 'manual' : 'session',
      ownerSessionId: instance.ownerType === 'manual' ? null : instance.ownerSessionId,
      isVisible: false,
      title: instance.title,
      currentUrl: instance.live?.failedAddress ?? instance.url,
    }
  }

  async getInstanceAsync(id: string): Promise<BrowserInstanceSnapshot | undefined> {
    return this.getInstance(id)
  }

  private toInfo(instance: HeadlessInstance): BrowserInstanceInfo {
    const mocked = instance.mocks.length > 0 || instance.offline
    const card = this.cards.cardOf(instance)
    const signIn = this.signIns.info(instance, this.shared ? { possible: this.shared.isPossible(instance), forAll: this.shared.shown(instance) } : undefined)
    const recording = this.recordings.info(instance.id)
    return {
      id: instance.id,
      // A page that shows a value typed by name never sends it to a watcher (RUN-18)
      url: this.accounts.redact(instance.live?.failedAddress ?? instance.url),
      title: this.accounts.redact(instance.title),
      favicon: null,
      isLoading: !!instance.live?.loading,
      canGoBack: instance.canGoBack,
      canGoForward: instance.canGoForward,
      boundSessionId: instance.boundSessionId,
      ownerType: instance.ownerType === 'manual' || !instance.boundSessionId ? 'manual' : 'session',
      ownerSessionId: instance.ownerType === 'manual' ? null : instance.ownerSessionId,
      isVisible: false,
      agentControlActive: !!instance.agentIntent,
      themeColor: null,
      workspaceId: instance.workspaceId,
      browserSession: instance.browserSession,
      ...(mocked ? { mocked: { routes: instance.mocks.map(mock => mock.pattern), offline: instance.offline } } : {}),
      stepCount: instance.steps.size,
      stepsRevision: instance.stepsRevision,
      issueCount: instance.diagnostics.length,
      diagnosticsRevision: instance.diagnosticsRevision,
      ...(instance.takeover ? { takeover: takeoverInfo(instance.takeover) } : {}),
      pause: pauseStateOf(instance),
      ...(card ? { pageCard: card } : {}),
      ...(instance.device ? { device: instance.device } : {}),
      ...(Object.keys(instance.media).length > 0 ? { media: { ...instance.media } } : {}),
      ...(instance.offline ? { offline: true } : {}),
      ...(signIn ? { signIn } : {}),
      ...(recording ? { recording } : {}),
      ...(instance.pageEditor?.summary ? { pageEdits: instance.pageEditor.summary } : {}),
    }
  }

  listInstances(): BrowserInstanceInfo[] {
    return [...this.instances.values()].map(instance => this.toInfo(instance))
  }

  async listInstancesAsync(): Promise<BrowserInstanceInfo[]> {
    return this.listInstances()
  }

  focusBoundForSession(sessionId: string, options?: { workspaceId?: string | null; browserSession?: string }): string {
    return this.createForSession(sessionId, { ...options, show: false })
  }

  async focusBoundForSessionAsync(sessionId: string, options?: { workspaceId?: string | null; browserSession?: string }): Promise<string> {
    return this.focusBoundForSession(sessionId, options)
  }

  async takeBrowserSessionEndAsync(sessionId: string, browserSession?: string, options?: { consume?: boolean }): Promise<{ reason: BrowserSessionEndReason; detail?: string } | null> {
    const key = sessionKey(sessionId, normalizeBrowserSessionName(browserSession))
    const ended = this.ended.get(key) ?? null
    if (ended && options?.consume !== false) this.ended.delete(key)
    return ended
  }

  /**
   * The agent's side of who has the browser (RUN-14 step 5, `takeover.ts`): its request to hand it
   * over or a security check, Pause's gate, and the status its waiting calls poll.
   */
  async browserTakeoverAsync(sessionId: string, browserSession: string | undefined, action: BrowserTakeoverAction): Promise<BrowserTakeoverStatus> {
    if (action.op === 'request' || action.op === 'challenge') {
      const id = this.createForSession(sessionId, { browserSession })
      return agentAction(this.takeovers, this.instances.get(id), action)
    }
    return agentAction(this.takeovers, this.find(sessionId, browserSession), action)
  }

  /** The chat got a message (`from`: the member who wrote it): their browsers of it, and those nobody took, go back to the agent. */
  handBackBrowserForSession(sessionId: string, from?: string): void {
    for (const instance of this.instances.values()) {
      if (instance.boundSessionId === sessionId || instance.ownerSessionId === sessionId) handBackForMessage(this.takeovers, instance, from)
    }
  }

  /** The turn was stopped: the agent no longer waits for its requests to take over. */
  endTakeoverRequestsForSession(sessionId: string): void {
    for (const instance of this.instances.values()) {
      if (instance.boundSessionId === sessionId || instance.ownerSessionId === sessionId) endRequestForStop(this.takeovers, instance)
    }
  }

  async takePageHealthAsync(sessionId: string, browserSession?: string): Promise<string | null> {
    const instance = this.find(sessionId, browserSession)
    if (!instance) return null
    // SHW-9: a page that asked for a sign-in opens signed in again before the agent goes on
    const signedIn = await this.shared?.after(instance) ?? []
    const events = [...instance.pageEvents.map(event => event.text), ...signedIn]
    instance.pageEvents = []
    const health = formatPageHealth(instance.pageHealth.take(), PAGE_HEALTH_LABEL, instance.pageSpeed.take())
    const mocked = browserMockedLine(instance.mocks, instance.offline)
    const lines = [...new Set(events), ...(mocked ? [mocked] : []), ...(health ? [health] : [])]
    return lines.length > 0 ? lines.join('\n') : null
  }

  // -- The live view (RUN-14) -----------------------------------------------

  /** The page's size in CSS pixels: a phone's or tablet's screen while one is shown, else the viewport. */
  private pageSizeOf(instance: HeadlessInstance): { width: number; height: number } {
    const device = instance.device
    if (isMobileBrowserDevice(device)) {
      const viewport = BROWSER_DEVICE_INFO[device].viewport
      if (viewport) return { width: viewport.width, height: viewport.height }
    }
    return { ...instance.viewport }
  }

  /** While the kill switch is on, the live view answers as a channel the cloud does not offer. */
  private refuseWhileSwitchedOff(): void {
    if (this.switchedOff()) throw new CodedError('NOT_OFFERED_IN_CLOUD', BROWSER_SWITCHED_OFF)
  }

  /** Where `browser-pane:frame` pushes go (the runner's handler). */
  onFrame(push: (clientId: string, instanceId: string, frame: BrowserPanelFrame) => void): void {
    this.framePushers.push(push)
  }

  /** `browser-pane:watch`: frames of the browser for the caller's client, opening its page if needed. */
  async watch(id: string, options: BrowserPanelWatchOptions | undefined, caller: BrowserPanelCaller): Promise<BrowserPanelWatchResult> {
    this.refuseWhileSwitchedOff()
    if (!this.instances.has(id)) throw new Error(BROWSER_LIVE_VIEW_MESSAGES.closed)
    this.noteCaller(caller)
    return this.liveView.watch(caller.clientId, id, options && typeof options === 'object' ? options : {})
  }

  unwatch(id: string, caller: BrowserPanelCaller): void {
    this.liveView.unwatch(caller.clientId, id)
  }

  frameAck(id: string, seq: unknown, caller: BrowserPanelCaller): void {
    this.liveView.ack(caller.clientId, id, seq)
  }

  /** The clients watching a browser now (tests, the runner's metrics). */
  watchersOf(id: string): string[] {
    return this.liveView.watchersOf(id)
  }

  /** `browser-pane:input`: one event or a batch, checked whole, then applied in order. */
  async panelInput(id: string, input: unknown, caller: BrowserPanelCaller): Promise<BrowserPanelInputResult> {
    this.refuseWhileSwitchedOff()
    const answer = await this.applyPanelInput(id, input, caller)
    this.options.metrics?.input(answer.accepted ? 'ok' : answer.reason ?? 'invalid')
    return answer
  }

  private async applyPanelInput(id: string, input: unknown, caller: BrowserPanelCaller): Promise<BrowserPanelInputResult> {
    const instance = this.instances.get(id)
    if (!instance) return { accepted: false, applied: 0, reason: 'unknown-instance' }
    this.noteCaller(caller)
    const checked = checkInput(input)
    // A click made at once after Select element is for the picker: before it runs, the click would be refused, or press something in the page
    if (instance.pickStarting?.sub === caller.sub) {
      await instance.pickStarting.over
      if (this.instances.get(id) !== instance) return { accepted: false, applied: 0, reason: 'unknown-instance' }
    }
    // Only the member who has the browser types into it (or who opened this manual browser, while nobody has it)
    if (this.inputRefusalFor(instance, caller, 'refusal' in checked ? null : checked.events)) return { accepted: false, applied: 0, reason: 'not-holder' }
    if ('refusal' in checked) return { accepted: false, applied: 0, reason: checked.refusal }
    const allowed = this.inputRate.take(caller.clientId, checked.events.length)
    const events = checked.events.slice(0, allowed)
    const queue = this.inputQueues.get(instance) ?? new InputQueue()
    this.inputQueues.set(instance, queue)
    const pointer = this.pointers.get(instance) ?? { buttons: 0 }
    this.pointers.set(instance, pointer)
    // On the picture this person has now; the queue may take a while
    const seen = this.liveView.frameGeometry(id, caller.clientId)
    const result = await queue.run(async () => {
      if (events.length === 0) return { accepted: true, applied: 0 } as BrowserPanelInputResult
      instance.busy++
      try {
        const live = await this.use(instance)
        const geometry = () => {
          const frame = seen ?? this.liveView.frameGeometry(id)
          const page = this.pageSizeOf(instance)
          return frame
            ? { frameWidth: frame.width, frameHeight: frame.height, pageWidth: frame.pageWidth, pageHeight: frame.pageHeight }
            : { frameWidth: page.width, frameHeight: page.height, pageWidth: page.width, pageHeight: page.height }
        }
        return await applyInput(events, live.scripts, geometry, pointer, () => this.instances.get(id) === instance && instance.live === live, this.dialogWatch(instance))
      } catch {
        return { accepted: false, applied: 0, reason: this.instances.get(id) === instance ? 'invalid' : 'unknown-instance' } as BrowserPanelInputResult
      } finally {
        instance.busy--
        instance.lastUsedAt = this.now()
      }
    })
    if (result.applied > 0) {
      noteHolderInput(instance, caller, this.now())
      this.noteInteracted(instance)
    }
    if (result.accepted && allowed < checked.events.length) return { accepted: false, applied: result.applied, reason: 'rate' }
    return result
  }

  /** A dialog the page opened holds its input (`dialog-open`): input stops there instead of waiting for its card. */
  private dialogWatch(instance: HeadlessInstance): InputDialogWatch {
    return {
      isOpen: () => this.cards.hasOpenDialog(instance),
      next: () => {
        let waiters = this.dialogWaiters.get(instance)
        if (!waiters) {
          waiters = new Set()
          this.dialogWaiters.set(instance, waiters)
        }
        let opened!: () => void
        const promise = new Promise<void>(resolve => { opened = resolve })
        const waiter = () => {
          waiters!.delete(waiter)
          opened()
        }
        waiters.add(waiter)
        return { opened: promise, cancel: () => { waiters!.delete(waiter) } }
      },
    }
  }

  /**
   * Why the caller's input does not reach the page: `not-holder`, or null. While the caller's own
   * element picker runs, their pointer and Escape reach it without the browser.
   */
  private inputRefusalFor(instance: HeadlessInstance, caller: BrowserPanelCaller, events: readonly BrowserPanelInput[] | null): 'not-holder' | null {
    if (!hasCloudRight(caller, 'cowork.browser.use')) return 'not-holder'
    if (inputRefusal(instance, caller) === null) return null
    const picker = instance.live?.picker
    const toPicker = picker && picker.sub === caller.sub && events !== null && events.length > 0
      && events.every(event => event.kind === 'mouse' || event.kind === 'wheel' || (event.kind === 'key' && event.key === 'Escape'))
    return toPicker ? null : 'not-holder'
  }

  /**
   * `browser-pane:set-view-size`: the page's viewport, kept within 320 to 1920 by 240 to 1200; the next
   * frame has that size, and the agent's next browser result says a person changed it.
   */
  async setViewSize(id: string, size: unknown, caller: BrowserPanelCaller): Promise<BrowserPanelViewSize> {
    this.refuseWhileSwitchedOff()
    const instance = this.instances.get(id)
    if (!instance) throw new Error(BROWSER_LIVE_VIEW_MESSAGES.closed)
    this.noteCaller(caller)
    // Editors only, and while a member has the browser only they (C13, A3f)
    assertMayResize(instance, caller)
    const applied = clampViewSize(size)
    if (!applied) throw new Error('A view size is a width and a height, in pixels.')
    if (isMobileBrowserDevice(instance.device)) throw new Error(BROWSER_LIVE_VIEW_MESSAGES.deviceScreen)
    const changed = applied.width !== instance.viewport.width || applied.height !== instance.viewport.height
    instance.viewport = { ...applied }
    // The running screencast's frames from here on show the page mid-resize: none goes out
    if (changed) this.liveView.hold(id)
    try {
      await this.withPage(id, live => live.page.setViewportSize(applied))
    } finally {
      if (changed) await this.restartLiveViewPainted(instance)
    }
    if (changed) notePageEvent(instance, `A person watching this browser changed its page size to ${applied.width} x ${applied.height}; screenshots and coordinates now use that size.`)
    return applied
  }

  /**
   * The live view starts again at the page's new size once the page has painted at it: Chromium's
   * first screencast frame after a resize can still show the old size, cut (in the runner image a
   * 390 x 844 page came out 390 x 757). Two animation frames, or at most `PAINT_SETTLE_MS`; a frame
   * still cut after that is dropped by the live view (`frameFault`).
   */
  private async restartLiveViewPainted(instance: HeadlessInstance | undefined): Promise<void> {
    if (!instance) return
    const live = instance.live
    if (live && this.liveView.isWatched(instance.id)) {
      const painted = live.page.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))').catch(() => false)
      await Promise.race([painted, new Promise(resolve => setTimeout(resolve, PAINT_SETTLE_MS))])
    }
    await this.liveView.restart(instance.id)
  }

  /** A client went away: it watches nothing any more and its input rate is forgotten. */
  releaseClient(clientId: string): void {
    this.liveView.releaseClient(clientId)
    this.inputRate.forget(clientId)
    // A holder's takeover is not ended here: it ends after 10 minutes without their input (A5e)
    this.clientSubs.delete(clientId)
  }

  /** Which member a client is, for who may see a browser's picture while one signs in. */
  private noteCaller(caller: BrowserPanelCaller): void {
    if (caller.clientId && this.clientSubs.get(caller.clientId) !== caller.sub) {
      this.clientSubs.set(caller.clientId, caller.sub)
      for (const id of this.liveView.watchedBy(caller.clientId)) this.liveView.refreshViewers(id)
    }
  }

  // -- The Browser panel (RUN-14 steps 5 to 7) --------------------------------

  onStateChange(callback: (info: BrowserInstanceInfo) => void): void {
    this.stateListeners.push(callback)
  }

  onRemoved(callback: (id: string, end?: 'lost') => void): void {
    this.removedListeners.push(callback)
  }

  onInteracted(callback: (id: string) => void): void {
    this.interactedListeners.push(callback)
  }

  private tell<T extends unknown[]>(listeners: Array<(...told: T) => void>, told: T, what: string): void {
    for (const listener of listeners) {
      try {
        listener(...told)
      } catch (error) {
        this.log.warn(`[browser-host] ${what} push failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  /** The browser's panel state changed (a takeover, a card, a navigation): pushed now. */
  private emitStateChange(instance: HeadlessInstance): void {
    const timer = this.stateTimers.get(instance.id)
    if (timer) clearTimeout(timer)
    this.stateTimers.delete(instance.id)
    if (this.instances.get(instance.id) !== instance || this.stateListeners.length === 0) return
    this.tell(this.stateListeners, [this.toInfo(instance)], 'state')
  }

  /** Steps, issues and a load starting change often: their push waits `LIST_STATE_DELAY_MS` and goes once. */
  private scheduleState(instance: HeadlessInstance): void {
    if (this.stateTimers.has(instance.id) || this.stateListeners.length === 0) return
    const timer = setTimeout(() => {
      this.stateTimers.delete(instance.id)
      this.emitStateChange(instance)
    }, LIST_STATE_DELAY_MS)
    timer.unref?.()
    this.stateTimers.set(instance.id, timer)
  }

  private emitRemoved(id: string, end?: 'lost'): void {
    const timer = this.stateTimers.get(id)
    if (timer) clearTimeout(timer)
    this.stateTimers.delete(id)
    this.lastInteractedAt.delete(id)
    this.tell(this.removedListeners, end ? [id, end] : [id], 'removed')
  }

  /** A person's input reached the page (`browser-pane:interacted`), told at most once a second. */
  private noteInteracted(instance: HeadlessInstance): void {
    const now = this.now()
    const last = this.lastInteractedAt.get(instance.id)
    if (last !== undefined && now - last < INTERACTED_EVERY_MS) return
    this.lastInteractedAt.set(instance.id, now)
    this.tell(this.interactedListeners, [instance.id], 'interacted')
  }

  /**
   * The cloud's rules for the panel's channels on one browser, asked before each (RUN-14): its page
   * calls are input (only whoever has the browser), its pictures and lists are not for others while
   * a member signs in, and closing it waits for the member who has it, unless the caller is the
   * owner. Throws `FORBIDDEN_ROLE`; a browser that is gone is left to the call itself.
   */
  checkPanelCall(id: string, channel: string, caller: BrowserPanelCaller): void {
    const instance = this.instances.get(id)
    if (!instance) return
    this.noteCaller(caller)
    const kind = PANEL_CALL_KINDS.get(channel)
    if (kind === 'control') assertMayControl(instance, caller)
    else if (kind === 'view') assertMayView(instance, caller)
    else if (kind === 'act') {
      assertMayAnswerCard(instance, caller)
      assertMayView(instance, caller)
    } else if (kind === 'close') assertMayClose(instance, caller)
  }

  /**
   * The Browser panel's + (a manual browser), or the browser `id` when it exists, as on desktop. The
   * member who opens one uses it without taking it over (C15); `ownerType: 'session'` opens that
   * session's own browser.
   */
  createInstance(id?: string, options?: CreateBrowserInstanceOptions, caller?: BrowserPanelCaller): string {
    if (id && this.instances.has(id)) return id
    if (caller && !hasCloudRight(caller, 'cowork.browser.use')) throw forbidden('A viewer can watch the browsers here but not open one.')
    if (options?.ownerType === 'session' && options.ownerSessionId) {
      return this.createForSession(options.ownerSessionId, { workspaceId: options.workspaceId, browserSession: options.browserSession })
    }
    if (this.shuttingDown) throw new Error('The cloud browser is shutting down with the runner.')
    if (this.switchedOff()) throw new Error(BROWSER_SWITCHED_OFF)
    if (caller) this.noteCaller(caller)
    const openedBy = caller ? { sub: caller.sub, name: caller.name } : null
    const theirs = [...this.instances.values()].filter(instance => instance.ownerType === 'manual' && (instance.openedBy?.sub ?? null) === (openedBy?.sub ?? null))
    if (theirs.length >= this.limits.browsersPerChat && !this.closedUnusedOf(theirs)) {
      throw new Error(`You have ${theirs.length} browsers open here, the most one member can have: close one first.`)
    }
    const instanceId = id && MANUAL_BROWSER_ID.test(id) ? id : `browser-${randomUUID().slice(0, 8)}`
    const instance = this.create(`manual:${instanceId}`, options?.workspaceId ?? null, normalizeBrowserSessionName(options?.browserSession), {
      id: instanceId,
      ownerType: 'manual',
      openedBy,
      member: openedBy?.sub || null,
    })
    return instance.id
  }

  /** The session bar's Close: the browser ends, and the agent's next call on it starts it again and is told so. */
  closeBrowserSession(id: string): void {
    const instance = this.instances.get(id)
    if (!instance) return
    if (instance.ownerType === 'session') this.ended.set(sessionKey(instance.ownerSessionId, instance.browserSession), { reason: 'closed' })
    this.log.info(`[browser-host] browser session closed in the panel id=${id} session=${instance.ownerSessionId} name=${instance.browserSession}`)
    this.destroyInstance(id)
  }

  /** Take over, Give back, Done, Skip, the panel closing, Pause, Step, Resume (`takeover.ts`). */
  takeoverPanelAction(id: string, action: BrowserTakeoverPanelAction, caller?: BrowserPanelCaller): void {
    const instance = this.instances.get(id)
    if (!instance) return
    if (caller) this.noteCaller(caller)
    panelAction(this.takeovers, instance, action, caller)
  }

  /** The panel's answer on a page card (`browser-pane:answer-page-card`), from whoever may use the page now. */
  async answerPageCard(id: string, answer: BrowserPageCardAnswer, caller?: BrowserPanelCaller): Promise<{ ok: boolean; result?: string }> {
    const instance = this.instances.get(id)
    if (!instance) return { ok: false }
    if (caller) {
      this.noteCaller(caller)
      assertMayAnswerCard(instance, caller)
    }
    const answered = await this.cards.answer(instance, answer, caller?.name.trim() || 'The user')
    if (answered.ok && caller) {
      noteHolderInput(instance, caller, this.now())
      this.noteInteracted(instance)
    }
    return answered
  }

  /** The panel's sign-in bar: Save, Not now or Forget (RUN-18, `browser-pane:sign-in`). */
  async signInAction(id: string, action: BrowserPanelSignInAction, caller?: BrowserPanelCaller): Promise<BrowserPanelSignInAnswer> {
    const instance = this.require(id)
    if (action !== 'share') return this.signIns.action(instance, action)
    const project = this.projectOf(instance)
    const environment = project?.approved ? environmentForUrl(project.parsed, instance.url) : null
    const refusal = this.signInsRefusal(instance)
    if (!this.shared || !caller || !project || !environment) return { ok: false, error: NOT_TO_SHARE }
    if (refusal) return { ok: false, error: refusal }
    return this.shared.offer(instance, caller.sub, { all: await this.accounts.accountsOf(project, environment), used: this.signIns.accountOf(instance, environment.name) })
  }

  /** Saved sign-ins were forgotten in Settings > Browser. */
  signInsForgotten(which: ForgottenSignIns): void {
    for (const instance of this.instances.values()) this.signIns.forgotten(instance, which)
  }

  /** The page's issues (BRW-06): RUN-06's buffer, newest last. */
  getDiagnostics(id: string): BrowserDiagnostic[] {
    return (this.instances.get(id)?.diagnostics ?? []).map(issue => ({ ...issue }))
  }

  clearDiagnostics(id: string): void {
    const instance = this.instances.get(id)
    if (!instance || instance.diagnostics.length === 0) return
    instance.diagnostics = []
    instance.diagnosticsRevision++
    this.scheduleState(instance)
  }

  /** The step rail (BRW-05). */
  getSteps(id: string): BrowserStep[] {
    return this.instances.get(id)?.steps.list() ?? []
  }

  /**
   * A file one of the browser's steps made, for the panel to open (WEB-09): its place in the
   * workspace's folder, with forward slashes. A step file the runner keeps outside it is copied into
   * the session folder first; one of a person's own tab, which has no chat, into the workspace's own
   * `browser-steps`. Any other file is refused.
   */
  async openStepArtifact(id: string, filePath: string): Promise<BrowserStepArtifactOpened> {
    const instance = this.instances.get(id)
    if (!instance || typeof filePath !== 'string' || !instance.steps.artifactPaths().includes(filePath)) {
      throw new Error('This file is not one of the browser’s steps.')
    }
    const root = this.uploadRulesFor(instance).workspaceRoot
    if (!root) throw new Error('This browser belongs to no workspace folder, so its files cannot be opened from the panel.')
    const real = await realpath(filePath).catch(() => null)
    if (!real) throw new Error('This step’s file is no longer kept.')
    const realRoot = await realpath(root).catch(() => root)
    let inWorkspace = isInside(realRoot, real) ? real : null
    if (!inWorkspace) {
      const sessionPath = instance.ownerType === 'manual' ? realRoot : this.sessionPathResolver?.(instance.ownerSessionId) ?? null
      const realSession = sessionPath ? await realpath(sessionPath).catch(() => null) : null
      if (!realSession || !isInside(realRoot, realSession)) throw new Error('This step’s file is kept outside the workspace, so the panel cannot open it.')
      const dir = join(realSession, 'browser-steps')
      mkdirSync(dir, { recursive: true })
      const traceDir = dirname(real)
      if (basename(real) === 'index.html' && basename(dirname(traceDir)) === 'traces' && basename(traceDir).startsWith('trace-')) {
        // A trace's viewer opens with its pictures, requests and console beside it (RUN-18)
        const target = join(dir, basename(traceDir))
        if (!statSync(target, { throwIfNoEntry: false })) cpSync(traceDir, target, { recursive: true })
        inWorkspace = join(target, 'index.html')
      } else {
        const target = join(dir, basename(real))
        if (!statSync(target, { throwIfNoEntry: false })) copyFileSync(real, target)
        inWorkspace = target
      }
    }
    return { path: relative(realRoot, inWorkspace).split(/[\\/]+/).join('/') }
  }

  /**
   * The page of browser `id` for `caller`'s workflow recorder (RUN-18 step 6): checked as Record is,
   * the page opened when it is not, one adapter per member and page (its own CDP session and world),
   * gone with the page.
   */
  async workflowContents(id: string, caller?: BrowserPanelCaller): Promise<RecordableContents> {
    if (!this.instances.has(id)) throw new Error('That browser tab is closed')
    if (caller) this.checkPanelCall(id, RPC_CHANNELS.browserWorkflow.START, caller)
    return this.withPage(id, async (live) => {
      const member = caller?.sub ?? ''
      const known = live.workflows?.get(member)
      if (known && !known.isDestroyed()) return known
      const contents = await pageWorkflowContents(live.page)
      live.workflows ??= new Map()
      live.workflows.set(member, contents)
      return contents
    })
  }

  /** The Browser panel's "Record a GIF of this session" and its Stop (RUN-18; checked by `checkPanelCall`). */
  async panelRecording(id: string, op: 'start' | 'stop'): Promise<BrowserRecordingSummary | null> {
    const instance = this.require(id)
    if (op === 'start') {
      await this.recordings.start(instance, { format: 'gif', by: 'user' })
      return null
    }
    const summary = await this.recordings.stop(instance, 'user')
    if (summary?.error) throw new Error(summary.error)
    return summary ?? null
  }

  /** A JPEG of the page now that fits `box`; null when no page is open. */
  private async pagePicture(instance: HeadlessInstance, box: { maxWidth: number; maxHeight: number }, quality: number): Promise<Buffer | null> {
    const live = instance.live
    if (!live || live.page.isClosed()) return null
    return (await pictureOfPage(live.page, box, quality)).image
  }

  /** A chat's step files: its screenshots, recordings and traces. */
  private sessionArtifactsDir(sessionId: string): string {
    return join(this.options.configDir, 'browser', 'artifacts', sessionId.replace(/[^A-Za-z0-9._-]/g, '_'))
  }

  /** A world of the page's main frame its own scripts cannot see. */
  private async isolatedWorld(live: LivePage): Promise<number> {
    const tree = await live.scripts.send('Page.getFrameTree')
    const frameId = String(tree?.frameTree?.frame?.id ?? '')
    const world = await live.scripts.send('Page.createIsolatedWorld', { frameId, worldName: PICKER_WORLD_NAME, grantUniveralAccess: false })
    return Number(world?.executionContextId)
  }

  /**
   * Select an element (BRW-07): the desktop's picker in an isolated world of the page, until the
   * member clicks an element (its description and a picture cropped to it) or cancels (null). While
   * it runs, the member's pointer and Escape reach it without their having the browser.
   */
  async pickElement(id: string, caller?: BrowserPanelCaller, options: { edit?: boolean } = {}): Promise<BrowserPickResult | null> {
    const instance = this.require(id)
    if (caller) {
      this.noteCaller(caller)
      assertMayAnswerCard(instance, caller)
      assertMayView(instance, caller)
    }
    // Escape right after Select element can come before the picker runs in the page: remembered here
    let isOver!: () => void
    const starting = { sub: caller?.sub ?? '', cancelled: false, over: new Promise<void>(resolve => { isOver = resolve }) }
    instance.pickStarting = starting
    const clearStarting = () => {
      if (instance.pickStarting === starting) instance.pickStarting = null
      isOver()
    }
    return this.withPage(id, async (live) => {
      const before = live.picker
      if (before) await live.scripts.evaluate(CANCEL_PICKER_SCRIPT, { contextId: before.contextId }).catch(() => false)
      const contextId = await this.isolatedWorld(live)
      const picker = { sub: starting.sub, contextId }
      if (!starting.cancelled) live.picker = picker
      clearStarting()
      if (starting.cancelled) return null
      this.log.info(`[browser-host] picker started id=${id}`)
      let picked: unknown = null
      try {
        picked = await live.scripts.evaluate(options.edit ? DEEP_PICKER_SCRIPT : PICKER_SCRIPT, { contextId })
      } catch {
        // The page went on (a navigation) or went away: nothing was picked
      } finally {
        if (live.picker === picker) live.picker = null
      }
      if (!isPickedElement(picked)) return null
      const element = checkedPickedElement(picked)
      const result: BrowserPickResult = { element, url: live.page.url() }
      if (element.rect) {
        try {
          // The outline is gone; let the page paint once without it
          await sleep(60)
          const [width, height] = await live.scripts.evaluate('[window.innerWidth, window.innerHeight]', { contextId }) as [number, number]
          const crop = visibleCrop(element.rect, { width, height })
          if (crop) result.imageBase64 = (await live.page.screenshot({ type: 'png', clip: crop })).toString('base64')
        } catch (error) {
          this.log.warn(`[browser-host] picker crop failed id=${id}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      this.log.info(`[browser-host] picker picked id=${id} tag=${element.tagName}`)
      const look = options.edit ? await this.editorOf(instance).look('picked').catch(() => null) : null
      if (look) result.look = look
      return result
    }).finally(clearStarting)
  }

  /** The changes by hand on the page of a browser (SHW-5). The list is there as long as the browser, and in the chat's folder. */
  private editorOf(instance: HeadlessInstance): PageEditor {
    return (instance.pageEditor ??= new PageEditor({
      isOpen: () => !!instance.live && !instance.live.page.isClosed(),
      page: async () => this.editablePage(instance, await this.use(instance)),
      folder: () => this.projectFolderFor(instance),
      keepIn: () => (instance.ownerType === 'manual' ? null : this.sessionPathResolver?.(instance.ownerSessionId) ?? null),
      onChange: () => this.emitStateChange(instance),
      warn: message => this.log.warn(`[browser-host] ${message} id=${instance.id}`),
    }))
  }

  private editablePage(instance: HeadlessInstance, live: LivePage): EditablePage {
    return {
      run: async (expression, world) => live.scripts.evaluate(expression, world === 'apart' ? { contextId: await this.isolatedWorld(live) } : {}),
      url: () => live.page.url(),
      picture: async () => (await live.page.screenshot({ type: 'png' })).toString('base64'),
      load: async (url) => {
        // An address of the list goes the way of every other one: the network's rules, then the ones for sites
        const decision = this.check(url)
        if (!decision.allowed) throw new Error(decision.message)
        const site = this.siteDecision(instance, url)
        if (!site.allowed) throw new SitePolicyBlockedError(url, site)
        await live.page.goto(url, { waitUntil: 'load', timeout: 30_000 })
      },
    }
  }

  pageEditor(id: string): Pick<PageEditor, 'look' | 'leave' | 'list' | 'set' | 'pictures' | 'check'> {
    const editor = this.editorOf(this.require(id))
    return {
      look: at => this.withPage(id, () => editor.look(at)),
      leave: () => editor.leave(),
      list: () => editor.list(),
      set: (rev, edits) => this.withPage(id, () => editor.set(rev, edits)),
      pictures: () => this.withPage(id, () => editor.pictures()),
      check: () => this.withPage(id, () => editor.check()),
    }
  }

  pageEditsOnPage(id: string): number {
    return this.instances.get(id)?.pageEditor?.summary?.count ?? 0
  }

  /** The agent's `check-edits`: whether the page of the code is as the person showed it. */
  async checkPageEdits(id: string): Promise<PageEditCheck[] | null> {
    if (this.options.isPageEditsOff?.()) throw new Error('Changing a page by hand is switched off.')
    return this.pageEditor(id).check()
  }

  /** Stop a running picker, or one that has not started yet; its pick resolves to null. */
  async cancelPick(id: string): Promise<void> {
    const instance = this.instances.get(id)
    if (instance?.pickStarting) instance.pickStarting.cancelled = true
    const live = instance?.live
    const picker = live?.picker
    if (!live || !picker) return
    await live.scripts.evaluate(CANCEL_PICKER_SCRIPT, { contextId: picker.contextId }).catch(() => false)
  }

  /** The element at a point of the page (fractions of the viewport), for an annotation mark. */
  async elementAt(id: string, x: number, y: number): Promise<BrowserPickedElement | null> {
    const fx = Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0
    const fy = Number.isFinite(y) ? Math.min(1, Math.max(0, y)) : 0
    return this.withPage(id, async (live) => {
      const contextId = await this.isolatedWorld(live)
      const found = await live.scripts.evaluate(elementAtScript(fx, fy), { contextId })
      return isPickedElement(found) ? checkedPickedElement(found) : null
    })
  }

  /** A picture of the page as it is now, for Annotate (a PNG of the viewport). */
  async captureForAnnotate(id: string): Promise<BrowserAnnotateCapture> {
    return this.withPage(id, async (live) => {
      const buffer = await live.page.screenshot({ type: 'png' })
      // PNG header: width and height at bytes 16..24
      const width = buffer.length >= 24 ? buffer.readUInt32BE(16) : 0
      const height = buffer.length >= 24 ? buffer.readUInt32BE(20) : 0
      return { imageBase64: buffer.toString('base64'), width, height, url: live.page.url() }
    })
  }

  /** The toolbar's Reload. */
  reload(id: string): void {
    if (!this.instances.has(id)) return
    void this.withPage(id, live => live.page.reload({ waitUntil: 'commit' })).catch((error) => {
      this.log.info(`[browser-host] reload failed id=${id}: ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  /** The toolbar's Stop: the page stops loading. */
  stop(id: string): void {
    const instance = this.instances.get(id)
    const live = instance?.live
    if (!instance || !live) return
    const navigation = live.navigation
    if (navigation) navigation.stopped = true
    void live.scripts.send('Page.stopLoading').then(() => {
      navigation?.end()
      // A page that had begun to show sends no load event once it was stopped
      if (instance.live !== live || !live.loading) return
      live.loading = false
      this.emitStateChange(instance)
    }, () => {})
  }

  /** The cloud has no window to place a view in: the panel shows the live view instead. */
  dock(_id: string, _host: unknown, _rect: DockRect): void {}

  undock(_id: string): void {}

  /**
   * `browser-empty-state:launch` in the cloud: a web address opens in a new browser of the
   * caller's; the desktop's app routes (a new chat, a deep link) have no browser page here.
   */
  async handleEmptyStateLaunchFromRenderer(_senderWebContentsId: number | null, payload: BrowserEmptyStateLaunchPayload, caller?: BrowserPanelCaller): Promise<BrowserEmptyStateLaunchResult> {
    const route = typeof payload?.route === 'string' ? payload.route.trim() : ''
    if (!route) return { ok: false, handled: false, reason: 'missing_route' }
    let url: URL | null = null
    try {
      url = new URL(route)
    } catch {
      url = null
    }
    if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) return { ok: true, handled: false, reason: 'not_a_web_address' }
    const id = this.createInstance(undefined, {}, caller)
    void this.navigate(id, url.href).catch((error) => {
      this.log.info(`[browser-host] launch did not open id=${id} host=${hostForLog(url!.href)}: ${error instanceof Error ? error.message : String(error)}`)
    })
    return { ok: true, handled: true }
  }

  // -- Steps (BRW-05) -------------------------------------------------------

  private stepUrl(instance: HeadlessInstance): string | undefined {
    const url = instance.url
    if (!url || url === 'about:blank') return undefined
    return displayStepUrl(url)
  }

  /** Where a browser's step files are kept: the runner's own folder, never the project's. */
  stepArtifactDir(instance: HeadlessInstance, kind: BrowserStepArtifactKind): string {
    return join(this.sessionArtifactsDir(instance.ownerSessionId), `${kind}s`)
  }

  private saveStepScreenshot(instance: HeadlessInstance): BrowserStepArtifact | undefined {
    const shot = instance.lastScreenshot
    if (!shot) return undefined
    instance.lastScreenshot = null
    try {
      const dir = this.stepArtifactDir(instance, 'screenshot')
      mkdirSync(dir, { recursive: true })
      const file = join(dir, `screenshot-${new Date(this.now()).toISOString().replace(/[:.]/g, '-')}.${shot.format === 'jpeg' ? 'jpg' : 'png'}`)
      writeFileSync(file, shot.buffer)
      return { kind: 'screenshot', path: file }
    } catch (error) {
      this.log.warn(`[browser-host] step screenshot not kept id=${instance.id}: ${error instanceof Error ? error.message : String(error)}`)
      return undefined
    }
  }

  async browserStepAsync(sessionId: string, browserSession: string | undefined, action: BrowserStepAction): Promise<{ id: string } | null> {
    const instance = this.find(sessionId, browserSession)
    if (!instance || !Array.isArray(action?.command)) return null
    const command = action.command.map(String)
    const name = command[0]?.toLowerCase()
    const caption = captionForBrowserCommand(command, ref => instance.live?.cdp.describeRef(ref)?.name)
    if (action.op === 'start') {
      // A screenshot or file left over from an earlier command is not this command's
      instance.lastScreenshot = null
      instance.pendingStepArtifact = null
      return { id: instance.steps.start(name, caption).id }
    }
    let id = action.id && instance.steps.find(action.id) ? action.id : undefined
    if (!id) id = instance.steps.start(name, caption, Number.isFinite(action.startedAt) ? action.startedAt : this.now()).id
    // The file the command made (a recording, a trace: RUN-18), else a screenshot's
    const produced = instance.pendingStepArtifact ?? undefined
    instance.pendingStepArtifact = null
    const artifact = produced ?? (action.ok && (name === 'screenshot' || name === 'screenshot-region') ? this.saveStepScreenshot(instance) : undefined)
    instance.steps.finish(id, {
      ok: !!action.ok,
      url: this.stepUrl(instance),
      ...(action.ok ? {} : { summary: summarizeBrowserStepFailure(action.error) }),
      ...(artifact ? { artifact } : {}),
    })
    if (name && !NO_THUMBNAIL_COMMANDS.has(name)) void this.stepThumbnail(instance, id)
    // A traced step keeps the page as it was when the step ended, before the next command changes it
    if (instance.trace) await this.tracing.pictureTaken(instance, id)
    return { id }
  }

  /** A small JPEG of the page after a step; a page that is not open has none, and the step keeps its words. */
  private async stepThumbnail(instance: HeadlessInstance, stepId: string): Promise<void> {
    const live = instance.live
    if (!live || !instance.url || instance.url === 'about:blank') return
    try {
      const { image, width, height } = await pictureOfPage(live.page, { maxWidth: BROWSER_STEP_THUMBNAIL.width, maxHeight: BROWSER_STEP_THUMBNAIL.height }, 70)
      if (!this.instances.has(instance.id)) return
      instance.steps.setThumbnail(stepId, { data: image.toString('base64'), width, height })
    } catch (error) {
      this.log.info(`[browser-host] no thumbnail for step ${stepId}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // -- Page cards (RUN-14 step 6) and what the cloud has no window for ---------

  /** The agent's side of a session's open card (`browser_handle_dialog`, `upload <path…>`, `pick`). */
  async pageCardsAsync(sessionId: string, browserSession: string | undefined, action: BrowserPageCardAction): Promise<BrowserPageCardStatus> {
    return this.cards.forAgent(this.find(sessionId, browserSession), action)
  }

  /** The session's downloads folder (`<session folder>/downloads`), else the runner's own for it. */
  private downloadsDirFor(instance: HeadlessInstance): string {
    const sessionPath = this.sessionPathResolver?.(instance.ownerSessionId) ?? null
    return downloadsDirOf(sessionPath) ?? join(this.options.configDir, 'browser', 'downloads', instance.ownerSessionId.replace(/[^A-Za-z0-9._-]/g, '_'))
  }

  /** Save as PDF on a print card: the page laid out as it would print, in the session's downloads. */
  private async savePagePdf(instance: HeadlessInstance): Promise<string> {
    return this.withPage(instance.id, async (live) => {
      const data = await live.page.pdf({ printBackground: true })
      const dir = this.downloadsDirFor(instance)
      mkdirSync(dir, { recursive: true })
      const base = (instance.title || 'page').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'page'
      const target = join(dir, uniqueFilename(dir, safeDownloadName(`${base}.pdf`)))
      writeFileSync(target, data)
      this.log.info(`[browser-host] page saved as a PDF id=${instance.id} bytes=${data.length}`)
      return target
    })
  }

  /**
   * The files a file chooser may be given (C27): inside the session folder or the workspace's
   * folders (by the path given and the real file), and allowed by the upload rules (no runner file,
   * no key or credentials). Files from the person's computer reach the workspace first (WEB-09).
   */
  private async chooserFiles(instance: HeadlessInstance, paths: string[]): Promise<string[]> {
    const rules = this.uploadRulesFor(instance)
    const sessionPath = this.sessionPathResolver?.(instance.ownerSessionId) ?? null
    const places = [...(sessionPath ? [sessionPath] : []), ...rules.allowedDirs]
    const checked = await checkUploadPaths(paths, { ...rules, allowedDirs: places })
    for (const [index, path] of checked.entries()) {
      const real = await realpath(path).catch(() => path)
      if (!places.some(dir => isInside(dir, path) && isInside(dir, real))) {
        throw new Error(`Access denied: ${paths[index]} is outside the session folder and the workspace, which are the only places a page's file field takes files from here.`)
      }
    }
    return checked
  }

  /** CWK-5: films the chat's browsers, also those that it opens later. */
  /** A hidden page that puts a film together: this host's own films, and those of the workspace's screen (MCH-7). */
  async openFilmPage(): Promise<FilmPage> {
    return this.options.openFilmPage ? this.options.openFilmPage() : openFilmPage(await this.chromium.get(), this.log)
  }

  async startFilm(sessionId: string): Promise<void> {
    await this.films.start(sessionId, [...this.instances.values()].filter(instance => instance.live && (instance.boundSessionId ?? instance.ownerSessionId) === sessionId))
  }

  async finishFilm(sessionId: string, to: { folder: string; name: string; marks: readonly BrowserFilmMark[] }): Promise<BrowserFilm | null> {
    return this.films.finish(sessionId, to)
  }

  /**
   * The agent's recording commands on one of the session's browser sessions (RUN-18, the desktop's):
   * `start-video`, `video-chapter`, `stop-video`, `start-tracing`, `stop-tracing`. The file a stop
   * made is linked from that command's step.
   */
  async browserRecordingAsync(sessionId: string, browserSession: string | undefined, action: BrowserRecordingAction): Promise<BrowserRecordingResult> {
    const name = normalizeBrowserSessionName(browserSession)
    const instance = action?.op === 'start' || action?.op === 'start-trace'
      ? this.require(this.createForSession(sessionId, { browserSession }))
      : this.find(sessionId, browserSession)
    switch (action?.op) {
      case 'start': {
        if (!instance) throw new Error('No browser is open for this session.')
        const format = action.format === 'webm' ? 'webm' : 'gif'
        this.recordings.takeEndedForAgent(instance.id)
        await this.recordings.start(instance, { format, by: 'agent', ...(action.name ? { name: action.name } : {}), ...(action.fps !== undefined ? { fps: action.fps } : {}), ...(action.width !== undefined ? { width: action.width } : {}), ...(action.height !== undefined ? { height: action.height } : {}) })
        const paused = instance.takeover ? ' A person has this browser now: the recording starts when they give it back.' : ''
        return {
          text: format === 'gif'
            ? `GIF recording started in session "${name}": each step's caption is drawn under the picture. Call stop-video to save it.${paused}`
            : `Video recording started in session "${name}". Add a chapter card per stage with video-chapter, and call stop-video to save it.${paused}`,
        }
      }
      case 'stop': {
        const stopped = instance ? this.recordings.stop(instance, 'agent') : null
        if (!stopped) {
          const ended = instance ? this.recordings.takeEndedForAgent(instance.id) : null
          if (ended?.reason === 'user') {
            const kind = ended.summary.format === 'gif' ? 'GIF recording' : 'video recording'
            return {
              text: ended.summary.error
                ? `No recording is running in session "${name}": a person stopped your ${kind} in the Browser panel, and it could not be saved: ${ended.summary.error}`
                : `No recording is running in session "${name}": a person stopped your ${kind} in the Browser panel; it was saved to ${ended.summary.path} (${describeRecording(ended.summary)}).`,
            }
          }
          if (ended) return { text: `No recording is running in session "${name}". ${stoppedOnItsOwn(ended.summary, ended.reason, this.recordingLimits())}` }
          return { text: `No recording is running in session "${name}". Nothing was saved.` }
        }
        const summary = await stopped
        if (instance) this.recordings.takeEndedForAgent(instance.id)
        if (summary.error) throw new Error(`The recording could not be saved: ${summary.error}`)
        // The stop-video step links the file
        if (instance) instance.pendingStepArtifact = { kind: 'recording', path: summary.path }
        return {
          text: [`Recording saved: ${summary.path} (${describeRecording(summary)})`, `Chapters, captions and the page, as JSON: ${summary.sidecarPath}`].join('\n'),
          artifact: { kind: 'recording', path: summary.path },
        }
      }
      case 'chapter': {
        const title = String(action.title ?? '').replace(/\s+/g, ' ').trim()
        if (!title) throw new Error('A chapter needs a title: video-chapter <title> [--description <text>] [--duration <ms>]')
        if (!instance || !this.recordings.isRecording(instance.id)) throw new Error(`No recording is running in session "${name}". Call start-video first.`)
        await this.recordings.chapter(instance, title.slice(0, 120), action.description?.replace(/\s+/g, ' ').trim().slice(0, 300) || undefined, action.durationMs)
        return { text: `Chapter "${this.accounts.redact(title.slice(0, 120))}" added to the recording.` }
      }
      case 'start-trace': {
        if (!instance) throw new Error('No browser is open for this session.')
        this.tracing.start(instance)
        return { text: `Tracing started in session "${name}": each step from now on is kept with a picture of the page, with the network requests and the console. Call stop-tracing to save the trace.` }
      }
      case 'stop-trace': {
        const saved = instance ? await this.tracing.stop(instance) : null
        if (!saved) return { text: `Tracing is not on in session "${name}". Nothing was saved.` }
        // The stop-tracing step links the viewer ("Replay the trace")
        if (instance) instance.pendingStepArtifact = { kind: 'trace', path: saved.viewer }
        return {
          text: [
            `Trace saved: ${saved.viewer} (${saved.steps} steps, ${saved.requests} requests, ${saved.console} console messages). Open it in a browser to replay the steps.`,
            `Requests as HAR: ${saved.har}`,
          ].join('\n'),
          artifact: { kind: 'trace', path: saved.viewer },
        }
      }
      default:
        throw new Error(`Unknown recording command: ${String((action as { op?: unknown } | undefined)?.op)}`)
    }
  }

  private recordingLimits(): typeof RECORDING_LIMITS {
    return { ...RECORDING_LIMITS, ...this.options.recordingLimits }
  }

  /** Every result the agent gets: each value typed by name in this workspace becomes `[NAME]` (RUN-18). */
  async redactBrowserSecretsAsync(_sessionId: string, text: string): Promise<string> {
    return this.accounts.redact(text)
  }

  // -- Page tools and emulation ---------------------------------------------

  private uploadRulesFor(instance: HeadlessInstance): UploadRules {
    if (this.options.uploadRules) return this.options.uploadRules(instance.workspaceId)
    const allowedDirs = getWorkspaceAllowedDirs(instance.workspaceId)
    return { allowedDirs, configDir: this.options.configDir, workspaceRoot: allowedDirs[0] ?? null }
  }

  async browserPageToolAsync(sessionId: string, browserSession: string | undefined, request: BrowserPageToolRequest): Promise<BrowserPageToolResult> {
    if (request.op === 'route-list') {
      const instance = this.find(sessionId, browserSession)
      return { text: formatBrowserMockList(instance?.mocks ?? [], instance?.offline ?? false) }
    }
    const instance = this.requireForSession(sessionId, browserSession)
    return this.withPage(instance.id, (live) => headlessPageTool({
      instance,
      live,
      scripts: live.scripts,
      network: { ...this.options.network, check: url => this.check(url.href) },
      uploadRules: this.uploadRulesFor(instance),
    }, request))
  }

  async browserEmulationAsync(sessionId: string, browserSession: string | undefined, action: BrowserEmulationAction): Promise<BrowserEmulationResult> {
    const id = this.createForSession(sessionId, { browserSession })
    const before = this.instances.get(id)?.device ?? null
    const result = await this.withPage(id, (live, instance) => emulate(instance, action, {
      apply: () => this.applyEmulation(instance, live),
      reload: async () => { await live.page.reload({ waitUntil: 'load', timeout: NAVIGATION_TIMEOUT_MS }).catch(() => {}) },
      onPage: !!instance.url && instance.url !== 'about:blank',
    }))
    // Another device is another screen size: the live view starts again with it
    if ((this.instances.get(id)?.device ?? null) !== before) await this.restartLiveViewPainted(this.instances.get(id))
    return result
  }

  // -- Window methods -------------------------------------------------------

  bindSession(id: string, sessionId: string, options?: { workspaceId?: string | null }): void {
    const instance = this.instances.get(id)
    if (!instance) return
    // A cloud browser stays with the chat that opened it
    if (instance.ownerSessionId !== sessionId) throw new Error(`Browser window "${id}" belongs to another chat.`)
    instance.boundSessionId = sessionId
    if (options?.workspaceId !== undefined) instance.workspaceId = options.workspaceId
  }

  focus(_id: string): void {
    throw new Error(NO_WINDOW_MESSAGE)
  }

  destroyInstance(id: string): void {
    const instance = this.instances.get(id)
    if (!instance) return
    this.instances.delete(id)
    this.signIns.drop(id)
    this.shared?.drop(id)
    this.accounts.forget(id)
    // Its recording is kept as it is (RUN-18); a trace not stopped is not
    this.recordings.instanceGone(instance)
    this.films.instanceGone(instance)
    instance.trace = null
    // Its watchers are told it closed, and its screencast stops with it (RUN-14)
    this.liveView.instanceGone(id)
    this.cards.drop(instance, 'destroyed')
    this.emitRemoved(id)
    const live = instance.live
    instance.live = null
    if (live) {
      this.stopLive(live)
      void (async () => {
        // Sign-ins of `main` are kept for the member's next chat
        if (instance.savedProfile) await this.saveProfile(instance, live, true)
        await live.context.close().catch(() => {})
      })()
    }
    this.log.info(`[browser-host] browser closed id=${id}`)
    this.notePageGone()
  }

  hide(_id: string): void {}

  clearAgentControl(sessionId: string): void {
    for (const [key] of this.intents) if (key.startsWith(`${sessionId}\u0000`)) this.intents.delete(key)
    for (const instance of this.instances.values()) {
      if (instance.boundSessionId === sessionId || instance.ownerSessionId === sessionId) this.setIntent(instance, null)
    }
  }

  /** What the agent does with the browser, or null: the panel is told when it starts and when it is done. */
  private setIntent(instance: HeadlessInstance, intent: HeadlessInstance['agentIntent']): void {
    const changed = !instance.agentIntent !== !intent
    instance.agentIntent = intent
    if (changed) this.emitStateChange(instance)
  }

  clearAgentControlForInstance(instanceId: string, sessionId?: string): { released: boolean; reason?: string } {
    const instance = this.instances.get(instanceId)
    if (!instance) return { released: false, reason: `Browser window "${instanceId}" not found.` }
    if (sessionId && instance.ownerSessionId !== sessionId) {
      return { released: false, reason: `Browser window "${instanceId}" is currently owned by session ${instance.ownerSessionId}.` }
    }
    if (!instance.agentIntent) return { released: false, reason: 'No active agent overlay on the target window.' }
    this.intents.delete(sessionKey(instance.ownerSessionId, instance.browserSession))
    this.setIntent(instance, null)
    return { released: true }
  }

  // -- Navigation -----------------------------------------------------------

  async navigate(id: string, url: string): Promise<{ url: string; title: string; notes?: string[] }> {
    const normalized = normalizeNavigationUrl(url)
    const decision = this.check(normalized)
    if (!decision.allowed) {
      this.noteRefused(decision.reason)
      this.log.info(`[browser-host] navigation refused id=${id} host=${hostForLog(normalized)} reason=${decision.reason}`)
      throw new Error(decision.message)
    }
    const site = this.siteDecision(this.require(id), normalized)
    if (!site.allowed) {
      this.noteRefused('site_policy')
      this.log.info(`[browser-host] site refused a navigation id=${id} host=${hostForLog(normalized)} reason=${site.reason}`)
      throw new SitePolicyBlockedError(normalized, site)
    }
    return this.withPage(id, async (live, instance) => {
      live.refusedNavigation = undefined
      // RUN-18: the test accounts are told once, and a saved sign-in of the environment is handed over first
      const notes = await this.signIns.prepareNavigation(instance, normalized)
      if (this.shared) notes.push(...await this.shared.before(instance, normalized))
      live.typedAddress = normalized
      const withNotes = (result: { url: string; title: string; notes?: string[] }) => {
        const all = [...notes, ...(result.notes ?? [])]
        return all.length > 0 ? { ...result, notes: all } : result
      }
      // A load that was given up is no failure: the browser shows what it showed, or what had arrived
      const stays = async (note: string) => {
        instance.title = await refreshTitle(live.page)
        this.emitStateChange(instance)
        return withNotes({ url: instance.url, title: instance.title, notes: [note] })
      }
      let response: import('playwright-core').Response | null = null
      const errorPage = watchForErrorPage(live.page)
      // Stop: a page that had begun to show sends no load event any more, and one that had not is given up
      const navigation: NonNullable<LivePage['navigation']> = { stopped: false, end: () => {} }
      const ended = new Promise<null>((resolve) => { navigation.end = () => resolve(null) })
      live.navigation = navigation
      try {
        const load = live.page.goto(normalized, { waitUntil: 'load', timeout: 0 })
        response = await withTimeout(Promise.race([load, ended]), NAVIGATION_TIMEOUT_MS, `Navigation to "${normalized}" timed out after ${NAVIGATION_TIMEOUT_MS / 1000}s`)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (/Download is starting/i.test(message)) {
          await this.afterLoad(instance, live)
          return withNotes({ url: instance.url, title: instance.title, notes: ['The address is a file: the browser downloaded it. List it with downloads.'] })
        }
        // Chromium commits its error page only after goto has failed: wait for it, or the next
        // navigation is "interrupted by another navigation to chrome-error://chromewebdata/"
        if (/net::ERR_/.test(message) && !/net::ERR_ABORTED/.test(message)) await errorPage.settled()
        // An allowed address that redirected to one the network refuses
        if (live.refusedNavigation) throw new Error(live.refusedNavigation)
        if (/ERR_BLOCKED_BY_CLIENT/.test(message)) {
          const blocked = [...instance.diagnostics].reverse().find(entry => entry.kind === 'blocked' && entry.resourceType === 'mainFrame')
          const refusal = blocked?.url ? this.check(blocked.url) : null
          if (refusal && !refusal.allowed) throw new Error(refusal.message)
        }
        const words = this.whyNotLoaded(normalized, message)
        if (words) throw new Error(words)
        const givenUp = loadGivenUp(normalized, message, navigation.stopped)
        if (givenUp) return await stays(givenUp)
        throw error
      } finally {
        errorPage.dispose()
        if (live.navigation === navigation) live.navigation = undefined
      }
      if (navigation.stopped) return stays(loadStopped(normalized))
      if (live.refusedNavigation) throw new Error(live.refusedNavigation)
      // A plain-HTTP page the gateway refused comes back as its refusal page
      const headers = response?.headers() ?? {}
      if (headers['x-nexgile-sandbox'] === 'blocked') {
        const refusedUrl = response!.url()
        throw new Error(this.gatewaySaid(refusedUrl, headers['x-nexgile-egress-reason'] ?? null) ?? `The network gateway refused ${hostForLog(refusedUrl)}.`)
      }
      await this.afterLoad(instance, live)
      if (this.shared) {
        const again = await this.shared.after(instance)
        if (again.length > 0) await this.afterLoad(instance, live)
        notes.push(...again)
      }
      return withNotes({ url: instance.url, title: instance.title })
    })
  }

  async goBack(id: string): Promise<void> {
    await this.withPage(id, async (live, instance) => {
      await live.page.goBack({ waitUntil: 'commit', timeout: NAVIGATION_TIMEOUT_MS }).catch(() => null)
      await this.refreshHistory(instance, live)
    })
  }

  async goForward(id: string): Promise<void> {
    await this.withPage(id, async (live, instance) => {
      await live.page.goForward({ waitUntil: 'commit', timeout: NAVIGATION_TIMEOUT_MS }).catch(() => null)
      await this.refreshHistory(instance, live)
    })
  }

  // -- Interaction ----------------------------------------------------------

  async getAccessibilitySnapshot(id: string): Promise<AccessibilitySnapshot> {
    return this.withPage(id, async (live, instance) => {
      instance.title = await refreshTitle(live.page)
      return live.cdp.getAccessibilitySnapshot()
    })
  }

  async clickElement(id: string, ref: string, options?: { waitFor?: 'none' | 'navigation' | 'network-idle'; timeoutMs?: number }): Promise<BrowserClickResult> {
    return this.withPage(id, async (live, instance) => {
      const mark = pageEventMark()
      const waitFor = options?.waitFor ?? 'none'
      const timeoutMs = Math.max(100, options?.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS)
      const navigated = waitFor === 'navigation'
        ? live.page.waitForEvent('framenavigated', { predicate: frame => frame === live.page.mainFrame(), timeout: timeoutMs }).then(() => true, () => false)
        : null
      try {
        const { via, note, point: _point, ...geometry } = await live.cdp.clickElement(ref)
        instance.lastAction = { tool: 'browser_click', ref, status: 'succeeded', geometry, timestamp: this.now() }
        if (navigated && !(await navigated)) {
          throw new Error(
            `Click navigation wait timed out after ${timeoutMs}ms (no navigation event observed). `
            + `Tip: retry with "click ${ref}" (no navigation wait), then use "wait url <pattern>" or "wait network-idle".`,
          )
        }
        if (waitFor === 'network-idle') await this.waitFor(id, { kind: 'network-idle', timeoutMs: options?.timeoutMs })
        // A popup the click opened is told with the click, not again later
        const popups = instance.pageEvents.filter(event => event.seq > mark && event.text.startsWith('The page opened a new window'))
        instance.pageEvents = instance.pageEvents.filter(event => !popups.includes(event))
        const popup = popups.length > 0 ? [...new Set(popups.map(event => event.text))].join('\n') : undefined
        return { via, ...(note ? { note } : {}), ...(popup ? { popup } : {}) }
      } catch (error) {
        instance.lastAction = { tool: 'browser_click', ref, status: 'failed', timestamp: this.now() }
        throw error
      }
    })
  }

  private async recordAction<T>(instance: HeadlessInstance, tool: string, ref: string | undefined, work: () => Promise<T>, geometryOf?: (result: T) => ElementGeometry | undefined): Promise<T> {
    try {
      const result = await work()
      const geometry = geometryOf?.(result)
      instance.lastAction = { tool, ...(ref ? { ref } : {}), status: 'succeeded', ...(geometry ? { geometry } : {}), timestamp: this.now() }
      return result
    } catch (error) {
      instance.lastAction = { tool, ...(ref ? { ref } : {}), status: 'failed', timestamp: this.now() }
      throw error
    }
  }

  async clickAtCoordinates(id: string, x: number, y: number): Promise<void> {
    await this.withPage(id, (live, instance) => this.recordAction(instance, 'browser_click_at', undefined, () => live.cdp.clickAtCoordinates(x, y)))
  }

  async drag(id: string, x1: number, y1: number, x2: number, y2: number): Promise<void> {
    await this.withPage(id, (live, instance) => this.recordAction(instance, 'browser_drag', undefined, () => live.cdp.drag(x1, y1, x2, y2)))
  }

  async fillElement(id: string, ref: string, value: string): Promise<BrowserTypeResult> {
    const { account, maxLength } = await this.withPage(id, (live, instance) => this.recordAction(instance, 'browser_fill', ref, async () => {
      const typed = await this.typedText(instance, live, value)
      const { isPassword: _isPassword, maxLength, ...geometry } = await this.typing(typed, () => live.cdp.fillElement(ref, typed.text))
      return { geometry, account: typed.target?.name, maxLength }
    }, filled => filled.geometry))
    return { ...(account ? { account } : {}), ...(maxLength === undefined ? {} : { maxLength }) }
  }

  async typeText(id: string, text: string): Promise<BrowserTypeResult> {
    return await this.withPage(id, (live, instance) => this.recordAction(instance, 'browser_type', undefined, async () => {
      const typed = await this.typedText(instance, live, text)
      await this.typing(typed, () => live.cdp.typeText(typed.text))
      return typed.target ? { account: typed.target.name } : {}
    }))
  }

  /** What `type` and `fill` send: a test account's value when the text names one (RUN-18), else the text. */
  private async typedText(instance: HeadlessInstance, live: LivePage, text: string): Promise<TypedText> {
    const typed = await this.accounts.resolve(instance.id, this.projectOf(instance), text, live.page.url() || instance.url, () => this.signInsKept(instance), target => this.shared?.account(instance, target.environment, target.account, live.page.url()) ?? Promise.resolve(null))
    if (typed.target?.field === 'password') {
      this.signIns.noteTypedPassword(instance, typed.target.account)
      await this.filmCovers.know(typed.text)
    }
    return typed
  }

  /** Types a value; a failure while typing an account's value never carries it. */
  private async typing<T>(typed: TypedText, work: () => Promise<T>): Promise<T> {
    if (!typed.target) return work()
    try {
      return await work()
    } catch (error) {
      throw new Error(this.accounts.redact(error instanceof Error ? error.message : String(error)))
    }
  }

  async selectOption(id: string, ref: string, value: string): Promise<void> {
    await this.withPage(id, (live, instance) => this.recordAction(instance, 'browser_select', ref, () => live.cdp.selectOption(ref, value), geometry => geometry))
  }

  /** The browser's own clipboard (page-scripts.ts): never the machine's, never another browser's. */
  async setClipboard(id: string, text: string): Promise<void> {
    this.require(id).clipboard = String(text)
  }

  async getClipboard(id: string): Promise<string> {
    return this.require(id).clipboard
  }

  async scroll(id: string, direction: 'up' | 'down' | 'left' | 'right', amount = 500): Promise<void> {
    const deltaX = direction === 'left' ? -amount : direction === 'right' ? amount : 0
    const deltaY = direction === 'up' ? -amount : direction === 'down' ? amount : 0
    await this.withPage(id, async (live) => {
      await live.scripts.evaluate(`window.scrollBy(${Number(deltaX) || 0}, ${Number(deltaY) || 0})`)
    })
  }

  async sendKey(id: string, args: BrowserKeyArgs): Promise<void> {
    const key = args.key?.trim()
    if (!key) throw new Error('browser_key requires key')
    const modifiers = (args.modifiers ?? []) as Array<'shift' | 'control' | 'alt' | 'meta'>
    await this.withPage(id, async (live, instance) => {
      if (await live.cdp.pressKey(key, modifiers)) return
      const shortcut = modifiers.includes('control') || modifiers.includes('meta')
      const letter = key.length === 1 ? key.toLowerCase() : ''
      // Paste, copy and cut use the browser's own clipboard (page-scripts.ts)
      if (shortcut && letter === 'v') {
        if (instance.clipboard) await live.page.keyboard.insertText(instance.clipboard)
        return
      }
      if (shortcut && (letter === 'c' || letter === 'x' || letter === 'a')) {
        const command = letter === 'c' ? 'copy' : letter === 'x' ? 'cut' : 'selectAll'
        await live.scripts.evaluate(`document.execCommand(${JSON.stringify(command)})`)
        return
      }
      const names: Record<string, string> = { shift: 'Shift', control: 'Control', alt: 'Alt', meta: 'Meta' }
      const combo = [...modifiers.map(modifier => names[modifier] ?? modifier), key].join('+')
      await live.page.keyboard.press(combo)
    })
  }

  async uploadFile(id: string, ref: string, filePaths: string[]): Promise<ElementGeometry> {
    return this.withPage(id, async (live, instance) => {
      // Every file is checked before the page is given any (a page is untrusted)
      const safe = await checkUploadPaths(filePaths, this.uploadRulesFor(instance))
      return live.cdp.setFileInputFiles(ref, safe)
    })
  }

  async evaluate(id: string, expression: string): Promise<unknown> {
    return this.withPage(id, live => live.scripts.evaluate(expression))
  }

  // -- Screenshot -----------------------------------------------------------

  async screenshot(id: string, options?: BrowserScreenshotOptions): Promise<BrowserScreenshotResult> {
    return this.withPage(id, async (live, instance) => {
      const result = await takeScreenshot(instance, live, live.scripts, options)
      instance.lastScreenshot = { buffer: result.imageBuffer, format: result.imageFormat }
      if (options?.name) result.savedPaths = saveNamedScreenshot(this.stepArtifactDir(instance, 'screenshot'), options.name, result)
      return result
    })
  }

  async screenshotRegion(id: string, target: BrowserScreenshotRegionTarget): Promise<BrowserScreenshotResult> {
    return this.withPage(id, async (live, instance) => {
      const result = await takeScreenshotRegion(live, target)
      instance.lastScreenshot = { buffer: result.imageBuffer, format: result.imageFormat }
      return result
    })
  }

  // -- Monitoring -----------------------------------------------------------

  getConsoleLogs(id: string, options?: BrowserConsoleOptions): BrowserConsoleEntry[] {
    const instance = this.require(id)
    const level = options?.level ?? 'all'
    const limit = Math.max(1, Math.min(500, Number(options?.limit ?? 50)))
    const filtered = level === 'all' ? instance.consoleLogs : instance.consoleLogs.filter(entry => entry.level === level)
    return filtered.slice(-limit)
  }

  windowResize(id: string, width: number, height: number): { width: number; height: number } {
    const instance = this.require(id)
    if (isMobileBrowserDevice(instance.device)) {
      throw new Error(`This session is a ${instance.device}: its screen is the device's. Run "device desktop" first to size the window yourself.`)
    }
    const applied = {
      width: Math.min(RESIZE_LIMITS.maxWidth, Math.max(RESIZE_LIMITS.minWidth, Math.floor(width))),
      height: Math.min(RESIZE_LIMITS.maxHeight, Math.max(RESIZE_LIMITS.minHeight, Math.floor(height))),
    }
    instance.viewport = applied
    const live = instance.live
    if (live) {
      // The next call on the page waits for the new size
      const before = instance.settling ?? Promise.resolve()
      this.liveView.hold(instance.id)
      const settling: Promise<void> = before.then(() => live.page.setViewportSize(applied)).catch(() => {}).finally(() => {
        if (instance.settling === settling) instance.settling = null
      })
      instance.settling = settling
      void settling.then(() => this.restartLiveViewPainted(instance))
    }
    return applied
  }

  getNetworkLogs(id: string, options?: BrowserNetworkOptions): BrowserNetworkEntry[] {
    const instance = this.require(id)
    const statusFilter = options?.status ?? 'all'
    const limit = Math.max(1, Math.min(500, Number(options?.limit ?? 50)))
    const method = options?.method?.toUpperCase()
    const resourceType = options?.resourceType?.toLowerCase()
    const filtered = instance.networkLogs.filter((entry) => {
      if (method && entry.method !== method) return false
      if (resourceType && entry.resourceType.toLowerCase() !== resourceType) return false
      if (statusFilter === 'all') return true
      if (statusFilter === 'failed') return !entry.ok
      if (statusFilter === '2xx') return entry.status >= 200 && entry.status < 300
      if (statusFilter === '3xx') return entry.status >= 300 && entry.status < 400
      if (statusFilter === '4xx') return entry.status >= 400 && entry.status < 500
      if (statusFilter === '5xx') return entry.status >= 500 && entry.status < 600
      return true
    })
    // The list without each request in full: `network-request` gives one (BRW-14)
    return filtered.slice(-limit).map(({ details: _details, ...entry }) => entry)
  }

  async waitFor(id: string, args: BrowserWaitArgs): Promise<BrowserWaitResult> {
    const timeoutMs = Math.max(100, args.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS)
    const pollMs = Math.max(25, args.pollMs ?? DEFAULT_WAIT_POLL_MS)
    const idleMs = Math.max(100, args.idleMs ?? 700)
    return this.withPage(id, async (live, instance) => {
      const started = this.now()
      const until = async (predicate: () => Promise<boolean>, detail: string): Promise<BrowserWaitResult> => {
        while (this.now() - started <= timeoutMs) {
          if (await predicate().catch(() => false)) return { ok: true, kind: args.kind, elapsedMs: this.now() - started, detail }
          await sleep(pollMs)
        }
        throw new Error(`Wait timed out after ${timeoutMs}ms (${args.kind})`)
      }
      if (args.kind === 'selector') {
        const selector = args.value?.trim()
        if (!selector) throw new Error('browser_wait selector requires value')
        return until(async () => Boolean(await live.scripts.evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`)), `selector matched: ${selector}`)
      }
      if (args.kind === 'text') {
        const text = args.value?.trim()
        if (!text) throw new Error('browser_wait text requires value')
        return until(async () => Boolean(await live.scripts.evaluate(`Boolean(document.body && document.body.innerText && document.body.innerText.includes(${JSON.stringify(text)}))`)), `text found: ${text}`)
      }
      if (args.kind === 'url') {
        const needle = args.value?.trim()
        if (!needle) throw new Error('browser_wait url requires value')
        return until(async () => instance.url.includes(needle), `url matched: ${needle}`)
      }
      if (args.kind === 'network-idle') {
        return until(async () => live.inFlight === 0 && this.now() - live.lastNetworkActivityAt >= idleMs, `network idle for ${idleMs}ms`)
      }
      throw new Error(`Unknown wait kind: ${args.kind}`)
    })
  }

  async getDownloads(id: string, options?: BrowserDownloadOptions): Promise<BrowserDownloadEntry[]> {
    const instance = this.require(id)
    const action = options?.action ?? 'list'
    const limit = Math.max(1, Math.min(200, Number(options?.limit ?? 20)))
    if (action === 'wait') {
      const timeoutMs = Math.max(100, Number(options?.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS))
      const started = this.now()
      instance.busy++
      try {
        while (this.now() - started <= timeoutMs) {
          if (instance.downloads.some(entry => entry.state === 'completed' || entry.state === 'interrupted' || entry.state === 'cancelled')) break
          await sleep(100)
        }
      } finally {
        instance.busy--
      }
    }
    return instance.downloads.slice(-limit)
  }

  /** Classifies the page (security-challenge.ts): `detected` only once a second look confirms it. */
  async detectSecurityChallenge(id: string): Promise<BrowserSecurityChallenge> {
    const instance = this.instances.get(id)
    if (!instance?.live) return noSecurityChallenge()
    const first = await this.checkSecurityChallenge(instance)
    let verdict = first
    if (first.detected) {
      await sleep(SECURITY_CHALLENGE_CONFIRM_DELAY_MS)
      verdict = instance.live ? await this.checkSecurityChallenge(instance) : noSecurityChallenge()
    }
    if (verdict.detected || verdict.suspected) {
      this.log.info(`[browser-host] security challenge ${verdict.detected ? 'detected' : 'suspected'} id=${id} provider=${verdict.provider} signals=[${verdict.signals.join(', ')}]`)
    }
    return verdict
  }

  private async checkSecurityChallenge(instance: HeadlessInstance): Promise<BrowserSecurityChallenge> {
    const live = instance.live
    if (!live) return noSecurityChallenge()
    const url = instance.url
    const facts: SecurityChallengeFacts = { url, loading: live.loading, urlChanged: false, page: null, ax: null }
    if (!facts.loading) {
      try {
        facts.page = (await live.scripts.evaluate(SECURITY_CHALLENGE_PAGE_SCRIPT)) as SecurityChallengeFacts['page']
      } catch {
        // Without the page's facts there is no verdict
      }
      if (facts.page) {
        try {
          const snapshot = await live.cdp.getAccessibilitySnapshot()
          facts.ax = { nodes: snapshot.nodes.length, actionable: countActionableAxNodes(snapshot.nodes) }
        } catch {
          // Context only
        }
      }
      facts.urlChanged = instance.url !== url
    }
    try {
      return classifySecurityChallenge(facts)
    } catch {
      return noSecurityChallenge()
    }
  }
}
